import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation, Pet } from '../src/types.ts';

const flushMicrotasks = async (rounds = 10) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

function makePet(overrides: Partial<Pet> = {}): Pet {
  return {
    id: overrides.id ?? 'pet-batch-1',
    ownerId: overrides.ownerId ?? 'owner-batch-1',
    ownerName: overrides.ownerName ?? 'نورا علي',
    ownerAvatar: overrides.ownerAvatar ?? '',
    ownerPrivacy: overrides.ownerPrivacy ?? 'private',
    ownerShowPhone: overrides.ownerShowPhone ?? false,
    name: overrides.name ?? 'مشمش',
    species: overrides.species ?? 'cat',
    breed: overrides.breed ?? 'شيرازي',
    ageYears: overrides.ageYears ?? 1,
    ageMonths: overrides.ageMonths ?? 6,
    gender: overrides.gender ?? 'female',
    status: overrides.status ?? 'mating',
    photos: overrides.photos ?? [
      'https://example.com/photo-1.jpg',
      'https://example.com/photo-2.jpg',
      'https://example.com/photo-3.jpg',
    ],
    vaccinationStatus: overrides.vaccinationStatus ?? 'fully_vaccinated',
    personality: overrides.personality ?? ['ودود', 'هادئ'],
    governorate: overrides.governorate ?? 'القاهرة',
    city: overrides.city ?? 'مدينة نصر',
    color: overrides.color ?? 'أبيض',
    area: overrides.area ?? 'مدينة نصر',
    distanceKm: overrides.distanceKm ?? 3,
    healthStatus: overrides.healthStatus ?? 'ممتازة',
    healthNotes: overrides.healthNotes ?? '',
    createdAt: overrides.createdAt ?? '2026-10-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeTouchEvent(type: 'touchstart' | 'touchmove' | 'touchend', clientX: number, clientY: number): Event {
  const evt = new Event(type, { bubbles: true, cancelable: true }) as unknown as {
    touches: Array<{ clientX: number; clientY: number }>;
  };
  evt.touches = type === 'touchend' ? [] : [{ clientX, clientY }];
  return evt as unknown as Event;
}

describe('Meow 12-Item Targeted Updates Suite', () => {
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
    vi.doUnmock('../src/services/supabaseChatService.ts');
    document.body.innerHTML = '';
  });

  it('1. Shortens offline/online status banner and toasts to exact concise Arabic strings', async () => {
    const netUserId = '99999999-9999-4999-8999-999999999999';
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => null,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: vi.fn(async () => ({
        success: true,
        bundle: {
          exists: true,
          profile: {
            id: netUserId,
            name: 'أحمد',
            email: 'ahmed@example.com',
            phone: '01012345678',
            city: 'القاهرة',
            governorate: 'القاهرة',
            gender: 'male' as const,
            avatar: '',
            privacyMode: 'private' as const,
            showPhoneOnlyAfterApproval: false,
            showPhoneInProfile: false,
            notificationsEnabled: true,
          },
          pets: [makePet({ id: 'net-pet-1', ownerId: netUserId })],
          groupListing: null,
          onboardingDone: true,
          adviceDismissed: false,
        },
      })),
      getCurrentSupabaseSession: vi.fn(async () => ({
        configured: true,
        session: { user: { id: netUserId, email: 'ahmed@example.com' } },
        user: { id: netUserId, email: 'ahmed@example.com' },
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(async () => ({ handled: false })),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(async () => ({ success: true })),
      signOutFromSupabase: vi.fn(async () => ({ success: true, message: 'ok' })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(async () => ({ success: true })),
    }));
    vi.doMock('../src/services/supabaseDataService.ts', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/services/supabaseDataService.ts')>();
      return {
        ...actual,
        hydrateSupabaseWorkspace: vi.fn(async () => ({
          success: true,
          data: {
            userPets: [],
            userGroupAdoptionListing: null,
            matingPets: [],
            adoptionPets: [],
            savedPetIds: [],
            contactRequests: [],
            conversations: [],
            notifications: [],
            healthRecords: [],
            blockedUsers: [],
            reports: [],
            customStickers: [],
          },
        })),
        subscribeToSupabaseWorkspaceRealtime: vi.fn(() => () => {}),
      };
    });

    const [{ state }, { MeowApp }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
    ]);

    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(3500);
    await flushMicrotasks();
    state.setOnboardingStep('completed');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = new MeowApp(host);
    app.init();

    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => false,
    });
    window.dispatchEvent(new Event('offline'));
    await flushMicrotasks();

    const offlineBanner = document.getElementById('app-offline-status-banner')?.textContent || '';
    expect(offlineBanner).toContain('لا يوجد اتصال بالإنترنت');
    expect(offlineBanner).not.toContain('يعمل التطبيق');
    expect(offlineBanner).not.toContain('جارٍ تحميل');

    expect(state.markAllNotificationsRead()).toBe(false);
    expect(document.body.textContent).toContain('لا يوجد اتصال بالإنترنت');

    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
    window.dispatchEvent(new Event('online'));
    await state.syncAfterNetworkReconnect();
    await flushMicrotasks();

    const onlineBanner = document.getElementById('app-offline-status-banner')?.textContent || '';
    expect(onlineBanner).toContain('تم الاتصال بالإنترنت');
    expect(onlineBanner).not.toContain('جاري مزامنة');
  });

  it('2. Fixes Dog button alignment and equal grid widths in AddPetModal & OnboardingView', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [
      { state },
      { renderAddPetModal, attachAddPetModalEvents },
      { renderOnboardingView },
    ] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/modals/AddPetModal.ts'),
      import('../src/ui/views/OnboardingView.ts'),
    ]);

    // AddPetModal: hidden inputs must be outside grid-cols-2 and species buttons must keep w-full min-w-0
    document.body.innerHTML = renderAddPetModal(null);
    attachAddPetModalEvents(null);
    const catBtn = document.getElementById('type-cat-btn') as HTMLButtonElement;
    const dogBtn = document.getElementById('type-dog-btn') as HTMLButtonElement;
    const speciesInput = document.getElementById('form-pet-species') as HTMLInputElement;
    const speciesGrid = catBtn.parentElement!;

    expect(speciesGrid.className).toContain('grid-cols-2');
    expect(speciesGrid.querySelector('#form-pet-species')).toBeNull();
    expect(speciesGrid.children).toHaveLength(2);
    expect(catBtn.className).toContain('w-full');
    expect(catBtn.className).toContain('min-w-0');
    expect(dogBtn.className).toContain('w-full');
    expect(dogBtn.className).toContain('min-w-0');

    dogBtn.click();
    expect(speciesInput.value).toBe('dog');
    expect(dogBtn.className).toContain('w-full');
    expect(dogBtn.className).toContain('min-w-0');

    // OnboardingView pet_profile step: dog button shares exact symmetrical classes with cat button
    state.resetSplashState();
    await vi.advanceTimersByTimeAsync(3500);
    state.setTermsAccepted(true, true);
    state.completeGoogleAuthentication(
      {
        uid: 'u-dog-btn',
        displayName: 'علي',
        email: 'ali@example.com',
        photoURL: '',
        emailVerified: true,
      },
      'signup'
    );
    state.setOwnerDetailsCompleted('علي', 'القاهرة', '01012345678', 'male', 'القاهرة');
    state.setOnboardingStep('pet_details');
    expect(state.getOnboardingStep()).toBe('pet_details');

    document.body.innerHTML = renderOnboardingView();
    const obCat = document.getElementById('pet-type-cat-btn') as HTMLButtonElement;
    const obDog = document.getElementById('pet-type-dog-btn') as HTMLButtonElement;
    expect(obCat.parentElement).toBe(obDog.parentElement);
    expect(obCat.parentElement?.className).toContain('grid-cols-2');
    expect(obCat.className).toContain('w-full');
    expect(obDog.className).toContain('w-full');
  });

  it('3. Reverses pet photo horizontal swipe direction in touchGestures & PetDetailModal', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [
      { attachHorizontalCarouselSwipe },
      { renderPetDetailModal, attachPetDetailModalEvents },
    ] = await Promise.all([
      import('../src/utils/touchGestures.ts'),
      import('../src/ui/modals/PetDetailModal.ts'),
    ]);

    // Unit test attachHorizontalCarouselSwipe reversed direction
    let activeIdx = 0;
    const viewport = document.createElement('div');
    const track = document.createElement('div');
    Object.defineProperty(viewport, 'offsetWidth', { value: 300, configurable: true });
    attachHorizontalCarouselSwipe({
      viewport,
      track,
      count: 3,
      getIndex: () => activeIdx,
      onChangeIndex: (idx) => {
        activeIdx = idx;
      },
      onSync: () => {},
    });

    // Swipe left (deltaX = -90) => goes to next photo (0 -> 1)
    viewport.dispatchEvent(makeTouchEvent('touchstart', 200, 100));
    viewport.dispatchEvent(makeTouchEvent('touchmove', 110, 100));
    viewport.dispatchEvent(makeTouchEvent('touchend', 110, 100));
    expect(activeIdx).toBe(1);

    // Swipe right (deltaX = +90) => goes back to previous photo (1 -> 0)
    viewport.dispatchEvent(makeTouchEvent('touchstart', 100, 100));
    viewport.dispatchEvent(makeTouchEvent('touchmove', 190, 100));
    viewport.dispatchEvent(makeTouchEvent('touchend', 190, 100));
    expect(activeIdx).toBe(0);

    // Integration test on PetDetailModal photo carousel
    const pet = makePet();
    document.body.innerHTML = renderPetDetailModal(pet);
    attachPetDetailModalEvents(pet);

    const galleryViewport = document.getElementById('pet-gallery-viewport')!;
    const galleryTrack = document.getElementById('pet-gallery-track') as HTMLElement;
    Object.defineProperty(galleryViewport, 'clientWidth', { value: 320, configurable: true });

    // Drag left => advances photo index 0 -> 1
    galleryViewport.dispatchEvent(makeTouchEvent('touchstart', 240, 140));
    galleryViewport.dispatchEvent(makeTouchEvent('touchmove', 150, 140));
    galleryViewport.dispatchEvent(makeTouchEvent('touchend', 150, 140));
    expect(galleryTrack.style.transform).toContain('-100%');

    // Drag right => returns photo index 1 -> 0
    galleryViewport.dispatchEvent(makeTouchEvent('touchstart', 120, 140));
    galleryViewport.dispatchEvent(makeTouchEvent('touchmove', 210, 140));
    galleryViewport.dispatchEvent(makeTouchEvent('touchend', 210, 140));
    expect(galleryTrack.style.transform).toContain('translate3d(0%');
  });

  it('4. Delivers real-time incoming messages immediately, maintains monotonic status ticks, and preserves optimistic messages on reconnect', async () => {
    const validUserId = '11111111-1111-4111-8111-111111111111';
    const validOtherId = '22222222-2222-4222-8222-222222222222';
    const convId = '33333333-3333-4333-8333-333333333333';
    const petId = '44444444-4444-4444-8444-444444444444';

    let capturedCallbacks: Record<string, (...args: any[]) => void> = {};
    const markReadSpy = vi.fn(async () => {});
    const hydrateSpy = vi.fn(async () => ({
      success: true,
      data: {
        userPets: [],
        userGroupAdoptionListing: null,
        matingPets: [],
        adoptionPets: [],
        savedPetIds: [],
        contactRequests: [],
        notifications: [],
        healthRecords: [],
        blockedUsers: [],
        reports: [],
        customStickers: [],
        conversations: [
          {
            id: convId,
            requestId: '55555555-5555-4555-8555-555555555555',
            otherUserId: validOtherId,
            otherUserName: 'سارة',
            otherUserAvatar: '',
            petId,
            petName: 'بوسي',
            petPhoto: '',
            petType: 'mating' as const,
            lastMessage: 'رسالة فايتة وقت الانقطاع',
            lastMessageTime: '10:05',
            updatedAt: Date.now() - 1000,
            unreadCount: 1,
            ownerPrivacy: 'private' as const,
            isPinned: false,
            isMuted: false,
            messages: [
              {
                id: 'msg-missed-1',
                conversationId: convId,
                senderId: validOtherId,
                senderName: 'سارة',
                text: 'رسالة فايتة وقت الانقطاع',
                timestamp: '10:05',
                createdAtMs: Date.now() - 2000,
                isFromUser: false,
                status: 'delivered' as const,
              },
            ],
          },
        ],
      },
    }));

    const sendExtendedSpy = vi.fn(async (params: { message: Record<string, any> }) => ({
      success: true,
      data: {
        ...params.message,
        status: 'sent' as const,
        localStatus: 'sent' as const,
      },
    }));

    const accountBundle = {
      exists: true,
      profile: {
        id: validUserId,
        name: 'أحمد',
        email: 'ahmed@example.com',
        phone: '01012345678',
        city: 'القاهرة',
        governorate: 'القاهرة',
        gender: 'male' as const,
        avatar: '',
        privacyMode: 'private' as const,
        showPhoneOnlyAfterApproval: false,
        showPhoneInProfile: false,
        notificationsEnabled: true,
      },
      pets: [makePet({ id: 'own-rt-pet', ownerId: validUserId, status: 'mating' })],
      groupListing: null,
    };

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => null,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: vi.fn(async () => ({ success: true, bundle: accountBundle })),
      getCurrentSupabaseSession: vi.fn(async () => ({
        configured: true,
        session: { user: { id: validUserId, email: 'ahmed@example.com' } },
        user: { id: validUserId, email: 'ahmed@example.com' },
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(async () => ({ handled: false })),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(async () => ({ success: true })),
      signOutFromSupabase: vi.fn(async () => ({ success: true, message: 'ok' })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(async () => ({ success: true })),
    }));
    vi.doMock('../src/services/supabaseDataService.ts', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/services/supabaseDataService.ts')>();
      return {
        ...actual,
        hydrateSupabaseWorkspace: hydrateSpy,
        markConversationReadInSupabase: markReadSpy,
        subscribeToSupabaseWorkspaceRealtime: vi.fn(
          (_userId: string, _onRefresh: () => void, callbacks: Record<string, (...args: any[]) => void>) => {
            capturedCallbacks = callbacks || {};
            return () => {};
          }
        ),
      };
    });
    vi.doMock('../src/services/supabaseChatService.ts', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/services/supabaseChatService.ts')>();
      return {
        ...actual,
        sendExtendedChatMessageInSupabase: sendExtendedSpy,
        markMessagesDeliveredInSupabase: vi.fn(async () => {}),
      };
    });

    const [{ state }, { MeowApp }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
    ]);

    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(3500);
    await flushMicrotasks();
    state.setOnboardingStep('completed');
    state.setCurrentTab('chat');
    state.setActiveConversationId(convId);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = new MeowApp(host);
    app.init();

    // A) Incoming realtime message renders immediately into open room and marks read
    expect(typeof capturedCallbacks.onMessageEvent).toBe('function');
    const nowIso = new Date().toISOString();
    capturedCallbacks.onMessageEvent('INSERT', {
      id: 'msg-rt-in-1',
      conversation_id: convId,
      sender_id: validOtherId,
      type: 'text',
      text: 'أهلاً، وصلتني الآن لحظياً!',
      status: 'sent',
      is_system: false,
      created_at: nowIso,
    });
    await flushMicrotasks();

    expect(document.getElementById('chat-messages-list')?.textContent).toContain(
      'أهلاً، وصلتني الآن لحظياً!'
    );
    expect(state.getActiveConversation()?.unreadCount).toBe(0);
    expect(markReadSpy).toHaveBeenCalledWith(convId);

    // B) Sending optimistic message -> transitions cleanly without duplicates and keeps monotonic status
    state.sendMessage('رسالة صادرة فورية');
    const conv = state.getActiveConversation()!;
    const outMsg = conv.messages.find((m) => m.text === 'رسالة صادرة فورية')!;
    expect(outMsg).toBeDefined();
    expect(outMsg.localStatus).toBe('sending');

    await flushMicrotasks();
    expect(outMsg.localStatus).toBe('sent');
    expect(outMsg.status).toBe('sent');

    // Realtime UPDATE upgrades sent -> read, and stale 'delivered' echo must NOT downgrade 'read'
    capturedCallbacks.onMessageEvent('UPDATE', {
      id: outMsg.id,
      conversation_id: convId,
      sender_id: validUserId,
      type: 'text',
      text: 'رسالة صادرة فورية',
      status: 'read',
      is_system: false,
      created_at: new Date().toISOString(),
    });
    await flushMicrotasks();
    expect(conv.messages.find((m) => m.id === outMsg.id)?.status).toBe('read');

    capturedCallbacks.onMessageEvent('UPDATE', {
      id: outMsg.id,
      conversation_id: convId,
      sender_id: validUserId,
      type: 'text',
      text: 'رسالة صادرة فورية',
      status: 'delivered',
      is_system: false,
      created_at: new Date().toISOString(),
    });
    await flushMicrotasks();
    expect(conv.messages.find((m) => m.id === outMsg.id)?.status).toBe('read');
    expect(conv.messages.filter((m) => m.id === outMsg.id)).toHaveLength(1);

    // C) Simulate failed local message before reconnect sync -> reconnect keeps failed message + pulls missed
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => false,
    });
    state.sendMessage('رسالة معلقة غير مرسلة');
    const failedMsg = conv.messages.find((m) => m.text === 'رسالة معلقة غير مرسلة')!;
    expect(failedMsg.localStatus).toBe('failed');

    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
    await state.syncAfterNetworkReconnect();
    await flushMicrotasks();

    const syncedConv = state.getActiveConversation()!;
    expect(syncedConv.messages.some((m) => m.id === 'msg-missed-1')).toBe(true);
    expect(syncedConv.messages.some((m) => m.id === failedMsg.id && m.localStatus === 'failed')).toBe(
      true
    );
  });

  it('5, 6, 7, 10, 11. ChatView UI cleanups, calm line-art SVG, icon buttons, Coming Soon stickers, and WhatsApp voice bar', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderChatView, attachChatEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/ChatView.ts'),
    ]);

    const convId = 'conv-ui-clean-1';
    const conv: Conversation = {
      id: convId,
      requestId: 'req-ui-1',
      otherUserId: 'user-ui-2',
      otherUserName: 'كريم',
      otherUserAvatar: '',
      petId: 'pet-ui-2',
      petName: 'بندق',
      petPhoto: '',
      petType: 'mating',
      lastMessage: 'جاهز للموعد',
      lastMessageTime: '12:00',
      unreadCount: 0,
      ownerPrivacy: 'private',
      isPinned: false,
      isMuted: false,
      messages: [
        {
          id: 'sys-priv',
          conversationId: convId,
          senderId: 'system',
          senderName: 'Meow',
          text: 'اتوافق على طلب التواصل 🐾 عشان خصوصيتك، المحادثة جوه التطبيق بس من غير مشاركة رقم التليفون.',
          timestamp: '11:59',
          createdAtMs: 1000,
          isFromUser: false,
        },
        {
          id: 'msg-own-1',
          conversationId: convId,
          senderId: 'self',
          senderName: 'أنت',
          text: 'مرحبًا بكريم',
          timestamp: '12:00',
          createdAtMs: 2000,
          isFromUser: true,
          status: 'sent',
        },
      ],
    };

    (state as unknown as { conversations: Conversation[] }).conversations = [conv];
    state.setCurrentTab('chat');
    state.setActiveConversationId(convId);

    document.body.innerHTML = renderChatView();
    attachChatEvents();

    // 5. No search icon, no mating approved banner, NO static message action buttons below bubbles, pinned privacy notice
    expect(document.getElementById('chat-inroom-search-toggle-btn')).toBeNull();
    expect(document.getElementById('mating-approved-banner')).toBeNull();
    expect(document.querySelector('.chat-msg-reply-btn')).toBeNull();
    expect(document.querySelector('.chat-msg-copy-btn')).toBeNull();
    expect(document.querySelector('.chat-msg-edit-btn')).toBeNull();
    expect(document.querySelector('.chat-msg-delete-btn')).toBeNull();

    // Compact WhatsApp-style chevron trigger opens options menu without layout clutter
    const chevronTrigger = document.querySelector<HTMLButtonElement>(
      '.chat-msg-menu-trigger[data-msg-menu-id="msg-own-1"]'
    )!;
    expect(chevronTrigger).not.toBeNull();
    chevronTrigger.click();
    const chevronMenu = document.getElementById('chat-msg-context-menu');
    expect(chevronMenu).not.toBeNull();
    expect(chevronMenu?.querySelector('[data-context-action="reply"]')).not.toBeNull();
    expect(chevronMenu?.querySelector('[data-context-action="copy"]')).not.toBeNull();
    expect(chevronMenu?.querySelector('[data-context-action="edit"]')).not.toBeNull();
    expect(chevronMenu?.querySelector('[data-context-action="delete"]')).not.toBeNull();
    document.getElementById('chat-msg-context-backdrop')?.click();
    expect(document.getElementById('chat-msg-context-menu')).toBeNull();

    const pinned = document.getElementById('chat-pinned-privacy-notice');
    expect(pinned?.textContent).toContain('اتوافق على طلب التواصل');
    expect(document.querySelector('#chat-messages-list [data-msg-id="sys-priv"]')).toBeNull();

    // 7. Seamless wallpaper background spans #chat-room-body behind floating #chat-composer-bar (no dark bottom strip / footer)
    const chatRoom = document.getElementById('active-chat-room')!;
    expect(chatRoom.className).toContain('fixed inset-0');
    expect(chatRoom.className).not.toContain('h-[100dvh]');
    expect(chatRoom.querySelector('footer')).toBeNull();
    expect(chatRoom.querySelectorAll('.select-text')).toHaveLength(0);

    const chatBody = document.getElementById('chat-room-body')!;
    const composerDock = document.getElementById('chat-composer-dock')!;
    expect(chatBody.contains(composerDock)).toBe(true);
    expect(composerDock.className).toContain('pb-[max(0.75rem,env(safe-area-inset-bottom))]');

    const composerBar = document.getElementById('chat-composer-bar')!;
    expect(composerBar).not.toBeNull();
    expect(composerBar.className).toContain('rounded-[28px]');
    expect(composerBar.className).toContain('border-2');
    expect(composerBar.className).not.toContain('shadow-nav');
    expect(composerBar.querySelector('#chat-attachment-btn')).not.toBeNull();
    expect(composerBar.querySelector('#chat-stickers-btn')).not.toBeNull();
    expect(composerBar.querySelector('#chat-message-input')).not.toBeNull();
    expect(composerBar.querySelector('#chat-action-btn')).not.toBeNull();

    const bgStyle = chatBody.getAttribute('style') || '';
    expect(bgStyle).toContain('/assets/chat-wallpaper.jpg');
    expect(bgStyle).toContain('#FAF4ED');

    // 10. Stickers drawer keeps button visible and shows Coming Soon ("قريبًا")
    const stickersBtn = document.getElementById('chat-stickers-btn') as HTMLButtonElement;
    expect(stickersBtn).not.toBeNull();
    stickersBtn.click();
    expect(document.getElementById('chat-stickers-drawer')?.textContent).toContain('قريبًا');

    // 11. Voice recording bar has pulsing indicator, waveform bars, timer, trash cancel, send check
    const recBar = document.getElementById('recording-ui-bar')!;
    expect(recBar.querySelector('#recording-live-timer')?.textContent).toBe('00:00');
    expect(recBar.querySelectorAll('.meow-rec-wave-bar').length).toBeGreaterThanOrEqual(6);
    expect(recBar.querySelector('#cancel-recording-btn')).not.toBeNull();
    expect(recBar.querySelector('#send-recording-btn')).not.toBeNull();

    // 6. Bubble click & Touch long-press open #chat-msg-context-menu and Escape dismisses it
    const msgBubble = document.querySelector<HTMLElement>('.chat-msg-bubble[data-msg-bubble-id="msg-own-1"]')!;
    msgBubble.click();
    expect(document.getElementById('chat-msg-context-menu')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.getElementById('chat-msg-context-menu')).toBeNull();

    const msgRow = document.querySelector<HTMLElement>('#chat-messages-list [data-msg-id="msg-own-1"]')!;
    msgRow.dispatchEvent(makeTouchEvent('touchstart', 180, 200));
    await vi.advanceTimersByTimeAsync(520);
    expect(document.getElementById('chat-msg-context-menu')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.getElementById('chat-msg-context-menu')).toBeNull();
  });

  it('8 & 9. ProfileView omits redundant inline edit pencil on pet card and Mating/Filter use "مياو مناسب"', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [
      { state },
      { renderProfileView },
      { renderFilterModal },
      { renderMatingView },
    ] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/ProfileView.ts'),
      import('../src/ui/modals/FilterModal.ts'),
      import('../src/ui/views/MatingView.ts'),
    ]);

    const myPet = makePet({ id: 'own-card-1', name: 'لولي', ownerId: 'self', status: 'mating' });
    state.savePet(myPet);

    // 8. Only the main Edit button exists per card (no inline pencil button next to name)
    const profileHtml = renderProfileView();
    const wrap = document.createElement('div');
    wrap.innerHTML = profileHtml;
    const editBtns = wrap.querySelectorAll('.edit-pet-btn');
    expect(editBtns).toHaveLength(1);
    expect(editBtns[0].textContent).toContain('تعديل');

    // 9. "مياو مناسب" naming in FilterModal & MatingView
    state.setFilterModalOpen(true);
    const filterHtml = renderFilterModal();
    expect(filterHtml).toContain('مياو مناسب');
    expect(filterHtml).not.toContain('الترشيح المناسب');

    state.setMatingFilters({ recommendedMatchEnabled: true, recommendedForPetId: myPet.id });
    const matingHtml = renderMatingView();
    expect(matingHtml).toContain('مياو مناسب لـ');
    expect(matingHtml).not.toContain('الترشيح المناسب لـ');
  });

  it('12. Auto-opens chat on approval without duplicates and plays one-time hearts (mating) or confetti (adoption)', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { MeowApp }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/App.ts'),
    ]);

    state.resetSplashState();
    await vi.advanceTimersByTimeAsync(3500);
    state.setTermsAccepted(true, true);
    state.completeGoogleAuthentication(
      {
        uid: 'u-celeb-1',
        displayName: 'أحمد',
        email: 'ahmed@example.com',
        photoURL: '',
        emailVerified: true,
      },
      'signup'
    );
    state.setOwnerDetailsCompleted('أحمد', 'القاهرة', '01012345678', 'male', 'القاهرة');
    state.savePet(makePet({ id: 'my-cat-1', ownerId: 'self', status: 'mating' }));
    state.setOnboardingStep('completed');

    (state as unknown as { contactRequests: any[] }).contactRequests = [
      {
        id: 'req-mating-celeb',
        direction: 'incoming',
        type: 'mating',
        petId: 'target-mating-pet',
        petName: 'بيلا',
        petPhoto: '',
        senderId: 'sender-mating-1',
        senderName: 'منة',
        senderAvatar: '',
        senderPrivacy: 'private',
        senderPetId: 'sender-cat-99',
        senderPetName: 'توفي',
        status: 'pending',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'req-adoption-celeb',
        direction: 'incoming',
        type: 'adoption',
        petId: 'target-adoption-pet',
        petName: 'بندق',
        petPhoto: '',
        senderId: 'sender-adopt-1',
        senderName: 'ياسمين',
        senderAvatar: '',
        senderPrivacy: 'private',
        status: 'pending',
        createdAt: new Date().toISOString(),
      },
    ];

    state.setCurrentTab('chat');
    state.setChatSubTab('requests');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = new MeowApp(host);
    app.init();

    // Approve mating request -> auto-opens chat & plays hearts once
    const approveMatingBtn = document.querySelector<HTMLButtonElement>(
      '.approve-request-btn[data-approve-request-id="req-mating-celeb"]'
    )!;
    approveMatingBtn.click();
    expect(approveMatingBtn.disabled).toBe(true);
    expect(state.approveContactRequest('req-mating-celeb')).toBe(false);
    expect(state.getCurrentTab()).toBe('chat');
    expect(state.getChatSubTab()).toBe('chats');
    const matingConv = state.getActiveConversation()!;
    expect(matingConv.petType).toBe('mating');
    expect(document.getElementById('meow-mating-hearts-overlay')).not.toBeNull();
    expect(document.getElementById('meow-adoption-confetti-overlay')).toBeNull();

    // Leave & re-enter mating chat -> hearts must NOT replay
    document.getElementById('meow-mating-hearts-overlay')?.remove();
    state.setActiveConversationId(null);
    state.setActiveConversationId(matingConv.id);
    expect(document.getElementById('meow-mating-hearts-overlay')).toBeNull();

    // Switch to requests & approve adoption request -> auto-opens chat & plays confetti once
    state.setActiveConversationId(null);
    state.setChatSubTab('requests');
    const approveAdoptBtn = document.querySelector<HTMLButtonElement>(
      '.approve-request-btn[data-approve-request-id="req-adoption-celeb"]'
    )!;
    approveAdoptBtn.click();
    const adoptConv = state.getActiveConversation()!;
    expect(adoptConv.petType).toBe('adoption');
    expect(document.getElementById('meow-adoption-confetti-overlay')).not.toBeNull();
    expect(document.getElementById('meow-mating-hearts-overlay')).toBeNull();

    // Re-enter adoption chat -> confetti must NOT replay
    document.getElementById('meow-adoption-confetti-overlay')?.remove();
    state.setActiveConversationId(null);
    state.setActiveConversationId(adoptConv.id);
    expect(document.getElementById('meow-adoption-confetti-overlay')).toBeNull();
  });
});
