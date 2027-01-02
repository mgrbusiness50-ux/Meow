export const SAFE_FALLBACK_AVATAR_SVG =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='32' fill='%23FFE2C5'/%3E%3Ccircle cx='32' cy='25' r='11' fill='%23E67E22'/%3E%3Cpath d='M14 54c2-11 11-16 18-16s16 5 18 16' fill='%23E67E22'/%3E%3C/svg%3E";

export const SAFE_FALLBACK_PET_SVG =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 120'%3E%3Crect width='120' height='120' rx='24' fill='%23FFF5EA'/%3E%3Ccircle cx='60' cy='62' r='26' fill='%23FFE2C5'/%3E%3Ctext x='60' y='71' text-anchor='middle' font-size='32'%3E%F0%9F%90%BE%3C/text%3E%3C/svg%3E";

const SAFE_IMAGE_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|avif|heic|heif);base64,[A-Za-z0-9+/=\s]+$/i;

const SAFE_AUDIO_DATA_URL_RE =
  /^data:audio\/(?:webm|ogg|mp4|x-m4a|mpeg|mp3|wav|x-wav|aac|3gpp|amr);base64,[A-Za-z0-9+/=\s]+$/i;

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeAttr(value: unknown): string {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

export function sanitizeUrl(rawUrl: unknown, fallback = ''): string {
  if (typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;

  // Reject control characters / whitespace tricks in schemes
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return fallback;

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  if (SAFE_IMAGE_DATA_URL_RE.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'https:' || proto === 'http:' || proto === 'blob:') {
      return parsed.toString();
    }
  } catch {
    // Allow relative safe paths without explicit protocol tricks
    if (!trimmed.includes(':') && !trimmed.startsWith('//')) {
      return trimmed;
    }
  }

  return fallback;
}

export function sanitizeImageSrc(
  rawUrl: unknown,
  fallback: string = SAFE_FALLBACK_PET_SVG
): string {
  if (typeof rawUrl === 'string' && rawUrl.startsWith('data:image/svg+xml,')) {
    // Only allow our built-in static placeholder constants
    if (rawUrl === SAFE_FALLBACK_AVATAR_SVG || rawUrl === SAFE_FALLBACK_PET_SVG) {
      return rawUrl;
    }
    return fallback;
  }
  return sanitizeUrl(rawUrl, fallback);
}

export function sanitizeAudioSrc(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return '';
  if (SAFE_AUDIO_DATA_URL_RE.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'https:' || proto === 'http:' || proto === 'blob:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function sanitizeVideoSrc(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'https:' || proto === 'http:' || proto === 'blob:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function sanitizeTelUrl(phone: unknown): string {
  if (typeof phone !== 'string') return '#';
  const cleaned = phone.trim().replace(/[^\d+]/g, '');
  const normalized = cleaned.startsWith('+')
    ? `+${cleaned.slice(1).replace(/\+/g, '')}`
    : cleaned.replace(/\+/g, '');
  const digitsCount = normalized.replace(/\D/g, '').length;
  if (digitsCount < 7 || digitsCount > 16) return '#';
  return `tel:${normalized}`;
}

export type UploadFileKind = 'image' | 'audio' | 'video' | 'document';

export type StorageBucketId =
  | 'avatars'
  | 'pet-photos'
  | 'custom-stickers'
  | 'support-attachments'
  | 'report-attachments'
  | 'chat-media';

export const IMAGE_BUCKET_ALLOWED_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/avif',
] as const;

export const VIDEO_BUCKET_ALLOWED_MIMES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/3gpp',
  'video/x-m4v',
] as const;

export const AUDIO_BUCKET_ALLOWED_MIMES = [
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/3gpp',
  'audio/amr',
] as const;

export const DOCUMENT_BUCKET_ALLOWED_MIMES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-rar-compressed',
  'application/vnd.rar',
  'application/x-7z-compressed',
] as const;

export const CHAT_MEDIA_ALLOWED_MIMES = [
  ...IMAGE_BUCKET_ALLOWED_MIMES,
  ...VIDEO_BUCKET_ALLOWED_MIMES,
  ...AUDIO_BUCKET_ALLOWED_MIMES,
  ...DOCUMENT_BUCKET_ALLOWED_MIMES,
] as const;

export const STORAGE_BUCKET_CONFIG: Record<
  StorageBucketId,
  { maxBytes: number; maxSizeLabel: string; allowedMimes: readonly string[]; kindLabel: string }
> = {
  avatars: {
    maxBytes: 5 * 1024 * 1024,
    maxSizeLabel: '5 MB',
    allowedMimes: IMAGE_BUCKET_ALLOWED_MIMES,
    kindLabel: 'صور الحساب',
  },
  'pet-photos': {
    maxBytes: 12 * 1024 * 1024,
    maxSizeLabel: '12 MB',
    allowedMimes: IMAGE_BUCKET_ALLOWED_MIMES,
    kindLabel: 'صور الحيوانات',
  },
  'custom-stickers': {
    maxBytes: 4 * 1024 * 1024,
    maxSizeLabel: '4 MB',
    allowedMimes: IMAGE_BUCKET_ALLOWED_MIMES,
    kindLabel: 'الملصقات المخصصة',
  },
  'support-attachments': {
    maxBytes: 12 * 1024 * 1024,
    maxSizeLabel: '12 MB',
    allowedMimes: IMAGE_BUCKET_ALLOWED_MIMES,
    kindLabel: 'مرفقات الدعم',
  },
  'report-attachments': {
    maxBytes: 8 * 1024 * 1024,
    maxSizeLabel: '8 MB',
    allowedMimes: IMAGE_BUCKET_ALLOWED_MIMES,
    kindLabel: 'مرفقات البلاغات',
  },
  'chat-media': {
    maxBytes: 25 * 1024 * 1024,
    maxSizeLabel: '25 MB',
    allowedMimes: CHAT_MEDIA_ALLOWED_MIMES,
    kindLabel: 'وسائط الشات',
  },
};

const UPLOAD_RULES: Record<
  UploadFileKind,
  { maxBytes: number; mimeExact: readonly string[]; labelAr: string }
> = {
  image: {
    maxBytes: 12 * 1024 * 1024,
    mimeExact: IMAGE_BUCKET_ALLOWED_MIMES,
    labelAr: 'الصورة (JPG / PNG / WEBP / GIF / HEIC / AVIF)',
  },
  audio: {
    maxBytes: 10 * 1024 * 1024,
    mimeExact: AUDIO_BUCKET_ALLOWED_MIMES,
    labelAr: 'الصوت (WEBM / OGG / MP4 / M4A / MP3 / WAV / AAC / 3GP / AMR بحد أقصى 10 ميجابايت)',
  },
  video: {
    maxBytes: 25 * 1024 * 1024,
    mimeExact: VIDEO_BUCKET_ALLOWED_MIMES,
    labelAr: 'الفيديو (MP4 / WEBM / MOV / M4V / 3GP بحد أقصى 25 ميجابايت)',
  },
  document: {
    maxBytes: 25 * 1024 * 1024,
    mimeExact: [
      'image/jpeg',
      'image/png',
      'image/webp',
      ...DOCUMENT_BUCKET_ALLOWED_MIMES,
    ],
    labelAr: 'المرفق (PDF / Word / Excel / PowerPoint / TXT / CSV / ZIP بحد أقصى 25 ميجابايت)',
  },
};

const TRUSTED_EXTENSION_CANDIDATES: Record<string, readonly string[]> = {
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
  gif: ['image/gif'],
  heic: ['image/heic'],
  heif: ['image/heif'],
  avif: ['image/avif'],
  mp4: ['video/mp4', 'audio/mp4'],
  webm: ['video/webm', 'audio/webm'],
  mov: ['video/quicktime'],
  m4v: ['video/x-m4v'],
  '3gp': ['video/3gpp', 'audio/3gpp'],
  '3gpp': ['video/3gpp', 'audio/3gpp'],
  m4a: ['audio/x-m4a', 'audio/mp4'],
  ogg: ['audio/ogg'],
  mp3: ['audio/mpeg', 'audio/mp3'],
  wav: ['audio/wav', 'audio/x-wav'],
  aac: ['audio/aac'],
  amr: ['audio/amr'],
  pdf: ['application/pdf'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ppt: ['application/vnd.ms-powerpoint'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  txt: ['text/plain'],
  csv: ['text/csv'],
  zip: ['application/zip', 'application/x-zip-compressed'],
  rar: ['application/x-rar-compressed', 'application/vnd.rar'],
  '7z': ['application/x-7z-compressed'],
};

export function normalizeMimeAlias(rawMime?: string | null): string {
  const cleaned = (rawMime || '').split(';')[0].trim().toLowerCase();
  if (cleaned === 'image/jpg') return 'image/jpeg';
  return cleaned;
}

function extractCleanExtension(fileName?: string, explicitExtension?: string): string {
  const cleanExplicit = (explicitExtension || '').trim().toLowerCase().replace(/^\./, '');
  if (cleanExplicit && /^[a-z0-9]{2,5}$/.test(cleanExplicit)) {
    return cleanExplicit;
  }
  const cleanName = (fileName || '').trim();
  const lastDot = cleanName.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === cleanName.length - 1) {
    return '';
  }
  const ext = cleanName.slice(lastDot + 1).toLowerCase();
  return /^[a-z0-9]{2,5}$/.test(ext) ? ext : '';
}

export function resolveTrustedUploadMime(params: {
  rawMime?: string | null;
  fileName?: string;
  extension?: string;
  allowedMimes: readonly string[];
}): string | null {
  const normalized = normalizeMimeAlias(params.rawMime);
  if (normalized && normalized !== 'application/octet-stream') {
    return params.allowedMimes.includes(normalized) ? normalized : null;
  }

  const ext = extractCleanExtension(params.fileName, params.extension);
  if (!ext) {
    return null;
  }
  const candidates = TRUSTED_EXTENSION_CANDIDATES[ext];
  if (!candidates) {
    return null;
  }
  const matched = candidates.find((candidate) => params.allowedMimes.includes(candidate));
  return matched || null;
}

export function validateUploadedFile(
  file: Pick<File, 'type' | 'size' | 'name'> | null | undefined,
  kind: UploadFileKind,
  options?: { bucket?: StorageBucketId; maxBytes?: number }
): { valid: boolean; errorMessage?: string; resolvedMime?: string } {
  if (!file) {
    return { valid: false, errorMessage: 'مفيش ملف اتحدد.' };
  }
  const rules = UPLOAD_RULES[kind];
  const bucketConfig = options?.bucket ? STORAGE_BUCKET_CONFIG[options.bucket] : null;
  const maxBytes =
    typeof options?.maxBytes === 'number' && options.maxBytes > 0
      ? options.maxBytes
      : bucketConfig
        ? Math.min(rules.maxBytes, bucketConfig.maxBytes)
        : rules.maxBytes;

  if (typeof file.size !== 'number' || !Number.isFinite(file.size) || file.size <= 0) {
    return { valid: false, errorMessage: 'الملف ده فاضي أو مش شغال.' };
  }
  if (file.size > maxBytes) {
    const maxMb = Number((maxBytes / (1024 * 1024)).toFixed(1));
    const maxLabel = Number.isInteger(maxMb) ? String(maxMb) : String(maxMb);
    return {
      valid: false,
      errorMessage: `حجم الملف أكبر من المسموح (${maxLabel} ميجابايت).`,
    };
  }

  const effectiveAllowedMimes = bucketConfig
    ? rules.mimeExact.filter((m) => bucketConfig.allowedMimes.includes(m))
    : rules.mimeExact;

  const resolvedMime = resolveTrustedUploadMime({
    rawMime: file.type,
    fileName: file.name,
    allowedMimes: effectiveAllowedMimes,
  });

  if (!resolvedMime) {
    const maxMb = Number((maxBytes / (1024 * 1024)).toFixed(1));
    const maxLabel = Number.isInteger(maxMb) ? String(maxMb) : String(maxMb);
    const labelWithSize =
      kind === 'image' ? `${rules.labelAr} بحد أقصى ${maxLabel} ميجابايت` : rules.labelAr;
    return {
      valid: false,
      errorMessage: `صيغة الملف مش مدعومة. الصيغ المسموحة: ${labelWithSize}.`,
    };
  }
  return { valid: true, resolvedMime };
}

export function isSafeDeepLink(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'com.meow.app:') {
      return parsed.host.toLowerCase() === 'auth-callback';
    }
    if (typeof window !== 'undefined' && proto === 'https:') {
      return parsed.origin === window.location.origin;
    }
    return false;
  } catch {
    return false;
  }
}
