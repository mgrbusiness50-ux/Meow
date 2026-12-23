import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient.ts';
import {
  normalizeMimeAlias,
  resolveTrustedUploadMime,
  STORAGE_BUCKET_CONFIG,
} from '../utils/sanitize.ts';
import { generateUuid, isValidUuid } from '../utils/uuid.ts';

export const AVATARS_BUCKET = 'avatars';
export const PET_PHOTOS_BUCKET = 'pet-photos';
export const CUSTOM_STICKERS_BUCKET = 'custom-stickers';
export const SUPPORT_ATTACHMENTS_BUCKET = 'support-attachments';
export const REPORT_ATTACHMENTS_BUCKET = 'report-attachments';

export type PublicImageBucket =
  | typeof AVATARS_BUCKET
  | typeof PET_PHOTOS_BUCKET
  | typeof CUSTOM_STICKERS_BUCKET;

export interface StorageUploadResult {
  success: boolean;
  path?: string;
  publicUrl?: string;
  signedUrl?: string;
  bucketUnavailable?: boolean;
  errorCategory?: StorageErrorCategory;
  errorMessage?: string;
}

export type StorageErrorCategory =
  | 'bucket_missing'
  | 'rls_denied'
  | 'file_too_large'
  | 'invalid_mime'
  | 'network'
  | 'unknown';

export interface ClassifiedStorageError {
  category: StorageErrorCategory;
  bucketUnavailable: boolean;
  errorMessage: string;
}

export function classifyStorageUploadError(
  error: unknown,
  bucket: string,
  kindLabel = 'الملفات',
  maxSizeLabel?: string
): ClassifiedStorageError {
  const errObj =
    error && typeof error === 'object'
      ? (error as {
          message?: unknown;
          error?: unknown;
          statusCode?: unknown;
          status?: unknown;
          code?: unknown;
        })
      : null;
  const msg = `${String(errObj?.message || '')} ${String(errObj?.error || '')}`.toLowerCase();
  const status = String(errObj?.statusCode ?? errObj?.status ?? '').trim();
  const code = String(errObj?.code ?? '').trim();

  if (
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('offline') ||
    msg.includes('timeout') ||
    msg.includes('err_internet')
  ) {
    return {
      category: 'network',
      bucketUnavailable: false,
      errorMessage: 'مفيش اتصال بالإنترنت، جرب تاني كمان شوية.',
    };
  }

  if (
    status === '413' ||
    msg.includes('payload too large') ||
    msg.includes('entity too large') ||
    msg.includes('maximum allowed size') ||
    msg.includes('file too large') ||
    (msg.includes('exceed') && msg.includes('size'))
  ) {
    return {
      category: 'file_too_large',
      bucketUnavailable: false,
      errorMessage: maxSizeLabel
        ? `حجم الملف أكبر من الحد المسموح في السيرفر (${maxSizeLabel}).`
        : 'حجم الملف أكبر من الحد المسموح في السيرفر.',
    };
  }

  if (
    status === '415' ||
    msg.includes('mime type') ||
    msg.includes('content type') ||
    msg.includes('content-type') ||
    msg.includes('invalid file type') ||
    (msg.includes('mime') && msg.includes('not supported')) ||
    (msg.includes('format') && msg.includes('not supported'))
  ) {
    return {
      category: 'invalid_mime',
      bucketUnavailable: false,
      errorMessage: 'صيغة أو نوع الملف ده مش مدعوم للرفع في هذا المخزن.',
    };
  }

  if (
    ((msg.includes('bucket') || msg.includes('resource')) &&
      (msg.includes('not found') || msg.includes('does not exist'))) ||
    status === '404'
  ) {
    return {
      category: 'bucket_missing',
      bucketUnavailable: true,
      errorMessage: `مخزن ${kindLabel} (${bucket}) غير مفعّل بعد على Supabase.`,
    };
  }

  if (
    code === '42501' ||
    status === '401' ||
    status === '403' ||
    msg.includes('row-level security') ||
    msg.includes('violates row-level security') ||
    msg.includes('permission denied') ||
    msg.includes('unauthorized') ||
    msg.includes('not authorized') ||
    msg.includes('access denied')
  ) {
    return {
      category: 'rls_denied',
      bucketUnavailable: false,
      errorMessage: `معندكش صلاحية لرفع الملف في مخزن ${kindLabel} (${bucket}) — تأكد من تسجيل الدخول وسياسات الأمان (RLS).`,
    };
  }

  return {
    category: 'unknown',
    bucketUnavailable: false,
    errorMessage: '',
  };
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

export function inferExtensionFromMimeOrName(mimeType: string, fileName?: string): string {
  const cleanMime = normalizeMimeAlias(mimeType);
  if (MIME_TO_EXT[cleanMime]) return MIME_TO_EXT[cleanMime];

  const resolvedMime = resolveTrustedUploadMime({
    rawMime: cleanMime,
    fileName,
    allowedMimes: Object.keys(MIME_TO_EXT),
  });
  if (resolvedMime && MIME_TO_EXT[resolvedMime]) {
    return MIME_TO_EXT[resolvedMime];
  }
  return 'jpg';
}

export function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string } | null {
  const trimmed = (dataUrl || '').trim();
  const match = trimmed.match(/^data:([^;,]+);base64,(.+)$/i);
  if (!match) return null;

  const mimeType = normalizeMimeAlias(match[1]);
  if (!mimeType) return null;
  const base64Body = match[2].replace(/\s+/g, '');

  try {
    const binary = atob(base64Body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { blob: new Blob([bytes], { type: mimeType }), mimeType };
  } catch {
    return null;
  }
}

export function isDataUrl(value?: string | null): boolean {
  return Boolean(value && /^data:/i.test(value.trim()));
}

export function isBlobUrl(value?: string | null): boolean {
  return Boolean(value && /^blob:/i.test(value.trim()));
}

export function isInlineOrBlobUrl(value?: string | null): boolean {
  return Boolean(value && /^(?:data|blob):/i.test(value.trim()));
}

export async function uploadBlobToPublicBucket(params: {
  bucket: PublicImageBucket;
  userId: string;
  blob: Blob;
  mimeType: string;
  subFolder?: string;
  extension?: string;
  fileName?: string;
}): Promise<StorageUploadResult> {
  if (!isSupabaseConfigured()) {
    return { success: false, errorMessage: 'خدمة التخزين غير متاحة حالياً.' };
  }
  const client = getSupabaseClient();
  if (
    !client ||
    typeof client.storage?.from !== 'function' ||
    !isValidUuid(params.userId)
  ) {
    return { success: false, errorMessage: 'يجب تسجيل الدخول قبل رفع الملف.' };
  }

  const rule = STORAGE_BUCKET_CONFIG[params.bucket];
  if (
    !params.blob ||
    typeof params.blob.size !== 'number' ||
    !Number.isFinite(params.blob.size) ||
    params.blob.size <= 0
  ) {
    return { success: false, errorMessage: 'الملف ده فاضي أو مش شغال.' };
  }
  if (params.blob.size > rule.maxBytes) {
    return {
      success: false,
      errorCategory: 'file_too_large',
      errorMessage: `حجم الملف أكبر من الحد المسموح (${rule.maxSizeLabel}).`,
    };
  }

  const resolvedMime = resolveTrustedUploadMime({
    rawMime: params.mimeType || params.blob.type,
    fileName: params.fileName,
    extension: params.extension,
    allowedMimes: rule.allowedMimes,
  });
  if (!resolvedMime) {
    return {
      success: false,
      errorCategory: 'invalid_mime',
      errorMessage: 'صيغة أو نوع الملف ده مش مدعوم للرفع في هذا المخزن.',
    };
  }

  const ext = MIME_TO_EXT[resolvedMime] || inferExtensionFromMimeOrName(resolvedMime, params.fileName);
  const folderPrefix = params.subFolder
    ? `${params.userId}/${params.subFolder.replace(/^\/+|\/+$/g, '')}`
    : params.userId;
  const filePath = `${folderPrefix}/${Date.now()}-${generateUuid().slice(0, 8)}.${ext}`;

  try {
    const { error } = await client.storage
      .from(params.bucket)
      .upload(filePath, params.blob, {
        contentType: resolvedMime,
        upsert: false,
        cacheControl: '3600',
      });

    if (error) {
      const classified = classifyStorageUploadError(
        error,
        params.bucket,
        rule.kindLabel,
        rule.maxSizeLabel
      );
      return {
        success: false,
        bucketUnavailable: classified.bucketUnavailable,
        errorCategory: classified.category,
        errorMessage: classified.errorMessage || 'ماقدرناش نرفع الصورة على السيرفر، جرب تاني.',
      };
    }

    const { data: pubData } = client.storage.from(params.bucket).getPublicUrl(filePath);
    if (!pubData?.publicUrl) {
      return {
        success: false,
        errorMessage: 'الصورة اترفعت بس ماقدرناش نجيب رابط العرض.',
      };
    }

    return {
      success: true,
      path: filePath,
      publicUrl: pubData.publicUrl,
    };
  } catch (err) {
    const classified = classifyStorageUploadError(
      err,
      params.bucket,
      rule.kindLabel,
      rule.maxSizeLabel
    );
    return {
      success: false,
      errorCategory: classified.category,
      errorMessage: classified.errorMessage || 'حصلت مشكلة وقت رفع الصورة على السيرفر.',
    };
  }
}

export async function uploadImageOrPassThrough(params: {
  bucket: PublicImageBucket;
  userId: string;
  source: string;
  subFolder?: string;
}): Promise<{ url: string; uploaded: boolean; errorMessage?: string }> {
  const trimmed = (params.source || '').trim();
  if (!trimmed) {
    return { url: '', uploaded: false };
  }
  if (isBlobUrl(trimmed)) {
    return {
      url: '',
      uploaded: false,
      errorMessage: 'رابط الصورة المحلي غير صالح للحفظ الدائم، يرجى إعادة اختيار الصورة.',
    };
  }
  if (!isDataUrl(trimmed)) {
    return { url: trimmed, uploaded: false };
  }

  const parsed = dataUrlToBlob(trimmed);
  if (!parsed) {
    return { url: '', uploaded: false, errorMessage: 'صيغة الصورة غير صالحة.' };
  }

  const res = await uploadBlobToPublicBucket({
    bucket: params.bucket,
    userId: params.userId,
    blob: parsed.blob,
    mimeType: parsed.mimeType,
    subFolder: params.subFolder,
  });

  if (!res.success || !res.publicUrl) {
    return {
      url: '',
      uploaded: false,
      errorMessage:
        res.errorMessage || 'تعذر رفع الصورة إلى مخزن الملفات، لم يتم حفظ التغيير.',
    };
  }

  return { url: res.publicUrl, uploaded: true };
}

export async function uploadPetPhotosToStorage(
  photos: string[],
  userId: string,
  petId?: string
): Promise<{ urls: string[]; errorMessage?: string }> {
  const results: string[] = [];
  for (const raw of photos) {
    const clean = (raw || '').trim();
    if (!clean) continue;
    const uploaded = await uploadImageOrPassThrough({
      bucket: PET_PHOTOS_BUCKET,
      userId,
      source: clean,
      subFolder: petId && isValidUuid(petId) ? petId : undefined,
    });
    if (
      isInlineOrBlobUrl(clean) &&
      (!uploaded.uploaded || !uploaded.url || isInlineOrBlobUrl(uploaded.url))
    ) {
      return {
        urls: photos,
        errorMessage: uploaded.errorMessage || 'تعذر رفع إحدى صور الأليف إلى السيرفر.',
      };
    }
    results.push(uploaded.url);
  }
  return { urls: results };
}

async function uploadPrivateAttachmentInSupabase(params: {
  bucket: typeof SUPPORT_ATTACHMENTS_BUCKET | typeof REPORT_ATTACHMENTS_BUCKET;
  kindLabel: string;
  userId: string;
  blob: Blob;
  mimeType: string;
  fileName?: string;
}): Promise<StorageUploadResult> {
  if (!isSupabaseConfigured()) {
    return { success: false, errorMessage: 'خدمة التخزين غير متصلة بالسيرفر حالياً.' };
  }
  const client = getSupabaseClient();
  if (
    !client ||
    typeof client.storage?.from !== 'function' ||
    !isValidUuid(params.userId)
  ) {
    return { success: false, errorMessage: 'يجب تسجيل الدخول قبل إرفاق صورة.' };
  }

  const rule = STORAGE_BUCKET_CONFIG[params.bucket];
  if (
    !params.blob ||
    typeof params.blob.size !== 'number' ||
    !Number.isFinite(params.blob.size) ||
    params.blob.size <= 0
  ) {
    return { success: false, errorMessage: 'ملف المرفق فاضي أو غير صالح.' };
  }
  if (params.blob.size > rule.maxBytes) {
    return {
      success: false,
      errorCategory: 'file_too_large',
      errorMessage: `حجم المرفق أكبر من الحد المسموح (${rule.maxSizeLabel}).`,
    };
  }

  const resolvedMime = resolveTrustedUploadMime({
    rawMime: params.mimeType || params.blob.type,
    fileName: params.fileName,
    allowedMimes: rule.allowedMimes,
  });
  if (!resolvedMime) {
    return {
      success: false,
      errorCategory: 'invalid_mime',
      errorMessage: 'صيغة أو نوع الملف ده مش مدعوم للرفع في هذا المخزن.',
    };
  }

  const ext = MIME_TO_EXT[resolvedMime] || inferExtensionFromMimeOrName(resolvedMime, params.fileName);
  const filePath = `${params.userId}/${Date.now()}-${generateUuid().slice(0, 8)}.${ext}`;

  try {
    const { error } = await client.storage
      .from(params.bucket)
      .upload(filePath, params.blob, {
        contentType: resolvedMime,
        upsert: false,
        cacheControl: '3600',
      });

    if (error) {
      const classified = classifyStorageUploadError(
        error,
        params.bucket,
        params.kindLabel,
        rule.maxSizeLabel
      );
      return {
        success: false,
        bucketUnavailable: classified.bucketUnavailable,
        errorCategory: classified.category,
        errorMessage: classified.errorMessage || 'تعذر رفع صورة المرفق، حاول مرة أخرى.',
      };
    }

    return {
      success: true,
      path: filePath,
    };
  } catch (err) {
    const classified = classifyStorageUploadError(
      err,
      params.bucket,
      params.kindLabel,
      rule.maxSizeLabel
    );
    return {
      success: false,
      errorCategory: classified.category,
      errorMessage: classified.errorMessage || 'حدث خطأ أثناء رفع صورة المرفق.',
    };
  }
}

export async function uploadSupportAttachmentInSupabase(params: {
  userId: string;
  blob: Blob;
  mimeType: string;
  fileName?: string;
}): Promise<StorageUploadResult> {
  return uploadPrivateAttachmentInSupabase({
    ...params,
    bucket: SUPPORT_ATTACHMENTS_BUCKET,
    kindLabel: 'مرفقات الدعم',
  });
}

export async function uploadReportAttachmentInSupabase(params: {
  userId: string;
  blob: Blob;
  mimeType: string;
  fileName?: string;
}): Promise<StorageUploadResult> {
  return uploadPrivateAttachmentInSupabase({
    ...params,
    bucket: REPORT_ATTACHMENTS_BUCKET,
    kindLabel: 'مرفقات البلاغات',
  });
}
