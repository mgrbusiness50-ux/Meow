import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient.ts';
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
  errorMessage?: string;
}

function isStorageBucketOrPolicyUnavailable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { message?: unknown; error?: unknown; statusCode?: unknown; status?: unknown };
  const msg = `${String(errObj.message || '')} ${String(errObj.error || '')}`.toLowerCase();
  const status = String(errObj.statusCode ?? errObj.status ?? '');

  if (
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('offline') ||
    msg.includes('timeout')
  ) {
    return false;
  }

  return (
    (msg.includes('bucket') && (msg.includes('not found') || msg.includes('does not exist'))) ||
    status === '404' ||
    msg.includes('row-level security') ||
    msg.includes('violates row-level security')
  );
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

export function inferExtensionFromMimeOrName(mimeType: string, fileName?: string): string {
  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (MIME_TO_EXT[cleanMime]) return MIME_TO_EXT[cleanMime];

  const nameExt = (fileName || '').trim().split('.').pop()?.toLowerCase() || '';
  if (/^[a-z0-9]{2,5}$/.test(nameExt)) {
    return nameExt === 'jpeg' ? 'jpg' : nameExt;
  }
  return 'jpg';
}

export function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string } | null {
  const trimmed = (dataUrl || '').trim();
  const match = trimmed.match(/^data:([^;,]+);base64,(.+)$/i);
  if (!match) return null;

  const mimeType = match[1].toLowerCase().trim() || 'image/jpeg';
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

export async function uploadBlobToPublicBucket(params: {
  bucket: PublicImageBucket;
  userId: string;
  blob: Blob;
  mimeType: string;
  subFolder?: string;
  extension?: string;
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

  const cleanMime = (params.mimeType || params.blob.type || 'image/jpeg')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const ext = params.extension || inferExtensionFromMimeOrName(cleanMime);
  const folderPrefix = params.subFolder
    ? `${params.userId}/${params.subFolder.replace(/^\/+|\/+$/g, '')}`
    : params.userId;
  const filePath = `${folderPrefix}/${Date.now()}-${generateUuid().slice(0, 8)}.${ext}`;

  try {
    const { error } = await client.storage
      .from(params.bucket)
      .upload(filePath, params.blob, {
        contentType: cleanMime,
        upsert: false,
        cacheControl: '3600',
      });

    if (error) {
      if (isStorageBucketOrPolicyUnavailable(error)) {
        return {
          success: false,
          bucketUnavailable: true,
          errorMessage: `مخزن الملفات (${params.bucket}) لسه متفعلش على Supabase.`,
        };
      }
      return {
        success: false,
        errorMessage: 'ماقدرناش نرفع الصورة على السيرفر، جرب تاني.',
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
  } catch {
    return {
      success: false,
      errorMessage: 'حصلت مشكلة وقت رفع الصورة على السيرفر.',
    };
  }
}

export async function uploadImageOrPassThrough(params: {
  bucket: PublicImageBucket;
  userId: string;
  source: string;
  subFolder?: string;
}): Promise<{ url: string; uploaded: boolean; usedInlineFallback?: boolean; errorMessage?: string }> {
  const trimmed = (params.source || '').trim();
  if (!trimmed || !isDataUrl(trimmed)) {
    return { url: trimmed, uploaded: false };
  }

  const parsed = dataUrlToBlob(trimmed);
  if (!parsed) {
    return { url: trimmed, uploaded: false, errorMessage: 'صيغة الصورة غير صالحة.' };
  }

  const res = await uploadBlobToPublicBucket({
    bucket: params.bucket,
    userId: params.userId,
    blob: parsed.blob,
    mimeType: parsed.mimeType,
    subFolder: params.subFolder,
  });

  if (!res.success || !res.publicUrl) {
    if (res.bucketUnavailable) {
      return { url: trimmed, uploaded: true, usedInlineFallback: true };
    }
    return { url: trimmed, uploaded: false, errorMessage: res.errorMessage };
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
    if (isDataUrl(clean) && !uploaded.uploaded) {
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
  unavailableLabel: string;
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

  const cleanMime = (params.mimeType || params.blob.type || 'image/jpeg')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const ext = inferExtensionFromMimeOrName(cleanMime, params.fileName);
  const filePath = `${params.userId}/${Date.now()}-${generateUuid().slice(0, 8)}.${ext}`;

  try {
    const { error } = await client.storage
      .from(params.bucket)
      .upload(filePath, params.blob, {
        contentType: cleanMime,
        upsert: false,
        cacheControl: '3600',
      });

    if (error) {
      if (isStorageBucketOrPolicyUnavailable(error)) {
        return {
          success: false,
          bucketUnavailable: true,
          errorMessage: params.unavailableLabel,
        };
      }
      return {
        success: false,
        errorMessage: 'تعذر رفع صورة المرفق، حاول مرة أخرى.',
      };
    }

    return {
      success: true,
      path: filePath,
    };
  } catch {
    return {
      success: false,
      errorMessage: 'حدث خطأ أثناء رفع صورة المرفق.',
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
    unavailableLabel: 'مخزن مرفقات الدعم (support-attachments) غير مفعّل بعد على Supabase.',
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
    unavailableLabel: 'مخزن مرفقات البلاغات (report-attachments) غير مفعّل بعد على Supabase.',
  });
}
