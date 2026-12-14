import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pet } from '../src/types.ts';

const flushMicrotasks = async (rounds = 8) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

function makeSamplePet(overrides: Partial<Pet> = {}): Pet {
  return {
    id: 'pet-ref-1',
    ownerId: 'owner-other-1',
    ownerName: 'يوسف أحمد',
    ownerAvatar: '',
    name: 'مشمش',
    species: 'cat',
    breed: 'شيرازي',
    ageYears: 1,
    ageMonths: 4,
    gender: 'male',
    status: 'mating',
    photos: ['https://example.com/cat-1.jpg'],
    vaccinationStatus: 'fully_vaccinated',
    personality: ['هادئ', 'ودود'],
    color: 'أبيض',
    area: 'المعادي',
    distanceKm: 3,
    healthStatus: 'ممتازة',
    healthNotes: '',
    ownerPrivacy: 'private',
    createdAt: '2026-10-01T10:00:00.000Z',
    governorate: 'القاهرة',
    city: 'المعادي',
    ...overrides,
  };
}

describe('Meow App Refinements (7 Improvements)', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseAuthService.ts');
    vi.doUnmock('../src/services/supabaseDataService.ts');
    document.body.innerHTML = '';
  });

  it('1. Header redistributes Row 1 logo & Row 2 filter controls cleanly without changing overall layout structure', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { renderHeader } = await import('../src/ui/components/Header.ts');
    const wrapper = document.createElement('div');
    wrapper.innerHTML = renderHeader();

    const header = wrapper.querySelector('#main-header') as HTMLElement;
    const logoImg = wrapper.querySelector('#header-logo-img') as HTMLImageElement;
    const filterBtn = wrapper.querySelector('#filter-toggle-btn') as HTMLButtonElement;
    const speciesBtns = Array.from(wrapper.querySelectorAll<HTMLButtonElement>('.category-species-btn'));

    expect(header.innerHTML).toContain('pt-[max(0.15rem,env(safe-area-inset-top))]');
    expect(logoImg.getAttribute('width')).toBe('240');
    expect(logoImg.getAttribute('height')).toBe('218');
    expect(logoImg.className).toContain('h-[70px]');
    expect(logoImg.className).toContain('aspect-[240/218]');
    expect(filterBtn.className).toContain('h-[42px]');
    expect(filterBtn.className).toContain('w-[42px]');
    expect(speciesBtns).toHaveLength(3);
    speciesBtns.forEach((btn) => {
      expect(btn.className).toContain('h-[42px]');
      expect(btn.className).toContain('min-h-[42px]');
    });
  });

  it('2 & 3. Pet cards omit three-dots menu and soften bottom dark gradients while keeping 3-dots inside PetDetailModal', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [
      { state },
      { renderMatingView },
      { renderAdoptionView },
      { renderSavedPetsView },
      { setViewMode },
      { renderPetDetailModal },
    ] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/MatingView.ts'),
      import('../src/ui/views/AdoptionView.ts'),
      import('../src/ui/views/SavedPetsView.ts'),
      import('../src/ui/components/Header.ts'),
      import('../src/ui/modals/PetDetailModal.ts'),
    ]);

    const matingPet = makeSamplePet({ id: 'mating-card-1', status: 'mating' });
    const adoptionPet = makeSamplePet({ id: 'adoption-card-1', status: 'adoption' });
    const groupPet = makeSamplePet({
      id: 'adoption-group-1',
      status: 'adoption',
      adoptionType: 'group',
      groupMembers: [
        {
          petId: 'gm-1',
          name: 'لولي',
          species: 'cat',
          color: 'أبيض',
          personality: ['هادئ'],
          healthNotes: '',
          individualPhotos: ['https://example.com/cat-2.jpg'],
          gender: 'female',
          ageYears: 0,
          ageMonths: 5,
          breed: 'شيرازي',
          vaccinationStatus: 'fully_vaccinated',
        },
      ],
    });

    // Inject local cards safely in test environment
    (state as any).matingPets = [matingPet];
    (state as any).adoptionPets = [adoptionPet, groupPet];
    (state as any).savedPetIds = new Set(['mating-card-1', 'adoption-card-1', 'adoption-group-1']);

    // Check MatingView (grid + list) -> zero three-dots buttons outside cards
    setViewMode('grid');
    const matingGridHtml = renderMatingView();
    expect(matingGridHtml).not.toContain('meow-more-btn');
    setViewMode('list');
    const matingListHtml = renderMatingView();
    expect(matingListHtml).not.toContain('meow-more-btn');
    expect(matingListHtml).toContain('from-black/52');
    expect(matingListHtml).not.toContain('from-black/85');

    // Check AdoptionView (grid + list) -> zero three-dots buttons outside cards
    setViewMode('grid');
    const adoptionGridHtml = renderAdoptionView();
    expect(adoptionGridHtml).not.toContain('meow-more-btn');
    expect(adoptionGridHtml).not.toContain('from-black/85');
    setViewMode('list');
    const adoptionListHtml = renderAdoptionView();
    expect(adoptionListHtml).not.toContain('meow-more-btn');
    expect(adoptionListHtml).toContain('from-black/52');

    // Check SavedPetsView -> zero three-dots buttons on saved cards
    state.openSavedPetsView('mating');
    const savedHtml = renderSavedPetsView();
    expect(savedHtml).not.toContain('meow-more-btn');

    // Check PetDetailModal -> keeps three-dots menu inside pet profile + softer gradient
    const detailHtml = renderPetDetailModal(matingPet);
    expect(detailHtml).toContain('meow-more-btn');
    expect(detailHtml).toContain('from-black/46');
    expect(detailHtml).not.toContain('from-black/75');
    setViewMode('grid');
  });

  it('4. App uses isolated modal slots and preserves open modals & list DOM during background state updates', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { MeowApp }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
    ]);

    state.resetSplashState();
    await vi.advanceTimersByTimeAsync(2500);
    state.setTermsAccepted(true, true);
    state.completeGoogleAuthentication(
      {
        uid: 'test-uid-modals',
        displayName: 'أحمد',
        email: 'ahmed@example.com',
        photoURL: '',
        emailVerified: true,
      },
      'signup'
    );
    state.setOwnerDetailsCompleted('أحمد', 'القاهرة', '01012345678', 'male', 'القاهرة');
    state.setOnboardingStep('completed');

    document.body.innerHTML = '<div id="root"></div>';
    const root = document.getElementById('root')!;
    const app = new MeowApp(root);
    app.init();

    expect(document.getElementById('app-modal-slot-notifications')).not.toBeNull();
    expect(document.getElementById('app-modal-slot-pet-detail')).not.toBeNull();
    expect(document.getElementById('app-modal-slot-filter')).not.toBeNull();

    // Open notifications modal and grab exact DOM reference
    state.setNotificationsOpen(true);
    const notifBackdropBefore = document.getElementById('notifications-modal-backdrop');
    expect(notifBackdropBefore).not.toBeNull();

    // Trigger background main-tab filter change -> notifications modal DOM node stays mounted in-place
    state.setMatingFilters({ species: 'cat' });
    const notifBackdropAfter = document.getElementById('notifications-modal-backdrop');
    expect(notifBackdropAfter).toBe(notifBackdropBefore);
  });

  it('5a. Offline-first snapshot restores cold boot while offline, blocks server-dependent mutations honestly, and syncs on reconnect preserving active view', async () => {
    const userId = '22222222-2222-4222-8222-222222222222';
    const fakeSession = {
      access_token: 'tok-offline-first',
      user: { id: userId, email: 'offline@example.com' },
    };
    const remotePet = makeSamplePet({ id: 'remote-pet-1', name: 'لوزة' });
    const remoteNotification = {
      id: 'notif-remote-1',
      type: 'mating_approved' as const,
      title: 'موافقة تزاوج',
      body: 'تمت الموافقة على طلبك',
      timestampLabel: 'الآن',
      read: false,
    };

    const fetchBundleMock = vi.fn(async () => ({
      success: true,
      bundle: {
        exists: true,
        profile: {
          id: userId,
          name: 'مريم',
          email: 'offline@example.com',
          phone: '01099887766',
          city: 'الجيزة',
          governorate: 'الجيزة',
          gender: 'female',
          avatar: '',
          privacyMode: 'private',
          showPhoneOnlyAfterApproval: false,
          showPhoneInProfile: false,
          notificationsEnabled: true,
        },
        role: 'user',
        onboardingDone: true,
        adviceDismissed: false,
        isDeleted: false,
        rawProfile: null,
        rawPrivateDetails: null,
      },
    }));

    const hydrateMock = vi.fn(async () => ({
      success: true,
      data: {
        userPets: [],
        userGroupAdoptionListing: null,
        matingPets: [remotePet],
        adoptionPets: [],
        savedPetIds: ['remote-pet-1'],
        contactRequests: [],
        conversations: [
          {
            id: 'conv-offline-1',
            petId: 'remote-pet-1',
            petName: 'لوزة',
            petSpecies: 'cat',
            petImage: '',
            otherUserId: 'owner-other-1',
            otherUserName: 'يوسف أحمد',
            otherUserAvatar: '',
            unreadCount: 0,
            muted: false,
            messages: [
              {
                id: 'msg-1',
                senderId: 'owner-other-1',
                text: 'أهلاً بك',
                timestamp: '10:00',
              },
            ],
          },
        ],
        notifications: [remoteNotification],
        healthRecords: [],
        blockedUsers: [],
        reports: [
          {
            id: 'rep-1',
            reporterId: userId,
            targetType: 'pet',
            targetId: 'some-pet',
            targetName: 'بلاغ سابق',
            reason: 'أخرى',
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
        customStickers: [],
      },
    }));

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => null,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: fetchBundleMock,
      getCurrentSupabaseSession: vi.fn(async () => ({
        configured: true,
        session: fakeSession,
        user: fakeSession.user,
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(async () => ({ handled: false })),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(),
      signOutFromSupabase: vi.fn(async () => ({ success: true, message: 'ok' })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(),
    }));
    vi.doMock('../src/services/supabaseDataService.ts', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/services/supabaseDataService.ts')>();
      return {
        ...actual,
        hydrateSupabaseWorkspace: hydrateMock,
        subscribeToSupabaseWorkspaceRealtime: vi.fn(() => () => {}),
      };
    });

    // Step 1: Online launch caches complete workspace including reports & notifications
    const onlineMod = await import('../src/state.ts');
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(2000);
    expect(onlineMod.state.getOnboardingStep()).toBe('completed');
    expect(onlineMod.state.getFilteredMatingPets().map((p) => p.id)).toContain('remote-pet-1');
    expect(onlineMod.state.getNotifications().map((n) => n.id)).toContain('notif-remote-1');

    // Step 2: Cold launch offline -> instant restore from user-scoped snapshot without calling fetchBundle/hydrate
    vi.resetModules();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => false,
    });
    const offlineFetchSpy = vi.fn(async () => ({
      success: true,
      bundle: {
        exists: true,
        profile: {
          id: userId,
          name: 'مريم',
          email: 'offline@example.com',
          phone: '01099887766',
          city: 'الجيزة',
          governorate: 'الجيزة',
          gender: 'female',
          avatar: '',
          privacyMode: 'private',
          showPhoneOnlyAfterApproval: false,
          showPhoneInProfile: false,
          notificationsEnabled: true,
        },
        role: 'user',
        onboardingDone: true,
        adviceDismissed: false,
        isDeleted: false,
        rawProfile: null,
        rawPrivateDetails: null,
      },
    }));
    const offlineHydrateSpy = vi.fn(async () => ({
      success: true,
      data: {
        userPets: [],
        userGroupAdoptionListing: null,
        matingPets: [{ ...remotePet, name: 'لوزة محدثة' }],
        adoptionPets: [],
        savedPetIds: ['remote-pet-1'],
        contactRequests: [],
        conversations: [],
        notifications: [remoteNotification],
        healthRecords: [],
        blockedUsers: [],
        reports: [],
        customStickers: [],
      },
    }));

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => null,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: offlineFetchSpy,
      getCurrentSupabaseSession: vi.fn(async () => ({
        configured: true,
        session: fakeSession,
        user: fakeSession.user,
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(async () => ({ handled: false })),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(),
      signOutFromSupabase: vi.fn(async () => ({ success: true, message: 'ok' })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(),
    }));
    vi.doMock('../src/services/supabaseDataService.ts', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/services/supabaseDataService.ts')>();
      return {
        ...actual,
        hydrateSupabaseWorkspace: offlineHydrateSpy,
        subscribeToSupabaseWorkspaceRealtime: vi.fn(() => () => {}),
      };
    });

    const offlineMod = await import('../src/state.ts');
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(2000);

    expect(offlineFetchSpy).not.toHaveBeenCalled();
    expect(offlineMod.state.getOnboardingStep()).toBe('completed');
    expect(offlineMod.state.getOfflineStatus().isOffline).toBe(true);
    expect(offlineMod.state.getOfflineStatus().isUsingCache).toBe(true);
    expect(offlineMod.state.getFilteredMatingPets()).toHaveLength(1);

    // Offline server-dependent actions MUST NOT fake success:
    offlineMod.state.toggleSavePet('remote-pet-1');
    expect(offlineMod.state.isPetSaved('remote-pet-1')).toBe(true);

    const dismissed = offlineMod.state.dismissNotification('notif-remote-1');
    expect(dismissed).toBe(false);
    expect(offlineMod.state.getNotifications()).toHaveLength(1);

    const markedAll = offlineMod.state.markAllNotificationsRead();
    expect(markedAll).toBe(false);
    expect(offlineMod.state.getUnreadNotificationsCount()).toBe(1);
    expect(offlineMod.state.getActionFeedbackToast()?.kind).toBe('error');
    expect(offlineMod.state.getActionFeedbackToast()?.message).toContain('لا يوجد اتصال بالإنترنت');

    // Offline chat message -> explicitly tagged failed instead of faking sent
    offlineMod.state.setCurrentTab('chat');
    offlineMod.state.setActiveConversationId('conv-offline-1');
    offlineMod.state.sendMessage('رسالة أثناء انقطاع الإنترنت');
    const conv = offlineMod.state.getActiveConversation()!;
    const lastMsg = conv.messages[conv.messages.length - 1];
    expect(lastMsg.localStatus).toBe('failed');
    expect(lastMsg.localError).toBeTruthy();

    // Step 3: Network returns -> smooth background sync updates data & preserves current tab/conversation
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
    await offlineMod.state.syncAfterNetworkReconnect();
    await flushMicrotasks();

    expect(offlineMod.state.getCurrentTab()).toBe('chat');
    expect(offlineMod.state.getOfflineStatus().syncBannerKind).toBe('success');
    expect(offlineMod.state.getFilteredMatingPets()[0].name).toBe('لوزة محدثة');
  });

  it('5b. hydrateSupabaseWorkspace aborts atomically when any Supabase table query returns an error', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        from: (table: string) => {
          const chain: Record<string, any> = {};
          chain.select = () => chain;
          chain.eq = () => chain;
          chain.or = () => chain;
          chain.is = () => chain;
          chain.in = () => chain;
          chain.order = () => chain;
          chain.limit = () => chain;
          chain.then = (resolve: (val: unknown) => void) =>
            resolve(
              table === 'notifications'
                ? { data: null, error: { message: 'network timeout' } }
                : { data: [], error: null }
            );
          return chain;
        },
      }),
    }));

    const { hydrateSupabaseWorkspace } = await import('../src/services/supabaseDataService.ts');
    const result = await hydrateSupabaseWorkspace('22222222-2222-4222-8222-222222222222');
    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
  });

  it('6 & 7. Font config prevents post-splash jump and Splash FLIP reveals target logo before overlay removal', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    const indexCss = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');

    expect(indexHtml).not.toContain('media="print"');
    expect(indexHtml).toContain('font-size: 17px');
    expect(indexCss).toContain('.meow-detail-enter');
    expect(indexCss).toContain('translate3d(0, 12px, 0)');

    const { runSplashLogoFlipTransition, resetSplashWinkForTests } = await import(
      '../src/utils/splashTransition.ts'
    );
    resetSplashWinkForTests();

    const host = document.createElement('div');
    const targetImg = document.createElement('img');
    targetImg.id = 'header-logo-img';
    targetImg.src = '/assets/meow-logo.png';
    Object.defineProperty(targetImg, 'complete', { value: true });
    Object.defineProperty(targetImg, 'naturalWidth', { value: 240 });
    targetImg.decode = vi.fn(async () => {});
    targetImg.getBoundingClientRect = () =>
      ({ left: 16, top: 12, width: 88, height: 80, right: 104, bottom: 92, x: 16, y: 12, toJSON: () => {} }) as DOMRect;
    host.appendChild(targetImg);
    document.body.appendChild(host);

    const fromRect = {
      left: 80,
      top: 220,
      width: 200,
      height: 182,
      right: 280,
      bottom: 402,
      x: 80,
      y: 220,
      toJSON: () => {},
    } as DOMRect;

    runSplashLogoFlipTransition({
      fromRect,
      toMode: 'main',
      rootEl: host,
    });

    await vi.advanceTimersByTimeAsync(750);
    await flushMicrotasks();

    expect(targetImg.style.opacity).toBe('1');
    expect(document.getElementById('meow-splash-flip-backdrop')).toBeNull();
  });
});
