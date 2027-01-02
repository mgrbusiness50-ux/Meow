import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../src/types.ts';
import type { DbMessageRow } from '../src/services/supabaseMappers.ts';

function makeConversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'conv-chat-enh-1',
    requestId: 'req-chat-enh-1',
    otherUserId: 'user-other-2',
    otherUserName: 'سارة محمود',
    otherUserAvatar: 'https://example.com/sara.jpg',
    petId: 'pet-enh-1',
    petName: 'بندق',
    petPhoto: 'https://example.com/bondok.jpg',
    petType: 'adoption',
    lastMessage: 'أهلاً بك',
    lastMessageTime: '10:00 ص',
    unreadCount: 0,
    ownerPrivacy: overrides.ownerPrivacy ?? 'private',
    messages: [
      {
        id: 'msg-own-text-1',
        conversationId: 'conv-chat-enh-1',
        senderId: 'me',
        senderName: 'أنت',
        text: 'أهلاً بك',
        type: 'text',
        timestamp: '10:00 ص',
        createdAtMs: 1_700_000_000_000,
        isFromUser: true,
        status: 'sent',
        localStatus: 'sent',
      },
      {
        id: 'msg-other-text-2',
        conversationId: 'conv-chat-enh-1',
        senderId: 'user-other-2',
        senderName: 'سارة محمود',
        text: 'منور يا فندم',
        type: 'text',
        timestamp: '10:01 ص',
        createdAtMs: 1_700_000_060_000,
        isFromUser: false,
        status: 'read',
        localStatus: 'sent',
      },
      {
        id: 'msg-own-image-3',
        conversationId: 'conv-chat-enh-1',
        senderId: 'me',
        senderName: 'أنت',
        type: 'image',
        fileUrl: 'https://example.com/cat.jpg',
        text: 'صورة بندق',
        timestamp: '10:02 ص',
        createdAtMs: 1_700_000_120_000,
        isFromUser: true,
        status: 'sent',
        localStatus: 'sent',
      },
      {
        id: 'msg-system-4',
        conversationId: 'conv-chat-enh-1',
        senderId: 'system',
        senderName: 'Meow',
        text: 'بدأت المحادثة',
        type: 'text',
        timestamp: '09:59 ص',
        createdAtMs: 1_699_999_940_000,
        isFromUser: false,
        status: 'read',
        localStatus: 'sent',
      },
    ],
    ...overrides,
  };
}

describe('Meow Chat Enhancements, Media Upload, Realtime Auth & Contact Us', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
    delete document.documentElement.dataset.meowInteractionsReady;
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseChatService.ts');
    vi.doUnmock('../src/services/supabaseDataService.ts');
    document.body.innerHTML = '';
    delete document.documentElement.dataset.meowInteractionsReady;
  });

  it('1. Edits own text message with original timestamp preserved, updates lastMessage, renders badge, and blocks invalid targets', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderChatView, attachChatEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/ChatView.ts'),
    ]);

    const conv = makeConversation();
    (state as any).conversations = [conv];
    state.setActiveConversationId(conv.id);

    const editOwnRes = await state.editMessage(conv.id, 'msg-own-text-1', 'أهلاً بك بعد التعديل');
    expect(editOwnRes.success).toBe(true);

    const editedMsg = conv.messages.find((m) => m.id === 'msg-own-text-1');
    expect(editedMsg?.text).toBe('أهلاً بك بعد التعديل');
    expect(editedMsg?.editedAt).toBeTruthy();
    expect(editedMsg?.timestamp).toBe('10:00 ص');
    expect(editedMsg?.createdAtMs).toBe(1_700_000_000_000);

    // Block editing others', media, and system messages
    const otherRes = await state.editMessage(conv.id, 'msg-other-text-2', 'تغيير غير مسموح');
    expect(otherRes.success).toBe(false);
    const imgRes = await state.editMessage(conv.id, 'msg-own-image-3', 'تغيير صورة');
    expect(imgRes.success).toBe(false);
    const sysRes = await state.editMessage(conv.id, 'msg-system-4', 'تغيير نظام');
    expect(sysRes.success).toBe(false);
    const emptyRes = await state.editMessage(conv.id, 'msg-own-text-1', '   ');
    expect(emptyRes.success).toBe(false);

    // Editing latest text message updates conv.lastMessage
    const tailTextMsgId = 'msg-own-tail-5';
    conv.messages.push({
      id: tailTextMsgId,
      conversationId: conv.id,
      senderId: 'me',
      senderName: 'أنت',
      text: 'آخر رسالة',
      type: 'text',
      timestamp: '10:05 ص',
      createdAtMs: 1_700_000_300_000,
      isFromUser: true,
      status: 'sent',
      localStatus: 'sent',
    });
    const tailEditRes = await state.editMessage(conv.id, tailTextMsgId, 'آخر رسالة معدلة');
    expect(tailEditRes.success).toBe(true);
    expect(conv.lastMessage).toBe('آخر رسالة معدلة');

    // UI shows edit badge & inline #chat-edit-bar when edit button is clicked
    const host = document.createElement('div');
    host.innerHTML = renderChatView();
    document.body.appendChild(host);
    attachChatEvents();

    expect(host.querySelector('.chat-msg-edited-badge')?.textContent).toContain('تم التعديل');
    // No visible static edit/delete/reply/copy buttons below bubbles
    expect(host.querySelector('.chat-msg-edit-btn')).toBeNull();
    expect(host.querySelector('.chat-msg-delete-btn')).toBeNull();
    expect(host.querySelector('.chat-msg-reply-btn')).toBeNull();
    expect(host.querySelector('.chat-msg-copy-btn')).toBeNull();

    // Opening selection header on other user's message must NOT include Edit or Delete
    const otherBubble = host.querySelector<HTMLElement>(
      '.chat-msg-bubble[data-msg-bubble-id="msg-other-text-2"]'
    );
    expect(otherBubble).not.toBeNull();
    expect(host.querySelector('.chat-msg-menu-trigger')).toBeNull();
    otherBubble?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const selectionBar = document.getElementById('chat-header-selection-bar');
    expect(selectionBar?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('chat-selection-reply-btn')?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('chat-selection-copy-btn')?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('chat-selection-edit-btn')?.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('chat-selection-delete-btn')?.classList.contains('hidden')).toBe(true);
    document.getElementById('chat-selection-cancel-btn')?.click();

    // Opening selection header on own text message exposes Edit & Delete alongside Reply & Copy
    const ownBubble = host.querySelector<HTMLElement>(
      `.chat-msg-bubble[data-msg-bubble-id="${tailTextMsgId}"]`
    );
    expect(ownBubble).not.toBeNull();
    ownBubble?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const editActionBtn = document.getElementById('chat-selection-edit-btn') as HTMLButtonElement | null;
    expect(editActionBtn?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('chat-selection-delete-btn')?.classList.contains('hidden')).toBe(false);

    editActionBtn?.click();
    const editBar = document.getElementById('chat-edit-bar');
    const editInput = document.getElementById('chat-edit-input') as HTMLInputElement | null;
    expect(editBar).not.toBeNull();
    expect(editBar?.classList.contains('hidden')).toBe(false);
    expect(editInput?.value).toBe('آخر رسالة معدلة');

    if (editInput) editInput.value = 'تم حفظ التعديل من الواجهة';
    document.getElementById('chat-confirm-edit-btn')?.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(conv.messages.find((m) => m.id === tailTextMsgId)?.text).toBe('تم حفظ التعديل من الواجهة');
  });

  it('2. Soft-deletes own message, updates lastMessage, clears media fields, and blocks deleting others or deleted rows', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { state } = await import('../src/state.ts');
    const conv = makeConversation();
    (state as any).conversations = [conv];

    const otherDel = await state.softDeleteMessage(conv.id, 'msg-other-text-2');
    expect(otherDel.success).toBe(false);

    // Delete latest message
    conv.messages.push({
      id: 'msg-own-last-del',
      conversationId: conv.id,
      senderId: 'me',
      senderName: 'أنت',
      type: 'video',
      fileUrl: 'https://example.com/clip.mp4',
      storagePath: 'conv/me/clip.mp4',
      fileName: 'clip.mp4',
      timestamp: '10:06 ص',
      createdAtMs: 1_700_000_360_000,
      isFromUser: true,
      status: 'sent',
      localStatus: 'sent',
    });

    const delRes = await state.softDeleteMessage(conv.id, 'msg-own-last-del');
    expect(delRes.success).toBe(true);
    const deletedMsg = conv.messages.find((m) => m.id === 'msg-own-last-del');
    expect(deletedMsg?.deletedAt).toBeTruthy();
    expect(deletedMsg?.text).toBe('اتمسحت الرسالة دي');
    expect(deletedMsg?.fileUrl).toBeUndefined();
    expect(deletedMsg?.storagePath).toBeUndefined();
    expect(conv.lastMessage).toBe('تم مسح الرسالة');

    const secondDel = await state.softDeleteMessage(conv.id, 'msg-own-last-del');
    expect(secondDel.success).toBe(false);
  });

  it('3. Handles realtime UPDATE without duplicating messages and maps edited_at + video previews accurately', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { mapDbMessageToModel, formatDbMessagePreview }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/services/supabaseMappers.ts'),
    ]);

    const row: DbMessageRow = {
      id: 'rt-msg-1',
      conversation_id: 'conv-rt-1',
      sender_id: 'user-other-9',
      type: 'text',
      text: 'رسالة معدلة عبر الوقت الفعلي',
      edited_at: '2026-12-03T12:05:00.000Z',
      deleted_at: null,
      status: 'delivered',
      is_system: false,
      created_at: '2026-12-03T12:00:00.000Z',
    };

    const mapped = mapDbMessageToModel(row, 'user-me-1');
    expect(mapped.editedAt).toBe('2026-12-03T12:05:00.000Z');
    expect(mapped.isFromUser).toBe(false);

    expect(
      formatDbMessagePreview({
        ...row,
        type: 'video',
        text: null,
        edited_at: null,
      })
    ).toBe('🎬 فيديو');

    const conv = makeConversation({
      id: 'conv-rt-1',
      messages: [
        {
          id: 'rt-msg-1',
          conversationId: 'conv-rt-1',
          senderId: 'user-other-9',
          senderName: 'سارة محمود',
          text: 'الرسالة قبل التعديل',
          type: 'text',
          timestamp: '12:00 م',
          createdAtMs: Date.parse('2026-12-03T12:00:00.000Z'),
          isFromUser: false,
          status: 'sent',
          localStatus: 'sent',
        },
      ],
    });
    (state as any).conversations = [conv];
    (state as any).supabaseAuthUserId = 'user-me-1';

    await (state as any).handleRealtimeMessageEvent('user-me-1', 'UPDATE', row);
    expect(conv.messages).toHaveLength(1);
    expect(conv.messages[0].text).toBe('رسالة معدلة عبر الوقت الفعلي');
    expect(conv.messages[0].editedAt).toBe('2026-12-03T12:05:00.000Z');
    expect(conv.messages[0].status).toBe('delivered');
  });

  it('4. Validates video & Word documents and sends video & direct audio Blob attachments cleanly', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ validateUploadedFile }, { state }] = await Promise.all([
      import('../src/utils/sanitize.ts'),
      import('../src/state.ts'),
    ]);

    const mp4File = new File([new Uint8Array(1024)], 'playful-cat.mp4', { type: 'video/mp4' });
    expect(validateUploadedFile(mp4File, 'video').valid).toBe(true);

    const webmFile = new File([new Uint8Array(1024)], 'dog.webm', { type: 'video/webm' });
    expect(validateUploadedFile(webmFile, 'video').valid).toBe(true);

    const hugeVideo = new File([new Uint8Array(10)], 'huge.mp4', { type: 'video/mp4' });
    Object.defineProperty(hugeVideo, 'size', { value: 26 * 1024 * 1024 });
    expect(validateUploadedFile(hugeVideo, 'video').valid).toBe(false);

    const docxFile = new File([new Uint8Array(512)], 'vet-report.docx', { type: '' });
    expect(validateUploadedFile(docxFile, 'document').valid).toBe(true);

    const badExe = new File([new Uint8Array(128)], 'script.exe', {
      type: 'application/x-msdownload',
    });
    expect(validateUploadedFile(badExe, 'document').valid).toBe(false);

    const conv = makeConversation();
    (state as any).conversations = [conv];
    (state as any).currentTab = 'chat';
    (state as any).activeConversationId = conv.id;

    const videoSend = await state.sendChatFileAttachmentAsync({
      conversationId: conv.id,
      file: mp4File,
      kind: 'video',
      caption: 'لقطة لطيفة',
    });
    expect(videoSend.success).toBe(true);
    const lastVideo = conv.messages[conv.messages.length - 1];
    expect(lastVideo.type).toBe('video');
    expect(lastVideo.fileName).toBe('playful-cat.mp4');
    expect(conv.lastMessage).toContain('فيديو');

    const audioBlob = new Blob([new Uint8Array(256)], { type: 'audio/webm' });
    const audioSend = await state.sendChatAudioAttachmentAsync({
      conversationId: conv.id,
      audioBlob,
      mimeType: 'audio/webm',
      duration: 5,
      localPreviewUrl: 'blob:meow-audio-1',
    });
    expect(audioSend.success).toBe(true);
    const lastAudio = conv.messages[conv.messages.length - 1];
    expect(lastAudio.type).toBe('audio');
    expect(lastAudio.audioDuration).toBe(5);
    expect(lastAudio.audioBlobUrl).toBe('blob:meow-audio-1');
  });

  it('5. Updates realtime auth token, renders ContactView read-only fields/category/attachment, enforces anti-spam, and keeps support mapper backward compatible', async () => {
    const setAuthMock = vi.fn();
    const submitSupportMock = vi.fn().mockResolvedValue({
      success: true,
      data: {
        id: 'sup-1',
        userId: '11111111-1111-4111-8111-111111111111',
        senderName: 'ندى',
        senderEmail: 'nada@example.com',
        senderPhone: '',
        subject: 'مشكلة تقنية',
        message: 'الزر لا يستجيب',
        status: 'new',
        priority: 'normal',
        createdAt: '2026-12-03T12:00:00.000Z',
        emailSent: true,
      },
    });
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        auth: {
          getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
          onAuthStateChange: vi.fn(() => ({
            data: { subscription: { unsubscribe: vi.fn() } },
          })),
        },
        realtime: {
          setAuth: setAuthMock,
        },
      }),
    }));
    vi.doMock('../src/services/supabaseDataService.ts', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/services/supabaseDataService.ts')>();
      return {
        ...actual,
        submitSupportMessageToSupabase: submitSupportMock,
      };
    });

    const [
      { updateRealtimeAuthToken },
      { mapContactFormToSupportInsert },
      { state },
      { renderContactView, attachContactEvents },
    ] = await Promise.all([
      import('../src/services/supabaseDataService.ts'),
      import('../src/services/supabaseMappers.ts'),
      import('../src/state.ts'),
      import('../src/ui/views/ContactView.ts'),
    ]);

    updateRealtimeAuthToken('jwt-token-123');
    expect(setAuthMock).toHaveBeenCalledWith('jwt-token-123');

    const minimalPayload = mapContactFormToSupportInsert({
      userId: 'u-1',
      senderName: 'أحمد',
      senderEmail: 'ahmed@example.com',
      senderPhone: '01000000000',
      subject: 'موضوع',
      message: 'تفاصيل',
    });
    expect(Object.keys(minimalPayload)).toEqual([
      'user_id',
      'sender_name',
      'sender_email',
      'sender_phone',
      'subject',
      'message',
    ]);

    const extendedPayload = mapContactFormToSupportInsert({
      userId: 'u-1',
      senderName: 'أحمد',
      senderEmail: 'ahmed@example.com',
      senderPhone: '01000000000',
      subject: 'عطل',
      message: 'الصورة لا تظهر',
      category: 'technical',
      attachmentPath: 'u-1/screenshot.jpg',
    });
    expect(extendedPayload.category).toBe('technical');
    expect(extendedPayload.attachment_path).toBe('u-1/screenshot.jpg');

    const uid = '11111111-1111-4111-8111-111111111111';
    (state as any).supabaseAuthUserId = uid;
    (state as any).supabaseSession = { user: { id: uid } };
    (state as any).user = {
      ...state.getUser(),
      id: uid,
      name: 'ندى',
      email: 'nada@example.com',
    };

    const host = document.createElement('div');
    host.innerHTML = renderContactView();
    document.body.appendChild(host);
    attachContactEvents();

    const nameInput = document.getElementById('contact-sender-name') as HTMLInputElement | null;
    const emailInput = document.getElementById('contact-sender-email') as HTMLInputElement | null;
    const categoryInput = document.getElementById('contact-category') as HTMLInputElement | null;
    const subjectInput = document.getElementById('contact-subject') as HTMLInputElement | null;
    const attachInput = document.getElementById('contact-attachment-input') as HTMLInputElement | null;
    expect(nameInput?.readOnly).toBe(true);
    expect(nameInput?.value).toBe('ندى');
    expect(emailInput?.type).toBe('hidden');
    expect(emailInput?.value).toBe('nada@example.com');
    expect(categoryInput?.type).toBe('hidden');
    expect(categoryInput?.value).toBe('general');
    expect(attachInput).not.toBeNull();

    const techChip = host.querySelector<HTMLButtonElement>('.contact-subject-chip[data-category="technical"]');
    expect(techChip).not.toBeNull();
    techChip?.click();
    expect(subjectInput?.value).toBe('مشكلة تقنية');
    expect(categoryInput?.value).toBe('technical');

    if (subjectInput) {
      subjectInput.value = 'موضوع مخصص جديد';
      subjectInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    expect(categoryInput?.value).toBe('general');

    // Anti-spam duplicate & cooldown check on authenticated session
    const firstSubmit = await state.submitSupportMessage('مشكلة تقنية', 'الزر لا يستجيب', {
      category: 'technical',
    });
    expect(firstSubmit.success).toBe(true);
    expect(submitSupportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: uid,
        senderName: 'ندى',
        senderEmail: 'nada@example.com',
        category: 'technical',
      })
    );

    const dupSubmit = await state.submitSupportMessage('مشكلة تقنية', 'الزر لا يستجيب', {
      category: 'technical',
    });
    expect(dupSubmit.success).toBe(false);
    expect(dupSubmit.errorMessage).toContain('نفس الرسالة');

    const fastCooldownSubmit = await state.submitSupportMessage('رسالة مختلفة', 'نص جديد', {
      category: 'general',
    });
    expect(fastCooldownSubmit.success).toBe(false);
    expect(fastCooldownSubmit.errorMessage).toContain('الانتظار');

    vi.advanceTimersByTime(31_000);
    const afterCooldownSubmit = await state.submitSupportMessage('رسالة مختلفة', 'نص جديد', {
      category: 'general',
    });
    expect(afterCooldownSubmit.success).toBe(true);
  });

  it('6. Plays soft meow audio on [data-meow-logo] click without paw prints, ignores UI elements, and spawns paw trail only on empty space', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const createdAudios: HTMLAudioElement[] = [];
    const playSpy = vi.fn().mockResolvedValue(undefined);
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'audio') {
        Object.defineProperty(el, 'play', {
          configurable: true,
          value: playSpy,
        });
        createdAudios.push(el as HTMLAudioElement);
      }
      return el;
    }) as typeof document.createElement);

    const [{ state }, { renderHeader, attachHeaderEvents }, { setupGlobalInteractions }] =
      await Promise.all([
        import('../src/state.ts'),
        import('../src/ui/components/Header.ts'),
        import('../src/utils/globalInteractions.ts'),
      ]);

    state.setCurrentTab('adoption');
    const host = document.createElement('div');
    host.innerHTML = renderHeader();

    const emptyBackdrop = document.createElement('div');
    emptyBackdrop.id = 'empty-backdrop-space';

    const otherBtn = document.createElement('button');
    otherBtn.id = 'normal-unrelated-btn';
    otherBtn.type = 'button';

    const textInput = document.createElement('input');
    textInput.type = 'text';

    const petCard = document.createElement('div');
    petCard.className = 'pet-card';
    petCard.textContent = 'كارت أليف';

    const petPhoto = document.createElement('img');
    petPhoto.src = '/assets/meow-logo.png';

    const galleryViewport = document.createElement('div');
    galleryViewport.id = 'pet-gallery-viewport';
    const gallerySlide = document.createElement('div');
    galleryViewport.appendChild(gallerySlide);

    const textParagraph = document.createElement('p');
    textParagraph.textContent = 'كلام مكتوب داخل الصفحة';

    const directTextDiv = document.createElement('div');
    directTextDiv.textContent = 'نص مباشر';

    const chatContainer = document.createElement('div');
    chatContainer.id = 'chat-messages-container';
    const chatList = document.createElement('div');
    chatList.id = 'chat-messages-list';
    const chatMsgRow = document.createElement('div');
    chatMsgRow.setAttribute('data-msg-id', 'm1');
    const chatBubble = document.createElement('div');
    chatBubble.className = 'meow-bubble-out';
    chatBubble.textContent = 'رسالة';
    chatMsgRow.appendChild(chatBubble);
    chatList.appendChild(chatMsgRow);
    chatContainer.appendChild(chatList);

    const moreDropdown = document.createElement('div');
    moreDropdown.className = 'meow-more-dropdown';
    moreDropdown.textContent = 'قائمة';

    host.append(
      emptyBackdrop,
      otherBtn,
      textInput,
      petCard,
      petPhoto,
      galleryViewport,
      textParagraph,
      directTextDiv,
      chatContainer,
      moreDropdown
    );
    document.body.appendChild(host);

    attachHeaderEvents();
    setupGlobalInteractions();

    // No autoplay on boot/setup
    expect(playSpy).not.toHaveBeenCalled();

    const headerEl = host.querySelector('#main-header') as HTMLElement;
    const headerRow1Empty = headerEl.querySelector('.justify-between') as HTMLElement;
    const headerFilterRowEmpty = host.querySelector('#header-filter-row') as HTMLElement;
    const notifBtn = host.querySelector('#header-notifications-btn') as HTMLButtonElement;
    const filterBtn = host.querySelector('#filter-toggle-btn') as HTMLButtonElement;

    // Interactive, header control buttons, text, photo, gallery, and chat bubble elements must NOT trigger audio or paw trail
    [
      otherBtn,
      notifBtn,
      filterBtn,
      textInput,
      petCard,
      petPhoto,
      gallerySlide,
      textParagraph,
      directTextDiv,
      chatBubble,
      moreDropdown,
    ].forEach((el) => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 80, clientY: 90 }));
    });
    expect(playSpy).not.toHaveBeenCalled();
    expect(document.querySelectorAll('.meow-paw-trail')).toHaveLength(0);

    // Logo click triggers clear yet gentle kitten audio WITHOUT navigating away from current tab, with ZERO paw prints
    const logoContainer = document.getElementById('header-logo-container');
    expect(logoContainer?.hasAttribute('data-meow-logo')).toBe(true);
    logoContainer?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 60, clientY: 40 }));

    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(createdAudios[0]?.volume).toBeGreaterThanOrEqual(0.5);
    expect(createdAudios[0]?.volume).toBeLessThanOrEqual(0.7);
    expect(document.querySelectorAll('.meow-paw-trail')).toHaveLength(0);
    expect(state.getCurrentTab()).toBe('adoption');

    // Empty-space click in top bar Row 1 & Row 2 filter bar spawns paw trails cleanly
    headerRow1Empty.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 190, clientY: 28 }));
    expect(document.querySelectorAll('.meow-paw-trail')).toHaveLength(1);

    vi.advanceTimersByTime(200);
    headerFilterRowEmpty.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 210, clientY: 74 }));
    expect(document.querySelectorAll('.meow-paw-trail')).toHaveLength(2);

    vi.advanceTimersByTime(650);
    expect(document.querySelectorAll('.meow-paw-trail')).toHaveLength(0);

    // Empty-space click in page AND empty space inside chat (next to bubble) spawn paw trails cleanly
    emptyBackdrop.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 120, clientY: 220 }));
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.meow-paw-trail')).toHaveLength(1);

    vi.advanceTimersByTime(200);
    chatMsgRow.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 140, clientY: 240 }));
    expect(document.querySelectorAll('.meow-paw-trail')).toHaveLength(2);

    vi.advanceTimersByTime(200);
    chatContainer.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 160, clientY: 260 }));
    expect(document.querySelectorAll('.meow-paw-trail')).toHaveLength(3);

    vi.advanceTimersByTime(650);
    expect(document.querySelectorAll('.meow-paw-trail')).toHaveLength(0);
    vi.restoreAllMocks();
  });

  it('6b. Header logo preserves current tab across all non-mating tabs and uses preloaded Web Audio low-latency path with 650ms cooldown when available', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const startSpy = vi.fn();
    const connectSpy = vi.fn();
    const resumeSpy = vi.fn().mockResolvedValue(undefined);
    const gainNodeMock = { gain: { value: 1 }, connect: connectSpy };
    const sourceNodeMock = { buffer: null as AudioBuffer | null, connect: connectSpy, start: startSpy };
    const decodedBufferMock = { duration: 0.68 } as AudioBuffer;

    class MockAudioContext {
      public state: AudioContextState = 'running';
      public destination = {} as AudioDestinationNode;
      decodeAudioData = vi.fn(async () => decodedBufferMock);
      createBufferSource = vi.fn(() => ({ ...sourceNodeMock }));
      createGain = vi.fn(() => ({ ...gainNodeMock }));
      resume = resumeSpy;
    }

    vi.stubGlobal('AudioContext', MockAudioContext);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        arrayBuffer: async () => new ArrayBuffer(16),
      }))
    );

    const vibrateMock = vi.fn(() => true);
    Object.defineProperty(window.navigator, 'vibrate', {
      configurable: true,
      value: vibrateMock,
    });

    const [
      { state },
      { renderHeader, attachHeaderEvents },
      { setupGlobalInteractions, resetGlobalInteractionsForTests },
    ] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/components/Header.ts'),
      import('../src/utils/globalInteractions.ts'),
    ]);

    resetGlobalInteractionsForTests();
    setupGlobalInteractions();
    // Flush fetch -> arrayBuffer -> decodeAudioData -> decodedLogoBuffer assignment
    for (let i = 0; i < 16; i += 1) {
      await Promise.resolve();
    }
    await vi.advanceTimersByTimeAsync(10);

    for (const tab of ['adoption', 'saved', 'chat', 'profile'] as const) {
      state.setCurrentTab(tab as never);
      document.body.innerHTML = renderHeader();
      attachHeaderEvents();

      vi.advanceTimersByTime(700);
      const logoContainer = document.getElementById('header-logo-container');
      logoContainer?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 30 }));

      // Active tab remains unchanged
      expect(state.getCurrentTab()).toBe(tab);
    }

    // Played once per cooldown-cleared tab test (4 total)
    expect(startSpy).toHaveBeenCalledTimes(4);
    expect(vibrateMock).toHaveBeenCalledTimes(4);

    // Rapid duplicate click within 650ms cooldown is ignored
    vi.advanceTimersByTime(200);
    document
      .getElementById('header-logo-container')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 30 }));
    expect(startSpy).toHaveBeenCalledTimes(4);
    expect(vibrateMock).toHaveBeenCalledTimes(4);

    resetGlobalInteractionsForTests();
    vi.unstubAllGlobals();
  });

  it('7. Blocks text selection, contextmenu, copy, cut, and dragstart across UI elements while keeping text inputs & message editing fully usable', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { setupGlobalInteractions } = await import('../src/utils/globalInteractions.ts');
    setupGlobalInteractions();

    const cardText = document.createElement('p');
    cardText.textContent = 'نص داخل كارت الحيوان';
    const readonlyInput = document.createElement('input');
    readonlyInput.type = 'text';
    readonlyInput.readOnly = true;
    readonlyInput.value = 'اسم المستخدم';

    const chatMsgInput = document.createElement('input');
    chatMsgInput.id = 'chat-message-input';
    chatMsgInput.type = 'text';
    chatMsgInput.value = 'رسالة قابلة للكتابة';

    const editTextarea = document.createElement('textarea');
    editTextarea.id = 'chat-edit-input';
    editTextarea.value = 'تعديل الرسالة';

    document.body.append(cardText, readonlyInput, chatMsgInput, editTextarea);

    for (const nonEditable of [cardText, readonlyInput]) {
      const selEv = new Event('selectstart', { bubbles: true, cancelable: true });
      nonEditable.dispatchEvent(selEv);
      expect(selEv.defaultPrevented).toBe(true);

      const ctxEv = new Event('contextmenu', { bubbles: true, cancelable: true });
      nonEditable.dispatchEvent(ctxEv);
      expect(ctxEv.defaultPrevented).toBe(true);

      const copyEv = new Event('copy', { bubbles: true, cancelable: true });
      nonEditable.dispatchEvent(copyEv);
      expect(copyEv.defaultPrevented).toBe(true);

      const cutEv = new Event('cut', { bubbles: true, cancelable: true });
      nonEditable.dispatchEvent(cutEv);
      expect(cutEv.defaultPrevented).toBe(true);

      const dragEv = new Event('dragstart', { bubbles: true, cancelable: true });
      nonEditable.dispatchEvent(dragEv);
      expect(dragEv.defaultPrevented).toBe(true);
    }

    for (const editable of [chatMsgInput, editTextarea]) {
      editable.focus();
      const selEv = new Event('selectstart', { bubbles: true, cancelable: true });
      editable.dispatchEvent(selEv);
      expect(selEv.defaultPrevented).toBe(false);

      const ctxEv = new Event('contextmenu', { bubbles: true, cancelable: true });
      editable.dispatchEvent(ctxEv);
      expect(ctxEv.defaultPrevented).toBe(false);

      const copyEv = new Event('copy', { bubbles: true, cancelable: true });
      editable.dispatchEvent(copyEv);
      expect(copyEv.defaultPrevented).toBe(false);
    }
  });

  it('8. submitSupportMessageToSupabase & ContactView distinguish delivered email vs server-saved fallback state cleanly', async () => {
    const invokeMock = vi.fn();
    const singleMock = vi.fn().mockResolvedValue({ data: { id: '33333333-3333-4333-8333-333333333333' }, error: null });

    const insertedPayloads: Record<string, unknown>[] = [];
    const lookupRows: Record<string, unknown[]> = {
      support_categories: [
        { id: '88888888-8888-4888-8888-888888888801', code: 'technical', label_ar: 'مشكلة تقنية', is_active: true, sort_order: 10 },
        { id: '88888888-8888-4888-8888-888888888802', code: 'general', label_ar: 'استفسار عام', is_active: true, sort_order: 20 },
      ],
      report_reasons: [
        { id: '88888888-8888-4888-8888-888888888811', code: 'other', label_ar: 'سبب آخر', is_active: true, sort_order: 50 },
      ],
    };
    const makeLookupChain = (rows: unknown[]) => ({
      eq: () => ({ order: async () => ({ data: rows, error: null }) }),
      order: async () => ({ data: rows, error: null }),
      then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(resolve),
    });

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        auth: {
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
          getSession: async () => ({ data: { session: null }, error: null }),
        },
        realtime: {
          setAuth: vi.fn(),
        },
        rpc: async () => ({ data: null, error: null }),
        from: (table: string) => {
          if (table !== 'support_messages') {
            return { select: () => makeLookupChain(lookupRows[table] ?? []) };
          }
          return {
            insert: (payload: Record<string, unknown>) => {
              insertedPayloads.push(payload);
              return {
                select: () => ({
                  single: singleMock,
                }),
              };
            },
          };
        },
        functions: {
          invoke: invokeMock,
        },
      }),
    }));

    const [
      { submitSupportMessageToSupabase },
      { state },
      { renderContactView, attachContactEvents },
      { clearFoundationLookupCache },
    ] = await Promise.all([
      import('../src/services/supabaseDataService.ts'),
      import('../src/state.ts'),
      import('../src/ui/views/ContactView.ts'),
      import('../src/services/foundationLookupService.ts'),
    ]);
    clearFoundationLookupCache();

    const uid = '11111111-1111-4111-8111-111111111111';

    // Case A: Edge function confirms { ok: true }
    invokeMock.mockResolvedValueOnce({ data: { ok: true }, error: null });
    const sentRes = await submitSupportMessageToSupabase({
      userId: uid,
      senderName: 'سارة',
      senderEmail: 'sara@example.com',
      senderPhone: '01000000001',
      subject: 'مشكلة تقنية',
      message: 'محتوى المشكلة',
      category: 'technical',
    });
    expect(sentRes.success).toBe(true);
    expect(insertedPayloads[0]?.category_id).toBe('88888888-8888-4888-8888-888888888801');
    expect(insertedPayloads[0]?.reply_email).toBe('sara@example.com');
    expect(sentRes.data?.emailSent).toBe(true);
    expect(sentRes.data?.warningMessage).toBeUndefined();

    // Case B: Edge function returns 503 (missing RESEND_API_KEY)
    invokeMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'Edge Function returned a non-2xx status code', context: { status: 503 } },
    });
    const pendingRes = await submitSupportMessageToSupabase({
      userId: uid,
      senderName: 'سارة',
      senderEmail: 'sara@example.com',
      senderPhone: '01000000001',
      subject: 'مشكلة تقنية',
      message: 'محتوى المشكلة',
      category: 'technical',
    });
    expect(pendingRes.success).toBe(true);
    expect(pendingRes.data?.emailSent).toBe(false);
    expect(pendingRes.data?.warningMessage).toContain('اتحفظت رسالتك');

    // Verify ContactView shows saved warning message honestly when emailSent is false
    const host = document.createElement('div');
    host.innerHTML = renderContactView();
    document.body.appendChild(host);
    attachContactEvents();

    vi.spyOn(state, 'submitSupportMessage').mockResolvedValueOnce({
      success: true,
      emailSent: false,
      warningMessage: 'اتحفظت رسالتك عند فريق الدعم، بس إرسال الإيميل الفوري لسه بيتفعل من إعدادات السيرفر.',
    });

    (document.getElementById('contact-subject') as HTMLInputElement).value = 'استفسار عام';
    (document.getElementById('contact-message') as HTMLTextAreaElement).value = 'تجربة النص';
    document.getElementById('contact-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      expect(document.getElementById('contact-toast-title')?.textContent).toContain('اتحفظت رسالتك بنجاح');
      expect(document.getElementById('contact-toast-desc')?.textContent).toContain('اتحفظت رسالتك عند فريق الدعم');
    });
  });
});
