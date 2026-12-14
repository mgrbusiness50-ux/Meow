import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation, Pet } from '../src/types.ts';

function makePet(overrides: Partial<Pet> = {}): Pet {
  return {
    id: 'pet-10-1',
    ownerId: 'owner-1',
    ownerName: 'أحمد علي',
    ownerAvatar: 'https://example.com/owner.jpg',
    name: 'لوزة',
    species: 'cat',
    breed: 'شيرازي',
    ageYears: 1,
    ageMonths: 2,
    gender: 'female',
    status: 'mating',
    photos: ['https://example.com/cat.jpg'],
    vaccinationStatus: 'fully_vaccinated',
    personality: ['هادئة'],
    governorate: 'القاهرة',
    city: 'المعادي',
    area: 'دجلة',
    color: 'أبيض',
    distanceKm: 3,
    healthStatus: 'ممتازة',
    healthNotes: '',
    ownerPrivacy: 'private',
    createdAt: '2026-10-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('Meow 10-Item Targeted Updates & Fixes', () => {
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

  it('Item 1: Mating CTA button uses the new monochrome two-tails icon asset while preserving text and action', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderPetDetailModal, attachPetDetailModalEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/modals/PetDetailModal.ts'),
    ]);

    const matingPet = makePet({
      id: 'pet-item1-mating',
      ownerId: 'other-owner-item1',
      status: 'mating',
    });
    (state as any).userPets = [
      makePet({ id: 'my-mating-pet', ownerId: state.getUser().id, status: 'mating' }),
    ];
    state.setSelectedPetForDetail(matingPet);

    const host = document.createElement('div');
    host.id = 'modal-slot';
    host.innerHTML = renderPetDetailModal(matingPet);
    document.body.appendChild(host);
    attachPetDetailModalEvents(matingPet);

    const btn = document.getElementById('modal-open-confirmation-btn');
    const iconImg = btn?.querySelector('img');
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toContain('وفّق ديلين في الحلال');
    expect(btn?.querySelector('svg')).toBeNull();
    expect(iconImg?.getAttribute('src')).toBe('/assets/waffaq-two-tails-icon.png');
    expect(iconImg?.className).toContain('w-9');
    expect(iconImg?.className).toContain('h-9');

    btn?.click();
    expect(document.getElementById('confirmation-dialog-backdrop')).not.toBeNull();
  });

  it('Item 2: Stickers drawer is minimal and removes long coming-soon placeholder copy while preserving قريبًا badge', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderChatView, attachChatEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/ChatView.ts'),
    ]);

    const conv: Conversation = {
      id: '11111111-1111-4111-8111-111111111111',
      requestId: '22222222-2222-4222-8222-222222222222',
      petId: 'pet-chat-1',
      petName: 'بندق',
      petPhoto: '',
      petType: 'mating',
      otherUserId: 'user-other-1',
      otherUserName: 'سارة',
      otherUserAvatar: '',
      lastMessage: 'مرحبا',
      lastMessageTime: 'الآن',
      unreadCount: 0,
      ownerPrivacy: 'private',
      messages: [
        {
          id: 'msg-sys-1',
          conversationId: '11111111-1111-4111-8111-111111111111',
          senderId: 'system',
          senderName: 'Meow',
          text: 'اتوافق على طلب التواصل — تقدروا تتكلموا وتنسّقوا بأمان 🐾',
          timestamp: 'الآن',
          isFromUser: false,
        },
      ],
    };

    (state as any).conversations = [conv];
    state.setActiveConversationId(conv.id);

    const host = document.createElement('div');
    host.innerHTML = renderChatView();
    document.body.appendChild(host);
    attachChatEvents();

    const stickersToggle = document.getElementById('chat-stickers-btn');
    stickersToggle?.click();

    const drawer = document.getElementById('chat-stickers-drawer');
    expect(drawer).not.toBeNull();
    expect(drawer?.classList.contains('hidden')).toBe(false);
    expect(drawer?.textContent).toContain('قريبًا');
    expect(drawer?.textContent).not.toContain('نعمل على تجهيز مكتبة ملصقات');
    expect(drawer?.textContent).not.toContain('الملصقات قريبًا ✨');
  });

  it('Item 7: Chat approval privacy notice is placed inside scrollable #chat-messages-container above #chat-messages-list', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderChatView }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/ChatView.ts'),
    ]);

    const conv: Conversation = {
      id: '11111111-1111-4111-8111-111111111112',
      requestId: '22222222-2222-4222-8222-222222222223',
      petId: 'pet-chat-2',
      petName: 'كوكي',
      petPhoto: '',
      petType: 'adoption',
      otherUserId: 'user-other-2',
      otherUserName: 'منى',
      otherUserAvatar: '',
      lastMessage: 'مرحبا',
      lastMessageTime: 'الآن',
      unreadCount: 0,
      ownerPrivacy: 'public',
      messages: [
        {
          id: 'msg-sys-approve',
          conversationId: '11111111-1111-4111-8111-111111111112',
          senderId: 'system',
          senderName: 'Meow',
          text: 'اتوافق على طلب التواصل — تقدروا تتكلموا وتنسّقوا بأمان 🐾',
          timestamp: 'الآن',
          isFromUser: false,
        },
        {
          id: 'msg-user-1',
          conversationId: '11111111-1111-4111-8111-111111111112',
          senderId: 'user-me',
          senderName: 'أنت',
          text: 'أهلا بك',
          timestamp: 'الآن',
          isFromUser: true,
        },
      ],
    };

    (state as any).conversations = [conv];
    state.setActiveConversationId(conv.id);

    const wrapper = document.createElement('div');
    wrapper.innerHTML = renderChatView();

    const roomBody = wrapper.querySelector('#chat-room-body');
    const scrollContainer = wrapper.querySelector('#chat-messages-container');
    const notice = wrapper.querySelector('#chat-pinned-privacy-notice');
    const messagesList = wrapper.querySelector('#chat-messages-list');

    expect(roomBody).not.toBeNull();
    expect(roomBody?.getAttribute('style')).toContain('/assets/chat-wallpaper.jpg');
    expect(scrollContainer).not.toBeNull();
    expect(roomBody?.contains(scrollContainer!)).toBe(true);
    expect(notice).not.toBeNull();
    expect(messagesList).not.toBeNull();
    expect(scrollContainer?.contains(notice!)).toBe(true);
    expect(messagesList?.contains(notice!)).toBe(false);
    expect(notice?.className).not.toContain('shrink-0');
  });

  it('Item 3: softDeleteMessageInSupabase verifies updated row and surfaces clear errors on 0 rows or missing schema/trigger', async () => {
    const maybeSingleMock = vi.fn();
    const selectMock = vi.fn(() => ({ maybeSingle: maybeSingleMock }));
    const eqSenderMock = vi.fn(() => ({ select: selectMock }));
    const eqIdMock = vi.fn(() => ({ eq: eqSenderMock }));
    const updateMock = vi.fn(() => ({ eq: eqIdMock }));

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        from: () => ({ update: updateMock }),
      }),
    }));

    const { softDeleteMessageInSupabase } = await import(
      '../src/services/supabaseChatService.ts'
    );

    const msgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    maybeSingleMock.mockResolvedValueOnce({ data: null, error: null });
    const zeroRowsRes = await softDeleteMessageInSupabase(msgId, userId);
    expect(zeroRowsRes.success).toBe(false);
    expect(zeroRowsRes.errorMessage).toContain('لم يتم تأكيد مسح الرسالة');

    maybeSingleMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'Messages are immutable except status updates' },
    });
    const immutErrRes = await softDeleteMessageInSupabase(msgId, userId);
    expect(immutErrRes.success).toBe(false);
    expect(immutErrRes.errorMessage).toContain('migration 003');

    maybeSingleMock.mockResolvedValueOnce({
      data: { id: msgId, deleted_at: '2026-12-02T10:00:00.000Z' },
      error: null,
    });
    const okRes = await softDeleteMessageInSupabase(msgId, userId);
    expect(okRes.success).toBe(true);
    expect(okRes.deletedAt).toBe('2026-12-02T10:00:00.000Z');
  });

  it('Item 3: state.softDeleteMessage does not mark local message deleted if server rejects', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        auth: {
          getSession: async () => ({ data: { session: null }, error: null }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
        },
        from: () => ({
          update: () => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => ({
                    data: null,
                    error: { code: '42501', message: 'row-level security violation' },
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    }));

    const { state } = await import('../src/state.ts');
    const userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const convId = '11111111-1111-4111-8111-111111111113';
    const msgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab';

    (state as any).supabaseSession = { user: { id: userId } };
    (state as any).supabaseAuthUserId = userId;
    (state as any).user = { ...(state as any).user, id: userId };
    (state as any).conversations = [
      {
        id: convId,
        requestId: '22222222-2222-4222-8222-222222222224',
        petId: 'pet-1',
        petName: 'بندق',
        petPhoto: '',
        petType: 'mating',
        otherUserId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        otherUserName: 'كريم',
        otherUserAvatar: '',
        lastMessage: 'رسالة أصلية',
        lastMessageTime: 'الآن',
        unreadCount: 0,
        messages: [
          {
            id: msgId,
            senderId: userId,
            senderName: 'أنت',
            text: 'رسالة أصلية',
            timestamp: 'الآن',
            isFromUser: true,
            localStatus: 'sent',
          },
        ],
      },
    ];

    const res = await state.softDeleteMessage(convId, msgId);
    expect(res.success).toBe(false);
    const msg = state.getConversations().find((c) => c.id === convId)?.messages[0];
    expect(msg?.deletedAt).toBeUndefined();
    expect(msg?.text).toBe('رسالة أصلية');
  });

  it('Item 5: User can update custom profile avatar independently of Google and restore Google avatar with rollback on error', async () => {
    const saveBundleMock = vi.fn(async (profile: any) => ({
      success: true,
      bundle: {
        exists: true,
        profile,
        role: 'user',
        onboardingDone: true,
        adviceDismissed: true,
        isDeleted: false,
        rawProfile: { avatar_url: profile.avatar },
        rawPrivateDetails: null,
      },
    }));

    const uploadedAvatarUrl =
      'https://example.supabase.co/storage/v1/object/public/avatars/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/avatar.jpg';

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        storage: {
          from: () => ({
            upload: vi.fn().mockResolvedValue({ error: null }),
            getPublicUrl: vi.fn(() => ({ data: { publicUrl: uploadedAvatarUrl } })),
          }),
        },
      }),
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(async () => {}),
      fetchSupabaseUserAccountBundle: vi.fn(),
      getCurrentSupabaseSession: vi.fn(async () => ({ configured: true, session: null, user: null, isPasswordRecovery: false })),
      handleSupabaseAuthCallbackUrl: vi.fn(),
      isSupabaseAuthCallbackUrl: () => false,
      isSupabasePasswordRecoveryActive: () => false,
      saveSupabaseUserAccountBundle: saveBundleMock,
      signOutFromSupabase: vi.fn(async () => ({ success: true })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
    }));

    const { state } = await import('../src/state.ts');
    const userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const googleAvatar = 'https://lh3.googleusercontent.com/a/original-google-avatar';
    const customAvatar = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2w==';

    (state as any).supabaseSession = {
      user: {
        id: userId,
        email: 'owner@example.com',
        user_metadata: { avatar_url: googleAvatar },
      },
    };
    (state as any).supabaseAuthUserId = userId;
    (state as any).onboardingStep = 'completed';
    (state as any).user = {
      ...(state as any).user,
      id: userId,
      name: 'ياسمين',
      email: 'owner@example.com',
      phone: '01012345678',
      city: 'القاهرة',
      avatar: googleAvatar,
    };
    (state as any).userPets = [makePet({ id: 'pet-owned-1', ownerId: userId, ownerAvatar: googleAvatar })];

    const customRes = await state.updateUserProfileAvatar(customAvatar);
    expect(customRes.success).toBe(true);
    expect(state.getUser().avatar).toBe(uploadedAvatarUrl);
    expect(state.getUserPets()[0].ownerAvatar).toBe(uploadedAvatarUrl);
    expect(saveBundleMock).toHaveBeenCalledTimes(1);

    saveBundleMock.mockResolvedValueOnce({
      success: false,
      bundle: null,
      errorMessage: 'فشل الحفظ مؤقتاً',
    } as any);
    const failedRes = await state.updateUserProfileAvatar('data:image/jpeg;base64,BAD');
    expect(failedRes.success).toBe(false);
    expect(state.getUser().avatar).toBe(uploadedAvatarUrl);

    const restoreRes = await state.restoreGoogleProfileAvatar();
    expect(restoreRes.success).toBe(true);
    expect(state.getUser().avatar).toBe(googleAvatar);
    expect(state.getUserPets()[0].ownerAvatar).toBe(googleAvatar);

    // Also verify Avatar Editor modal opens from ProfileView and displays Google restore option when custom avatar differs
    await state.updateUserProfileAvatar(customAvatar);
    const { renderProfileView, attachProfileEvents, renderProfileSubModalsHtml } = await import(
      '../src/ui/views/ProfileView.ts'
    );
    const profHost = document.createElement('div');
    profHost.innerHTML = renderProfileView();
    document.body.appendChild(profHost);
    attachProfileEvents();

    const openAvatarBtn = document.getElementById('open-avatar-editor-btn');
    expect(openAvatarBtn).not.toBeNull();
    openAvatarBtn?.click();

    const modalHost = document.createElement('div');
    modalHost.innerHTML = renderProfileSubModalsHtml();
    expect(modalHost.querySelector('#avatar-editor-backdrop')).not.toBeNull();
    expect(modalHost.querySelector('#pick-profile-avatar-btn')).not.toBeNull();
    expect(modalHost.querySelector('#restore-google-avatar-btn')).not.toBeNull();
  });

  it('Item 6: MatingView and AdoptionView show loading state during initial hydration and retry error on failure instead of premature empty state', async () => {
    const hydrateControl: { resolve?: (val: unknown) => void } = {};
    const hydrateMock = vi.fn(
      () =>
        new Promise((resolve) => {
          hydrateControl.resolve = resolve;
        })
    );

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => null,
    }));
    vi.doMock('../src/services/supabaseDataService.ts', () => ({
      addCustomStickerInSupabase: vi.fn(),
      addHealthRecordInSupabase: vi.fn(),
      createContactRequestInSupabase: vi.fn(),
      createReportInSupabase: vi.fn(),
      deleteCustomStickerInSupabase: vi.fn(),
      dismissNotificationInSupabase: vi.fn(),
      hideConversationInSupabase: vi.fn(),
      hydrateSupabaseWorkspace: hydrateMock,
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
      buildMessageConversationFilterKey: vi.fn(
        (ids?: string[] | null) =>
          ids && ids.filter((id) => typeof id === 'string').sort().join(',')
      ),
      subscribeToSupabaseWorkspaceRealtime: vi.fn(() => () => {}),
      syncBlockInSupabase: vi.fn(),
      toggleSavedPetInSupabase: vi.fn(),
      upsertPetInSupabase: vi.fn(),
      withdrawContactRequestInSupabase: vi.fn(),
    }));

    const [{ state }, { renderMatingView }, { renderAdoptionView }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/MatingView.ts'),
      import('../src/ui/views/AdoptionView.ts'),
    ]);

    const userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    (state as any).supabaseSession = { user: { id: userId } };
    (state as any).supabaseAuthUserId = userId;
    (state as any).matingPets = [];
    (state as any).adoptionPets = [];

    const hydratePromise = (state as any).hydrateSupabaseWorkspaceForUser(userId);
    expect(renderMatingView()).toContain('mating-initial-loading-state');
    expect(renderMatingView()).not.toContain('لا توجد حيوانات صالحة للتزاوج');
    expect(renderAdoptionView()).toContain('adoption-initial-loading-state');
    expect(renderAdoptionView()).not.toContain('لا توجد حالات تبني مطابقة');

    hydrateControl.resolve?.({
      success: false,
      data: null,
      errorMessage: 'تعذر الوصول للخادم',
    });
    await hydratePromise;

    expect(renderMatingView()).toContain('mating-load-error-state');
    expect(renderMatingView()).toContain('retry-mating-load-btn');
    expect(renderAdoptionView()).toContain('adoption-load-error-state');
    expect(renderAdoptionView()).toContain('retry-adoption-load-btn');

    hydrateMock.mockResolvedValueOnce({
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
    });
    await state.retryWorkspaceHydration();

    expect(renderMatingView()).toContain('mating-empty-state');
    expect(renderAdoptionView()).toContain('adoption-empty-state');
  });

  it('Item 9: Three-dots context menu portals into body-level fixed overlay with viewport bounds clamping and closes cleanly', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { renderThreeDotsMenu, attachThreeDotsMenuEvents, closeAllThreeDotsDropdowns } =
      await import('../src/ui/components/BlockMenu.ts');

    const card = document.createElement('div');
    card.className = 'conversation-item-card meow-card-enter';
    card.innerHTML = renderThreeDotsMenu({
      userId: 'user-99',
      userName: 'محمود',
      conversationId: 'conv-99',
      showPinActions: true,
      showDeleteConversation: true,
      reportTargetType: 'chat',
    });
    document.body.appendChild(card);

    attachThreeDotsMenuEvents(card);

    const btn = card.querySelector('.meow-more-btn') as HTMLButtonElement;
    btn.getBoundingClientRect = () =>
      ({
        top: 680,
        bottom: 716,
        left: 16,
        right: 52,
        width: 36,
        height: 36,
        x: 16,
        y: 680,
        toJSON: () => {},
      }) as DOMRect;

    btn.click();

    const portal = document.getElementById('meow-floating-menu-portal');
    const portaledDropdown = portal?.querySelector('.meow-more-dropdown') as HTMLElement | null;
    expect(portal).not.toBeNull();
    expect(portaledDropdown).not.toBeNull();
    expect(portaledDropdown?.classList.contains('hidden')).toBe(false);
    expect(portaledDropdown?.style.position).toBe('fixed');
    expect(parseInt(portaledDropdown?.style.top || '0', 10)).toBeLessThan(680);
    expect(card.classList.contains('meow-menu-elevated-card')).toBe(true);

    closeAllThreeDotsDropdowns();
    expect(card.querySelector('.meow-more-dropdown')).not.toBeNull();
    expect(card.querySelector('.meow-more-dropdown')?.classList.contains('hidden')).toBe(true);
    expect(card.classList.contains('meow-menu-elevated-card')).toBe(false);
  });

  it('Items 4, 8 & 10: Profile settings includes gated deletion notice, Header compacts top spacing, and Mating/Adoption/Saved cards unify heights', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [
      { state },
      { renderHeader, setViewMode },
      { renderMatingView },
      { renderAdoptionView },
      { renderSavedPetsView },
      { renderProfileDrawerHtml, attachProfileDrawerEvents, renderProfileSubModalsHtml, attachProfileSubModalEvents },
    ] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/components/Header.ts'),
      import('../src/ui/views/MatingView.ts'),
      import('../src/ui/views/AdoptionView.ts'),
      import('../src/ui/views/SavedPetsView.ts'),
      import('../src/ui/views/ProfileView.ts'),
    ]);

    setViewMode('grid');
    const headerWrap = document.createElement('div');
    headerWrap.innerHTML = renderHeader();
    expect(headerWrap.querySelector('#header-logo-container')?.className).toContain('-my-1');
    expect(headerWrap.querySelector('#header-logo-img')?.className).toContain('h-[70px]');

    const matingPet = makePet({ id: 'card-m-1', status: 'mating' });
    const adoptionSingle = makePet({ id: 'card-a-1', status: 'adoption', adoptionType: 'individual' });
    const adoptionGroup = makePet({
      id: 'card-a-2',
      status: 'adoption',
      adoptionType: 'group',
      name: 'عائلة قطط كبيرة جداً ذات وصف طويل لا يجب أن يمدد ارتفاع البطاقة',
      groupMembers: [
        {
          petId: 'gm-1',
          name: 'لولي',
          species: 'cat',
          breed: 'شيرازي',
          ageYears: 1,
          ageMonths: 0,
          color: 'أبيض',
          gender: 'female',
          vaccinationStatus: 'fully_vaccinated',
          personality: [],
          healthNotes: '',
          individualPhotos: ['https://example.com/c1.jpg'],
        },
        {
          petId: 'gm-2',
          name: 'مشمش',
          species: 'cat',
          breed: 'بلدي',
          ageYears: 0,
          ageMonths: 6,
          color: 'مشمشي',
          gender: 'male',
          vaccinationStatus: 'fully_vaccinated',
          personality: [],
          healthNotes: '',
          individualPhotos: ['https://example.com/c2.jpg'],
        },
      ],
    });

    (state as any).matingPets = [matingPet];
    (state as any).adoptionPets = [adoptionSingle, adoptionGroup];
    (state as any).savedPetIds = new Set([matingPet.id, adoptionSingle.id, adoptionGroup.id]);

    const matingDoc = document.createElement('div');
    matingDoc.innerHTML = renderMatingView();
    const adoptionDoc = document.createElement('div');
    adoptionDoc.innerHTML = renderAdoptionView();

    state.openSavedPetsView('mating');
    const savedMatingDoc = document.createElement('div');
    savedMatingDoc.innerHTML = renderSavedPetsView();

    state.openSavedPetsView('adoption');
    const savedAdoptionDoc = document.createElement('div');
    savedAdoptionDoc.innerHTML = renderSavedPetsView();

    const matingImgBox = matingDoc.querySelector('.pet-card > div:first-child');
    const adoptionSingleImgBox = adoptionDoc.querySelectorAll('.pet-card > div:first-child')[1];
    const adoptionGroupImgBox = adoptionDoc.querySelectorAll('.pet-card > div:first-child')[0];
    const savedMatingImgBox = savedMatingDoc.querySelector('.saved-pet-card > div:first-child');
    const savedAdoptionImgBox = savedAdoptionDoc.querySelector('.saved-pet-card > div:first-child');

    expect(matingImgBox?.className).toContain('h-44');
    expect(adoptionSingleImgBox?.className).toContain('h-44');
    expect(adoptionGroupImgBox?.className).toContain('h-44');
    expect(savedMatingImgBox?.className).toContain('h-44');
    expect(savedMatingImgBox?.className).not.toContain('aspect-[4/4.2]');
    expect(savedAdoptionImgBox?.className).toContain('h-44');
    expect(savedAdoptionImgBox?.className).not.toContain('aspect-[4/4.2]');

    expect(matingDoc.querySelector('.pet-card')?.className).toContain('h-full');
    expect(adoptionDoc.querySelectorAll('.pet-card')[0]?.className).toContain('h-full');
    expect(savedMatingDoc.querySelector('.saved-pet-card')?.className).toContain('h-full');
    expect(savedAdoptionDoc.querySelector('.saved-pet-card')?.className).toContain('h-full');
    expect(adoptionDoc.innerHTML).not.toContain('line-clamp-2');
    expect(savedAdoptionDoc.innerHTML).not.toContain('line-clamp-2');

    state.setSettingsOpen(true);
    const drawerHost = document.createElement('div');
    drawerHost.innerHTML = renderProfileDrawerHtml(false);
    document.body.appendChild(drawerHost);
    attachProfileDrawerEvents();

    const settingsBtn = document.getElementById('drawer-account-settings-btn');
    expect(settingsBtn).not.toBeNull();
    settingsBtn?.click();

    const subHost = document.createElement('div');
    subHost.innerHTML = renderProfileSubModalsHtml();
    document.body.appendChild(subHost);
    attachProfileSubModalEvents();

    expect(subHost.textContent).toContain('إعدادات الحساب');
    const drawerDeleteBtn = document.getElementById(
      'drawer-delete-account-coming-soon-btn'
    ) as HTMLButtonElement | null;
    const settingsComingSoonBtn = document.getElementById(
      'settings-delete-account-coming-soon-btn'
    ) as HTMLButtonElement | null;
    const openDeleteModalBtn = document.getElementById(
      'open-delete-account-modal-btn'
    ) as HTMLButtonElement | null;

    expect(drawerDeleteBtn).toBeNull();
    expect(settingsComingSoonBtn).toBeNull();
    expect(document.getElementById('drawer-admin-moderation-btn')).toBeNull();

    expect(openDeleteModalBtn).not.toBeNull();
    expect(openDeleteModalBtn?.disabled).toBe(false);
    expect(openDeleteModalBtn?.textContent).toContain('حذف الحساب نهائيًا');
    expect(openDeleteModalBtn?.textContent).toContain('OTP');

    expect(document.getElementById('delete-account-confirm-backdrop')).toBeNull();

    openDeleteModalBtn?.click();
    subHost.innerHTML = renderProfileSubModalsHtml();
    attachProfileSubModalEvents();

    expect(document.getElementById('delete-account-confirm-backdrop')).not.toBeNull();
    expect(document.getElementById('send-delete-account-otp-btn')).not.toBeNull();
    expect(document.getElementById('delete-account-otp-input')).not.toBeNull();
    expect(document.getElementById('delete-account-ack-checkbox')).not.toBeNull();
    const confirmDeleteBtn = document.getElementById(
      'confirm-delete-account-btn'
    ) as HTMLButtonElement | null;
    expect(confirmDeleteBtn).not.toBeNull();
    expect(confirmDeleteBtn?.disabled).toBe(true);
  });

  it('Storage guard: uploadPetPhotosToStorage and uploadImageOrPassThrough reject inline base64 fallback with clear errors, and DB helpers refuse un-uploaded data URLs', async () => {
    const uploadMock = vi.fn();
    const getPublicUrlMock = vi.fn(() => ({
      data: { publicUrl: 'https://cdn.example.com/storage/v1/object/public/pet-photos/u1/p1.jpg' },
    }));
    const upsertMock = vi.fn();
    const insertMock = vi.fn();

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        from: () => ({
          upsert: upsertMock,
          insert: insertMock,
        }),
        storage: {
          from: () => ({
            upload: uploadMock,
            getPublicUrl: getPublicUrlMock,
          }),
        },
      }),
    }));

    const [
      { uploadPetPhotosToStorage, uploadImageOrPassThrough, AVATARS_BUCKET },
      { upsertPetInSupabase },
      { sendExtendedChatMessageInSupabase },
    ] = await Promise.all([
      import('../src/services/supabaseStorageService.ts'),
      import('../src/services/supabaseDataService.ts'),
      import('../src/services/supabaseChatService.ts'),
    ]);

    const sampleDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/';
    const uid = '11111111-1111-4111-8111-111111111111';
    const petId = '22222222-2222-4222-8222-222222222222';
    const convId = '33333333-3333-4333-8333-333333333333';

    // Case 1: Bucket not found -> clear error returned, user draft photos preserved, no silent base64 save
    uploadMock.mockResolvedValueOnce({
      error: { message: 'Bucket not found', statusCode: '404' },
    });
    const missingBucketRes = await uploadPetPhotosToStorage([sampleDataUrl], uid, petId);
    expect(missingBucketRes.errorMessage).toContain('pet-photos');
    expect(missingBucketRes.urls).toEqual([sampleDataUrl]);

    // Case 2: Storage RLS policy denied on avatars -> uploaded=false, url='', clear error
    uploadMock.mockResolvedValueOnce({
      error: { message: 'new row violates row-level security policy', statusCode: '403' },
    });
    const rlsRes = await uploadImageOrPassThrough({
      bucket: AVATARS_BUCKET,
      userId: uid,
      source: sampleDataUrl,
    });
    expect(rlsRes.uploaded).toBe(false);
    expect(rlsRes.url).toBe('');
    expect(rlsRes.errorMessage).toContain('avatars');

    // Case 3: DB layers refuse inline data: URLs even if called directly
    const petDbReject = await upsertPetInSupabase(
      makePet({ id: petId, ownerId: uid, photos: [sampleDataUrl] }),
      uid
    );
    expect(petDbReject.success).toBe(false);
    expect(petDbReject.errorMessage).toContain('مخزن الملفات');
    expect(upsertMock).not.toHaveBeenCalled();

    const chatDbReject = await sendExtendedChatMessageInSupabase({
      conversationId: convId,
      senderId: uid,
      message: {
        id: '44444444-4444-4444-8444-444444444444',
        conversationId: convId,
        senderId: uid,
        senderName: 'أحمد',
        type: 'image',
        fileUrl: sampleDataUrl,
        timestamp: 'الآن',
        isFromUser: true,
        status: 'sent',
      },
    });
    expect(chatDbReject.success).toBe(false);
    expect(chatDbReject.errorMessage).toContain('مخزن الملفات');
    expect(insertMock).not.toHaveBeenCalled();

    // Case 4: Bucket provisioned -> returns Storage publicUrl
    uploadMock.mockResolvedValueOnce({ error: null });
    const uploadedRes = await uploadPetPhotosToStorage([sampleDataUrl], uid, petId);
    expect(uploadedRes.errorMessage).toBeUndefined();
    expect(uploadedRes.urls).toEqual([
      'https://cdn.example.com/storage/v1/object/public/pet-photos/u1/p1.jpg',
    ]);
  });

  it('PetDetailModal renders refined owner card with small circular avatar, full unwrapped owner name, zero duplicate location, and preserved phone/privacy links', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderPetDetailModal }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/modals/PetDetailModal.ts'),
    ]);

    const longOwnerName = 'عبد الرحمن محمد إبراهيم عبد الله الإسكندراني الشافعي';
    const pet = makePet({
      id: 'pet-owner-avatar-test',
      ownerId: 'owner-avatar-1',
      ownerName: longOwnerName,
      ownerAvatar: 'https://example.com/owner-pic.jpg',
      ownerPhone: '01099887766',
      governorate: 'القاهرة',
      city: 'مدينة نصر',
    });

    const wrap = document.createElement('div');
    wrap.innerHTML = renderPetDetailModal(pet);

    const ownerCard = wrap.querySelector('#pet-detail-owner-card') as HTMLElement | null;
    expect(ownerCard).not.toBeNull();
    expect(ownerCard?.textContent).toContain(longOwnerName);
    expect(ownerCard?.textContent).not.toContain('مدينة نصر');
    expect(ownerCard?.textContent).not.toContain('القاهرة');

    const ownerNameEl = wrap.querySelector('#pet-detail-owner-name') as HTMLElement | null;
    expect(ownerNameEl).not.toBeNull();
    expect(ownerNameEl?.className).not.toContain('truncate');
    expect(ownerNameEl?.className).toContain('whitespace-normal');
    expect(ownerNameEl?.className).toContain('break-words');

    const ownerAvatarImg = wrap.querySelector('#pet-detail-owner-avatar') as HTMLImageElement | null;
    expect(ownerAvatarImg).not.toBeNull();
    expect(ownerAvatarImg?.getAttribute('src')).toBe('https://example.com/owner-pic.jpg');
    expect(ownerAvatarImg?.className).toContain('w-10');
    expect(ownerAvatarImg?.className).toContain('h-10');
    expect(ownerAvatarImg?.className).toContain('rounded-full');
    expect(ownerAvatarImg?.parentElement?.textContent).toContain(longOwnerName);

    // Location still appears in main pet profile header
    expect(wrap.textContent).toContain('مدينة نصر');

    // Verify phone link preserves functionality when revealed
    vi.spyOn(state, 'canRevealPetPhone').mockReturnValueOnce(true);
    const wrapWithPhone = document.createElement('div');
    wrapWithPhone.innerHTML = renderPetDetailModal(pet);
    const phoneLink = wrapWithPhone.querySelector('#pet-detail-owner-phone-link') as HTMLAnchorElement | null;
    expect(phoneLink).not.toBeNull();
    expect(phoneLink?.getAttribute('href')).toBe('tel:01099887766');
  });
});
