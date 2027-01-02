import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const OLD_OWNER_ID = '33333333-3333-4333-8333-333333333333';
const PET_ID = '44444444-4444-4444-8444-444444444444';
const REQ_ID = '55555555-5555-4555-8555-555555555555';
const CONV_ID = '66666666-6666-4666-8666-666666666666';

const flushMicrotasks = async (rounds = 8) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

describe('Phase 4 Backend & State Audit Fixes', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-placeholder';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
    process.env.ACCOUNT_DELETION_OTP_SECRET = 'test-otp-pepper-secret';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.EMAIL_FROM = 'Meow Security <security@meow.app>';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseAuthService.ts');
    vi.doUnmock('../src/services/supabaseDataService.ts');
    vi.doUnmock('../src/services/supabaseChatService.ts');
    vi.doUnmock('../src/services/pushNotificationService.ts');
    document.body.innerHTML = '';
  });

  describe('1. Edge Function: delete-account OTP rollback on failed email delivery', () => {
    function makeOtpStoreClients(initialOtps: Array<Record<string, unknown>>) {
      const otps = initialOtps.map((o) => ({ ...o }));
      const buildQuery = (rows: Array<Record<string, unknown>>, table: string) => {
        let filtered = rows.map((r) => ({ ...r }));
        const query: Record<string, unknown> = {
          select: () => query,
          eq: (col: string, val: unknown) => {
            filtered = filtered.filter((r) => r[col] === val);
            return query;
          },
          is: (col: string, val: unknown) => {
            filtered = filtered.filter((r) => (r[col] ?? null) === val);
            return query;
          },
          maybeSingle: async () => ({ data: filtered[0] ?? null, error: null }),
          insert: async (payload: Record<string, unknown>) => {
            if (table === 'account_deletion_otps') {
              if (otps.some((o) => o.user_id === payload.user_id)) {
                return { error: { code: '23505' } };
              }
              otps.push({ ...payload });
            }
            return { error: null };
          },
          update: (payload: Record<string, unknown>) => {
            const filters: Array<[string, unknown]> = [];
            const apply = () => {
              if (table !== 'account_deletion_otps') return [];
              const matched = otps.filter((row) =>
                filters.every(([col, val]) => row[col] === val)
              );
              matched.forEach((row) => Object.assign(row, payload));
              return matched;
            };
            const chain: Record<string, unknown> = {
              eq: (col: string, val: unknown) => {
                filters.push([col, val]);
                return chain;
              },
              select: async () => ({ data: apply(), error: null }),
              maybeSingle: async () => ({ data: apply()[0] ?? null, error: null }),
              then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
                Promise.resolve({ data: null, error: null }).then(
                  (result) => {
                    apply();
                    return result;
                  }
                ).then(resolve, reject),
            };
            return chain;
          },
          upsert: async (payload: Record<string, unknown>) => {
            if (table === 'account_deletion_otps') {
              const idx = otps.findIndex((o) => o.user_id === payload.user_id);
              if (idx >= 0) {
                otps[idx] = { ...payload };
              } else {
                otps.push({ ...payload });
              }
            }
            return { error: null };
          },
          delete: () => ({
            eq: async (col: string, val: unknown) => {
              if (table === 'account_deletion_otps') {
                for (let i = otps.length - 1; i >= 0; i -= 1) {
                  if (otps[i][col] === val) otps.splice(i, 1);
                }
              }
              return { error: null };
            },
          }),
        };
        return query;
      };

      return {
        otps,
        userClient: {
          auth: {
            getUser: async () => ({
              data: {
                user: {
                  id: USER_ID,
                  email: 'owner@meow.app',
                  email_confirmed_at: '2026-01-01T00:00:00.000Z',
                },
              },
              error: null,
            }),
          },
        },
        adminClient: {
          from: (table: string) => {
            if (table === 'profiles') {
              return buildQuery([{ id: USER_ID, name: 'أحمد', deleted_at: null }], table);
            }
            if (table === 'account_deletion_otps') {
              return buildQuery(otps, table);
            }
            return buildQuery([], table);
          },
        },
      };
    }

    it('keeps the reservation row when email delivery returns !ok so the resend cooldown cannot be bypassed', async () => {
      const clients = makeOtpStoreClients([]);
      let now = 1_700_000_000_000;
      let shouldFail = true;

      const deps: DeleteAccountDeps = {
        createUserClient: () => clients.userClient as never,
        createAdminClient: () => clients.adminClient as never,
        generateOtp: () => '654321',
        nowMs: () => now,
        sendEmail: async () =>
          shouldFail
            ? { ok: false, status: 500, errorText: 'Resend outage' }
            : { ok: true, status: 200 },
      };

      const failRes = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer jwt' },
          body: JSON.stringify({ action: 'request_otp' }),
        }),
        deps
      );
      expect(failRes.status).toBe(502);
      expect(clients.otps).toHaveLength(1);

      // Immediate retry 5 seconds later must still be blocked by the 45s cooldown
      now += 5_000;
      shouldFail = false;
      const cooldownRes = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer jwt' },
          body: JSON.stringify({ action: 'request_otp' }),
        }),
        deps
      );
      expect(cooldownRes.status).toBe(429);

      // Retry after the cooldown expires must succeed
      now += 45_000;
      const okRes = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer jwt' },
          body: JSON.stringify({ action: 'request_otp' }),
        }),
        deps
      );
      expect(okRes.status).toBe(200);
      expect(clients.otps).toHaveLength(1);
    });

    it('restores prior OTP row when email delivery throws a network error', async () => {
      const oldSentAt = new Date(1_700_000_000_000 - 120_000).toISOString();
      const clients = makeOtpStoreClients([
        {
          user_id: USER_ID,
          otp_hash: 'prior-valid-hash',
          attempts: 1,
          expires_at: new Date(1_700_000_600_000).toISOString(),
          last_sent_at: oldSentAt,
        },
      ]);

      const deps: DeleteAccountDeps = {
        createUserClient: () => clients.userClient as never,
        createAdminClient: () => clients.adminClient as never,
        generateOtp: () => '999888',
        nowMs: () => 1_700_000_000_000,
        sendEmail: async () => {
          throw new Error('Network unreachable');
        },
      };

      const res = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer jwt' },
          body: JSON.stringify({ action: 'request_otp' }),
        }),
        deps
      );
      expect(res.status).toBe(502);
      expect(clients.otps).toHaveLength(1);
      expect(clients.otps[0].otp_hash).toBe('prior-valid-hash');
      expect(clients.otps[0].attempts).toBe(1);
      expect(clients.otps[0].last_sent_at).toBe(oldSentAt);
    });
  });

  describe('2. Edge Function: admin-moderation scoped .in() queries for private details & older pet owners', () => {
    it('loads user_private_details via .in(user_id, profileIds) and fetches missing older pet owner profiles', async () => {
      const inCalls: Array<{ table: string; col: string; vals: unknown[] }> = [];

      const profilesData = [
        { id: ADMIN_ID, name: 'الأدمن', role: 'admin', governorate: 'القاهرة', city: 'مدينة نصر', onboarding_done: true, created_at: '2026-01-02' },
        { id: USER_ID, name: 'مستخدم 1', role: 'user', governorate: 'الجيزة', city: 'الدقي', onboarding_done: true, created_at: '2026-01-01' },
      ];
      const olderProfilesPool = [
        ...profilesData,
        { id: OLD_OWNER_ID, name: 'مالك قديم جداً', role: 'user', governorate: 'الإسكندرية', city: 'سموحة', onboarding_done: true, created_at: '2025-01-01' },
      ];
      const privatePool = [
        { user_id: ADMIN_ID, email: 'admin@meow.app', phone: '01000000001' },
        { user_id: USER_ID, email: 'u1@meow.app', phone: '01000000002' },
      ];
      const petsPool = [
        {
          id: PET_ID,
          owner_id: OLD_OWNER_ID,
          name: 'لوزة',
          species: 'cat',
          breed: 'شيرازي',
          status: 'mating',
          governorate: 'الإسكندرية',
          city: 'سموحة',
          created_at: '2026-01-03',
          deleted_at: null,
        },
      ];

      const makeTableQuery = (rows: Array<Record<string, unknown>>, table: string) => {
        let filtered = [...rows];
        const q: Record<string, unknown> = {
          select: () => q,
          eq: (col: string, val: unknown) => {
            filtered = filtered.filter((r) => r[col] === val);
            return q;
          },
          is: (col: string, val: unknown) => {
            filtered = filtered.filter((r) => (r[col] ?? null) === val);
            return q;
          },
          in: (col: string, vals: unknown[]) => {
            inCalls.push({ table, col, vals: [...vals] });
            const set = new Set(vals);
            filtered = filtered.filter((r) => set.has(r[col]));
            return q;
          },
          order: () => q,
          limit: async (n: number) => ({
            data: table === 'profiles' && n === 120 && inCalls.every((c) => c.table !== 'profiles')
              ? profilesData.slice(0, n)
              : filtered.slice(0, n),
            error: null,
          }),
          maybeSingle: async () => ({ data: filtered[0] ?? null, error: null }),
          then: (resolve: (val: unknown) => unknown) =>
            Promise.resolve({ data: filtered, error: null }).then(resolve),
        };
        return q;
      };

      const deps: AdminModerationDeps = {
        createUserClient: () =>
          ({
            auth: {
              getUser: async () => ({ data: { user: { id: ADMIN_ID } }, error: null }),
            },
          }) as never,
        createAdminClient: () =>
          ({
            from: (table: string) => {
              if (table === 'profiles') return makeTableQuery(olderProfilesPool, table);
              if (table === 'user_private_details') return makeTableQuery(privatePool, table);
              if (table === 'pets') return makeTableQuery(petsPool, table);
              if (table === 'user_role_assignments') {
                return makeTableQuery(
                  [{ user_id: ADMIN_ID, role_id: 'role-admin', is_active: true, expires_at: null, revoked_at: null }],
                  table
                );
              }
              if (table === 'admin_roles') {
                return makeTableQuery([{ id: 'role-admin', code: 'admin', is_active: true }], table);
              }
              return makeTableQuery([], table);
            },
          }) as never,
      };

      const res = await handleAdminModerationRequest(
        new Request('https://fn.test/admin-moderation', {
          method: 'POST',
          headers: { Authorization: 'Bearer admin-jwt' },
          body: JSON.stringify({ action: 'list_overview', query: '' }),
        }),
        deps
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        users: Array<{ id: string; email: string }>;
        pets: Array<{ id: string; ownerId: string; ownerName: string }>;
      };
      expect(body.ok).toBe(true);
      expect(inCalls).toContainEqual({
        table: 'user_private_details',
        col: 'user_id',
        vals: [ADMIN_ID, USER_ID],
      });
      expect(inCalls).toContainEqual({
        table: 'profiles',
        col: 'id',
        vals: [OLD_OWNER_ID],
      });
      expect(body.pets[0].ownerName).toBe('مالك قديم جداً');
      expect(body.users.find((u) => u.id === USER_ID)?.email).toBe('');
    });
  });

  describe('3. supabaseDataService strict error checks & zero-row detection', () => {
    it('returns success=false when softDeletePet, respondContactRequest, or withdrawContactRequest matches 0 rows, and propagates syncBlock error via callback while resolving void', async () => {
      const zeroRowUpdateChain = {
        update: () => zeroRowUpdateChain,
        eq: () => zeroRowUpdateChain,
        is: () => zeroRowUpdateChain,
        in: () => zeroRowUpdateChain,
        select: () => zeroRowUpdateChain,
        maybeSingle: async () => ({ data: null, error: null }),
      };

      const failingBlockClient = {
        from: (table: string) => {
          if (table === 'blocked_users') {
            return {
              insert: async () => ({ error: { message: 'RLS blocked insert', code: '42501' } }),
              delete: () => ({
                eq: () => ({
                  eq: async () => ({ error: { message: 'RLS blocked delete', code: '42501' } }),
                }),
              }),
            };
          }
          if (table === 'group_adoption_members') {
            return {
              update: () => ({
                eq: () => ({
                  is: async () => ({ error: { message: 'Member soft delete failed' } }),
                }),
              }),
            };
          }
          return zeroRowUpdateChain;
        },
        rpc: async () => ({ data: null, error: null }),
      };

      vi.doMock('../src/services/supabaseClient.ts', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseClient: () => failingBlockClient,
      }));

      const {
        softDeletePetInSupabase,
        respondContactRequestInSupabase,
        withdrawContactRequestInSupabase,
        removeGroupAdoptionInSupabase,
        syncBlockInSupabase,
      } = await import('../src/services/supabaseDataService.ts');

      const delPet = await softDeletePetInSupabase(PET_ID, USER_ID);
      expect(delPet.success).toBe(false);

      const respondRes = await respondContactRequestInSupabase(REQ_ID, USER_ID, 'accepted');
      expect(respondRes.success).toBe(false);

      const withdrawRes = await withdrawContactRequestInSupabase(REQ_ID, USER_ID);
      expect(withdrawRes.success).toBe(false);

      const remGroup = await (removeGroupAdoptionInSupabase as unknown as (...args: unknown[]) => Promise<{ success: boolean }>)(USER_ID, PET_ID, []);
      expect(remGroup.success).toBe(false);

      const callbackResults: Array<{ success: boolean; errorMessage?: string }> = [];
      const blockReturn = await syncBlockInSupabase(
        USER_ID,
        {
          userId: ADMIN_ID,
          userName: 'حساب',
          blockedAt: '2026-01-01',
        },
        false,
        (result) => callbackResults.push(result)
      );
      expect(blockReturn).toBeUndefined();
      expect(callbackResults).toHaveLength(1);
      expect(callbackResults[0].success).toBe(false);
    });
  });

  describe('4. AppState reconnect deduplication, sign-out hygiene, rollback, and blob URL avoidance', () => {
    it('deduplicates workspace hydration in syncAfterNetworkReconnect, clears user-scoped storage on sign-out, rolls back deletePet/blockUser failures, and avoids eager URL.createObjectURL', async () => {
      const hydrateMock = vi.fn(async () => ({
        success: true,
        data: {
          matingPets: [],
          adoptionPets: [],
          userPets: [
            {
              id: PET_ID,
              ownerId: USER_ID,
              ownerName: 'سارة',
              ownerAvatar: '',
              ownerPrivacy: 'private',
              ownerShowPhone: false,
              name: 'مشمش',
              species: 'cat',
              breed: 'شيرازي',
              ageYears: 1,
              ageMonths: 0,
              gender: 'male',
              status: 'mating',
              photos: ['https://example.com/p1.jpg'],
              vaccinationStatus: 'fully_vaccinated',
              personality: [],
              color: 'أصفر',
            },
          ],
          userGroupAdoptionListing: null,
          savedPetIds: [],
          contactRequests: [],
          conversations: [],
          notifications: [],
          healthRecords: [],
          blockedUsers: [],
          reports: [],
          customStickers: [],
        },
      }));

      const softDeleteMock = vi.fn(async () => ({
        success: false,
        errorMessage: 'فشل حذف الأليف من السيرفر',
      }));
      const syncBlockMock = vi.fn(
        async (
          _blockerId: string,
          _entry: unknown,
          _unblock?: boolean,
          onResult?: (res: { success: boolean; errorMessage?: string }) => void
        ) => {
          onResult?.({ success: false, errorMessage: 'فشل الحظر على السيرفر' });
        }
      );

      vi.doMock('../src/services/supabaseClient.ts', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseClient: () => null,
      }));
      vi.doMock('../src/services/supabaseAuthService.ts', () => ({
        clearSupabasePasswordRecoveryState: vi.fn(),
        closeExternalAuthBrowserIfOpen: vi.fn(),
        fetchSupabaseUserAccountBundle: vi.fn(async () => ({
          success: true,
          bundle: {
            exists: true,
            onboardingDone: true,
            role: 'user',
            profile: {
              id: USER_ID,
              name: 'سارة',
              avatar: '',
              email: 'sara@meow.app',
              phone: '01012345678',
              city: 'القاهرة',
              privacyMode: 'private',
              showPhoneOnlyAfterApproval: false,
              showPhoneInProfile: false,
              notificationsEnabled: true,
            },
          },
        })),
        getCurrentSupabaseSession: vi.fn(async () => ({
          session: { access_token: 'tok', user: { id: USER_ID, email: 'sara@meow.app' } },
          user: { id: USER_ID, email: 'sara@meow.app' },
          isPasswordRecovery: false,
        })),
        handleSupabaseAuthCallbackUrl: vi.fn(),
        isSupabaseAuthCallbackUrl: vi.fn(() => false),
        isSupabasePasswordRecoveryActive: vi.fn(() => false),
        saveSupabaseUserAccountBundle: vi.fn(async () => ({ success: true })),
        signOutFromSupabase: vi.fn(async () => ({ success: true, message: 'ok' })),
        subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
        updateSupabaseAccountPreferences: vi.fn(async () => ({ success: true })),
      }));
      vi.doMock('../src/services/supabaseDataService.ts', () => ({
        addCustomStickerInSupabase: vi.fn(),
        addHealthRecordInSupabase: vi.fn(),
        createContactRequestInSupabase: vi.fn(),
        createReportInSupabase: vi.fn(),
        deleteCustomStickerInSupabase: vi.fn(),
        dismissNotificationInSupabase: vi.fn(),
        fetchConversationMessagesInSupabase: vi.fn(),
        hideConversationInSupabase: vi.fn(),
        hydrateSupabaseWorkspace: hydrateMock,
        markContactRequestCelebratedInSupabase: vi.fn(),
        markConversationReadInSupabase: vi.fn(),
        markConversationWelcomeCelebratedInSupabase: vi.fn(),
        markNotificationsReadInSupabase: vi.fn(),
        removeGroupAdoptionInSupabase: vi.fn(),
        respondContactRequestInSupabase: vi.fn(),
        retryAdminEmailNotificationInSupabase: vi.fn(),
        saveGroupAdoptionInSupabase: vi.fn(),
        sendMessageInSupabase: vi.fn(),
        setConversationPinnedInSupabase: vi.fn(),
        softDeletePetInSupabase: softDeleteMock,
        submitSupportMessageToSupabase: vi.fn(),
        subscribeToSupabaseWorkspaceRealtime: vi.fn(() => () => {}),
        syncBlockInSupabase: syncBlockMock,
        toggleSavedPetInSupabase: vi.fn(),
        updateRealtimeAuthToken: vi.fn(),
        upsertPetInSupabase: vi.fn(),
        withdrawContactRequestInSupabase: vi.fn(),
      }));
      vi.doMock('../src/services/supabaseChatService.ts', () => ({
        clearChatSignedUrlCache: vi.fn(),
        deleteChatMediaObjects: vi.fn(),
        editMessageInSupabase: vi.fn(),
        markMessagesDeliveredInSupabase: vi.fn(),
        resolveChatMediaSignedUrl: vi.fn(),
        sendExtendedChatMessageInSupabase: vi.fn(async () => ({
          success: true,
          data: { id: 'm1', status: 'sent', timestamp: 'الآن', createdAtMs: Date.now() },
        })),
        setConversationMutedInSupabase: vi.fn(),
        softDeleteMessageInSupabase: vi.fn(),
        uploadChatMediaInSupabase: vi.fn(async () => ({
          success: true,
          storagePath: `${CONV_ID}/${USER_ID}/img.jpg`,
          signedUrl: 'https://cdn.meow.app/signed/img.jpg',
        })),
      }));
      vi.doMock('../src/services/pushNotificationService.ts', () => ({
        deactivatePushTokenInSupabase: vi.fn(),
        ensureAndroidPushRegistered: vi.fn(async () => {}),
        getCachedAndroidPushToken: vi.fn(() => null),
        getCurrentPushSessionGeneration: vi.fn(() => 1),
        initAndroidPushNotifications: vi.fn(async () => () => {}),
        invalidatePendingAndroidPushRegistrations: vi.fn(() => 1),
        isAndroidPushRegistrationListenerReady: vi.fn(() => true),
        syncAndroidPushForegroundContext: vi.fn(async () => {}),
        unregisterAndroidPushNotifications: vi.fn(async () => {}),
        upsertPushTokenInSupabase: vi.fn(),
      }));

      // Seed user-scoped keys BEFORE loading state
      localStorage.setItem('meow_request_statuses_v1', JSON.stringify({ 'old-req': 'accepted' }));
      localStorage.setItem('meow_read_notification_ids_v1', JSON.stringify(['old-notif']));
      localStorage.setItem('meow_celebrated_approvals_v1', JSON.stringify(['old-celeb']));
      localStorage.setItem('meow_saved_pets', JSON.stringify(['old-pet']));
      localStorage.setItem('meow_blocked_users', JSON.stringify([{ userId: 'old-blk', userName: 'X', blockedAt: '2025-01-01' }]));
      localStorage.setItem('meow_onboarding_done', 'true');
      sessionStorage.setItem('meow_onboarding_owner_draft_v1', JSON.stringify({ name: 'قديم' }));
      sessionStorage.setItem('meow_onboarding_pet_draft_v1', JSON.stringify({ name: 'بسبس' }));

      const { state } = await import('../src/state.ts');
      await flushMicrotasks(15);

      hydrateMock.mockClear();
      await state.syncAfterNetworkReconnect();
      await flushMicrotasks(10);

      // Must hydrate workspace only ONCE on reconnect (not double-triggered by loadSupabaseAccountForUser)
      expect(hydrateMock).toHaveBeenCalledTimes(1);

      // deletePet rolls back on Supabase failure + sets error toast
      expect(state.getUserPets().some((p) => p.id === PET_ID)).toBe(true);
      state.deletePet(PET_ID);
      await flushMicrotasks(8);
      expect(softDeleteMock).toHaveBeenCalledWith(PET_ID, USER_ID);
      expect(state.getUserPets().some((p) => p.id === PET_ID)).toBe(true);
      expect(state.getActionFeedbackToast()?.kind).toBe('error');

      // blockUser rolls back on Supabase failure + sets error toast
      state.blockUser({ userId: ADMIN_ID, userName: 'حساب آخر' });
      await flushMicrotasks(8);
      expect(syncBlockMock).toHaveBeenCalledTimes(1);
      expect(state.isUserBlocked(ADMIN_ID)).toBe(false);

      // sendChatFileAttachmentAsync does NOT leak eager URL.createObjectURL when signedUrl succeeds
      const createObjUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-url');
      (state as unknown as { conversations: Array<Record<string, unknown>> }).conversations = [
        {
          id: CONV_ID,
          otherUserId: ADMIN_ID,
          otherUserName: 'أحمد',
          otherUserAvatar: '',
          petName: 'قطة',
          petPhoto: '',
          messages: [],
          lastMessage: '',
          lastMessageTime: 'الآن',
          unreadCount: 0,
        },
      ];
      const file = new File(['abc'], 'photo.jpg', { type: 'image/jpeg' });
      const attachRes = await state.sendChatFileAttachmentAsync({
        conversationId: CONV_ID,
        kind: 'image' as never,
        file,
      });
      expect(attachRes.success).toBe(true);
      expect(createObjUrlSpy).not.toHaveBeenCalled();

      // Sign-out removes all user-scoped localStorage & sessionStorage entries
      await state.signOutSupabaseAccount();
      expect(localStorage.getItem('meow_request_statuses_v1')).toBeNull();
      expect(localStorage.getItem('meow_read_notification_ids_v1')).toBeNull();
      expect(localStorage.getItem('meow_celebrated_approvals_v1')).toBeNull();
      expect(localStorage.getItem('meow_saved_pets')).toBeNull();
      expect(localStorage.getItem('meow_blocked_users')).toBeNull();
      expect(localStorage.getItem('meow_onboarding_done')).toBeNull();
      expect(sessionStorage.getItem('meow_onboarding_owner_draft_v1')).toBeNull();
      expect(sessionStorage.getItem('meow_onboarding_pet_draft_v1')).toBeNull();
    });
  });

  describe('5. Phase 1 Production Hardening: Pagination, Own Pets >300, Realtime Scope & Batch Signed URLs', () => {
    it('loads user own pets separately from 300+ public pets, sorts newest DESC messages ASC, and batches chat signed URLs', async () => {
      const publicPets = Array.from({ length: 300 }, (_, i) => ({
        id: `88888888-8888-4888-8888-${String(i).padStart(12, '0')}`,
        owner_id: ADMIN_ID,
        name: `PublicPet${i}`,
        species: 'cat',
        breed: 'بلدي',
        age_years: 1,
        age_months: 0,
        gender: 'male',
        status: 'mating',
        adoption_type: null,
        photos: [],
        vaccination_status: 'vaccinated',
        personality: [],
        color: 'أبيض',
        created_at: `2026-02-01T00:${String(i % 60).padStart(2, '0')}:00.000Z`,
        deleted_at: null,
      }));

      const ownHiddenPet = {
        id: PET_ID,
        owner_id: USER_ID,
        name: 'حيواني الخاص',
        species: 'cat',
        breed: 'شيرازي',
        age_years: 2,
        age_months: 0,
        gender: 'female',
        status: 'not_available',
        adoption_type: null,
        photos: [],
        vaccination_status: 'vaccinated',
        personality: [],
        color: 'رمادي',
        created_at: '2025-01-01T00:00:00.000Z',
        deleted_at: null,
      };

      const M1_ID = '10000000-0000-4000-8000-000000000001';
      const M2_ID = '10000000-0000-4000-8000-000000000002';
      const M3_ID = '10000000-0000-4000-8000-000000000003';

      const msgRowsNewestFirst = [
        {
          id: M3_ID,
          conversation_id: CONV_ID,
          sender_id: USER_ID,
          type: 'image',
          text: 'صورة 3',
          status: 'sent',
          created_at: '2026-12-01T10:03:00.000Z',
        },
        {
          id: M2_ID,
          conversation_id: CONV_ID,
          sender_id: ADMIN_ID,
          type: 'image',
          text: 'صورة 2',
          status: 'delivered',
          created_at: '2026-12-01T10:02:00.000Z',
        },
        {
          id: M1_ID,
          conversation_id: CONV_ID,
          sender_id: USER_ID,
          type: 'text',
          text: 'أول رسالة',
          status: 'read',
          created_at: '2026-12-01T10:01:00.000Z',
        },
      ];

      const attachmentRows = [
        {
          id: 'att-m2',
          message_id: M2_ID,
          storage_bucket: 'chat-media',
          storage_path: `${CONV_ID}/${ADMIN_ID}/m2.jpg`,
          mime_type: 'image/jpeg',
          byte_size: 1024,
          original_filename: 'm2.jpg',
          duration_seconds: null,
          sort_order: 0,
          created_at: '2026-12-01T10:02:00.000Z',
        },
        {
          id: 'att-m3',
          message_id: M3_ID,
          storage_bucket: 'chat-media',
          storage_path: `${CONV_ID}/${USER_ID}/m3.jpg`,
          mime_type: 'image/jpeg',
          byte_size: 2048,
          original_filename: 'm3.jpg',
          duration_seconds: null,
          sort_order: 0,
          created_at: '2026-12-01T10:03:00.000Z',
        },
      ];

      const createSignedUrlsCalls: string[][] = [];
      const createSignedUrlSpy = vi.fn();

      const buildMockTable = (table: string) => {
        const filters: Array<{ op: string; col: string; val: unknown }> = [];
        let orderAsc = true;
        const exec = (): { data: unknown; error: null } => {
          if (table === 'pets') {
            const ownerFilter = filters.find((f) => f.op === 'eq' && f.col === 'owner_id');
            if (ownerFilter && ownerFilter.val === USER_ID) {
              return { data: [ownHiddenPet], error: null };
            }
            const inFilter = filters.find((f) => f.op === 'in' && f.col === 'id');
            if (inFilter && Array.isArray(inFilter.val)) {
              const all = [...publicPets, ownHiddenPet];
              return { data: all.filter((p) => (inFilter.val as string[]).includes(p.id)), error: null };
            }
            return { data: publicPets, error: null };
          }
          if (table === 'profiles') {
            return {
              data: [
                { id: USER_ID, name: 'سارة', avatar_url: '', privacy_mode: 'private', show_phone_after_approval: false },
                { id: ADMIN_ID, name: 'أحمد', avatar_url: '', privacy_mode: 'private', show_phone_after_approval: false },
              ],
              error: null,
            };
          }
          if (table === 'conversations') {
            return {
              data: [
                {
                  id: CONV_ID,
                  request_id: REQ_ID,
                  user_a_id: USER_ID,
                  user_b_id: ADMIN_ID,
                  pet_id: PET_ID,
                  last_message_text: 'صورة 3',
                  last_message_at: '2026-12-01T10:03:00.000Z',
                  created_at: '2026-12-01T10:00:00.000Z',
                },
              ],
              error: null,
            };
          }
          if (table === 'messages') {
            const sorted = [...msgRowsNewestFirst].sort((a, b) =>
              orderAsc
                ? a.created_at.localeCompare(b.created_at)
                : b.created_at.localeCompare(a.created_at)
            );
            return { data: sorted, error: null };
          }
          if (table === 'message_attachments') {
            return { data: attachmentRows, error: null };
          }
          return { data: [], error: null };
        };

        const q: Record<string, unknown> = {
          select: () => q,
          eq: (col: string, val: unknown) => {
            filters.push({ op: 'eq', col, val });
            return q;
          },
          is: (col: string, val: unknown) => {
            filters.push({ op: 'is', col, val });
            return q;
          },
          in: (col: string, val: unknown) => {
            filters.push({ op: 'in', col, val });
            return q;
          },
          or: () => q,
          order: (_col: string, opts?: { ascending?: boolean }) => {
            if (typeof opts?.ascending === 'boolean') orderAsc = opts.ascending;
            return q;
          },
          limit: () => Promise.resolve(exec()),
          then: (resolve: (val: unknown) => unknown) => Promise.resolve(exec()).then(resolve),
        };
        return q;
      };

      vi.doMock('../src/services/supabaseClient.ts', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseClient: () => ({
          from: (table: string) => buildMockTable(table),
          storage: {
            from: () => ({
              createSignedUrls: async (paths: string[]) => {
                createSignedUrlsCalls.push(paths);
                return {
                  data: paths.map((p) => ({ path: p, signedUrl: `https://signed.batch/${p}` })),
                  error: null,
                };
              },
              createSignedUrl: createSignedUrlSpy,
            }),
          },
        }),
      }));

      const [{ clearChatSignedUrlCache }, { hydrateSupabaseWorkspace }] = await Promise.all([
        import('../src/services/supabaseChatService.ts'),
        import('../src/services/supabaseDataService.ts'),
      ]);
      clearChatSignedUrlCache();

      const res = await hydrateSupabaseWorkspace(USER_ID);
      expect(res.success).toBe(true);
      expect(res.data?.userPets.some((p) => p.id === PET_ID)).toBe(true);
      expect(res.data?.matingPets).toHaveLength(300);

      const conv = res.data?.conversations[0];
      expect(conv?.messages.map((m) => m.id)).toEqual([M1_ID, M2_ID, M3_ID]);
      expect(createSignedUrlsCalls).toHaveLength(1);
      expect(createSignedUrlsCalls[0]).toEqual([
        `${CONV_ID}/${ADMIN_ID}/m2.jpg`,
        `${CONV_ID}/${USER_ID}/m3.jpg`,
      ]);
      expect(createSignedUrlSpy).not.toHaveBeenCalled();
    });

    it('paginates older messages via beforeCreatedAt cursor and preserves loaded history on refresh', async () => {
      const allMessages = [
        { id: 'm1', conversation_id: CONV_ID, sender_id: USER_ID, message_type: 'text', text: '1', status: 'read', created_at: '2026-12-01T10:01:00.000Z' },
        { id: 'm2', conversation_id: CONV_ID, sender_id: ADMIN_ID, message_type: 'text', text: '2', status: 'read', created_at: '2026-12-01T10:02:00.000Z' },
        { id: 'm3', conversation_id: CONV_ID, sender_id: USER_ID, message_type: 'text', text: '3', status: 'read', created_at: '2026-12-01T10:03:00.000Z' },
        { id: 'm4', conversation_id: CONV_ID, sender_id: ADMIN_ID, message_type: 'text', text: '4', status: 'read', created_at: '2026-12-01T10:04:00.000Z' },
        { id: 'm5', conversation_id: CONV_ID, sender_id: USER_ID, message_type: 'text', text: '5', status: 'sent', created_at: '2026-12-01T10:05:00.000Z' },
      ];

      vi.doMock('../src/services/supabaseClient.ts', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseClient: () => ({
          from: () => {
            let beforeIso: string | null = null;
            let limitN = 100;
            const q: Record<string, unknown> = {
              select: () => q,
              eq: () => q,
              is: () => q,
              lt: (_col: string, val: string) => {
                beforeIso = val;
                return q;
              },
              order: () => q,
              maybeSingle: async () => ({ data: null, error: null }),
              limit: async (n: number) => {
                limitN = n;
                const filtered = beforeIso
                  ? allMessages.filter((m) => m.created_at < beforeIso!)
                  : allMessages;
                const descSlice = [...filtered]
                  .sort((a, b) => b.created_at.localeCompare(a.created_at))
                  .slice(0, limitN);
                return { data: descSlice, error: null };
              },
            };
            return q;
          },
          storage: { from: () => ({ createSignedUrl: vi.fn() }) },
        }),
      }));

      const { fetchConversationMessagesInSupabase } = await import(
        '../src/services/supabaseDataService.ts'
      );

      // Page 1 (newest 2 -> asks for 3 to detect hasMore)
      const page1 = await fetchConversationMessagesInSupabase(CONV_ID, USER_ID, { limit: 2 });
      expect(page1.success).toBe(true);
      expect(page1.hasMore).toBe(true);
      expect((page1.data || []).map((m) => m.id)).toEqual(['m4', 'm5']);
      expect(page1.oldestCreatedAt).toBe('2026-12-01T10:04:00.000Z');

      // Page 2 (older 2 before m4)
      const page2 = await fetchConversationMessagesInSupabase(CONV_ID, USER_ID, {
        limit: 2,
        beforeCreatedAt: page1.oldestCreatedAt!,
      });
      expect(page2.success).toBe(true);
      expect(page2.hasMore).toBe(true);
      expect((page2.data || []).map((m) => m.id)).toEqual(['m2', 'm3']);

      // Page 3 (oldest remaining)
      const page3 = await fetchConversationMessagesInSupabase(CONV_ID, USER_ID, {
        limit: 2,
        beforeCreatedAt: page2.oldestCreatedAt!,
      });
      expect(page3.success).toBe(true);
      expect(page3.hasMore).toBe(false);
      expect((page3.data || []).map((m) => m.id)).toEqual(['m1']);
    });

    it('scopes Realtime messages subscription to conversationIds and supports StateManager pagination', async () => {
      const subscribedFilters: Array<Record<string, unknown>> = [];
      const mockChannel = {
        on: (_type: string, filterObj: Record<string, unknown>) => {
          subscribedFilters.push(filterObj);
          return mockChannel;
        },
        subscribe: () => mockChannel,
      };
      vi.doMock('../src/services/supabaseClient.ts', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseClient: () => ({
          channel: () => mockChannel,
          removeChannel: vi.fn(),
        }),
      }));

      const { subscribeToSupabaseWorkspaceRealtime } = await import(
        '../src/services/supabaseDataService.ts'
      );

      subscribeToSupabaseWorkspaceRealtime(USER_ID, () => {}, { conversationIds: [CONV_ID] });
      const msgInsertSub = subscribedFilters.find(
        (f) => f.table === 'messages' && f.event === 'INSERT'
      );
      expect(msgInsertSub?.filter).toBe(`conversation_id=in.(${CONV_ID})`);
    });
  });

  describe('6. Deleted Account Guard & Account Switching with FCM Token Isolation', () => {
    it('forces clean sign-out when loaded account has isDeleted=true', async () => {
      const signOutSpy = vi.fn(async () => ({ success: true, message: 'ok' }));
      const unregisterSpy = vi.fn(async () => {});
      const invalidateSpy = vi.fn(() => 2);

      vi.doMock('../src/services/supabaseClient.ts', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseClient: () => null,
      }));
      vi.doMock('../src/services/supabaseAuthService.ts', () => ({
        clearSupabasePasswordRecoveryState: vi.fn(),
        closeExternalAuthBrowserIfOpen: vi.fn(),
        fetchSupabaseUserAccountBundle: vi.fn(async () => ({
          success: true,
          bundle: { exists: false, onboardingDone: false, isDeleted: true },
        })),
        getCurrentSupabaseSession: vi.fn(async () => ({
          configured: true,
          session: { access_token: 'tok', user: { id: USER_ID, email: 'deleted@meow.app' } },
          user: { id: USER_ID, email: 'deleted@meow.app' },
          isPasswordRecovery: false,
        })),
        handleSupabaseAuthCallbackUrl: vi.fn(),
        isSupabaseAuthCallbackUrl: vi.fn(() => false),
        isSupabasePasswordRecoveryActive: vi.fn(() => false),
        saveSupabaseUserAccountBundle: vi.fn(),
        signOutFromSupabase: signOutSpy,
        subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
        updateSupabaseAccountPreferences: vi.fn(),
      }));
      vi.doMock('../src/services/pushNotificationService.ts', () => ({
        deactivatePushTokenInSupabase: vi.fn(),
        ensureAndroidPushRegistered: vi.fn(async () => ({ registered: false })),
        getCachedAndroidPushToken: vi.fn(() => null),
        getCurrentPushSessionGeneration: vi.fn(() => 1),
        initAndroidPushNotifications: vi.fn(async () => () => {}),
        invalidatePendingAndroidPushRegistrations: invalidateSpy,
        isAndroidPushRegistrationListenerReady: vi.fn(() => true),
        syncAndroidPushForegroundContext: vi.fn(async () => {}),
        unregisterAndroidPushNotifications: unregisterSpy,
        upsertPushTokenInSupabase: vi.fn(),
      }));

      const { state } = await import('../src/state.ts');
      await flushMicrotasks(15);

      expect(invalidateSpy).toHaveBeenCalled();
      expect(unregisterSpy).toHaveBeenCalledWith({ userId: null, token: null });
      expect(signOutSpy).toHaveBeenCalled();
      expect(state.getSupabaseUserId()).toBeNull();
      expect(state.getOnboardingStep()).toBe('auth_method');
      expect(state.getSupabaseAuthError()).toContain('حذف');
    });

    it('rejects stale push token upserts when session generation advances on account switch', async () => {
      const registeredTokens: string[] = [];
      vi.doMock('../src/services/supabaseClient.ts', () => ({
        isSupabaseConfigured: () => true,
        getSupabaseClient: () => ({
          rpc: async (fn: string, args: { p_token?: string }) => {
            if (fn === 'register_my_push_token') {
              registeredTokens.push(String(args.p_token || ''));
              return { data: true, error: null };
            }
            return { data: null, error: null };
          },
        }),
      }));

      const pushSvc = await import('../src/services/pushNotificationService.ts');
      const genUserA = pushSvc.getCurrentPushSessionGeneration();
      pushSvc.invalidatePendingAndroidPushRegistrations();

      // Stale token callback from User A after switching to User B must be dropped
      await pushSvc.upsertPushTokenInSupabase({
        userId: USER_ID,
        token: 'fcm-token-long-enough-123456',
        expectedGeneration: genUserA,
      });
      expect(registeredTokens).toEqual([]);

      // Valid upload for User B under current generation succeeds (and deduplicates repeat calls)
      const genUserB = pushSvc.getCurrentPushSessionGeneration();
      await pushSvc.upsertPushTokenInSupabase({
        userId: OLD_OWNER_ID,
        token: 'fcm-token-long-enough-123456',
        expectedGeneration: genUserB,
      });
      await pushSvc.upsertPushTokenInSupabase({
        userId: OLD_OWNER_ID,
        token: 'fcm-token-long-enough-123456',
        expectedGeneration: genUserB,
      });
      expect(registeredTokens).toEqual(['fcm-token-long-enough-123456']);
    });
  });

  describe('7. Edge Functions Hardening: Push Cache/Claim, EMAIL_FROM Verification, Auth Retry & Admin Pagination', () => {
    it('send-push-notification caches OAuth token, prevents concurrent duplicate dispatch, deactivates SENDER_ID_MISMATCH, and distinguishes skipped vs failed', async () => {
      const {
        handlePushNotificationRequest,
        clearFcmOAuthTokenCacheForTests,
      } = await import('../supabase/functions/send-push-notification/index.ts');
      clearFcmOAuthTokenCacheForTests();

      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
      process.env.PUSH_WEBHOOK_SECRET = 'webhook-secret-xyz';
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
        project_id: 'meow-proj',
        client_email: 'fcm@meow-proj.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
      });

      const outboxState: Record<string, { status: string; attempt_count: number; updated_at: string; last_error?: string | null }> = {
        'outbox-1': { status: 'pending', attempt_count: 0, updated_at: '2026-12-01T10:00:00Z' },
        'outbox-busy': { status: 'processing', attempt_count: 1, updated_at: new Date().toISOString() },
      };
      const deactivatedIds: string[] = [];

      const adminClient = {
        from: (table: string) => {
          if (table === 'profiles') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { notifications_enabled: true, deleted_at: null },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'user_push_tokens') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    eq: async () => ({
                      data: [{ id: 'tok-mismatch', token: 'old-sender-token' }],
                      error: null,
                    }),
                  }),
                }),
              }),
              update: () => ({
                in: async (_col: string, ids: string[]) => {
                  deactivatedIds.push(...ids);
                  return { error: null };
                },
              }),
            };
          }
          if (table === 'profiles') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { deleted_at: null },
                    error: null,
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
          if (table === 'push_notification_outbox') {
            return {
              select: () => ({
                eq: (_col: string, id: string) => ({
                  maybeSingle: async () => ({ data: outboxState[id] ? { id, ...outboxState[id] } : null, error: null }),
                }),
              }),
              update: (vals: Record<string, unknown>) => ({
                eq: (_col: string, id: string) => {
                  const row = outboxState[id];
                  const finalize = () => {
                    if (row) {
                      Object.assign(row, vals);
                    }
                    return { error: null };
                  };
                  return {
                    or: () => ({
                      select: async () => {
                        if (!row || row.status !== 'pending') {
                          return { data: [], error: null };
                        }
                        Object.assign(row, vals);
                        return { data: [{ id, attempt_count: row.attempt_count }], error: null };
                      },
                    }),
                    then: (resolve: (v: unknown) => unknown) => Promise.resolve(finalize()).then(resolve),
                  };
                },
              }),
            };
          }
          return {};
        },
      };

      // A) Busy processing row is skipped without duplicate FCM send
      const sendSpy = vi.fn();
      const busyRes = await handlePushNotificationRequest(
        new Request('https://fn.local/send-push-notification', {
          method: 'POST',
          headers: { 'x-webhook-secret': 'webhook-secret-xyz' },
          body: JSON.stringify({
            table: 'push_notification_outbox',
            record: {
              id: 'outbox-busy',
              recipient_user_id: USER_ID,
              sender_user_id: ADMIN_ID,
              event_type: 'new_message',
              title: 'رسالة',
              body: 'أهلاً',
            },
          }),
        }),
        { createAdminClient: () => adminClient as never, sendFcmMessage: sendSpy }
      );
      expect(await busyRes.json()).toMatchObject({ ok: true, skipped: 'dispatch_in_progress' });
      expect(sendSpy).not.toHaveBeenCalled();

      // B) SENDER_ID_MISMATCH deactivates token and marks outbox 'skipped' (all_tokens_deactivated)
      const mismatchRes = await handlePushNotificationRequest(
        new Request('https://fn.local/send-push-notification', {
          method: 'POST',
          headers: { 'x-webhook-secret': 'webhook-secret-xyz' },
          body: JSON.stringify({
            table: 'push_notification_outbox',
            record: {
              id: 'outbox-1',
              recipient_user_id: USER_ID,
              sender_user_id: ADMIN_ID,
              event_type: 'new_message',
              title: 'رسالة',
              body: 'أهلاً',
            },
          }),
        }),
        {
          createAdminClient: () => adminClient as never,
          mintAccessToken: async () => 'oauth-tok',
          sendFcmMessage: async () => ({
            ok: false,
            status: 403,
            errorCode: 'SENDER_ID_MISMATCH',
            errorMessage: 'SenderId mismatch',
          }),
        }
      );
      expect(mismatchRes.status).toBe(200);
      expect(deactivatedIds).toEqual(['tok-mismatch']);
      expect(outboxState['outbox-1'].status).toBe('skipped');
      expect(outboxState['outbox-1'].last_error).toBe('all_tokens_deactivated');
      expect(outboxState['outbox-1'].attempt_count).toBe(1);
    });

    it('rejects onboarding@resend.dev fallback in delete-account and handles auth deleteUser retry + ban fallback', async () => {
      process.env.EMAIL_FROM = 'Meow <onboarding@resend.dev>';
      const clients = {
        userClient: {
          auth: {
            getUser: async () => ({
              data: {
                user: {
                  id: USER_ID,
                  email: 'u@meow.app',
                  email_confirmed_at: '2026-01-01T00:00:00.000Z',
                },
              },
              error: null,
            }),
          },
        },
        adminClient: {
          from: () => ({
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { id: USER_ID, name: 'عمر', deleted_at: null }, error: null }),
              }),
            }),
          }),
        },
      };

      const rejectedRes = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer jwt' },
          body: JSON.stringify({ action: 'request_otp' }),
        }),
        {
          createUserClient: () => clients.userClient as never,
          createAdminClient: () => clients.adminClient as never,
        }
      );
      expect(rejectedRes.status).toBe(503);

      // Auth delete failure cleans up storage, retries deleteUser twice, bans user, and returns 502
      process.env.EMAIL_FROM = 'Meow Security <security@meow.app>';
      const cryptoNode = await import('node:crypto');
      const storedHash = cryptoNode
        .createHash('sha256')
        .update(`123456:${USER_ID}:${process.env.ACCOUNT_DELETION_OTP_SECRET}`)
        .digest('hex');

      const removedPaths: string[] = [];
      const deleteUserMock = vi.fn(async () => ({ error: { message: 'Transient Auth error' } }));
      const updateUserByIdMock = vi.fn(async () => ({ error: null }));

      const partialAdminClient = {
        storage: {
          from: () => ({
            list: async (uid: string) => ({ data: uid === USER_ID ? [{ name: 'avatar.jpg' }] : [], error: null }),
            remove: async (paths: string[]) => {
              removedPaths.push(...paths);
              return { error: null };
            },
          }),
        },
        from: (table: string) => {
          if (table === 'profiles') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { id: USER_ID, deleted_at: null }, error: null }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    otp_hash: storedHash,
                    attempts: 0,
                    expires_at: new Date(Date.now() + 60_000).toISOString(),
                  },
                  error: null,
                }),
              }),
            }),
            update: () => {
              const updateQuery = {
                eq: () => updateQuery,
                select: async () => ({ data: [{ user_id: USER_ID }], error: null }),
              };
              return updateQuery;
            },
            delete: () => {
              const delQuery = {
                eq: () => delQuery,
                select: async () => ({ data: [{ user_id: USER_ID }], error: null }),
              };
              return delQuery;
            },
          };
        },
        rpc: async () => ({ data: true, error: null }),
        auth: {
          admin: {
            deleteUser: deleteUserMock,
            updateUserById: updateUserByIdMock,
          },
        },
      };

      const delRes = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer jwt' },
          body: JSON.stringify({ action: 'confirm_delete', otp: '123456', acknowledged: true }),
        }),
        {
          createUserClient: () => clients.userClient as never,
          createAdminClient: () => partialAdminClient as never,
        }
      );

      expect(delRes.status).toBe(502);
      const delJson = (await delRes.json()) as Record<string, unknown>;
      expect(delJson).toMatchObject({ archived: true, authDeleted: false, authDisabled: true });
      expect(deleteUserMock).toHaveBeenCalledTimes(2);
      expect(updateUserByIdMock).toHaveBeenCalledWith(USER_ID, { ban_duration: '876000h' });
      expect(removedPaths.length).toBeGreaterThan(0);
    });

    it('admin-moderation searches beyond 120 rows when paginated PostgREST .range() and .or() are available', async () => {
      const targetBeyond120Id = '99999999-9999-4999-8999-999999999999';
      const profilesPool = [
        { id: ADMIN_ID, role: 'admin', name: 'الأدمن', city: 'القاهرة', deleted_at: null, created_at: '2026-12-10' },
        ...Array.from({ length: 140 }, (_, i) => ({
          id: `77777777-7777-4777-8777-${String(i).padStart(12, '0')}`,
          role: 'user',
          name: `مستخدم ${i}`,
          city: 'الجيزة',
          deleted_at: null,
          created_at: '2026-12-01',
        })),
        { id: targetBeyond120Id, role: 'user', name: 'نادر البعيد', city: 'أسوان', deleted_at: null, created_at: '2025-01-01' },
      ];
      const privPool = [
        { user_id: targetBeyond120Id, email: 'nader.far@meow.app', phone: '01199999999' },
      ];

      const makePagedQuery = (rows: Array<Record<string, unknown>>) => {
        let filtered = [...rows];
        const q: Record<string, unknown> = {
          select: () => q,
          eq: (col: string, val: unknown) => {
            filtered = filtered.filter((r) => r[col] === val);
            return q;
          },
          is: (col: string, val: unknown) => {
            filtered = filtered.filter((r) => (r[col] ?? null) === val);
            return q;
          },
          in: (col: string, vals: unknown[]) => {
            const set = new Set(vals);
            filtered = filtered.filter((r) => set.has(r[col]));
            return q;
          },
          or: (filterStr: string) => {
            const terms = Array.from(filterStr.matchAll(/ilike\.%([^%]+)%/gi)).map((m) =>
              m[1].toLowerCase()
            );
            filtered = filtered.filter((r) =>
              Object.values(r).some((v) =>
                terms.some((t) => String(v ?? '').toLowerCase().includes(t))
              )
            );
            return q;
          },
          order: () => q,
          range: async (from: number, to: number) => ({
            data: filtered.slice(from, to + 1),
            error: null,
          }),
          limit: async (n: number) => ({ data: filtered.slice(0, n), error: null }),
          maybeSingle: async () => ({ data: filtered[0] ?? null, error: null }),
          then: (resolve: (val: unknown) => unknown) =>
            Promise.resolve({ data: filtered, error: null }).then(resolve),
        };
        return q;
      };

      const res = await handleAdminModerationRequest(
        new Request('https://fn.test/admin-moderation', {
          method: 'POST',
          headers: { Authorization: 'Bearer admin-jwt' },
          body: JSON.stringify({ action: 'list_overview', query: 'نادر' }),
        }),
        {
          createUserClient: () =>
            ({ auth: { getUser: async () => ({ data: { user: { id: ADMIN_ID } }, error: null }) } }) as never,
          createAdminClient: () =>
            ({
              from: (table: string) => {
                if (table === 'profiles') return makePagedQuery(profilesPool);
                if (table === 'user_private_details') return makePagedQuery(privPool);
                if (table === 'user_role_assignments') {
                  return makePagedQuery([
                    { user_id: ADMIN_ID, role_id: 'role-admin', is_active: true, expires_at: null, revoked_at: null },
                  ]);
                }
                if (table === 'admin_roles') {
                  return makePagedQuery([{ id: 'role-admin', code: 'admin', is_active: true }]);
                }
                return makePagedQuery([]);
              },
            }) as never,
        }
      );

      expect(res.status).toBe(200);
      const data = (await res.json()) as { users: Array<{ id: string; email: string }> };
      expect(data.users.map((u) => u.id)).toEqual([targetBeyond120Id]);
      expect(data.users[0].email).toBe('');
    });
  });
});
