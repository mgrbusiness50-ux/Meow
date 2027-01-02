import { ChatMessage, ChatMessageReaction } from '../types.ts';
import { getSupabaseClient, getSupabaseConfig, isSupabaseConfigured } from './supabaseClient.ts';
import {
  DbMessageAttachmentInsert,
  DbMessageAttachmentRow,
  DbMessageRow,
  formatArabicClock,
  mapDbMessageToModel,
  parseAttachmentByteSizeLabel,
  sanitizeStoragePath,
} from './supabaseMappers.ts';
import {
  CHAT_MEDIA_ALLOWED_MIMES,
  resolveTrustedUploadMime,
  STORAGE_BUCKET_CONFIG,
} from '../utils/sanitize.ts';
import {
  classifyStorageUploadError,
  StorageErrorCategory,
} from './supabaseStorageService.ts';

export const CHAT_MEDIA_BUCKET = 'chat-media';
export const CHAT_STORAGE_PREFIX = 'sb-storage://chat-media/';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(id?: string | null): boolean {
  return Boolean(id && UUID_REGEX.test(id));
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getDbErrorMessage(err: unknown, fallback: string): string {
  const code = (err as { code?: string; status?: number } | null)?.code;
  const message = ((err as { message?: string } | null)?.message || '').toLowerCase();
  if (
    code === '42703' ||
    code === 'PGRST204' ||
    (message.includes('deleted_at') && (message.includes('column') || message.includes('schema cache')))
  ) {
    return 'تعذر تنفيذ العملية بسبب عدم تطابق مخطط الرسائل على السيرفر.';
  }
  if (message.includes('conversation_frozen') || message.includes('participant_deleted')) {
    return 'تم إيقاف هذه المحادثة للقراءة فقط ولا يمكن إرسال رسائل جديدة.';
  }
  if (
    message.includes('stickers_feature_disabled') ||
    message.includes('stickers_disabled')
  ) {
    return 'ميزة الملصقات غير مفعّلة حاليًا.';
  }
  if (
    message.includes('conversation_participant_blocked') ||
    message.includes('users_blocked')
  ) {
    return 'تعذر تنفيذ العملية لأن أحد الطرفين محظور.';
  }
  if (message.includes('messages are immutable')) {
    return 'قاعدة البيانات تمنع تعديل أو مسح الرسالة حاليًا.';
  }
  if (
    code === '42501' ||
    message.includes('row-level security') ||
    message.includes('insufficient')
  ) {
    return 'معندكش صلاحية لتنفيذ العملية دي دلوقتي.';
  }
  if (
    message.includes('failed to fetch') ||
    message.includes('network')
  ) {
    return 'مفيش اتصال بالإنترنت، جرب تاني كمان شوية.';
  }
  return fallback;
}

interface SignedUrlCacheEntry {
  url: string;
  expiresAt: number;
}

const SIGNED_URL_CACHE_MAX_ENTRIES = 200;
const SIGNED_URL_EXPIRY_MARGIN_MS = 60_000;
const signedUrlCache = new Map<string, SignedUrlCacheEntry>();

/** Drops expired links and keeps the cache bounded (oldest entry goes first). */
function pruneSignedUrlCache(now = Date.now()): void {
  for (const [key, entry] of signedUrlCache) {
    if (entry.expiresAt <= now + SIGNED_URL_EXPIRY_MARGIN_MS) {
      signedUrlCache.delete(key);
    }
  }
  while (signedUrlCache.size > SIGNED_URL_CACHE_MAX_ENTRIES) {
    const oldest = signedUrlCache.keys().next();
    if (oldest.done) break;
    signedUrlCache.delete(oldest.value);
  }
}

export interface ChatAttachmentMeta {
  mimeType: string;
  byteSize: number;
  originalFilename?: string | null;
  durationSeconds?: number | null;
}

const uploadedAttachmentMetaCache = new Map<string, ChatAttachmentMeta>();

export function clearChatSignedUrlCache(): void {
  signedUrlCache.clear();
  uploadedAttachmentMetaCache.clear();
}

const CHAT_EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  aac: 'audio/aac',
  '3gp': 'audio/3gpp',
  amr: 'audio/amr',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  csv: 'text/csv',
  zip: 'application/zip',
  rar: 'application/x-rar-compressed',
  '7z': 'application/x-7z-compressed',
};

function inferAttachmentMimeFromPath(
  storagePath: string,
  msgType: NonNullable<ChatMessage['type']>
): string {
  const cleanTail = storagePath.split('?')[0].split('/').pop() || '';
  const ext = cleanTail.includes('.') ? cleanTail.split('.').pop()?.toLowerCase() || '' : '';
  if (ext === 'webm' && msgType === 'audio') return 'audio/webm';
  if (ext === '3gp' && msgType === 'video') return 'video/3gpp';
  if (ext && CHAT_EXT_TO_MIME[ext]) return CHAT_EXT_TO_MIME[ext];
  switch (msgType) {
    case 'image':
      return 'image/jpeg';
    case 'video':
      return 'video/mp4';
    case 'audio':
      return 'audio/mp4';
    case 'sticker':
      return 'image/webp';
    default:
      return 'application/octet-stream';
  }
}

export async function fetchMessageAttachmentsMap(
  messageIds: string[]
): Promise<Map<string, DbMessageAttachmentRow[]>> {
  const map = new Map<string, DbMessageAttachmentRow[]>();
  const client = getSupabaseClient();
  const validIds = Array.from(new Set(messageIds.filter((id) => isValidUuid(id))));
  if (!client || validIds.length === 0 || typeof client.from !== 'function') {
    return map;
  }

  const BATCH_SIZE = 100;
  for (let i = 0; i < validIds.length; i += BATCH_SIZE) {
    const batch = validIds.slice(i, i + BATCH_SIZE);
    try {
      const { data, error } = await client
        .from('message_attachments')
        .select('*')
        .in('message_id', batch)
        .order('sort_order', { ascending: true });
      if (!error && Array.isArray(data)) {
        for (const row of data as unknown as DbMessageAttachmentRow[]) {
          if (!row?.message_id) continue;
          const list = map.get(row.message_id) || [];
          list.push(row);
          map.set(row.message_id, list);
        }
      }
    } catch {
      // Non-fatal fallback: message still renders without breaking chat load
    }
  }

  return map;
}

export function buildChatStorageRef(path: string): string {
  return `${CHAT_STORAGE_PREFIX}${path.replace(/^\/+/, '')}`;
}

export function extractChatStoragePath(urlOrRef?: string | null): string | null {
  if (!urlOrRef) return null;
  if (urlOrRef.startsWith(CHAT_STORAGE_PREFIX)) {
    return urlOrRef.slice(CHAT_STORAGE_PREFIX.length);
  }
  return null;
}

export async function resolveChatMediaSignedUrl(
  storagePathOrRef: string
): Promise<string | null> {
  const path = extractChatStoragePath(storagePathOrRef) || storagePathOrRef;
  if (!path || !isSupabaseConfigured()) return null;

  const cached = signedUrlCache.get(path);
  if (cached) {
    if (cached.expiresAt > Date.now() + SIGNED_URL_EXPIRY_MARGIN_MS) {
      return cached.url;
    }
    signedUrlCache.delete(path);
  }

  const client = getSupabaseClient();
  if (!client || typeof client.storage?.from !== 'function') return null;

  try {
    const { data, error } = await client.storage
      .from(CHAT_MEDIA_BUCKET)
      .createSignedUrl(path, 3600);
    if (error || !data?.signedUrl) {
      return null;
    }
    signedUrlCache.delete(path);
    signedUrlCache.set(path, {
      url: data.signedUrl,
      expiresAt: Date.now() + 3500 * 1000,
    });
    pruneSignedUrlCache();
    return data.signedUrl;
  } catch {
    return null;
  }
}

export async function resolveConversationMediaUrls(
  messages: ChatMessage[]
): Promise<void> {
  const targets = messages.filter(
    (m) => !m.deletedAt && m.storagePath && (!m.fileUrl || m.fileUrl.startsWith(CHAT_STORAGE_PREFIX))
  );
  if (targets.length === 0) return;

  const now = Date.now();
  const resolvedByPath = new Map<string, string>();
  const uncachedPaths: string[] = [];
  const seenUncached = new Set<string>();

  for (const m of targets) {
    const path = extractChatStoragePath(m.storagePath) || m.storagePath || '';
    if (!path) continue;
    const cached = signedUrlCache.get(path);
    if (cached && cached.expiresAt > now + SIGNED_URL_EXPIRY_MARGIN_MS) {
      resolvedByPath.set(path, cached.url);
    } else {
      if (cached) signedUrlCache.delete(path);
      if (!seenUncached.has(path)) {
        seenUncached.add(path);
        uncachedPaths.push(path);
      }
    }
  }

  if (uncachedPaths.length > 0 && isSupabaseConfigured()) {
    const client = getSupabaseClient();
    const bucketApi =
      client && typeof client.storage?.from === 'function'
        ? (client.storage.from(CHAT_MEDIA_BUCKET) as {
            createSignedUrls?: (
              paths: string[],
              expiresIn: number
            ) => Promise<{
              data?: Array<{ path?: string | null; signedUrl?: string | null; error?: unknown }> | null;
              error?: unknown;
            }>;
          })
        : null;

    if (bucketApi && typeof bucketApi.createSignedUrls === 'function') {
      const BATCH_SIZE = 50;
      for (let i = 0; i < uncachedPaths.length; i += BATCH_SIZE) {
        const batch = uncachedPaths.slice(i, i + BATCH_SIZE);
        try {
          const { data, error } = await bucketApi.createSignedUrls(batch, 3600);
          if (!error && Array.isArray(data)) {
            data.forEach((item, idx) => {
              const itemPath = (item?.path || batch[idx] || '').trim();
              const signedUrl = (item?.signedUrl || '').trim();
              if (itemPath && signedUrl) {
                signedUrlCache.delete(itemPath);
                signedUrlCache.set(itemPath, {
                  url: signedUrl,
                  expiresAt: Date.now() + 3500 * 1000,
                });
                resolvedByPath.set(itemPath, signedUrl);
              }
            });
          }
        } catch {
          // Fall back per-item below for any missing paths
        }
      }
    }

    const remainingPaths = uncachedPaths.filter((p) => !resolvedByPath.has(p));
    if (remainingPaths.length > 0) {
      await Promise.all(
        remainingPaths.map(async (path) => {
          const signed = await resolveChatMediaSignedUrl(path);
          if (signed) {
            resolvedByPath.set(path, signed);
          }
        })
      );
    }
  }

  for (const m of targets) {
    const path = extractChatStoragePath(m.storagePath) || m.storagePath || '';
    const signed = path ? resolvedByPath.get(path) : undefined;
    if (signed) {
      m.fileUrl = signed;
    }
  }
}

export interface UploadChatMediaResult {
  success: boolean;
  storagePath?: string;
  storageRef?: string;
  signedUrl?: string;
  errorCategory?: StorageErrorCategory;
  errorMessage?: string;
}

export const CHAT_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/3gpp': '3gp',
  'video/x-m4v': 'm4v',
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/aac': 'aac',
  'audio/3gpp': '3gp',
  'audio/amr': 'amr',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/x-rar-compressed': 'rar',
  'application/vnd.rar': 'rar',
  'application/x-7z-compressed': '7z',
};

export function invalidateChatMediaSignedUrl(storagePath?: string | null): void {
  if (!storagePath) return;
  const clean = extractChatStoragePath(storagePath) || storagePath.trim().replace(/^\/+/, '');
  if (clean) signedUrlCache.delete(clean);
}

function encodeStoragePathSegments(filePath: string): string {
  return filePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

async function uploadBlobViaXhrWithProgress(params: {
  url: string;
  anonKey: string;
  accessToken: string;
  filePath: string;
  blob: Blob;
  contentType: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<{ handled: boolean; error?: unknown; aborted?: boolean }> {
  if (typeof XMLHttpRequest === 'undefined') {
    return { handled: false };
  }
  const endpoint = `${params.url.replace(/\/+$/, '')}/storage/v1/object/${CHAT_MEDIA_BUCKET}/${encodeStoragePathSegments(params.filePath)}`;

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanupAbort = () => {
      if (params.signal && onAbort) {
        params.signal.removeEventListener('abort', onAbort);
      }
    };

    const finish = (result: { handled: boolean; error?: unknown; aborted?: boolean }) => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      resolve(result);
    };

    const onAbort = params.signal
      ? () => {
          try {
            xhr.abort();
          } catch {
            // Ignore abort errors
          }
          finish({ handled: true, aborted: true, error: new Error('UPLOAD_ABORTED') });
        }
      : null;

    if (params.signal?.aborted) {
      finish({ handled: true, aborted: true, error: new Error('UPLOAD_ABORTED') });
      return;
    }

    if (params.signal && onAbort) {
      params.signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.open('POST', endpoint, true);
    xhr.timeout = 120_000;
    xhr.setRequestHeader('apikey', params.anonKey);
    xhr.setRequestHeader('Authorization', `Bearer ${params.accessToken}`);
    xhr.setRequestHeader('Content-Type', params.contentType);
    xhr.setRequestHeader('cache-control', '3600');
    xhr.setRequestHeader('x-upsert', 'false');

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = Math.min(96, Math.max(1, Math.round((ev.loaded / ev.total) * 96)));
        params.onProgress?.(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        params.onProgress?.(98);
        finish({ handled: true });
        return;
      }
      let message = `HTTP ${xhr.status}`;
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as { message?: string; error?: string };
        message = parsed.message || parsed.error || message;
      } catch {
        // Keep HTTP status fallback
      }
      finish({ handled: true, error: { status: xhr.status, statusCode: xhr.status, message } });
    };

    xhr.onerror = () => {
      finish({ handled: true, error: new Error('Failed to fetch') });
    };
    xhr.ontimeout = () => {
      finish({ handled: true, error: new Error('Request timeout') });
    };
    xhr.onabort = () => {
      finish({ handled: true, aborted: true, error: new Error('UPLOAD_ABORTED') });
    };

    try {
      xhr.send(params.blob);
    } catch (err) {
      finish({ handled: false, error: err });
    }
  });
}

export async function uploadChatMediaInSupabase(params: {
  conversationId: string;
  senderId: string;
  blob: Blob;
  mimeType: string;
  extension?: string;
  fileName?: string;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<UploadChatMediaResult> {
  if (params.signal?.aborted) {
    return {
      success: false,
      errorMessage: 'تم إلغاء رفع الملف.',
    };
  }

  const client = getSupabaseClient();
  if (
    !client ||
    typeof client.storage?.from !== 'function' ||
    !isValidUuid(params.conversationId) ||
    !isValidUuid(params.senderId)
  ) {
    return {
      success: false,
      errorMessage: 'تعذر تجهيز رفع الملف. تأكد من اتصالك وحاول تاني.',
    };
  }

  const rule = STORAGE_BUCKET_CONFIG['chat-media'];
  if (
    !params.blob ||
    (typeof params.blob.size === 'number' && (!Number.isFinite(params.blob.size) || params.blob.size <= 0))
  ) {
    return {
      success: false,
      errorMessage: 'الملف ده فاضي أو مش صالح للرفع.',
    };
  }
  if (typeof params.blob?.size === 'number' && params.blob.size > rule.maxBytes) {
    return {
      success: false,
      errorCategory: 'file_too_large',
      errorMessage: `حجم الملف أكبر من الحد المسموح في السيرفر (${rule.maxSizeLabel}).`,
    };
  }

  const resolvedMime = resolveTrustedUploadMime({
    rawMime: params.mimeType || params.blob.type,
    fileName: params.fileName,
    extension: params.extension,
    allowedMimes: CHAT_MEDIA_ALLOWED_MIMES,
  });
  if (!resolvedMime || !CHAT_MIME_TO_EXT[resolvedMime]) {
    return {
      success: false,
      errorCategory: 'invalid_mime',
      errorMessage: 'صيغة أو نوع الملف ده مش مدعوم للرفع في هذا المخزن.',
    };
  }

  const ext = CHAT_MIME_TO_EXT[resolvedMime];
  const filePath = `${params.conversationId}/${params.senderId}/${Date.now()}-${generateUuid().slice(0, 8)}.${ext}`;

  try {
    params.onProgress?.(4);
    let uploadError: unknown = null;
    let usedXhr = false;

    if (params.onProgress && typeof XMLHttpRequest !== 'undefined' && typeof client.auth?.getSession === 'function') {
      const cfg = getSupabaseConfig();
      if (cfg.url && cfg.anonKey) {
        try {
          const { data: sessionData } = await client.auth.getSession();
          const accessToken = sessionData?.session?.access_token;
          if (accessToken) {
            const xhrRes = await uploadBlobViaXhrWithProgress({
              url: cfg.url,
              anonKey: cfg.anonKey,
              accessToken,
              filePath,
              blob: params.blob,
              contentType: resolvedMime,
              onProgress: params.onProgress,
              signal: params.signal,
            });
            if (xhrRes.aborted) {
              return { success: false, errorMessage: 'تم إلغاء رفع الملف.' };
            }
            if (xhrRes.handled) {
              usedXhr = true;
              uploadError = xhrRes.error || null;
            }
          }
        } catch {
          // Fall back cleanly to Supabase SDK upload
        }
      }
    }

    if (!usedXhr) {
      if (params.signal?.aborted) {
        return { success: false, errorMessage: 'تم إلغاء رفع الملف.' };
      }
      const { error } = await client.storage
        .from(CHAT_MEDIA_BUCKET)
        .upload(filePath, params.blob, {
          contentType: resolvedMime,
          upsert: false,
          cacheControl: '3600',
        });
      uploadError = error || null;
    }

    if (uploadError) {
      const classified = classifyStorageUploadError(
        uploadError,
        CHAT_MEDIA_BUCKET,
        'وسائط الشات',
        rule.maxSizeLabel
      );
      return {
        success: false,
        errorCategory: classified.category,
        errorMessage:
          classified.errorMessage || getDbErrorMessage(uploadError, 'فشل رفع الملف، جرب تاني.'),
      };
    }

    params.onProgress?.(100);
    uploadedAttachmentMetaCache.set(filePath, {
      mimeType: resolvedMime,
      byteSize: Math.min(rule.maxBytes, Math.max(1, Math.round(params.blob.size))),
      originalFilename: params.fileName ? params.fileName.trim().slice(0, 255) || null : null,
      durationSeconds: null,
    });

    const signedUrl = await resolveChatMediaSignedUrl(filePath);
    return {
      success: true,
      storagePath: filePath,
      storageRef: buildChatStorageRef(filePath),
      signedUrl: signedUrl || undefined,
    };
  } catch (err) {
    const classified = classifyStorageUploadError(
      err,
      CHAT_MEDIA_BUCKET,
      'وسائط الشات',
      '25 MB'
    );
    return {
      success: false,
      errorCategory: classified.category,
      errorMessage:
        classified.errorMessage || getDbErrorMessage(err, 'حصلت مشكلة وقت رفع الملف.'),
    };
  }
}

export async function deleteChatMediaObjects(paths: string[]): Promise<void> {
  const client = getSupabaseClient();
  if (!client || typeof client.storage?.from !== 'function' || !paths.length) return;

  const cleanPaths = Array.from(
    new Set(
      paths
        .map((p) => (extractChatStoragePath(p) || p || '').trim().replace(/^\/+/, ''))
        .filter(Boolean)
    )
  );
  if (cleanPaths.length === 0) return;

  try {
    await client.storage.from(CHAT_MEDIA_BUCKET).remove(cleanPaths);
  } catch {
    // Non-fatal cleanup best-effort
  }
}

export async function sendExtendedChatMessageInSupabase(params: {
  id?: string;
  conversationId: string;
  senderId: string;
  message: ChatMessage;
  attachmentMeta?: Partial<ChatAttachmentMeta>;
}): Promise<{ success: boolean; data?: ChatMessage; errorMessage?: string }> {
  const client = getSupabaseClient();
  if (
    !client ||
    !isValidUuid(params.conversationId) ||
    !isValidUuid(params.senderId)
  ) {
    return { success: false, errorMessage: 'بيانات المحادثة مش سليمة.' };
  }

  const msgType: NonNullable<ChatMessage['type']> = params.message.type || 'text';
  if (msgType === 'sticker') {
    return {
      success: false,
      errorMessage: 'ميزة الملصقات غير مفعّلة حاليًا.',
    };
  }

  const rawFileUrl = (params.message.fileUrl || '').trim();
  if (!params.message.storagePath && /^(?:data|blob):/i.test(rawFileUrl)) {
    return {
      success: false,
      errorMessage: 'تعذر إرسال الوسائط قبل رفعها إلى مخزن الملفات.',
    };
  }
  const rawStickerUrl = (params.message.stickerUrl || '').trim();
  if (/^(?:data|blob):/i.test(rawStickerUrl)) {
    return {
      success: false,
      errorMessage: 'تعذر إرسال الملصق قبل رفع صورته إلى مخزن الملفات.',
    };
  }

  const trimmedText = typeof params.message.text === 'string'
    ? params.message.text.trim()
    : '';
  if (msgType === 'text' && !trimmedText) {
    return {
      success: false,
      errorMessage: 'لا يمكن إرسال رسالة نصية فارغة.',
    };
  }

  const isMediaMessage = msgType !== 'text';
  const cleanStoragePath = isMediaMessage
    ? sanitizeStoragePath(
        extractChatStoragePath(params.message.storagePath) || params.message.storagePath
      )
    : null;
  if (isMediaMessage && !cleanStoragePath) {
    return {
      success: false,
      errorMessage: 'تعذر إرسال الوسائط بدون مسار ملف صالح في مخزن المحادثات.',
    };
  }

  const msgId = params.id && isValidUuid(params.id) ? params.id : generateUuid();
  const clientMessageId = (params.message.legacyId || '').trim()
    ? (params.message.legacyId || '').trim().slice(0, 80)
    : msgId;

  // Canonical P2 public.messages insert payload (NO legacy media/sticker columns)
  const basePayload: Record<string, unknown> = {
    id: msgId,
    conversation_id: params.conversationId,
    sender_id: params.senderId,
    is_system: false,
    sender_is_deleted: false,
    client_message_id: clientMessageId,
    type: msgType,
    text: msgType === 'text' ? trimmedText.slice(0, 4000) : trimmedText ? trimmedText.slice(0, 4000) : null,
    status: 'sent',
  };

  const extendedPayload =
    params.message.replyTo && isValidUuid(params.message.replyTo.messageId)
      ? {
          ...basePayload,
          reply_to_id: params.message.replyTo.messageId,
          reply_to_sender_name: params.message.replyTo.senderName,
          reply_to_text: params.message.replyTo.text,
          reply_to_type: params.message.replyTo.type || 'text',
        }
      : basePayload;

  try {
    let wasDuplicateRetry = false;
    let { data, error } = await client
      .from('messages')
      .insert(extendedPayload)
      .select('*')
      .single();

    // Idempotent handling on duplicate client_message_id (retries or concurrent auto greetings)
    if (error && clientMessageId) {
      const errMsg = String(error.message || '').toLowerCase();
      if (error.code === '23505' || errMsg.includes('duplicate key')) {
        const existingQuery = client
          .from('messages')
          .select('*')
          .eq('conversation_id', params.conversationId);
        const existingRes =
          typeof (existingQuery as { eq?: unknown }).eq === 'function'
            ? await existingQuery.eq('client_message_id', clientMessageId).maybeSingle()
            : { data: null, error: null };
        if (!existingRes.error && existingRes.data) {
          data = existingRes.data;
          error = null;
          wasDuplicateRetry = true;
        }
      }
    }

    if (error || !data) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'ماقدرناش نبعت الرسالة دلوقتي.'),
      };
    }

    const row = data as unknown as DbMessageRow;
    let attachments: DbMessageAttachmentRow[] = [];

    if (isMediaMessage && cleanStoragePath) {
      if (wasDuplicateRetry) {
        const existingAttMap = await fetchMessageAttachmentsMap([row.id]);
        attachments = existingAttMap.get(row.id) || [];
      }

      if (attachments.length === 0) {
        const cachedMeta = uploadedAttachmentMetaCache.get(cleanStoragePath);
        const rawByteSize =
          params.attachmentMeta?.byteSize ??
          cachedMeta?.byteSize ??
          parseAttachmentByteSizeLabel(params.message.fileSize);
        const clampedByteSize = Math.min(26_214_400, Math.max(1, Math.round(rawByteSize || 1024)));
        const rawFilename =
          params.attachmentMeta?.originalFilename ??
          cachedMeta?.originalFilename ??
          params.message.fileName ??
          null;
        const safeFilename = rawFilename ? rawFilename.trim().slice(0, 255) || null : null;
        const rawDuration =
          params.attachmentMeta?.durationSeconds ??
          params.message.audioDuration ??
          cachedMeta?.durationSeconds ??
          null;
        const safeDuration =
          typeof rawDuration === 'number' && Number.isFinite(rawDuration)
            ? Math.min(3600, Math.max(0, Math.round(rawDuration)))
            : null;
        const resolvedMime =
          (params.attachmentMeta?.mimeType || cachedMeta?.mimeType || '').trim() ||
          inferAttachmentMimeFromPath(cleanStoragePath, msgType);

        const attInsert: DbMessageAttachmentInsert = {
          message_id: row.id,
          storage_bucket: 'chat-media',
          storage_path: cleanStoragePath,
          mime_type: resolvedMime,
          byte_size: clampedByteSize,
          original_filename: safeFilename,
          duration_seconds: msgType === 'audio' || msgType === 'video' ? safeDuration : null,
          sort_order: 0,
        };

        const attRes = await client
          .from('message_attachments')
          .insert(attInsert)
          .select('*')
          .single();

        if (attRes.error || !attRes.data) {
          // Best-effort soft-delete orphan message so chat never displays broken media
          if (!wasDuplicateRetry) {
            try {
              await client
                .from('messages')
                .update({ deleted_at: new Date().toISOString() })
                .eq('id', row.id)
                .eq('sender_id', params.senderId);
            } catch {
              // Non-fatal rollback attempt
            }
          }
          return {
            success: false,
            errorMessage: getDbErrorMessage(
              attRes.error,
              'تعذر حفظ بيانات المرفق مع الرسالة، جرب تاني.'
            ),
          };
        }

        attachments = [attRes.data as unknown as DbMessageAttachmentRow];
        uploadedAttachmentMetaCache.delete(cleanStoragePath);
      }
    }

    const mapped = mapDbMessageToModel(row, params.senderId, attachments);
    const resolvedFileUrl =
      params.message.fileUrl && !params.message.fileUrl.startsWith(CHAT_STORAGE_PREFIX)
        ? params.message.fileUrl
        : mapped.storagePath
          ? (await resolveChatMediaSignedUrl(mapped.storagePath)) || undefined
          : mapped.fileUrl;

    return {
      success: true,
      data: {
        ...params.message,
        ...mapped,
        id: row.id,
        senderName: params.message.senderName,
        replyTo: mapped.replyTo || params.message.replyTo,
        fileUrl: resolvedFileUrl,
        timestamp: formatArabicClock(row.created_at),
        localStatus: 'sent',
      },
    };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'ماقدرناش نبعت الرسالة دلوقتي.'),
    };
  }
}

export async function editMessageInSupabase(
  messageId: string,
  senderId: string,
  nextText: string
): Promise<{ success: boolean; text?: string; editedAt?: string; errorMessage?: string }> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(messageId) || !isValidUuid(senderId)) {
    return { success: false, errorMessage: 'بيانات الرسالة غير صالحة للتعديل.' };
  }

  const trimmed = (nextText || '').trim();
  if (!trimmed) {
    return { success: false, errorMessage: 'لا يمكن حفظ رسالة فارغة.' };
  }
  if (trimmed.length > 4000) {
    return { success: false, errorMessage: 'نص الرسالة طويل جداً (الحد الأقصى 4000 حرف).' };
  }

  try {
    const editedAt = new Date().toISOString();
    const { data, error } = await client
      .from('messages')
      .update({ text: trimmed, edited_at: editedAt })
      .eq('id', messageId)
      .eq('sender_id', senderId)
      .is('deleted_at', null)
      .eq('type', 'text')
      .select('id, text, edited_at')
      .maybeSingle();

    if (error) {
      const msg = String(error.message || '').toLowerCase();
      if (
        error.code === '42703' ||
        error.code === 'PGRST204' ||
        (msg.includes('edited_at') && (msg.includes('column') || msg.includes('schema cache')))
      ) {
        return {
          success: false,
          errorMessage: 'تعذر تعديل الرسالة بسبب عدم تطابق مخطط الرسائل على السيرفر.',
        };
      }
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر تعديل الرسالة على السيرفر.'),
      };
    }

    const row = data as { id?: string; text?: string | null; edited_at?: string | null } | null;
    if (!row?.id) {
      return {
        success: false,
        errorMessage: 'لم يتم تأكيد تعديل الرسالة؛ تأكد أنها رسالتك النصية وأنها لم تُحذف.',
      };
    }

    return {
      success: true,
      text: row.text ?? trimmed,
      editedAt: row.edited_at || editedAt,
    };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر تعديل الرسالة.'),
    };
  }
}

export async function softDeleteMessageInSupabase(
  messageId: string,
  senderId: string
): Promise<{ success: boolean; deletedAt?: string; errorMessage?: string }> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(messageId) || !isValidUuid(senderId)) {
    return { success: false, errorMessage: 'بيانات الرسالة مش صالحة للمسح.' };
  }

  try {
    const deletedAt = new Date().toISOString();
    const { data, error } = await client
      .from('messages')
      .update({ deleted_at: deletedAt })
      .eq('id', messageId)
      .eq('sender_id', senderId)
      .select('id, deleted_at')
      .maybeSingle();

    if (error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(
          error,
          'تعذر مسح الرسالة من السيرفر.'
        ),
      };
    }

    const confirmedRow = data as { id?: string; deleted_at?: string | null } | null;
    if (!confirmedRow?.id || !confirmedRow?.deleted_at) {
      return {
        success: false,
        errorMessage: 'لم يتم تأكيد مسح الرسالة من السيرفر، تأكد من صلاحية الرسالة وحاول مرة أخرى.',
      };
    }

    return { success: true, deletedAt: confirmedRow.deleted_at };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر مسح الرسالة.'),
    };
  }
}

export async function setConversationMutedInSupabase(
  conversationId: string,
  userId: string,
  muted: boolean
): Promise<{ success: boolean; errorMessage?: string }> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(conversationId) || !isValidUuid(userId)) {
    return { success: false };
  }

  try {
    const { error } = await client
      .from('conversation_participants')
      .update({ is_muted: muted })
      .eq('conversation_id', conversationId)
      .eq('user_id', userId);
    if (error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر تحديث إعدادات الكتم.'),
      };
    }
    return { success: true };
  } catch {
    return { success: false };
  }
}

export async function reactMessageInSupabase(
  messageId: string,
  userId: string,
  emoji: string
): Promise<{ success: boolean; errorMessage?: string }> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(messageId) || !isValidUuid(userId)) {
    return { success: false, errorMessage: 'بيانات الرسالة غير صحيحة.' };
  }

  try {
    const { data, error } = await client
      .from('message_reactions')
      .upsert({
        message_id: messageId,
        user_id: userId,
        emoji: emoji,
      }, {
        onConflict: 'message_id, user_id'
      })
      .select('emoji')
      .single();

    if (error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر إضافة التفاعل.'),
      };
    }

    return { success: true };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر إضافة التفاعل.'),
    };
  }
}

export async function markMessagesDeliveredInSupabase(
  conversationId: string
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(conversationId) || typeof client.rpc !== 'function') return;
  try {
    await client.rpc('mark_messages_delivered', { p_conversation_id: conversationId });
  } catch {
    // Ignore if RPC not deployed yet or offline
  }
}

function isMissingReactionsTableError(err: unknown): boolean {
  const code = String((err as { code?: string } | null)?.code || '');
  const message = String((err as { message?: string } | null)?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (message.includes('message_reactions') &&
      (message.includes('does not exist') || message.includes('schema cache')))
  );
}

export async function fetchMessageReactionsMap(
  messageIds: string[]
): Promise<{
  available: boolean;
  map: Map<string, ChatMessageReaction[]>;
}> {
  const map = new Map<string, ChatMessageReaction[]>();
  const client = getSupabaseClient();
  const validIds = Array.from(new Set(messageIds.filter((id) => isValidUuid(id))));
  if (!client || validIds.length === 0) {
    return { available: true, map };
  }

  try {
    const { data, error } = await client
      .from('message_reactions')
      .select('message_id, user_id, emoji, created_at')
      .in('message_id', validIds);

    if (error) {
      if (isMissingReactionsTableError(error)) {
        return { available: false, map };
      }
      return { available: true, map };
    }

    if (Array.isArray(data)) {
      for (const row of data as Array<{
        message_id: string;
        user_id: string;
        emoji: string;
        created_at?: string;
      }>) {
        if (!row?.message_id || !row?.user_id || !row?.emoji) continue;
        const list = map.get(row.message_id) || [];
        list.push({
          emoji: row.emoji,
          userId: row.user_id,
          createdAt: row.created_at,
        });
        map.set(row.message_id, list);
      }
    }
    return { available: true, map };
  } catch {
    return { available: true, map };
  }
}

export async function upsertMessageReactionInSupabase(
  messageId: string,
  userId: string,
  emoji: string
): Promise<{ success: boolean; tableMissing?: boolean; errorMessage?: string }> {
  const client = getSupabaseClient();
  const cleanEmoji = (emoji || '').trim().slice(0, 16);
  if (!client || !isValidUuid(messageId) || !isValidUuid(userId) || !cleanEmoji) {
    return { success: false, errorMessage: 'بيانات التفاعل غير صالحة.' };
  }

  try {
    const { error } = await client
      .from('message_reactions')
      .upsert(
        {
          message_id: messageId,
          user_id: userId,
          emoji: cleanEmoji,
          created_at: new Date().toISOString(),
        },
        { onConflict: 'message_id,user_id' }
      );

    if (error) {
      if (isMissingReactionsTableError(error)) {
        return { success: false, tableMissing: true };
      }
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر حفظ التفاعل على السيرفر.'),
      };
    }
    return { success: true };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر حفظ التفاعل على السيرفر.'),
    };
  }
}

export async function deleteMessageReactionInSupabase(
  messageId: string,
  userId: string
): Promise<{ success: boolean; tableMissing?: boolean; errorMessage?: string }> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(messageId) || !isValidUuid(userId)) {
    return { success: false, errorMessage: 'بيانات التفاعل غير صالحة.' };
  }

  try {
    const { error } = await client
      .from('message_reactions')
      .delete()
      .eq('message_id', messageId)
      .eq('user_id', userId);

    if (error) {
      if (isMissingReactionsTableError(error)) {
        return { success: false, tableMissing: true };
      }
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر إزالة التفاعل من السيرفر.'),
      };
    }
    return { success: true };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر إزالة التفاعل من السيرفر.'),
    };
  }
}

