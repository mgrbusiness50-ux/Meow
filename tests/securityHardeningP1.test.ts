import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildCorsHeaders,
  handleCorsPreflight,
  parseAllowedOrigins,
} from '../supabase/functions/_shared/http.ts';
import {
  clearMediaCacheOnSignOut,
  MEDIA_CACHE_NAME,
} from '../src/services/localCacheService.ts';

const ROOT = process.cwd();
const USER_UID = '11111111-1111-4111-8111-11111111111a';
const RECORD_UID = '22222222-2222-4222-8222-22222222222b';

function setDenoEnv(vars: Record<string, string | undefined>): void {
  (globalThis as { Deno?: { env: { get: (k: string) => string | undefined } } }).Deno = {
    env: {
      get: (key: string) => vars[key],
    },
  };
}

function collectFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      collectFiles(full, acc);
    } else if (/\.(ts|js|html)$/i.test(entry)) {
      acc.push(full);
    }
  }
  return acc;
}

describe('Meow Pre-Launch Security & Performance Hardening (P1–P2)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    vi.doUnmock('npm:@supabase/supabase-js@2.49.1');
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.unstubAllGlobals();
    delete (globalThis as { Deno?: unknown }).Deno;
  });

  it('1. CORS preflight enforces strict allowlist, strips wildcards, allows Capacitor origins when configured, and fails closed in staging/production', () => {
    expect(parseAllowedOrigins('*, https://localhost/, capacitor://localhost, *')).toEqual([
      'https://localhost',
      'capacitor://localhost',
    ]);

    // Configured Capacitor origins allowed
    setDenoEnv({
      ENVIRONMENT: 'staging',
      ALLOWED_ORIGINS: 'https://localhost,capacitor://localhost',
    });
    const allowedReq = new Request('https://example.supabase.co/functions/v1/send-support-email', {
      method: 'OPTIONS',
      headers: { Origin: 'https://localhost' },
    });
    const allowedRes = handleCorsPreflight(allowedReq);
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers.get('Access-Control-Allow-Origin')).toBe('https://localhost');

    const capReq = new Request('https://example.supabase.co/functions/v1/send-support-email', {
      method: 'OPTIONS',
      headers: { Origin: 'capacitor://localhost' },
    });
    expect(handleCorsPreflight(capReq).status).toBe(200);

    // Unknown origin rejected with 403 and no ACAO header
    const blockedReq = new Request('https://example.supabase.co/functions/v1/send-support-email', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    });
    const blockedRes = handleCorsPreflight(blockedReq);
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.headers.get('Access-Control-Allow-Origin')).toBeNull();

    // Unset ALLOWED_ORIGINS fails closed in staging & production
    for (const envName of ['staging', 'production'] as const) {
      setDenoEnv({ ENVIRONMENT: envName, ALLOWED_ORIGINS: '' });
      const res = handleCorsPreflight(allowedReq);
      expect(res.status).toBe(403);
      expect(buildCorsHeaders(allowedReq)['Access-Control-Allow-Origin']).toBeUndefined();
    }
  });

  it('2. send-support-email blocks pending/failed floods via total count rate limit even when sentCount === 0 and uses 24h signed URL TTL', async () => {
    const src = readFileSync(
      join(ROOT, 'supabase/functions/send-support-email/index.ts'),
      'utf8'
    );
    expect(src).toContain('.createSignedUrl(safePath, 24 * 3600)');
    expect(src).not.toContain('7 * 24 * 3600');

    setDenoEnv({
      ENVIRONMENT: 'staging',
      ALLOWED_ORIGINS: 'https://localhost',
      SUPABASE_URL: 'https://xpqddjbccaqqygrmhkme.supabase.co',
      SUPABASE_ANON_KEY: 'anon-key',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
      RESEND_API_KEY: 're_test_key',
      SUPPORT_FROM_EMAIL: 'noreply@meow.app',
    });

    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ id: 'should-not-send' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);

    const makeCountBuilder = (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const builder = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters.push([col, val]);
          return builder;
        },
        gte: (col: string, _val: unknown) => {
          // If querying email_status === 'sent', return 0.
          // If querying created_at for total rows (pending/failed flood), return 12 per table (24 total >= 20).
          const isSentOnly = filters.some(([c, v]) => c === 'email_status' && v === 'sent');
          if (col === 'created_at' && !isSentOnly) {
            return Promise.resolve({ count: table === 'support_messages' ? 12 : 10, error: null });
          }
          return Promise.resolve({ count: 0, error: null });
        },
        maybeSingle: () =>
          Promise.resolve({
            data: {
              id: RECORD_UID,
              user_id: USER_UID,
              sender_name: 'Tester',
              subject: 'Help',
              message: 'Need help',
              email_status: 'pending',
              email_attempt_count: 0,
              created_at: new Date().toISOString(),
            },
            error: null,
          }),
      };
      return builder;
    };

    vi.doMock('npm:@supabase/supabase-js@2.49.1', () => ({
      createClient: (_url: string, key: string) => {
        if (key === 'anon-key') {
          return {
            auth: {
              getUser: () =>
                Promise.resolve({ data: { user: { id: USER_UID, email: 'u@example.com' } }, error: null }),
            },
          };
        }
        return {
          from: (table: string) => makeCountBuilder(table),
        };
      },
    }));

    const { handleAdminNotificationRequest } = await import(
      '../supabase/functions/send-support-email/index.ts'
    );

    const req = new Request('https://xpqddjbccaqqygrmhkme.supabase.co/functions/v1/send-support-email', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-jwt',
        Origin: 'https://localhost',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ kind: 'support', recordId: RECORD_UID }),
    });

    const res = await handleAdminNotificationRequest(req);
    expect(res.status).toBe(429);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('3. send-push-notification excludes sender case-insensitively on mixed-case UUIDs', async () => {
    setDenoEnv({
      SUPABASE_URL: 'https://xpqddjbccaqqygrmhkme.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'srv-secret-key',
      PUSH_WEBHOOK_SECRET: 'wh-secret-key',
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        project_id: 'meow-test',
        client_email: 'fcm@meow-test.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n',
      }),
    });

    const { handlePushNotificationRequest } = await import(
      '../supabase/functions/send-push-notification/index.ts'
    );

    const req = new Request('https://xpqddjbccaqqygrmhkme.supabase.co/functions/v1/send-push-notification', {
      method: 'POST',
      headers: {
        'x-webhook-secret': 'wh-secret-key',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        event_type: 'new_message',
        recipient_user_id: USER_UID.toLowerCase(),
        sender_user_id: USER_UID.toUpperCase(),
        title: 'Test',
        body: 'Self message',
      }),
    });

    const res = await handlePushNotificationRequest(req, {
      createAdminClient: () => {
        throw new Error('Admin client must not be created when sender is excluded');
      },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; skipped?: string };
    expect(json.ok).toBe(true);
    expect(json.skipped).toBe('sender_excluded');
  });

  it('4. index.html defines a Capacitor-compatible CSP, secures external CSS link, and src/ui has zero inline on*= event handlers', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain("script-src 'self'");
    expect(html).toContain("object-src 'none'");
    expect(html).toContain("base-uri 'self'");
    expect(html).toContain('crossorigin="anonymous"');
    expect(html).toContain('referrerpolicy="no-referrer"');

    const inlineHandlerRe = /\son(error|load|click|submit|change|input|keyup|keydown)=/i;
    expect(inlineHandlerRe.test(html)).toBe(false);

    const uiFiles = collectFiles(join(ROOT, 'src/ui'));
    const offenders = uiFiles.filter((file) => inlineHandlerRe.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('5. clearMediaCacheOnSignOut deletes MEDIA_CACHE_NAME from browser Cache Storage', () => {
    const deleteSpy = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal('caches', { delete: deleteSpy });

    clearMediaCacheOnSignOut();
    expect(deleteSpy).toHaveBeenCalledWith(MEDIA_CACHE_NAME);
  });

  it('6. hydrateSupabaseWorkspace skips user_custom_stickers query and bounds startup messages to <= 20 conversations and limit <= 400', async () => {
    const queriedTables: string[] = [];
    let messagesInArg: unknown[] = [];
    let messagesLimitArg = -1;

    const convRows = Array.from({ length: 30 }, (_, idx) => {
      const hex = idx.toString(16).padStart(2, '0');
      return {
        id: `33333333-3333-4333-8333-0000000000${hex}`,
        user_a_id: USER_UID,
        user_b_id: `44444444-4444-4444-8444-0000000000${hex}`,
        pet_id: null,
        last_message_at: new Date(Date.now() - idx * 60_000).toISOString(),
        last_message_preview: 'hi',
        created_at: new Date(Date.now() - idx * 60_000).toISOString(),
      };
    });

    const makeChain = (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        neq: () => chain,
        in: (col: string, vals: unknown[]) => {
          if (table === 'messages' && col === 'conversation_id') {
            messagesInArg = vals;
          }
          return chain;
        },
        is: () => chain,
        or: () => chain,
        order: () => chain,
        limit: (n: number) => {
          if (table === 'messages') {
            messagesLimitArg = n;
          }
          return Promise.resolve({
            data: table === 'conversations' ? convRows : [],
            error: null,
          });
        },
        then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(resolve),
      };
      return chain;
    };

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        rpc: () => Promise.resolve({ data: [], error: null }),
        from: (table: string) => {
          queriedTables.push(table);
          return makeChain(table);
        },
      }),
    }));

    const { clearFoundationLookupCache } = await import('../src/services/foundationLookupService.ts');
    clearFoundationLookupCache();
    const { hydrateSupabaseWorkspace } = await import('../src/services/supabaseDataService.ts');
    const res = await hydrateSupabaseWorkspace(USER_UID);
    expect(res.success).toBe(true);
    expect(queriedTables).not.toContain('user_custom_stickers');
    expect(messagesInArg.length).toBeLessThanOrEqual(20);
    expect(messagesLimitArg).toBeGreaterThan(0);
    expect(messagesLimitArg).toBeLessThanOrEqual(400);
  });
});
