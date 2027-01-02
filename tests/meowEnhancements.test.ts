import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation, Pet } from '../src/types.ts';

const flushMicrotasks = async (rounds = 8) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

function makePet(overrides: Partial<Pet> = {}): Pet {
  return {
    id: overrides.id ?? 'pet-other-1',
    ownerId: overrides.ownerId ?? 'owner-other-1',
    ownerName: overrides.ownerName ?? 'كريم محمد',
    ownerAvatar: overrides.ownerAvatar ?? '',
    ownerPrivacy: overrides.ownerPrivacy ?? 'private',
    ownerShowPhone: overrides.ownerShowPhone ?? false,
    name: overrides.name ?? 'لوزة',
    species: overrides.species ?? 'cat',
    breed: overrides.breed ?? 'شيرازي',
    ageYears: overrides.ageYears ?? 1,
    ageMonths: overrides.ageMonths ?? 6,
    gender: overrides.gender ?? 'female',
    status: overrides.status ?? 'mating',
    photos: overrides.photos ?? ['https://example.com/cat.jpg'],
    vaccinationStatus: overrides.vaccinationStatus ?? 'fully_vaccinated',
    personality: overrides.personality ?? ['لطيفة', 'هادئة'],
    governorate: overrides.governorate ?? 'القاهرة',
    city: overrides.city ?? 'مدينة نصر',
    color: overrides.color ?? 'أبيض',
    createdAt: overrides.createdAt ?? '2026-10-01T10:00:00.000Z',
    ...overrides,
  } as unknown as Pet;
}

describe('Meow UX/UI, Realtime Chat, Mating, Saved Pets, and OTA Enhancements', () => {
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
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseAuthService.ts');
    vi.doUnmock('../src/services/supabaseDataService.ts');
    vi.doUnmock('../src/services/supabaseChatService.ts');
  });

  it('1. OTA checkForUpdates treats 404 manifests as up_to_date and shows Arabic feedback without error', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({}),
    }));
    vi.stubGlobal('fetch', fetchMock);
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { checkForUpdates } = await import('../src/services/updateService.ts');
    const directRes = await checkForUpdates({
      baseUrl: 'https://updates.example.com',
      channel: 'production',
      currentNativeVersion: '1.2.0',
      currentBuildNumber: 2,
      currentBundleVersion: '1.2.0',
    });

    expect(directRes.configured).toBe(true);
    expect(directRes.status).toBe('up_to_date');
    expect(directRes.errorMessage).toBeUndefined();

    // Also verify through state.checkForAppUpdates(true)
    const { state } = await import('../src/state.ts');
    // Stub Vite/env base url via checkForUpdates mock only for default url fallback if empty
    const stateRes = await state.checkForAppUpdates(true);
    expect(state.getUpdateState().feedback?.message).toBe('مفيش تحديثات جديدة حاليًا');
    expect(stateRes.errorMessage).toBeUndefined();
  });

  it('2. Excludes accepted requests from pending lists, sends داااوووووود once on mating approval, and blocks incompatible mating targets', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { state, AUTO_MATING_GREETING_TEXT } = await import('../src/state.ts');
    state.resetSplashState();
    await vi.advanceTimersByTimeAsync(2000);
    state.setOwnerDetailsCompleted('أحمد', 'القاهرة', '01012345678', 'male', 'القاهرة');

    const myMaleCat = state.savePet({
      id: 'my-cat-1',
      name: 'مشمش',
      species: 'cat',
      breed: 'شيرازي',
      gender: 'male',
      status: 'mating',
      ageYears: 2,
      ageMonths: 0,
      color: 'برتقالي',
      photos: ['https://example.com/mycat.jpg'],
      vaccinationStatus: 'fully_vaccinated',
      personality: ['هادي'],
    });

    const compatibleFemaleCat = makePet({
      id: 'compat-cat',
      ownerId: 'owner-sara',
      ownerName: 'سارة',
      species: 'cat',
      gender: 'female',
      status: 'mating',
    });
    const incompatibleDog = makePet({
      id: 'dog-target',
      ownerId: 'owner-ali',
      ownerName: 'علي',
      name: 'روكي',
      species: 'dog',
      gender: 'female',
      status: 'mating',
    });
    const incompatibleMaleCat = makePet({
      id: 'male-cat-target',
      ownerId: 'owner-mona',
      ownerName: 'منى',
      name: 'بندق',
      species: 'cat',
      gender: 'male',
      status: 'mating',
    });

    // Inject discovery pets & enable recommended match for user's male cat
    (state as unknown as { matingPets: Pet[] }).matingPets = [
      compatibleFemaleCat,
      incompatibleDog,
      incompatibleMaleCat,
    ];
    state.setMatingRecommendedMode(true, myMaleCat.id);
    const filteredMating = state.getFilteredMatingPets();
    expect(filteredMating.map((p) => p.id)).toEqual(['compat-cat']);

    // Outgoing request lifecycle + incoming mating approval sending AUTO_MATING_GREETING_TEXT once
    const outgoingReq = state.sendContactRequest(compatibleFemaleCat, 'ممكن تزاوج؟', myMaleCat.id);
    expect(state.getOutgoingContactRequests().some((r) => r.id === outgoingReq.id)).toBe(true);
    outgoingReq.status = 'accepted';
    expect(state.getOutgoingContactRequests().some((r) => r.id === outgoingReq.id)).toBe(false);

    // Incoming mating request from Sara
    const incomingReqId = 'req-incoming-mating-1';
    const internalRequests = (
      state as unknown as { contactRequests: ReturnType<typeof state.getContactRequests> }
    ).contactRequests;
    internalRequests.unshift({
      id: incomingReqId,
      senderId: 'owner-sara',
      senderName: 'سارة',
      senderAvatar: '',
      senderPetId: compatibleFemaleCat.id,
      senderPetName: compatibleFemaleCat.name,
      senderPet: compatibleFemaleCat,
      receiverOwnerId: state.getUser().id,
      receiverPetId: myMaleCat.id,
      receiverPetName: myMaleCat.name,
      receiverPet: myMaleCat,
      message: 'أهلاً، حابين ننسق تزاوج لمشمش',
      type: 'mating',
      status: 'pending',
      isWithdrawn: false,
      timestamp: 'الآن',
    });

    expect(state.getIncomingContactRequests().some((r) => r.id === incomingReqId)).toBe(true);
    state.approveContactRequest(incomingReqId);
    await flushMicrotasks();

    // Accepted request is removed from pending incoming list
    expect(state.getIncomingContactRequests().some((r) => r.id === incomingReqId)).toBe(false);

    const conv = state.getActiveConversation();
    expect(conv).not.toBeNull();
    const greetingMsgs = conv!.messages.filter(
      (m) => (m.text || '').trim() === AUTO_MATING_GREETING_TEXT
    );
    expect(greetingMsgs).toHaveLength(1);
    expect(AUTO_MATING_GREETING_TEXT).toBe('داااوووووود');
    expect(greetingMsgs[0].text).toBe('داااوووووود');
    expect([...(greetingMsgs[0].text || '')]).toEqual([
      'د',
      'ا',
      'ا',
      'ا',
      'و',
      'و',
      'و',
      'و',
      'و',
      'و',
      'د',
    ]);

    // Calling celebration/greeting logic again will NOT duplicate داااوووووود
    expect(state.triggerMatingCelebrationIfNeeded(conv!)).toBe(false);
    expect(
      conv!.messages.filter((m) => (m.text || '').trim() === AUTO_MATING_GREETING_TEXT)
    ).toHaveLength(1);
  });

  it('3. PetDetailModal removes top individual status badge and renders exact CTAs per relationship state', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderPetDetailModal }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/modals/PetDetailModal.ts'),
    ]);

    const otherPet = makePet({ id: 'rel-pet-1', ownerId: 'owner-rel-1', status: 'mating' });

    // a) none -> #modal-open-confirmation-btn + no top status pill ("متاح للتزاوج" not present inside profile details)
    const noneHtml = renderPetDetailModal(otherPet);
    expect(noneHtml).toContain('id="modal-open-confirmation-btn"');
    expect(noneHtml).toContain('bg-transparent');
    expect(noneHtml).not.toContain('متاح للتزاوج ❤️');

    // b) owner -> no request CTA button
    const ownPet = makePet({ id: 'rel-own-pet', ownerId: state.getUser().id, status: 'adoption' });
    const ownerHtml = renderPetDetailModal(ownPet);
    expect(ownerHtml).not.toContain('id="modal-open-confirmation-btn"');
    expect(ownerHtml).toContain('هذا الأليف مسجل ضمن حسابك الشخصي');

    // c) outgoing_pending -> #modal-withdraw-request-btn
    const outReq = state.sendContactRequest(otherPet, 'مرحبا');
    const outHtml = renderPetDetailModal(otherPet);
    expect(outHtml).toContain('id="modal-withdraw-request-btn"');

    // d) incoming_pending -> #modal-approve-request-btn + #modal-reject-request-btn
    state.withdrawContactRequest(outReq.id);
    (
      state as unknown as { contactRequests: ReturnType<typeof state.getContactRequests> }
    ).contactRequests.unshift({
      id: 'incoming-rel-req',
      senderId: 'owner-rel-1',
      senderName: 'كريم محمد',
      senderAvatar: '',
      receiverOwnerId: state.getUser().id,
      receiverPetId: otherPet.id,
      receiverPetName: otherPet.name,
      receiverPet: otherPet,
      message: 'حابب أتواصل',
      type: 'mating',
      status: 'pending',
      isWithdrawn: false,
      timestamp: 'الآن',
    });
    const incomingHtml = renderPetDetailModal(otherPet);
    expect(incomingHtml).toContain('id="modal-approve-request-btn"');
    expect(incomingHtml).toContain('id="modal-reject-request-btn"');

    // e) accepted -> #modal-open-chat-btn
    state.approveContactRequest('incoming-rel-req');
    await flushMicrotasks();
    const acceptedHtml = renderPetDetailModal(otherPet);
    expect(acceptedHtml).toContain('id="modal-open-chat-btn"');
  });

  it('4. ProfileView pet status toggle sets pending confirmation and shouldHideTabBar hides bar during modals & active chat', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderProfileView, attachProfileEvents }, { shouldHideTabBar }] =
      await Promise.all([
        import('../src/state.ts'),
        import('../src/ui/views/ProfileView.ts'),
        import('../src/ui/components/TabBar.ts'),
      ]);

    const myPet = state.savePet({
      id: 'profile-pet-1',
      name: 'بندق',
      species: 'cat',
      breed: 'بلدي',
      gender: 'male',
      status: 'mating',
      ageYears: 1,
      ageMonths: 2,
      color: 'أسود',
      photos: ['https://example.com/cat.jpg'],
      vaccinationStatus: 'fully_vaccinated',
      personality: ['ودود'],
    });

    state.setCurrentTab('profile');
    expect(shouldHideTabBar()).toBe(false);

    document.body.innerHTML = renderProfileView();
    attachProfileEvents();

    const toggleBtn = document.querySelector<HTMLButtonElement>(
      `.pet-status-toggle-btn[data-pet-id="${myPet.id}"][data-target-status="not_available"]`
    );
    expect(toggleBtn).not.toBeNull();
    toggleBtn!.click();

    expect(state.getPendingStatusChange()?.pet.id).toBe(myPet.id);
    expect(state.getPendingStatusChange()?.targetStatus).toBe('not_available');
    expect(shouldHideTabBar()).toBe(true);

    state.cancelPetStatusChange();
    expect(shouldHideTabBar()).toBe(false);

    // Active chat room hides bottom TabBar
    const conv: Conversation = {
      id: 'conv-tabbar-hide',
      requestId: 'req-tabbar-hide',
      otherUserId: 'u2',
      otherUserName: 'منى',
      otherUserAvatar: '',
      petId: 'p2',
      petName: 'كوكو',
      petPhoto: '',
      petType: 'adoption',
      lastMessage: 'أهلاً',
      lastMessageTime: 'الآن',
      unreadCount: 0,
      ownerPrivacy: 'private',
      isPinned: false,
      messages: [],
    };
    (state as unknown as { conversations: Conversation[] }).conversations = [conv];
    state.setCurrentTab('chat');
    expect(shouldHideTabBar()).toBe(false);

    state.setActiveConversationId(conv.id);
    expect(shouldHideTabBar()).toBe(true);
  });

  it('5. AdoptionView removes redundant marketing strings, keeps clean title, and attachPullToRefresh renders containerless 3-dot loader', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ renderAdoptionView }, { attachPullToRefresh }] = await Promise.all([
      import('../src/ui/views/AdoptionView.ts'),
      import('../src/utils/touchGestures.ts'),
    ]);

    const html = renderAdoptionView();
    expect(html).toContain('امنح حيوانًا أليفًا بيتًا دافئًا ومستقرًا');
    expect(html).not.toContain('تبني رحيم وآمن');
    expect(html).not.toContain('بدون أي مقابل مالي 💛');
    expect(html).not.toContain('تصفح الحالات الفردية');
    expect(html).toContain('meow-floating-hearts');

    const root = document.createElement('div');
    document.body.appendChild(root);
    const onRefresh = vi.fn();
    attachPullToRefresh(root, { onRefresh });

    const touchStart = new Event('touchstart', { bubbles: true }) as TouchEvent;
    Object.defineProperty(touchStart, 'touches', { value: [{ clientX: 100, clientY: 20 }] });
    root.dispatchEvent(touchStart);

    const touchMove = new Event('touchmove', { bubbles: true, cancelable: true }) as TouchEvent;
    Object.defineProperty(touchMove, 'touches', { value: [{ clientX: 100, clientY: 160 }] });
    root.dispatchEvent(touchMove);

    const indicator = document.getElementById('meow-ptr-indicator')!;
    expect(indicator).not.toBeNull();
    expect(indicator.className).not.toContain('rounded-full');
    expect(indicator.className).not.toContain('bg-white');
    const dots = indicator.querySelector('.meow-ptr-dots');
    expect(dots).not.toBeNull();
    expect(dots!.querySelectorAll('span')).toHaveLength(3);
  });

  it('6. Zero-flash heart save & SavedPetsView in-place removal do not re-create feed or modal DOM', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderAdoptionView, attachAdoptionEvents }, { renderSavedPetsView, attachSavedPetsEvents }] =
      await Promise.all([
        import('../src/state.ts'),
        import('../src/ui/views/AdoptionView.ts'),
        import('../src/ui/views/SavedPetsView.ts'),
      ]);

    const adoptPet = makePet({
      id: 'adopt-zero-flash-1',
      ownerId: 'owner-adopt-1',
      name: 'كراميل',
      status: 'adoption',
      adoptionType: 'individual',
    });
    (state as unknown as { adoptionPets: Pet[] }).adoptionPets = [adoptPet];

    document.body.innerHTML = `<div id="drawer-saved-pets-btn"><span class="rounded-full">${state.getSavedCount()}</span></div>${renderAdoptionView()}`;
    attachAdoptionEvents();

    const feedRoot = document.getElementById('adoption-view-root')!;
    const saveBtn = document.querySelector<HTMLButtonElement>(
      `.toggle-save-pet-btn[data-pet-save-id="${adoptPet.id}"]`
    )!;
    const notifyListener = vi.fn();
    state.subscribe(notifyListener);

    saveBtn.click();

    // DOM node preserved & updated silently without firing full-app re-render
    expect(document.getElementById('adoption-view-root')).toBe(feedRoot);
    expect(state.isPetSaved(adoptPet.id)).toBe(true);
    expect(saveBtn.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('#drawer-saved-pets-btn span.rounded-full')?.textContent).toBe('1');
    expect(notifyListener).not.toHaveBeenCalled();

    // SavedPetsView removes saved card in-place without replacing #saved-pets-modal
    state.openSavedPetsView('adoption');
    document.body.innerHTML = renderSavedPetsView();
    attachSavedPetsEvents();

    const modalEl = document.getElementById('saved-pets-modal')!;
    const removeBtn = document.querySelector<HTMLButtonElement>(
      `.remove-saved-pet-btn[data-pet-save-id="${adoptPet.id}"]`
    )!;
    removeBtn.click();

    expect(document.getElementById('saved-pets-modal')).toBe(modalEl);
    expect(state.isPetSaved(adoptPet.id)).toBe(false);
    expect(
      document.querySelector(`.remove-saved-pet-btn[data-pet-save-id="${adoptPet.id}"]`)
    ).toBeNull();
  });

  it('7. MeowApp + ChatView patches active room in-place keeping input focus/draft, pins privacy notice cleanly, supports context menu Copy/Delete, mute, and Coming Soon stickers', async () => {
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
        uid: 'test-uid-chat-7',
        displayName: 'أحمد',
        email: 'ahmed@example.com',
        photoURL: '',
        emailVerified: true,
      },
      'signup'
    );
    state.setOwnerDetailsCompleted('أحمد', 'القاهرة', '01012345678', 'male', 'القاهرة');
    state.savePet({
      id: 'app-pet-1',
      name: 'سيمبا',
      species: 'cat',
      breed: 'شيرازي',
      gender: 'male',
      status: 'mating',
      ageYears: 2,
      ageMonths: 0,
      color: 'ذهبي',
      photos: ['https://example.com/simba.jpg'],
      vaccinationStatus: 'fully_vaccinated',
      personality: ['ذكي'],
    });
    state.setOnboardingStep('completed');
    expect(state.getOnboardingStep()).toBe('completed');

    const convId = 'conv-inplace-1';
    const conv: Conversation = {
      id: convId,
      requestId: 'req-inplace-1',
      otherUserId: 'user-nora',
      otherUserName: 'نورا',
      otherUserAvatar: '',
      petId: 'pet-nora',
      petName: 'بوسي',
      petPhoto: '',
      petType: 'mating',
      lastMessage: 'أهلاً بك في Meow',
      lastMessageTime: '10:00',
      unreadCount: 0,
      ownerPrivacy: 'private',
      isPinned: false,
      isMuted: false,
      messages: [
        {
          id: 'sys-privacy-1',
          conversationId: convId,
          senderId: 'system',
          senderName: 'Meow',
          text: 'اتوافق على طلب التواصل 🐾 عشان خصوصيتك، المحادثة جوه التطبيق بس من غير مشاركة رقم التليفون.',
          timestamp: '09:59',
          createdAtMs: Date.now() - 8000,
          isFromUser: false,
        },
        {
          id: 'msg-1',
          conversationId: convId,
          senderId: 'user-nora',
          senderName: 'نورا',
          text: 'أهلاً يا أحمد ممكن نتفق على ميعاد؟',
          timestamp: '10:00',
          createdAtMs: Date.now() - 5000,
          isFromUser: false,
        },
      ],
    };
    (state as unknown as { conversations: Conversation[] }).conversations = [conv];
    (state as unknown as { customStickers: Array<{ id: string; [key: string]: unknown }> }).customStickers = [
      {
        id: 'stk-test-1',
        imageUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        title: 'قطة سعيدة',
        createdAt: new Date().toISOString(),
      },
    ];
    state.setCurrentTab('chat');
    state.setActiveConversationId(convId);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = new MeowApp(host);
    app.init();

    const roomEl = document.getElementById('active-chat-room')!;
    const inputEl = document.getElementById('chat-message-input') as HTMLInputElement;
    expect(roomEl).not.toBeNull();
    expect(inputEl).not.toBeNull();

    // Focus input and type a draft
    inputEl.focus();
    inputEl.value = 'مسودة رسالة غير مرسلة';
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    expect(state.getChatDraft(convId)).toBe('مسودة رسالة غير مرسلة');

    // Incoming message triggers state.notify() -> MeowApp patches in-place!
    conv.messages.push({
      id: 'msg-2',
      conversationId: convId,
      senderId: 'user-nora',
      senderName: 'نورا',
      text: 'في التجمع الخامس مناسب ليك؟',
      timestamp: '10:01',
      createdAtMs: Date.now() - 2000,
      isFromUser: false,
    });
    conv.lastMessage = 'في التجمع الخامس مناسب ليك؟';
    (state as unknown as { notify: () => void }).notify();

    // Exact same DOM elements, preserved focus and draft text!
    expect(document.getElementById('active-chat-room')).toBe(roomEl);
    expect(document.getElementById('chat-message-input')).toBe(inputEl);
    expect(document.activeElement).toBe(inputEl);
    expect(inputEl.value).toBe('مسودة رسالة غير مرسلة');
    expect(document.getElementById('chat-messages-list')?.textContent).toContain(
      'في التجمع الخامس مناسب ليك؟'
    );

    // Mute toggle updates state and stays inside same room
    const muteBtn = document.getElementById('chat-mute-toggle-btn') as HTMLButtonElement;
    muteBtn.click();
    expect(conv.isMuted).toBe(true);
    expect(document.getElementById('active-chat-room')).toBe(roomEl);

    // Removed UI clutter checks & pinned privacy notice deduplication
    expect(document.getElementById('chat-inroom-search-toggle-btn')).toBeNull();
    expect(document.getElementById('mating-approved-banner')).toBeNull();
    const pinnedNotice = document.getElementById('chat-pinned-privacy-notice');
    expect(pinnedNotice).not.toBeNull();
    expect(pinnedNotice?.textContent).toContain('اتوافق على طلب التواصل');
    expect(document.querySelector('#chat-messages-list [data-msg-id="sys-privacy-1"]')).toBeNull();

    // Bubble click must NOT open message menu — ONLY chevron trigger opens it
    expect(document.querySelector('.chat-msg-reply-btn')).toBeNull();
    const bubbleTrigger = document.querySelector<HTMLElement>(
      '.chat-msg-bubble[data-msg-bubble-id="msg-2"]'
    )!;
    bubbleTrigger.click();
    expect(document.getElementById('chat-msg-context-menu')).toBeNull();

    // Reply to msg-2 via chevron menu trigger and send new message
    const incomingMenuBtn = document.querySelector<HTMLButtonElement>(
      '.chat-msg-menu-trigger[data-msg-menu-id="msg-2"]'
    )!;
    incomingMenuBtn.click();
    let ctxMenu = document.getElementById('chat-msg-context-menu');
    expect(ctxMenu).not.toBeNull();
    ctxMenu?.querySelector<HTMLButtonElement>('[data-context-action="reply"]')?.click();
    expect(document.getElementById('chat-reply-preview-bar')?.classList.contains('hidden')).toBe(
      false
    );

    inputEl.value = 'أيوه التجمع الخامس ممتاز!';
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('chat-action-btn')!.click();

    const sentMsg = conv.messages[conv.messages.length - 1];
    expect(sentMsg.text).toBe('أيوه التجمع الخامس ممتاز!');
    expect(sentMsg.replyTo?.messageId).toBe('msg-2');
    expect(state.getChatDraft(convId)).toBe('');

    // contextmenu on incoming msg-2 must NOT open the menu; chevron trigger shows Reply, Copy & Report (never Edit or Delete)
    const incomingRow = document.querySelector<HTMLElement>(
      '#chat-messages-list [data-msg-id="msg-2"]'
    )!;
    incomingRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(document.getElementById('chat-msg-context-menu')).toBeNull();

    const incomingMenuBtnAgain = document.querySelector<HTMLButtonElement>(
      '.chat-msg-menu-trigger[data-msg-menu-id="msg-2"]'
    )!;
    incomingMenuBtnAgain.click();
    ctxMenu = document.getElementById('chat-msg-context-menu');
    expect(ctxMenu).not.toBeNull();
    expect(ctxMenu?.querySelector('[data-context-action="reply"]')).not.toBeNull();
    expect(ctxMenu?.querySelector('[data-context-action="copy"]')).not.toBeNull();
    expect(ctxMenu?.querySelector('[data-context-action="edit"]')).toBeNull();
    expect(ctxMenu?.querySelector('[data-context-action="delete"]')).toBeNull();
    document.getElementById('chat-msg-context-backdrop')?.click();
    expect(document.getElementById('chat-msg-context-menu')).toBeNull();

    // Context menu on own sent message via chevron trigger requires confirmation before soft-delete
    const sentMenuBtn = document.querySelector<HTMLButtonElement>(
      `.chat-msg-menu-trigger[data-msg-menu-id="${sentMsg.id}"]`
    )!;
    sentMenuBtn.click();
    ctxMenu = document.getElementById('chat-msg-context-menu');
    expect(ctxMenu?.querySelector('[data-context-action="delete"]')).not.toBeNull();
    ctxMenu?.querySelector<HTMLButtonElement>('[data-context-action="delete"]')?.click();
    ctxMenu = document.getElementById('chat-msg-context-menu');
    expect(ctxMenu?.textContent).toContain('تأكيد حذف الرسالة؟');
    ctxMenu?.querySelector<HTMLButtonElement>('[data-context-action="confirm-delete"]')?.click();
    await flushMicrotasks();
    expect(sentMsg.deletedAt).toBeTruthy();
    expect(document.getElementById('chat-messages-list')?.textContent).toContain('اتمسحت الرسالة دي');

    // Sticker drawer shows Coming Soon ("قريبًا") without creating/sending stickers
    const stickersBtn = document.getElementById('chat-stickers-btn') as HTMLButtonElement;
    expect(stickersBtn).not.toBeNull();
    stickersBtn.click();
    const stickersDrawer = document.getElementById('chat-stickers-drawer');
    expect(stickersDrawer?.classList.contains('flex')).toBe(true);
    expect(stickersDrawer?.textContent).toContain('قريبًا');
    expect(document.querySelectorAll('.custom-sticker-send-btn').length).toBe(0);
    expect(document.querySelectorAll('.sticker-fav-toggle-btn').length).toBe(0);
  });

  it('8. Distinguishes missing bucket, RLS denial, size limit, MIME rejection, and network errors for support-attachments & chat-media and resolves legacy media URLs', async () => {
    const uid = '11111111-1111-4111-8111-111111111111';
    const convId = '22222222-2222-4222-8222-222222222222';
    let nextUploadError: Record<string, unknown> | null = null;
    const uploadMock = vi.fn(async () => ({ error: nextUploadError }));
    const createSignedUrlMock = vi.fn(async (path: string) => ({
      data: { signedUrl: `https://signed.example.com/${path}?token=ok` },
      error: null,
    }));

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        storage: {
          from: () => ({
            upload: uploadMock,
            createSignedUrl: createSignedUrlMock,
          }),
        },
      }),
    }));

    const [
      { uploadSupportAttachmentInSupabase, classifyStorageUploadError },
      { uploadChatMediaInSupabase, resolveConversationMediaUrls },
    ] = await Promise.all([
      import('../src/services/supabaseStorageService.ts'),
      import('../src/services/supabaseChatService.ts'),
    ]);

    const dummyBlob = new Blob(['img'], { type: 'image/jpeg' });

    // a) Missing bucket (404 / Bucket not found)
    nextUploadError = { message: 'Bucket not found', statusCode: '404' };
    const supportMissing = await uploadSupportAttachmentInSupabase({
      userId: uid,
      blob: dummyBlob,
      mimeType: 'image/jpeg',
    });
    expect(supportMissing.success).toBe(false);
    expect(supportMissing.bucketUnavailable).toBe(true);
    expect(supportMissing.errorCategory).toBe('bucket_missing');
    expect(supportMissing.errorMessage).toContain('support-attachments');
    expect(supportMissing.errorMessage).toContain('غير مفعّل');

    // b) RLS / Permission denied (403 / 42501) -> distinct from missing bucket
    nextUploadError = { message: 'new row violates row-level security policy', statusCode: '403' };
    const supportRls = await uploadSupportAttachmentInSupabase({
      userId: uid,
      blob: dummyBlob,
      mimeType: 'image/jpeg',
    });
    expect(supportRls.success).toBe(false);
    expect(supportRls.bucketUnavailable).toBe(false);
    expect(supportRls.errorCategory).toBe('rls_denied');
    expect(supportRls.errorMessage).toContain('صلاحية');

    // c) Chat-media file size exceeded (413)
    nextUploadError = { message: 'The object exceeded the maximum allowed size', statusCode: '413' };
    const chatTooLarge = await uploadChatMediaInSupabase({
      conversationId: convId,
      senderId: uid,
      blob: dummyBlob,
      mimeType: 'image/jpeg',
    });
    expect(chatTooLarge.success).toBe(false);
    expect(chatTooLarge.errorCategory).toBe('file_too_large');
    expect(chatTooLarge.errorMessage).toContain('25 MB');

    // d) Unsupported MIME type (415)
    nextUploadError = { message: 'mime type image/heic is not supported', statusCode: '415' };
    const chatBadMime = await uploadChatMediaInSupabase({
      conversationId: convId,
      senderId: uid,
      blob: dummyBlob,
      mimeType: 'image/heic',
    });
    expect(chatBadMime.success).toBe(false);
    expect(chatBadMime.errorCategory).toBe('invalid_mime');
    expect(chatBadMime.errorMessage).toContain('صيغة');

    // e) Network failure classification
    const netClass = classifyStorageUploadError({ message: 'Failed to fetch' }, 'chat-media', 'وسائط الشات');
    expect(netClass.category).toBe('network');

    // f) Legacy direct https URL preserved & sb-storage://chat-media resolved to signed URL
    const legacyHttpUrl = 'https://cdn.example.com/old-chat-photo.jpg';
    const messages = [
      {
        id: 'old-http-img',
        conversationId: convId,
        senderId: uid,
        senderName: 'أحمد',
        type: 'image' as const,
        fileUrl: legacyHttpUrl,
        timestamp: '10:00',
        isFromUser: true,
      },
      {
        id: 'sb-storage-img',
        conversationId: convId,
        senderId: uid,
        senderName: 'أحمد',
        type: 'image' as const,
        storagePath: `${convId}/${uid}/photo.jpg`,
        fileUrl: `sb-storage://chat-media/${convId}/${uid}/photo.jpg`,
        timestamp: '10:01',
        isFromUser: true,
      },
    ];
    await resolveConversationMediaUrls(messages);
    expect(messages[0].fileUrl).toBe(legacyHttpUrl);
    expect(messages[1].fileUrl).toBe(`https://signed.example.com/${convId}/${uid}/photo.jpg?token=ok`);
  });

  it('9. Deduplicates mating داااوووووود across server-trigger prefill & 23505 conflicts and never sends it for adoption', async () => {
    const convId = '33333333-3333-4333-8333-333333333333';
    const uid = '44444444-4444-4444-8444-444444444444';
    const otherUid = '55555555-5555-4555-8555-555555555555';
    const reqMatingId = '66666666-6666-4666-8666-666666666666';

    const insertMock = vi.fn(() => ({
      select: () => ({
        single: async () => ({
          data: null,
          error: { code: '23505', message: 'duplicate key value violates unique constraint' },
        }),
      }),
    }));
    const existingRow = {
      id: '77777777-7777-4777-8777-777777777777',
      client_message_id: `auto_mating_greeting:${reqMatingId}`,
      conversation_id: convId,
      sender_id: uid,
      sender_is_deleted: false,
      is_system: false,
      type: 'text',
      text: 'داااوووووود',
      reply_to_id: null,
      reply_to_sender_name: null,
      reply_to_text: null,
      reply_to_type: null,
      edited_at: null,
      deleted_at: null,
      status: 'sent',
      created_at: new Date().toISOString(),
    };
    const maybeSingleMock = vi.fn(async () => ({ data: existingRow, error: null }));

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        from: () => ({
          insert: insertMock,
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: maybeSingleMock,
              }),
            }),
          }),
        }),
      }),
    }));

    const { sendExtendedChatMessageInSupabase } = await import('../src/services/supabaseChatService.ts');
    const idempotentRes = await sendExtendedChatMessageInSupabase({
      conversationId: convId,
      senderId: uid,
      message: {
        id: '88888888-8888-4888-8888-888888888888',
        legacyId: `auto_mating_greeting:${reqMatingId}`,
        conversationId: convId,
        senderId: uid,
        senderName: 'أحمد',
        text: 'داااوووووود',
        type: 'text',
        timestamp: 'الآن',
        isFromUser: true,
      },
    });
    expect(idempotentRes.success).toBe(true);
    expect(idempotentRes.data?.id).toBe(existingRow.id);
    expect(idempotentRes.data?.text).toBe('داااوووووود');

    // Local state test: pre-existing server-inserted داااوووووود prevents duplicate + adoption never receives it
    vi.resetModules();
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));
    const { state, AUTO_MATING_GREETING_TEXT } = await import('../src/state.ts');
    expect(AUTO_MATING_GREETING_TEXT).toBe('داااوووووود');

    const matingConv: Conversation = {
      id: convId,
      requestId: reqMatingId,
      otherUserId: otherUid,
      otherUserName: 'سارة',
      otherUserAvatar: '',
      petId: 'pet-m',
      petName: 'لوزة',
      petPhoto: '',
      petType: 'mating',
      lastMessage: AUTO_MATING_GREETING_TEXT,
      lastMessageTime: 'الآن',
      unreadCount: 0,
      ownerPrivacy: 'private',
      messages: [
        {
          id: 'server-msg-1',
          legacyId: `auto_mating_greeting:${reqMatingId}`,
          conversationId: convId,
          senderId: state.getUser().id,
          senderName: state.getUser().name,
          text: AUTO_MATING_GREETING_TEXT,
          type: 'text',
          timestamp: 'الآن',
          isFromUser: true,
        },
      ],
    };

    const reqMating = {
      id: reqMatingId,
      senderId: otherUid,
      senderName: 'سارة',
      senderAvatar: '',
      receiverOwnerId: state.getUser().id,
      receiverPetId: 'pet-m',
      receiverPetName: 'لوزة',
      message: 'ممكن تزاوج؟',
      type: 'mating' as const,
      status: 'accepted' as const,
      timestamp: 'الآن',
    };

    await (
      state as unknown as {
        sendAutoMatingGreetingOnce: (r: typeof reqMating, c: Conversation) => Promise<void>;
      }
    ).sendAutoMatingGreetingOnce(reqMating, matingConv);
    expect(
      matingConv.messages.filter((m) => (m.text || '').trim() === 'داااوووووود')
    ).toHaveLength(1);

    // Adoption approval NEVER sends داااوووووود
    const adoptReqId = 'req-adopt-no-greeting';
    (state as unknown as { contactRequests: any[] }).contactRequests.unshift({
      id: adoptReqId,
      senderId: otherUid,
      senderName: 'سارة',
      senderAvatar: '',
      receiverOwnerId: state.getUser().id,
      receiverPetId: 'pet-adopt-1',
      receiverPetName: 'كوكي',
      message: 'حابب أتبني كوكي',
      type: 'adoption',
      status: 'pending',
      timestamp: 'الآن',
    });
    expect(state.approveContactRequest(adoptReqId)).toBe(true);
    await flushMicrotasks();
    const adoptConv = state.getActiveConversation()!;
    expect(adoptConv.petType).toBe('adoption');
    expect(adoptConv.messages.some((m) => (m.text || '').includes('داا'))).toBe(false);
  });

  it('10. Scopes first-open celebrations per user per conversation and skips animation DOM when prefers-reduced-motion is enabled', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { state } = await import('../src/state.ts');
    const { renderChatView, attachChatEvents } = await import('../src/ui/views/ChatView.ts');

    const sharedConv: Conversation = {
      id: 'conv-shared-celeb',
      requestId: 'req-shared-celeb',
      otherUserId: 'user-b',
      otherUserName: 'نورا',
      otherUserAvatar: '',
      petId: 'pet-1',
      petName: 'بوسي',
      petPhoto: '',
      petType: 'mating',
      lastMessage: 'أهلاً',
      lastMessageTime: 'الآن',
      unreadCount: 0,
      ownerPrivacy: 'private',
      welcomeCelebrated: false,
      messages: [],
    };
    (state as unknown as { conversations: Conversation[] }).conversations = [sharedConv];

    // User A opens -> plays once
    (state as unknown as { user: { id: string } }).user.id = 'user-a';
    state.setActiveConversationId(sharedConv.id);
    document.body.innerHTML = renderChatView();
    attachChatEvents();
    expect(document.getElementById('meow-mating-hearts-overlay')).not.toBeNull();
    expect(document.getElementById('meow-adoption-confetti-overlay')).toBeNull();
    expect(sharedConv.welcomeCelebrated).toBe(true);
    document.getElementById('meow-mating-hearts-overlay')?.remove();

    // User A leaves & re-opens -> never replays
    state.setActiveConversationId(null);
    state.setActiveConversationId(sharedConv.id);
    document.body.innerHTML = renderChatView();
    attachChatEvents();
    expect(document.getElementById('meow-mating-hearts-overlay')).toBeNull();

    // User B (with fresh server welcomeCelebrated = false for their own state) -> gets their own one-time celebration!
    (state as unknown as { user: { id: string } }).user.id = 'user-b';
    sharedConv.welcomeCelebrated = false;
    state.setActiveConversationId(null);
    state.setActiveConversationId(sharedConv.id);
    document.body.innerHTML = renderChatView();
    attachChatEvents();
    expect(document.getElementById('meow-mating-hearts-overlay')).not.toBeNull();
    document.getElementById('meow-mating-hearts-overlay')?.remove();

    // Respects prefers-reduced-motion: reduce -> no overlay DOM added
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion: reduce'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));
    const adoptConv: Conversation = {
      ...sharedConv,
      id: 'conv-adopt-reduced',
      requestId: 'req-adopt-reduced',
      petType: 'adoption',
      welcomeCelebrated: false,
    };
    (state as unknown as { conversations: Conversation[] }).conversations.push(adoptConv);
    state.setActiveConversationId(adoptConv.id);
    document.body.innerHTML = renderChatView();
    attachChatEvents();
    expect(document.getElementById('meow-adoption-confetti-overlay')).toBeNull();
    expect(document.getElementById('meow-mating-hearts-overlay')).toBeNull();
  });

  it('11. Renders calm single-line empty states in Mating & Adoption only when loading finished online with zero results', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { state } = await import('../src/state.ts');
    const { renderMatingView } = await import('../src/ui/views/MatingView.ts');
    const { renderAdoptionView } = await import('../src/ui/views/AdoptionView.ts');

    (state as unknown as { matingPets: unknown[] }).matingPets = [];
    (state as unknown as { adoptionPets: unknown[] }).adoptionPets = [];
    (state as unknown as { userPets: unknown[] }).userPets = [];

    // 1. While filter loading is active -> empty-state must NOT appear
    (state as unknown as { isFilteringLoading: boolean }).isFilteringLoading = true;
    expect(renderMatingView()).toContain('mating-loading-indicator');
    expect(renderMatingView()).not.toContain('mating-empty-state');
    expect(renderAdoptionView()).toContain('adoption-loading-indicator');
    expect(renderAdoptionView()).not.toContain('adoption-empty-state');
    (state as unknown as { isFilteringLoading: boolean }).isFilteringLoading = false;

    // 2. While offline -> empty-state must NOT appear
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
    expect(renderMatingView()).not.toContain('mating-empty-state');
    expect(renderAdoptionView()).not.toContain('adoption-empty-state');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });

    // 3. After loading finishes online with zero results -> single calm message only, no duplicated subtext
    const matingHtml = renderMatingView();
    const adoptionHtml = renderAdoptionView();

    const container = document.createElement('div');
    container.innerHTML = matingHtml;
    const matingEmpty = container.querySelector('#mating-empty-state');
    expect(matingEmpty).not.toBeNull();
    expect(matingEmpty?.querySelectorAll('p')).toHaveLength(1);
    expect(matingEmpty?.querySelector('h3, h4')).toBeNull();
    expect(matingHtml).not.toContain('مفيش حاليًا حيوان من نفس النوع أو الجنس المطلوب للتزاوج');

    container.innerHTML = adoptionHtml;
    const adoptionEmpty = container.querySelector('#adoption-empty-state');
    expect(adoptionEmpty).not.toBeNull();
    expect(adoptionEmpty?.querySelectorAll('p')).toHaveLength(1);
    expect(adoptionEmpty?.querySelector('h3, h4')).toBeNull();
    expect(adoptionHtml).not.toContain('جرّب تغيّر نوع التبني');
  });

  it('12. Mating shows pink-only falling hearts (never confetti), adoption shows confetti (never hearts), and neither replays after refresh', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const firstMod = await import('../src/state.ts');
    const firstChat = await import('../src/ui/views/ChatView.ts');

    const matingConv: Conversation = {
      id: 'conv-mating-pink',
      requestId: 'req-mating-pink',
      otherUserId: 'u2',
      otherUserName: 'سلمى',
      otherUserAvatar: '',
      petId: 'p2',
      petName: 'لوزة',
      petPhoto: '',
      petType: 'mating',
      lastMessage: 'أهلاً',
      lastMessageTime: 'الآن',
      unreadCount: 0,
      ownerPrivacy: 'private',
      welcomeCelebrated: false,
      messages: [],
    };
    const adoptConv: Conversation = {
      ...matingConv,
      id: 'conv-adopt-confetti',
      requestId: 'req-adopt-confetti',
      petType: 'adoption',
      welcomeCelebrated: false,
    };
    (firstMod.state as unknown as { conversations: Conversation[] }).conversations = [
      matingConv,
      adoptConv,
    ];

    // Mating chat first open -> calm pink hearts only (no orange/amber, no confetti)
    firstMod.state.setActiveConversationId(matingConv.id);
    document.body.innerHTML = firstChat.renderChatView();
    firstChat.attachChatEvents();
    const heartsOverlay = document.getElementById('meow-mating-hearts-overlay');
    expect(heartsOverlay).not.toBeNull();
    expect(document.getElementById('meow-adoption-confetti-overlay')).toBeNull();
    expect(heartsOverlay?.innerHTML).not.toContain('#E67E22');
    expect(heartsOverlay?.innerHTML).not.toContain('#F59E0B');
    expect(heartsOverlay?.innerHTML).toContain('#F472B6');
    heartsOverlay?.remove();

    // Adoption chat first open -> confetti only (no hearts)
    firstMod.state.setActiveConversationId(adoptConv.id);
    document.body.innerHTML = firstChat.renderChatView();
    firstChat.attachChatEvents();
    expect(document.getElementById('meow-adoption-confetti-overlay')).not.toBeNull();
    expect(document.getElementById('meow-mating-hearts-overlay')).toBeNull();
    document.getElementById('meow-adoption-confetti-overlay')?.remove();

    // Simulate full page Refresh (resetModules while preserving localStorage)
    vi.resetModules();
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));
    const secondMod = await import('../src/state.ts');
    const secondChat = await import('../src/ui/views/ChatView.ts');
    (secondMod.state as unknown as { conversations: Conversation[] }).conversations = [
      { ...matingConv, welcomeCelebrated: false },
      { ...adoptConv, welcomeCelebrated: false },
    ];

    secondMod.state.setActiveConversationId(matingConv.id);
    document.body.innerHTML = secondChat.renderChatView();
    secondChat.attachChatEvents();
    expect(document.getElementById('meow-mating-hearts-overlay')).toBeNull();
    expect(document.getElementById('meow-adoption-confetti-overlay')).toBeNull();

    secondMod.state.setActiveConversationId(adoptConv.id);
    document.body.innerHTML = secondChat.renderChatView();
    secondChat.attachChatEvents();
    expect(document.getElementById('meow-adoption-confetti-overlay')).toBeNull();
    expect(document.getElementById('meow-mating-hearts-overlay')).toBeNull();
  });

  it('13. Triggers native Capacitor Haptics Medium impact on Android logo tap, falls back to navigator.vibrate, preserves meow sound, and respects cooldown', async () => {
    vi.useFakeTimers();

    const impactMock = vi.fn(async () => undefined);
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockImplementation(async () => undefined);
    const vibrateMock = vi.fn(() => true);
    Object.defineProperty(window.navigator, 'vibrate', {
      configurable: true,
      value: vibrateMock,
    });

    vi.doMock('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
      },
    }));
    vi.doMock('@capacitor/haptics', () => ({
      ImpactStyle: { Heavy: 'HEAVY', Medium: 'MEDIUM', Light: 'LIGHT' },
      Haptics: { impact: impactMock },
    }));

    const { setupGlobalInteractions } = await import('../src/utils/globalInteractions.ts');
    setupGlobalInteractions();

    const logoEl = document.createElement('div');
    logoEl.setAttribute('data-meow-logo', 'true');
    document.body.appendChild(logoEl);

    // Tap 1: native Android Haptics Medium + meow audio
    logoEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(impactMock).toHaveBeenCalledTimes(1);
    expect(impactMock).toHaveBeenCalledWith({ style: 'MEDIUM' });
    expect(playSpy).toHaveBeenCalledTimes(1);
    const audioEl = document.createElement('audio');
    expect(audioEl).toBeTruthy();

    // Rapid tap within cooldown -> ignored
    await vi.advanceTimersByTimeAsync(150);
    logoEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(impactMock).toHaveBeenCalledTimes(1);
    expect(playSpy).toHaveBeenCalledTimes(1);

    // After cooldown expires -> if native impact rejects, falls back to navigator.vibrate(35)
    impactMock.mockRejectedValueOnce(new Error('not implemented'));
    await vi.advanceTimersByTimeAsync(700);
    logoEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();
    expect(impactMock).toHaveBeenCalledTimes(2);
    expect(vibrateMock).toHaveBeenCalledWith(35);
    expect(playSpy).toHaveBeenCalledTimes(2);
  });
});
