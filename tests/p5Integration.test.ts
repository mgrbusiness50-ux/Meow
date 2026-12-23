// ============================================================================
// Meow P5 Complete Backend Integration Test Suite
// Validates local alignment between Frontend services, State, UI composer,
// Edge Functions, and the P1-P4 Clean-Start schema contracts.
// NOTE: Local unit/integration tests verify contracts & logic ONLY — live
// PostgreSQL RLS/trigger/RPC execution must be verified on meow-staging.
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('https://esm.sh/@supabase/supabase-js@2.49.1', () => ({
  createClient: vi.fn(),
}));

import { createClient as mockedCreateClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { handleAdminNotificationRequest } from '../supabase/functions/send-support-email/index.ts';
import { handleDeleteAccountRequest } from '../supabase/functions/delete-account/index.ts';
import {
  clearFoundationLookupCache,
  isAppSectionVisible,
  isFeatureFlagEnabled,
  loadFoundationCatalogs,
  resolveBreedId,
  resolveColorFamilyId,
  resolveHealthStatusId,
  resolveReportReasonId,
  resolveSpeciesId,
  resolveSupportCategoryId,
  resolveVaccinationStatusId,
} from '../src/services/foundationLookupService.ts';
import {
  mapDbConversationToModel,
  mapDbMessageToModel,
  mapDbProfileToUserProfile,
  mapUserProfileToDbUpsert,
} from '../src/services/supabaseMappers.ts';
import { DELETED_USER_DISPLAY_NAME } from '../src/config/domainTypes.ts';
import { renderChatView } from '../src/ui/views/ChatView.ts';
import { state } from '../src/state.ts';
import type { Conversation, UserProfile } from '../src/types.ts';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const CONV_ID = '33333333-3333-4333-8333-333333333333';
const REPORT_ID = '44444444-4444-4444-8444-444444444444';

describe('P5 Complete Backend Integration', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    clearFoundationLookupCache();
    localStorage.clear();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('https://esm.sh/@supabase/supabase-js@2.49.1');
    vi.unstubAllGlobals();
  });

  it('1. foundationLookupService loads P1 catalogs dynamically and resolves UUIDs without hardcoding', async () => {
    const tables: Record<string, unknown[]> = {
      pet_species: [{ id: 'sp-cat', code: 'cat', label_ar: 'قط', label_en: 'Cat', sort_order: 1, is_active: true, created_at: '', updated_at: '' }],
      pet_breeds: [{ id: 'br-shirazi', species_id: 'sp-cat', code: 'shirazi', label_ar: 'شيرازي', label_en: 'Persian', sort_order: 1, is_active: true, created_at: '', updated_at: '' }],
      pet_colors: [{ id: 'col-white', code: 'white', label_ar: 'أبيض', label_en: 'White', match_keywords: ['أبيض'], sort_order: 1, is_active: true, created_at: '', updated_at: '' }],
      pet_personality_traits: [],
      health_statuses: [{ id: 'hs-exc', code: 'excellent', label_ar: 'ممتازة', compat_bonus: 10, sort_order: 1, is_active: true, created_at: '', updated_at: '' }],
      vaccination_statuses: [{ id: 'vs-full', code: 'fully_vaccinated', label_ar: 'مطعّم بالكامل', compat_bonus: 10, pair_compat_bonus: 5, sort_order: 1, is_active: true, created_at: '', updated_at: '' }],
      report_reasons: [{ id: 'rr-spam', code: 'spam', label_ar: 'إزعاج أو رسائل متكررة', applicable_targets: ['user', 'chat'], sort_order: 1, is_active: true, created_at: '', updated_at: '' }],
      support_categories: [{ id: 'sc-tech', code: 'technical', label_ar: 'مشكلة تقنية', sort_order: 2, is_active: true, created_at: '', updated_at: '' }],
      app_sections: [
        { id: 'sec-mating', code: 'mating', name_ar: 'التزاوج', name_en: 'Mating', description_ar: '', status: 'active', route_key: 'mating', sort_order: 1, is_visible_in_nav: true, metadata: {}, created_at: '', updated_at: '' },
        { id: 'sec-clinics', code: 'clinics', name_ar: 'العيادات', name_en: 'Clinics', description_ar: '', status: 'coming_soon', route_key: 'clinics', sort_order: 4, is_visible_in_nav: false, metadata: {}, created_at: '', updated_at: '' },
      ],
      feature_flags: [
        { id: 'ff-stickers', key: 'stickers_enabled', description: '', enabled: false, rollout_percent: 0, target_platforms: ['web'], starts_at: null, ends_at: null, metadata: {}, created_at: '', updated_at: '' },
      ],
    };

    const makeQuery = (rows: unknown[]) => {
      const q = {
        select: () => q,
        eq: () => q,
        order: async () => ({ data: rows, error: null }),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
      };
      return q;
    };

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        from: (t: string) => makeQuery(tables[t] ?? []),
        rpc: async (fn: string) =>
          fn === 'get_public_app_config'
            ? { data: { sections: [], feature_flags: {}, config: {}, generated_at: '' }, error: null }
            : { data: null, error: null },
      }),
    }));

    const mod = await import('../src/services/foundationLookupService.ts');
    mod.clearFoundationLookupCache();
    const catalogs = await mod.loadFoundationCatalogs({ forceRefresh: true });
    expect(catalogs).not.toBeNull();
    expect(resolveSpeciesId(catalogs, 'cat')).toBe('sp-cat');
    expect(resolveBreedId(catalogs, 'sp-cat', 'شيرازي')).toBe('br-shirazi');
    expect(resolveColorFamilyId(catalogs, 'أبيض ناصع')).toBe('col-white');
    expect(resolveHealthStatusId(catalogs, 'ممتازة')).toBe('hs-exc');
    expect(resolveVaccinationStatusId(catalogs, 'fully_vaccinated')).toBe('vs-full');
    expect(resolveReportReasonId(catalogs, 'spam')).toBe('rr-spam');
    expect(resolveSupportCategoryId(catalogs, 'technical')).toBe('sc-tech');
    expect(isAppSectionVisible(catalogs, 'mating')).toBe(true);
    expect(isAppSectionVisible(catalogs, 'clinics')).toBe(false);
    expect(isFeatureFlagEnabled(catalogs, 'stickers_enabled')).toBe(false);
    // Keep import used for TS check
    expect(typeof loadFoundationCatalogs).toBe('function');
  });

  it('2. profiles & user_private_details mappers exclude email, privacy_mode, and show_phone_only_after_approval', () => {
    const profile: UserProfile = {
      id: USER_A,
      name: 'ياسمين',
      phone: '01012345678',
      email: 'yasmin@example.com',
      avatar: '',
      city: 'القاهرة',
      privacyMode: 'public',
      showPhoneInProfile: true,
      showPhoneOnlyAfterApproval: false,
      notificationsEnabled: false,
    };

    const payload = mapUserProfileToDbUpsert(profile, {
      adviceDismissed: true,
      onboardingDone: true,
    });
    expect(payload.profile).not.toHaveProperty('privacy_mode');
    expect(payload.profile).not.toHaveProperty('show_phone_only_after_approval');
    expect(payload.profile).not.toHaveProperty('email');
    expect(payload.profile).toHaveProperty('show_phone_in_profile', true);
    expect(payload.privateDetails).not.toHaveProperty('email');
    expect(payload.privateDetails).toMatchObject({
      user_id: USER_A,
      phone: '01012345678',
      notifications_enabled: false,
      advice_dismissed: true,
      onboarding_done: true,
    });

    const roundTripped = mapDbProfileToUserProfile(
      {
        id: USER_A,
        name: 'ياسمين',
        avatar_url: null as unknown as string,
        city_label: 'القاهرة',
        area_label: 'المعادي',
        show_phone_in_profile: false,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as unknown as Parameters<typeof mapDbProfileToUserProfile>[0],
      {
        user_id: USER_A,
        phone: '01012345678',
        notifications_enabled: false,
        advice_dismissed: true,
        onboarding_done: true,
      } as unknown as Parameters<typeof mapDbProfileToUserProfile>[1],
      'auth@example.com'
    );
    expect(roundTripped.email).toBe('auth@example.com');
    expect(roundTripped.privacyMode).toBe('private');
    expect(roundTripped.showPhoneInProfile).toBe(false);
    expect(roundTripped.notificationsEnabled).toBe(false);
  });

  it('3. Default sorting for Mating & Adoption is oldest_first, preserving newest/distance/recommended filtered modes', () => {
    expect(state.getMatingFilters().sortBy).toBe('oldest');
    expect(state.getAdoptionFilters().sortBy).toBe('oldest');

    const now = Date.now();
    const internal = state as unknown as {
      matingPets: Array<Record<string, unknown>>;
      userPets: Array<Record<string, unknown>>;
    };
    internal.userPets = [];
    internal.matingPets = [
      {
        id: 'pet-new',
        ownerId: USER_B,
        ownerName: 'أ',
        name: 'جديد',
        species: 'cat',
        breed: 'بلدي',
        gender: 'male',
        ageYears: 2,
        ageMonths: 0,
        ageLabel: '2 سنة',
        color: 'أبيض',
        weight: 4,
        location: 'القاهرة',
        city: 'القاهرة',
        distanceKm: 2,
        status: 'mating',
        photos: [],
        vaccinated: true,
        vaccinationStatus: 'fully_vaccinated',
        healthStatus: 'ممتازة',
        personality: [],
        description: '',
        createdAt: now,
      },
      {
        id: 'pet-old',
        ownerId: USER_B,
        ownerName: 'ب',
        name: 'قديم',
        species: 'cat',
        breed: 'بلدي',
        gender: 'female',
        ageYears: 2,
        ageMonths: 0,
        ageLabel: '2 سنة',
        color: 'أبيض',
        weight: 4,
        location: 'القاهرة',
        city: 'القاهرة',
        distanceKm: 25,
        status: 'mating',
        photos: [],
        vaccinated: true,
        vaccinationStatus: 'fully_vaccinated',
        healthStatus: 'ممتازة',
        personality: [],
        description: '',
        createdAt: now - 10_000,
      },
    ];

    expect(state.getFilteredMatingPets().map((p) => p.id)).toEqual(['pet-old', 'pet-new']);

    state.setMatingFilters({ sortBy: 'newest' });
    expect(state.getFilteredMatingPets().map((p) => p.id)).toEqual(['pet-new', 'pet-old']);

    state.setMatingFilters({ sortBy: 'distance' });
    expect(state.getFilteredMatingPets().map((p) => p.id)).toEqual(['pet-new', 'pet-old']);

    state.resetMatingFilters();
    expect(state.getMatingFilters().sortBy).toBe('oldest');
    expect(state.getFilteredMatingPets().map((p) => p.id)).toEqual(['pet-old', 'pet-new']);
  });

  it('4. Frozen conversation keeps message history readable, shows «مستخدم غير متاح», and disables composer & mutations', async () => {
    const deletedMsg = mapDbMessageToModel(
      {
        id: 'msg-1',
        conversation_id: CONV_ID,
        sender_id: null,
        sender_is_deleted: true,
        is_system: false,
        type: 'text',
        text: 'رسالة سابقة مهمة',
        status: 'sent',
        created_at: '2026-12-01T10:00:00Z',
      },
      USER_A
    );
    expect(deletedMsg.senderIsDeleted).toBe(true);
    expect(deletedMsg.senderName).toBe(DELETED_USER_DISPLAY_NAME);
    expect(deletedMsg.text).toBe('رسالة سابقة مهمة');

    const conv = mapDbConversationToModel(
      {
        id: CONV_ID,
        request_id: 'req-1',
        user_a_id: USER_A,
        user_b_id: null,
        pet_id: 'pet-1',
        pet_type: 'mating',
        last_message_preview: 'رسالة سابقة مهمة',
        last_message_at: '2026-12-01T10:00:00Z',
        is_frozen: true,
        frozen_reason: 'participant_deleted',
        frozen_at: '2026-12-02T10:00:00Z',
        created_at: '2026-12-01T09:00:00Z',
        updated_at: '2026-12-02T10:00:00Z',
      },
      USER_A,
      {
        messages: [
          {
            id: 'msg-1',
            conversation_id: CONV_ID,
            sender_id: null,
            sender_is_deleted: true,
            is_system: false,
            type: 'text',
            text: 'رسالة سابقة مهمة',
            status: 'sent',
            created_at: '2026-12-01T10:00:00Z',
          },
        ],
      }
    );
    expect(conv.isFrozen).toBe(true);
    expect(conv.frozenReason).toBe('participant_deleted');
    expect(conv.otherUserName).toBe(DELETED_USER_DISPLAY_NAME);

    const internal = state as unknown as {
      conversations: Conversation[];
      activeConversationId: string | null;
      currentTab: string;
    };
    internal.conversations = [conv];
    internal.activeConversationId = CONV_ID;
    internal.currentTab = 'chat';

    state.sendMessage('محاولة إرسال');
    await state.editMessage(CONV_ID, 'msg-1', 'محاولة تعديل');
    await state.retryFailedMessage(CONV_ID, 'msg-1');
    expect(conv.messages).toHaveLength(1);
    expect(conv.messages[0].text).toBe('رسالة سابقة مهمة');

    const root = document.createElement('div');
    document.body.appendChild(root);
    root.innerHTML = renderChatView();
    expect(root.querySelector('#chat-composer-frozen-banner')).not.toBeNull();
    expect(root.textContent).toContain('رسالة سابقة مهمة');
    expect(root.textContent).toContain(DELETED_USER_DISPLAY_NAME);
  });

  it('5. send-support-email uses Brevo when EMAIL_PROVIDER=brevo and writes idempotent email_delivery_outbox without duplicate sends', async () => {
    process.env.SUPABASE_URL = 'https://xpqddjbccaqqygrmhkme.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv-key';
    process.env.EMAIL_PROVIDER = 'brevo';
    process.env.BREVO_API_KEY = 'xkeysib-test-brevo';
    process.env.EMAIL_FROM = 'Meow <noreply@meow.app>';

    const brevoPayloads: Array<Record<string, unknown>> = [];
    let shouldFailFirst = true;
    const outboxRows: Array<Record<string, unknown>> = [];
    let reportState: Record<string, unknown> = {
      id: REPORT_ID,
      reporter_id: USER_A,
      target_user_id: USER_B,
      target_user_name_snapshot: 'مستخدم مخالف',
      target_type: 'chat',
      pet_id: null,
      conversation_id: CONV_ID,
      reported_message_id: null,
      reason_id: 'rr-1',
      details: 'تفاصيل البلاغ',
      attachment_bucket: null,
      attachment_path: null,
      email_status: 'pending',
      email_notified_at: null,
      email_attempt_count: 0,
      email_last_error: null,
      created_at: '2026-12-05T12:00:00Z',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        if (String(url) === 'https://api.brevo.com/v3/smtp/email') {
          brevoPayloads.push(JSON.parse(String(init?.body || '{}')));
          if (shouldFailFirst) {
            shouldFailFirst = false;
            return new Response('brevo temp error', { status: 503 });
          }
          return new Response(JSON.stringify({ messageId: 'brevo-msg-1' }), { status: 201 });
        }
        return new Response('not found', { status: 404 });
      })
    );

    vi.mocked(mockedCreateClient).mockImplementation(((_url: string, key: string) => {
      if (key === 'anon-key') {
        return {
          auth: {
            getUser: async () => ({
              data: { user: { id: USER_A, email: 'reporter@example.com' } },
              error: null,
            }),
          },
        };
      }
      return {
        rpc: async (fn: string, args: Record<string, unknown>) => {
          if (fn === 'enqueue_email_outbox') {
            const existing = outboxRows.find((r) => r.idempotency_key === args.p_idempotency_key);
            if (!existing) {
              outboxRows.push({
                id: 'outbox-1',
                idempotency_key: args.p_idempotency_key,
                status: 'pending',
                attempt_count: 0,
                updated_at: new Date().toISOString(),
              });
            }
            return { data: existing ? null : 'outbox-1', error: null };
          }
          return { data: null, error: null };
        },
          from: (table: string) => ({
            select: (_cols: string, opts?: { count?: string; head?: boolean }) => {
              if (opts?.head) {
                const c = { eq: () => c, gte: async () => ({ count: 0, error: null }) };
                return c;
              }
              return {
                eq: (col: string, val: string) => ({
                  maybeSingle: async () => {
                    if (table === 'reports' && val === REPORT_ID) return { data: { ...reportState }, error: null };
                    if (table === 'email_delivery_outbox') {
                      const found = outboxRows.find((r) => r[col] === val);
                      return { data: found ? { ...found } : null, error: null };
                    }
                    if (table === 'report_reasons') return { data: { code: 'harassment', label_ar: 'إساءة أو تحرش' }, error: null };
                    if (table === 'profiles') return { data: { name: 'سارة' }, error: null };
                    return { data: null, error: null };
                  },
                }),
              };
            },
            update: (payload: Record<string, unknown>) => {
              const chain: Record<string, any> = {
                eq: (_col: string, val: unknown) => {
                  if (table === 'reports' && val === REPORT_ID) {
                    reportState = { ...reportState, ...payload };
                  }
                  if (table === 'email_delivery_outbox' && payload.status !== 'processing') {
                    const found = outboxRows.find((r) => r.id === val);
                    if (found) Object.assign(found, payload);
                  }
                  return Object.assign(Promise.resolve({ error: null }), chain);
                },
                or: () => chain,
                select: async () => {
                  const found = outboxRows.find(
                    (r) => r.status === 'pending' || r.status === 'failed'
                  );
                  if (found) {
                    Object.assign(found, payload);
                    return { data: [{ id: found.id }], error: null };
                  }
                  return { data: [], error: null };
                },
              };
              return chain;
            },
          }),
        };
      }) as never);

    const makeReq = () =>
      new Request('https://edge.local/send-support-email', {
        method: 'POST',
        headers: { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'report', reportId: REPORT_ID }),
      });

    // Attempt 1 fails with Brevo 503 -> marks failed & retryable
    const res1 = await handleAdminNotificationRequest(makeReq());
    expect(res1.status).toBe(502);
    expect(reportState.email_status).toBe('failed');
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0].status).toBe('failed');

    // Attempt 2 retries SAME outbox row cleanly and delivers via Brevo to mgrbusiness50@gmail.com
    const res2 = await handleAdminNotificationRequest(makeReq());
    expect(res2.status).toBe(200);
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0].status).toBe('sent');
    expect(reportState.email_status).toBe('sent');
    expect(brevoPayloads).toHaveLength(2);
    expect(brevoPayloads[1].to).toEqual([{ email: 'mgrbusiness50@gmail.com' }]);

    // Attempt 3 is idempotent -> zero extra Brevo calls
    const res3 = await handleAdminNotificationRequest(makeReq());
    expect(res3.status).toBe(200);
    expect(await res3.json()).toMatchObject({ alreadySent: true });
    expect(brevoPayloads).toHaveLength(2);
  });

  it('6. delete-account returns 503 when ACCOUNT_DELETION_OTP_SECRET is missing (zero fallback)', async () => {
    process.env.SUPABASE_URL = 'https://xpqddjbccaqqygrmhkme.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv-key';
    delete process.env.ACCOUNT_DELETION_OTP_SECRET;

    const res = await handleDeleteAccountRequest(
      new Request('https://edge.local/delete-account', {
        method: 'POST',
        headers: { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request_otp' }),
      })
    );
    expect(res.status).toBe(503);
  });
});
