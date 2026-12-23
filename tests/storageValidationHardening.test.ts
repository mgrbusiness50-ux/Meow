import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIO_BUCKET_ALLOWED_MIMES,
  STORAGE_BUCKET_CONFIG,
  sanitizeImageSrc,
  validateUploadedFile,
} from '../src/utils/sanitize.ts';
import { processImageFileForUpload } from '../src/utils/imageUpload.ts';

vi.mock('https://esm.sh/@supabase/supabase-js@2.49.1', () => ({
  createClient: vi.fn(),
}));

const UID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const CONV_ID = '33333333-3333-4333-8333-333333333333';
const PET_ID = '44444444-4444-4444-8444-444444444444';

function makeSizedBlob(sizeBytes: number, type: string): Blob {
  return {
    size: sizeBytes,
    type,
  } as unknown as Blob;
}

describe('Storage Validation & Bucket Alignment Hardening', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it('1. Enforces exact per-bucket file size limits matching SQL migrations', () => {
    const MB = 1024 * 1024;
    expect(STORAGE_BUCKET_CONFIG.avatars.maxBytes).toBe(5 * MB);
    expect(STORAGE_BUCKET_CONFIG['pet-photos'].maxBytes).toBe(12 * MB);
    expect(STORAGE_BUCKET_CONFIG['custom-stickers'].maxBytes).toBe(4 * MB);
    expect(STORAGE_BUCKET_CONFIG['support-attachments'].maxBytes).toBe(12 * MB);
    expect(STORAGE_BUCKET_CONFIG['report-attachments'].maxBytes).toBe(8 * MB);
    expect(STORAGE_BUCKET_CONFIG['chat-media'].maxBytes).toBe(25 * MB);

    expect(
      validateUploadedFile({ name: 'a.jpg', type: 'image/jpeg', size: 5 * MB }, 'image', {
        bucket: 'avatars',
      }).valid
    ).toBe(true);
    expect(
      validateUploadedFile({ name: 'a.jpg', type: 'image/jpeg', size: 5 * MB + 1 }, 'image', {
        bucket: 'avatars',
      }).valid
    ).toBe(false);

    expect(
      validateUploadedFile({ name: 's.png', type: 'image/png', size: 4 * MB }, 'image', {
        bucket: 'custom-stickers',
      }).valid
    ).toBe(true);
    expect(
      validateUploadedFile({ name: 's.png', type: 'image/png', size: 4 * MB + 1 }, 'image', {
        bucket: 'custom-stickers',
      }).valid
    ).toBe(false);

    expect(
      validateUploadedFile({ name: 'r.webp', type: 'image/webp', size: 8 * MB }, 'image', {
        bucket: 'report-attachments',
      }).valid
    ).toBe(true);
    expect(
      validateUploadedFile({ name: 'r.webp', type: 'image/webp', size: 8 * MB + 1 }, 'image', {
        bucket: 'report-attachments',
      }).valid
    ).toBe(false);

    expect(
      validateUploadedFile({ name: 'sup.jpg', type: 'image/jpeg', size: 12 * MB }, 'image', {
        bucket: 'support-attachments',
      }).valid
    ).toBe(true);
    expect(
      validateUploadedFile({ name: 'sup.jpg', type: 'image/jpeg', size: 12 * MB + 1 }, 'image', {
        bucket: 'support-attachments',
      }).valid
    ).toBe(false);

    expect(
      validateUploadedFile({ name: 'p.jpg', type: 'image/jpeg', size: 12 * MB }, 'image', {
        bucket: 'pet-photos',
      }).valid
    ).toBe(true);
    expect(
      validateUploadedFile({ name: 'p.jpg', type: 'image/jpeg', size: 12 * MB + 1 }, 'image', {
        bucket: 'pet-photos',
      }).valid
    ).toBe(false);

    expect(
      validateUploadedFile({ name: 'v.mp4', type: 'video/mp4', size: 25 * MB }, 'video', {
        bucket: 'chat-media',
      }).valid
    ).toBe(true);
    expect(
      validateUploadedFile({ name: 'v.mp4', type: 'video/mp4', size: 25 * MB + 1 }, 'video', {
        bucket: 'chat-media',
      }).valid
    ).toBe(false);
  });

  it('2. Rejects image/bmp, unsupported audio/flac, and spoofed MIMEs before upload', async () => {
    expect(
      validateUploadedFile({ name: 'photo.bmp', type: 'image/bmp', size: 1024 }, 'image').valid
    ).toBe(false);
    expect(
      validateUploadedFile({ name: 'photo.bmp', type: '', size: 1024 }, 'image').valid
    ).toBe(false);
    expect(
      validateUploadedFile(
        { name: 'photo.bmp', type: 'application/octet-stream', size: 1024 },
        'image'
      ).valid
    ).toBe(false);
    expect(sanitizeImageSrc('data:image/bmp;base64,Qk0=')).not.toContain('image/bmp');

    // Wildcard audio/* removed: unsupported audio/flac must fail while bucket audio MIMEs pass
    expect(
      validateUploadedFile({ name: 'track.flac', type: 'audio/flac', size: 4096 }, 'audio').valid
    ).toBe(false);
    for (const allowedAudioMime of AUDIO_BUCKET_ALLOWED_MIMES) {
      expect(
        validateUploadedFile({ name: 'voice', type: allowedAudioMime, size: 4096 }, 'audio').valid
      ).toBe(true);
    }

    // Spoofed HTML disguised with .jpg or .mp4 extension must be rejected strictly
    expect(
      validateUploadedFile({ name: 'cat.jpg', type: 'text/html', size: 1024 }, 'image').valid
    ).toBe(false);
    expect(
      validateUploadedFile({ name: 'clip.mp4', type: 'text/html', size: 1024 }, 'video').valid
    ).toBe(false);

    // processImageFileForUpload rejects data:application/octet-stream from untrusted .bmp filename
    class MockFileReaderBmp {
      result: string | null = null;
      onload: ((ev: { target: { result: string } }) => void) | null = null;
      readAsDataURL() {
        this.result = 'data:application/octet-stream;base64,Qk0=';
        this.onload?.({ target: { result: this.result } });
      }
    }
    vi.stubGlobal('FileReader', MockFileReaderBmp as unknown as typeof FileReader);

    const bmpFile = new File([new Uint8Array([66, 77])], 'bad.bmp', {
      type: 'application/octet-stream',
    });
    const bmpProcessed = await processImageFileForUpload(bmpFile, { bucket: 'pet-photos' });
    expect(bmpProcessed.success).toBe(false);
  });

  it('3. Storage upload services block oversized/disallowed/octet-stream payloads BEFORE calling Supabase upload, and never forward application/octet-stream', async () => {
    const uploadCalls: Array<{ bucket: string; path: string; contentType?: string }> = [];
    const storageFromSpy = vi.fn((bucket: string) => ({
      upload: async (path: string, _blob: Blob, opts?: { contentType?: string }) => {
        uploadCalls.push({ bucket, path, contentType: opts?.contentType });
        return { error: null };
      },
      getPublicUrl: (path: string) => ({
        data: { publicUrl: `https://cdn.test/${bucket}/${path}` },
      }),
      createSignedUrl: async (path: string) => ({
        data: { signedUrl: `https://cdn.test/signed/${bucket}/${path}` },
        error: null,
      }),
    }));

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        storage: { from: storageFromSpy },
      }),
    }));

    const [
      {
        AVATARS_BUCKET,
        CUSTOM_STICKERS_BUCKET,
        PET_PHOTOS_BUCKET,
        uploadBlobToPublicBucket,
        uploadReportAttachmentInSupabase,
        uploadSupportAttachmentInSupabase,
      },
      { uploadChatMediaInSupabase },
    ] = await Promise.all([
      import('../src/services/supabaseStorageService.ts'),
      import('../src/services/supabaseChatService.ts'),
    ]);

    const MB = 1024 * 1024;

    // Pre-upload rejects before Supabase .from() call
    const badAvatar = await uploadBlobToPublicBucket({
      bucket: AVATARS_BUCKET,
      userId: UID,
      blob: makeSizedBlob(5 * MB + 1, 'image/jpeg'),
      mimeType: 'image/jpeg',
    });
    expect(badAvatar.success).toBe(false);
    expect(badAvatar.errorCategory).toBe('file_too_large');
    expect(badAvatar.errorMessage).toContain('5 MB');

    const badSticker = await uploadBlobToPublicBucket({
      bucket: CUSTOM_STICKERS_BUCKET,
      userId: UID,
      blob: makeSizedBlob(4 * MB + 1, 'image/png'),
      mimeType: 'image/png',
    });
    expect(badSticker.success).toBe(false);
    expect(badSticker.errorCategory).toBe('file_too_large');
    expect(badSticker.errorMessage).toContain('4 MB');

    const badReport = await uploadReportAttachmentInSupabase({
      userId: UID,
      blob: makeSizedBlob(8 * MB + 1, 'image/jpeg'),
      mimeType: 'image/jpeg',
    });
    expect(badReport.success).toBe(false);
    expect(badReport.errorCategory).toBe('file_too_large');
    expect(badReport.errorMessage).toContain('8 MB');

    const badSupport = await uploadSupportAttachmentInSupabase({
      userId: UID,
      blob: makeSizedBlob(12 * MB + 1, 'image/jpeg'),
      mimeType: 'image/jpeg',
    });
    expect(badSupport.success).toBe(false);
    expect(badSupport.errorCategory).toBe('file_too_large');
    expect(badSupport.errorMessage).toContain('12 MB');

    const badBmpChat = await uploadChatMediaInSupabase({
      conversationId: CONV_ID,
      senderId: UID,
      blob: makeSizedBlob(1024, 'image/bmp'),
      mimeType: 'image/bmp',
      fileName: 'legacy.bmp',
    });
    expect(badBmpChat.success).toBe(false);
    expect(badBmpChat.errorCategory).toBe('invalid_mime');

    const badOctetUnknownExt = await uploadChatMediaInSupabase({
      conversationId: CONV_ID,
      senderId: UID,
      blob: makeSizedBlob(1024, 'application/octet-stream'),
      mimeType: 'application/octet-stream',
      fileName: 'payload.exe',
    });
    expect(badOctetUnknownExt.success).toBe(false);
    expect(badOctetUnknownExt.errorCategory).toBe('invalid_mime');

    const badOctetNoExt = await uploadBlobToPublicBucket({
      bucket: PET_PHOTOS_BUCKET,
      userId: UID,
      blob: makeSizedBlob(1024, ''),
      mimeType: 'application/octet-stream',
    });
    expect(badOctetNoExt.success).toBe(false);
    expect(badOctetNoExt.errorCategory).toBe('invalid_mime');

    // None of the rejected uploads may touch storage.from()
    expect(storageFromSpy).not.toHaveBeenCalled();
    expect(uploadCalls).toHaveLength(0);

    // Trusted mobile empty/octet-stream extension resolves cleanly and sends real MIME (never application/octet-stream)
    const trustedOctetDoc = await uploadChatMediaInSupabase({
      conversationId: CONV_ID,
      senderId: UID,
      blob: makeSizedBlob(2048, 'application/octet-stream'),
      mimeType: 'application/octet-stream',
      fileName: 'adoption-contract.docx',
    });
    expect(trustedOctetDoc.success).toBe(true);
    expect(trustedOctetDoc.storagePath).toMatch(/\.docx$/);
    expect(uploadCalls[0].contentType).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );

    const trustedOctetPhoto = await uploadBlobToPublicBucket({
      bucket: PET_PHOTOS_BUCKET,
      userId: UID,
      blob: makeSizedBlob(2048, ''),
      mimeType: '',
      fileName: 'cat.JPG',
    });
    expect(trustedOctetPhoto.success).toBe(true);
    expect(uploadCalls[1].contentType).toBe('image/jpeg');
  });

  it('4. admin-moderation delete_pet protects shared active pet-photos by relying solely on Migration 009 storage_cleanup_queue', async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';

    const removedObjects: Array<{ bucket: string; paths: string[] }> = [];
    const listMock = vi.fn(async () => ({
      data: [{ id: 'shared-1', name: 'shared-photo.jpg' }],
      error: null,
    }));

    const adminClient = {
      storage: {
        from: (bucket: string) => ({
          list: listMock,
          remove: async (paths: string[]) => {
            removedObjects.push({ bucket, paths });
            return { error: null };
          },
        }),
      },
      from: (table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: ADMIN_ID, deleted_at: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'user_role_assignments') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({
                  data: [{ user_id: ADMIN_ID, role_id: 'role-admin', is_active: true, expires_at: null, revoked_at: null }],
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'admin_roles') {
          return {
            select: () => ({
              in: async () => ({
                data: [{ id: 'role-admin', code: 'admin', is_active: true }],
                error: null,
              }),
            }),
          };
        }
        if (table === 'pets') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { owner_id: UID },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'storage_cleanup_queue') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  limit: async () => ({
                    // Suppose DB kept shared-photo.jpg out of the queue because another active listing uses it
                    data: [
                      {
                        id: 'q-unreferenced',
                        bucket: 'pet-photos',
                        object_path: `${UID}/${PET_ID}/unique-photo.jpg`,
                        owner_user_id: UID,
                        attempt_count: 0,
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
            update: () => ({
              in: async () => ({ error: null }),
            }),
          };
        }
        return {};
      },
      rpc: async () => ({ data: true, error: null }),
    };

    const { handleAdminModerationRequest } = await import(
      '../supabase/functions/admin-moderation/index.ts'
    );

    const res = await handleAdminModerationRequest(
      new Request('https://fn.test/admin-moderation', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-jwt' },
        body: JSON.stringify({ action: 'delete_pet', petId: PET_ID, reason: 'policy' }),
      }),
      {
        createUserClient: () =>
          ({ auth: { getUser: async () => ({ data: { user: { id: ADMIN_ID } }, error: null }) } }) as never,
        createAdminClient: () => adminClient as never,
      }
    );

    expect(res.status).toBe(200);
    // Only queued unreferenced pet-photos item is deleted; blind storage.list prefix scan is never called
    expect(listMock).not.toHaveBeenCalled();
    expect(removedObjects).toEqual([
      { bucket: 'pet-photos', paths: [`${UID}/${PET_ID}/unique-photo.jpg`] },
    ]);
  });
});
