// ============================================================================
// Push Outbox Operations Regression Tests
// Covers:
//  - Terminal vs retryable failed counters and filters in Foundation 009
//  - Single-source Webhook/Cron documentation and removal of stale conflicts
//  - send-push-notification fail-closed secret handling and ignored UPDATE echo
//  - process-background-jobs safe run logging and missing-worker-secret guard
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('npm:@supabase/supabase-js@2.49.1', () => ({
  createClient: vi.fn(),
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OUTBOX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const originalEnv = { ...process.env };

function readRepoFile(relPath: string): string {
  return readFileSync(join(process.cwd(), relPath), 'utf8');
}

describe('Push Outbox operations', () => {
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

  it('1. Foundation 009 separates total, retryable, and terminal failed counters and filters', () => {
    const sql009 = readRepoFile('supabase/foundation/009_admin_backend_completion.sql');

    expect(sql009).toContain(
      "'push_outbox_failed', (SELECT count(*) FROM public.push_notification_outbox WHERE status = 'failed')"
    );
    expect(sql009).toContain(
      "'push_outbox_retryable_failed', (SELECT count(*) FROM public.push_notification_outbox WHERE status = 'failed' AND attempt_count < max_attempts)"
    );
    expect(sql009).toContain(
      "'push_outbox_terminal_failed', (SELECT count(*) FROM public.push_notification_outbox WHERE status = 'failed' AND attempt_count >= max_attempts)"
    );

    expect(sql009).toContain("'failed_retryable', 'failed_terminal'");
    expect(sql009).toContain(
      "(v_status = 'failed_retryable' AND p.status = 'failed' AND p.attempt_count < p.max_attempts)"
    );
    expect(sql009).toContain(
      "(v_status = 'failed_terminal' AND p.status = 'failed' AND p.attempt_count >= p.max_attempts)"
    );
    expect(sql009).toContain("(v_status = 'failed' AND p.status = 'failed')");
  });

  it('1b. SQL static contract checks signatures, columns, types, SECURITY DEFINER/grants, and balanced function blocks', () => {
    const sql005 = readRepoFile('supabase/foundation/005_p4_ops_storage_outbox.sql');
    const sql009 = readRepoFile('supabase/foundation/009_admin_backend_completion.sql');

    // Columns referenced by the modified RPCs exist in the canonical outbox table.
    const tableStart = sql005.indexOf('CREATE TABLE IF NOT EXISTS public.push_notification_outbox');
    expect(tableStart).toBeGreaterThan(-1);
    const tableEnd = sql005.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS uq_pno_idempotency', tableStart);
    expect(tableEnd).toBeGreaterThan(tableStart);
    const tableDef = sql005.slice(tableStart, tableEnd);
    expect(tableDef).toMatch(/status text NOT NULL/);
    expect(tableDef).toMatch(/attempt_count integer NOT NULL/);
    expect(tableDef).toMatch(/max_attempts integer NOT NULL/);
    expect(tableDef).toMatch(/created_at timestamptz NOT NULL/);
    expect(tableDef).toContain("CONSTRAINT pno_status_chk CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'skipped'))");

    // Signatures, return types and grants must remain backward compatible.
    const statsStart = sql009.indexOf('CREATE OR REPLACE FUNCTION public.admin_dashboard_stats()');
    const listStart = sql009.indexOf('CREATE OR REPLACE FUNCTION public.admin_list_push_outbox(');
    expect(statsStart).toBeGreaterThan(-1);
    expect(listStart).toBeGreaterThan(statsStart);
    const statsBlock = sql009.slice(statsStart, listStart);
    const listEnd = sql009.indexOf('-- ----------------------------------------------------------------------------\n-- 5. Safe Super Admin Bootstrap', listStart);
    expect(listEnd).toBeGreaterThan(listStart);
    const listBlock = sql009.slice(listStart, listEnd);

    expect(statsBlock).toContain('RETURNS jsonb');
    expect(statsBlock).toContain('LANGUAGE plpgsql');
    expect(statsBlock).toContain('SECURITY DEFINER');
    expect(statsBlock).toContain("SET search_path = ''");
    expect(statsBlock).toContain('REVOKE ALL ON FUNCTION public.admin_dashboard_stats() FROM PUBLIC, anon;');
    expect(statsBlock).toContain('GRANT EXECUTE ON FUNCTION public.admin_dashboard_stats() TO authenticated, service_role;');

    expect(listBlock).toContain('p_limit integer DEFAULT 50');
    expect(listBlock).toContain('p_status text DEFAULT NULL');
    expect(listBlock).toContain('RETURNS SETOF public.push_notification_outbox');
    expect(listBlock).toContain('LANGUAGE plpgsql');
    expect(listBlock).toContain('SECURITY DEFINER');
    expect(listBlock).toContain("SET search_path = ''");
    expect(listBlock).toContain('REVOKE ALL ON FUNCTION public.admin_list_push_outbox(integer, text) FROM PUBLIC, anon;');
    expect(listBlock).toContain('GRANT EXECUTE ON FUNCTION public.admin_list_push_outbox(integer, text) TO authenticated, service_role;');

    // Balanced dollar-quoted function bodies and BEGIN/END pairs (static, not a PostgreSQL parser).
    for (const [name, block] of [['admin_dashboard_stats', statsBlock], ['admin_list_push_outbox', listBlock]] as const) {
      const dollarQuotes = block.match(/\$\$/g) ?? [];
      expect(dollarQuotes.length % 2, `${name} dollar quotes`).toBe(0);
      const beginCount = (block.match(/\bBEGIN\b/g) ?? []).length;
      const endCount = (block.match(/\bEND\b(?!\s+IF\b)/g) ?? []).length;
      expect(endCount, `${name} BEGIN/END balance`).toBe(beginCount);
    }

    // Distinct JSON keys and exclusive failed predicates (no overlap between retryable and terminal).
    const statsKeys = [...statsBlock.matchAll(/^\s*'([a-z_]+)',/gm)].map((m) => m[1]);
    expect(new Set(statsKeys).size).toBe(statsKeys.length);
    expect(statsKeys).toEqual(
      expect.arrayContaining([
        'push_outbox_pending',
        'push_outbox_failed',
        'push_outbox_retryable_failed',
        'push_outbox_terminal_failed',
      ])
    );
    expect(listBlock).toContain("p.attempt_count < p.max_attempts");
    expect(listBlock).toContain("p.attempt_count >= p.max_attempts");
    for (const legacyStatus of ['pending', 'processing', 'sent', 'failed', 'skipped']) {
      expect(listBlock).toContain(`'${legacyStatus}'`);
    }
  });

  it('2. Webhook/Cron documentation is unified and stale INSERT-only/schedule conflicts are removed', () => {
    const operations = readRepoFile('supabase/admin/PUSH_OUTBOX_OPERATIONS.md');
    for (const required of [
      'INSERT و UPDATE',
      'x-webhook-secret',
      'PUSH_WEBHOOK_SECRET',
      '*/2 * * * *',
      'supabase_project_url',
      'background_jobs_secret',
      'BACKGROUND_JOBS_SECRET',
      'timeout_milliseconds := 60000',
      'push_outbox_retryable_failed',
      'push_outbox_terminal_failed',
      'failed_retryable',
      'failed_terminal',
      'non_pending_update_ignored',
    ]) {
      expect(operations, `reference should include ${required}`).toContain(required);
    }

    const stagingGuide = readRepoFile('supabase/redesign/staging/STAGING_SETUP_GUIDE.md');
    expect(stagingGuide).not.toContain('INSERT فقط');
    expect(stagingGuide).not.toContain('*/5 * * * *');
    expect(stagingGuide).not.toContain('كل 5 دقائق');
    expect(stagingGuide).toContain('INSERT + UPDATE');
    expect(stagingGuide).toContain('*/2 * * * *');
    expect(stagingGuide).toContain('supabase/admin/PUSH_OUTBOX_OPERATIONS.md');

    const integrations = readRepoFile('supabase/admin/INTEGRATIONS_AND_MODULES.md');
    expect(integrations).not.toContain('push_notification_outbox` INSERT');
    expect(integrations).toContain('INSERT + UPDATE');
    expect(integrations).toContain('supabase/admin/PUSH_OUTBOX_OPERATIONS.md');
    expect(integrations).toContain('pushOutboxOperations');

    const deployPs1 = readRepoFile('supabase/foundation/Deploy-MeowStaging.ps1');
    expect(deployPs1).not.toContain('push_notification_outbox (INSERT)');
    expect(deployPs1).toContain('INSERT + UPDATE');
    expect(deployPs1).toContain('supabase/admin/PUSH_OUTBOX_OPERATIONS.md');

    const deploySh = readRepoFile('supabase/foundation/deploy_staging.sh');
    expect(deploySh).toContain('INSERT + UPDATE');
    expect(deploySh).toContain('timeout 60000ms');
    expect(deploySh).toContain('supabase/admin/PUSH_OUTBOX_OPERATIONS.md');

    const redesign003 = readRepoFile('supabase/redesign/003_functions_triggers_and_workers.sql');
    expect(redesign003).not.toContain("'*/5 * * * *'");
    expect(redesign003).toContain("'*/2 * * * *'");
    expect(redesign003).toContain('timeout_milliseconds := 60000');
    expect(redesign003).toContain('supabase/admin/PUSH_OUTBOX_OPERATIONS.md');

    const legacy009 = readRepoFile('supabase/migrations/009_production_hardening.sql');
    expect(legacy009).not.toContain('for INSERT events');
    expect(legacy009).toContain('for INSERT + UPDATE events');
    expect(legacy009).toContain('supabase/admin/PUSH_OUTBOX_OPERATIONS.md');

    const legacy007 = readRepoFile('supabase/migrations/007_push_notifications.sql');
    expect(legacy007).not.toContain('public.notifications (INSERT)');
    expect(legacy007).not.toContain('public.push_notification_outbox (INSERT)');
    expect(legacy007).toContain('for INSERT + UPDATE events');
    expect(legacy007).toContain('supabase/admin/PUSH_OUTBOX_OPERATIONS.md');

    const tooljet = readRepoFile('supabase/admin/TOOLJET_INTEGRATION_GUIDE.md');
    expect(tooljet).toContain('push_outbox_retryable_failed');
    expect(tooljet).toContain('push_outbox_terminal_failed');
    expect(tooljet).toContain('failed_retryable');
    expect(tooljet).toContain('failed_terminal');
    expect(tooljet).toContain('supabase/admin/PUSH_OUTBOX_OPERATIONS.md');

    const foundationReadme = readRepoFile('supabase/foundation/README.md');
    expect(foundationReadme).toContain('supabase/admin/PUSH_OUTBOX_OPERATIONS.md');
  });

  function setPushAuthEnv(): void {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
    process.env.PUSH_WEBHOOK_SECRET = 'webhook-secret-xyz';
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.FIREBASE_PRIVATE_KEY;
  }

  it('3. send-push-notification ignores non-pending UPDATE without Firebase, and fails closed when a valid dispatch lacks Firebase', async () => {
    setPushAuthEnv();
    const { handlePushNotificationRequest } = await import(
      '../supabase/functions/send-push-notification/index.ts'
    );

    const createAdminClient = vi.fn(() => {
      throw new Error('admin client must not be created');
    });
    const echoRes = await handlePushNotificationRequest(
      new Request('https://fn.test/send-push-notification', {
        method: 'POST',
        headers: { 'x-webhook-secret': 'webhook-secret-xyz' },
        body: JSON.stringify({
          table: 'push_notification_outbox',
          type: 'UPDATE',
          record: {
            id: OUTBOX_ID,
            status: 'failed',
            recipient_user_id: USER_ID,
            notification_type: 'new_message',
            title: 'رسالة',
            body: 'مرحبًا',
          },
        }),
      }),
      { createAdminClient: createAdminClient as never }
    );
    expect(echoRes.status).toBe(200);
    expect(await echoRes.json()).toMatchObject({
      ok: true,
      skipped: 'non_pending_update_ignored',
    });
    expect(createAdminClient).not.toHaveBeenCalled();

    const insertRes = await handlePushNotificationRequest(
      new Request('https://fn.test/send-push-notification', {
        method: 'POST',
        headers: { 'x-webhook-secret': 'webhook-secret-xyz' },
        body: JSON.stringify({
          table: 'push_notification_outbox',
          type: 'INSERT',
          record: {
            id: OUTBOX_ID,
            status: 'pending',
            recipient_user_id: USER_ID,
            notification_type: 'new_message',
            title: 'رسالة',
            body: 'مرحبًا',
          },
        }),
      }),
      { createAdminClient: createAdminClient as never }
    );
    expect(insertRes.status).toBe(503);
    expect(await insertRes.json()).toMatchObject({
      error: 'Firebase service account secret is not configured',
    });
    expect(createAdminClient).not.toHaveBeenCalled();

    process.env.PUSH_WEBHOOK_SECRET = '';
    const unauthorizedRes = await handlePushNotificationRequest(
      new Request('https://fn.test/send-push-notification', {
        method: 'POST',
        headers: { 'x-webhook-secret': 'webhook-secret-xyz' },
        body: JSON.stringify({ table: 'push_notification_outbox', type: 'INSERT', record: {} }),
      }),
      { createAdminClient: createAdminClient as never }
    );
    expect(unauthorizedRes.status).toBe(401);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it('3b. send-push-notification logs sanitized outbox update errors without leaking bearer tokens', async () => {
    setPushAuthEnv();
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      project_id: 'meow-proj',
      client_email: 'fcm@meow-proj.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\\nAAAA\\n-----END PRIVATE KEY-----',
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const outboxRow: Record<string, unknown> = {
      id: OUTBOX_ID,
      status: 'pending',
      attempt_count: 0,
      max_attempts: 5,
      next_retry_at: null,
      locked_at: null,
      updated_at: new Date().toISOString(),
    };
    const admin = {
      from: (table: string) => {
        if (table === 'push_notification_outbox') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { ...outboxRow }, error: null }),
              }),
            }),
            update: () => ({
              eq: () => ({
                or: () => ({
                  select: async () => {
                    outboxRow.status = 'processing';
                    outboxRow.attempt_count = Number(outboxRow.attempt_count) + 1;
                    return { data: [{ id: OUTBOX_ID }], error: null };
                  },
                }),
                then: (resolve: (value: unknown) => unknown) =>
                  Promise.resolve({
                    error: { message: 'Bearer super-secret-token db write failed' },
                  }).then(resolve),
              }),
            }),
          };
        }
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: null,
                  error: { message: 'Bearer super-secret-token profile check failed' },
                }),
              }),
            }),
          };
        }
        if (table === 'user_private_details') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { notifications_enabled: true },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {};
      },
    };

    const { handlePushNotificationRequest } = await import(
      '../supabase/functions/send-push-notification/index.ts'
    );
    const res = await handlePushNotificationRequest(
      new Request('https://fn.test/send-push-notification', {
        method: 'POST',
        headers: { 'x-webhook-secret': 'webhook-secret-xyz' },
        body: JSON.stringify({
          table: 'push_notification_outbox',
          type: 'INSERT',
          record: {
            id: OUTBOX_ID,
            status: 'pending',
            recipient_user_id: USER_ID,
            notification_type: 'new_message',
            title: 'رسالة',
            body: 'مرحبًا',
            attempt_count: 0,
            max_attempts: 5,
          },
        }),
      }),
      { createAdminClient: () => admin as never }
    );

    expect(res.status).toBe(500);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const errorLine = String(errorSpy.mock.calls[0]?.[0] || '');
    expect(errorLine).toContain('[send-push-notification] outbox update failed');
    expect(errorLine).toContain('failed');
    expect(errorLine).not.toContain('Bearer super-secret-token');
    expect(errorLine).not.toContain('super-secret-token');
    expect(errorLine).not.toContain('webhook-secret-xyz');
  });

  it('4. process-background-jobs logs sanitized summaries and rejects callers when BACKGROUND_JOBS_SECRET is missing', async () => {
    process.env.SUPABASE_URL = 'https://proj.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv-secret-token';
    process.env.BACKGROUND_JOBS_SECRET = 'worker-cron-secret';

    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const mockAdmin = {
      rpc: async (name: string) => {
        if (name === 'requeue_retryable_push_outbox') {
          return {
            data: [
              {
                id: 'r1',
                status: 'pending',
                recipient_user_id: USER_ID,
                notification_type: 'new_message',
                title: 'رسالة',
                body: 'مرحبًا',
                attempt_count: 1,
                max_attempts: 5,
              },
            ],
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

    const failedRun = await handleBackgroundJobsRequest(
      new Request('https://fn.local', {
        method: 'POST',
        headers: { 'x-worker-secret': 'worker-cron-secret' },
      }),
      {
        createAdminClient: () => mockAdmin as never,
        dispatchPushRow: async () => ({
          ok: false,
          status: 502,
          error: 'upstream down',
        }),
      }
    );
    expect(failedRun.status).toBe(200);
    const failedBody = (await failedRun.json()) as Record<string, unknown>;
    expect(failedBody.pushDispatchFailed).toBe(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const warnLine = String(warnSpy.mock.calls[0]?.[0] || '');
    expect(warnLine).toContain('[process-background-jobs] completed with warnings');
    expect(warnLine).toContain('pushDispatchFailed');
    expect(warnLine).toContain('dispatch_push');
    expect(warnLine).not.toContain('worker-cron-secret');
    expect(warnLine).not.toContain('srv-secret-token');
    expect(infoSpy).not.toHaveBeenCalled();

    warnSpy.mockClear();
    const cleanRun = await handleBackgroundJobsRequest(
      new Request('https://fn.local', {
        method: 'POST',
        headers: { 'x-worker-secret': 'worker-cron-secret' },
      }),
      {
        createAdminClient: () => mockAdmin as never,
        dispatchPushRow: async () => ({ ok: true, status: 200 }),
      }
    );
    expect(cleanRun.status).toBe(200);
    expect(infoSpy).toHaveBeenCalledTimes(1);
    const infoLine = String(infoSpy.mock.calls[0]?.[0] || '');
    expect(infoLine).toContain('[process-background-jobs] completed');
    expect(infoLine).not.toContain('worker-cron-secret');
    expect(infoLine).not.toContain('srv-secret-token');

    warnSpy.mockClear();
    process.env.BACKGROUND_JOBS_SECRET = '';
    const rejected = await handleBackgroundJobsRequest(
      new Request('https://fn.local', {
        method: 'POST',
        headers: { 'x-worker-secret': 'worker-cron-secret' },
      }),
      { createAdminClient: () => mockAdmin as never }
    );
    expect(rejected.status).toBe(401);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const rejectLine = String(warnSpy.mock.calls[0]?.[0] || '');
    expect(rejectLine).toContain('unauthorized caller');
    expect(rejectLine).toContain('workerSecretConfigured');
    expect(rejectLine).not.toContain('worker-cron-secret');
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
