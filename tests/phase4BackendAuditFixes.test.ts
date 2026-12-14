import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('https://esm.sh/@supabase/supabase-js@2.49.1', () => ({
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
        let filtered = [...rows];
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
              data: { user: { id: USER_ID, email: 'owner@meow.app' } },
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

    it('deletes freshly inserted OTP row when email delivery returns !ok so immediate retry succeeds without 429 cooldown', async () => {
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
      expect(clients.otps).toHaveLength(0);

      // Immediate retry 5 seconds later must succeed instead of returning 429
      now += 5_000;
      shouldFail = false;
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
      expect(body.users.find((u) => u.id === USER_ID)?.email).toBe('u1@meow.app');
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

      const remGroup = await removeGroupAdoptionInSupabase({
        ownerId: USER_ID,
        groupPetId: PET_ID,
        updatedPets: [],
      });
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
              vaccinationStatus: 'vaccinated',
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
        buildMessageConversationFilterKey: vi.fn((ids?: string[] | null) => ids && ids.filter((id) => typeof id === 'string').sort().join(',')),
        syncBlockInSupabase: syncBlockMock,
        toggleSavedPetInSupabase: vi.fn(),
        updateRealtimeAuthToken: vi.fn(),
        upsertPetInSupabase: vi.fn(),
        withdrawContactRequestInSupabase: vi.fn(),
      }));
      vi.doMock('../src/services/supabaseChatService.ts', () => ({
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
        initAndroidPushNotifications: vi.fn(async () => () => {}),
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
        kind: 'file',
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
});
