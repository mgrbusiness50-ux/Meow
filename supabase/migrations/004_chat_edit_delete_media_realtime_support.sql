-- ============================================================================
-- Meow App - Migration 004:
-- 1. Message editing (edited_at, RLS, immutable-field protection trigger)
-- 2. Video attachment type ('video') + conversation last_message sync on edit/delete
-- 3. Storage buckets & strict RLS for chat-media, avatars, pet-photos, custom-stickers, support-attachments
-- 4. Enhanced support_messages (category, attachment_path, rate limit, field protection)
-- Safe & Idempotent. DO NOT run automatically from app code; review & apply in Supabase SQL Editor.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. public.messages: Add edited_at + allow 'video' message & reply types
-- ----------------------------------------------------------------------------
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS edited_at timestamptz NULL;

DO $$
DECLARE
  con_name text;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  JOIN pg_class t ON c.conrelid = t.oid
  JOIN pg_namespace n ON t.relnamespace = n.oid
  WHERE n.nspname = 'public'
    AND t.relname = 'messages'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%type%text%image%file%audio%sticker%'
    AND pg_get_constraintdef(c.oid) NOT ILIKE '%reply_to_type%';

  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.messages DROP CONSTRAINT %I', con_name);
  END IF;
END
$$;

ALTER TABLE public.messages
  DROP CONSTRAINT IF EXISTS chk_messages_type_valid;
ALTER TABLE public.messages
  ADD CONSTRAINT chk_messages_type_valid
  CHECK (type IN ('text', 'image', 'video', 'file', 'audio', 'sticker'));

DO $$
DECLARE
  con_name text;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  JOIN pg_class t ON c.conrelid = t.oid
  JOIN pg_namespace n ON t.relnamespace = n.oid
  WHERE n.nspname = 'public'
    AND t.relname = 'messages'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%reply_to_type%';

  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.messages DROP CONSTRAINT %I', con_name);
  END IF;
END
$$;

ALTER TABLE public.messages
  DROP CONSTRAINT IF EXISTS chk_messages_reply_to_type_valid;
ALTER TABLE public.messages
  ADD CONSTRAINT chk_messages_reply_to_type_valid
  CHECK (reply_to_type IS NULL OR reply_to_type IN ('text', 'image', 'video', 'file', 'audio', 'sticker'));

-- Allow authenticated clients to update status, deleted_at, and (for own text messages) text + edited_at
REVOKE UPDATE ON public.messages FROM authenticated;
GRANT UPDATE (status, deleted_at, text, edited_at) ON public.messages TO authenticated;

-- Separate clear RLS policies for soft-delete vs text editing
DROP POLICY IF EXISTS messages_update_sender_soft_delete ON public.messages;
CREATE POLICY messages_update_sender_soft_delete ON public.messages
  FOR UPDATE TO authenticated
  USING (
    is_system = false
    AND auth.uid() = sender_id
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  )
  WITH CHECK (
    auth.uid() = sender_id
    AND deleted_at IS NOT NULL
  );

DROP POLICY IF EXISTS messages_update_sender_edit ON public.messages;
CREATE POLICY messages_update_sender_edit ON public.messages
  FOR UPDATE TO authenticated
  USING (
    is_system = false
    AND auth.uid() = sender_id
    AND type = 'text'
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
        AND public.is_not_blocked(c.user_a_id, c.user_b_id)
    )
  )
  WITH CHECK (
    is_system = false
    AND auth.uid() = sender_id
    AND type = 'text'
    AND deleted_at IS NULL
    AND edited_at IS NOT NULL
    AND length(trim(COALESCE(text, ''))) > 0
  );

-- Harden protect_message_update(): enforce text edit rules & immutable created_at
CREATE OR REPLACE FUNCTION public.protect_message_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  is_privileged boolean := (
    jwt_role = 'service_role'
    OR current_user IN ('postgres', 'supabase_admin', 'service_role')
  );
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.legacy_id IS DISTINCT FROM OLD.legacy_id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
     OR NEW.is_system IS DISTINCT FROM OLD.is_system
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.file_url IS DISTINCT FROM OLD.file_url
     OR NEW.file_name IS DISTINCT FROM OLD.file_name
     OR NEW.file_size IS DISTINCT FROM OLD.file_size
     OR NEW.audio_duration IS DISTINCT FROM OLD.audio_duration
     OR NEW.sticker_url IS DISTINCT FROM OLD.sticker_url
     OR NEW.sticker_emoji IS DISTINCT FROM OLD.sticker_emoji
     OR NEW.sticker_title IS DISTINCT FROM OLD.sticker_title
     OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
     OR NEW.reply_to_sender_name IS DISTINCT FROM OLD.reply_to_sender_name
     OR NEW.reply_to_text IS DISTINCT FROM OLD.reply_to_text
     OR NEW.reply_to_type IS DISTINCT FROM OLD.reply_to_type
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Messages are immutable except status, soft delete, and sender text edits';
  END IF;

  IF OLD.is_system THEN
    RAISE EXCEPTION 'System messages cannot be modified';
  END IF;

  -- Soft delete checks
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    IF OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot restore a deleted message';
    END IF;
    IF NEW.deleted_at IS NULL THEN
      RAISE EXCEPTION 'deleted_at cannot be cleared';
    END IF;
    IF NOT is_privileged AND auth.uid() IS DISTINCT FROM OLD.sender_id THEN
      RAISE EXCEPTION 'Only sender can delete their own message';
    END IF;
  END IF;

  -- Text editing checks (sender own non-deleted text message only)
  IF (NEW.text IS DISTINCT FROM OLD.text) OR (NEW.edited_at IS DISTINCT FROM OLD.edited_at) THEN
    IF NOT is_privileged THEN
      IF auth.uid() IS DISTINCT FROM OLD.sender_id THEN
        RAISE EXCEPTION 'Only sender can edit their own message';
      END IF;
      IF OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Deleted messages cannot be edited';
      END IF;
      IF OLD.type <> 'text' THEN
        RAISE EXCEPTION 'Only text messages can be edited';
      END IF;
      IF length(trim(COALESCE(NEW.text, ''))) = 0 THEN
        RAISE EXCEPTION 'Edited message text cannot be empty';
      END IF;
      IF length(trim(NEW.text)) > 4000 THEN
        RAISE EXCEPTION 'Edited message exceeds maximum length';
      END IF;
      NEW.text := trim(NEW.text);
      NEW.edited_at := COALESCE(NEW.edited_at, now());
    END IF;
  END IF;

  -- Delivery / read status checks
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT is_privileged THEN
      IF auth.uid() = OLD.sender_id THEN
        RAISE EXCEPTION 'Sender cannot alter message delivery/read status directly';
      END IF;
      IF NEW.status NOT IN ('delivered', 'read') THEN
        RAISE EXCEPTION 'Only status = delivered or read is permitted when updating messages';
      END IF;
      IF OLD.status = 'read' AND NEW.status = 'delivered' THEN
        RAISE EXCEPTION 'Cannot downgrade message status from read to delivered';
      END IF;
    ELSIF NEW.status IS NULL OR NEW.status NOT IN ('sent', 'delivered', 'read') THEN
      RAISE EXCEPTION 'Invalid message status value';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Include 'video' in initial message preview trigger + update last_message when latest message is edited/deleted
CREATE OR REPLACE FUNCTION public.handle_new_message_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  conv record;
  recipient_id uuid;
  sender_name text;
  recipient_notif_enabled boolean;
  preview_text text;
BEGIN
  preview_text := CASE NEW.type
    WHEN 'sticker' THEN '🎭 ملصق: ' || COALESCE(NULLIF(NEW.sticker_title, ''), NULLIF(NEW.sticker_emoji, ''), 'مياو')
    WHEN 'image' THEN '📷 صورة'
    WHEN 'video' THEN '🎬 فيديو'
    WHEN 'audio' THEN '🎤 رسالة صوتية'
    WHEN 'file' THEN '📎 ' || COALESCE(NULLIF(NEW.file_name, ''), 'ملف مرفق')
    ELSE COALESCE(NEW.text, '')
  END;

  UPDATE public.conversations
  SET
    last_message = preview_text,
    last_message_at = NEW.created_at
  WHERE id = NEW.conversation_id;

  IF NEW.is_system OR NEW.sender_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.user_a_id, c.user_b_id, c.pet_id
  INTO conv
  FROM public.conversations c
  WHERE c.id = NEW.conversation_id;

  recipient_id := CASE WHEN conv.user_a_id = NEW.sender_id THEN conv.user_b_id ELSE conv.user_a_id END;

  INSERT INTO public.conversation_user_state (
    conversation_id, user_id, unread_count, is_pinned, is_hidden, updated_at
  )
  VALUES (
    NEW.conversation_id, recipient_id, 1, false, false, now()
  )
  ON CONFLICT (conversation_id, user_id) DO UPDATE
  SET
    unread_count = public.conversation_user_state.unread_count + 1,
    is_hidden = false,
    updated_at = now();

  SELECT p.name INTO sender_name FROM public.profiles p WHERE p.id = NEW.sender_id;
  SELECT p.notifications_enabled INTO recipient_notif_enabled FROM public.profiles p WHERE p.id = recipient_id;

  IF COALESCE(recipient_notif_enabled, true) THEN
    INSERT INTO public.notifications (
      user_id, dedupe_key, type, title, body,
      read, dismissed, celebrated,
      target_tab, target_sub_tab, target_conversation_id, target_pet_id
    )
    VALUES (
      recipient_id,
      'new_msg:' || NEW.id::text || ':' || recipient_id::text,
      'new_message',
      'رسالة جديدة من ' || COALESCE(sender_name, 'مستخدم'),
      preview_text,
      false, false, false,
      'chat', 'chats', NEW.conversation_id, conv.pet_id
    )
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_conversation_last_message_on_message_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  latest_msg_id uuid;
  next_preview text;
BEGIN
  IF (NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at)
     AND (NEW.text IS NOT DISTINCT FROM OLD.text) THEN
    RETURN NEW;
  END IF;

  SELECT m.id INTO latest_msg_id
  FROM public.messages m
  WHERE m.conversation_id = NEW.conversation_id
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT 1;

  IF latest_msg_id = NEW.id THEN
    IF NEW.deleted_at IS NOT NULL THEN
      next_preview := 'تم مسح الرسالة';
    ELSE
      next_preview := CASE NEW.type
        WHEN 'sticker' THEN '🎭 ملصق: ' || COALESCE(NULLIF(NEW.sticker_title, ''), NULLIF(NEW.sticker_emoji, ''), 'مياو')
        WHEN 'image' THEN '📷 صورة'
        WHEN 'video' THEN '🎬 فيديو'
        WHEN 'audio' THEN '🎤 رسالة صوتية'
        WHEN 'file' THEN '📎 ' || COALESCE(NULLIF(NEW.file_name, ''), 'ملف مرفق')
        ELSE COALESCE(NEW.text, '')
      END;
    END IF;

    UPDATE public.conversations
    SET last_message = next_preview,
        updated_at = now()
    WHERE id = NEW.conversation_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_messages_after_update_sync_last_msg ON public.messages;
CREATE TRIGGER trg_messages_after_update_sync_last_msg
  AFTER UPDATE OF deleted_at, text ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_conversation_last_message_on_message_update();

-- Keep Realtime publication & REPLICA IDENTITY FULL active
ALTER TABLE public.contact_requests REPLICA IDENTITY FULL;
ALTER TABLE public.conversations REPLICA IDENTITY FULL;
ALTER TABLE public.conversation_user_state REPLICA IDENTITY FULL;
ALTER TABLE public.messages REPLICA IDENTITY FULL;
ALTER TABLE public.notifications REPLICA IDENTITY FULL;

-- ----------------------------------------------------------------------------
-- 2. Storage Buckets & Strict RLS Policies
-- ----------------------------------------------------------------------------

-- 2.1 Private chat-media (images, videos, voice notes, documents) - 25 MB limit
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'chat-media',
  'chat-media',
  false,
  26214400,
  ARRAY[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp',
    'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/aac',
    'application/pdf', 'text/plain', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 26214400,
  allowed_mime_types = ARRAY[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp',
    'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/aac',
    'application/pdf', 'text/plain', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ];

-- 2.2 Public-read avatars bucket (owner-scoped writes: <user_id>/<file>)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'avatars',
  'avatars',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

DROP POLICY IF EXISTS avatars_select_public ON storage.objects;
CREATE POLICY avatars_select_public ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS avatars_insert_owner ON storage.objects;
CREATE POLICY avatars_insert_owner ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS avatars_update_owner ON storage.objects;
CREATE POLICY avatars_update_owner ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS avatars_delete_owner ON storage.objects;
CREATE POLICY avatars_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- 2.3 Public-read pet-photos bucket (owner-scoped writes: <user_id>/<file>)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'pet-photos',
  'pet-photos',
  true,
  12582912,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = true,
  file_size_limit = 12582912,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

DROP POLICY IF EXISTS pet_photos_select_public ON storage.objects;
CREATE POLICY pet_photos_select_public ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'pet-photos');

DROP POLICY IF EXISTS pet_photos_insert_owner ON storage.objects;
CREATE POLICY pet_photos_insert_owner ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'pet-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS pet_photos_update_owner ON storage.objects;
CREATE POLICY pet_photos_update_owner ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'pet-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'pet-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS pet_photos_delete_owner ON storage.objects;
CREATE POLICY pet_photos_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'pet-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- 2.4 Public-read custom-stickers bucket (owner-scoped writes: <user_id>/<file>)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'custom-stickers',
  'custom-stickers',
  true,
  4194304,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = true,
  file_size_limit = 4194304,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

DROP POLICY IF EXISTS custom_stickers_select_public ON storage.objects;
CREATE POLICY custom_stickers_select_public ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'custom-stickers');

DROP POLICY IF EXISTS custom_stickers_insert_owner ON storage.objects;
CREATE POLICY custom_stickers_insert_owner ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'custom-stickers'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS custom_stickers_delete_owner ON storage.objects;
CREATE POLICY custom_stickers_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'custom-stickers'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- 2.5 Private support-attachments bucket (owner insert/select + Edge Function service_role read)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'support-attachments',
  'support-attachments',
  false,
  8388608,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 8388608,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS support_attachments_select_owner ON storage.objects;
CREATE POLICY support_attachments_select_owner ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'support-attachments'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS support_attachments_insert_owner ON storage.objects;
CREATE POLICY support_attachments_insert_owner ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'support-attachments'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS support_attachments_delete_owner ON storage.objects;
CREATE POLICY support_attachments_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'support-attachments'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- ----------------------------------------------------------------------------
-- 3. Contact Us (support_messages): category, attachment_path & anti-spam rate limit
-- ----------------------------------------------------------------------------
ALTER TABLE public.support_messages
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'general'
    CHECK (category IN ('general', 'technical', 'report', 'suggestion', 'account')),
  ADD COLUMN IF NOT EXISTS attachment_path text NULL;

CREATE OR REPLACE FUNCTION public.enforce_support_message_rate_limit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  recent_count integer := 0;
  dup_exists boolean := false;
BEGIN
  IF length(trim(COALESCE(NEW.subject, ''))) = 0
     OR length(trim(COALESCE(NEW.message, ''))) = 0 THEN
    RAISE EXCEPTION 'Subject and message are required';
  END IF;

  NEW.subject := trim(NEW.subject);
  NEW.message := trim(NEW.message);

  SELECT count(*) INTO recent_count
  FROM public.support_messages sm
  WHERE sm.user_id = NEW.user_id
    AND sm.created_at > now() - interval '10 minutes';

  IF recent_count >= 5 THEN
    RAISE EXCEPTION 'Too many support messages sent recently. Please wait before submitting again.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.support_messages sm
    WHERE sm.user_id = NEW.user_id
      AND sm.subject = NEW.subject
      AND sm.message = NEW.message
      AND sm.created_at > now() - interval '2 minutes'
  ) INTO dup_exists;

  IF dup_exists THEN
    RAISE EXCEPTION 'Duplicate support message submitted too quickly.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_support_messages_rate_limit ON public.support_messages;
CREATE TRIGGER trg_support_messages_rate_limit
  BEFORE INSERT ON public.support_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_support_message_rate_limit();

CREATE OR REPLACE FUNCTION public.protect_support_message_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.sender_name IS DISTINCT FROM OLD.sender_name
     OR NEW.sender_email IS DISTINCT FROM OLD.sender_email
     OR NEW.sender_phone IS DISTINCT FROM OLD.sender_phone
     OR NEW.category IS DISTINCT FROM OLD.category
     OR NEW.attachment_path IS DISTINCT FROM OLD.attachment_path
     OR NEW.subject IS DISTINCT FROM OLD.subject
     OR NEW.message IS DISTINCT FROM OLD.message
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Support message sender content is immutable';
  END IF;

  IF (NEW.email_notified IS DISTINCT FROM OLD.email_notified OR NEW.email_notified_at IS DISTINCT FROM OLD.email_notified_at)
     AND jwt_role <> 'service_role'
     AND current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    RAISE EXCEPTION 'Only backend service_role can update email notification delivery state';
  END IF;

  IF NEW.admin_reply IS DISTINCT FROM OLD.admin_reply AND COALESCE(TRIM(NEW.admin_reply), '') <> '' THEN
    NEW.replied_at = COALESCE(NEW.replied_at, now());
    IF NEW.status IN ('new', 'in_progress') THEN
      NEW.status = 'replied';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
