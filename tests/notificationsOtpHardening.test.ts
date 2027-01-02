// ============================================================================
// Notifications, Push Outbox Recovery & OTP Consumption Hardening Tests
// Covers the remaining gaps:
//  - Static checks for Foundation 006/007 (REPLICA IDENTITY FULL, triggers,
//    exponential retry schedule, max_attempts terminal guard)
//  - send-push-notification: Foundation 005 outbox schema, fail-closed block
//    check, frozen conversation re-check, locked_at cleared on skipped rows,
//    and token deactivation limited to UNREGISTERED / SENDER_ID_MISMATCH / 404
//  - process-background-jobs: actually dispatches requeued pending rows to
//    send-push-notification and never re-dispatches sent/skipped rows
//  - delete-account: atomic single-use OTP consumption under concurrent
//    confirm_delete requests, and OTP email delivery through Brevo
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('npm:@supabase/supabase-js@2.49.1', () => ({
  createClient: vi.fn(),
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const CONV_ID = '33333333-3333-4333-8333-333333333333';

const originalEnv = { ...process.env };

function readFoundationSql(name: string): string {
  return readFileSync(join(process.cwd(), 'supabase/foundation', name), 'utf8');
}

describe('Notifications & OTP hardening', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('1. Foundation 006/007 statically enforce replica identity, triggers, backoff and max_attempts terminal guard', () => {
    const sql001 = readFoundationSql('001_p1_foundation_schema.sql');
    const sql003 = readFoundationSql('003_p2_domain_schema.sql');
    const sql006 = readFoundationSql('006_notifications_push_completion.sql');
    const sql007 = readFoundationSql('007_push_outbox_recovery.sql');
    const allSql = `${sql001}\n${sql003}\n${sql006}\n${sql007}`;

    for (const table of [
      'contact_requests',
      'conversations',
      'conversation_participants',
      'messages',
      'notifications',
    ]) {
      expect(allSql).toContain(`ALTER TABLE public.${table} REPLICA IDENTITY FULL;`);
    }

    expect(sql006).toContain('CREATE TRIGGER trg_contact_requests_notify_created');
    expect(sql006).toContain('CREATE TRIGGER trg_contact_requests_notify_accepted');
    expect(sql006).toContain('CREATE TRIGGER trg_messages_after_insert_notify');
    expect(sql006).toContain('CREATE TRIGGER trg_notifications_enqueue_push');
    expect(sql006).toContain('CREATE TRIGGER trg_push_outbox_retry_schedule');
    expect(sql006).toContain(
      'BEFORE INSERT OR UPDATE OF status, attempt_count ON public.push_notification_outbox'
    );
    expect(sql006).toContain('POWER(2');
    expect(sql006).toContain('1800');
    expect(sql006).toContain('NEW.attempt_count >= NEW.max_attempts');

    expect(sql007).toContain('RETURNS SETOF public.push_notification_outbox');
    expect(sql007).toContain("WHERE status = 'processing'");
    expect(sql007).toContain('attempt_count >= max_attempts');
    expect(sql007).toContain('o.attempt_count < o.max_attempts');
    expect(sql007).toContain('stale_processing_max_attempts');

    // Static contract checks for the hardened Edge Function paths
    const pushSrc = readFileSync(
      join(process.cwd(), 'supabase/functions/send-push-notification/index.ts'),
      'utf8'
    );
    expect(pushSrc).toContain("markOutboxSkipped(adminClient, job.outboxId, nextAttemptCount, 'conversation_frozen')");
    expect(pushSrc).toContain("select('is_frozen')");
    expect(pushSrc).toContain('Failed to verify block status before push dispatch');
    expect(pushSrc).not.toContain("fcmRes.errorCode === 'INVALID_ARGUMENT'");
    expect(pushSrc).toContain('next_retry_at: null');

    const deleteSrc = readFileSync(
      join(process.cwd(), 'supabase/functions/delete-account/index.ts'),
      'utf8'
    );
    expect(deleteSrc).toContain(".select('user_id')");
    expect(deleteSrc).toContain('consumedOtpRows.length !== 1');
  });

  describe('send-push-notification dispatch hardening', () => {
    interface OutboxRow {
      id: string;
      status: string;
      attempt_count: number;
      max_attempts: number;
      next_retry_at?: string | null;
      locked_at?: string | null;
      updated_at?: string;
      last_error?: string | null;
      processed_at?: string | null;
    }

    function makePushAdmin(opts: {
      row: OutboxRow;
      blocked?: { data: unknown; error: unknown };
      conversation?: { data: unknown; error: unknown };
      claimError?: unknown;
      claimMissing?: boolean;
      profileError?: unknown;
      privateError?: unknown;
      muteError?: unknown;
      tokens?: Array<{ id: string; token: string }>;
      deactivated: string[];
    }) {
      return {
        from: (table: string) => {
          if (table === 'profiles') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () =>
                    opts.profileError
                      ? { data: null, error: opts.profileError }
                      : { data: { deleted_at: null }, error: null },
                }),
              }),
            };
          }
          if (table === 'user_private_details') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () =>
                    opts.privateError
                      ? { data: null, error: opts.privateError }
                      : { data: { notifications_enabled: true }, error: null },
                }),
              }),
            };
          }
          if (table === 'blocked_users') {
            return {
              select: () => ({
                or: () => ({
                  limit: async () => opts.blocked ?? { data: [], error: null },
                }),
              }),
            };
          }
          if (table === 'conversation_participants') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    maybeSingle: async () =>
                      opts.muteError
                        ? { data: null, error: opts.muteError }
                        : { data: { is_muted: false }, error: null },
                  }),
                }),
              }),
            };
          }
          if (table === 'conversations') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () =>
                    opts.conversation ?? { data: { is_frozen: false }, error: null },
                }),
              }),
            };
          }
          if (table === 'user_push_tokens') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    eq: async () => ({ data: opts.tokens ?? [], error: null }),
                  }),
                }),
              }),
              update: () => ({
                in: async (_col: string, ids: string[]) => {
                  opts.deactivated.push(...ids);
                  return { error: null };
                },
              }),
            };
          }
          if (table === 'push_notification_outbox') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => {
                    if (opts.claimError) return { data: null, error: opts.claimError };
                    if (opts.claimMissing) return { data: null, error: null };
                    return { data: { ...opts.row }, error: null };
                  },
                }),
              }),
              update: (vals: Record<string, unknown>) => ({
                eq: () => ({
                  or: () => ({
                    select: async () => {
                      const now = Date.now();
                      const nextMs = opts.row.next_retry_at
                        ? Date.parse(opts.row.next_retry_at)
                        : Number.NaN;
                      const staleCutoff = now - 2 * 60 * 1000;
                      const lockedMs = opts.row.locked_at
                        ? Date.parse(opts.row.locked_at)
                        : Number.NaN;
                      const updatedMs = opts.row.updated_at
                        ? Date.parse(opts.row.updated_at)
                        : Number.NaN;
                      const processingStale =
                        (Number.isFinite(lockedMs) && lockedMs <= staleCutoff) ||
                        (Number.isFinite(updatedMs) && updatedMs <= staleCutoff);
                      const eligible =
                        opts.row.status === 'pending' ||
                        (opts.row.status === 'failed' &&
                          opts.row.attempt_count < opts.row.max_attempts &&
                          (Number.isNaN(nextMs) || nextMs <= now)) ||
                        (opts.row.status === 'processing' && processingStale);
                      if (!eligible) return { data: [], error: null };
                      Object.assign(opts.row, vals);
                      return {
                        data: [{ id: opts.row.id, attempt_count: opts.row.attempt_count }],
                        error: null,
                      };
                    },
                  }),
                  then: (resolve: (v: unknown) => unknown) => {
                    Object.assign(opts.row, vals);
                    return Promise.resolve({ error: null }).then(resolve);
                  },
                }),
              }),
            };
          }
          return {};
        },
      };
    }

    function makePushRequest(record: Record<string, unknown>): Request {
      return new Request('https://fn.test/send-push-notification', {
        method: 'POST',
        headers: { 'x-webhook-secret': 'webhook-secret-xyz' },
        body: JSON.stringify({ table: 'push_notification_outbox', record }),
      });
    }

    function setPushEnv(): void {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
      process.env.PUSH_WEBHOOK_SECRET = 'webhook-secret-xyz';
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
        project_id: 'meow-proj',
        client_email: 'fcm@meow-proj.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
      });
    }

    it('2. accepts the Foundation 005 outbox schema and clears locked_at when skipped', async () => {
      setPushEnv();
      const { handlePushNotificationRequest, clearFcmOAuthTokenCacheForTests } = await import(
        '../supabase/functions/send-push-notification/index.ts'
      );
      clearFcmOAuthTokenCacheForTests();

      const row: OutboxRow = {
        id: 'ob-005',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        next_retry_at: null,
        locked_at: null,
        updated_at: new Date().toISOString(),
        last_error: null,
      };
      const deactivated: string[] = [];
      const admin = makePushAdmin({ row, tokens: [], deactivated });

      const res = await handlePushNotificationRequest(
        makePushRequest({
          id: 'ob-005',
          status: 'pending',
          idempotency_key: 'notif:abc',
          recipient_user_id: USER_ID,
          actor_user_id: OTHER_ID,
          notification_type: 'new_message',
          title: 'رسالة جديدة',
          body: 'مرحبًا',
          attempt_count: 0,
          max_attempts: 5,
          data_payload: {
            notification_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            target_tab: 'chat',
            target_conversation_id: CONV_ID,
            sender_user_id: OTHER_ID,
            target_pet_id: '44444444-4444-4444-8444-444444444444',
          },
        }),
        { createAdminClient: () => admin as never }
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, skipped: 'no_active_tokens' });
      expect(row.status).toBe('skipped');
      expect(row.locked_at).toBeNull();
      expect(row.processed_at).toBeTruthy();
      expect(row.last_error).toBe('no_active_tokens');
      expect(row.attempt_count).toBe(1);
    });

    it('3. fails closed when the block check errors and never calls FCM', async () => {
      setPushEnv();
      const { handlePushNotificationRequest, clearFcmOAuthTokenCacheForTests } = await import(
        '../supabase/functions/send-push-notification/index.ts'
      );
      clearFcmOAuthTokenCacheForTests();

      const row: OutboxRow = {
        id: 'ob-block-err',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        next_retry_at: null,
        locked_at: null,
        updated_at: new Date().toISOString(),
        last_error: null,
      };
      const deactivated: string[] = [];
      let sendCalls = 0;
      const admin = makePushAdmin({
        row,
        blocked: { data: null, error: { message: 'blocked lookup failed' } },
        tokens: [{ id: 'tok-1', token: 'fcm-device-token-123456' }],
        deactivated,
      });

      const res = await handlePushNotificationRequest(
        makePushRequest({
          id: 'ob-block-err',
          recipient_user_id: USER_ID,
          actor_user_id: OTHER_ID,
          notification_type: 'new_message',
          title: 'رسالة',
          body: 'مرحبًا',
          attempt_count: 0,
          max_attempts: 5,
        }),
        {
          createAdminClient: () => admin as never,
          mintAccessToken: async () => 'oauth-tok',
          sendFcmMessage: async () => {
            sendCalls += 1;
            return { ok: true, status: 200 };
          },
        }
      );

      expect(res.status).toBe(500);
      expect(sendCalls).toBe(0);
      expect(row.status).toBe('failed');
      expect(row.locked_at).toBeNull();
      expect(String(row.last_error || '')).toContain('blocked lookup failed');
      expect(deactivated).toEqual([]);
    });

    it('4. skips new_message pushes when the conversation became frozen before dispatch', async () => {
      setPushEnv();
      const { handlePushNotificationRequest, clearFcmOAuthTokenCacheForTests } = await import(
        '../supabase/functions/send-push-notification/index.ts'
      );
      clearFcmOAuthTokenCacheForTests();

      const row: OutboxRow = {
        id: 'ob-frozen',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        next_retry_at: null,
        locked_at: null,
        updated_at: new Date().toISOString(),
        last_error: null,
      };
      const deactivated: string[] = [];
      let sendCalls = 0;
      const admin = makePushAdmin({
        row,
        conversation: { data: { is_frozen: true }, error: null },
        tokens: [{ id: 'tok-1', token: 'fcm-device-token-123456' }],
        deactivated,
      });

      const res = await handlePushNotificationRequest(
        makePushRequest({
          id: 'ob-frozen',
          recipient_user_id: USER_ID,
          actor_user_id: OTHER_ID,
          notification_type: 'new_message',
          title: 'رسالة',
          body: 'مرحبًا',
          attempt_count: 0,
          max_attempts: 5,
          data_payload: {
            target_tab: 'chat',
            target_conversation_id: CONV_ID,
            sender_user_id: OTHER_ID,
          },
        }),
        {
          createAdminClient: () => admin as never,
          mintAccessToken: async () => 'oauth-tok',
          sendFcmMessage: async () => {
            sendCalls += 1;
            return { ok: true, status: 200 };
          },
        }
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, skipped: 'conversation_frozen' });
      expect(sendCalls).toBe(0);
      expect(row.status).toBe('skipped');
      expect(row.locked_at).toBeNull();
      expect(row.last_error).toBe('conversation_frozen');
    });

    it('5. does not deactivate a token on generic INVALID_ARGUMENT, but deactivates UNREGISTERED', async () => {
      setPushEnv();
      const { handlePushNotificationRequest, clearFcmOAuthTokenCacheForTests } = await import(
        '../supabase/functions/send-push-notification/index.ts'
      );
      clearFcmOAuthTokenCacheForTests();

      const makeRow = (id: string): OutboxRow => ({
        id,
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        next_retry_at: null,
        locked_at: null,
        updated_at: new Date().toISOString(),
        last_error: null,
      });

      const invalidRow = makeRow('ob-invalid');
      const invalidDeactivated: string[] = [];
      const invalidAdmin = makePushAdmin({
        row: invalidRow,
        tokens: [{ id: 'tok-invalid', token: 'fcm-device-token-123456' }],
        deactivated: invalidDeactivated,
      });

      const invalidRes = await handlePushNotificationRequest(
        makePushRequest({
          id: 'ob-invalid',
          recipient_user_id: USER_ID,
          actor_user_id: OTHER_ID,
          notification_type: 'contact_request',
          title: 'طلب',
          body: 'جديد',
          attempt_count: 0,
          max_attempts: 5,
        }),
        {
          createAdminClient: () => invalidAdmin as never,
          mintAccessToken: async () => 'oauth-tok',
          sendFcmMessage: async () => ({
            ok: false,
            status: 400,
            errorCode: 'INVALID_ARGUMENT',
            errorMessage: 'Invalid argument',
          }),
        }
      );

      expect(invalidRes.status).toBe(502);
      expect(invalidDeactivated).toEqual([]);
      expect(invalidRow.status).toBe('failed');
      expect(invalidRow.locked_at).toBeNull();

      const unregisteredRow = makeRow('ob-unregistered');
      const unregisteredDeactivated: string[] = [];
      const unregisteredAdmin = makePushAdmin({
        row: unregisteredRow,
        tokens: [{ id: 'tok-gone', token: 'fcm-device-token-123456' }],
        deactivated: unregisteredDeactivated,
      });

      const unregisteredRes = await handlePushNotificationRequest(
        makePushRequest({
          id: 'ob-unregistered',
          recipient_user_id: USER_ID,
          actor_user_id: OTHER_ID,
          notification_type: 'contact_request',
          title: 'طلب',
          body: 'جديد',
          attempt_count: 0,
          max_attempts: 5,
        }),
        {
          createAdminClient: () => unregisteredAdmin as never,
          mintAccessToken: async () => 'oauth-tok',
          sendFcmMessage: async () => ({
            ok: false,
            status: 404,
            errorCode: 'UNREGISTERED',
            errorMessage: 'Requested entity was not found',
          }),
        }
      );

      expect(unregisteredRes.status).toBe(200);
      expect(unregisteredDeactivated).toEqual(['tok-gone']);
      expect(unregisteredRow.status).toBe('skipped');
    });
    it('9. claim read error returns 500, missing outbox row returns 200 skipped, and neither sends FCM', async () => {
      setPushEnv();
      const { handlePushNotificationRequest, clearFcmOAuthTokenCacheForTests } = await import(
        '../supabase/functions/send-push-notification/index.ts'
      );
      clearFcmOAuthTokenCacheForTests();

      const makeRow = (id: string): OutboxRow => ({
        id,
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        next_retry_at: null,
        locked_at: null,
        updated_at: new Date().toISOString(),
        last_error: null,
      });
      const record = (id: string) => ({
        id,
        recipient_user_id: USER_ID,
        actor_user_id: OTHER_ID,
        notification_type: 'contact_request',
        title: 'طلب',
        body: 'جديد',
        attempt_count: 0,
        max_attempts: 5,
      });

      let sendCalls = 0;
      const readErrRow = makeRow('ob-read-err');
      const readErrAdmin = makePushAdmin({
        row: readErrRow,
        claimError: { message: 'outbox read failed' },
        tokens: [{ id: 'tok-1', token: 'fcm-device-token-123456' }],
        deactivated: [],
      });
      const readErrRes = await handlePushNotificationRequest(
        makePushRequest(record('ob-read-err')),
        {
          createAdminClient: () => readErrAdmin as never,
          mintAccessToken: async () => 'oauth-tok',
          sendFcmMessage: async () => {
            sendCalls += 1;
            return { ok: true, status: 200 };
          },
        }
      );
      expect(readErrRes.status).toBe(500);
      expect(sendCalls).toBe(0);

      const missingRow = makeRow('ob-missing');
      const missingAdmin = makePushAdmin({
        row: missingRow,
        claimMissing: true,
        tokens: [{ id: 'tok-1', token: 'fcm-device-token-123456' }],
        deactivated: [],
      });
      const missingRes = await handlePushNotificationRequest(
        makePushRequest(record('ob-missing')),
        {
          createAdminClient: () => missingAdmin as never,
          mintAccessToken: async () => 'oauth-tok',
          sendFcmMessage: async () => {
            sendCalls += 1;
            return { ok: true, status: 200 };
          },
        }
      );
      expect(missingRes.status).toBe(200);
      expect(await missingRes.json()).toMatchObject({ ok: true, skipped: 'outbox_row_not_found' });
      expect(sendCalls).toBe(0);
    });

    it('10. preference and mute query errors fail closed without FCM dispatch', async () => {
      setPushEnv();
      const { handlePushNotificationRequest, clearFcmOAuthTokenCacheForTests } = await import(
        '../supabase/functions/send-push-notification/index.ts'
      );
      clearFcmOAuthTokenCacheForTests();

      const scenarios: Array<{
        name: string;
        errorMessage: string;
        withConversation?: boolean;
        opts: { profileError?: unknown; privateError?: unknown; muteError?: unknown };
      }> = [
        {
          name: 'profiles',
          errorMessage: 'profiles lookup failed',
          opts: { profileError: { message: 'profiles lookup failed' } },
        },
        {
          name: 'private',
          errorMessage: 'private details lookup failed',
          opts: { privateError: { message: 'private details lookup failed' } },
        },
        {
          name: 'mute',
          errorMessage: 'mute lookup failed',
          withConversation: true,
          opts: { muteError: { message: 'mute lookup failed' } },
        },
      ];

      for (const scenario of scenarios) {
        const row: OutboxRow = {
          id: `ob-${scenario.name}`,
          status: 'pending',
          attempt_count: 0,
          max_attempts: 5,
          next_retry_at: null,
          locked_at: null,
          updated_at: new Date().toISOString(),
          last_error: null,
        };
        let sendCalls = 0;
        const admin = makePushAdmin({
          row,
          ...scenario.opts,
          tokens: [{ id: 'tok-1', token: 'fcm-device-token-123456' }],
          deactivated: [],
        });

        const res = await handlePushNotificationRequest(
          makePushRequest({
            id: row.id,
            recipient_user_id: USER_ID,
            actor_user_id: OTHER_ID,
            notification_type: scenario.withConversation ? 'new_message' : 'contact_request',
            title: 'عنوان',
            body: 'نص',
            attempt_count: 0,
            max_attempts: 5,
            ...(scenario.withConversation
              ? {
                  data_payload: {
                    target_tab: 'chat',
                    target_conversation_id: CONV_ID,
                    sender_user_id: OTHER_ID,
                  },
                }
              : {}),
          }),
          {
            createAdminClient: () => admin as never,
            mintAccessToken: async () => 'oauth-tok',
            sendFcmMessage: async () => {
              sendCalls += 1;
              return { ok: true, status: 200 };
            },
          }
        );

        expect(res.status, scenario.name).toBe(500);
        expect(sendCalls, scenario.name).toBe(0);
        expect(row.status, scenario.name).toBe('failed');
        expect(row.locked_at, scenario.name).toBeNull();
        expect(String(row.last_error || ''), scenario.name).toContain(scenario.errorMessage);
      }
    });

    it('11. terminalizes a stale processing row at max_attempts without calling FCM', async () => {
      setPushEnv();
      const { handlePushNotificationRequest, clearFcmOAuthTokenCacheForTests } = await import(
        '../supabase/functions/send-push-notification/index.ts'
      );
      clearFcmOAuthTokenCacheForTests();

      const staleIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const row: OutboxRow = {
        id: 'ob-stuck-processing',
        status: 'processing',
        attempt_count: 5,
        max_attempts: 5,
        next_retry_at: null,
        locked_at: staleIso,
        updated_at: staleIso,
        last_error: 'FCM timeout',
      };
      let sendCalls = 0;
      const admin = makePushAdmin({
        row,
        tokens: [{ id: 'tok-1', token: 'fcm-device-token-123456' }],
        deactivated: [],
      });

      const res = await handlePushNotificationRequest(
        makePushRequest({
          id: 'ob-stuck-processing',
          recipient_user_id: USER_ID,
          actor_user_id: OTHER_ID,
          notification_type: 'contact_request',
          title: 'طلب',
          body: 'جديد',
          attempt_count: 5,
          max_attempts: 5,
        }),
        {
          createAdminClient: () => admin as never,
          mintAccessToken: async () => 'oauth-tok',
          sendFcmMessage: async () => {
            sendCalls += 1;
            return { ok: true, status: 200 };
          },
        }
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, skipped: 'max_attempts_reached' });
      expect(sendCalls).toBe(0);
      expect(row.status).toBe('failed');
      expect(row.locked_at).toBeNull();
      expect(row.next_retry_at).toBeNull();
      expect(row.last_error).toBe('max_attempts_reached');
    });
  });

  it('6. process-background-jobs dispatches requeued pending rows via send-push-notification and never re-sends sent/skipped rows', async () => {
    process.env.SUPABASE_URL = 'https://proj.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv-secret-token';
    process.env.BACKGROUND_JOBS_SECRET = 'worker-cron-secret';

    const fetchCalls: Array<{ url: string; auth: string; recordId: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const headers = (init?.headers || {}) as Record<string, string>;
        const parsed = JSON.parse(String(init?.body || '{}')) as {
          record?: { id?: string };
        };
        fetchCalls.push({
          url: String(url),
          auth: String(headers.Authorization || ''),
          recordId: String(parsed.record?.id || ''),
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const pendingRow = (id: string) => ({
      id,
      status: 'pending',
      recipient_user_id: USER_ID,
      notification_type: 'new_message',
      title: 'رسالة',
      body: 'مرحبًا',
      attempt_count: 1,
      max_attempts: 5,
    });

    const mockAdmin = {
      rpc: async (name: string) => {
        if (name === 'requeue_retryable_push_outbox') {
          return {
            data: [
              pendingRow('r1'),
              { ...pendingRow('r2'), status: 'sent' },
              { ...pendingRow('r3'), status: 'skipped' },
              pendingRow('r4'),
            ],
            error: null,
          };
        }
        if (name === 'prune_completed_push_outbox') return { data: 0, error: null };
        if (name === 'requeue_retryable_storage_cleanup') return { data: 0, error: null };
        if (name === 'claim_pending_storage_cleanup') return { data: [], error: null };
        return { data: 0, error: null };
      },
      from: () => ({
        select: () => ({
          in: async () => ({ count: 0, error: null }),
        }),
      }),
    };

    const { handleBackgroundJobsRequest } = await import(
      '../supabase/functions/process-background-jobs/index.ts'
    );

    const res = await handleBackgroundJobsRequest(
      new Request('https://fn.local', {
        method: 'POST',
        headers: { 'x-worker-secret': 'worker-cron-secret' },
      }),
      { createAdminClient: () => mockAdmin as never }
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.pushRequeued).toBe(4);
    expect(body.pushDispatched).toBe(2);
    expect(body.pushDispatchFailed).toBe(0);
    expect(fetchCalls.map((c) => c.recordId)).toEqual(['r1', 'r4']);
    for (const call of fetchCalls) {
      expect(call.url).toBe('https://proj.supabase.co/functions/v1/send-push-notification');
      expect(call.auth).toBe('Bearer srv-secret-token');
    }
  });

  describe('delete-account OTP consumption and Brevo delivery', () => {
    const pepper = 'otp-pepper-secret';

    function makeDeleteClients(
      otps: Array<Record<string, unknown>>,
      opts: {
        user?: Record<string, unknown>;
        onArchive?: () => { data: unknown; error: { message: string } | null } | null;
      } = {}
    ) {
      const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
      const deletedAuthIds: string[] = [];

      const adminClient = {
        from: (table: string) => {
          if (table === 'profiles') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: USER_ID, name: 'أحمد', deleted_at: null },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'account_deletion_otps') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: otps[0] ? { ...otps[0] } : null,
                    error: null,
                  }),
                }),
              }),
              upsert: async (payload: Record<string, unknown>) => {
                if (otps[0]) {
                  Object.assign(otps[0], payload);
                } else {
                  otps.push({ ...payload });
                }
                return { error: null };
              },
              insert: async (payload: Record<string, unknown>) => {
                if (otps.some((o) => o.user_id === payload.user_id)) {
                  return {
                    error: { code: '23505', message: 'duplicate key value violates unique constraint' },
                  };
                }
                otps.push({ ...payload });
                return { error: null };
              },
              update: (payload: Record<string, unknown>) => {
                const filters: Array<[string, unknown]> = [];
                const applyUpdate = () => {
                  const matched = otps.filter((o) => filters.every(([c, v]) => o[c] === v));
                  for (const row of matched) Object.assign(row, payload);
                  return matched.map((row) => ({ user_id: String(row.user_id) }));
                };
                const query = {
                  eq: (col: string, val: unknown) => {
                    filters.push([col, val]);
                    return query;
                  },
                  select: async () => ({ data: applyUpdate(), error: null }),
                  then: (resolve: (v: unknown) => unknown) => {
                    applyUpdate();
                    return Promise.resolve({ error: null }).then(resolve);
                  },
                };
                return query;
              },
              delete: () => {
                let filtered = [...otps];
                const query = {
                  eq: (col: string, val: unknown) => {
                    filtered = filtered.filter((r) => r[col] === val);
                    return query;
                  },
                  select: async () => {
                    const removed: Array<{ user_id: string }> = [];
                    for (const candidate of filtered) {
                      const idx = otps.findIndex(
                        (o) =>
                          o.user_id === candidate.user_id && o.otp_hash === candidate.otp_hash
                      );
                      if (idx >= 0) {
                        otps.splice(idx, 1);
                        removed.push({ user_id: String(candidate.user_id) });
                      }
                    }
                    return { data: removed, error: null };
                  },
                };
                return query;
              },
            };
          }
          return {};
        },
        storage: {
          from: () => ({
            list: async () => ({ data: [], error: null }),
            remove: async () => ({ error: null }),
          }),
        },
        rpc: async (fn: string, args: Record<string, unknown>) => {
          rpcCalls.push({ fn, args });
          if (fn === 'claim_pending_storage_cleanup') return { data: [], error: null };
          if (fn === 'execute_user_account_archive' && opts.onArchive) {
            const archiveOverride = opts.onArchive();
            if (archiveOverride) return archiveOverride;
          }
          return { data: true, error: null };
        },
        auth: {
          admin: {
            deleteUser: async (uid: string) => {
              deletedAuthIds.push(uid);
              return { data: { user: null }, error: null };
            },
          },
        },
      };

      const userClient = {
        auth: {
          getUser: async () => ({
            data: {
              user: {
                id: USER_ID,
                email: 'owner@meow.app',
                email_confirmed_at: '2026-01-01T00:00:00.000Z',
                ...(opts.user ?? {}),
              },
            },
            error: null,
          }),
        },
      };

      return { adminClient, userClient, rpcCalls, deletedAuthIds };
    }

    it('7. two concurrent confirm_delete requests with the same OTP: only one succeeds', async () => {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
      process.env.ACCOUNT_DELETION_OTP_SECRET = pepper;
      process.env.EMAIL_PROVIDER = 'brevo';
      process.env.BREVO_API_KEY = 'brevo-test-key';
      process.env.EMAIL_FROM = 'Meow <security@meow.app>';

      const now = 1_700_000_000_000;
      const otpHash = createHash('sha256').update(`654321:${USER_ID}:${pepper}`).digest('hex');
      const clients = makeDeleteClients([
        {
          user_id: USER_ID,
          otp_hash: otpHash,
          attempts: 0,
          expires_at: new Date(now + 120_000).toISOString(),
        },
      ]);

      const { handleDeleteAccountRequest } = await import(
        '../supabase/functions/delete-account/index.ts'
      );

      const makeReq = () =>
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'confirm_delete', otp: '654321', acknowledged: true }),
        });
      const deps = {
        createUserClient: () => clients.userClient as never,
        createAdminClient: () => clients.adminClient as never,
        nowMs: () => now,
      };

      const [first, second] = await Promise.all([
        handleDeleteAccountRequest(makeReq(), deps),
        handleDeleteAccountRequest(makeReq(), deps),
      ]);

      expect([first.status, second.status].sort()).toEqual([200, 400]);
      expect(clients.rpcCalls.filter((c) => c.fn === 'execute_user_account_archive')).toHaveLength(1);
      expect(clients.deletedAuthIds).toEqual([USER_ID]);
    });

    it('8. request_otp sends the OTP email through Brevo when EMAIL_PROVIDER=brevo', async () => {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
      process.env.ACCOUNT_DELETION_OTP_SECRET = pepper;
      process.env.EMAIL_PROVIDER = 'brevo';
      process.env.BREVO_API_KEY = 'brevo-test-key';
      process.env.EMAIL_FROM = 'Meow <security@meow.app>';

      const fetchCalls: Array<{ url: string; apiKey: string; body: Record<string, unknown> }> = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
          const headers = (init?.headers || {}) as Record<string, string>;
          fetchCalls.push({
            url: String(url),
            apiKey: String(headers['api-key'] || ''),
            body: JSON.parse(String(init?.body || '{}')) as Record<string, unknown>,
          });
          return new Response(JSON.stringify({ messageId: '<test@brevo>' }), { status: 201 });
        })
      );

      const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
      const clients = makeDeleteClients([]);
      const { handleDeleteAccountRequest } = await import(
        '../supabase/functions/delete-account/index.ts'
      );

      const res = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'request_otp' }),
        }),
        {
          createUserClient: () => clients.userClient as never,
          createAdminClient: () => clients.adminClient as never,
          generateOtp: () => '654321',
          nowMs: () => 1_700_000_000_000,
        }
      );

      expect(res.status).toBe(200);
      expect(fetchCalls).toHaveLength(1);
      expect(fetchCalls[0].url).toBe('https://api.brevo.com/v3/smtp/email');
      expect(fetchCalls[0].apiKey).toBe('brevo-test-key');
      expect(fetchCalls[0].body).toMatchObject({
        sender: { name: 'Meow', email: 'security@meow.app' },
        to: [{ email: 'owner@meow.app' }],
      });
      expect(String(fetchCalls[0].body.htmlContent || '')).toContain('654321');
      expect(String(fetchCalls[0].body.textContent || '')).toContain('654321');
      expect(String(fetchCalls[0].body.textContent || '')).toContain('10 دقائق');

      const logCall = infoSpy.mock.calls.find((args) => args[0] === '[Meow Email]');
      expect(logCall).toBeDefined();
      const logPayload = JSON.stringify(logCall?.[1] || {});
      expect(logPayload).toContain('"provider":"brevo"');
      expect(logPayload).toContain('"status":201');
      expect(logPayload).toContain('<test@brevo>');
      expect(logPayload).not.toContain('brevo-test-key');
      expect(logPayload).not.toContain('654321');
      expect(logPayload).not.toContain('owner@meow.app');
      infoSpy.mockRestore();
    });

    it('8b. maps Edge Function fetch/CORS failures cleanly without masking the real cause', async () => {
      vi.resetModules();
      vi.doMock('../src/services/supabaseClient.ts', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseClient: () => ({
          functions: {
            invoke: vi.fn(async () => ({
              data: null,
              error: {
                name: 'FunctionsFetchError',
                message: 'Failed to send a request to the Edge Function',
              },
            })),
          },
        }),
      }));

      const { requestAccountDeletionOtpInSupabase } = await import(
        '../src/services/accountManagementService.ts'
      );
      const res = await requestAccountDeletionOtpInSupabase();
      expect(res.success).toBe(false);
      expect(res.errorMessage).toContain('CORS');
      expect(res.errorMessage).toContain('ALLOWED_ORIGINS');

      vi.doUnmock('../src/services/supabaseClient.ts');
    });

    it('12. archive failure returns 503 with otpConsumed, new OTP works immediately, and unconfirmed email is rejected', async () => {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
      process.env.ACCOUNT_DELETION_OTP_SECRET = pepper;
      process.env.EMAIL_PROVIDER = 'brevo';
      process.env.BREVO_API_KEY = 'brevo-test-key';
      process.env.EMAIL_FROM = 'Meow <security@meow.app>';

      const now = 1_700_000_000_000;
      const oldHash = createHash('sha256').update(`111111:${USER_ID}:${pepper}`).digest('hex');
      const otps: Array<Record<string, unknown>> = [
        {
          user_id: USER_ID,
          otp_hash: oldHash,
          attempts: 0,
          expires_at: new Date(now + 120_000).toISOString(),
          last_sent_at: new Date(now).toISOString(),
        },
      ];

      let failArchive = true;
      let sentEmails = 0;
      const clients = makeDeleteClients(otps, {
        user: { email_confirmed_at: '2026-01-01T00:00:00.000Z' },
        onArchive: () => {
          if (failArchive) {
            failArchive = false;
            return { data: null, error: { message: 'archive failed' } };
          }
          return null;
        },
      });

      const { handleDeleteAccountRequest } = await import(
        '../supabase/functions/delete-account/index.ts'
      );

      let currentNow = now;
      const deps = {
        createUserClient: () => clients.userClient as never,
        createAdminClient: () => clients.adminClient as never,
        generateOtp: () => '222222',
        nowMs: () => currentNow,
        sendEmail: async () => {
          sentEmails += 1;
          return { ok: true, status: 200 };
        },
      };

      const confirmReq = (otp: string) =>
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'confirm_delete', otp, acknowledged: true }),
        });
      const requestOtpReq = () =>
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'request_otp' }),
        });

      const firstConfirm = await handleDeleteAccountRequest(confirmReq('111111'), deps);
      expect(firstConfirm.status).toBe(503);
      expect(await firstConfirm.json()).toMatchObject({ otpConsumed: true });
      // Consumed OTP is disabled in place instead of deleted, so last_sent_at keeps the cooldown.
      expect(otps).toHaveLength(1);
      expect(otps[0].attempts).toBe(5);

      // Same timestamp (within 45s cooldown) must reject a fresh OTP request
      const tooSoonRes = await handleDeleteAccountRequest(requestOtpReq(), deps);
      expect(tooSoonRes.status).toBe(429);
      expect(sentEmails).toBe(0);

      // After the 45s cooldown passes, a fresh OTP is allowed
      currentNow = now + 46_000;
      const freshOtpRes = await handleDeleteAccountRequest(requestOtpReq(), deps);
      expect(freshOtpRes.status).toBe(200);
      expect(sentEmails).toBe(1);
      expect(otps).toHaveLength(1);
      const newHash = createHash('sha256').update(`222222:${USER_ID}:${pepper}`).digest('hex');
      expect(otps[0].otp_hash).toBe(newHash);
      expect(otps[0].attempts).toBe(0);

      const finalConfirm = await handleDeleteAccountRequest(confirmReq('222222'), deps);
      expect(finalConfirm.status).toBe(200);
      expect(await finalConfirm.json()).toMatchObject({ ok: true, deleted: true });
      expect(clients.deletedAuthIds).toEqual([USER_ID]);

      // Unconfirmed email must be rejected before any OTP email is sent
      const unconfirmedClients = makeDeleteClients([], { user: { email_confirmed_at: null } });
      let unconfirmedEmails = 0;
      const unconfirmedRes = await handleDeleteAccountRequest(requestOtpReq(), {
        createUserClient: () => unconfirmedClients.userClient as never,
        createAdminClient: () => unconfirmedClients.adminClient as never,
        generateOtp: () => '333333',
        nowMs: () => now,
        sendEmail: async () => {
          unconfirmedEmails += 1;
          return { ok: true, status: 200 };
        },
      });
      expect(unconfirmedRes.status).toBe(400);
      expect(unconfirmedEmails).toBe(0);
    });

    it('14. 45s cooldown survives OTP expiry and max-attempt lockout (rows are kept, not deleted)', async () => {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
      process.env.ACCOUNT_DELETION_OTP_SECRET = pepper;
      process.env.EMAIL_PROVIDER = 'brevo';
      process.env.BREVO_API_KEY = 'brevo-test-key';
      process.env.EMAIL_FROM = 'Meow <security@meow.app>';

      const { handleDeleteAccountRequest } = await import(
        '../supabase/functions/delete-account/index.ts'
      );

      let currentNow = 1_700_000_000_000;
      let sentEmails = 0;
      const confirmReq = (otp: string) =>
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'confirm_delete', otp, acknowledged: true }),
        });
      const requestReq = () =>
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'request_otp' }),
        });

      // A) Expired OTP: confirm rejected, row kept, immediate resend blocked by cooldown
      const expiredHash = createHash('sha256').update(`444444:${USER_ID}:${pepper}`).digest('hex');
      const expiredOtps: Array<Record<string, unknown>> = [
        {
          user_id: USER_ID,
          otp_hash: expiredHash,
          attempts: 0,
          expires_at: new Date(currentNow - 1_000).toISOString(),
          last_sent_at: new Date(currentNow - 10_000).toISOString(),
        },
      ];
      const expiredClients = makeDeleteClients(expiredOtps);
      const expiredDeps = {
        createUserClient: () => expiredClients.userClient as never,
        createAdminClient: () => expiredClients.adminClient as never,
        generateOtp: () => '555555',
        nowMs: () => currentNow,
        sendEmail: async () => {
          sentEmails += 1;
          return { ok: true, status: 200 };
        },
      };
      const expiredRes = await handleDeleteAccountRequest(confirmReq('444444'), expiredDeps);
      expect(expiredRes.status).toBe(400);
      expect(expiredOtps).toHaveLength(1);
      const tooSoonExpired = await handleDeleteAccountRequest(requestReq(), expiredDeps);
      expect(tooSoonExpired.status).toBe(429);
      expect(sentEmails).toBe(0);

      // After the 45s cooldown passes, the expired OTP can be replaced
      currentNow += 36_000; // 46s after last_sent_at
      const afterCooldown = await handleDeleteAccountRequest(requestReq(), expiredDeps);
      expect(afterCooldown.status).toBe(200);
      expect(sentEmails).toBe(1);
      expect(expiredOtps[0].attempts).toBe(0);
      const freshHash = createHash('sha256').update(`555555:${USER_ID}:${pepper}`).digest('hex');
      expect(expiredOtps[0].otp_hash).toBe(freshHash);

      // B) 5th wrong OTP locks at attempts=5, keeps row, and immediate resend is blocked
      const lockNow = 1_700_000_100_000;
      currentNow = lockNow;
      const lockHash = createHash('sha256').update(`666666:${USER_ID}:${pepper}`).digest('hex');
      const lockOtps: Array<Record<string, unknown>> = [
        {
          user_id: USER_ID,
          otp_hash: lockHash,
          attempts: 4,
          expires_at: new Date(lockNow + 120_000).toISOString(),
          last_sent_at: new Date(lockNow).toISOString(),
        },
      ];
      const lockClients = makeDeleteClients(lockOtps);
      let lockSent = 0;
      const lockDeps = {
        createUserClient: () => lockClients.userClient as never,
        createAdminClient: () => lockClients.adminClient as never,
        generateOtp: () => '777777',
        nowMs: () => currentNow,
        sendEmail: async () => {
          lockSent += 1;
          return { ok: true, status: 200 };
        },
      };
      const lockRes = await handleDeleteAccountRequest(confirmReq('000000'), lockDeps);
      expect(lockRes.status).toBe(429);
      expect(lockOtps).toHaveLength(1);
      expect(lockOtps[0].attempts).toBe(5);
      const tooSoonLocked = await handleDeleteAccountRequest(requestReq(), lockDeps);
      expect(tooSoonLocked.status).toBe(429);
      expect(lockSent).toBe(0);

      currentNow = lockNow + 46_000;
      const afterLockCooldown = await handleDeleteAccountRequest(requestReq(), lockDeps);
      expect(afterLockCooldown.status).toBe(200);
      expect(lockSent).toBe(1);
      expect(lockOtps[0].attempts).toBe(0);
    });

    it('15. concurrent request_otp sends only one email and a failed send keeps the cooldown row intact', async () => {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
      process.env.ACCOUNT_DELETION_OTP_SECRET = pepper;
      process.env.EMAIL_PROVIDER = 'brevo';
      process.env.BREVO_API_KEY = 'brevo-test-key';
      process.env.EMAIL_FROM = 'Meow <security@meow.app>';

      const { handleDeleteAccountRequest } = await import(
        '../supabase/functions/delete-account/index.ts'
      );
      const requestReq = () =>
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'request_otp' }),
        });
      const now = 1_700_000_200_000;

      // A) No row yet: two concurrent requests race on the PK insert -> one 200, one 429
      const raceOtps: Array<Record<string, unknown>> = [];
      const raceClients = makeDeleteClients(raceOtps);
      let sentEmails = 0;
      const raceDeps = {
        createUserClient: () => raceClients.userClient as never,
        createAdminClient: () => raceClients.adminClient as never,
        generateOtp: () => '888888',
        nowMs: () => now,
        sendEmail: async () => {
          sentEmails += 1;
          return { ok: true, status: 200 };
        },
      };
      const [r1, r2] = await Promise.all([
        handleDeleteAccountRequest(requestReq(), raceDeps),
        handleDeleteAccountRequest(requestReq(), raceDeps),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([200, 429]);
      expect(sentEmails).toBe(1);
      expect(raceOtps).toHaveLength(1);

      // B) Failed send keeps the reservation row so the cooldown cannot be reset
      const failOtps: Array<Record<string, unknown>> = [];
      const failClients = makeDeleteClients(failOtps);
      let failAttempts = 0;
      const failDeps = {
        createUserClient: () => failClients.userClient as never,
        createAdminClient: () => failClients.adminClient as never,
        generateOtp: () => '999999',
        nowMs: () => now,
        sendEmail: async () => {
          failAttempts += 1;
          return { ok: false, status: 502, errorText: 'provider down' };
        },
      };
      const failed = await handleDeleteAccountRequest(requestReq(), failDeps);
      expect(failed.status).toBe(502);
      expect(failAttempts).toBe(1);
      expect(failOtps).toHaveLength(1);
      expect(failOtps[0].last_sent_at).toBe(new Date(now).toISOString());
      const retryTooSoon = await handleDeleteAccountRequest(requestReq(), failDeps);
      expect(retryTooSoon.status).toBe(429);
      expect(failAttempts).toBe(1);
    });
  });

  it('13. process-background-jobs counts one 502 dispatch failure, continues other rows, and accepts an empty body row', async () => {
    process.env.SUPABASE_URL = 'https://proj.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv-secret-token';
    process.env.BACKGROUND_JOBS_SECRET = 'worker-cron-secret';

    const fetchCalls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body || '{}')) as {
          record?: { id?: string; body?: string };
        };
        const id = String(parsed.record?.id || '');
        fetchCalls.push(id);
        if (id === 'bad') {
          return new Response(JSON.stringify({ error: 'FCM unavailable' }), { status: 502 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      })
    );

    const row = (id: string, body: string) => ({
      id,
      status: 'pending',
      recipient_user_id: USER_ID,
      notification_type: 'new_message',
      title: 'رسالة',
      body,
      attempt_count: 1,
      max_attempts: 5,
    });

    const mockAdmin = {
      rpc: async (name: string) => {
        if (name === 'requeue_retryable_push_outbox') {
          return {
            data: [row('empty-body', ''), row('bad', 'نص'), row('good', 'نص آخر')],
            error: null,
          };
        }
        return { data: 0, error: null };
      },
      from: () => ({
        select: () => ({
          in: async () => ({ count: 0, error: null }),
        }),
      }),
    };

    const { handleBackgroundJobsRequest } = await import(
      '../supabase/functions/process-background-jobs/index.ts'
    );

    const res = await handleBackgroundJobsRequest(
      new Request('https://fn.local', {
        method: 'POST',
        headers: { 'x-worker-secret': 'worker-cron-secret' },
      }),
      { createAdminClient: () => mockAdmin as never }
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.pushRequeued).toBe(3);
    expect(body.pushDispatched).toBe(2);
    expect(body.pushDispatchFailed).toBe(1);
    expect([...fetchCalls].sort()).toEqual(['bad', 'empty-body', 'good']);
    expect(
      (body.warnings as string[]).some((w) => w.includes('dispatch_push'))
    ).toBe(true);
  });
});
