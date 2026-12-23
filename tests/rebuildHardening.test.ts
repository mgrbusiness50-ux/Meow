import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DIRECT_USER_STORAGE_BUCKETS,
  computeStorageRetryIso,
  drainStorageCleanupQueue,
} from '../supabase/functions/_shared/accountCleanup.ts';
import {
  resolveEmailProviderConfig,
  sendTransactionalEmail,
} from '../supabase/functions/_shared/emailProvider.ts';
import {
  buildCorsHeaders,
  handleCorsPreflight,
  sanitizeShortError,
} from '../supabase/functions/_shared/http.ts';
import {
  CHAT_DRAFTS_STORAGE_KEY,
  readStoredChatDrafts,
  readStoredRecord,
  readStoredStringArray,
  readStoredStringSet,
  writeStoredChatDrafts,
} from '../src/store/storageHelpers.ts';
import { createUnauthenticatedUserProfile } from '../src/store/sessionDetection.ts';
import { attachClinicEvents, renderClinicView } from '../src/ui/views/ClinicView.ts';
import { attachStoreEvents, renderStoreView } from '../src/ui/views/StoreView.ts';
import { MAIN_TAB_ORDER, state } from '../src/state.ts';

const ROOT = resolve(process.cwd());
const ADMIN_UID = '11111111-1111-4111-8111-111111111111';
const USER_UID = '22222222-2222-4222-8222-222222222222';
const RECORD_ID = '33333333-3333-4333-8333-333333333333';

function setDenoEnv(vars: Record<string, string | undefined>): void {
  (globalThis as { Deno?: { env: { get: (k: string) => string | undefined } } }).Deno = {
    env: {
      get: (k: string) => vars[k],
    },
  };
}

describe('Meow Consolidated Rebuild & Clean Code Hardening', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
    delete (globalThis as { Deno?: unknown }).Deno;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('https://esm.sh/@supabase/supabase-js@2.49.1');
    delete (globalThis as { Deno?: unknown }).Deno;
    document.body.innerHTML = '';
  });

  it('1. Redesign 003 enforces REVOKE ... FROM authenticated syntax for admin_soft_delete_pet', () => {
    const sql = readFileSync(
      resolve(ROOT, 'supabase/redesign/003_functions_triggers_and_workers.sql'),
      'utf8'
    );
    expect(sql).not.toMatch(/REVOKE\b[^;]*\bTO\s+authenticated/i);
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) FROM PUBLIC;'
    );
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) FROM anon;'
    );
    expect(sql).toContain(
      'REVOKE ALL ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) FROM authenticated;'
    );
  });

  it('2. PWA manifest.json is valid Arabic RTL and index.html contains no bolt.new OG URLs', () => {
    const manifestRaw = readFileSync(resolve(ROOT, 'public/manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw) as {
      dir?: string;
      lang?: string;
      icons?: Array<{ src?: string }>;
    };
    expect(manifest.dir).toBe('rtl');
    expect(manifest.lang).toBe('ar');
    expect(manifest.icons?.some((i) => i.src === '/assets/meow-logo.png')).toBe(true);

    const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
    expect(html).not.toContain('bolt.new');
    expect(html).toContain('rel="manifest" href="/manifest.json"');

    const androidManifest = readFileSync(
      resolve(ROOT, 'android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    expect(androidManifest).toContain('android:allowBackup="false"');
  });

  it('3. Shared ComingSoonView preserves exact ClinicView & StoreView IDs, markup, and local-only handlers', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const clinicSpy = vi.spyOn(state, 'requestClinicNotify').mockImplementation(() => {});
    const storeSpy = vi.spyOn(state, 'requestStoreNotify').mockImplementation(() => {});

    document.body.innerHTML = renderClinicView();
    expect(document.querySelector('[data-purpose="empty-messages-state"]')).not.toBeNull();
    expect(document.getElementById('clinic-notify-btn')).not.toBeNull();
    expect(document.getElementById('clinic-notify-text')).not.toBeNull();
    attachClinicEvents();
    document.getElementById('clinic-notify-btn')?.click();
    expect(clinicSpy).toHaveBeenCalledTimes(1);

    document.body.innerHTML = renderStoreView();
    expect(document.querySelector('[data-purpose="empty-messages-state"]')).not.toBeNull();
    expect(document.getElementById('store-notify-btn')).not.toBeNull();
    expect(document.getElementById('store-notify-text')).not.toBeNull();
    attachStoreEvents();
    document.getElementById('store-notify-btn')?.click();
    expect(storeSpy).toHaveBeenCalledTimes(1);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('4. _shared/http.ts fails closed in production CORS, blocks wildcard bypass, supports explicit dev & Android WebView origins, and redacts secrets', async () => {
    // Unset ALLOWED_ORIGINS in default/production mode -> fail closed (NO '*')
    const prodHeaders = buildCorsHeaders(
      new Request('https://fn.local', { headers: { Origin: 'https://any.example' } })
    );
    expect(prodHeaders['Access-Control-Allow-Origin']).toBeUndefined();

    const prodPreflight = handleCorsPreflight(
      new Request('https://fn.local', {
        method: 'OPTIONS',
        headers: { Origin: 'https://any.example' },
      })
    );
    expect(prodPreflight.status).toBe(403);
    expect(prodPreflight.headers.get('Access-Control-Allow-Origin')).toBeNull();

    // Server-to-server / native request without Origin header still succeeds without '*'
    const noOriginPreflight = handleCorsPreflight(
      new Request('https://fn.local', { method: 'OPTIONS' })
    );
    expect(noOriginPreflight.status).toBe(200);
    expect(noOriginPreflight.headers.get('Access-Control-Allow-Origin')).toBeNull();

    // Wildcard bypass attempt in ALLOWED_ORIGINS is ignored
    setDenoEnv({ ALLOWED_ORIGINS: '*, https://app.meow.eg, https://localhost/' });
    const wildcardAttempt = handleCorsPreflight(
      new Request('https://fn.local', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      })
    );
    expect(wildcardAttempt.status).toBe(403);

    // Capacitor Android WebView origin (https://localhost) allowed when explicitly configured
    const androidAllowed = handleCorsPreflight(
      new Request('https://fn.local', {
        method: 'OPTIONS',
        headers: { Origin: 'https://localhost' },
      })
    );
    expect(androidAllowed.status).toBe(200);
    expect(androidAllowed.headers.get('Access-Control-Allow-Origin')).toBe('https://localhost');

    // Explicit dev flag enables bounded local origins only when not production
    setDenoEnv({ ENVIRONMENT: 'development' });
    const devLocalAllowed = buildCorsHeaders(
      new Request('https://fn.local', { headers: { Origin: 'http://localhost:3000' } })
    );
    expect(devLocalAllowed['Access-Control-Allow-Origin']).toBe('http://localhost:3000');
    const devExternalBlocked = handleCorsPreflight(
      new Request('https://fn.local', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      })
    );
    expect(devExternalBlocked.status).toBe(403);

    // Production overrides CORS_ALLOW_DEV_LOCALHOST=true (no bypass in prod)
    setDenoEnv({ ENVIRONMENT: 'production', CORS_ALLOW_DEV_LOCALHOST: 'true' });
    const prodOverrideBlocked = handleCorsPreflight(
      new Request('https://fn.local', {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:3000' },
      })
    );
    expect(prodOverrideBlocked.status).toBe(403);

    const cleaned = sanitizeShortError(
      'Fail Bearer abc.def.ghi key=re_1234567890 other=xkeysib-abcdef123456\nline2'
    );
    expect(cleaned).not.toContain('abc.def.ghi');
    expect(cleaned).not.toContain('re_1234567890');
    expect(cleaned).not.toContain('xkeysib-abcdef123456');
    expect(cleaned).not.toContain('\n');
  });

  it('5. _shared/emailProvider.ts defaults to Resend, blocks onboarding@resend.dev, and switches to Brevo cleanly', async () => {
    const onboardingConfig = resolveEmailProviderConfig((k) => {
      if (k === 'RESEND_API_KEY') return 're_test_dummy';
      if (k === 'EMAIL_FROM') return 'Meow <onboarding@resend.dev>';
      return '';
    });
    expect(onboardingConfig.provider).toBe('resend');
    expect(onboardingConfig.configured).toBe(false);
    expect(onboardingConfig.missingReason).toBe('missing_email_from');

    const brevoConfig = resolveEmailProviderConfig((k) => {
      if (k === 'EMAIL_PROVIDER') return 'brevo';
      if (k === 'BREVO_API_KEY') return 'xkeysib-test-dummy';
      if (k === 'EMAIL_FROM') return 'Meow Support <noreply@meow.eg>';
      return '';
    });
    expect(brevoConfig.provider).toBe('brevo');
    expect(brevoConfig.configured).toBe(true);
    expect(brevoConfig.senderName).toBe('Meow Support');
    expect(brevoConfig.senderEmail).toBe('noreply@meow.eg');

    const captured: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      captured.push({
        url: String(input),
        headers: (init?.headers as Record<string, string>) || {},
        body: JSON.parse(String(init?.body || '{}')) as Record<string, unknown>,
      });
      return new Response('{}', { status: 201 });
    });

    const resResend = await sendTransactionalEmail(
      {
        provider: 'resend',
        apiKey: 're_fake',
        emailFrom: 'Meow <noreply@meow.eg>',
        senderName: 'Meow',
        senderEmail: 'noreply@meow.eg',
      },
      { to: 'mgrbusiness50@gmail.com', subject: 'Test', html: '<p>Hi</p>' }
    );
    expect(resResend.ok).toBe(true);
    expect(captured[0].url).toBe('https://api.resend.com/emails');
    expect(captured[0].headers.Authorization).toBe('Bearer re_fake');

    const resBrevo = await sendTransactionalEmail(brevoConfig, {
      to: 'mgrbusiness50@gmail.com',
      subject: 'Brevo Test',
      html: '<p>Hi Brevo</p>',
      replyTo: 'user@example.com',
    });
    expect(resBrevo.ok).toBe(true);
    expect(captured[1].url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(captured[1].headers['api-key']).toBe('xkeysib-test-dummy');
    expect(captured[1].body.htmlContent).toBe('<p>Hi Brevo</p>');
    expect(captured[1].body.replyTo).toEqual({ email: 'user@example.com' });
  });

  it('6. send-support-email fails CLOSED (503 retryable) when rate-limit queries fail or throw', async () => {
    vi.resetModules();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    setDenoEnv({
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_ANON_KEY: 'anon-key',
      SUPABASE_SERVICE_ROLE_KEY: 'service-key',
      RESEND_API_KEY: 're_test_key',
      EMAIL_FROM: 'Meow Support <support@meow.eg>',
      SUPPORT_TO_EMAIL: 'mgrbusiness50@gmail.com',
    });

    const makeMockClient = (mode: 'error' | 'throw') => ({
      auth: {
        getUser: async () => ({ data: { user: { id: USER_UID } }, error: null }),
      },
      from: (table: string) => ({
        select: (_cols: string, opts?: { count?: string; head?: boolean }) => {
          if (opts?.head) {
            return {
              eq: () => ({
                eq: () => ({
                  gte: async () => {
                    if (mode === 'throw') throw new Error('db timeout');
                    return { count: null, error: { message: 'count query failed' } };
                  },
                }),
              }),
            };
          }
          return {
            eq: () => ({
              maybeSingle: async () => ({
                data:
                  table === 'support_messages'
                    ? {
                        id: RECORD_ID,
                        user_id: USER_UID,
                        sender_name: 'Test',
                        category: 'general',
                        subject: 'Help',
                        message: 'Hello',
                        email_notified: false,
                        email_status: 'pending',
                        email_attempt_count: 0,
                        email_last_attempt_at: null,
                        created_at: '2026-12-19T00:00:00.000Z',
                      }
                    : null,
                error: null,
              }),
            }),
          };
        },
        update: () => ({ eq: async () => ({ error: null }) }),
      }),
    });

    for (const mode of ['error', 'throw'] as const) {
      vi.resetModules();
      vi.doMock('https://esm.sh/@supabase/supabase-js@2.49.1', () => ({
        createClient: () => makeMockClient(mode),
      }));
      const { handleAdminNotificationRequest } = await import(
        '../supabase/functions/send-support-email/index.ts'
      );
      const res = await handleAdminNotificationRequest(
        new Request('https://fn.local', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer user-jwt',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ kind: 'support', recordId: RECORD_ID }),
        })
      );
      expect(res.status).toBe(503);
      const payload = (await res.json()) as { retryable?: boolean };
      expect(payload.retryable).toBe(true);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('7. admin-moderation list_overview skips user_private_details completely when 0 profiles match', async () => {
    vi.resetModules();
    vi.doMock('https://esm.sh/@supabase/supabase-js@2.49.1', () => ({
      createClient: () => {
        throw new Error('should use injected client');
      },
    }));
    const { handleAdminModerationRequest } = await import(
      '../supabase/functions/admin-moderation/index.ts'
    );

    setDenoEnv({
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_ANON_KEY: 'anon-key',
      SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    });

    const queriedTables: string[] = [];
    const mockAdmin = {
      from: (table: string) => {
        queriedTables.push(table);
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: ADMIN_UID, role: 'admin', deleted_at: null },
                  error: null,
                }),
              }),
              is: () => ({
                order: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          };
        }
        if (table === 'pets') {
          return {
            select: () => ({
              is: () => ({
                order: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          };
        }
        if (table === 'user_role_assignments') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({
                  data: [{ user_id: ADMIN_UID, role_id: 'role-admin', is_active: true, expires_at: null, revoked_at: null }],
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'admin_roles') {
          return {
            select: () => ({
              in: async () => ({
                data: [{ id: 'role-admin', code: 'admin', is_active: true }],
                error: null,
              }),
            }),
          };
        }
        throw new Error(`Unexpected query on table ${table}`);
      },
    };

    const res = await handleAdminModerationRequest(
      new Request('https://fn.local', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer admin-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'list_overview' }),
      }),
      {
        createUserClient: () =>
          ({
            auth: {
              getUser: async () => ({ data: { user: { id: ADMIN_UID } }, error: null }),
            },
          }) as never,
        createAdminClient: () => mockAdmin as never,
      }
    );

    expect(res.status).toBe(200);
    expect(queriedTables).not.toContain('user_private_details');
  });

  it('8. accountCleanup excludes shared buckets from blind deletion, caps backoff, and writes next_retry_at directly', async () => {
    expect(DIRECT_USER_STORAGE_BUCKETS).not.toContain('pet-photos');
    expect(DIRECT_USER_STORAGE_BUCKETS).not.toContain('chat-media');

    const baseNow = Date.UTC(2026, 11, 19, 10, 0, 0);
    expect(Date.parse(computeStorageRetryIso(1, baseNow)) - baseNow).toBe(30_000);
    expect(Date.parse(computeStorageRetryIso(2, baseNow)) - baseNow).toBe(60_000);
    expect(Date.parse(computeStorageRetryIso(99, baseNow)) - baseNow).toBe(480_000);

    const updatePayloads: Array<Record<string, unknown>> = [];
    const mockAdmin = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              limit: async () => ({
                data: [
                  {
                    id: 'row-1',
                    bucket: 'pet-photos',
                    object_path: `${USER_UID}/photo.jpg`,
                    owner_user_id: USER_UID,
                    attempt_count: 1,
                  },
                ],
                error: null,
              }),
            }),
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          updatePayloads.push(payload);
          return {
            eq: async () => ({ error: null }),
          };
        },
      }),
    };

    const result = await drainStorageCleanupQueue(
      mockAdmin,
      {
        from: () => ({
          remove: async () => ({ error: { message: 'temporary storage failure' } }),
        }),
      },
      USER_UID,
      baseNow
    );

    expect(result.deletedCount).toBe(0);
    expect(result.failedCount).toBe(1);
    expect(updatePayloads).toHaveLength(1);
    expect(updatePayloads[0]).toHaveProperty('next_retry_at');
    expect(updatePayloads[0].status).toBe('failed');
  });

  it('9. process-background-jobs rejects user JWTs and runs all maintenance tasks with worker secret or service_role', async () => {
    vi.resetModules();
    vi.doMock('https://esm.sh/@supabase/supabase-js@2.49.1', () => ({
      createClient: () => {
        throw new Error('should use injected client');
      },
    }));
    const { handleBackgroundJobsRequest } = await import(
      '../supabase/functions/process-background-jobs/index.ts'
    );

    setDenoEnv({
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'srv-secret-token',
      BACKGROUND_JOBS_SECRET: 'worker-cron-secret',
    });

    const unauth = await handleBackgroundJobsRequest(
      new Request('https://fn.local', { method: 'POST' })
    );
    expect(unauth.status).toBe(401);

    const userJwt = await handleBackgroundJobsRequest(
      new Request('https://fn.local', {
        method: 'POST',
        headers: { Authorization: 'Bearer regular-user-jwt' },
      })
    );
    expect(userJwt.status).toBe(401);

    const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const removedPaths: string[] = [];
    const dispatchedPushIds: string[] = [];
    let storageClaimedOnce = false;
    const mockAdmin = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        rpcCalls.push({ name, args });
        if (name === 'requeue_retryable_push_outbox') {
          // Matches 007 hardened SETOF recovery return shape
          return {
            data: [
              {
                id: 'p1',
                status: 'pending',
                recipient_user_id: USER_UID,
                notification_type: 'new_message',
                title: 'title-1',
                body: 'body-1',
                attempt_count: 1,
                max_attempts: 5,
              },
              {
                id: 'p2',
                status: 'pending',
                recipient_user_id: USER_UID,
                notification_type: 'new_message',
                title: 'title-2',
                body: 'body-2',
                attempt_count: 2,
                max_attempts: 5,
              },
              {
                id: 'p3',
                status: 'pending',
                recipient_user_id: USER_UID,
                notification_type: 'new_message',
                title: 'title-3',
                body: 'body-3',
                attempt_count: 3,
                max_attempts: 5,
              },
            ],
            error: null,
          };
        }
        if (name === 'prune_completed_push_outbox') return { data: 12, error: null };
        if (name === 'requeue_retryable_storage_cleanup') return { data: 2, error: null };
        if (name === 'claim_pending_storage_cleanup') {
          if (storageClaimedOnce) return { data: [], error: null };
          storageClaimedOnce = true;
          return {
            data: [
              {
                id: 'sq-1',
                bucket: 'pet-photos',
                object_path: `${USER_UID}/old.jpg`,
                attempt_count: 0,
                owner_user_id: USER_UID,
              },
            ],
            error: null,
          };
        }
        return { data: 0, error: null };
      },
      from: (table: string) => {
        if (table === 'storage_cleanup_queue') {
          return {
            update: () => ({
              in: async () => ({ error: null }),
              eq: async () => ({ error: null }),
            }),
          };
        }
        return {
          select: () => ({
            in: async () => ({
              count: table === 'support_messages' ? 1 : table === 'email_delivery_outbox' ? 1 : 0,
              error: null,
            }),
          }),
        };
      },
      storage: {
        from: () => ({
          remove: async (paths: string[]) => {
            removedPaths.push(...paths);
            return { error: null };
          },
        }),
      },
    };

    const okSecret = await handleBackgroundJobsRequest(
      new Request('https://fn.local', {
        method: 'POST',
        headers: { 'x-worker-secret': 'worker-cron-secret' },
      }),
      {
        createAdminClient: () => mockAdmin as never,
        dispatchPushRow: async (row) => {
          dispatchedPushIds.push(String(row.id));
          return { ok: true };
        },
      }
    );
    expect(okSecret.status).toBe(200);
    const body = (await okSecret.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.pushRequeued).toBe(3);
    expect(body.pushDispatched).toBe(3);
    expect(body.pushDispatchFailed).toBe(0);
    expect(dispatchedPushIds).toEqual(['p1', 'p2', 'p3']);
    expect(body.pushPruned).toBe(12);
    expect(body.storageRequeued).toBe(2);
    expect(body.storageDeleted).toBe(1);
    expect(body.pendingSupportEmails).toBe(1);
    expect(body.pendingReportEmails).toBe(0);
    expect(body.warnings).toEqual([]);
    expect(rpcCalls).toEqual([
      {
        name: 'requeue_retryable_push_outbox',
        args: { p_batch_limit: 25, p_stale_processing_seconds: 120 },
      },
      { name: 'prune_completed_push_outbox', args: { p_retention_days: 14 } },
      { name: 'requeue_retryable_storage_cleanup', args: { p_limit: 100 } },
      {
        name: 'claim_pending_storage_cleanup',
        args: { p_limit: 200, p_stale_seconds: 300 },
      },
    ]);
    expect(removedPaths).toEqual([`${USER_UID}/old.jpg`]);

    // Second concurrent/overlapping run must NOT delete sq-1 a second time
    const okServiceRole = await handleBackgroundJobsRequest(
      new Request('https://fn.local', {
        method: 'POST',
        headers: { Authorization: 'Bearer srv-secret-token' },
      }),
      {
        createAdminClient: () => mockAdmin as never,
        dispatchPushRow: async () => ({
          ok: false,
          status: 502,
          error: 'push_dispatch_http_502',
        }),
      }
    );
    expect(okServiceRole.status).toBe(200);
    const secondBody = (await okServiceRole.json()) as Record<string, unknown>;
    expect(secondBody.storageDeleted).toBe(0);
    expect(secondBody.pushDispatched).toBe(0);
    expect(secondBody.pushDispatchFailed).toBe(3);
    expect(
      (secondBody.warnings as string[]).some((w) => w.includes('dispatch_push'))
    ).toBe(true);
    expect(removedPaths).toEqual([`${USER_UID}/old.jpg`]);
    expect(JSON.stringify(secondBody)).not.toContain('srv-secret-token');

    // Response never leaks service_role key
    expect(JSON.stringify(body)).not.toContain('srv-secret-token');
    expect(JSON.stringify(body)).not.toContain('worker-cron-secret');
    expect(JSON.stringify(secondBody)).not.toContain('worker-cron-secret');
  });

  it('10. supabase/redesign SQL is a complete unified baseline: 20 tables with RLS, 6 aligned buckets, all RPCs & triggers, search_path guards, zero duplicates, and zero secrets', () => {
    const schemaSql = readFileSync(resolve(ROOT, 'supabase/redesign/001_clean_schema.sql'), 'utf8');
    const rlsSql = readFileSync(
      resolve(ROOT, 'supabase/redesign/002_security_rls_and_storage.sql'),
      'utf8'
    );
    const funcsSql = readFileSync(
      resolve(ROOT, 'supabase/redesign/003_functions_triggers_and_workers.sql'),
      'utf8'
    );
    const combined = `${schemaSql}\n${rlsSql}\n${funcsSql}`;

    const expectedTables = [
      'profiles',
      'user_private_details',
      'pets',
      'group_adoption_members',
      'health_records',
      'saved_pets',
      'contact_requests',
      'conversations',
      'conversation_user_state',
      'messages',
      'notifications',
      'blocked_users',
      'reports',
      'support_messages',
      'user_custom_stickers',
      'user_push_tokens',
      'push_notification_outbox',
      'account_deletion_otps',
      'admin_moderation_logs',
      'storage_cleanup_queue',
    ];
    for (const t of expectedTables) {
      expect(schemaSql).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
      expect(rlsSql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
    }

    // Critical legacy column compatibility assertions
    const expectedColumns: Array<[string, RegExp]> = [
      ['group_adoption_members.linked_pet_id', /\blinked_pet_id\s+uuid/i],
      ['health_records.clinic_name', /\bclinic_name\s+text/i],
      ['contact_requests.sender_id', /\bsender_id\s+uuid/i],
      ['contact_requests.receiver_id', /\breceiver_id\s+uuid/i],
      ['contact_requests.sender_pet_id', /\bsender_pet_id\s+uuid/i],
      ['contact_requests.receiver_pet_id', /\breceiver_pet_id\s+uuid/i],
      ['conversations.pet_type', /\bpet_type\s+text/i],
      ['conversations.last_message', /\blast_message\s+text/i],
      ['conversation_user_state.pinned_at', /\bpinned_at\s+timestamptz/i],
      ['conversation_user_state.welcome_celebrated', /\bwelcome_celebrated\s+boolean/i],
      ['messages.edited_at', /\bedited_at\s+timestamptz/i],
      ['messages.reply_to_sender_name', /\breply_to_sender_name\s+text/i],
      ['notifications.dedupe_key', /\bdedupe_key\s+text/i],
      ['blocked_users.blocked_user_avatar', /\bblocked_user_avatar\s+text/i],
      ['reports.email_status', /\bemail_status\s+text/i],
      ['support_messages.attachment_path', /\battachment_path\s+text/i],
      ['user_custom_stickers.title', /\btitle\s+text/i],
      ['user_push_tokens.app_version', /\bapp_version\s+text/i],
      ['user_push_tokens.last_seen_at', /\blast_seen_at\s+timestamptz/i],
      ['user_push_tokens.device_label', /\bdevice_label\s+text/i],
    ];
    for (const [label, pattern] of expectedColumns) {
      expect(schemaSql, `Missing column ${label}`).toMatch(pattern);
    }
    expect(schemaSql).toContain("'processing'");
    expect(schemaSql).toContain('supabase_realtime');
    expect(schemaSql).toContain('REPLICA IDENTITY FULL');

    const expectedBuckets: Array<[string, number]> = [
      ['avatars', 5242880],
      ['pet-photos', 12582912],
      ['custom-stickers', 4194304],
      ['support-attachments', 12582912],
      ['report-attachments', 8388608],
      ['chat-media', 26214400],
    ];
    for (const [bucket, limit] of expectedBuckets) {
      expect(rlsSql).toContain(`'${bucket}'`);
      expect(rlsSql).toContain(String(limit));
    }
    expect(rlsSql).toContain("name NOT LIKE '%..%'");
    expect(rlsSql).toContain('GRANT UPDATE (status, deleted_at, text, edited_at) ON public.messages');
    expect(rlsSql).toContain('messages_update_sender_edit');
    expect(rlsSql).toContain('messages_update_sender_soft_delete');
    expect(rlsSql).toContain('messages_update_recipient_read');

    // Every required function across 002 + 003
    const requiredFunctions = [
      'is_admin',
      'is_not_blocked',
      'get_my_profile_role',
      'set_updated_at',
      'sync_profile_privacy_flags',
      'protect_profile_role',
      'handle_new_auth_user',
      'get_owner_phone_if_allowed',
      'hide_conversation_for_me',
      'mark_conversation_read',
      'mark_messages_delivered',
      'handle_pet_soft_delete',
      'cascade_pet_soft_delete',
      'validate_group_adoption_member',
      'validate_contact_request_insert',
      'validate_contact_request_update',
      'handle_contact_request_created',
      'handle_contact_request_accepted',
      'ensure_conversation_user_state_rows',
      'validate_message_insert',
      'protect_message_update',
      'handle_new_message_events',
      'sync_conversation_last_message_on_message_update',
      'protect_conversation_user_state',
      'protect_notification_update',
      'enforce_report_rate_limit',
      'enforce_support_message_rate_limit',
      'protect_report_immutable_fields',
      'protect_support_message_fields',
      'register_my_push_token',
      'enqueue_external_push_for_notification',
      'set_push_outbox_retry_schedule',
      'requeue_retryable_push_outbox',
      'prune_completed_push_outbox',
      'decode_uri_component_safe',
      'extract_storage_object_path',
      'enqueue_pet_storage_paths_for_cleanup',
      'enqueue_user_storage_paths_for_cleanup',
      'set_storage_cleanup_retry_schedule',
      'requeue_retryable_storage_cleanup',
      'claim_pending_storage_cleanup',
      'execute_user_account_archive',
      'admin_soft_delete_pet',
    ];
    const definedFunctions = new Set<string>();
    for (const match of `${rlsSql}\n${funcsSql}`.matchAll(
      /CREATE OR REPLACE FUNCTION public\.([a-z0-9_]+)\s*\(/gi
    )) {
      const fnName = match[1];
      expect(definedFunctions.has(fnName), `Duplicate function ${fnName}`).toBe(false);
      definedFunctions.add(fnName);
    }
    for (const fn of requiredFunctions) {
      expect(definedFunctions.has(fn), `Missing function public.${fn}`).toBe(true);
    }

    // Every PERFORM public.<fn> call must resolve to a defined function
    for (const match of funcsSql.matchAll(/PERFORM\s+public\.([a-z0-9_]+)\s*\(/gi)) {
      expect(
        definedFunctions.has(match[1]),
        `Unresolved PERFORM public.${match[1]}()`
      ).toBe(true);
    }

    // Every SECURITY DEFINER function must explicitly set search_path = public
    for (const block of `${rlsSql}\n${funcsSql}`.split(/CREATE OR REPLACE FUNCTION /i).slice(1)) {
      const header = block.slice(0, block.indexOf('AS $$'));
      if (/SECURITY\s+DEFINER/i.test(header)) {
        const fnName = header.match(/public\.([a-z0-9_]+)/i)?.[1] ?? 'unknown';
        expect(header, `SECURITY DEFINER missing SET search_path = public on ${fnName}`).toMatch(
          /SET\s+search_path\s*=\s*public/i
        );
      }
    }

    // Zero duplicate CREATE TRIGGER names (strip SQL line comments first)
    const funcsSqlNoComments = funcsSql.replace(/--.*$/gm, '');
    const triggerNames = new Set<string>();
    for (const match of funcsSqlNoComments.matchAll(/CREATE TRIGGER\s+([a-z0-9_]+)/gi)) {
      expect(triggerNames.has(match[1]), `Duplicate trigger ${match[1]}`).toBe(false);
      triggerNames.add(match[1]);
    }
    expect(triggerNames.size).toBe(36);

    // Every updated_at trigger must attach ONLY to a table that declares updated_at
    const tablesWithUpdatedAt = new Set<string>();
    for (const tblMatch of schemaSql.matchAll(
      /CREATE TABLE IF NOT EXISTS public\.([a-z0-9_]+)\s*\(([\s\S]*?)\n\);/gi
    )) {
      if (/\bupdated_at\s+timestamptz/i.test(tblMatch[2])) {
        tablesWithUpdatedAt.add(tblMatch[1]);
      }
    }
    for (const trgMatch of funcsSql.matchAll(
      /CREATE TRIGGER\s+[a-z0-9_]+\s+BEFORE UPDATE ON public\.([a-z0-9_]+)\s+FOR EACH ROW EXECUTE FUNCTION public\.set_updated_at\(\);/gi
    )) {
      expect(
        tablesWithUpdatedAt.has(trgMatch[1]),
        `updated_at trigger attached to table without updated_at: ${trgMatch[1]}`
      ).toBe(true);
    }

    // Confirm mating auto-greeting from Migration 006 is preserved
    expect(funcsSql).toContain("'داااوووووود'");
    expect(funcsSql).toContain('p_app_version text DEFAULT NULL');
    expect(funcsSql).toContain('p_batch_limit integer DEFAULT 50');
    expect(funcsSql).toContain('p_retention_days integer DEFAULT 30');

    expect(combined).not.toMatch(/REVOKE\b[^;]*\bTO\s+authenticated/i);
    expect(combined).not.toMatch(/\bre_[A-Za-z0-9_]{12,}/);
    expect(combined).not.toMatch(/\bxkeysib-[A-Za-z0-9_-]{12,}/);
    expect(combined).not.toContain('BEGIN PRIVATE KEY');
  });

  it('11. store helpers recover cleanly from malformed JSON and keep unauthenticated profile private', () => {
    localStorage.setItem('bad_arr', '{broken json');
    localStorage.setItem('bad_obj', 'not-json');
    localStorage.setItem(CHAT_DRAFTS_STORAGE_KEY, '{invalid');

    expect(readStoredStringArray('bad_arr')).toEqual([]);
    expect(readStoredStringSet('bad_arr').size).toBe(0);
    expect(readStoredRecord('bad_obj')).toEqual({});
    expect(readStoredChatDrafts().size).toBe(0);

    const drafts = new Map<string, string>([['conv-1', 'مرحبا']]);
    writeStoredChatDrafts(drafts);
    expect(readStoredChatDrafts().get('conv-1')).toBe('مرحبا');
    writeStoredChatDrafts(new Map());
    expect(localStorage.getItem(CHAT_DRAFTS_STORAGE_KEY)).toBeNull();

    const emptyProfile = createUnauthenticatedUserProfile(false);
    expect(emptyProfile.privacyMode).toBe('private');
    expect(emptyProfile.showPhoneInProfile).toBe(false);
    expect(emptyProfile.notificationsEnabled).toBe(false);
  });

  it('12. UI/UX regression invariants remain preserved (RTL Arabic HTML, brand theme colors, tab order)', () => {
    const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('lang="ar"');
    expect(html).toContain('Meow - مواء');

    const manifest = JSON.parse(readFileSync(resolve(ROOT, 'public/manifest.json'), 'utf8')) as {
      background_color?: string;
      theme_color?: string;
    };
    expect(manifest.background_color).toBe('#FFF9E9');
    expect(manifest.theme_color).toBe('#E67E22');

    expect(MAIN_TAB_ORDER).toEqual(['mating', 'adoption', 'chat', 'clinic', 'store', 'profile']);
  });
});
