import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserProfile } from '../src/types.ts';

const TEST_USER_ID = '11111111-1111-4111-8111-111111111111';
const TEST_GEO_UUID = '22222222-2222-4222-8222-222222222222';

function makeDbProfileRow(overrides: Record<string, unknown> = {}) {
  return {
    id: TEST_USER_ID,
    name: 'أحمد علي',
    avatar_url: '',
    gender: 'male',
    area_label: 'قسم مصر الجديدة',
    city_label: 'مصر الجديدة',
    location_id: null,
    governorate_id: null,
    markaz_id: null,
    city_id: null,
    village_id: null,
    lat: 30.091,
    lng: 31.329,
    show_phone_in_profile: false,
    role: 'user',
    onboarding_done: false,
    advice_dismissed: false,
    deleted_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeDbPrivateRow(overrides: Record<string, unknown> = {}) {
  return {
    user_id: TEST_USER_ID,
    phone: '01012345678',
    notifications_enabled: true,
    advice_dismissed: false,
    onboarding_done: false,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeBaseUser(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: TEST_USER_ID,
    name: 'أحمد علي',
    email: 'ahmed@example.com',
    phone: '01012345678',
    avatar: '',
    gender: 'male',
    governorate: 'القاهرة',
    markaz: 'قسم مصر الجديدة',
    city: 'مصر الجديدة',
    village: '',
    governorateId: 'gov_cairo',
    markazId: 'mkz_cairo_heliopolis',
    cityId: 'cty_cairo_heliopolis',
    villageId: undefined,
    locationId: 'cty_cairo_heliopolis',
    lat: 30.091,
    lng: 31.329,
    showPhoneInProfile: false,
    showPhoneOnlyAfterApproval: true,
    privacyMode: 'public',
    notificationsEnabled: true,
    ...overrides,
  };
}

const mockGetSession = vi.fn();
const mockFrom = vi.fn();
const mockOnAuthStateChange = vi.fn(
  (_cb?: (event: string, session: unknown) => void) => ({
    data: { subscription: { unsubscribe: vi.fn() } },
  })
);

function installSupabaseMock() {
  vi.doMock('../src/services/supabaseClient.ts', () => ({
    isSupabaseConfigured: () => true,
    getSupabaseClient: () => ({
      auth: {
        getSession: mockGetSession,
        onAuthStateChange: mockOnAuthStateChange,
        signOut: vi.fn(async () => ({ error: null })),
      },
      from: mockFrom,
    }),
  }));
}

function createFakeSession() {
  return {
    access_token: 'tok_owner_test',
    user: { id: TEST_USER_ID, email: 'ahmed@example.com', user_metadata: {} },
  };
}

function createChainMock(handlers: {
  update?: (payload: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  insert?: (payload: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  select?: () => Promise<{ data: unknown; error: unknown }>;
}) {
  return {
    select: () => ({
      eq: () => ({
        maybeSingle: () =>
          handlers.select ? handlers.select() : Promise.resolve({ data: null, error: null }),
      }),
    }),
    update: (payload: Record<string, unknown>) => ({
      eq: () => ({
        select: () => ({
          maybeSingle: () =>
            handlers.update
              ? handlers.update(payload)
              : Promise.resolve({ data: null, error: null }),
        }),
      }),
    }),
    insert: (payload: Record<string, unknown>) => ({
      select: () => ({
        single: () =>
          handlers.insert
            ? handlers.insert(payload)
            : Promise.resolve({ data: null, error: null }),
      }),
    }),
  };
}

async function flushAsync() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('Owner details onboarding save & transition flow', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';

    mockGetSession.mockReset();
    mockFrom.mockReset();
    mockOnAuthStateChange.mockClear();

    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }

    installSupabaseMock();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('../src/services/supabaseClient.ts');
  });

  it('maps non-UUID Egyptian geo slug IDs to null while preserving UUIDs and labels in mapUserProfileToDbUpsert', async () => {
    const { mapUserProfileToDbUpsert } = await import('../src/services/supabaseMappers.ts');

    const slugMapped = mapUserProfileToDbUpsert(
      makeBaseUser({
        governorateId: 'gov_cairo',
        markazId: 'mkz_cairo_heliopolis',
        cityId: 'cty_cairo_heliopolis',
        villageId: 'vil_cairo_sample',
        locationId: 'cty_cairo_heliopolis',
      }),
      { onboardingDone: false }
    );

    expect(slugMapped.profile.location_id).toBeNull();
    expect(slugMapped.profile.governorate_id).toBeNull();
    expect(slugMapped.profile.markaz_id).toBeNull();
    expect(slugMapped.profile.city_id).toBeNull();
    expect(slugMapped.profile.village_id).toBeNull();
    expect(slugMapped.profile.area_label).toBe('قسم مصر الجديدة');
    expect(slugMapped.profile.city_label).toBe('مصر الجديدة');
    expect(slugMapped.profile.lat).toBe(30.091);
    expect(slugMapped.profile.lng).toBe(31.329);

    const uuidMapped = mapUserProfileToDbUpsert(
      makeBaseUser({
        governorateId: TEST_GEO_UUID,
        markazId: TEST_GEO_UUID,
        cityId: TEST_GEO_UUID,
        villageId: TEST_GEO_UUID,
        locationId: TEST_GEO_UUID,
      }),
      { onboardingDone: true }
    );

    expect(uuidMapped.profile.location_id).toBe(TEST_GEO_UUID);
    expect(uuidMapped.profile.governorate_id).toBe(TEST_GEO_UUID);
    expect(uuidMapped.profile.markaz_id).toBe(TEST_GEO_UUID);
    expect(uuidMapped.profile.city_id).toBe(TEST_GEO_UUID);
    expect(uuidMapped.profile.village_id).toBe(TEST_GEO_UUID);
  });

  it('prevents duplicate owner rows by falling back to update on 23505 unique conflict', async () => {
    mockGetSession.mockResolvedValue({ data: { session: createFakeSession() }, error: null });

    let profileUpdateCalls = 0;
    let profileInsertCalls = 0;
    let privateUpdateCalls = 0;
    let privateInsertCalls = 0;

    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return createChainMock({
          update: async (payload) => {
            profileUpdateCalls += 1;
            if (profileUpdateCalls === 1) return { data: null, error: null };
            return { data: makeDbProfileRow(payload), error: null };
          },
          insert: async () => {
            profileInsertCalls += 1;
            return {
              data: null,
              error: { code: '23505', message: 'duplicate key value violates unique constraint' },
            };
          },
        });
      }
      if (table === 'user_private_details') {
        return createChainMock({
          update: async (payload) => {
            privateUpdateCalls += 1;
            if (privateUpdateCalls === 1) return { data: null, error: null };
            return { data: makeDbPrivateRow(payload), error: null };
          },
          insert: async () => {
            privateInsertCalls += 1;
            return {
              data: null,
              error: { code: '23505', message: 'duplicate key value violates unique constraint' },
            };
          },
        });
      }
      return createChainMock({});
    });

    const { saveSupabaseUserAccountBundle } = await import('../src/services/supabaseAuthService.ts');
    const res = await saveSupabaseUserAccountBundle(makeBaseUser(), { onboardingDone: false });

    expect(res.success).toBe(true);
    expect(profileUpdateCalls).toBe(2);
    expect(profileInsertCalls).toBe(1);
    expect(privateUpdateCalls).toBe(2);
    expect(privateInsertCalls).toBe(1);
    expect(res.bundle?.profile?.id).toBe(TEST_USER_ID);
  });

  it('maps 22P02, 23514, profiles_avatar_url_chk, and 42501 DB errors to clear Arabic messages', async () => {
    mockGetSession.mockResolvedValue({ data: { session: createFakeSession() }, error: null });
    const { saveSupabaseUserAccountBundle } = await import('../src/services/supabaseAuthService.ts');

    const cases = [
      {
        error: { code: '22P02', message: 'invalid input syntax for type uuid: "gov_cairo"' },
        expectedPart: 'تنسيق بعض بيانات الموقع',
      },
      {
        error: { code: '23514', message: 'new row violates check constraint "profiles_name_chk"' },
        expectedPart: 'لا تطابق القيود المطلوبة',
      },
      {
        error: {
          code: '23514',
          message: 'new row violates check constraint "profiles_avatar_url_chk"',
        },
        expectedPart: 'رابط صورة البروفايل غير صالح',
      },
      {
        error: { code: '42501', message: 'new row violates row-level security policy' },
        expectedPart: 'لا تملك صلاحية',
      },
    ];

    for (const tc of cases) {
      mockFrom.mockImplementationOnce(() =>
        createChainMock({
          update: async () => ({ data: null, error: tc.error }),
        })
      );
      const res = await saveSupabaseUserAccountBundle(makeBaseUser(), { onboardingDone: false });
      expect(res.success).toBe(false);
      expect(res.errorMessage).toContain(tc.expectedPart);
    }
  });

  it('saves owner details with Egyptian slug IDs as null, preserves geo metadata, and advances to has_pet', async () => {
    mockGetSession.mockResolvedValue({ data: { session: createFakeSession() }, error: null });

    const captured: { profilePayload: Record<string, unknown> | null } = {
      profilePayload: null,
    };
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return createChainMock({
          select: async () => ({ data: null, error: null }),
          update: async (payload) => {
            captured.profilePayload = payload;
            return { data: makeDbProfileRow(payload), error: null };
          },
        });
      }
      if (table === 'user_private_details') {
        return createChainMock({
          select: async () => ({ data: null, error: null }),
          update: async (payload) => ({ data: makeDbPrivateRow(payload), error: null }),
        });
      }
      return createChainMock({});
    });

    const { state } = await import('../src/state.ts');
    await vi.advanceTimersByTimeAsync(2000);
    await state.handleDirectSupabaseAuthSuccess(createFakeSession() as never);
    expect(state.getOnboardingStep()).toBe('owner_details');

    const res = await state.saveOwnerDetailsAndAdvance(
      'أحمد علي',
      'مصر الجديدة',
      '01012345678',
      'male',
      'القاهرة',
      {
        governorateId: 'gov_cairo',
        markazId: 'mkz_cairo_heliopolis',
        cityId: 'cty_cairo_heliopolis',
        markaz: 'قسم مصر الجديدة',
      }
    );

    expect(res.success).toBe(true);
    expect(captured.profilePayload).not.toBeNull();
    expect(captured.profilePayload?.location_id).toBeNull();
    expect(captured.profilePayload?.governorate_id).toBeNull();
    expect(captured.profilePayload?.markaz_id).toBeNull();
    expect(captured.profilePayload?.city_id).toBeNull();
    expect(captured.profilePayload?.village_id).toBeNull();
    expect(state.isOwnerDetailsCompleted()).toBe(true);
    expect(state.getOnboardingStep()).toBe('has_pet');

    const savedUser = state.getUser();
    expect(savedUser.governorate).toBe('القاهرة');
    expect(savedUser.markaz).toBe('قسم مصر الجديدة');
    expect(savedUser.city).toBe('مصر الجديدة');
    expect(savedUser.governorateId).toBe('gov_cairo');
    expect(savedUser.markazId).toBe('mkz_cairo_heliopolis');
    expect(savedUser.cityId).toBe('cty_cairo_heliopolis');
  });

  it('keeps user on owner_details without wiping form on DB error, and re-enables live button with error message on offline re-render', async () => {
    mockGetSession.mockResolvedValue({ data: { session: createFakeSession() }, error: null });

    let saveMode: 'db_error' | 'network_error' | 'success' = 'db_error';
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return createChainMock({
          select: async () => ({ data: null, error: null }),
          update: async (payload) => {
            if (saveMode === 'db_error') {
              return {
                data: null,
                error: { code: '42501', message: 'permission denied for table profiles' },
              };
            }
            if (saveMode === 'network_error') {
              return {
                data: null,
                error: { message: 'Failed to fetch' },
              };
            }
            return { data: makeDbProfileRow(payload), error: null };
          },
        });
      }
      if (table === 'user_private_details') {
        return createChainMock({
          select: async () => ({ data: null, error: null }),
          update: async (payload) => ({ data: makeDbPrivateRow(payload), error: null }),
        });
      }
      return createChainMock({});
    });

    const [{ state }, { renderOnboardingView, attachOnboardingEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/OnboardingView.ts'),
    ]);

    await vi.advanceTimersByTimeAsync(2000);
    await state.handleDirectSupabaseAuthSuccess(createFakeSession() as never);
    expect(state.getOnboardingStep()).toBe('owner_details');

    const renderAndBind = () => {
      document.body.innerHTML = renderOnboardingView();
      attachOnboardingEvents();
    };
    const unsubscribe = state.subscribe(renderAndBind);
    renderAndBind();

    // Populate required fields through real UI interactions matching a Cairo owner onboarding form
    const selectGeo = (id: string, value: string) => {
      const trigger = document.getElementById(`${id}-trigger`) as HTMLButtonElement;
      trigger.click();
      const option = document.querySelector(
        `#${id}-list .ss-option[data-ss-value="${value}"]`
      ) as HTMLButtonElement;
      expect(option).not.toBeNull();
      option.click();
    };

    const nameInput = document.getElementById('owner-full-name-input') as HTMLInputElement;
    const phoneInput = document.getElementById('owner-phone-number-input') as HTMLInputElement;
    const maleBtn = document.getElementById('owner-gender-male-btn') as HTMLButtonElement;
    nameInput.value = 'أحمد علي';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    phoneInput.value = '01012345678';
    phoneInput.dispatchEvent(new Event('input', { bubbles: true }));
    maleBtn.click();
    selectGeo('owner-governorate-select', 'gov_cairo');
    selectGeo('owner-markaz-select', 'mkz_cairo_heliopolis');
    selectGeo('owner-city-select', 'cty_cairo_heliopolis');

    // 1) Non-offline DB error: must NOT trigger state.notify(), stays on owner_details, displays error, restores button
    let notifyCountDuringDbError = 0;
    const countUnsub = state.subscribe(() => {
      notifyCountDuringDbError += 1;
    });
    const form = document.getElementById('owner-details-form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect((document.getElementById('btn-owner-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(document.getElementById('btn-owner-submit')?.textContent).toContain('بنحفظ البيانات');

    await flushAsync();
    await vi.waitFor(() => {
      const liveError = document.getElementById('owner-form-error');
      expect(liveError?.textContent).toContain('لا تملك صلاحية');
    });

    expect(notifyCountDuringDbError).toBe(0);
    countUnsub();
    expect(state.getOnboardingStep()).toBe('owner_details');
    expect(state.isOwnerDetailsCompleted()).toBe(false);
    const btnAfterDbErr = document.getElementById('btn-owner-submit') as HTMLButtonElement;
    expect(btnAfterDbErr.disabled).toBe(false);
    expect(btnAfterDbErr.textContent).toContain('اشطا');

    // 2) Network/offline error triggers state.notify() re-render mid-flight: live DOM error & button must still recover
    saveMode = 'network_error';
    (document.getElementById('owner-details-form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })
    );
    await flushAsync();
    await vi.waitFor(() => {
      const liveError = document.getElementById('owner-form-error');
      expect(liveError?.classList.contains('hidden')).toBe(false);
      expect(liveError?.textContent).toContain('مفيش اتصال بالإنترنت');
    });
    expect(state.getOnboardingStep()).toBe('owner_details');
    const btnAfterOffline = document.getElementById('btn-owner-submit') as HTMLButtonElement;
    expect(btnAfterOffline.disabled).toBe(false);
    expect(btnAfterOffline.textContent).toContain('اشطا');

    // 3) Retry once online succeeds and advances to has_pet
    saveMode = 'success';
    (state as unknown as { isOfflineState: boolean }).isOfflineState = false;
    (document.getElementById('owner-details-form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })
    );
    await flushAsync();
    await vi.waitFor(() => {
      expect(state.getOnboardingStep()).toBe('has_pet');
    });
    expect(state.isOwnerDetailsCompleted()).toBe(true);

    unsubscribe();
  });

  it('reconstructs Egyptian geo lineage across DB round-trip and guards non-finite coordinates', async () => {
    const { mapUserProfileToDbUpsert, mapDbProfileToUserProfile } = await import(
      '../src/services/supabaseMappers.ts'
    );

    const upserted = mapUserProfileToDbUpsert(
      makeBaseUser({ lat: Number.NaN, lng: Number.POSITIVE_INFINITY }),
      { onboardingDone: false }
    );
    expect(upserted.profile.lat).toBeNull();
    expect(upserted.profile.lng).toBeNull();
    expect(upserted.profile.area_label).toBe('قسم مصر الجديدة');
    expect(upserted.profile.city_label).toBe('مصر الجديدة');

    const hydrated = mapDbProfileToUserProfile(
      makeDbProfileRow({
        area_label: upserted.profile.area_label,
        city_label: upserted.profile.city_label,
        location_id: null,
        governorate_id: null,
        markaz_id: null,
        city_id: null,
        village_id: null,
      }) as never,
      makeDbPrivateRow({ onboarding_done: false }) as never,
      'ahmed@example.com'
    );

    expect(hydrated.governorate).toBe('القاهرة');
    expect(hydrated.markaz).toBe('قسم مصر الجديدة');
    expect(hydrated.city).toBe('مصر الجديدة');
    expect(hydrated.governorateId).toBe('gov_cairo');
    expect(hydrated.markazId).toBe('mkz_cairo_heliopolis');
    expect(hydrated.cityId).toBe('cty_cairo_heliopolis');
    expect(hydrated.locationId).toBe('cty_cairo_heliopolis');
  });

  it('stays on owner_details when user_private_details save fails and retries cleanly without duplicate profile insert', async () => {
    mockGetSession.mockResolvedValue({ data: { session: createFakeSession() }, error: null });

    let profileInserts = 0;
    let profileUpdates = 0;
    let privateShouldFail = true;
    let storedProfile: Record<string, unknown> | null = null;
    let storedPrivate: Record<string, unknown> | null = null;

    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return createChainMock({
          select: async () => ({ data: storedProfile, error: null }),
          update: async (payload) => {
            profileUpdates += 1;
            if (!storedProfile) return { data: null, error: null };
            storedProfile = { ...storedProfile, ...payload };
            return { data: storedProfile, error: null };
          },
          insert: async (payload) => {
            profileInserts += 1;
            storedProfile = makeDbProfileRow(payload);
            return { data: storedProfile, error: null };
          },
        });
      }
      if (table === 'user_private_details') {
        return createChainMock({
          select: async () => ({ data: storedPrivate, error: null }),
          update: async (payload) => {
            if (privateShouldFail) {
              return { data: null, error: { code: '42501', message: 'row-level security policy' } };
            }
            if (!storedPrivate) return { data: null, error: null };
            storedPrivate = { ...storedPrivate, ...payload };
            return { data: storedPrivate, error: null };
          },
          insert: async (payload) => {
            storedPrivate = makeDbPrivateRow(payload);
            return { data: storedPrivate, error: null };
          },
        });
      }
      return createChainMock({});
    });

    const { state } = await import('../src/state.ts');
    await vi.advanceTimersByTimeAsync(2000);
    await state.handleDirectSupabaseAuthSuccess(createFakeSession() as never);

    const firstTry = await state.saveOwnerDetailsAndAdvance(
      'أحمد علي',
      'مصر الجديدة',
      '01012345678',
      'male',
      'القاهرة',
      {
        governorateId: 'gov_cairo',
        markazId: 'mkz_cairo_heliopolis',
        cityId: 'cty_cairo_heliopolis',
        markaz: 'قسم مصر الجديدة',
      }
    );
    expect(firstTry.success).toBe(false);
    expect(firstTry.errorMessage).toContain('لا تملك صلاحية');
    expect(state.getOnboardingStep()).toBe('owner_details');
    expect(state.isOwnerDetailsCompleted()).toBe(false);
    expect(profileInserts).toBe(1);

    privateShouldFail = false;
    const secondTry = await state.saveOwnerDetailsAndAdvance(
      'أحمد علي',
      'مصر الجديدة',
      '01012345678',
      'male',
      'القاهرة',
      {
        governorateId: 'gov_cairo',
        markazId: 'mkz_cairo_heliopolis',
        cityId: 'cty_cairo_heliopolis',
        markaz: 'قسم مصر الجديدة',
      }
    );
    expect(secondTry.success).toBe(true);
    expect(profileInserts).toBe(1);
    expect(profileUpdates).toBeGreaterThanOrEqual(2);
    expect(state.getOnboardingStep()).toBe('has_pet');
    expect(state.isOwnerDetailsCompleted()).toBe(true);

    // Reload simulation: fresh auth hydration routes straight to has_pet with full Egyptian geo metadata
    const freshReload = await state.handleDirectSupabaseAuthSuccess(createFakeSession() as never);
    expect(freshReload.success).toBe(true);
    expect(state.getOnboardingStep()).toBe('has_pet');
    expect(state.getUser().governorate).toBe('القاهرة');
    expect(state.getUser().markaz).toBe('قسم مصر الجديدة');
    expect(state.getUser().cityId).toBe('cty_cairo_heliopolis');

    // Edit owner preserves Egyptian geo metadata too
    const editRes = await state.saveOwnerEditWithSupabase(
      'أحمد علي المعدل',
      'مصر الجديدة',
      '01012345678',
      'male',
      'القاهرة',
      {
        governorateId: 'gov_cairo',
        markazId: 'mkz_cairo_heliopolis',
        cityId: 'cty_cairo_heliopolis',
        markaz: 'قسم مصر الجديدة',
        village: 'قرية تجريبية',
        villageId: 'vil_custom_test',
      }
    );
    expect(editRes.success).toBe(true);
    expect(state.getUser().governorateId).toBe('gov_cairo');
    expect(state.getUser().markazId).toBe('mkz_cairo_heliopolis');
    expect(state.getUser().village).toBe('قرية تجريبية');
    expect(state.getUser().villageId).toBe('vil_custom_test');
  });

  it('does not abort an in-flight owner details save when TOKEN_REFRESHED fires for a new user', async () => {
    let authListener: ((event: string, session: unknown) => void) | null = null;
    mockOnAuthStateChange.mockImplementation((cb?: (event: string, session: unknown) => void) => {
      authListener = cb || null;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    mockGetSession.mockResolvedValue({ data: { session: createFakeSession() }, error: null });

    const deferred: {
      resolveProfileInsert: ((value: { data: unknown; error: unknown }) => void) | null;
    } = { resolveProfileInsert: null };
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return createChainMock({
          select: async () => ({ data: null, error: null }),
          update: async () => ({ data: null, error: null }),
          insert: () =>
            new Promise((resolve) => {
              deferred.resolveProfileInsert = resolve;
            }),
        });
      }
      if (table === 'user_private_details') {
        return createChainMock({
          select: async () => ({ data: null, error: null }),
          update: async () => ({ data: null, error: null }),
          insert: async (payload) => ({ data: makeDbPrivateRow(payload), error: null }),
        });
      }
      return createChainMock({});
    });

    const { state } = await import('../src/state.ts');
    await vi.advanceTimersByTimeAsync(2000);
    await state.handleDirectSupabaseAuthSuccess(createFakeSession() as never);
    expect(state.getOnboardingStep()).toBe('owner_details');

    const savePromise = state.saveOwnerDetailsAndAdvance(
      'سارة محمد',
      'مصر الجديدة',
      '01112345678',
      'female',
      'القاهرة',
      {
        governorateId: 'gov_cairo',
        markazId: 'mkz_cairo_heliopolis',
        cityId: 'cty_cairo_heliopolis',
        markaz: 'قسم مصر الجديدة',
      }
    );

    await flushAsync();
    if (authListener) {
      (authListener as (event: string, session: unknown) => void)(
        'TOKEN_REFRESHED',
        createFakeSession()
      );
    }
    await flushAsync();

    deferred.resolveProfileInsert?.({
      data: makeDbProfileRow({ name: 'سارة محمد', gender: 'female' }),
      error: null,
    });
    const res = await savePromise;
    expect(res.success).toBe(true);
    expect(state.getOnboardingStep()).toBe('has_pet');
  });

  it('rejects owner names longer than 120 characters client-side before calling Supabase', async () => {
    mockGetSession.mockResolvedValue({ data: { session: createFakeSession() }, error: null });
    mockFrom.mockImplementation(() =>
      createChainMock({
        select: async () => ({ data: null, error: null }),
      })
    );

    const [{ state }, { renderOnboardingView, attachOnboardingEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/OnboardingView.ts'),
    ]);
    await vi.advanceTimersByTimeAsync(2000);
    await state.handleDirectSupabaseAuthSuccess(createFakeSession() as never);
    document.body.innerHTML = renderOnboardingView();
    attachOnboardingEvents();

    const nameInput = document.getElementById('owner-full-name-input') as HTMLInputElement;
    nameInput.value = 'أ'.repeat(121);
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    const callsBeforeSubmit = mockFrom.mock.calls.length;

    (document.getElementById('owner-details-form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })
    );
    await flushAsync();

    expect(mockFrom.mock.calls.length).toBe(callsBeforeSubmit);
    expect(document.getElementById('owner-form-error')?.textContent).toContain('120');
    expect(state.getOnboardingStep()).toBe('owner_details');
  });
});
