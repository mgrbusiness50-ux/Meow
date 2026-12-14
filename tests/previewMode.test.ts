import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function createStorageSnapshot(storage: Storage): Record<string, string> {
  const snapshot: Record<string, string> = {};
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key !== null) {
      snapshot[key] = storage.getItem(key) ?? '';
    }
  }
  return snapshot;
}

describe('DEV-only Preview Mode (?preview=app) isolation, fixtures, and production exclusion', () => {
  const originalHref = window.location.href;

  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.doUnmock('@capacitor/core');
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseAuthService.ts');
    vi.doUnmock('../src/services/supabaseDataService.ts');
    vi.doUnmock('../src/services/supabaseChatService.ts');
    vi.doUnmock('../src/services/firestoreService.ts');
    vi.doUnmock('../src/services/updateService.ts');
    vi.doUnmock('../src/services/notificationService.ts');
    window.history.replaceState({}, '', originalHref);
  });

  it('activates only in DEV web with ?preview=app, skips onboarding, loads full fixtures, and renders exit banner', async () => {
    window.history.replaceState({}, '', '/?preview=app');

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
    }));

    const [{ state }, { MeowApp }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
    ]);

    expect(state.isAppPreviewMode()).toBe(true);
    expect(state.canSyncRemotely()).toBe(false);
    expect(state.canPersistLocalStorage()).toBe(false);
    expect(state.isSupabaseAuthenticated()).toBe(false);
    expect(state.getOnboardingStep()).toBe('completed');

    await state.waitForPreviewFixtures();

    expect(state.getUser().id).toBe('preview-user-local-001');
    expect(state.getUser().name).toBe('حساب مراجعة (تجريبي)');
    expect(state.getUserPets().length).toBeGreaterThanOrEqual(2);
    expect(state.getFilteredMatingPets().length).toBeGreaterThan(0);
    expect(state.getFilteredAdoptionPets().length).toBeGreaterThan(0);
    state.setAdoptionFilters({ adoptionType: 'group' });
    expect(state.getFilteredAdoptionPets().length).toBeGreaterThan(0);
    expect(
      state.getFilteredAdoptionPets().every((pet) => pet.adoptionType === 'group')
    ).toBe(true);
    expect(state.getConversations().length).toBeGreaterThan(0);
    expect(state.getContactRequests().length).toBeGreaterThan(0);
    expect(state.getNotifications().length).toBeGreaterThan(0);
    expect(state.getHealthRecords().length).toBeGreaterThan(0);
    expect(state.getBlockedUsers().length).toBeGreaterThan(0);
    expect(state.getReports().length).toBeGreaterThan(0);
    expect(state.getSavedPetIds().length).toBeGreaterThan(0);

    document.body.innerHTML = '<div id="root"></div>';
    const root = document.getElementById('root')!;
    const app = new MeowApp(root);
    app.init();

    const banner = document.getElementById('dev-preview-mode-banner');
    const exitBtn = document.getElementById('exit-dev-preview-btn');
    expect(banner).not.toBeNull();
    expect(exitBtn).not.toBeNull();
    expect(state.getExitPreviewUrl()).toBe('/');

    // Verify all main tabs render cleanly without errors in preview mode
    for (const tab of ['mating', 'adoption', 'chat', 'clinic', 'store', 'profile'] as const) {
      state.setCurrentTab(tab);
      expect(document.getElementById('app-main-slot')?.innerHTML.length).toBeGreaterThan(0);
    }
  });

  it('makes zero Supabase, Firestore, OTA, or browser notification calls across preview actions', async () => {
    window.history.replaceState({}, '', '/?preview=app');

    const supabaseClientSpies = {
      isSupabaseConfigured: () => true,
    };
    const supabaseAuthSpies = {
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: vi.fn(),
      getCurrentSupabaseSession: vi.fn(),
      handleSupabaseAuthCallbackUrl: vi.fn(),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(),
      signOutFromSupabase: vi.fn(async () => ({ success: true })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(),
    };
    const supabaseDataSpies = {
      addCustomStickerInSupabase: vi.fn(),
      addHealthRecordInSupabase: vi.fn(),
      createContactRequestInSupabase: vi.fn(),
      createReportInSupabase: vi.fn(),
      deleteCustomStickerInSupabase: vi.fn(),
      dismissNotificationInSupabase: vi.fn(),
      hideConversationInSupabase: vi.fn(),
      hydrateSupabaseWorkspace: vi.fn(),
      markContactRequestCelebratedInSupabase: vi.fn(),
      markConversationReadInSupabase: vi.fn(),
      markNotificationsReadInSupabase: vi.fn(),
      removeGroupAdoptionInSupabase: vi.fn(),
      respondContactRequestInSupabase: vi.fn(),
      saveGroupAdoptionInSupabase: vi.fn(),
      sendMessageInSupabase: vi.fn(),
      setConversationPinnedInSupabase: vi.fn(),
      softDeletePetInSupabase: vi.fn(),
      submitSupportMessageToSupabase: vi.fn(),
      subscribeToSupabaseWorkspaceRealtime: vi.fn(),
      buildMessageConversationFilterKey: vi.fn((ids?: string[] | null) => ids && ids.filter((id) => typeof id === 'string').sort().join(',')),
      syncBlockInSupabase: vi.fn(),
      toggleSavedPetInSupabase: vi.fn(),
      upsertPetInSupabase: vi.fn(),
      withdrawContactRequestInSupabase: vi.fn(),
    };
    const supabaseChatSpies = {
      markMessagesDeliveredInSupabase: vi.fn(),
      resolveChatMediaSignedUrl: vi.fn(),
      sendExtendedChatMessageInSupabase: vi.fn(),
      setConversationMutedInSupabase: vi.fn(),
      softDeleteMessageInSupabase: vi.fn(),
      uploadChatMediaInSupabase: vi.fn(),
    };
    const firestoreSpies = {
      testFirestoreConnection: vi.fn(),
      subscribeToAuthSession: vi.fn(),
      subscribeUserNotifications: vi.fn(),
      syncUserProfileToFirestore: vi.fn(),
      loadUserPreferencesFromFirestore: vi.fn(),
      syncPetToFirestore: vi.fn(),
      deletePetFromFirestore: vi.fn(),
      syncNotificationToFirestore: vi.fn(),
      deleteNotificationFromFirestore: vi.fn(),
      syncContactRequestToFirestore: vi.fn(),
      markMatingCelebratedInFirestore: vi.fn(),
      syncConversationToFirestore: vi.fn(),
      syncChatMessageToFirestore: vi.fn(),
      syncBlockedUserToFirestore: vi.fn(),
      syncReportToFirestore: vi.fn(),
    };
    const updateSpies = {
      initUpdateService: vi.fn(async () => {}),
      checkForUpdates: vi.fn(),
      applyOtaUpdate: vi.fn(),
      reloadAppToApplyStagedUpdate: vi.fn(),
    };
    const notificationSpies = {
      initNotificationService: vi.fn(),
      getBrowserNotificationPermission: vi.fn(() => 'default'),
      requestBrowserNotificationPermission: vi.fn(async () => 'granted'),
      showSystemNotification: vi.fn(async () => {}),
    };

    vi.doMock('../src/services/supabaseClient.ts', () => supabaseClientSpies);
    vi.doMock('../src/services/supabaseAuthService.ts', () => supabaseAuthSpies);
    vi.doMock('../src/services/supabaseDataService.ts', () => supabaseDataSpies);
    vi.doMock('../src/services/supabaseChatService.ts', () => supabaseChatSpies);
    vi.doMock('../src/services/firestoreService.ts', () => firestoreSpies);
    vi.doMock('../src/services/updateService.ts', () => updateSpies);
    vi.doMock('../src/services/notificationService.ts', () => notificationSpies);

    const { state } = await import('../src/state.ts');
    await state.waitForPreviewFixtures();

    const firstConv = state.getConversations()[0];
    expect(firstConv).toBeDefined();
    state.setActiveConversationId(firstConv.id);
    const initialMsgCount = state.getActiveConversation()!.messages.length;
    state.sendMessage('رسالة معاينة محلية فقط');
    expect(state.getActiveConversation()!.messages.length).toBeGreaterThan(initialMsgCount);

    const targetPet = state.getFilteredMatingPets()[0];
    const reqRes = await state.sendContactRequestAsync(
      targetPet,
      'طلب تواصل تجريبي داخل المعاينة',
      state.getUserPets()[0]?.id
    );
    expect(reqRes.success).toBe(true);

    const incomingPending = state.getIncomingContactRequests().find((r) => r.status === 'pending');
    if (incomingPending) {
      state.approveContactRequest(incomingPending.id);
    }

    const savedId = targetPet.id;
    state.toggleSavePet(savedId);

    const savePetRes = await state.savePetAsync({
      name: 'بندق',
      species: 'cat',
      breed: 'شيرازي (Persian)',
      gender: 'male',
      ageYears: 1,
      ageMonths: 4,
      color: 'رمادي',
      city: 'القاهرة',
      status: 'mating',
      vaccinationStatus: 'fully_vaccinated',
      healthStatus: 'ممتازة',
    });
    expect(savePetRes.success).toBe(true);

    const supportRes = await state.submitSupportMessage('موضوع تجربة', 'تفاصيل تجربة');
    expect(supportRes.success).toBe(true);

    state.setPendingReportTarget({
      targetUserId: 'preview-owner-report-test',
      targetUserName: 'مستخدم تجريبي',
      targetType: 'pet',
      petId: targetPet.id,
      petName: targetPet.name,
    });
    const reportRecord = state.submitReport('spam_or_harassment', 'سبام', 'تفاصيل بلاغ تجريبي');
    expect(reportRecord).not.toBeNull();

    state.blockUser({
      userId: 'preview-owner-block-test',
      userName: 'حساب محظور تجريبي',
    });

    state.setShowPhoneInProfile(false);
    state.setNotificationsEnabled(false);

    await state.checkForAppUpdates(true);
    await state.applyOtaUpdateNow();
    await state.restartForStagedOtaUpdate();

    for (const spy of Object.values(supabaseAuthSpies)) {
      if (typeof spy === 'function') expect(spy).not.toHaveBeenCalled();
    }
    for (const spy of Object.values(supabaseDataSpies)) {
      expect(spy).not.toHaveBeenCalled();
    }
    for (const spy of Object.values(supabaseChatSpies)) {
      expect(spy).not.toHaveBeenCalled();
    }
    for (const spy of Object.values(firestoreSpies)) {
      expect(spy).not.toHaveBeenCalled();
    }
    for (const spy of Object.values(updateSpies)) {
      expect(spy).not.toHaveBeenCalled();
    }
    for (const spy of Object.values(notificationSpies)) {
      expect(spy).not.toHaveBeenCalled();
    }
  });

  it('never reads or modifies pre-existing localStorage or sessionStorage data during preview mode', async () => {
    localStorage.setItem('meow_onboarding_done', 'true');
    localStorage.setItem(
      'meow_owner_profile_v1',
      JSON.stringify({ id: 'real-user-123', name: 'مستخدم حقيقي لا يجب تغييره', phone: '01000000001' })
    );
    localStorage.setItem('meow_saved_pets', JSON.stringify(['real-saved-pet-99']));
    localStorage.setItem(
      'meow_blocked_users',
      JSON.stringify([{ userId: 'real-blocked-1', userName: 'حقيقي', blockedAt: '2026-01-01' }])
    );
    localStorage.setItem('meow_notifications_v1', JSON.stringify([{ id: 'real-notif-1', title: 'حقيقي' }]));
    localStorage.setItem('meow_chat_drafts_v1', JSON.stringify({ 'real-conv-1': 'مسودة حقيقية' }));
    localStorage.setItem('meow_add_pet_modal_draft_v1', JSON.stringify({ petName: 'أليف حقيقي' }));
    localStorage.setItem('meow_custom_stickers_v1', JSON.stringify([]));
    localStorage.setItem('meow_reports_v1', JSON.stringify([]));
    localStorage.setItem('meow_advice_dismissed', 'true');
    sessionStorage.setItem('meow_adopt_pill_prev', JSON.stringify({ left: '12px', width: '90px' }));

    const beforeLocal = createStorageSnapshot(localStorage);
    const beforeSession = createStorageSnapshot(sessionStorage);

    window.history.replaceState({}, '', '/?preview=app');
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { MeowApp }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
    ]);
    await state.waitForPreviewFixtures();

    // Must NOT absorb real user localStorage into preview workspace
    expect(state.getUser().id).toBe('preview-user-local-001');
    expect(state.getUser().name).not.toBe('مستخدم حقيقي لا يجب تغييره');
    expect(state.getSavedPetIds()).not.toContain('real-saved-pet-99');
    expect(state.getBlockedUsers().map((b) => b.userId)).not.toContain('real-blocked-1');
    expect(state.getChatDraft('real-conv-1')).toBe('');

    document.body.innerHTML = '<div id="root"></div>';
    const app = new MeowApp(document.getElementById('root')!);
    app.init();

    // Exercise preview interactions that would normally touch localStorage/sessionStorage
    state.setCurrentTab('adoption');
    state.setChatDraft('preview-conv-1', 'مسودة معاينة مؤقتة');
    state.dismissAdvice();
    state.toggleSavePet(state.getFilteredMatingPets()[0].id);
    state.blockUser({ userId: 'preview-block-x', userName: 'محظور معاينة' });
    state.setNotificationsOpen(true);

    // Ensure signOut/restartOnboarding in preview do NOT wipe real user storage
    const exitUrl = state.getExitPreviewUrl();
    expect(exitUrl).toBe('/');
    await state.signOutSupabaseAccount();

    expect(createStorageSnapshot(localStorage)).toEqual(beforeLocal);
    expect(createStorageSnapshot(sessionStorage)).toEqual(beforeSession);
  });

  it('cannot be activated on native Capacitor platforms or when import.meta.env.DEV is false', async () => {
    window.history.replaceState({}, '', '/?preview=app');
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => null,
    }));
    vi.doMock('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
      },
    }));

    const { state: nativeState } = await import('../src/state.ts');
    expect(nativeState.isAppPreviewMode()).toBe(false);
    expect(nativeState.canSyncRemotely()).toBe(true);
    expect(nativeState.canPersistLocalStorage()).toBe(true);
    expect(nativeState.getOnboardingStep()).toBe('splash');

    // Also test non-DEV (Production) environment guard on web
    vi.resetModules();
    vi.doUnmock('@capacitor/core');
    vi.stubEnv('DEV', false);
    window.history.replaceState({}, '', '/?preview=app');

    const [{ state: prodState }, { MeowApp }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
    ]);
    expect(prodState.isAppPreviewMode()).toBe(false);
    expect(prodState.canSyncRemotely()).toBe(true);
    expect(prodState.canPersistLocalStorage()).toBe(true);
    expect(prodState.getOnboardingStep()).toBe('splash');

    document.body.innerHTML = '<div id="root"></div>';
    const app = new MeowApp(document.getElementById('root')!);
    app.init();
    expect(document.getElementById('dev-preview-mode-banner')).toBeNull();
  });

  it('leaves normal DEV boot behavior unchanged when ?preview=app is absent', async () => {
    window.history.replaceState({}, '', '/');
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { state } = await import('../src/state.ts');
    expect(state.isAppPreviewMode()).toBe(false);
    expect(state.canSyncRemotely()).toBe(true);
    expect(state.canPersistLocalStorage()).toBe(true);
    expect(state.getOnboardingStep()).toBe('splash');
  });
});
