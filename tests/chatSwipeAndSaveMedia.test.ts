// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../src/types.ts';

function makeTouchEvent(type: string, x: number, y: number): Event {
  const evt = new Event(type, { bubbles: true, cancelable: true }) as Event & {
    touches: Array<{ clientX: number; clientY: number }>;
    changedTouches: Array<{ clientX: number; clientY: number }>;
  };
  const list = type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: x, clientY: y }];
  evt.touches = list;
  evt.changedTouches = [{ clientX: x, clientY: y }];
  return evt;
}

describe('Chat Save Image to Gallery, Context Menu Restriction, RTL Swipe-to-Reply & Draft MIME SQL', () => {
  const originalCapacitor = (globalThis as Record<string, unknown>).Capacitor;

  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = '';
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalCapacitor === undefined) {
      delete (globalThis as Record<string, unknown>).Capacitor;
    } else {
      (globalThis as Record<string, unknown>).Capacitor = originalCapacitor;
    }
    vi.restoreAllMocks();
  });

  it('verifies MeowMediaPlugin.java gallery save contract, MainActivity registration, and least-privilege AndroidManifest', () => {
    const pluginPath = path.resolve('android/app/src/main/java/com/meow/app/MeowMediaPlugin.java');
    const mainActivityPath = path.resolve('android/app/src/main/java/com/meow/app/MainActivity.java');
    const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');

    const pluginSrc = fs.readFileSync(pluginPath, 'utf8');
    expect(pluginSrc).toContain('@CapacitorPlugin(name = "MeowMedia")');
    expect(pluginSrc).toContain('MediaStore.Images.Media.EXTERNAL_CONTENT_URI');
    expect(pluginSrc).toContain('"Meow"');
    expect(pluginSrc).toContain('MediaStore.Images.Media.IS_PENDING, 1');
    expect(pluginSrc).toContain('MediaStore.Images.Media.IS_PENDING, 0');
    expect(pluginSrc).toContain('setInstanceFollowRedirects(false)');
    expect(pluginSrc).toContain('isBlockedHost(');
    expect(pluginSrc).toContain('InetAddress.getAllByName');
    expect(pluginSrc).toContain('isSuspiciousNonImageHeader');
    expect(pluginSrc).toContain('writtenBytes == 0L');
    expect(pluginSrc).toContain('0xFC');
    expect(pluginSrc).toContain('25L * 1024L * 1024L');
    expect(pluginSrc).toContain('MediaScannerConnection.scanFile');

    const mainSrc = fs.readFileSync(mainActivityPath, 'utf8');
    expect(mainSrc).toContain('MeowMediaPlugin.class');

    const manifestSrc = fs.readFileSync(manifestPath, 'utf8');
    expect(manifestSrc).not.toContain('WRITE_EXTERNAL_STORAGE');
    expect(manifestSrc).not.toContain('READ_EXTERNAL_STORAGE');
    expect(manifestSrc).not.toContain('READ_MEDIA_IMAGES');
    expect(manifestSrc).not.toContain('READ_MEDIA_VIDEO');
    expect(manifestSrc).toContain('android.permission.CAMERA');
    expect(manifestSrc).toContain('android.hardware.camera\" android:required=\"false\"');
    expect(manifestSrc).toContain('android.hardware.camera.autofocus\" android:required=\"false\"');
    // Location is intentionally declared for the app's location-based matching flow.
    expect(manifestSrc).toContain('android.permission.ACCESS_FINE_LOCATION');
    expect(manifestSrc).toContain('android.permission.ACCESS_COARSE_LOCATION');
    expect(manifestSrc).not.toContain('ACCESS_BACKGROUND_LOCATION');
  });

  it('saveChatImageToDevice uses native MeowMedia plugin on Android, surfaces errors, blocks unsafe URLs, and falls back on web', async () => {
    const { saveChatImageToDevice } = await import('../src/services/mediaFileService.ts');

    // Blocks unsafe URLs before touching native or fetch
    const unsafe = await saveChatImageToDevice({ url: 'javascript:alert(1)', fileName: 'x.jpg' });
    expect(unsafe.success).toBe(false);

    // Native Android success path
    const saveMock = vi.fn(async () => ({
      saved: true,
      uri: 'content://media/external/images/media/42',
      fileName: 'cat.jpg',
      location: 'Pictures/Meow',
    }));
    (globalThis as Record<string, unknown>).Capacitor = {
      isNativePlatform: () => true,
      Plugins: { MeowMedia: { saveImageToGallery: saveMock } },
    };

    const nativeOk = await saveChatImageToDevice({
      url: 'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/sign/chat-media/a/cat.jpg',
      fileName: '../cat.jpg',
    });
    expect(nativeOk.success).toBe(true);
    expect(nativeOk.savedToGallery).toBe(true);
    expect(nativeOk.location).toBe('Pictures/Meow');
    expect(saveMock).toHaveBeenCalledTimes(1);

    // Native Android rejection surfaces clean Arabic/error message
    saveMock.mockRejectedValueOnce(new Error('انتهت صلاحية رابط الصورة'));
    const nativeErr = await saveChatImageToDevice({
      url: 'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/sign/chat-media/a/expired.jpg',
      fileName: 'expired.jpg',
    });
    expect(nativeErr.success).toBe(false);
    expect(nativeErr.errorMessage).toContain('انتهت صلاحية رابط الصورة');

    // Web fallback downloads data URL cleanly without requiring native plugin
    delete (globalThis as Record<string, unknown>).Capacitor;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const webOk = await saveChatImageToDevice({
      url: 'data:image/png;base64,iVBORw0KGgo=',
      fileName: 'web-cat.png',
    });
    expect(webOk.success).toBe(true);
    expect(webOk.savedToGallery).toBe(false);
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it('restricts context menu strictly to chevron trigger, guards voice recording, and supports RTL swipe-to-reply across all message types', async () => {
    vi.useFakeTimers();
    const chatSrc = fs.readFileSync(path.resolve('src/ui/views/ChatView.ts'), 'utf8');
    expect(chatSrc).toContain('dismissMessageContextMenu();');
    expect(chatSrc).toContain('if (isRecordingAudio) return;');

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { state } = await import('../src/state.ts');
    const { renderChatView, attachChatEvents } = await import('../src/ui/views/ChatView.ts');

    const convId = 'conv-swipe-test';
    const conv: Conversation = {
      id: convId,
      requestId: 'req-swipe-1',
      otherUserId: 'other-1',
      otherUserName: 'أحمد',
      otherUserAvatar: '',
      petId: 'pet-swipe-1',
      petName: 'لولو',
      petPhoto: '',
      petType: 'mating',
      lastMessage: 'رسالة نصية',
      lastMessageTime: '10:04',
      unreadCount: 0,
      ownerPrivacy: 'private',
      isPinned: false,
      isMuted: false,
      isFrozen: false,
      messages: [
        {
          id: 'm-text',
          conversationId: convId,
          senderId: 'other-1',
          senderName: 'أحمد',
          isFromUser: false,
          type: 'text',
          text: 'رسالة نصية',
          timestamp: '10:00',
          status: 'read',
        },
        {
          id: 'm-image',
          conversationId: convId,
          senderId: 'other-1',
          senderName: 'أحمد',
          isFromUser: false,
          type: 'image',
          fileUrl: 'data:image/png;base64,iVBORw0KGgo=',
          fileName: 'photo.png',
          timestamp: '10:01',
          status: 'read',
        },
        {
          id: 'm-video',
          conversationId: convId,
          senderId: 'other-1',
          senderName: 'أحمد',
          isFromUser: false,
          type: 'video',
          fileUrl: 'https://example.com/clip.mp4',
          fileName: 'clip.mp4',
          timestamp: '10:02',
          status: 'read',
        },
        {
          id: 'm-audio',
          conversationId: convId,
          senderId: 'other-1',
          senderName: 'أحمد',
          isFromUser: false,
          type: 'audio',
          fileUrl: 'https://example.com/voice.m4a',
          audioDuration: 5,
          timestamp: '10:03',
          status: 'read',
        },
        {
          id: 'm-file',
          conversationId: convId,
          senderId: 'other-1',
          senderName: 'أحمد',
          isFromUser: false,
          type: 'file',
          fileUrl: 'https://example.com/report.pdf',
          fileName: 'report.pdf',
          fileSize: '120 KB',
          timestamp: '10:04',
          status: 'read',
        },
      ],
    };

    (state as unknown as { conversations: Conversation[] }).conversations = [conv];
    state.setCurrentTab('chat');
    state.setActiveConversationId(convId);
    document.body.innerHTML = renderChatView();
    attachChatEvents();

    // Chevron trigger is removed; plain short click does NOT enter selection mode
    const textRow = document.querySelector<HTMLElement>('#chat-messages-list [data-msg-id="m-text"]')!;
    const textBubble = textRow.querySelector<HTMLElement>('.chat-msg-bubble')!;
    expect(textRow.querySelector('.chat-msg-menu-trigger')).toBeNull();
    textBubble.click();
    expect(document.getElementById('chat-msg-context-menu')).toBeNull();
    textRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(document.getElementById('chat-msg-context-menu')).toBeNull();
    textRow.dispatchEvent(makeTouchEvent('touchstart', 120, 200));
    await vi.advanceTimersByTimeAsync(600);
    expect(document.getElementById('chat-msg-context-menu')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    textRow.dispatchEvent(makeTouchEvent('touchend', 120, 200));

    // Long-press on bubble enters contextual selection header + floating Reactions Bar
    textBubble.dispatchEvent(makeTouchEvent('touchstart', 120, 200));
    await vi.advanceTimersByTimeAsync(500);
    expect(document.getElementById('chat-header-selection-bar')?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('chat-reaction-bar')).not.toBeNull();
    expect(document.getElementById('chat-selection-reply-btn')?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('chat-selection-report-btn')?.classList.contains('hidden')).toBe(false);
    textBubble.dispatchEvent(makeTouchEvent('touchend', 120, 200));
    document.getElementById('chat-selection-cancel-btn')?.click();
    expect(document.getElementById('chat-header-selection-bar')?.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('chat-reaction-bar')).toBeNull();

    // Vertical scrolling must NOT trigger reply
    textRow.dispatchEvent(makeTouchEvent('touchstart', 100, 100));
    textRow.dispatchEvent(makeTouchEvent('touchmove', 110, 190));
    textRow.dispatchEvent(makeTouchEvent('touchend', 110, 190));
    expect(document.getElementById('chat-reply-preview-bar')?.classList.contains('hidden')).toBe(true);

    // Left swipe (dx < 0) must NOT trigger RTL swipe-to-reply
    textRow.dispatchEvent(makeTouchEvent('touchstart', 200, 100));
    textRow.dispatchEvent(makeTouchEvent('touchmove', 110, 102));
    textRow.dispatchEvent(makeTouchEvent('touchend', 110, 102));
    expect(document.getElementById('chat-reply-preview-bar')?.classList.contains('hidden')).toBe(true);

    // Touch starting on interactive audio play button must NOT trigger swipe-to-reply
    const audioPlayBtn = document.querySelector<HTMLButtonElement>(
      '[data-msg-id="m-audio"] .play-audio-msg-btn'
    )!;
    audioPlayBtn.dispatchEvent(makeTouchEvent('touchstart', 100, 100));
    audioPlayBtn.dispatchEvent(makeTouchEvent('touchmove', 190, 100));
    audioPlayBtn.dispatchEvent(makeTouchEvent('touchend', 190, 100));
    expect(document.getElementById('chat-reply-preview-bar')?.classList.contains('hidden')).toBe(true);

    // RTL swipe right (dx >= 52px) activates Reply on text, image, video, audio, and file
    const expectedLabels: Array<[string, string]> = [
      ['m-text', 'رسالة نصية'],
      ['m-image', 'صورة'],
      ['m-video', 'فيديو'],
      ['m-audio', 'رسالة صوتية'],
      ['m-file', 'report.pdf'],
    ];

    for (const [id, snippet] of expectedLabels) {
      const row = document.querySelector<HTMLElement>(`#chat-messages-list [data-msg-id="${id}"]`)!;
      const wrap = row.querySelector<HTMLElement>(':scope > div')!;
      row.dispatchEvent(makeTouchEvent('touchstart', 80, 120));
      row.dispatchEvent(makeTouchEvent('touchmove', 150, 122));
      expect(wrap.style.transform).toContain('translate3d(');
      row.dispatchEvent(makeTouchEvent('touchend', 150, 122));
      expect(wrap.style.transform).toBe('');
      const bar = document.getElementById('chat-reply-preview-bar')!;
      expect(bar.classList.contains('hidden')).toBe(false);
      expect(bar.textContent).toContain(snippet);
      document.getElementById('cancel-reply-btn')?.click();
    }
  });

  it('keeps draft chat-media MIME SQL clearly marked unapplied with private bucket and safe MIME list', () => {
    const sqlPath = path.resolve('supabase/admin/chat_media_mime_update_DRAFT.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('DRAFT — NOT APPLIED TO LIVE SUPABASE');
    expect(sql).toContain('public = false');
    expect(sql).toContain('file_size_limit = 26214400');
    expect(sql).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(sql).toContain('application/vnd.openxmlformats-officedocument.presentationml.presentation');
    expect(sql).toContain('text/csv');
    expect(sql).toContain('application/zip');
    expect(sql).toContain('application/x-rar-compressed');
    expect(sql).toContain('application/x-7z-compressed');
    expect(sql).not.toContain("'text/html'");
    expect(sql).not.toContain("'image/svg+xml'");
    expect(sql).not.toContain("'application/x-msdownload'");
  });
});
