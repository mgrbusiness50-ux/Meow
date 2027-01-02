import {
  AUDIO_BUCKET_ALLOWED_MIMES,
  DOCUMENT_BUCKET_ALLOWED_MIMES,
  IMAGE_BUCKET_ALLOWED_MIMES,
  VIDEO_BUCKET_ALLOWED_MIMES,
  normalizeMimeAlias,
  sanitizeUrl,
} from '../utils/sanitize.ts';

export type MediaAttachmentCategory =
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'word'
  | 'excel'
  | 'powerpoint'
  | 'text'
  | 'archive'
  | 'file';

export type ChatAttachmentMessageType = 'image' | 'video' | 'audio' | 'file';

export interface ClassifiedChatAttachment {
  category: MediaAttachmentCategory;
  messageType: ChatAttachmentMessageType;
  labelAr: string;
  extensionLabel: string;
  iconClass: string;
  badgeClass: string;
  iconBgClass: string;
}

export interface ContentValidationResult {
  valid: boolean;
  errorMessage?: string;
  detectedSignature?: string;
}

/**
 * Dangerous executable, script, and active-content extensions blocked regardless of MIME.
 */
export const DANGEROUS_EXTENSIONS = new Set<string>([
  'exe', 'dll', 'com', 'bat', 'cmd', 'msi', 'msp', 'scr', 'pif',
  'ps1', 'psm1', 'vbs', 'vbe', 'js', 'mjs', 'cjs', 'jse', 'wsf', 'wsh',
  'sh', 'bash', 'zsh', 'ksh', 'csh', 'fish',
  'apk', 'aab', 'dex', 'jar', 'class', 'ipa', 'deb', 'rpm', 'dmg', 'pkg', 'appimage',
  'php', 'phtml', 'py', 'pyc', 'rb', 'pl', 'cgi', 'asp', 'aspx', 'jsp',
  'html', 'htm', 'xhtml', 'mhtml', 'shtml', 'svg', 'svgz', 'xml', 'xsl', 'xslt',
  'hta', 'reg', 'lnk', 'inf', 'url', 'iso', 'img', 'vhd',
]);

/**
 * Dangerous MIME types blocked regardless of filename extension.
 */
export const DANGEROUS_MIMES = new Set<string>([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/javascript',
  'application/javascript',
  'application/x-javascript',
  'application/ecmascript',
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-msi',
  'application/x-executable',
  'application/x-elf',
  'application/x-sh',
  'application/x-shellscript',
  'application/x-csh',
  'application/x-bat',
  'application/x-php',
  'application/x-python-code',
  'application/vnd.android.package-archive',
  'application/java-archive',
  'application/x-java-archive',
  'text/xml',
  'application/xml',
  'application/x-httpd-php',
]);

export const MAX_CHAT_BATCH_FILES = 10;
export const MAX_DIRECT_FILE_SHARE_BYTES = 15 * 1024 * 1024;
export const LOW_MEMORY_IMAGE_PREVIEW_THRESHOLD_BYTES = 1.5 * 1024 * 1024;
const MAGIC_HEADER_READ_BYTES = 64;

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function extractFileExtension(fileName?: string | null): string {
  const clean = (fileName || '').trim();
  const lastDot = clean.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === clean.length - 1) return '';
  const ext = clean.slice(lastDot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
  return ext.length >= 2 && ext.length <= 10 ? ext : '';
}

export function hasDangerousDoubleExtension(fileName?: string | null): boolean {
  const clean = (fileName || '').trim().toLowerCase();
  if (!clean) return false;
  const parts = clean.split('.').filter(Boolean);
  if (parts.length < 3) return false;
  // Check trailing and penultimate segments for executable/script disguises (e.g. invoice.pdf.exe or photo.html.jpg)
  const finalExt = parts[parts.length - 1];
  const prevExt = parts[parts.length - 2];
  return DANGEROUS_EXTENSIONS.has(finalExt) || DANGEROUS_EXTENSIONS.has(prevExt);
}

export function isDangerousFileDescriptor(file: {
  name?: string | null;
  type?: string | null;
}): boolean {
  const ext = extractFileExtension(file.name);
  const mime = normalizeMimeAlias(file.type);
  if (ext && DANGEROUS_EXTENSIONS.has(ext)) return true;
  if (hasDangerousDoubleExtension(file.name)) return true;
  if (mime && DANGEROUS_MIMES.has(mime)) return true;
  return false;
}

export function classifyChatAttachment(file: {
  type?: string | null;
  name?: string | null;
}): ClassifiedChatAttachment {
  const mime = normalizeMimeAlias(file.type);
  const ext = extractFileExtension(file.name);
  const extLabel = (ext || mime.split('/')[1] || 'FILE').toUpperCase().slice(0, 8);

  const isImage =
    (IMAGE_BUCKET_ALLOWED_MIMES as readonly string[]).includes(mime) ||
    ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'avif'].includes(ext);
  if (isImage) {
    return {
      category: 'image',
      messageType: 'image',
      labelAr: 'صورة',
      extensionLabel: extLabel,
      iconClass: 'fa-solid fa-image',
      badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      iconBgClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
    };
  }

  const isVideo =
    (VIDEO_BUCKET_ALLOWED_MIMES as readonly string[]).includes(mime) ||
    ['mp4', 'webm', 'mov', '3gp', '3gpp', 'm4v'].includes(ext);
  if (isVideo && !['m4a', 'mp3', 'wav', 'aac', 'ogg', 'amr'].includes(ext) && !mime.startsWith('audio/')) {
    return {
      category: 'video',
      messageType: 'video',
      labelAr: 'فيديو',
      extensionLabel: extLabel,
      iconClass: 'fa-solid fa-video',
      badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
      iconBgClass: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
    };
  }

  const isAudio =
    (AUDIO_BUCKET_ALLOWED_MIMES as readonly string[]).includes(mime) ||
    ['mp3', 'm4a', 'wav', 'ogg', 'aac', 'amr', 'opus'].includes(ext);
  if (isAudio) {
    return {
      category: 'audio',
      messageType: 'audio',
      labelAr: 'ملف صوتي',
      extensionLabel: extLabel,
      iconClass: 'fa-solid fa-music',
      badgeClass: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
      iconBgClass: 'bg-purple-500/15 text-purple-600 dark:text-purple-300',
    };
  }

  if (mime === 'application/pdf' || ext === 'pdf') {
    return {
      category: 'pdf',
      messageType: 'file',
      labelAr: 'مستند PDF',
      extensionLabel: 'PDF',
      iconClass: 'fa-solid fa-file-pdf',
      badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
      iconBgClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
    };
  }

  if (
    mime === 'application/msword' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === 'doc' ||
    ext === 'docx'
  ) {
    return {
      category: 'word',
      messageType: 'file',
      labelAr: 'مستند Word',
      extensionLabel: ext === 'doc' ? 'DOC' : 'DOCX',
      iconClass: 'fa-solid fa-file-word',
      badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
      iconBgClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-300',
    };
  }

  if (
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    ext === 'xls' ||
    ext === 'xlsx'
  ) {
    return {
      category: 'excel',
      messageType: 'file',
      labelAr: 'جدول Excel',
      extensionLabel: ext === 'xls' ? 'XLS' : 'XLSX',
      iconClass: 'fa-solid fa-file-excel',
      badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      iconBgClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
    };
  }

  if (
    mime === 'application/vnd.ms-powerpoint' ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    ext === 'ppt' ||
    ext === 'pptx'
  ) {
    return {
      category: 'powerpoint',
      messageType: 'file',
      labelAr: 'عرض PowerPoint',
      extensionLabel: ext === 'ppt' ? 'PPT' : 'PPTX',
      iconClass: 'fa-solid fa-file-powerpoint',
      badgeClass: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
      iconBgClass: 'bg-orange-500/15 text-orange-600 dark:text-orange-300',
    };
  }

  if (mime === 'text/plain' || mime === 'text/csv' || ext === 'txt' || ext === 'csv') {
    return {
      category: 'text',
      messageType: 'file',
      labelAr: ext === 'csv' || mime === 'text/csv' ? 'ملف CSV' : 'ملف نصي',
      extensionLabel: ext === 'csv' || mime === 'text/csv' ? 'CSV' : 'TXT',
      iconClass: ext === 'csv' || mime === 'text/csv' ? 'fa-solid fa-file-csv' : 'fa-solid fa-file-lines',
      badgeClass: 'bg-slate-500/15 text-slate-700 dark:text-slate-300',
      iconBgClass: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
    };
  }

  if (
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed' ||
    mime === 'application/x-rar-compressed' ||
    mime === 'application/vnd.rar' ||
    mime === 'application/x-7z-compressed' ||
    ext === 'zip' ||
    ext === 'rar' ||
    ext === '7z'
  ) {
    return {
      category: 'archive',
      messageType: 'file',
      labelAr: 'ملف مضغوط',
      extensionLabel: extLabel,
      iconClass: 'fa-solid fa-file-zipper',
      badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
      iconBgClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
    };
  }

  return {
    category: 'file',
    messageType: 'file',
    labelAr: (DOCUMENT_BUCKET_ALLOWED_MIMES as readonly string[]).includes(mime) ? 'مستند' : 'ملف',
    extensionLabel: extLabel,
    iconClass: 'fa-solid fa-file',
    badgeClass: 'bg-brand-orange/15 text-brand-orange',
    iconBgClass: 'bg-brand-orange/15 text-brand-orange',
  };
}

function bytesMatch(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i++) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

function decodeAsciiPrefix(bytes: Uint8Array): string {
  const limit = Math.min(bytes.length, MAGIC_HEADER_READ_BYTES);
  let out = '';
  for (let i = 0; i < limit; i++) {
    const code = bytes[i];
    out += code >= 0x20 && code <= 0x7e ? String.fromCharCode(code) : ' ';
  }
  return out;
}

export function detectMagicSignatureFromBytes(bytes: Uint8Array): string | null {
  if (!bytes || bytes.length < 2) return null;

  // Dangerous executable / bytecode signatures
  if (bytesMatch(bytes, [0x4d, 0x5a])) return 'executable-pe'; // MZ (.exe/.dll)
  if (bytesMatch(bytes, [0x7f, 0x45, 0x4c, 0x46])) return 'executable-elf'; // ELF
  if (bytesMatch(bytes, [0x64, 0x65, 0x78, 0x0a])) return 'executable-dex'; // Android DEX
  if (bytesMatch(bytes, [0xca, 0xfe, 0xba, 0xbe])) return 'executable-java-macho';
  if (
    bytesMatch(bytes, [0xfe, 0xed, 0xfa, 0xce]) ||
    bytesMatch(bytes, [0xfe, 0xed, 0xfa, 0xcf]) ||
    bytesMatch(bytes, [0xce, 0xfa, 0xed, 0xfe]) ||
    bytesMatch(bytes, [0xcf, 0xfa, 0xed, 0xfe])
  ) {
    return 'executable-macho';
  }

  const asciiLower = decodeAsciiPrefix(bytes).trimStart().toLowerCase();
  if (asciiLower.startsWith('#!amr')) return 'audio-amr';
  if (asciiLower.startsWith('#!')) return 'script-shebang';

  // Active web content (HTML / SVG / XML scripts)
  if (
    asciiLower.startsWith('<!doctype html') ||
    asciiLower.startsWith('<html') ||
    asciiLower.startsWith('<script') ||
    asciiLower.startsWith('<svg') ||
    asciiLower.startsWith('<iframe') ||
    asciiLower.startsWith('<?php')
  ) {
    return 'active-web-content';
  }

  // Known safe media & document magic headers
  if (bytesMatch(bytes, [0xff, 0xd8, 0xff])) return 'image-jpeg';
  if (bytesMatch(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image-png';
  if (bytesMatch(bytes, [0x47, 0x49, 0x46, 0x38])) return 'image-gif';
  if (bytesMatch(bytes, [0x52, 0x49, 0x46, 0x46]) && bytesMatch(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'image-webp';
  }
  if (bytesMatch(bytes, [0x52, 0x49, 0x46, 0x46]) && bytesMatch(bytes, [0x57, 0x41, 0x56, 0x45], 8)) {
    return 'audio-wav';
  }
  if (bytesMatch(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'document-pdf'; // %PDF-
  if (bytesMatch(bytes, [0x50, 0x4b, 0x03, 0x04]) || bytesMatch(bytes, [0x50, 0x4b, 0x05, 0x06])) {
    return 'zip-container'; // ZIP / DOCX / XLSX / PPTX
  }
  if (bytesMatch(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return 'ole2-office'; // DOC / XLS / PPT
  }
  if (bytesMatch(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return 'ebml-webm';
  if (bytesMatch(bytes, [0x4f, 0x67, 0x67, 0x53])) return 'audio-ogg';
  if (bytesMatch(bytes, [0x49, 0x44, 0x33])) return 'audio-mp3';
  if (bytesMatch(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    return 'isobmff-ftyp'; // MP4, M4A, M4V, MOV, HEIC, HEIF, AVIF, 3GP
  }

  return null;
}

/**
 * Validates file header using ONLY the first 64 bytes via Blob.slice(),
 * avoiding full-file memory reads on low-end Android devices.
 */
export async function validateChatAttachmentContent(
  file: Pick<Blob, 'size' | 'type' | 'slice'> & { name?: string },
  resolvedMime: string,
  expectedType: ChatAttachmentMessageType
): Promise<ContentValidationResult> {
  if (isDangerousFileDescriptor({ name: file.name, type: file.type || resolvedMime })) {
    return {
      valid: false,
      errorMessage: 'نوع الملف ده غير مسموح به لأسباب أمنية (ملف تنفيذي أو نص برمجي).',
    };
  }

  if (typeof file.slice !== 'function') {
    return { valid: true };
  }

  let bytes: Uint8Array;
  try {
    const headerBlob = file.slice(0, MAGIC_HEADER_READ_BYTES);
    if (typeof headerBlob.arrayBuffer === 'function') {
      const buf = await headerBlob.arrayBuffer();
      bytes = new Uint8Array(buf);
    } else {
      return { valid: true };
    }
  } catch {
    return {
      valid: false,
      errorMessage: 'تعذر فحص محتوى الملف قبل الإرسال. حاول اختياره مرة أخرى.',
    };
  }

  const sig = detectMagicSignatureFromBytes(bytes);
  if (!sig) {
    return { valid: true };
  }

  if (sig.startsWith('executable-') || sig === 'script-shebang') {
    return {
      valid: false,
      detectedSignature: sig,
      errorMessage: 'تم رفض الملف لأن محتواه يشير إلى ملف تنفيذي أو برمجي غير آمن.',
    };
  }

  if (sig === 'active-web-content') {
    return {
      valid: false,
      detectedSignature: sig,
      errorMessage: 'تم رفض الملف لأنه يحتوي على كود HTML أو SVG أو نص برمجي غير مسموح به.',
    };
  }

  const normalizedMime = normalizeMimeAlias(resolvedMime);

  // Guard against blatant content/MIME spoofing (e.g. JPEG masquerading as PDF or PDF as image)
  if (expectedType === 'image') {
    if (sig === 'document-pdf' || sig === 'zip-container' || sig === 'ole2-office') {
      return {
        valid: false,
        detectedSignature: sig,
        errorMessage: 'محتوى الملف لا يطابق صيغة الصورة المحددة.',
      };
    }
  } else if (expectedType === 'video') {
    if (
      sig === 'document-pdf' ||
      sig === 'zip-container' ||
      sig === 'ole2-office' ||
      sig.startsWith('image-')
    ) {
      return {
        valid: false,
        detectedSignature: sig,
        errorMessage: 'محتوى الملف لا يطابق صيغة الفيديو المحددة.',
      };
    }
  } else if (normalizedMime === 'application/pdf' && sig !== 'document-pdf') {
    return {
      valid: false,
      detectedSignature: sig,
      errorMessage: 'محتوى الملف ليس مستند PDF صالحًا.',
    };
  } else if (
    (normalizedMime === 'application/zip' || normalizedMime === 'application/x-zip-compressed') &&
    sig !== 'zip-container'
  ) {
    return {
      valid: false,
      detectedSignature: sig,
      errorMessage: 'محتوى الملف ليس أرشيف ZIP صالحًا.',
    };
  } else if (
    [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ].includes(normalizedMime) &&
    sig !== 'zip-container'
  ) {
    return {
      valid: false,
      detectedSignature: sig,
      errorMessage: 'محتوى ملف Office الحديث لا يطابق صيغته المتوقعة.',
    };
  }

  return { valid: true, detectedSignature: sig };
}

export function buildSafeDownloadFileName(rawName?: string | null, fallback = 'meow_attachment'): string {
  const base = (rawName || fallback).trim() || fallback;
  const cleaned = base
    .replace(/[\\/:*?"<>|\u0000-\u001F\u007F]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/_{2,}/g, '_')
    .slice(0, 120);
  return cleaned || fallback;
}

export interface DownloadAttachmentResult {
  success: boolean;
  errorMessage?: string;
}

/**
 * Streams a remote attachment with incremental progress updates and safe cleanup,
 * avoiding double-buffering large payloads in memory where ReadableStream is supported.
 */
export async function downloadChatAttachmentWithProgress(params: {
  url: string;
  fileName?: string;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}): Promise<DownloadAttachmentResult> {
  const safeUrl = sanitizeUrl(params.url, '');
  if (!safeUrl) {
    return { success: false, errorMessage: 'رابط الملف غير صالح أو غير آمن.' };
  }

  const downloadName = buildSafeDownloadFileName(params.fileName);

  // Local blob/data URLs download directly without re-fetching
  if (safeUrl.startsWith('blob:') || safeUrl.startsWith('data:')) {
    try {
      const a = document.createElement('a');
      a.href = safeUrl;
      a.download = downloadName;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      params.onProgress?.(100);
      return { success: true };
    } catch {
      return { success: false, errorMessage: 'تعذر حفظ الملف على الجهاز.' };
    }
  }

  try {
    params.onProgress?.(5);
    const res = await fetch(safeUrl, {
      method: 'GET',
      ...(params.signal ? { signal: params.signal } : {}),
    });
    if (!res.ok) {
      return {
        success: false,
        errorMessage:
          res.status === 401 || res.status === 403
            ? 'انتهت صلاحية رابط التحميل أو لا تملك صلاحية الوصول.'
            : 'تعذر تنزيل الملف من السيرفر، حاول مرة أخرى.',
      };
    }

    const totalHeader = Number(res.headers?.get?.('content-length') || 0);
    const totalBytes = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0;
    const contentType = res.headers?.get?.('content-type') || 'application/octet-stream';

    let blob: Blob;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          if (totalBytes > 0) {
            params.onProgress?.(Math.min(98, Math.max(5, Math.round((received / totalBytes) * 100))));
          }
        }
      }
      blob = new Blob(chunks, { type: contentType });
    } else {
      blob = await res.blob();
    }

    params.onProgress?.(100);
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = downloadName;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore cleanup failure
      }
    }, 3500);
    return { success: true };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      success: false,
      errorMessage: isAbort
        ? 'تم إلغاء التنزيل.'
        : 'انقطع الاتصال أثناء تنزيل الملف. تأكد من الإنترنت وحاول تاني.',
    };
  }
}

export interface SaveImageToDeviceResult {
  success: boolean;
  savedToGallery?: boolean;
  location?: string;
  fileName?: string;
  errorMessage?: string;
}

interface MeowMediaNativePlugin {
  saveImageToGallery?: (options: {
    url: string;
    fileName?: string;
  }) => Promise<{
    saved?: boolean;
    uri?: string;
    fileName?: string;
    location?: string;
  }>;
}

function getNativeMeowMediaPlugin(): MeowMediaNativePlugin | null {
  const cap = (
    globalThis as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { MeowMedia?: MeowMediaNativePlugin };
      };
    }
  ).Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) {
    return null;
  }
  const plugin = cap.Plugins?.MeowMedia;
  if (!plugin || typeof plugin.saveImageToGallery !== 'function') {
    return null;
  }
  return plugin;
}

async function blobUrlToDataUrl(blobUrl: string): Promise<string | null> {
  try {
    const res = await fetch(blobUrl);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/') && blob.type !== '') {
      return null;
    }
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        resolve(typeof reader.result === 'string' ? reader.result : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * Saves an image permanently to the Android Gallery (Pictures/Meow via MediaStore)
 * when running inside Capacitor Android with MeowMediaPlugin, falling back to a
 * standard browser download on web.
 */
export async function saveChatImageToDevice(params: {
  url: string;
  fileName?: string;
  onProgress?: (percent: number) => void;
}): Promise<SaveImageToDeviceResult> {
  const safeUrl = sanitizeUrl(params.url, '');
  if (!safeUrl) {
    return { success: false, errorMessage: 'رابط الصورة غير صالح أو غير آمن.' };
  }

  const downloadName = buildSafeDownloadFileName(params.fileName, `meow-chat-${Date.now()}.jpg`);
  const nativePlugin = getNativeMeowMediaPlugin();

  if (nativePlugin?.saveImageToGallery) {
    let urlForNative = safeUrl;
    if (safeUrl.startsWith('blob:')) {
      const converted = await blobUrlToDataUrl(safeUrl);
      if (converted) {
        urlForNative = converted;
      } else {
        return {
          success: false,
          errorMessage: 'تعذر تجهيز الصورة للحفظ في المعرض. افتحها وحاول تاني.',
        };
      }
    }

    try {
      params.onProgress?.(15);
      const nativeRes = await nativePlugin.saveImageToGallery({
        url: urlForNative,
        fileName: downloadName,
      });
      params.onProgress?.(100);
      if (nativeRes && nativeRes.saved !== false) {
        return {
          success: true,
          savedToGallery: true,
          location: nativeRes.location || 'Pictures/Meow',
          fileName: nativeRes.fileName || downloadName,
        };
      }
      return {
        success: false,
        errorMessage: 'تعذر حفظ الصورة في معرض الجهاز.',
      };
    } catch (err) {
      const rawMsg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err && 'message' in err
            ? String((err as { message?: unknown }).message || '')
            : '';
      return {
        success: false,
        errorMessage: rawMsg.trim() || 'تعذر حفظ الصورة في معرض الجهاز، حاول مرة أخرى.',
      };
    }
  }

  const webRes = await downloadChatAttachmentWithProgress({
    url: safeUrl,
    fileName: downloadName,
    onProgress: params.onProgress,
  });
  return {
    success: webRes.success,
    savedToGallery: false,
    fileName: downloadName,
    errorMessage: webRes.errorMessage,
  };
}

export async function openChatAttachmentSafely(params: {
  url: string;
  fileName?: string;
}): Promise<{ success: boolean; errorMessage?: string }> {
  const safeUrl = sanitizeUrl(params.url, '');
  if (!safeUrl || safeUrl.startsWith('data:')) {
    return { success: false, errorMessage: 'تعذر فتح هذا الملف مباشرة. جرّب تنزيله بدلًا من ذلك.' };
  }

  try {
    const a = document.createElement('a');
    a.href = safeUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return { success: true };
  } catch {
    return { success: false, errorMessage: 'تعذر فتح الملف على الجهاز.' };
  }
}

export async function shareChatAttachmentSafely(params: {
  url: string;
  fileName?: string;
  mimeType?: string;
  byteSize?: number;
}): Promise<{ success: boolean; mode?: 'file' | 'url' | 'clipboard'; errorMessage?: string }> {
  const safeUrl = sanitizeUrl(params.url, '');
  if (!safeUrl) {
    return { success: false, errorMessage: 'رابط الملف غير صالح للمشاركة.' };
  }

  const fileName = buildSafeDownloadFileName(params.fileName);
  const nav = typeof navigator !== 'undefined' ? navigator : null;

  if (nav && typeof nav.share === 'function') {
    const withinSafeShareSize =
      typeof params.byteSize !== 'number' ||
      params.byteSize <= 0 ||
      params.byteSize <= MAX_DIRECT_FILE_SHARE_BYTES;

    if (
      withinSafeShareSize &&
      typeof nav.canShare === 'function' &&
      !safeUrl.startsWith('data:')
    ) {
      try {
        const res = await fetch(safeUrl);
        if (res.ok) {
          const blob = await res.blob();
          if (blob.size <= MAX_DIRECT_FILE_SHARE_BYTES) {
            const shareFile = new File([blob], fileName, {
              type: params.mimeType || blob.type || 'application/octet-stream',
            });
            if (nav.canShare({ files: [shareFile] })) {
              await nav.share({ files: [shareFile], title: fileName });
              return { success: true, mode: 'file' };
            }
          }
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return { success: false };
        }
        // Fall through to URL share
      }
    }

    try {
      await nav.share({ title: fileName, text: fileName, url: safeUrl });
      return { success: true, mode: 'url' };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { success: false };
      }
    }
  }

  if (nav?.clipboard && typeof nav.clipboard.writeText === 'function' && safeUrl.startsWith('http')) {
    try {
      await nav.clipboard.writeText(safeUrl);
      return { success: true, mode: 'clipboard' };
    } catch {
      // Fall through to error
    }
  }

  return {
    success: false,
    errorMessage: 'المشاركة المباشرة مش متاحة على الجهاز ده، تقدر تستخدم زر التنزيل.',
  };
}
