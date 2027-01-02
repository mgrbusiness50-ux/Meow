import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildSafeDownloadFileName,
  classifyChatAttachment,
  detectMagicSignatureFromBytes,
  downloadChatAttachmentWithProgress,
  formatFileSize,
  hasDangerousDoubleExtension,
  isDangerousFileDescriptor,
  openChatAttachmentSafely,
  shareChatAttachmentSafely,
  validateChatAttachmentContent,
} from '../src/services/mediaFileService.ts';
import {
  CHAT_MEDIA_ALLOWED_MIMES,
  DOCUMENT_BUCKET_ALLOWED_MIMES,
  STORAGE_BUCKET_CONFIG,
  validateUploadedFile,
} from '../src/utils/sanitize.ts';
import { CHAT_MIME_TO_EXT } from '../src/services/supabaseChatService.ts';

const ROOT_DIR = process.cwd();

function makeFileFromBytes(bytes: number[], name: string, type: string): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

describe('Meow Universal Media & File Sharing (الوسائط والملفات)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('classifies images, videos, audio, PDF, Word, Excel, PowerPoint, TXT, CSV, and ZIP/archives accurately', () => {
    expect(classifyChatAttachment({ name: 'cat.jpg', type: 'image/jpeg' }).category).toBe('image');
    expect(classifyChatAttachment({ name: 'clip.mp4', type: 'video/mp4' }).category).toBe('video');
    expect(classifyChatAttachment({ name: 'song.mp3', type: 'audio/mpeg' }).category).toBe('audio');
    expect(classifyChatAttachment({ name: 'voice.m4a', type: 'audio/mp4' }).category).toBe('audio');
    expect(classifyChatAttachment({ name: 'report.pdf', type: 'application/pdf' }).category).toBe('pdf');
    expect(classifyChatAttachment({ name: 'contract.docx' }).category).toBe('word');
    expect(classifyChatAttachment({ name: 'budget.xlsx' }).category).toBe('excel');
    expect(classifyChatAttachment({ name: 'legacy.xls' }).category).toBe('excel');
    expect(classifyChatAttachment({ name: 'slides.pptx' }).category).toBe('powerpoint');
    expect(classifyChatAttachment({ name: 'deck.ppt' }).category).toBe('powerpoint');
    expect(classifyChatAttachment({ name: 'notes.txt', type: 'text/plain' }).category).toBe('text');
    expect(classifyChatAttachment({ name: 'data.csv', type: 'text/csv' }).category).toBe('text');
    expect(classifyChatAttachment({ name: 'bundle.zip', type: 'application/zip' }).category).toBe('archive');
    expect(classifyChatAttachment({ name: 'archive.7z' }).category).toBe('archive');

    for (const mime of DOCUMENT_BUCKET_ALLOWED_MIMES) {
      expect(CHAT_MEDIA_ALLOWED_MIMES).toContain(mime);
      expect(CHAT_MIME_TO_EXT[mime]).toBeTruthy();
    }
    expect(STORAGE_BUCKET_CONFIG['chat-media'].maxBytes).toBe(25 * 1024 * 1024);
  });

  it('validates size and MIME rules for Office, CSV, ZIP, video, audio, and image files', () => {
    const MB = 1024 * 1024;
    expect(
      validateUploadedFile(
        {
          name: 'sheet.xlsx',
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          size: 2 * MB,
        },
        'document',
        { bucket: 'chat-media' }
      ).valid
    ).toBe(true);
    expect(
      validateUploadedFile(
        {
          name: 'slides.pptx',
          type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          size: 5 * MB,
        },
        'document',
        { bucket: 'chat-media' }
      ).valid
    ).toBe(true);
    expect(
      validateUploadedFile({ name: 'pack.zip', type: 'application/zip', size: 25 * MB }, 'document', {
        bucket: 'chat-media',
      }).valid
    ).toBe(true);
    expect(
      validateUploadedFile({ name: 'huge.zip', type: 'application/zip', size: 25 * MB + 1 }, 'document', {
        bucket: 'chat-media',
      }).valid
    ).toBe(false);
    expect(
      validateUploadedFile({ name: 'empty.pdf', type: 'application/pdf', size: 0 }, 'document', {
        bucket: 'chat-media',
      }).valid
    ).toBe(false);
    expect(formatFileSize(0)).toBe('0 KB');
    expect(formatFileSize(512)).toBe('1 KB');
    expect(formatFileSize(2 * MB)).toBe('2.0 MB');
  });

  it('blocks dangerous extensions, double extensions, and dangerous MIME types', () => {
    expect(isDangerousFileDescriptor({ name: 'malware.exe', type: 'application/octet-stream' })).toBe(true);
    expect(isDangerousFileDescriptor({ name: 'app.apk', type: 'application/vnd.android.package-archive' })).toBe(true);
    expect(isDangerousFileDescriptor({ name: 'run.sh', type: 'text/plain' })).toBe(true);
    expect(isDangerousFileDescriptor({ name: 'xss.html', type: 'text/html' })).toBe(true);
    expect(isDangerousFileDescriptor({ name: 'vector.svg', type: 'image/svg+xml' })).toBe(true);
    expect(hasDangerousDoubleExtension('invoice.pdf.exe')).toBe(true);
    expect(hasDangerousDoubleExtension('photo.html.jpg')).toBe(true);
    expect(hasDangerousDoubleExtension('medical.report.pdf')).toBe(false);
  });

  it('inspects ONLY the first 64 bytes for magic-byte spoofing protection without loading whole files into RAM', async () => {
    const fakePdfBytes = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]; // %PDF-1.7
    const fakeZipBytes = [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]; // PK\x03\x04
    const fakeJpegBytes = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10];
    const fakePeBytes = [0x4d, 0x5a, 0x90, 0x00]; // MZ executable
    const fakeElfBytes = [0x7f, 0x45, 0x4c, 0x46]; // ELF
    const fakeHtmlBytes = Array.from(new TextEncoder().encode('<script>alert(1)</script>'));
    const fakeSvgBytes = Array.from(new TextEncoder().encode('<svg onload=alert(1)>'));

    expect(detectMagicSignatureFromBytes(new Uint8Array(fakePdfBytes))).toBe('document-pdf');
    expect(detectMagicSignatureFromBytes(new Uint8Array(fakeZipBytes))).toBe('zip-container');
    expect(detectMagicSignatureFromBytes(new Uint8Array(fakeJpegBytes))).toBe('image-jpeg');
    expect(detectMagicSignatureFromBytes(new Uint8Array(fakePeBytes))).toBe('executable-pe');
    expect(detectMagicSignatureFromBytes(new Uint8Array(fakeElfBytes))).toBe('executable-elf');
    expect(detectMagicSignatureFromBytes(new Uint8Array(fakeHtmlBytes))).toBe('active-web-content');

    // Spy on slice() to verify ONLY 64 bytes are read
    const largePdfLike = makeFileFromBytes(fakePdfBytes, 'vet.pdf', 'application/pdf');
    const sliceSpy = vi.spyOn(largePdfLike, 'slice');
    expect((await validateChatAttachmentContent(largePdfLike, 'application/pdf', 'file')).valid).toBe(true);
    expect(sliceSpy).toHaveBeenCalledWith(0, 64);

    // Valid ZIP / DOCX
    expect(
      (await validateChatAttachmentContent(makeFileFromBytes(fakeZipBytes, 'pack.zip', 'application/zip'), 'application/zip', 'file')).valid
    ).toBe(true);
    expect(
      (
        await validateChatAttachmentContent(
          makeFileFromBytes(
            fakeZipBytes,
            'doc.docx',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          ),
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'file'
        )
      ).valid
    ).toBe(true);

    // Blocked executables & active content disguised as safe media/docs
    expect((await validateChatAttachmentContent(makeFileFromBytes(fakePeBytes, 'cat.jpg', 'image/jpeg'), 'image/jpeg', 'image')).valid).toBe(false);
    expect((await validateChatAttachmentContent(makeFileFromBytes(fakeElfBytes, 'notes.txt', 'text/plain'), 'text/plain', 'file')).valid).toBe(false);
    expect((await validateChatAttachmentContent(makeFileFromBytes(fakeHtmlBytes, 'photo.png', 'image/png'), 'image/png', 'image')).valid).toBe(false);
    expect((await validateChatAttachmentContent(makeFileFromBytes(fakeSvgBytes, 'file.pdf', 'application/pdf'), 'application/pdf', 'file')).valid).toBe(false);

    // Blocked content/MIME mismatch
    expect((await validateChatAttachmentContent(makeFileFromBytes(fakeJpegBytes, 'fake.pdf', 'application/pdf'), 'application/pdf', 'file')).valid).toBe(false);
    expect((await validateChatAttachmentContent(makeFileFromBytes(fakePdfBytes, 'fake.jpg', 'image/jpeg'), 'image/jpeg', 'image')).valid).toBe(false);
    expect((await validateChatAttachmentContent(makeFileFromBytes(fakeJpegBytes, 'fake.zip', 'application/zip'), 'application/zip', 'file')).valid).toBe(false);
    expect((await validateChatAttachmentContent(makeFileFromBytes(fakeJpegBytes, 'fake.mp4', 'video/mp4'), 'video/mp4', 'video')).valid).toBe(false);
  });

  it('streams downloads with incremental progress, handles expiry/network failures, and blocks unsafe open/share URLs', async () => {
    expect(buildSafeDownloadFileName('../../bad:name?.pdf')).toBe('_bad_name_.pdf');

    // Reject javascript: and data: HTML open
    expect((await openChatAttachmentSafely({ url: 'javascript:alert(1)' })).success).toBe(false);
    expect((await openChatAttachmentSafely({ url: 'data:text/html,<script>x</script>' })).success).toBe(false);
    expect((await downloadChatAttachmentWithProgress({ url: 'javascript:alert(1)' })).success).toBe(false);

    // Streaming download progress
    const progressEvents: number[] = [];
    const chunk1 = new Uint8Array(50).fill(1);
    const chunk2 = new Uint8Array(50).fill(2);
    let readCount = 0;
    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': '100', 'content-type': 'application/pdf' }),
      body: {
        getReader: () => ({
          read: async () => {
            readCount++;
            if (readCount === 1) return { done: false, value: chunk1 };
            if (readCount === 2) return { done: false, value: chunk2 };
            return { done: true, value: undefined };
          },
        }),
      },
    }));
    vi.stubGlobal('fetch', mockFetch);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-download');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const okRes = await downloadChatAttachmentWithProgress({
      url: 'https://cdn.meow.app/chat-media/file.pdf',
      fileName: 'vet_report.pdf',
      onProgress: (p) => progressEvents.push(p),
    });
    expect(okRes.success).toBe(true);
    expect(progressEvents).toContain(50);
    expect(progressEvents[progressEvents.length - 1]).toBe(100);

    // Expired signed URL (403)
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
      headers: new Headers(),
      body: null as never,
    });
    const expRes = await downloadChatAttachmentWithProgress({
      url: 'https://cdn.meow.app/chat-media/expired.pdf',
    });
    expect(expRes.success).toBe(false);
    expect(expRes.errorMessage).toContain('صلاحية');

    // Network drop
    mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const netRes = await downloadChatAttachmentWithProgress({
      url: 'https://cdn.meow.app/chat-media/net.pdf',
    });
    expect(netRes.success).toBe(false);
    expect(netRes.errorMessage).toContain('انقطع الاتصال');

    // Share clipboard fallback when navigator.share is unavailable
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const shareRes = await shareChatAttachmentSafely({
      url: 'https://cdn.meow.app/chat-media/file.pdf',
      fileName: 'file.pdf',
    });
    expect(shareRes).toEqual({ success: true, mode: 'clipboard' });
    expect(writeText).toHaveBeenCalledWith('https://cdn.meow.app/chat-media/file.pdf');
  });

  it('keeps Android Photo Picker + SAF multi-file support with zero broad storage permissions', () => {
    const manifest = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    expect(manifest).not.toContain('READ_EXTERNAL_STORAGE');
    expect(manifest).not.toContain('WRITE_EXTERNAL_STORAGE');
    expect(manifest).not.toContain('READ_MEDIA_IMAGES');
    expect(manifest).not.toContain('READ_MEDIA_VIDEO');
    expect(manifest).not.toContain('READ_MEDIA_AUDIO');
    expect(manifest).toContain('android.permission.CAMERA');
    expect(manifest).toContain('android.hardware.camera\" android:required=\"false\"');
    expect(manifest).toContain('android.hardware.camera.autofocus\" android:required=\"false\"');

    const webChromeJava = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/MeowWebChromeClient.java'),
      'utf8'
    );
    expect(webChromeJava).toContain('PickMultipleVisualMedia(10)');
    expect(webChromeJava).toContain('EXTRA_ALLOW_MULTIPLE');
    expect(webChromeJava).toContain('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(webChromeJava).toContain('application/vnd.openxmlformats-officedocument.presentationml.presentation');
    expect(webChromeJava).toContain('application/zip');
    expect(webChromeJava).toContain('text/csv');
    expect(webChromeJava).toContain('audio/mpeg');
  });

  it('renders unified الوسائط والملفات picker sheet, multi-file queue preview, and Open/Download/Share file card actions', async () => {
    const [{ state }, { renderChatView, attachChatEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/ChatView.ts'),
    ]);

    const internal = state as unknown as {
      conversations: Array<Record<string, unknown>>;
      activeConversationId: string | null;
    };
    internal.conversations = [
      {
        id: 'conv-universal-1',
        requestId: 'req-u-1',
        otherUserId: 'u2',
        otherUserName: 'أحمد',
        otherUserAvatar: '',
        petId: 'p1',
        petName: 'مشمش',
        petPhoto: '',
        petType: 'adoption',
        lastMessage: '',
        lastMessageTime: 'الآن',
        unreadCount: 0,
        ownerPrivacy: 'private',
        messages: [
          {
            id: 'msg-pdf-1',
            conversationId: 'conv-universal-1',
            senderId: 'u2',
            senderName: 'أحمد',
            type: 'file',
            fileName: 'vaccination.pdf',
            fileSize: '1.2 MB',
            fileUrl: 'https://cdn.meow.app/chat-media/vaccination.pdf',
            timestamp: '10:00 ص',
            isFromUser: false,
          },
        ],
      },
    ];
    internal.activeConversationId = 'conv-universal-1';

    document.body.innerHTML = renderChatView();
    attachChatEvents();

    // Sent PDF card has category badge + Open/Download/Share controls
    expect(document.body.innerHTML).toContain('مستند PDF');
    expect(document.querySelector('[data-att-action="open"][data-msg-id="msg-pdf-1"]')).not.toBeNull();
    expect(document.querySelector('[data-att-action="download"][data-msg-id="msg-pdf-1"]')).not.toBeNull();
    expect(document.querySelector('[data-att-action="share"][data-msg-id="msg-pdf-1"]')).not.toBeNull();

    // Direct gallery button opens Android Photo Picker immediately without intermediate sheet
    const attachBtn = document.getElementById('chat-attachment-btn') as HTMLButtonElement;
    const fileBtn = document.getElementById('chat-file-btn') as HTMLButtonElement;
    const visualInput = document.getElementById('chat-visual-picker') as HTMLInputElement;
    const visualClickSpy = vi.spyOn(visualInput, 'click');
    expect(attachBtn.getAttribute('aria-label')).toBe('صور وفيديوهات');
    attachBtn.click();
    expect(document.getElementById('chat-media-picker-sheet')).toBeNull();
    expect(visualClickSpy).toHaveBeenCalledTimes(1);

    const fileInputProbe = document.getElementById('chat-file-picker') as HTMLInputElement;
    const fileClickSpy = vi.spyOn(fileInputProbe, 'click');
    expect(fileBtn.getAttribute('aria-label')).toBe('ملفات ومستندات');
    fileBtn.click();
    expect(fileClickSpy).toHaveBeenCalledTimes(1);

    // Multi-file selection populates preview queue with metadata
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview-item');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const fileInput = document.getElementById('chat-file-picker') as HTMLInputElement;
    const f1 = makeFileFromBytes([0x25, 0x50, 0x44, 0x46, 0x2d], 'report.pdf', 'application/pdf');
    const f2 = makeFileFromBytes([0x50, 0x4b, 0x03, 0x04], 'archive.zip', 'application/zip');
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [f1, f2] });
    fileInput.dispatchEvent(new Event('change'));
    await Promise.resolve();

    const previewHtml = document.getElementById('chat-media-preview-slot')?.innerHTML || '';
    expect(previewHtml).toContain('الوسائط والملفات');
    expect(previewHtml).toContain('ملف 1 من 2');
    expect(previewHtml).toContain('report.pdf');
    expect(previewHtml).toContain('إرسال الكل (2)');
    expect(document.querySelectorAll('[data-preview-queue-idx]').length).toBe(2);
  });
});
