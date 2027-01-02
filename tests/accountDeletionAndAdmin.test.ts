import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

vi.mock('npm:@supabase/supabase-js@2.49.1', () => ({
  createClient: vi.fn(),
}));

import {
  handleDeleteAccountRequest,
  type DeleteAccountDeps,
} from '../supabase/functions/delete-account/index.ts';
import {
  handleAdminModerationRequest,
  type AdminModerationDeps,
} from '../supabase/functions/admin-moderation/index.ts';
import { CHAT_MIME_TO_EXT } from '../src/services/supabaseChatService.ts';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const MOD_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_USER_ID = '44444444-4444-4444-8444-444444444444';
const PET_ID = '55555555-5555-4555-8555-555555555555';

const TEST_PEPPER = 'test-service-role-key';

function sha256Otp(otp: string, userId: string, pepper = TEST_PEPPER): string {
  return crypto.createHash('sha256').update(`${otp}:${userId}:${pepper}`).digest('hex');
}

function makeFakeClients(options: {
  authUser?: { id: string; email?: string; email_confirmed_at?: string | null } | null;
  profiles?: Array<Record<string, unknown>>;
  privates?: Array<Record<string, unknown>>;
  pets?: Array<Record<string, unknown>>;
  otps?: Array<Record<string, unknown>>;
  rpcResult?: { data?: unknown; error?: { message: string } | null };
}) {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const deletedAuthIds: string[] = [];
  const upsertedOtps: Array<Record<string, unknown>> = [];
  const updatedOtpAttempts: number[] = [];
  const deletedOtpUserIds: string[] = [];

  const profiles = options.profiles ?? [];
  const privates = options.privates ?? [];
  const pets = options.pets ?? [];
  const otps = options.otps ?? [];

  const roles = [
    { id: 'role-admin', code: 'admin', is_active: true },
    { id: 'role-mod', code: 'moderator', is_active: true },
  ];
  const roleAssignments = profiles
    .filter((p) => p.role === 'admin' || p.role === 'moderator')
    .map((p) => ({
      user_id: p.id,
      role_id: p.role === 'admin' ? 'role-admin' : 'role-mod',
      is_active: true,
      expires_at: null,
      revoked_at: null,
    }));

  const buildFilterQuery = (rows: Array<Record<string, unknown>>, table: string) => {
    let filtered = [...rows];
    const query: Record<string, unknown> = {
      select: () => query,
      eq: (col: string, val: unknown) => {
        filtered = filtered.filter((r) => r[col] === val);
        return query;
      },
      in: (col: string, vals: unknown[]) => {
        const set = new Set(vals);
        filtered = filtered.filter((r) => set.has(r[col]));
        return query;
      },
      is: (col: string, val: unknown) => {
        filtered = filtered.filter((r) => (r[col] ?? null) === val);
        return query;
      },
      order: () => query,
      limit: () => Promise.resolve({ data: filtered, error: null }),
      maybeSingle: () => Promise.resolve({ data: filtered[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: filtered, error: null }).then(resolve),
      upsert: (payload: Record<string, unknown>) => {
        if (table === 'account_deletion_otps') {
          upsertedOtps.push(payload);
        }
        return Promise.resolve({ error: null });
      },
      update: (payload: Record<string, unknown>) => {
        const filters: Array<[string, unknown]> = [];
        const applyUpdate = () => {
          const matched = rows.filter((r) => filters.every(([col, val]) => r[col] === val));
          if (table === 'account_deletion_otps') {
            for (const row of matched) {
              Object.assign(row, payload);
              if (typeof payload.attempts === 'number') {
                updatedOtpAttempts.push(payload.attempts);
              }
              if (typeof payload.otp_hash === 'string') {
                upsertedOtps.push({ user_id: row.user_id, ...payload });
              }
            }
          }
          return matched;
        };
        const updateQuery = {
          eq: (col: string, val: unknown) => {
            filters.push([col, val]);
            return updateQuery;
          },
          select: async () => ({
            data: applyUpdate().map((r) => ({ user_id: r.user_id })),
            error: null,
          }),
          then: (resolve: (v: unknown) => unknown) => {
            applyUpdate();
            return Promise.resolve({ error: null }).then(resolve);
          },
        };
        return updateQuery;
      },
      insert: (payload: Record<string, unknown>) => {
        if (table === 'account_deletion_otps') {
          if (rows.some((r) => r.user_id === payload.user_id)) {
            return Promise.resolve({
              error: { code: '23505', message: 'duplicate key value violates unique constraint' },
            });
          }
          rows.push({ ...payload });
          upsertedOtps.push(payload);
        }
        return Promise.resolve({ error: null });
      },
      delete: () => {
        let deleteFiltered = filtered;
        const removeMatches = (withRows: boolean) => {
          const removed = withRows ? deleteFiltered.map((r) => ({ ...r })) : [];
          for (const row of deleteFiltered) {
            const idx = rows.indexOf(row);
            if (idx >= 0) rows.splice(idx, 1);
          }
          return removed;
        };
        const delQuery: Record<string, unknown> = {
          eq: (col: string, val: unknown) => {
            if (table === 'account_deletion_otps') {
              deletedOtpUserIds.push(String(val));
            }
            deleteFiltered = deleteFiltered.filter((r) => r[col] === val);
            return delQuery;
          },
          select: () => {
            const removed = removeMatches(true);
            return Promise.resolve({
              data: removed.map((r) => ({ user_id: r.user_id })),
              error: null,
            });
          },
          then: (resolve: (v: unknown) => unknown) => {
            removeMatches(false);
            return Promise.resolve({ error: null }).then(resolve);
          },
        };
        return delQuery;
      },
    };
    return query;
  };

  const userClient = {
    auth: {
      getUser: async () =>
        options.authUser
          ? { data: { user: options.authUser }, error: null }
          : { data: { user: null }, error: { message: 'Invalid JWT' } },
    },
  };

  const adminClient = {
    from: (table: string) => {
      if (table === 'profiles') return buildFilterQuery(profiles, table);
      if (table === 'user_private_details') return buildFilterQuery(privates, table);
      if (table === 'pets') return buildFilterQuery(pets, table);
      if (table === 'account_deletion_otps') return buildFilterQuery(otps, table);
      if (table === 'admin_roles') return buildFilterQuery(roles, table);
      if (table === 'user_role_assignments') return buildFilterQuery(roleAssignments, table);
      return buildFilterQuery([], table);
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return options.rpcResult ?? { data: true, error: null };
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

  return {
    userClient,
    adminClient,
    rpcCalls,
    deletedAuthIds,
    upsertedOtps,
    updatedOtpAttempts,
    deletedOtpUserIds,
  };
}

describe('OTP Account Deletion, Admin Moderation, Push & Media MIME Coverage', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-placeholder';
    process.env.SUPABASE_SERVICE_ROLE_KEY = TEST_PEPPER;
    process.env.ACCOUNT_DELETION_OTP_SECRET = TEST_PEPPER;
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.EMAIL_FROM = 'Meow Security <security@meow.app>';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseAuthService.ts');
    vi.doUnmock('../src/services/supabaseDataService.ts');
    document.body.innerHTML = '';
  });

  describe('Edge Function: delete-account', () => {
    it('returns 503 when required server env vars are missing and 401 without Bearer token', async () => {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      const res503 = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          body: JSON.stringify({ action: 'request_otp' }),
        })
      );
      expect(res503.status).toBe(503);

      process.env.SUPABASE_SERVICE_ROLE_KEY = TEST_PEPPER;
      const res401 = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          body: JSON.stringify({ action: 'request_otp' }),
        })
      );
      expect(res401.status).toBe(401);
    });

    it('sends escaped OTP email, stores hashed OTP, and enforces 45s resend cooldown', async () => {
      const sentEmails: Array<{ to: string; html: string; subject: string }> = [];
      const clients = makeFakeClients({
        authUser: { id: USER_ID, email: 'owner@meow.app', email_confirmed_at: '2026-01-01T00:00:00.000Z' },
        profiles: [{ id: USER_ID, name: '<script>أحمد</script>', deleted_at: null }],
        otps: [],
      });

      const deps: DeleteAccountDeps = {
        createUserClient: () => clients.userClient as never,
        createAdminClient: () => clients.adminClient as never,
        generateOtp: () => '482910',
        nowMs: () => 1_700_000_000_000,
        sendEmail: async (params) => {
          sentEmails.push({ to: params.to, html: params.html, subject: params.subject });
          return { ok: true, status: 200 };
        },
      };

      const res = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'request_otp' }),
        }),
        deps
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; maskedEmail: string; cooldownSeconds: number };
      expect(body.ok).toBe(true);
      expect(body.maskedEmail).toBe('ow***@meow.app');
      expect(body.cooldownSeconds).toBe(45);
      expect(clients.upsertedOtps).toHaveLength(1);
      expect(clients.upsertedOtps[0].otp_hash).toBe(sha256Otp('482910', USER_ID));
      expect(sentEmails).toHaveLength(1);
      expect(sentEmails[0].html).toContain('482910');
      expect(sentEmails[0].html).toContain('&lt;script&gt;');
      expect(sentEmails[0].html).not.toContain('<script>أحمد');

      // Cooldown test: repeated request 10s later returns 429
      const cooldownClients = makeFakeClients({
        authUser: { id: USER_ID, email: 'owner@meow.app', email_confirmed_at: '2026-01-01T00:00:00.000Z' },
        profiles: [{ id: USER_ID, name: 'أحمد', deleted_at: null }],
        otps: [{ user_id: USER_ID, last_sent_at: new Date(1_700_000_000_000).toISOString() }],
      });
      const resCooldown = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'request_otp' }),
        }),
        {
          ...deps,
          createUserClient: () => cooldownClients.userClient as never,
          createAdminClient: () => cooldownClients.adminClient as never,
          nowMs: () => 1_700_000_010_000,
        }
      );
      expect(resCooldown.status).toBe(429);
    });

    it('increments wrong attempts, locks on 5th wrong OTP, and archives + deletes user on valid OTP', async () => {
      const now = 1_700_000_000_000;
      const storedHash = sha256Otp('654321', USER_ID);

      // 1) Wrong OTP increments attempt counter
      const wrongClients = makeFakeClients({
        authUser: { id: USER_ID, email: 'owner@meow.app', email_confirmed_at: '2026-01-01T00:00:00.000Z' },
        profiles: [{ id: USER_ID, name: 'أحمد', deleted_at: null }],
        otps: [
          {
            user_id: USER_ID,
            otp_hash: storedHash,
            attempts: 2,
            expires_at: new Date(now + 120_000).toISOString(),
          },
        ],
      });
      const resWrong = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'confirm_delete', otp: '111111', acknowledged: true }),
        }),
        {
          createUserClient: () => wrongClients.userClient as never,
          createAdminClient: () => wrongClients.adminClient as never,
          nowMs: () => now,
        }
      );
      expect(resWrong.status).toBe(400);
      expect(wrongClients.updatedOtpAttempts).toEqual([3]);

      // 2) 5th wrong OTP returns 429, locks attempts at 5, and keeps the row (cooldown preserved)
      const lockOtps: Array<Record<string, unknown>> = [
        {
          user_id: USER_ID,
          otp_hash: storedHash,
          attempts: 4,
          expires_at: new Date(now + 120_000).toISOString(),
          last_sent_at: new Date(now).toISOString(),
        },
      ];
      const lockClients = makeFakeClients({
        authUser: { id: USER_ID, email: 'owner@meow.app', email_confirmed_at: '2026-01-01T00:00:00.000Z' },
        profiles: [{ id: USER_ID, name: 'أحمد', deleted_at: null }],
        otps: lockOtps,
      });
      const resLock = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'confirm_delete', otp: '000000', acknowledged: true }),
        }),
        {
          createUserClient: () => lockClients.userClient as never,
          createAdminClient: () => lockClients.adminClient as never,
          nowMs: () => now,
        }
      );
      expect(resLock.status).toBe(429);
      expect(lockClients.deletedOtpUserIds).not.toContain(USER_ID);
      expect(lockOtps).toHaveLength(1);
      expect(lockOtps[0].attempts).toBe(5);

      // 3) Valid OTP invokes execute_user_account_archive + auth.admin.deleteUser
      const okClients = makeFakeClients({
        authUser: { id: USER_ID, email: 'owner@meow.app', email_confirmed_at: '2026-01-01T00:00:00.000Z' },
        profiles: [{ id: USER_ID, name: 'أحمد', deleted_at: null }],
        otps: [
          {
            user_id: USER_ID,
            otp_hash: storedHash,
            attempts: 0,
            expires_at: new Date(now + 120_000).toISOString(),
          },
        ],
      });
      const resOk = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid-jwt' },
          body: JSON.stringify({ action: 'confirm_delete', otp: '654321', acknowledged: true }),
        }),
        {
          createUserClient: () => okClients.userClient as never,
          createAdminClient: () => okClients.adminClient as never,
          nowMs: () => now,
        }
      );
      expect(resOk.status).toBe(200);
      expect(okClients.rpcCalls).toEqual([
        {
          fn: 'execute_user_account_archive',
          args: {
            p_user_id: USER_ID,
          },
        },
      ]);
      expect(okClients.deletedAuthIds).toEqual([USER_ID]);
    });
  });

  describe('Edge Function: admin-moderation', () => {
    it('forbids regular users (403) based on authoritative DB role', async () => {
      const clients = makeFakeClients({
        authUser: { id: USER_ID },
        profiles: [{ id: USER_ID, role: 'user', deleted_at: null }],
      });

      const deps: AdminModerationDeps = {
        createUserClient: () => clients.userClient as never,
        createAdminClient: () => clients.adminClient as never,
      };

      const res = await handleAdminModerationRequest(
        new Request('https://fn.test/admin-moderation', {
          method: 'POST',
          headers: { Authorization: 'Bearer user-jwt' },
          body: JSON.stringify({ action: 'list_overview' }),
        }),
        deps
      );
      expect(res.status).toBe(403);
    });

    it('lists filtered overview, soft-deletes pets, enforces role hierarchy on user deletion', async () => {
      const clients = makeFakeClients({
        authUser: { id: ADMIN_ID },
        profiles: [
          { id: ADMIN_ID, role: 'admin', name: 'المدير', city: 'القاهرة', deleted_at: null },
          { id: MOD_ID, role: 'moderator', name: 'المشرف', city: 'الجيزة', deleted_at: null },
          { id: OTHER_USER_ID, role: 'user', name: 'سارة', city: 'الإسكندرية', deleted_at: null },
        ],
        privates: [{ user_id: OTHER_USER_ID, email: 'sara@meow.app', phone: '01000000000' }],
        pets: [
          {
            id: PET_ID,
            owner_id: OTHER_USER_ID,
            name: 'مشمش',
            species: 'cat',
            breed: 'بلدي',
            status: 'adoption',
            adoption_type: 'individual',
            photos: ['https://cdn.meow.app/p.jpg'],
            deleted_at: null,
          },
        ],
      });

      const deps: AdminModerationDeps = {
        createUserClient: () => clients.userClient as never,
        createAdminClient: () => clients.adminClient as never,
      };

      // Overview filtered
      const listRes = await handleAdminModerationRequest(
        new Request('https://fn.test/admin-moderation', {
          method: 'POST',
          headers: { Authorization: 'Bearer admin-jwt' },
          body: JSON.stringify({ action: 'list_overview', query: 'سارة' }),
        }),
        deps
      );
      expect(listRes.status).toBe(200);
      const listData = (await listRes.json()) as {
        users: Array<{ id: string; email: string; petsCount: number }>;
        pets: Array<{ id: string }>;
      };
      expect(listData.users.map((u) => u.id)).toEqual([OTHER_USER_ID]);
      expect(listData.users[0].email).toBe('');
      expect(listData.users[0].petsCount).toBe(1);

      // Admin soft-deletes pet
      const delPetRes = await handleAdminModerationRequest(
        new Request('https://fn.test/admin-moderation', {
          method: 'POST',
          headers: { Authorization: 'Bearer admin-jwt' },
          body: JSON.stringify({ action: 'delete_pet', petId: PET_ID, reason: 'spam' }),
        }),
        deps
      );
      expect(delPetRes.status).toBe(200);
      expect(clients.rpcCalls[0]).toEqual({
        fn: 'admin_soft_delete_pet',
        args: { p_pet_id: PET_ID, p_admin_id: ADMIN_ID, p_reason: 'spam' },
      });

      // Self deletion blocked (400)
      const selfDelRes = await handleAdminModerationRequest(
        new Request('https://fn.test/admin-moderation', {
          method: 'POST',
          headers: { Authorization: 'Bearer admin-jwt' },
          body: JSON.stringify({ action: 'delete_user', targetUserId: ADMIN_ID }),
        }),
        deps
      );
      expect(selfDelRes.status).toBe(400);

      // Moderator cannot delete another moderator or admin (403)
      const modClients = makeFakeClients({
        authUser: { id: MOD_ID },
        profiles: [
          { id: ADMIN_ID, role: 'admin', deleted_at: null },
          { id: MOD_ID, role: 'moderator', deleted_at: null },
        ],
      });
      const modDelAdminRes = await handleAdminModerationRequest(
        new Request('https://fn.test/admin-moderation', {
          method: 'POST',
          headers: { Authorization: 'Bearer mod-jwt' },
          body: JSON.stringify({ action: 'delete_user', targetUserId: ADMIN_ID }),
        }),
        {
          createUserClient: () => modClients.userClient as never,
          createAdminClient: () => modClients.adminClient as never,
        }
      );
      expect(modDelAdminRes.status).toBe(403);

      // Admin deletes regular user cleanly
      const delUserRes = await handleAdminModerationRequest(
        new Request('https://fn.test/admin-moderation', {
          method: 'POST',
          headers: { Authorization: 'Bearer admin-jwt' },
          body: JSON.stringify({
            action: 'delete_user',
            targetUserId: OTHER_USER_ID,
            reason: 'policy',
          }),
        }),
        deps
      );
      expect(delUserRes.status).toBe(200);
      expect(clients.deletedAuthIds).toEqual([OTHER_USER_ID]);
    });
  });

  describe('UI Role Gating & OTP Confirmation Controls', () => {
    it('hides admin drawer item for regular users, shows it for admins, and resets admin flag on sign-out', async () => {
      vi.doMock('../src/services/supabaseClient.ts', () => ({
        isSupabaseConfigured: () => false,
        getSupabaseClient: () => null,
      }));

      const [
        { state },
        {
          renderProfileDrawerHtml,
          renderProfileSubModalsHtml,
          attachProfileDrawerEvents,
          attachProfileSubModalEvents,
        },
      ] = await Promise.all([
        import('../src/state.ts'),
        import('../src/ui/views/ProfileView.ts'),
      ]);

      // Regular / preview user -> never admin
      expect(state.isCurrentUserAdmin()).toBe(false);
      state.setSettingsOpen(true);
      document.body.innerHTML = renderProfileDrawerHtml(false);
      expect(document.getElementById('drawer-admin-moderation-btn')).toBeNull();

      // Simulate authenticated admin user loaded from Supabase bundle
      const internalState = state as unknown as {
        isPreviewMode: boolean;
        supabaseAuthUserId: string | null;
        supabaseAccountBundle: { role: string } | null;
      };
      internalState.isPreviewMode = false;
      internalState.supabaseAuthUserId = ADMIN_ID;
      internalState.supabaseAccountBundle = { role: 'admin' };

      expect(state.isCurrentUserAdmin()).toBe(true);
      document.body.innerHTML = renderProfileDrawerHtml(false);
      const adminBtn = document.getElementById('drawer-admin-moderation-btn');
      expect(adminBtn).not.toBeNull();

      attachProfileDrawerEvents();
      adminBtn?.click();
      document.body.innerHTML += renderProfileSubModalsHtml();
      attachProfileSubModalEvents();
      expect(document.getElementById('admin-moderation-backdrop')).not.toBeNull();

      // Sign out resets role & closes admin UI access
      await state.signOutSupabaseAccount();
      expect(state.isCurrentUserAdmin()).toBe(false);
      expect(renderProfileDrawerHtml(false)).not.toContain('drawer-admin-moderation-btn');
    });

    it('enables confirm delete button only when 6-digit OTP and acknowledgement checkbox are both valid', async () => {
      vi.doMock('../src/services/supabaseClient.ts', () => ({
        isSupabaseConfigured: () => false,
        getSupabaseClient: () => null,
      }));

      const [
        { state },
        {
          renderProfileDrawerHtml,
          renderProfileSubModalsHtml,
          attachProfileDrawerEvents,
          attachProfileSubModalEvents,
        },
      ] = await Promise.all([
        import('../src/state.ts'),
        import('../src/ui/views/ProfileView.ts'),
      ]);

      state.setSettingsOpen(true);
      document.body.innerHTML = renderProfileDrawerHtml(false);
      attachProfileDrawerEvents();
      document.getElementById('drawer-account-settings-btn')?.click();

      document.body.innerHTML = renderProfileSubModalsHtml();
      attachProfileSubModalEvents();
      document.getElementById('open-delete-account-modal-btn')?.click();

      document.body.innerHTML = renderProfileSubModalsHtml();
      attachProfileSubModalEvents();

      const otpInput = document.getElementById('delete-account-otp-input') as HTMLInputElement;
      const ackCheck = document.getElementById('delete-account-ack-checkbox') as HTMLInputElement;
      const confirmBtn = document.getElementById('confirm-delete-account-btn') as HTMLButtonElement;

      expect(confirmBtn.disabled).toBe(true);

      otpInput.value = '12a34b56';
      otpInput.dispatchEvent(new Event('input', { bubbles: true }));
      expect(otpInput.value).toBe('123456');
      expect(confirmBtn.disabled).toBe(true);

      ackCheck.checked = true;
      ackCheck.dispatchEvent(new Event('change', { bubbles: true }));
      expect(confirmBtn.disabled).toBe(false);
    });
  });

  describe('Capacitor Push Notifications & Media MIME Compatibility', () => {
    it('wires @capacitor/push-notifications in package.json, capacitor.config.ts, and unregisterAndroidPushNotifications', async () => {
      const pkg = JSON.parse(
        fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
      ) as { dependencies?: Record<string, string> };
      expect(pkg.dependencies?.['@capacitor/push-notifications']).toMatch(/^\^?8\./);

      const capConfig = fs.readFileSync(
        path.resolve(process.cwd(), 'capacitor.config.ts'),
        'utf8'
      );
      expect(capConfig).toContain('PushNotifications');
      expect(capConfig).toContain("presentationOptions: ['badge', 'sound', 'alert']");
      expect(capConfig).toContain('CapacitorUpdater');

      const {
        unregisterAndroidPushNotifications,
        setCachedAndroidPushTokenForTests,
        getCachedAndroidPushToken,
      } = await import('../src/services/pushNotificationService.ts');

      setCachedAndroidPushTokenForTests('fcm-token-test-1234567890');
      const unregisterMock = vi.fn().mockResolvedValue(undefined);
      const removeAllMock = vi.fn().mockResolvedValue(undefined);

      await unregisterAndroidPushNotifications({
        userId: null,
        pluginOverride: {
          checkPermissions: vi.fn(),
          requestPermissions: vi.fn(),
          register: vi.fn(),
          unregister: unregisterMock,
          removeAllDeliveredNotifications: removeAllMock,
          addListener: vi.fn(),
        },
      });

      expect(unregisterMock).toHaveBeenCalledTimes(1);
      expect(removeAllMock).toHaveBeenCalledTimes(1);
      expect(getCachedAndroidPushToken()).toBeNull();
    });

    it('prevents native FirebaseApp crash when google-services.json is absent while keeping FCM active once configured', async () => {
      const safePushJava = fs.readFileSync(
        path.resolve(process.cwd(), 'android/app/src/main/java/com/meow/app/SafePushNotificationsPlugin.java'),
        'utf8'
      );
      const mainActivityJava = fs.readFileSync(
        path.resolve(process.cwd(), 'android/app/src/main/java/com/meow/app/MainActivity.java'),
        'utf8'
      );

      expect(mainActivityJava).toContain('!PushNotificationsPlugin.class.equals(pluginClass)');
      expect(mainActivityJava).toContain('.add(GoogleAuthPlugin.class)');
      expect(mainActivityJava).toContain('.add(MeowPermissionsPlugin.class)');
      expect(mainActivityJava).toContain('.add(SafePushNotificationsPlugin.class)');
      expect(mainActivityJava).toMatch(/bridgeBuilder\.setPlugins\([a-zA-Z0-9_]+\);/);
      expect(mainActivityJava.indexOf('.add(SafePushNotificationsPlugin.class)')).toBeLessThan(
        mainActivityJava.indexOf('bridgeBuilder.setPlugins(')
      );
      expect(mainActivityJava.indexOf('bridgeBuilder.setPlugins(')).toBeLessThan(
        mainActivityJava.indexOf('super.load();')
      );
      expect(mainActivityJava).toContain('Log.e(');
      expect(mainActivityJava).not.toContain('throw new RuntimeException');
      expect(safePushJava).toContain('public class SafePushNotificationsPlugin extends PushNotificationsPlugin');
      expect(safePushJava).toContain('name = "PushNotifications"');
      expect(safePushJava).toContain('google_app_id');
      expect(safePushJava).toContain('gcm_defaultSenderId');
      expect(safePushJava).toContain('com.google.firebase.FirebaseApp');
      expect(safePushJava).toContain('super.register(call)');
      expect(safePushJava).toContain('super.unregister(call)');

      const {
        ensureAndroidPushRegistered,
        unregisterAndroidPushNotifications,
      } = await import('../src/services/pushNotificationService.ts');

      const registerUnconfigured = vi.fn();
      const unregisterUnconfigured = vi.fn();

      const unconfiguredRes = await ensureAndroidPushRegistered({
        userId: USER_ID,
        notificationsEnabled: true,
        promptIfNeeded: false,
        pluginOverride: {
          isConfigured: async () => ({ configured: false }),
          checkPermissions: async () => ({ receive: 'granted' }),
          requestPermissions: async () => ({ receive: 'granted' }),
          createChannel: vi.fn().mockResolvedValue(undefined),
          register: registerUnconfigured,
          unregister: unregisterUnconfigured,
          addListener: vi.fn(),
        },
      });
      expect(unconfiguredRes).toEqual({
        registered: false,
        reason: 'fcm_unconfigured',
        permissionState: 'granted',
      });
      expect(registerUnconfigured).not.toHaveBeenCalled();

      await unregisterAndroidPushNotifications({
        userId: null,
        pluginOverride: {
          isConfigured: async () => ({ configured: false }),
          checkPermissions: vi.fn(),
          requestPermissions: vi.fn(),
          register: vi.fn(),
          unregister: unregisterUnconfigured,
          addListener: vi.fn(),
        },
      });
      expect(unregisterUnconfigured).not.toHaveBeenCalled();

      const registerConfigured = vi.fn().mockResolvedValue(undefined);
      const configuredRes = await ensureAndroidPushRegistered({
        userId: USER_ID,
        notificationsEnabled: true,
        promptIfNeeded: false,
        pluginOverride: {
          isConfigured: async () => ({ configured: true }),
          checkPermissions: async () => ({ receive: 'granted' }),
          requestPermissions: async () => ({ receive: 'granted' }),
          createChannel: vi.fn().mockResolvedValue(undefined),
          register: registerConfigured,
          addListener: vi.fn(),
        },
      });
      expect(configuredRes.registered).toBe(true);
      expect(registerConfigured).toHaveBeenCalledTimes(1);
    });

    it('keeps mobile audio/video/image MIME allowlists aligned across client, Android Java, Migration 006, and Migration 008', () => {
      const requiredChatMimes = [
        'audio/3gpp',
        'audio/amr',
        'audio/x-m4a',
        'audio/x-wav',
        'video/x-m4v',
        'image/heic',
        'image/heif',
        'image/avif',
      ];
      for (const mime of requiredChatMimes) {
        expect(CHAT_MIME_TO_EXT[mime]).toBeTruthy();
      }

      const chromeJava = fs.readFileSync(
        path.resolve(process.cwd(), 'android/app/src/main/java/com/meow/app/MeowWebChromeClient.java'),
        'utf8'
      );
      expect(chromeJava).toContain('audio/3gpp');
      expect(chromeJava).toContain('audio/amr');
      expect(chromeJava).toContain('audio/x-m4a');
      expect(chromeJava).toContain('image/avif');
      expect(chromeJava).toContain('video/x-m4v');

      const redesignSchema = fs.readFileSync(
        path.resolve(process.cwd(), 'supabase/redesign/001_clean_schema.sql'),
        'utf8'
      );
      const redesignStorage = fs.readFileSync(
        path.resolve(process.cwd(), 'supabase/redesign/002_security_rls_and_storage.sql'),
        'utf8'
      );
      const redesignFunctions = fs.readFileSync(
        path.resolve(process.cwd(), 'supabase/redesign/003_functions_triggers_and_workers.sql'),
        'utf8'
      );

      for (const mime of requiredChatMimes) {
        expect(redesignStorage).toContain(mime);
      }
      expect(redesignSchema).not.toMatch(/id\s+uuid\s+PRIMARY KEY\s+REFERENCES\s+auth\.users/i);
      expect(redesignSchema).toContain('CREATE TABLE IF NOT EXISTS public.account_deletion_otps');
      expect(redesignFunctions).toContain('execute_user_account_archive');
      expect(redesignFunctions).toContain('admin_soft_delete_pet');
    });
  });
});
