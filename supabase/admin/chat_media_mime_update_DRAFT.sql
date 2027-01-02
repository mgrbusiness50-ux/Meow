-- ============================================================================
-- DRAFT — NOT APPLIED TO LIVE SUPABASE
-- File: supabase/admin/chat_media_mime_update_DRAFT.sql
-- Purpose:
--   Update the private `chat-media` Storage bucket `allowed_mime_types` to
--   support Universal Media & File Sharing ("الوسائط والملفات") formats:
--     - Excel (.xls, .xlsx)
--     - PowerPoint (.ppt, .pptx)
--     - CSV (.csv)
--     - Archives (.zip, .rar, .7z)
--   while strictly preserving:
--     - public = false (private signed URLs only)
--     - file_size_limit = 26214400 (25 MB)
--     - all previously allowed image, video, audio, and document MIME types
--     - NO executable / HTML / SVG / script MIME types
--
-- Target Project (reference only — DO NOT run without explicit approval):
--   name: meow-staging
--   ref:  xpqddjbccaqqygrmhkme
-- ============================================================================

BEGIN;

UPDATE storage.buckets
SET
  public = false,
  file_size_limit = 26214400,
  allowed_mime_types = ARRAY[
    -- Images
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/heic',
    'image/heif',
    'image/avif',
    -- Videos
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'video/3gpp',
    'video/x-m4v',
    -- Audio
    'audio/webm',
    'audio/mp4',
    'audio/x-m4a',
    'audio/ogg',
    'audio/mpeg',
    'audio/wav',
    'audio/aac',
    'audio/3gpp',
    'audio/amr',
    -- Documents (PDF, Word, Excel, PowerPoint, Text, CSV)
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
    'text/csv',
    -- Archives (ZIP, RAR, 7Z)
    'application/zip',
    'application/x-zip-compressed',
    'application/x-rar-compressed',
    'application/vnd.rar',
    'application/x-7z-compressed'
  ]
WHERE id = 'chat-media';

-- Verification query (read-only):
-- SELECT id, public, file_size_limit, allowed_mime_types
-- FROM storage.buckets
-- WHERE id = 'chat-media';

COMMIT;
