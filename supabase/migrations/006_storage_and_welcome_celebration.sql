-- ============================================================================
-- Meow App - Migration 006:
-- 1. Align & repair private Storage buckets ('support-attachments', 'chat-media')
--    and strictly scope their RLS policies (leaving 'report-attachments' untouched)
-- 2. Per-user cross-device celebration state (conversation_user_state.welcome_celebrated)
-- 3. Atomic server-side auto-greeting ('داااوووووود') on mating acceptance only
-- Safe & Idempotent. DO NOT run automatically from app code; review & apply in Supabase SQL Editor.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Private support-attachments bucket (Contact Us screenshots)
--    Aligned to client image validation (12 MB, jpeg/png/webp/gif) + path traversal guard
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'support-attachments',
  'support-attachments',
  false,
  12582912,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 12582912,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif'];

DROP POLICY IF EXISTS support_attachments_select_owner ON storage.objects;
CREATE POLICY support_attachments_select_owner ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'support-attachments'
    AND name NOT LIKE '%..%'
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
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS support_attachments_delete_owner ON storage.objects;
CREATE POLICY support_attachments_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'support-attachments'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- ----------------------------------------------------------------------------
-- 2. Private chat-media bucket (Chat images, videos, audio, documents)
--    25 MB limit, full MIME allowlist + participant-only RLS policies
--    Path convention: <conversation_id>/<auth.uid()>/<filename>
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'chat-media',
  'chat-media',
  false,
  26214400,
  ARRAY[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif',
    'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp', 'video/x-m4v',
    'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/3gpp', 'audio/amr',
    'application/pdf', 'text/plain', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 26214400,
  allowed_mime_types = ARRAY[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif',
    'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp', 'video/x-m4v',
    'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/3gpp', 'audio/amr',
    'application/pdf', 'text/plain', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ];

DROP POLICY IF EXISTS chat_media_select_participants ON storage.objects;
CREATE POLICY chat_media_select_participants ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND name NOT LIKE '%..%'
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id::text = (storage.foldername(name))[1]
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  );

DROP POLICY IF EXISTS chat_media_insert_participants ON storage.objects;
CREATE POLICY chat_media_insert_participants ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'chat-media'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[2] = auth.uid()::text
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id::text = (storage.foldername(name))[1]
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
        AND public.is_not_blocked(c.user_a_id, c.user_b_id)
    )
  );

DROP POLICY IF EXISTS chat_media_delete_owner ON storage.objects;
CREATE POLICY chat_media_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[2] = auth.uid()::text
  );

-- ----------------------------------------------------------------------------
-- 3. Per-user cross-device welcome celebration flag (once per user per conversation)
-- ----------------------------------------------------------------------------
ALTER TABLE public.conversation_user_state
  ADD COLUMN IF NOT EXISTS welcome_celebrated boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.protect_conversation_user_state()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Cannot reassign conversation_user_state ownership';
  END IF;

  -- Direct client updates (trigger depth <= 1) may only reset unread_count to 0,
  -- keep hidden_at monotonic, and keep welcome_celebrated monotonic (true cannot revert to false)
  IF pg_trigger_depth() <= 1
     AND jwt_role <> 'service_role'
     AND current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    IF NEW.unread_count IS DISTINCT FROM OLD.unread_count AND NEW.unread_count <> 0 THEN
      RAISE EXCEPTION 'Clients cannot manually set unread_count to non-zero values';
    END IF;
    IF OLD.hidden_at IS NOT NULL AND (NEW.hidden_at IS NULL OR NEW.hidden_at < OLD.hidden_at) THEN
      RAISE EXCEPTION 'Cannot clear or backdate hidden_at cutoff';
    END IF;
    IF OLD.welcome_celebrated = true AND NEW.welcome_celebrated = false THEN
      RAISE EXCEPTION 'Cannot reset welcome_celebrated once recorded';
    END IF;
    IF NEW.is_hidden = true AND OLD.is_hidden = false AND NEW.hidden_at IS NOT DISTINCT FROM OLD.hidden_at THEN
      NEW.hidden_at = now();
    ELSIF NEW.is_hidden = true AND NEW.hidden_at IS NULL THEN
      NEW.hidden_at = now();
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Atomic mating-only auto greeting ('داااوووووود') in handle_contact_request_accepted()
--    Sent ONCE per conversation as a normal message from the approving receiver (NEW.receiver_id).
--    Never inserted for adoption requests.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_contact_request_accepted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  conv_id uuid;
  conv_inserted boolean := false;
  receiver_name text;
  pet_record record;
  sys_text text;
  sender_notif_enabled boolean;
  greeting_legacy_id text;
BEGIN
  IF NOT (OLD.status = 'pending' AND NEW.status = 'accepted') THEN
    RETURN NEW;
  END IF;

  SELECT p.id, p.name, p.adoption_type, p.group_count, p.must_adopt_together
  INTO pet_record
  FROM public.pets p
  WHERE p.id = NEW.receiver_pet_id;

  SELECT p.name INTO receiver_name FROM public.profiles p WHERE p.id = NEW.receiver_id;
  SELECT p.notifications_enabled INTO sender_notif_enabled FROM public.profiles p WHERE p.id = NEW.sender_id;

  -- Idempotent conversation creation (only once per accepted request)
  INSERT INTO public.conversations (
    request_id, user_a_id, user_b_id, pet_id, pet_type,
    last_message, last_message_at
  )
  VALUES (
    NEW.id, NEW.sender_id, NEW.receiver_id, NEW.receiver_pet_id, NEW.type,
    'تمت الموافقة على طلب التواصل! يمكنكما التحدث الآن.', now()
  )
  ON CONFLICT (request_id) DO NOTHING
  RETURNING id INTO conv_id;

  IF conv_id IS NOT NULL THEN
    conv_inserted := true;
  ELSE
    SELECT c.id INTO conv_id FROM public.conversations c WHERE c.request_id = NEW.id;
  END IF;

  -- Per-user state rows (idempotent)
  INSERT INTO public.conversation_user_state (
    conversation_id, user_id, unread_count, is_pinned, is_hidden, welcome_celebrated
  )
  VALUES
    (conv_id, NEW.sender_id, 0, false, false, false),
    (conv_id, NEW.receiver_id, 0, false, false, false)
  ON CONFLICT (conversation_id, user_id) DO NOTHING;

  -- Seed initial system & request messages only on initial creation
  IF conv_inserted THEN
    IF pet_record.adoption_type = 'group' THEN
      sys_text := 'تمت الموافقة على طلب التواصل بخصوص التبني الجماعي «'
        || COALESCE(pet_record.name, 'مجموعة أليفة')
        || '» (' || COALESCE(pet_record.group_count, 2)::text || ' حيوانات).';
    ELSE
      sys_text := 'تمت الموافقة على طلب التواصل بنجاح 🐾. يمكنك التحدث مباشرة داخل التطبيق بأمان، ولا يظهر رقم الهاتف إلا عند تفعيله من إعدادات الخصوصية.';
    END IF;

    INSERT INTO public.messages (conversation_id, sender_id, is_system, type, text, status, created_at)
    VALUES (conv_id, NULL, true, 'text', sys_text, 'read', now());

    IF COALESCE(TRIM(NEW.message), '') <> '' THEN
      INSERT INTO public.messages (conversation_id, sender_id, is_system, type, text, status, created_at)
      VALUES (conv_id, NEW.sender_id, false, 'text', TRIM(NEW.message), 'delivered', now() + interval '2 milliseconds');
    END IF;

    -- Auto mating greeting ('داااوووووود') sent ONCE by the approving user (mating ONLY)
    IF NEW.type = 'mating' THEN
      greeting_legacy_id := 'auto_mating_greeting:' || NEW.id::text;
      INSERT INTO public.messages (
        legacy_id, conversation_id, sender_id, is_system, type, text, status, created_at
      )
      VALUES (
        greeting_legacy_id,
        conv_id,
        NEW.receiver_id,
        false,
        'text',
        'داااوووووود',
        'sent',
        now() + interval '5 milliseconds'
      )
      ON CONFLICT (legacy_id) DO NOTHING;
    END IF;
  END IF;

  -- Idempotent approval notification for sender (only once)
  IF COALESCE(sender_notif_enabled, true) THEN
    INSERT INTO public.notifications (
      user_id, dedupe_key, type, title, body,
      read, dismissed, celebrated,
      target_tab, target_sub_tab, target_request_id, target_conversation_id, target_pet_id
    )
    VALUES (
      NEW.sender_id,
      'req_accepted:' || NEW.id::text || ':' || NEW.sender_id::text,
      CASE WHEN NEW.type = 'mating' THEN 'mating_approved' ELSE 'adoption_approved' END,
      CASE WHEN NEW.type = 'mating' THEN 'تمت الموافقة على التزاوج 🎉' ELSE 'تمت الموافقة على طلب التبني 🏠' END,
      CASE WHEN NEW.type = 'mating'
        THEN 'مبارك! تمت الموافقة على طلب التزاوج مع ' || COALESCE(receiver_name, 'المالك') || ' بخصوص «' || COALESCE(pet_record.name, '') || '».'
        ELSE 'تمت الموافقة على طلب التبني مع ' || COALESCE(receiver_name, 'المالك') || ' بخصوص «' || COALESCE(pet_record.name, '') || '».'
      END,
      false, false, false,
      'chat', 'chats', NEW.id, conv_id, NEW.receiver_pet_id
    )
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;
