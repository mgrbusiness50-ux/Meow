import {
  IMAGE_BUCKET_ALLOWED_MIMES,
  resolveTrustedUploadMime,
  sanitizeImageSrc,
  StorageBucketId,
  validateUploadedFile,
} from './sanitize.ts';

export type ImageUploadResult =
  | { success: true; dataUrl: string }
  | { success: false; errorMessage: string };

export interface ImageUploadProcessOptions {
  maxDimension?: number;
  quality?: number;
  bucket?: StorageBucketId;
  maxBytes?: number;
  onProgress?: (percent: number, stageLabel: string) => void;
}

export function createSafeObjectPreviewUrl(file: File | null | undefined): string | null {
  if (!file || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }
  try {
    return URL.createObjectURL(file);
  } catch {
    return null;
  }
}

export function revokeSafeObjectPreviewUrl(url: string | null | undefined): void {
  if (!url || typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') {
    return;
  }
  if (url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore object URL revocation errors
    }
  }
}

const DEFAULT_MAX_DIMENSION = 1200;
const DEFAULT_JPEG_QUALITY = 0.82;
const MAX_STORED_DATA_URL_CHARS = 2_400_000;

function readFileAsDataUrl(
  file: File,
  onProgress?: (percent: number, stageLabel: string) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = Math.min(58, Math.max(15, Math.round(15 + (ev.loaded / ev.total) * 43)));
        onProgress?.(pct, 'بنقرأ الصورة...');
      }
    };
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.length > 0) {
        resolve(reader.result);
      } else {
        reject(new Error('EMPTY_FILE_RESULT'));
      }
    };
    reader.onerror = () => {
      reject(reader.error || new Error('FILE_READ_ERROR'));
    };
    reader.onabort = () => {
      reject(new Error('FILE_READ_ABORTED'));
    };
    try {
      reader.readAsDataURL(file);
    } catch (err) {
      reject(err);
    }
  });
}

function compressDataUrlWithCanvas(
  rawDataUrl: string,
  maxDimension: number,
  quality: number
): Promise<string | null> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;

    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      resolve(value);
    };

    const timeoutId = window.setTimeout(() => finish(null), 12000);

    img.onload = () => {
      try {
        const srcWidth = img.naturalWidth || img.width;
        const srcHeight = img.naturalHeight || img.height;
        if (!srcWidth || !srcHeight) {
          finish(null);
          return;
        }

        const scale = Math.min(1, maxDimension / Math.max(srcWidth, srcHeight));
        const targetWidth = Math.max(1, Math.round(srcWidth * scale));
        const targetHeight = Math.max(1, Math.round(srcHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }

        const readBlobAsDataUrl = (blob: Blob): Promise<string | null> =>
          new Promise((resBlob) => {
            const reader = new FileReader();
            reader.onload = () => {
              resBlob(typeof reader.result === 'string' && reader.result.length > 0 ? reader.result : null);
            };
            reader.onerror = () => resBlob(null);
            reader.onabort = () => resBlob(null);
            try {
              reader.readAsDataURL(blob);
            } catch {
              resBlob(null);
            }
          });

        const canvasToBlobSafe = (mime: string, q: number): Promise<Blob | null> =>
          new Promise((resBlob) => {
            if (typeof canvas.toBlob !== 'function') {
              resBlob(null);
              return;
            }
            try {
              canvas.toBlob((blob) => resBlob(blob), mime, q);
            } catch {
              resBlob(null);
            }
          });

        const runEncode = async () => {
          // 1) Try WebP first without white fill so transparent PNG/WebP stays crisp
          ctx.clearRect(0, 0, targetWidth, targetHeight);
          ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

          let webpDataUrl: string | null = null;
          let webpBlob = await canvasToBlobSafe('image/webp', quality);
          if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0) {
            webpDataUrl = await readBlobAsDataUrl(webpBlob);
            if (webpDataUrl && webpDataUrl.length > MAX_STORED_DATA_URL_CHARS) {
              const strongerWebp = await canvasToBlobSafe('image/webp', 0.68);
              if (strongerWebp && strongerWebp.type === 'image/webp' && strongerWebp.size > 0) {
                const strongerUrl = await readBlobAsDataUrl(strongerWebp);
                if (strongerUrl) {
                  webpBlob = strongerWebp;
                  webpDataUrl = strongerUrl;
                }
              }
            }
          }

          if (webpDataUrl && webpDataUrl.startsWith('data:image/webp;base64,')) {
            finish(webpDataUrl);
            return;
          }

          // 2) Safe JPEG fallback with white background for transparent inputs
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, targetWidth, targetHeight);
          ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

          let jpegDataUrl: string | null = null;
          const jpegBlob = await canvasToBlobSafe('image/jpeg', quality);
          if (jpegBlob && jpegBlob.size > 0) {
            jpegDataUrl = await readBlobAsDataUrl(jpegBlob);
          } else {
            const direct = canvas.toDataURL('image/jpeg', quality);
            jpegDataUrl = direct && direct !== 'data:,' ? direct : null;
          }

          if (!jpegDataUrl) {
            finish(null);
            return;
          }
          if (jpegDataUrl.length > MAX_STORED_DATA_URL_CHARS) {
            const strongerBlob = await canvasToBlobSafe('image/jpeg', 0.68);
            const stronger =
              strongerBlob && strongerBlob.size > 0
                ? await readBlobAsDataUrl(strongerBlob)
                : canvas.toDataURL('image/jpeg', 0.68);
            if (stronger && stronger !== 'data:,') {
              jpegDataUrl = stronger;
            }
          }
          finish(jpegDataUrl);
        };

        void runEncode().catch(() => finish(null));
      } catch {
        finish(null);
      }
    };

    img.onerror = () => {
      finish(null);
    };

    img.src = rawDataUrl;
  });
}

/**
 * Validates, reads, normalizes, and compresses a user-selected photo for mobile/WebView upload.
 * Always returns a structured result with a clear Arabic error message on failure.
 */
export async function processImageFileForUpload(
  file: File | null | undefined,
  options: ImageUploadProcessOptions = {}
): Promise<ImageUploadResult> {
  const onProgress = options.onProgress;
  onProgress?.(12, 'بنفحص الصورة...');

  const validation = validateUploadedFile(file, 'image', {
    bucket: options.bucket,
    maxBytes: options.maxBytes,
  });
  if (!validation.valid || !file) {
    return {
      success: false,
      errorMessage: validation.errorMessage || 'ملف الصورة مش مدعوم أو حجمه أكبر من المسموح.',
    };
  }

  onProgress?.(22, 'بنقرأ الصورة...');
  let rawDataUrl = '';
  try {
    rawDataUrl = await readFileAsDataUrl(file, onProgress);
  } catch {
    return {
      success: false,
      errorMessage: 'معرفناش نقرأ الصورة من الموبايل، جرب تاني أو اختار صورة غيرها.',
    };
  }

  onProgress?.(64, 'بنضغط ونجهّز الصورة...');
  // Some Android WebView content:// picks return data:application/octet-stream;base64,...
  // Resolve ONLY when the file has a trusted allowed image MIME/extension; otherwise reject safely.
  if (/^data:application\/octet-stream;base64,/i.test(rawDataUrl)) {
    const trustedMime =
      validation.resolvedMime ||
      resolveTrustedUploadMime({
        rawMime: file.type || 'application/octet-stream',
        fileName: file.name,
        allowedMimes: IMAGE_BUCKET_ALLOWED_MIMES,
      });
    if (!trustedMime) {
      return {
        success: false,
        errorMessage: 'صيغة الصورة مش مدعومة. اختار صورة JPG أو PNG أو WEBP.',
      };
    }
    rawDataUrl = rawDataUrl.replace(
      /^data:application\/octet-stream;base64,/i,
      `data:${trustedMime};base64,`
    );
  }

  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const quality = options.quality ?? DEFAULT_JPEG_QUALITY;
  const effectiveMime = (validation.resolvedMime || file.type || '').toLowerCase();
  const isSmallGif = effectiveMime === 'image/gif' && file.size <= 1_500_000;

  if (!isSmallGif) {
    const compressed = await compressDataUrlWithCanvas(rawDataUrl, maxDimension, quality);
    if (compressed) {
      const safeCompressed = sanitizeImageSrc(compressed, '');
      if (safeCompressed) {
        onProgress?.(100, 'جهّزنا الصورة');
        return { success: true, dataUrl: safeCompressed };
      }
    }
  }

  onProgress?.(90, 'بنتأكد من الصورة...');
  const safeRaw = sanitizeImageSrc(rawDataUrl, '');
  if (!safeRaw) {
    return {
      success: false,
      errorMessage:
        'معرفناش نعالج صيغة الصورة دي، اختار صورة JPG أو PNG أو WEBP.',
    };
  }

  if (/^data:image\/(?:heic|heif|avif);base64,/i.test(safeRaw)) {
    return {
      success: false,
      errorMessage:
        'صيغة الصورة دي محتاجة تتحول لـ JPG أو PNG عشان تترفع على السيرفر، اختار صورة JPG أو PNG أو WEBP.',
    };
  }

  if (safeRaw.length > MAX_STORED_DATA_URL_CHARS * 2) {
    return {
      success: false,
      errorMessage: 'حجم الصورة كبير أوي بعد المعالجة، اختار صورة أصغر.',
    };
  }

  onProgress?.(100, 'جهّزنا الصورة');
  return { success: true, dataUrl: safeRaw };
}
