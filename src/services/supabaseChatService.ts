import { ChatMessage } from '../types.ts';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient.ts';
import {
  DbMessageRow,
  formatArabicClock,
  mapDbMessageToModel,
} from './supabaseMappers.ts';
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
    message.includes('deleted_at') && (message.includes('column') || message.includes('schema cache'))
  ) {
    return 'ميزة مسح الرسائل تحتاج تحديث قاعدة البيانات (migration 003) لتفعيل حقل المسح.';
  }
  if (message.includes('messages are immutable')) {
    return 'قاعدة البيانات تمنع تعديل الرسائل؛ يلزم تطبيق تحديث migration 003 لتفعيل مسح الرسائل.';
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

  await Promise.all(
    targets.map(async (m) => {
      if (!m.storagePath) return;
      const signed = await resolveChatMediaSignedUrl(m.storagePath);
      if (signed) {
        m.fileUrl = signed;
      }
    })
  );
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
  'image/bmp': 'bmp',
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
  'text/plain': 'txt',
};

function inferChatMediaExtension(mimeType: string, fileName?: string, explicitExt?: string): string {
  if (explicitExt && /^[a-z0-9]{2,5}$/i.test(explicitExt.trim())) {
    return explicitExt.trim().toLowerCase();
  }
  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (CHAT_MIME_TO_EXT[cleanMime]) {
    return CHAT_MIME_TO_EXT[cleanMime];
  }
  const nameExt = (fileName || '').trim().split('.').pop()?.toLowerCase() || '';
  if (/^[a-z0-9]{2,5}$/.test(nameExt)) {
    return nameExt === 'jpeg' ? 'jpg' : nameExt;
  }
  if (cleanMime.startsWith('video/')) return 'mp4';
  if (cleanMime.startsWith('audio/')) return 'webm';
  if (cleanMime.startsWith('image/')) return 'jpg';
  return 'bin';
}

export async function uploadChatMediaInSupabase(params: {
  conversationId: string;
  senderId: string;
  blob: Blob;
  mimeType: string;
  extension?: string;
  fileName?: string;
}): Promise<UploadChatMediaResult> {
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

  const rawMime = (params.mimeType || params.blob.type || 'application/octet-stream')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const cleanMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  if (typeof params.blob?.size === 'number' && params.blob.size > 26_214_400) {
    return {
      success: false,
      errorCategory: 'file_too_large',
      errorMessage: 'حجم الملف أكبر من الحد المسموح في السيرفر (25 MB).',
    };
  }
  const ext = inferChatMediaExtension(cleanMime, params.fileName, params.extension);
  const filePath = `${params.conversationId}/${params.senderId}/${Date.now()}-${generateUuid().slice(0, 8)}.${ext}`;

  try {
    const { error } = await client.storage
      .from(CHAT_MEDIA_BUCKET)
      .upload(filePath, params.blob, {
        contentType: cleanMime,
        upsert: false,
        cacheControl: '3600',
      });

    if (error) {
      const classified = classifyStorageUploadError(
        error,
        CHAT_MEDIA_BUCKET,
        'وسائط الشات',
        '25 MB'
      );
      return {
        success: false,
        errorCategory: classified.category,
        errorMessage:
          classified.errorMessage || getDbErrorMessage(error, 'فشل رفع الملف، جرب تاني.'),
      };
    }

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
}): Promise<{ success: boolean; data?: ChatMessage; errorMessage?: string }> {
  const client = getSupabaseClient();
  if (
    !client ||
    !isValidUuid(params.conversationId) ||
    !isValidUuid(params.senderId)
  ) {
    return { success: false, errorMessage: 'بيانات المحادثة مش سليمة.' };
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

  const msgId = params.id && isValidUuid(params.id) ? params.id : generateUuid();
  const basePayload: Record<string, unknown> = {
    id: msgId,
    conversation_id: params.conversationId,
    sender_id: params.senderId,
    is_system: false,
    type: params.message.type || 'text',
    text: params.message.text ?? null,
    file_url: params.message.storagePath
      ? buildChatStorageRef(params.message.storagePath)
      : params.message.fileUrl ?? null,
    file_name: params.message.fileName ?? null,
    file_size: params.message.fileSize ?? null,
    audio_duration:
      typeof params.message.audioDuration === 'number'
        ? Math.max(0, Math.round(params.message.audioDuration))
        : null,
    sticker_url: params.message.stickerUrl ?? null,
    sticker_emoji: params.message.stickerEmoji ?? null,
    sticker_title: params.message.stickerTitle ?? null,
    status: 'sent',
    ...(params.message.legacyId ? { legacy_id: params.message.legacyId } : {}),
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
    let { data, error } = await client
      .from('messages')
      .insert(extendedPayload)
      .select('*')
      .single();

    // Graceful fallback if migration 003 reply_to columns haven't been executed yet
    if (error && extendedPayload !== basePayload) {
      const errMsg = String(error.message || '').toLowerCase();
      if (
        error.code === '42703' ||
        error.code === 'PGRST204' ||
        errMsg.includes('reply_to_') ||
        errMsg.includes('column')
      ) {
        const retry = await client
          .from('messages')
          .insert(basePayload)
          .select('*')
          .single();
        data = retry.data;
        error = retry.error;
      }
    }

    // Idempotent handling when a deterministic legacy_id already exists (e.g. concurrent auto greeting)
    if (error && params.message.legacyId) {
      const errMsg = String(error.message || '').toLowerCase();
      if (error.code === '23505' || errMsg.includes('duplicate key')) {
        const existingRes = await client
          .from('messages')
          .select('*')
          .eq('legacy_id', params.message.legacyId)
          .maybeSingle();
        if (!existingRes.error && existingRes.data) {
          data = existingRes.data;
          error = null;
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
    const mapped = mapDbMessageToModel(row, params.senderId);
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
          errorMessage: 'تعديل الرسائل يحتاج تطبيق تحديث قاعدة البيانات (migration 004).',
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
      .from('conversation_user_state')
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
