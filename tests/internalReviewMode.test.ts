import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const flushMicrotasks = async (rounds = 8) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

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

describe('Internal Review Mode (?review=1 / VITE_INTERNAL_REVIEW) Splash-to-App Flow, Isolation, and Production Exclusion', () => {
  const originalHref = window.location.href;
  const OriginalImage = globalThis.Image;
  const OriginalGetContext = HTMLCanvasElement.prototype.getContext;

  const installSpriteAndCanvasMocks = () => {
    const drawImageCalls: number[] = [];
    const mockCtx = {
      clearRect: vi.fn(),
      drawImage: vi.fn((_img: unknown, sx: number, sy: number) => {
        const col = Math.round(sx / 320);
        const row = Math.round(sy / 291);
        drawImageCalls.push(row * 6 + col);
      }),
    };
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => mockCtx as unknown as CanvasRenderingContext2D
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    class MockImage {
      public onload: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public decoding = 'async';
      public complete = true;
      public naturalWidth = 1920;
      public naturalHeight = 1746;
      private _src = '';
      get src() {
        return this._src;
      }
      set src(val: string) {
        this._src = val;
        queueMicrotask(() => {
          this.onload?.();
        });
      }
      decode() {
        return Promise.resolve();
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;
    return { drawImageCalls };
  };

  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.Image = OriginalImage;
    HTMLCanvasElement.prototype.getContext = OriginalGetContext;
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

  it('starts at splash, plays wink sequence, skips registration screens, and enters completed app with all tabs and modals', async () => {
    const { drawImageCalls } = installSpriteAndCanvasMocks();
    window.history.replaceState({}, '', '/?review=1');

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
    }));

    const [{ state }, { MeowApp }, { resetSplashWinkForTests, hasSplashWinkPlayedInLaunch }] =
      await Promise.all([
        import('../src/state.ts'),
        import('../src/ui/App.ts'),
        import('../src/utils/splashTransition.ts'),
      ]);
    resetSplashWinkForTests();

    expect(state.isInternalReviewMode()).toBe(true);
    expect(state.isReviewOrPreviewMode()).toBe(true);
    expect(state.isAppPreviewMode()).toBe(false);
    expect(state.canSyncRemotely()).toBe(false);
    expect(state.canPersistLocalStorage()).toBe(false);
    expect(state.getOnboardingStep()).toBe('splash');

    document.body.innerHTML = '<div id="root"></div>';
    const root = document.getElementById('root')!;
    const app = new MeowApp(root);
    app.init();

    // Splash screen must be visible initially
    expect(document.getElementById('splash-screen-container')).not.toBeNull();
    expect(state.getOnboardingStep()).toBe('splash');

    await flushMicrotasks();

    // 1000ms wait before wink + partial wink -> still on splash before 2480ms
    await vi.advanceTimersByTimeAsync(2400);
    expect(drawImageCalls.length).toBeGreaterThan(0);
    expect(state.getOnboardingStep()).toBe('splash');

    // Completes wink and transitions straight to 'completed' (skipping welcome/auth/owner/pet screens)
    await vi.advanceTimersByTimeAsync(120);
    await flushMicrotasks();

    expect(hasSplashWinkPlayedInLaunch()).toBe(true);
    expect(state.getOnboardingStep()).toBe('completed');
    expect(document.getElementById('app-shell-root')).not.toBeNull();
    expect(document.getElementById('main-header')).not.toBeNull();
    expect(document.getElementById('header-logo-img')).not.toBeNull();

    const banner = document.getElementById('dev-preview-mode-banner');
    const exitBtn = document.getElementById('exit-dev-preview-btn');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('وضع المراجعة الداخلي');
    expect(exitBtn?.textContent).toContain('إيقاف المراجعة');
    expect(state.getExitPreviewUrl()).toBe('/');

    expect(state.getUser().id).toBe('preview-user-local-001');
    expect(state.getUser().name).toBe('حساب مراجعة (تجريبي)');
    expect(state.getUserPets().length).toBeGreaterThanOrEqual(2);
    expect(state.getFilteredMatingPets().length).toBeGreaterThan(0);
    expect(state.getFilteredAdoptionPets().length).toBeGreaterThan(0);
    expect(state.getConversations().length).toBeGreaterThan(0);
    expect(state.getContactRequests().length).toBeGreaterThan(0);
    expect(state.getNotifications().length).toBeGreaterThan(0);
    expect(state.getHealthRecords().length).toBeGreaterThan(0);

    // Verify all internal sections render cleanly
    for (const tab of ['mating', 'adoption', 'chat', 'clinic', 'store', 'profile'] as const) {
      state.setCurrentTab(tab);
      expect(document.getElementById('app-main-slot')?.innerHTML.length).toBeGreaterThan(0);
    }

    // Verify Saved Pets, Notifications, Filter Modal, and Settings Drawer work
    state.openSavedPetsView();
    expect(document.getElementById('app-shared-modals-slot')?.innerHTML.length).toBeGreaterThan(0);
    state.closeSavedPetsView();

    state.setNotificationsOpen(true);
    expect(document.getElementById('app-shared-modals-slot')?.innerHTML.length).toBeGreaterThan(0);
    state.setNotificationsOpen(false);

    state.setFilterModalOpen(true);
    expect(document.getElementById('app-shared-modals-slot')?.innerHTML.length).toBeGreaterThan(0);
    state.setFilterModalOpen(false);

    state.setSettingsOpen(true);
    expect(document.getElementById('profile-drawer-panel')).not.toBeNull();
    state.setSettingsOpen(false);
  });

  it('supports activation via ?review=internal, ?preview=review, and VITE_INTERNAL_REVIEW=true and allows disabling via ?review=0', async () => {
    window.history.replaceState({}, '', '/?review=internal');
    let mod = await import('../src/state.ts');
    expect(mod.state.isInternalReviewMode()).toBe(true);

    vi.resetModules();
    window.history.replaceState({}, '', '/?preview=review');
    mod = await import('../src/state.ts');
    expect(mod.state.isInternalReviewMode()).toBe(true);

    vi.resetModules();
    vi.stubEnv('VITE_INTERNAL_REVIEW', 'true');
    window.history.replaceState({}, '', '/');
    mod = await import('../src/state.ts');
    expect(mod.state.isInternalReviewMode()).toBe(true);
    expect(mod.state.getExitPreviewUrl()).toBe('/?review=0');

    vi.resetModules();
    window.history.replaceState({}, '', '/?review=0');
    mod = await import('../src/state.ts');
    expect(mod.state.isInternalReviewMode()).toBe(false);
    expect(mod.state.canSyncRemotely()).toBe(true);
  });

  it('makes zero Supabase, Firestore, OTA, or notification calls and leaves storage untouched', async () => {
    localStorage.setItem('meow_onboarding_done', 'true');
    localStorage.setItem(
      'meow_owner_profile_v1',
      JSON.stringify({ id: 'real-owner-1', name: 'حساب حقيقي' })
    );
    sessionStorage.setItem('meow_real_session_marker', 'keep-intact');
    const beforeLocal = createStorageSnapshot(localStorage);
    const beforeSession = createStorageSnapshot(sessionStorage);

    window.history.replaceState({}, '', '/?review=1');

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
    await vi.advanceTimersByTimeAsync(2200);
    await flushMicrotasks();
    expect(state.getOnboardingStep()).toBe('completed');

    // Interactive local simulation calls
    const firstConv = state.getConversations()[0];
    state.setActiveConversationId(firstConv.id);
    state.sendMessage('رسالة داخل وضع المراجعة فقط');
    await vi.advanceTimersByTimeAsync(1300);

    const targetPet = state.getFilteredMatingPets()[0];
    await state.sendContactRequestAsync(targetPet, 'طلب تواصل تجريبي', state.getUserPets()[0]?.id);
    state.toggleSavePet(targetPet.id);
    state.addHealthRecord({
      petId: state.getUserPets()[0].id,
      type: 'vaccine',
      title: 'تطعيم سنوي تجريبي',
      completed: true,
      date: '2026-11-29',
    });
    await state.submitSupportMessage('موضوع مراجعة', 'رسالة مراجعة');
    await state.checkForAppUpdates(true);
    await state.applyOtaUpdateNow();
    await state.restartForStagedOtaUpdate();
    await state.signOutSupabaseAccount();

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
    expect(createStorageSnapshot(localStorage)).toEqual(beforeLocal);
    expect(createStorageSnapshot(sessionStorage)).toEqual(beforeSession);
  });

  it('cannot be activated in Production (DEV=false) or on native Capacitor platforms even with ?review=1 or VITE_INTERNAL_REVIEW=true', async () => {
    window.history.replaceState({}, '', '/?review=1');
    vi.stubEnv('VITE_INTERNAL_REVIEW', 'true');
    vi.doMock('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
      },
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { state: nativeState } = await import('../src/state.ts');
    expect(nativeState.isInternalReviewMode()).toBe(false);
    expect(nativeState.isReviewOrPreviewMode()).toBe(false);
    expect(nativeState.canSyncRemotely()).toBe(true);
    expect(nativeState.canPersistLocalStorage()).toBe(true);

    vi.resetModules();
    vi.doUnmock('@capacitor/core');
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_INTERNAL_REVIEW', 'true');
    window.history.replaceState({}, '', '/?review=1');

    const [{ state: prodState }, { MeowApp }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
    ]);
    expect(prodState.isInternalReviewMode()).toBe(false);
    expect(prodState.isReviewOrPreviewMode()).toBe(false);
    expect(prodState.canSyncRemotely()).toBe(true);
    expect(prodState.canPersistLocalStorage()).toBe(true);

    await vi.advanceTimersByTimeAsync(2100);
    expect(prodState.getOnboardingStep()).toBe('welcome');

    document.body.innerHTML = '<div id="root"></div>';
    const app = new MeowApp(document.getElementById('root')!);
    app.init();
    expect(document.getElementById('dev-preview-mode-banner')).toBeNull();
  });

  it('leaves normal authentication and splash-to-welcome flow unchanged when ?review is absent', async () => {
    window.history.replaceState({}, '', '/');
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { state } = await import('../src/state.ts');
    expect(state.isInternalReviewMode()).toBe(false);
    expect(state.canSyncRemotely()).toBe(true);
    expect(state.getOnboardingStep()).toBe('splash');

    await vi.advanceTimersByTimeAsync(2100);
    expect(state.getOnboardingStep()).toBe('welcome');
  });
});
