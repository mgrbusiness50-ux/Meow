import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation, Pet } from '../src/types.ts';

function makePet(overrides: Partial<Pet> = {}): Pet {
  return {
    id: overrides.id || 'pet-' + Math.random().toString(36).slice(2, 8),
    name: overrides.name || 'بسبوس',
    species: overrides.species || 'cat',
    breed: overrides.breed || 'شيرازي',
    ageYears: overrides.ageYears ?? 2,
    ageMonths: overrides.ageMonths ?? 0,
    color: overrides.color || 'أبيض',
    gender: overrides.gender || 'male',
    photos: overrides.photos ?? ['https://example.com/cat-1.jpg'],
    area: overrides.area || 'المعادي',
    city: overrides.city || 'القاهرة',
    governorate: overrides.governorate || 'القاهرة',
    distanceKm: overrides.distanceKm ?? 3,
    healthStatus: 'ممتازة',
    vaccinationStatus: 'fully_vaccinated',
    personality: ['هادئ'],
    healthNotes: '',
    status: overrides.status || 'mating',
    ownerId: overrides.ownerId || 'owner-other',
    ownerName: overrides.ownerName || 'محمد',
    ownerAvatar: '',
    ownerPrivacy: overrides.ownerPrivacy || 'private',
    createdAt: overrides.createdAt || '2026-12-01',
    ...overrides,
  };
}

describe('Meow Comprehensive Fixes Verification', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    document.body.innerHTML = '';
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('1. Filter button "الكل" resets ALL filters in current section while strictly isolating mating vs adoption and keeping own pets', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderHeader, attachHeaderEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/components/Header.ts'),
    ]);

    state.setOwnerDetailsCompleted('أحمد', 'القاهرة', '01012345678', 'male', 'القاهرة');
    state.setOnboardingStep('completed');

    const myMatingDog = state.savePet({
      id: 'own-mating-dog',
      name: 'ريكس الخاص بي',
      species: 'dog',
      breed: 'جولدن ريتريفر',
      gender: 'male',
      ageYears: 3,
      status: 'mating',
      photos: ['https://example.com/own-dog.jpg'],
    });
    const myAdoptionCat = state.savePet({
      id: 'own-adoption-cat',
      name: 'لوزة للتبني',
      species: 'cat',
      breed: 'بلدي',
      gender: 'female',
      ageYears: 1,
      status: 'adoption',
      adoptionType: 'individual',
      photos: ['https://example.com/own-cat.jpg'],
    });
    const otherMatingCat = makePet({
      id: 'other-mating-cat',
      species: 'cat',
      gender: 'female',
      ageYears: 2,
      status: 'mating',
    });
    const otherAdoptionDog = makePet({
      id: 'other-adoption-dog',
      species: 'dog',
      gender: 'male',
      ageYears: 4,
      status: 'adoption',
      adoptionType: 'individual',
    });

    const internalState = state as unknown as { matingPets: Pet[]; adoptionPets: Pet[] };
    internalState.matingPets = [otherMatingCat];
    internalState.adoptionPets = [otherAdoptionDog];

    // Mating tab: apply restrictive filters, then click "الكل"
    state.setCurrentTab('mating');
    state.setMatingFilters({
      species: 'cat',
      gender: 'female',
      breed: 'شيرازي',
      color: 'أسود',
      minAgeYears: 1,
      maxAgeYears: 2,
      vaccinationStatus: 'fully_vaccinated',
      governorate: 'الجيزة',
      recommendedMatchEnabled: true,
    });

    document.body.innerHTML = renderHeader();
    attachHeaderEvents();

    const allMatingBtn = document.querySelector<HTMLButtonElement>('[data-species-tab="all"]');
    expect(allMatingBtn?.textContent?.trim()).toBe('الكل');
    allMatingBtn!.click();

    const resetMatingState = state.getMatingFilters();
    expect(resetMatingState.species).toBe('all');
    expect(resetMatingState.gender).toBe('all');
    expect(resetMatingState.breed).toBe('');
    expect(resetMatingState.color).toBe('');
    expect(resetMatingState.minAgeYears).toBeUndefined();
    expect(resetMatingState.maxAgeYears).toBeUndefined();
    expect(resetMatingState.vaccinationStatus).toBe('all');
    expect(resetMatingState.recommendedMatchEnabled).toBe(false);

    const visibleMatingIds = state.getFilteredMatingPets().map((p) => p.id);
    expect(visibleMatingIds).toContain(myMatingDog.id);
    expect(visibleMatingIds).toContain(otherMatingCat.id);
    expect(visibleMatingIds).not.toContain(myAdoptionCat.id);
    expect(visibleMatingIds).not.toContain(otherAdoptionDog.id);

    // Adoption tab: apply restrictive filters, then click "الكل"
    state.setCurrentTab('adoption');
    state.setAdoptionFilters({
      species: 'dog',
      gender: 'male',
      adoptionType: 'group',
      minAgeYears: 3,
      city: 'الزمالك',
    });

    document.body.innerHTML = renderHeader();
    attachHeaderEvents();
    document.querySelector<HTMLButtonElement>('[data-species-tab="all"]')!.click();

    const resetAdoptionState = state.getAdoptionFilters();
    expect(resetAdoptionState.species).toBe('all');
    expect(resetAdoptionState.gender).toBe('all');
    expect(resetAdoptionState.adoptionType).toBe('all');
    expect(resetAdoptionState.minAgeYears).toBeUndefined();
    expect(resetAdoptionState.city).toBe('');

    const visibleAdoptionIds = state.getFilteredAdoptionPets().map((p) => p.id);
    expect(visibleAdoptionIds).toContain(myAdoptionCat.id);
    expect(visibleAdoptionIds).toContain(otherAdoptionDog.id);
    expect(visibleAdoptionIds).not.toContain(myMatingDog.id);
    expect(visibleAdoptionIds).not.toContain(otherMatingCat.id);
  });

  it('2. Realtime uses unique non-colliding channel topics, refreshes JWT before subscribe, and supports message catch-up & signed media URLs', async () => {
    const channelNames: string[] = [];
    const setAuthMock = vi.fn();
    const removeChannelMock = vi.fn(async () => 'ok');
    const callbacks: Array<(status: string, err?: unknown) => void> = [];

    const mockChannel = {
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn((cb: (status: string, err?: unknown) => void) => {
        callbacks.push(cb);
        return mockChannel;
      }),
    };

    const mockClient = {
      auth: {
        getSession: vi.fn(async () => ({ data: { session: { access_token: 'fresh-jwt-123' } } })),
      },
      realtime: {
        setAuth: setAuthMock,
      },
      channel: vi.fn((name: string) => {
        channelNames.push(name);
        return mockChannel;
      }),
      removeChannel: removeChannelMock,
      from: vi.fn((table: string) => {
        if (table === 'conversation_user_state') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { conversation_id: CONV_ID, user_id: USER_ID, hidden_at: null },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({
                  data: [
                    {
                      id: MSG_ID,
                      conversation_id: CONV_ID,
                      sender_id: OTHER_ID,
                      is_system: false,
                      type: 'image',
                      text: null,
                      file_url: 'sb-storage://chat-media/c1/u2/photo.jpg',
                      file_name: 'photo.jpg',
                      file_size: '120 KB',
                      audio_duration: null,
                      sticker_url: null,
                      sticker_emoji: null,
                      sticker_title: null,
                      reply_to_id: null,
                      reply_to_sender_name: null,
                      reply_to_text: null,
                      reply_to_type: null,
                      edited_at: null,
                      deleted_at: null,
                      status: 'sent',
                      created_at: '2026-12-06T10:00:00.000Z',
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        };
      }),
      storage: {
        from: vi.fn(() => ({
          createSignedUrl: vi.fn(async () => ({
            data: { signedUrl: 'https://signed.local/chat-media/photo.jpg?sig=ok' },
            error: null,
          })),
        })),
      },
    };

    const USER_ID = '11111111-1111-4111-8111-111111111111';
    const OTHER_ID = '22222222-2222-4222-8222-222222222222';
    const CONV_ID = '33333333-3333-4333-8333-333333333333';
    const MSG_ID = '44444444-4444-4444-8444-444444444444';

    vi.useFakeTimers();
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockClient,
    }));

    const {
      buildMessageConversationFilter,
      buildMessageConversationFilterKey,
      fetchConversationMessagesInSupabase,
      normalizeMessageConversationIds,
      subscribeToSupabaseWorkspaceRealtime,
    } = await import('../src/services/supabaseDataService.ts');

    const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const ids101 = Array.from({ length: 101 }, (_, i) => uuid(i + 1));

    // Filter builder: valid ids only, deduped, sorted; null at 0, >100, or non-array.
    expect(buildMessageConversationFilter([uuid(2), CONV_ID, uuid(2), 'local-1'])).toBe(
      `conversation_id=in.(${uuid(2)},${CONV_ID})`
    );
    expect(buildMessageConversationFilter(ids101)).toBeNull();
    expect(buildMessageConversationFilter(ids101.slice(0, 100))).not.toBeNull();
    expect(buildMessageConversationFilter([])).toBeNull();
    expect(buildMessageConversationFilter(null)).toBeNull();

    // Resubscribe key: stable across order/duplicates/non-UUID churn; null when unfiltered.
    expect(buildMessageConversationFilterKey([uuid(2), uuid(1), uuid(2), 'local-x'])).toBe(
      `${uuid(1)},${uuid(2)}`
    );
    expect(buildMessageConversationFilterKey(ids101)).toBeNull();
    expect(buildMessageConversationFilterKey(ids101.slice(0, 100))).toBe(
      buildMessageConversationFilterKey(ids101.slice(0, 100).reverse())
    );
    expect(buildMessageConversationFilterKey([])).toBeNull();
    expect(normalizeMessageConversationIds(['b', uuid(1), uuid(1)])).toEqual([uuid(1)]);

    const capturedArgs: Array<Record<string, unknown>> = [];
    const capturingChannel = {
      on: vi.fn((_e: string, args: Record<string, unknown>) => {
        capturedArgs.push(args);
        return capturingChannel;
      }),
      subscribe: vi.fn((cb: (status: string, err?: unknown) => void) => {
        callbacks.push(cb);
        return capturingChannel;
      }),
    };
    mockClient.channel.mockImplementation((name: string) => {
      channelNames.push(name);
      return capturingChannel;
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onReconnectCatchup = vi.fn();
    const unsubscribe = subscribeToSupabaseWorkspaceRealtime(USER_ID, vi.fn(), {
      onReconnectCatchup,
    }, { messageConversationIds: [CONV_ID] });

    await vi.advanceTimersByTimeAsync(10);
    expect(setAuthMock).toHaveBeenCalledWith('fresh-jwt-123');
    expect(channelNames.length).toBe(1);
    // Filter is applied to the messages bindings only.
    const messageArgs = capturedArgs.filter((a) => a.table === 'messages');
    expect(messageArgs).toHaveLength(2);
    expect(messageArgs.every((a) => a.filter === `conversation_id=in.(${CONV_ID})`)).toBe(true);

    // Simulate initial subscribe + transient error -> reconnect creates a NEW unique channel name
    callbacks[0]?.('SUBSCRIBED');
    callbacks[0]?.('CHANNEL_ERROR', new Error('socket closed'));
    expect(warnSpy).toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1500);
    expect(channelNames.length).toBe(2);
    expect(channelNames[1]).not.toBe(channelNames[0]);
    // After the server rejects the filtered channel, the retry is unfiltered.
    const retryMessageArgs = capturedArgs.filter((a) => a.table === 'messages').slice(2);
    expect(retryMessageArgs).toHaveLength(2);
    expect(retryMessageArgs.every((a) => !('filter' in a))).toBe(true);
    callbacks[1]?.('SUBSCRIBED');
    expect(onReconnectCatchup).toHaveBeenCalledTimes(1);

    unsubscribe();

    // Verify catch-up fetch maps messages & resolves signed chat-media URLs
    const catchup = await fetchConversationMessagesInSupabase(CONV_ID, USER_ID, {
      otherUserName: 'ندى',
    });
    expect(catchup.success).toBe(true);
    expect(catchup.data).toHaveLength(1);
    expect(catchup.data![0].fileUrl).toBe('https://signed.local/chat-media/photo.jpg?sig=ok');
  });

  it('3. sendMessage uses supabaseAuthUserId as senderId, persists to messages table, and supports mobile image MIME normalization', async () => {
    const AUTH_UID = '11111111-1111-4111-8111-111111111111';
    const OTHER_UID = '22222222-2222-4222-8222-222222222222';
    const CONV_ID = '33333333-3333-4333-8333-333333333333';
    const insertedPayloads: Array<Record<string, unknown>> = [];
    const uploadedOpts: Array<{ bucket: string; path: string; contentType: string }> = [];

    const mockClient = {
      auth: {
        onAuthStateChange: vi.fn(() => ({
          data: { subscription: { unsubscribe: vi.fn() } },
        })),
        getSession: vi.fn(async () => ({
          data: { session: { user: { id: AUTH_UID }, access_token: 'jwt-token' } },
        })),
      },
      from: vi.fn((table: string) => {
        if (table === 'messages') {
          return {
            insert: (payload: Record<string, unknown>) => {
              insertedPayloads.push(payload);
              return {
                select: () => ({
                  single: async () => ({
                    data: {
                      ...payload,
                      created_at: '2026-12-06T12:00:00.000Z',
                      deleted_at: null,
                      edited_at: null,
                    },
                    error: null,
                  }),
                }),
              };
            },
          };
        }
        return {};
      }),
      storage: {
        from: vi.fn((bucket: string) => ({
          upload: vi.fn(async (path: string, _blob: Blob, opts: { contentType: string }) => {
            uploadedOpts.push({ bucket, path, contentType: opts.contentType });
            return { error: null };
          }),
          createSignedUrl: vi.fn(async (path: string) => ({
            data: { signedUrl: `https://signed.local/${bucket}/${path}` },
            error: null,
          })),
        })),
      },
    };

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockClient,
    }));

    const [{ state }, { uploadChatMediaInSupabase }, { uploadSupportAttachmentInSupabase }] =
      await Promise.all([
        import('../src/state.ts'),
        import('../src/services/supabaseChatService.ts'),
        import('../src/services/supabaseStorageService.ts'),
      ]);

    const internal = state as unknown as {
      supabaseSession: unknown;
      supabaseAuthUserId: string | null;
      user: { id: string; name: string };
      conversations: Conversation[];
      activeConversationId: string | null;
    };
    internal.supabaseSession = { user: { id: AUTH_UID } };
    internal.supabaseAuthUserId = AUTH_UID;
    // Simulate lagged user.id differing from auth UID: actorId must still match AUTH_UID
    internal.user = { id: 'lagged-user-id', name: 'أحمد' };
    internal.conversations = [
      {
        id: CONV_ID,
        requestId: '55555555-5555-4555-8555-555555555555',
        otherUserId: OTHER_UID,
        otherUserName: 'ندى',
        otherUserAvatar: '',
        petId: '66666666-6666-4666-8666-666666666666',
        petName: 'بندق',
        petPhoto: '',
        petType: 'mating',
        lastMessage: '',
        lastMessageTime: 'الآن',
        unreadCount: 0,
        ownerPrivacy: 'private',
        messages: [],
      },
    ];
    internal.activeConversationId = CONV_ID;

    state.sendMessage('أهلاً يا فندم');
    await Promise.resolve();
    await Promise.resolve();

    expect(insertedPayloads).toHaveLength(1);
    expect(insertedPayloads[0].sender_id).toBe(AUTH_UID);
    expect(insertedPayloads[0].conversation_id).toBe(CONV_ID);
    expect(insertedPayloads[0].text).toBe('أهلاً يا فندم');

    // image/jpg must normalize to image/jpeg for both chat-media and support-attachments
    const jpgBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpg' });
    const chatUp = await uploadChatMediaInSupabase({
      conversationId: CONV_ID,
      senderId: AUTH_UID,
      blob: jpgBlob,
      mimeType: 'image/jpg',
      fileName: 'photo.JPG',
    });
    expect(chatUp.success).toBe(true);
    expect(uploadedOpts[0]).toMatchObject({ bucket: 'chat-media', contentType: 'image/jpeg' });

    const supportUp = await uploadSupportAttachmentInSupabase({
      userId: AUTH_UID,
      blob: jpgBlob,
      mimeType: 'image/jpg',
      fileName: 'screen.jpg',
    });
    expect(supportUp.success).toBe(true);
    expect(uploadedOpts[1]).toMatchObject({
      bucket: 'support-attachments',
      contentType: 'image/jpeg',
    });

    // Oversized chat-media > 25 MB returns typed error immediately
    const hugeBlob = { size: 27 * 1024 * 1024, type: 'image/jpeg' } as Blob;
    const tooBig = await uploadChatMediaInSupabase({
      conversationId: CONV_ID,
      senderId: AUTH_UID,
      blob: hugeBlob,
      mimeType: 'image/jpeg',
    });
    expect(tooBig.success).toBe(false);
    expect(tooBig.errorCategory).toBe('file_too_large');
  });

  it('4. ChatView classifies Android WebView image picks without MIME type (empty / octet-stream) using filename extension', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const originalFileReader = globalThis.FileReader;
    class MockFileReader {
      result: string | null = null;
      onload: ((ev: { target: { result: string } }) => void) | null = null;
      readAsDataURL() {
        this.result = 'data:image/jpeg;base64,/9j/4AAQ';
        this.onload?.({ target: { result: this.result } });
      }
    }
    vi.stubGlobal('FileReader', MockFileReader as unknown as typeof FileReader);

    const [{ state }, { renderChatView, attachChatEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/ChatView.ts'),
    ]);

    const internal = state as unknown as { conversations: Conversation[]; activeConversationId: string | null };
    internal.conversations = [
      {
        id: 'conv-chatview-1',
        requestId: 'req-cv-1',
        otherUserId: 'u2',
        otherUserName: 'سارة',
        otherUserAvatar: '',
        petId: 'p1',
        petName: 'بسبوس',
        petPhoto: '',
        petType: 'mating',
        lastMessage: '',
        lastMessageTime: 'الآن',
        unreadCount: 0,
        ownerPrivacy: 'private',
        messages: [],
      },
    ];
    internal.activeConversationId = 'conv-chatview-1';

    document.body.innerHTML = renderChatView();
    attachChatEvents();

    const fileInput = document.getElementById('chat-file-picker') as HTMLInputElement;
    const mobileImageFile = new File([new Uint8Array([1, 2, 3])], 'IMG_20261206.jpg', {
      type: 'application/octet-stream',
    });
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      value: [mobileImageFile],
    });

    fileInput.dispatchEvent(new Event('change'));
    await Promise.resolve();

    const previewImg = document.querySelector('#chat-media-preview-slot img') as HTMLImageElement | null;
    expect(previewImg).not.toBeNull();

    vi.stubGlobal('FileReader', originalFileReader);
  });

  it('5. ContactView preserves typed subject, message, and category across re-renders, attachment changes, and failed submits, clearing only on success or Back', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderContactView, attachContactEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/ContactView.ts'),
    ]);

    state.setOwnerDetailsCompleted('أحمد', 'القاهرة', '01012345678', 'male', 'القاهرة');
    state.openContactView();

    const rerenderView = () => {
      document.body.innerHTML = renderContactView();
      attachContactEvents();
    };

    rerenderView();

    // Select chip & type custom text + message
    const techChip = document.querySelector<HTMLButtonElement>('[data-subject-chip="مشكلة تقنية"]')!;
    techChip.click();

    const msgBox = document.getElementById('contact-message') as HTMLTextAreaElement;
    msgBox.value = 'الشات مش بيوصل صور من الموبايل';
    msgBox.dispatchEvent(new Event('input'));

    // Simulate WebView / state.notify() re-render (e.g. picking image on Android)
    rerenderView();
    expect((document.getElementById('contact-subject') as HTMLInputElement).value).toBe('مشكلة تقنية');
    expect((document.getElementById('contact-category') as HTMLInputElement).value).toBe('technical');
    expect((document.getElementById('contact-message') as HTMLTextAreaElement).value).toBe(
      'الشات مش بيوصل صور من الموبايل'
    );

    // Failed submit MUST preserve everything
    const submitSpy = vi.spyOn(state, 'submitSupportMessage');
    submitSpy.mockResolvedValueOnce({
      success: false,
      errorMessage: 'تعذر الاتصال بالسيرفر مؤقتاً',
    });

    document.getElementById('contact-form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();

    expect((document.getElementById('contact-subject') as HTMLInputElement).value).toBe('مشكلة تقنية');
    expect((document.getElementById('contact-message') as HTMLTextAreaElement).value).toBe(
      'الشات مش بيوصل صور من الموبايل'
    );
    expect(document.getElementById('contact-error-msg')?.textContent).toContain('تعذر الاتصال');

    // Successful submit MUST clear draft
    submitSpy.mockResolvedValueOnce({
      success: true,
      emailSent: true,
    });
    document.getElementById('contact-form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();

    rerenderView();
    expect((document.getElementById('contact-subject') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('contact-message') as HTMLTextAreaElement).value).toBe('');
  });

  it('6. Privacy Policy and Terms modals have empty bodies while keeping titles, close/confirm buttons, and drawer links functional', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [
      { state },
      { renderProfileView, renderProfileOverlayModals, attachProfileEvents, attachProfileOverlayEvents },
    ] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/ProfileView.ts'),
    ]);

    state.setOwnerDetailsCompleted('منى', 'الإسكندرية', '01112345678', 'female', 'الإسكندرية');
    state.setOnboardingStep('completed');
    state.setCurrentTab('profile');
    state.setSettingsOpen(true);

    const renderFullProfile = () => {
      document.body.innerHTML = `${renderProfileView()}${renderProfileOverlayModals()}`;
      attachProfileEvents();
      attachProfileOverlayEvents();
    };

    renderFullProfile();

    // Click Privacy Policy drawer button
    document.querySelector<HTMLButtonElement>('[data-drawer-action="privacy"]')!.click();
    renderFullProfile();

    expect(document.body.textContent).toContain('سياسة الخصوصية');
    const privacyBody = document.getElementById('privacy-policy-modal-body');
    expect(privacyBody).not.toBeNull();
    expect(privacyBody!.textContent?.trim()).toBe('');
    expect(document.getElementById('close-drawer-submodal-btn')).not.toBeNull();
    expect(document.getElementById('confirm-drawer-submodal-btn')).not.toBeNull();

    // Confirm closes submodal, then open Terms modal
    document.getElementById('confirm-drawer-submodal-btn')!.click();
    renderFullProfile();
    expect(document.getElementById('privacy-policy-modal-body')).toBeNull();

    document.querySelector<HTMLButtonElement>('[data-drawer-action="terms"]')!.click();
    renderFullProfile();

    expect(document.body.textContent).toContain('الشروط والأحكام');
    const termsBody = document.getElementById('terms-modal-body');
    expect(termsBody).not.toBeNull();
    expect(termsBody!.textContent?.trim()).toBe('');
  });

  it('7. PushNotificationService handles Android token lifecycle, foreground suppression, deep-link tap navigation, and signout deactivation', async () => {
    const listeners: Record<string, (ev: unknown) => void> = {};
    const mockPlugin = {
      checkPermissions: vi.fn(
        async (): Promise<{ receive: 'prompt' | 'denied' | 'granted' }> => ({ receive: 'prompt' })
      ),
      requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      register: vi.fn(async () => {
        listeners.registration?.({ value: 'fcm_token_android_1234567890abcdef' });
      }),
      addListener: vi.fn((eventName: string, fn: (ev: unknown) => void) => {
        listeners[eventName] = fn;
        return { remove: vi.fn() };
      }),
    };

    const upsertRows: Array<Record<string, unknown>> = [];
    const updateCalls: Array<{ values: Record<string, unknown>; eqs: Record<string, unknown> }> = [];
    const mockClient = {
      from: vi.fn((table: string) => {
        if (table === 'user_push_tokens') {
          return {
            upsert: vi.fn(async (payload: Record<string, unknown>) => {
              upsertRows.push(payload);
              return { error: null };
            }),
            update: vi.fn((values: Record<string, unknown>) => {
              const eqs: Record<string, unknown> = {};
              const builder = {
                eq: (col: string, val: unknown) => {
                  eqs[col] = val;
                  return builder;
                },
                then: (resolve: (res: { error: null }) => void) => {
                  updateCalls.push({ values, eqs });
                  resolve({ error: null });
                },
              };
              return builder;
            }),
          };
        }
        return {};
      }),
    };

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockClient,
    }));

    const pushSvc = await import('../src/services/pushNotificationService.ts');
    pushSvc.setCachedAndroidPushTokenForTests(null);

    const USER_ID = '11111111-1111-4111-8111-111111111111';
    const CONV_ACTIVE = '33333333-3333-4333-8333-333333333333';
    const CONV_OTHER = '77777777-7777-4777-8777-777777777777';

    const onForeground = vi.fn();
    const onTap = vi.fn();
    const cleanup = await pushSvc.initAndroidPushNotifications({
      pluginOverride: mockPlugin,
      getContext: () => ({
        currentTab: 'chat',
        activeConversationId: CONV_ACTIVE,
        notificationsEnabled: true,
      }),
      onTokenReceived: async (token) => {
        await pushSvc.upsertPushTokenInSupabase({ userId: USER_ID, token, platform: 'android' });
      },
      onForegroundNotification: onForeground,
      onNotificationTap: onTap,
    });

    const regResult = await pushSvc.ensureAndroidPushRegistered({
      userId: USER_ID,
      notificationsEnabled: true,
      pluginOverride: mockPlugin,
    });
    await Promise.resolve();

    expect(regResult.registered).toBe(true);
    expect(upsertRows.length).toBeGreaterThanOrEqual(1);
    expect(upsertRows[0]).toMatchObject({
      user_id: USER_ID,
      token: 'fcm_token_android_1234567890abcdef',
      platform: 'android',
      is_active: true,
    });

    // Foreground push for currently open active chat is suppressed
    listeners.pushNotificationReceived?.({
      data: { type: 'new_message', targetTab: 'chat', targetConversationId: CONV_ACTIVE },
    });
    expect(onForeground).not.toHaveBeenCalled();

    // Foreground push for a different chat passes through
    listeners.pushNotificationReceived?.({
      data: { type: 'new_message', targetTab: 'chat', targetConversationId: CONV_OTHER },
    });
    expect(onForeground).toHaveBeenCalledTimes(1);

    // Notification tap deep-links with parsed conversation ID
    listeners.pushNotificationActionPerformed?.({
      actionId: 'tap',
      notification: {
        data: {
          type: 'mating_approved',
          targetTab: 'chat',
          targetSubTab: 'chats',
          targetConversationId: CONV_OTHER,
        },
      },
    });
    expect(onTap).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'mating_approved',
        targetConversationId: CONV_OTHER,
      })
    );

    // Deactivation marks token inactive
    const deactivated = await pushSvc.deactivatePushTokenInSupabase({
      userId: USER_ID,
      token: 'fcm_token_android_1234567890abcdef',
    });
    expect(deactivated).toBe(true);
    expect(updateCalls[0].values.is_active).toBe(false);
    expect(updateCalls[0].eqs.user_id).toBe(USER_ID);
    cleanup();
  });

  it('8. Edge Function send-push-notification enforces auth, excludes sender, respects mute & disabled settings, dispatches FCM HTTP v1, and deactivates UNREGISTERED tokens', async () => {
    const RECIPIENT_ID = '11111111-1111-4111-8111-111111111111';
    const SENDER_ID = '22222222-2222-4222-8222-222222222222';
    const CONV_ID = '33333333-3333-4333-8333-333333333333';

    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-secret');
    vi.stubEnv('PUSH_WEBHOOK_SECRET', 'webhook-secret-xyz');
    vi.stubEnv(
      'FIREBASE_SERVICE_ACCOUNT_JSON',
      JSON.stringify({
        project_id: 'quixotic-binder-sgt36',
        client_email: 'fcm@example.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
      })
    );

    vi.doMock('https://esm.sh/@supabase/supabase-js@2.49.1', () => ({
      createClient: vi.fn(),
    }));

    const { handlePushNotificationRequest } = await import(
      '../supabase/functions/send-push-notification/index.ts'
    );

    // 1. Unauthorized caller without webhook secret / service role is blocked (401)
    const unauthRes = await handlePushNotificationRequest(
      new Request('https://fn.local/send-push-notification', {
        method: 'POST',
        headers: { Authorization: 'Bearer normal-user-jwt' },
        body: JSON.stringify({ user_id: RECIPIENT_ID, type: 'new_message', title: 't', body: 'b' }),
      })
    );
    expect(unauthRes.status).toBe(401);

    let notificationsEnabled = true;
    let isMuted = false;
    const deactivatedTokenIds: string[] = [];
    const outboxUpdates: Array<Record<string, unknown>> = [];
    const sentFcmPayloads: Array<Record<string, unknown>> = [];

    const mockAdminClient = {
      from: (table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { notifications_enabled: notificationsEnabled, deleted_at: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'conversation_user_state') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { is_muted: isMuted },
                    error: null,
                  }),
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
                    data: [
                      { id: 'tok-valid', token: 'fcm-token-valid-123456' },
                      { id: 'tok-stale', token: 'fcm-token-stale-123456' },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
            update: () => ({
              in: async (_col: string, ids: string[]) => {
                deactivatedTokenIds.push(...ids);
                return { error: null };
              },
            }),
          };
        }
        return {
          update: (values: Record<string, unknown>) => ({
            eq: async () => {
              outboxUpdates.push(values);
              return { error: null };
            },
          }),
        };
      },
    };

    const deps = {
      createAdminClient: () => mockAdminClient as never,
      mintAccessToken: async () => 'oauth-access-token',
      sendFcmMessage: async ({
        payload,
      }: {
        projectId: string;
        accessToken: string;
        payload: Record<string, unknown>;
      }) => {
        sentFcmPayloads.push(payload);
        const msgToken = (payload.message as { token: string }).token;
        if (msgToken === 'fcm-token-stale-123456') {
          return { ok: false, status: 404, errorCode: 'UNREGISTERED', errorMessage: 'NotRegistered' };
        }
        return { ok: true, status: 200 };
      },
    };

    // 2. Sender exclusion
    const selfRes = await handlePushNotificationRequest(
      new Request('https://fn.local/send-push-notification', {
        method: 'POST',
        headers: { 'x-webhook-secret': 'webhook-secret-xyz' },
        body: JSON.stringify({
          user_id: SENDER_ID,
          senderId: SENDER_ID,
          type: 'new_message',
          title: 'رسالة جديدة',
          body: 'أهلاً',
        }),
      }),
      deps
    );
    expect(await selfRes.json()).toMatchObject({ ok: true, skipped: 'sender_excluded' });

    // 3. Conversation muted skip
    isMuted = true;
    const mutedRes = await handlePushNotificationRequest(
      new Request('https://fn.local/send-push-notification', {
        method: 'POST',
        headers: { 'x-webhook-secret': 'webhook-secret-xyz' },
        body: JSON.stringify({
          user_id: RECIPIENT_ID,
          senderId: SENDER_ID,
          type: 'new_message',
          target_conversation_id: CONV_ID,
          title: 'رسالة جديدة',
          body: 'أهلاً',
        }),
      }),
      deps
    );
    expect(await mutedRes.json()).toMatchObject({ ok: true, skipped: 'conversation_muted' });

    // 4. Successful FCM dispatch + UNREGISTERED stale token deactivation
    isMuted = false;
    notificationsEnabled = true;
    const okRes = await handlePushNotificationRequest(
      new Request('https://fn.local/send-push-notification', {
        method: 'POST',
        headers: { Authorization: 'Bearer service-role-secret' },
        body: JSON.stringify({
          table: 'push_notification_outbox',
          record: {
            id: 'outbox-1',
            recipient_user_id: RECIPIENT_ID,
            sender_user_id: SENDER_ID,
            event_type: 'new_message',
            title: 'رسالة جديدة من ندى',
            body: 'أهلاً بيك',
            target_tab: 'chat',
            target_sub_tab: 'chats',
            target_conversation_id: CONV_ID,
          },
        }),
      }),
      deps
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({
      ok: true,
      sentCount: 1,
      deactivatedTokens: 1,
    });
    expect(deactivatedTokenIds).toEqual(['tok-stale']);
    expect(sentFcmPayloads[0]).toMatchObject({
      message: {
        notification: { title: 'رسالة جديدة من ندى', body: 'أهلاً بيك' },
        android: {
          priority: 'high',
          collapse_key: `conv_${CONV_ID}`,
        },
        data: {
          type: 'new_message',
          targetTab: 'chat',
          targetConversationId: CONV_ID,
        },
      },
    });
    expect(outboxUpdates[0]).toMatchObject({ status: 'sent' });
  });

  it('9. attachLongPress does NOT trigger vibration so vibration remains exclusive to Meow logo taps', async () => {
    vi.useFakeTimers();
    const vibrateMock = vi.fn(() => true);
    Object.defineProperty(window.navigator, 'vibrate', {
      configurable: true,
      value: vibrateMock,
    });

    const { attachLongPress } = await import('../src/utils/touchGestures.ts');
    const card = document.createElement('div');
    document.body.appendChild(card);

    const onTrigger = vi.fn();
    attachLongPress(card, onTrigger, { delayMs: 400 });

    const touchEvent = new Event('touchstart', { bubbles: true }) as Event & {
      touches: Array<{ clientX: number; clientY: number }>;
    };
    Object.defineProperty(touchEvent, 'touches', {
      value: [{ clientX: 50, clientY: 50 }],
    });
    card.dispatchEvent(touchEvent);

    await vi.advanceTimersByTimeAsync(450);
    expect(onTrigger).toHaveBeenCalledTimes(1);
    expect(vibrateMock).not.toHaveBeenCalled();
  });

  it('10. ChatView microphone permission is requested ONLY when starting recording and handles denial cleanly without looping', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const getUserMediaMock = vi.fn(async () => {
      const err = new Error('Permission denied by user');
      err.name = 'NotAllowedError';
      throw err;
    });

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    });
    vi.stubGlobal('MediaRecorder', class MockRecorder {} as unknown as typeof MediaRecorder);

    const [{ state }, { renderChatView, attachChatEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/ChatView.ts'),
    ]);

    const internal = state as unknown as {
      conversations: Conversation[];
      activeConversationId: string | null;
    };
    internal.conversations = [
      {
        id: 'conv-mic-1',
        requestId: 'req-mic-1',
        otherUserId: 'u2',
        otherUserName: 'سارة',
        otherUserAvatar: '',
        petId: 'p1',
        petName: 'لوز',
        petPhoto: '',
        petType: 'mating',
        lastMessage: '',
        lastMessageTime: 'الآن',
        unreadCount: 0,
        ownerPrivacy: 'private',
        messages: [],
      },
    ];
    internal.activeConversationId = 'conv-mic-1';

    document.body.innerHTML = renderChatView();
    attachChatEvents();

    // Opening chat MUST NOT request microphone permission
    expect(getUserMediaMock).not.toHaveBeenCalled();

    // Tapping mic button requests getUserMedia once, catches denial, shows App Settings toast
    const actionBtn = document.getElementById('chat-action-btn') as HTMLButtonElement;
    actionBtn.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(getUserMediaMock).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('إعدادات الهاتف');
    // Must not have added a fallback voice message after denial
    expect(state.getConversations()[0].messages).toHaveLength(0);
  });

  it('11. ensureAndroidPushRegistered respects promptIfNeeded=false at startup and never repeats prompts when denied', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const checkPermissions = vi.fn(
      async (): Promise<{ receive: 'prompt' | 'denied' | 'granted' }> => ({ receive: 'prompt' })
    );
    const requestPermissions = vi.fn(async () => ({ receive: 'denied' as const }));
    const register = vi.fn(async () => undefined);
    const mockPlugin = {
      checkPermissions,
      requestPermissions,
      register,
      addListener: vi.fn(() => ({ remove: vi.fn() })),
    };

    const pushSvc = await import('../src/services/pushNotificationService.ts');
    const USER_ID = '11111111-1111-4111-8111-111111111111';

    // Startup hydration with promptIfNeeded=false defers prompting
    const deferred = await pushSvc.ensureAndroidPushRegistered({
      userId: USER_ID,
      notificationsEnabled: true,
      promptIfNeeded: false,
      pluginOverride: mockPlugin,
    });
    expect(deferred).toMatchObject({
      registered: false,
      reason: 'permission_prompt_deferred',
      permissionState: 'prompt',
    });
    expect(requestPermissions).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();

    // Explicit user trigger prompts once; after denied, subsequent checks do NOT prompt again
    const explicitDenied = await pushSvc.ensureAndroidPushRegistered({
      userId: USER_ID,
      notificationsEnabled: true,
      promptIfNeeded: true,
      pluginOverride: mockPlugin,
    });
    expect(explicitDenied).toMatchObject({
      registered: false,
      reason: 'permission_denied',
      permissionState: 'denied',
    });
    expect(requestPermissions).toHaveBeenCalledTimes(1);

    checkPermissions.mockResolvedValueOnce({ receive: 'denied' as const });
    const repeated = await pushSvc.ensureAndroidPushRegistered({
      userId: USER_ID,
      notificationsEnabled: true,
      promptIfNeeded: true,
      pluginOverride: mockPlugin,
    });
    expect(repeated).toMatchObject({
      registered: false,
      reason: 'permission_denied',
    });
    expect(requestPermissions).toHaveBeenCalledTimes(1);
  });
});
