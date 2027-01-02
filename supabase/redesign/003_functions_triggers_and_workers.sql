-- ============================================================================
-- Meow Clean Functions, Triggers & Workers - 003_functions_triggers_and_workers.sql
--
-- Purpose:
--   Single, ordered, non-duplicated baseline consolidating ALL operational
--   functions, client RPCs, admin/deletion RPCs, push/storage worker queues,
--   and triggers from legacy Migrations 002 through 009.
--
-- Security & Correctness Guarantees:
--   - Every SECURITY DEFINER function sets explicit `SET search_path = public`.
--   - Strict `REVOKE ALL ... FROM PUBLIC, anon` (and `authenticated` on
--     service-role-only functions).
--   - Zero duplicate CREATE TRIGGER definitions.
--   - `trg_*_updated_at` attached strictly to tables declaring `updated_at`.
--   - Compatible with ALL client RPCs, Edge Functions, and `process-background-jobs`.
--
-- IMPORTANT:
--   - Local design file ONLY. Run AFTER 001 and 002 on Staging.
--   - pg_cron scheduling remains commented out until explicitly approved.
-- ============================================================================

-- ============================================================================
-- 1. GENERIC TIMESTAMP, PRIVACY & ROLE GUARDS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_profile_privacy_flags()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- show_phone_in_profile is the single authoritative privacy toggle (matches src/state.ts)
  NEW.show_phone_in_profile = COALESCE(NEW.show_phone_in_profile, false);
  NEW.privacy_mode = CASE WHEN NEW.show_phone_in_profile THEN 'public' ELSE 'private' END;
  NEW.show_phone_only_after_approval = NEW.show_phone_in_profile;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_profile_role()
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
  IF TG_OP = 'INSERT' THEN
    IF NOT is_privileged THEN
      NEW.role := COALESCE(NULLIF(TRIM(NEW.role), ''), 'user');
      IF NEW.role <> 'user' THEN
        RAISE EXCEPTION 'Insufficient privileges to set profile role';
      END IF;
      IF NEW.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Insufficient privileges to set profile archive state';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role AND NOT is_privileged THEN
    RAISE EXCEPTION 'Insufficient privileges to modify profile role';
  END IF;

  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at AND NOT is_privileged THEN
    RAISE EXCEPTION 'Insufficient privileges to modify profile archive state';
  END IF;

  RETURN NEW;
END;
$$;

-- ============================================================================
-- 2. AUTH SIGNUP BOOTSTRAP
-- ============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  display_name text;
  avatar text;
BEGIN
  display_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'name'), ''),
    NULLIF(TRIM(SPLIT_PART(COALESCE(NEW.email, ''), '@', 1)), ''),
    'مستخدم Meow'
  );
  avatar := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'avatar_url'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'picture'), ''),
    ''
  );

  -- Always initialize as regular 'user' with phone hidden by default
  INSERT INTO public.profiles (
    id, role, name, avatar_url,
    show_phone_in_profile, privacy_mode, show_phone_only_after_approval
  )
  VALUES (
    NEW.id, 'user', display_name, avatar,
    false, 'private', false
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_private_details (user_id, email, phone)
  VALUES (NEW.id, COALESCE(NEW.email, ''), '')
  ON CONFLICT (user_id) DO UPDATE
    SET email = COALESCE(NULLIF(EXCLUDED.email, ''), public.user_private_details.email);

  RETURN NEW;
END;
$$;

-- ============================================================================
-- 3. CLIENT RPCs (Phone reveal & per-user conversation actions)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_owner_phone_if_allowed(target_user_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  viewer_id uuid := auth.uid();
  result_phone text;
BEGIN
  IF viewer_id IS NULL OR target_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF viewer_id = target_user_id THEN
    SELECT upd.phone
    INTO result_phone
    FROM public.user_private_details upd
    WHERE upd.user_id = target_user_id;
    RETURN NULLIF(TRIM(COALESCE(result_phone, '')), '');
  END IF;

  IF NOT public.is_not_blocked(viewer_id, target_user_id) THEN
    RETURN NULL;
  END IF;

  SELECT upd.phone
  INTO result_phone
  FROM public.profiles p
  JOIN public.user_private_details upd ON upd.user_id = p.id
  WHERE p.id = target_user_id
    AND p.deleted_at IS NULL
    AND p.show_phone_in_profile = true
    AND p.privacy_mode = 'public';

  RETURN NULLIF(TRIM(COALESCE(result_phone, '')), '');
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_phone_if_allowed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_phone_if_allowed(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.hide_conversation_for_me(p_conversation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.conversations c
    WHERE c.id = p_conversation_id
      AND uid IN (c.user_a_id, c.user_b_id)
  ) THEN
    RAISE EXCEPTION 'Not a participant of this conversation';
  END IF;

  INSERT INTO public.conversation_user_state (
    conversation_id, user_id, unread_count, is_hidden, hidden_at, updated_at
  )
  VALUES (
    p_conversation_id, uid, 0, true, now(), now()
  )
  ON CONFLICT (conversation_id, user_id) DO UPDATE
  SET
    is_hidden = true,
    hidden_at = now(),
    unread_count = 0,
    updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.hide_conversation_for_me(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hide_conversation_for_me(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_conversation_read(p_conversation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.conversations c
    WHERE c.id = p_conversation_id
      AND uid IN (c.user_a_id, c.user_b_id)
  ) THEN
    RAISE EXCEPTION 'Not a participant of this conversation';
  END IF;

  INSERT INTO public.conversation_user_state (
    conversation_id, user_id, unread_count, last_read_at, updated_at
  )
  VALUES (
    p_conversation_id, uid, 0, now(), now()
  )
  ON CONFLICT (conversation_id, user_id) DO UPDATE
  SET
    unread_count = 0,
    last_read_at = now(),
    updated_at = now();

  UPDATE public.messages m
  SET status = 'read'
  WHERE m.conversation_id = p_conversation_id
    AND m.is_system = false
    AND m.sender_id <> uid
    AND m.status <> 'read';
END;
$$;

REVOKE ALL ON FUNCTION public.mark_conversation_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_conversation_read(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_messages_delivered(p_conversation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.conversations c
    WHERE c.id = p_conversation_id
      AND uid IN (c.user_a_id, c.user_b_id)
  ) THEN
    RAISE EXCEPTION 'Not a participant of this conversation';
  END IF;

  UPDATE public.messages m
  SET status = 'delivered'
  WHERE m.conversation_id = p_conversation_id
    AND m.is_system = false
    AND m.sender_id <> uid
    AND m.status = 'sent';
END;
$$;

REVOKE ALL ON FUNCTION public.mark_messages_delivered(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_messages_delivered(uuid) TO authenticated;

-- ============================================================================
-- 4. PETS & GROUP ADOPTION INTEGRITY
-- ============================================================================

CREATE OR REPLACE FUNCTION public.handle_pet_soft_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    NEW.status = 'not_available';
    NEW.also_listed_individually = false;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.cascade_pet_soft_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    DELETE FROM public.saved_pets
    WHERE pet_id = NEW.id;

    UPDATE public.group_adoption_members
    SET deleted_at = NEW.deleted_at,
        updated_at = now()
    WHERE (group_pet_id = NEW.id OR linked_pet_id = NEW.id)
      AND deleted_at IS NULL;

    UPDATE public.health_records
    SET deleted_at = NEW.deleted_at,
        updated_at = now()
    WHERE pet_id = NEW.id
      AND deleted_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_group_adoption_member()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  grp_status text;
  grp_adoption_type text;
  grp_deleted timestamptz;
  linked_deleted timestamptz;
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT p.status, p.adoption_type, p.deleted_at
  INTO grp_status, grp_adoption_type, grp_deleted
  FROM public.pets p
  WHERE p.id = NEW.group_pet_id
    AND p.owner_id = NEW.owner_id;

  IF NOT FOUND OR grp_deleted IS NOT NULL THEN
    RAISE EXCEPTION 'Group adoption listing does not exist or is deleted';
  END IF;

  IF grp_status <> 'adoption' OR grp_adoption_type <> 'group' THEN
    RAISE EXCEPTION 'Target pet listing is not an active group adoption listing';
  END IF;

  IF NEW.linked_pet_id IS NOT NULL THEN
    SELECT p.deleted_at
    INTO linked_deleted
    FROM public.pets p
    WHERE p.id = NEW.linked_pet_id
      AND p.owner_id = NEW.owner_id;

    IF NOT FOUND OR linked_deleted IS NOT NULL THEN
      RAISE EXCEPTION 'Linked member pet does not belong to owner or is deleted';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- ============================================================================
-- 5. CONTACT REQUESTS VALIDATION & IDEMPOTENT ACCEPTANCE WORKFLOW (incl. 006)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.validate_contact_request_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  rec_pet record;
  snd_pet record;
BEGIN
  IF NOT public.is_not_blocked(NEW.sender_id, NEW.receiver_id) THEN
    RAISE EXCEPTION 'Cannot send contact request between blocked users';
  END IF;

  SELECT p.id, p.owner_id, p.status, p.deleted_at
  INTO rec_pet
  FROM public.pets p
  WHERE p.id = NEW.receiver_pet_id;

  IF NOT FOUND OR rec_pet.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Target pet listing is unavailable';
  END IF;

  IF rec_pet.owner_id <> NEW.receiver_id THEN
    RAISE EXCEPTION 'Receiver does not own the target pet';
  END IF;

  IF (NEW.type = 'mating' AND rec_pet.status <> 'mating')
     OR (NEW.type = 'adoption' AND rec_pet.status <> 'adoption') THEN
    RAISE EXCEPTION 'Target pet is not available for %', NEW.type;
  END IF;

  IF NEW.type = 'mating' THEN
    IF NEW.sender_pet_id IS NULL THEN
      RAISE EXCEPTION 'Mating request requires sender_pet_id';
    END IF;

    SELECT p.id, p.owner_id, p.status, p.deleted_at
    INTO snd_pet
    FROM public.pets p
    WHERE p.id = NEW.sender_pet_id;

    IF NOT FOUND OR snd_pet.deleted_at IS NOT NULL OR snd_pet.owner_id <> NEW.sender_id THEN
      RAISE EXCEPTION 'Sender pet does not exist or is not owned by sender';
    END IF;

    IF snd_pet.status <> 'mating' THEN
      RAISE EXCEPTION 'Sender pet must be eligible (status = mating) for a mating request';
    END IF;
  ELSIF NEW.sender_pet_id IS NOT NULL THEN
    SELECT p.id, p.owner_id, p.deleted_at
    INTO snd_pet
    FROM public.pets p
    WHERE p.id = NEW.sender_pet_id;

    IF NOT FOUND OR snd_pet.deleted_at IS NOT NULL OR snd_pet.owner_id <> NEW.sender_id THEN
      RAISE EXCEPTION 'Optional sender_pet_id must belong to an active pet owned by sender';
    END IF;
  END IF;

  NEW.status = 'pending';
  NEW.celebrated = false;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_contact_request_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  actor uuid := auth.uid();
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.legacy_id IS DISTINCT FROM OLD.legacy_id
     OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
     OR NEW.receiver_id IS DISTINCT FROM OLD.receiver_id
     OR NEW.sender_pet_id IS DISTINCT FROM OLD.sender_pet_id
     OR NEW.receiver_pet_id IS DISTINCT FROM OLD.receiver_pet_id
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.message IS DISTINCT FROM OLD.message
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable contact request fields cannot be modified';
  END IF;

  IF jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF actor = OLD.receiver_id THEN
    IF OLD.status <> 'pending' OR NEW.status NOT IN ('accepted', 'rejected') THEN
      RAISE EXCEPTION 'Receiver can only accept or reject a pending request';
    END IF;
    IF NEW.status = 'accepted' AND NOT public.is_not_blocked(OLD.sender_id, OLD.receiver_id) THEN
      RAISE EXCEPTION 'Cannot accept contact request between blocked users';
    END IF;
    IF NEW.celebrated IS DISTINCT FROM OLD.celebrated THEN
      RAISE EXCEPTION 'Receiver cannot alter sender celebration flag';
    END IF;
    RETURN NEW;
  ELSIF actor = OLD.sender_id THEN
    IF OLD.status = 'pending' AND NEW.status = 'withdrawn' AND NEW.celebrated = OLD.celebrated THEN
      RETURN NEW;
    END IF;
    IF OLD.status = 'accepted' AND NEW.status = 'accepted' AND NEW.celebrated = true THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Sender can only withdraw a pending request or celebrate an accepted request';
  END IF;

  RAISE EXCEPTION 'Not authorized to update this contact request';
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_contact_request_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  sender_name text;
  pet_name text;
  rec_notif_enabled boolean;
BEGIN
  SELECT p.name INTO sender_name FROM public.profiles p WHERE p.id = NEW.sender_id;
  SELECT pt.name INTO pet_name FROM public.pets pt WHERE pt.id = NEW.receiver_pet_id;
  SELECT p.notifications_enabled INTO rec_notif_enabled FROM public.profiles p WHERE p.id = NEW.receiver_id;

  IF COALESCE(rec_notif_enabled, true) THEN
    INSERT INTO public.notifications (
      user_id, dedupe_key, type, title, body,
      read, dismissed, celebrated,
      target_tab, target_sub_tab, target_request_id, target_pet_id
    )
    VALUES (
      NEW.receiver_id,
      'req_created:' || NEW.id::text || ':' || NEW.receiver_id::text,
      'contact_request',
      CASE WHEN NEW.type = 'mating' THEN 'طلب تزاوج جديد' ELSE 'طلب تبني جديد' END,
      COALESCE(sender_name, 'مستخدم') || ' أرسل لك طلبًا بخصوص «' || COALESCE(pet_name, 'أليفك') || '».',
      false, false, false,
      'chat', 'requests', NEW.id, NEW.receiver_pet_id
    )
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

-- Latest Migration 006 version with mating-only auto greeting ('داااوووووود')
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

  INSERT INTO public.conversation_user_state (
    conversation_id, user_id, unread_count, is_pinned, is_hidden, welcome_celebrated
  )
  VALUES
    (conv_id, NEW.sender_id, 0, false, false, false),
    (conv_id, NEW.receiver_id, 0, false, false, false)
  ON CONFLICT (conversation_id, user_id) DO NOTHING;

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

-- ============================================================================
-- 6. CONVERSATIONS, MESSAGES, STATE & NOTIFICATIONS (Latest 004 + 006)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.ensure_conversation_user_state_rows()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.conversation_user_state (conversation_id, user_id, unread_count, is_pinned, is_hidden, welcome_celebrated)
  VALUES
    (NEW.id, NEW.user_a_id, 0, false, false, false),
    (NEW.id, NEW.user_b_id, 0, false, false, false)
  ON CONFLICT (conversation_id, user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_message_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  conv record;
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF NEW.is_system THEN
    IF pg_trigger_depth() <= 1
       AND jwt_role <> 'service_role'
       AND current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
      RAISE EXCEPTION 'Clients cannot insert system messages';
    END IF;
    RETURN NEW;
  END IF;

  SELECT c.user_a_id, c.user_b_id
  INTO conv
  FROM public.conversations c
  WHERE c.id = NEW.conversation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found';
  END IF;

  IF NEW.sender_id IS NULL OR NEW.sender_id NOT IN (conv.user_a_id, conv.user_b_id) THEN
    RAISE EXCEPTION 'Sender must be a participant of this conversation';
  END IF;

  IF NOT public.is_not_blocked(conv.user_a_id, conv.user_b_id) THEN
    RAISE EXCEPTION 'Cannot send messages between blocked users';
  END IF;

  RETURN NEW;
END;
$$;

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

CREATE OR REPLACE FUNCTION public.protect_notification_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.legacy_id IS DISTINCT FROM OLD.legacy_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.dedupe_key IS DISTINCT FROM OLD.dedupe_key
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.body IS DISTINCT FROM OLD.body
     OR NEW.target_tab IS DISTINCT FROM OLD.target_tab
     OR NEW.target_sub_tab IS DISTINCT FROM OLD.target_sub_tab
     OR NEW.target_request_id IS DISTINCT FROM OLD.target_request_id
     OR NEW.target_conversation_id IS DISTINCT FROM OLD.target_conversation_id
     OR NEW.target_pet_id IS DISTINCT FROM OLD.target_pet_id
     OR NEW.metadata IS DISTINCT FROM OLD.metadata
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Notification metadata is immutable; only read, dismissed, and celebrated may change';
  END IF;

  RETURN NEW;
END;
$$;

-- ============================================================================
-- 7. REPORTS & SUPPORT MESSAGES PROTECTION & RATE LIMITS (Latest 005)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enforce_report_rate_limit()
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
  recent_count integer := 0;
  dup_exists boolean := false;
BEGIN
  IF length(trim(COALESCE(NEW.reason_label, ''))) = 0 THEN
    RAISE EXCEPTION 'Report reason label is required';
  END IF;

  NEW.target_user_name := trim(COALESCE(NEW.target_user_name, 'مستخدم Meow'));
  NEW.reason_label := trim(NEW.reason_label);
  NEW.details := trim(COALESCE(NEW.details, ''));

  IF length(NEW.details) > 3000 THEN
    RAISE EXCEPTION 'Report details exceed maximum allowed length';
  END IF;

  IF NOT is_privileged THEN
    NEW.email_notified := false;
    NEW.email_notified_at := NULL;
    NEW.email_status := 'pending';
    NEW.email_attempt_count := 0;
    NEW.email_last_attempt_at := NULL;
    NEW.email_last_error := NULL;
  END IF;

  SELECT count(*) INTO recent_count
  FROM public.reports r
  WHERE r.reporter_id = NEW.reporter_id
    AND r.created_at > now() - interval '10 minutes';

  IF recent_count >= 10 THEN
    RAISE EXCEPTION 'Too many reports submitted recently. Please wait before submitting again.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.reports r
    WHERE r.reporter_id = NEW.reporter_id
      AND r.target_user_id = NEW.target_user_id
      AND r.target_type = NEW.target_type
      AND r.reason = NEW.reason
      AND COALESCE(r.pet_id::text, '') = COALESCE(NEW.pet_id::text, '')
      AND COALESCE(r.conversation_id::text, '') = COALESCE(NEW.conversation_id::text, '')
      AND r.created_at > now() - interval '1 minute'
  ) INTO dup_exists;

  IF dup_exists THEN
    RAISE EXCEPTION 'Duplicate report submitted too quickly.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_support_message_rate_limit()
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
  recent_count integer := 0;
  dup_exists boolean := false;
BEGIN
  IF length(trim(COALESCE(NEW.subject, ''))) = 0
     OR length(trim(COALESCE(NEW.message, ''))) = 0 THEN
    RAISE EXCEPTION 'Subject and message are required';
  END IF;

  NEW.subject := trim(NEW.subject);
  NEW.message := trim(NEW.message);

  IF NOT is_privileged THEN
    NEW.email_notified := false;
    NEW.email_notified_at := NULL;
    NEW.email_status := 'pending';
    NEW.email_attempt_count := 0;
    NEW.email_last_attempt_at := NULL;
    NEW.email_last_error := NULL;
  END IF;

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

CREATE OR REPLACE FUNCTION public.protect_report_immutable_fields()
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
     OR NEW.reporter_id IS DISTINCT FROM OLD.reporter_id
     OR NEW.target_user_id IS DISTINCT FROM OLD.target_user_id
     OR NEW.target_user_name IS DISTINCT FROM OLD.target_user_name
     OR NEW.target_type IS DISTINCT FROM OLD.target_type
     OR NEW.pet_id IS DISTINCT FROM OLD.pet_id
     OR NEW.pet_name IS DISTINCT FROM OLD.pet_name
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.reported_message_id IS DISTINCT FROM OLD.reported_message_id
     OR NEW.attachment_path IS DISTINCT FROM OLD.attachment_path
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.reason_label IS DISTINCT FROM OLD.reason_label
     OR NEW.details IS DISTINCT FROM OLD.details
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Report submission fields are immutable';
  END IF;

  IF (
       NEW.email_notified IS DISTINCT FROM OLD.email_notified
       OR NEW.email_notified_at IS DISTINCT FROM OLD.email_notified_at
       OR NEW.email_status IS DISTINCT FROM OLD.email_status
       OR NEW.email_attempt_count IS DISTINCT FROM OLD.email_attempt_count
       OR NEW.email_last_attempt_at IS DISTINCT FROM OLD.email_last_attempt_at
       OR NEW.email_last_error IS DISTINCT FROM OLD.email_last_error
     )
     AND NOT is_privileged THEN
    RAISE EXCEPTION 'Only backend service_role can update report email delivery state';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_support_message_fields()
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

  IF (
       NEW.email_notified IS DISTINCT FROM OLD.email_notified
       OR NEW.email_notified_at IS DISTINCT FROM OLD.email_notified_at
       OR NEW.email_status IS DISTINCT FROM OLD.email_status
       OR NEW.email_attempt_count IS DISTINCT FROM OLD.email_attempt_count
       OR NEW.email_last_attempt_at IS DISTINCT FROM OLD.email_last_attempt_at
       OR NEW.email_last_error IS DISTINCT FROM OLD.email_last_error
     )
     AND NOT is_privileged THEN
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

-- ============================================================================
-- 8. PUSH NOTIFICATIONS & OUTBOX WORKERS (Latest 009)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.register_my_push_token(
  p_token text,
  p_platform text DEFAULT 'android',
  p_app_version text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  clean_token text := NULLIF(TRIM(COALESCE(p_token, '')), '');
  clean_platform text := LOWER(TRIM(COALESCE(p_platform, 'android')));
  clean_app_version text := NULLIF(TRIM(COALESCE(p_app_version, '')), '');
  now_ts timestamptz := now();
  profile_active boolean := false;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF clean_token IS NULL OR length(clean_token) < 16 OR length(clean_token) > 4096 THEN
    RAISE EXCEPTION 'Invalid push token';
  END IF;

  IF clean_platform NOT IN ('android', 'ios', 'web') THEN
    RAISE EXCEPTION 'Unsupported push platform: %', clean_platform;
  END IF;

  IF clean_app_version IS NOT NULL AND length(clean_app_version) > 64 THEN
    clean_app_version := left(clean_app_version, 64);
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = uid
      AND p.deleted_at IS NULL
  ) INTO profile_active;

  IF NOT profile_active THEN
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('push_token:' || clean_token, 0));

  UPDATE public.user_push_tokens
  SET is_active = false,
      updated_at = now_ts
  WHERE token = clean_token
    AND user_id <> uid
    AND is_active = true;

  INSERT INTO public.user_push_tokens (
    user_id, token, platform, app_version, is_active, last_seen_at
  )
  VALUES (
    uid, clean_token, clean_platform, clean_app_version, true, now_ts
  )
  ON CONFLICT (user_id, token) DO UPDATE
  SET
    platform = EXCLUDED.platform,
    app_version = COALESCE(EXCLUDED.app_version, public.user_push_tokens.app_version),
    is_active = true,
    last_seen_at = now_ts,
    updated_at = now_ts;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.register_my_push_token(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_my_push_token(text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enqueue_external_push_for_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  notif_enabled boolean := false;
  conv_muted boolean := false;
  resolved_sender_id uuid := NULL;
  raw_meta_sender text := NULL;
BEGIN
  IF NEW.type NOT IN ('new_message', 'contact_request', 'mating_approved', 'adoption_approved') THEN
    RETURN NEW;
  END IF;

  IF NEW.dismissed = true OR NEW.read = true THEN
    RETURN NEW;
  END IF;

  SELECT p.notifications_enabled INTO notif_enabled
  FROM public.profiles p
  WHERE p.id = NEW.user_id
    AND p.deleted_at IS NULL;

  IF NOT FOUND OR NOT COALESCE(notif_enabled, false) THEN
    RETURN NEW;
  END IF;

  raw_meta_sender := COALESCE(
    NULLIF(TRIM(NEW.metadata ->> 'sender_user_id'), ''),
    NULLIF(TRIM(NEW.metadata ->> 'sender_id'), '')
  );
  IF raw_meta_sender ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    resolved_sender_id := raw_meta_sender::uuid;
  END IF;

  IF resolved_sender_id IS NULL AND NEW.type = 'new_message' AND NEW.target_conversation_id IS NOT NULL THEN
    SELECT CASE
      WHEN c.user_a_id = NEW.user_id THEN c.user_b_id
      WHEN c.user_b_id = NEW.user_id THEN c.user_a_id
      ELSE NULL
    END
    INTO resolved_sender_id
    FROM public.conversations c
    WHERE c.id = NEW.target_conversation_id;
  ELSIF resolved_sender_id IS NULL
        AND NEW.type IN ('contact_request', 'mating_approved', 'adoption_approved')
        AND NEW.target_request_id IS NOT NULL THEN
    SELECT CASE
      WHEN cr.sender_id = NEW.user_id THEN cr.receiver_id
      WHEN cr.receiver_id = NEW.user_id THEN cr.sender_id
      ELSE NULL
    END
    INTO resolved_sender_id
    FROM public.contact_requests cr
    WHERE cr.id = NEW.target_request_id;
  END IF;

  IF resolved_sender_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles sp WHERE sp.id = resolved_sender_id) THEN
      resolved_sender_id := NULL;
    END IF;
  END IF;

  IF resolved_sender_id IS NOT NULL AND resolved_sender_id = NEW.user_id THEN
    RETURN NEW;
  END IF;

  IF resolved_sender_id IS NOT NULL AND NOT public.is_not_blocked(NEW.user_id, resolved_sender_id) THEN
    RETURN NEW;
  END IF;

  IF NEW.type = 'new_message' AND NEW.target_conversation_id IS NOT NULL THEN
    SELECT cus.is_muted INTO conv_muted
    FROM public.conversation_user_state cus
    WHERE cus.conversation_id = NEW.target_conversation_id
      AND cus.user_id = NEW.user_id;

    IF FOUND AND COALESCE(conv_muted, false) THEN
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO public.push_notification_outbox (
    notification_id, recipient_user_id, sender_user_id, event_type,
    title, body, target_tab, target_sub_tab,
    target_conversation_id, target_request_id, target_pet_id,
    dedupe_key, status
  )
  VALUES (
    NEW.id, NEW.user_id, resolved_sender_id, NEW.type,
    NEW.title, NEW.body, COALESCE(NEW.target_tab, 'chat'), NEW.target_sub_tab,
    NEW.target_conversation_id, NEW.target_request_id, NEW.target_pet_id,
    COALESCE(NEW.dedupe_key, 'notif:' || NEW.id::text), 'pending'
  )
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_push_outbox_retry_schedule()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  backoff_seconds integer;
  should_schedule boolean := false;
BEGIN
  IF NEW.status = 'failed' THEN
    IF NEW.attempt_count >= NEW.max_attempts THEN
      NEW.next_retry_at := NULL;
      NEW.last_error := COALESCE(NULLIF(TRIM(NEW.last_error), ''), 'max_attempts_reached');
    ELSE
      IF NEW.next_retry_at IS NULL THEN
        should_schedule := true;
      ELSIF TG_OP = 'INSERT' THEN
        should_schedule := true;
      ELSIF TG_OP = 'UPDATE' THEN
        IF (OLD.status IS DISTINCT FROM 'failed') OR (NEW.attempt_count IS DISTINCT FROM OLD.attempt_count) THEN
          should_schedule := true;
        END IF;
      END IF;

      IF should_schedule THEN
        backoff_seconds := LEAST(1800, (30 * POWER(2, LEAST(GREATEST(NEW.attempt_count - 1, 0), 6)))::integer);
        NEW.next_retry_at := now() + make_interval(secs => backoff_seconds);
      END IF;
    END IF;
  ELSIF NEW.status IN ('pending', 'processing', 'sent', 'skipped') THEN
    NEW.next_retry_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.requeue_retryable_push_outbox(
  p_batch_limit integer DEFAULT 50,
  p_stale_processing_seconds integer DEFAULT 120
)
RETURNS SETOF public.push_notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  safe_limit integer := LEAST(GREATEST(COALESCE(p_batch_limit, 50), 1), 200);
  safe_stale_secs integer := LEAST(GREATEST(COALESCE(p_stale_processing_seconds, 120), 30), 3600);
  now_ts timestamptz := now();
  stale_cutoff timestamptz := now_ts - make_interval(secs => safe_stale_secs);
BEGIN
  UPDATE public.push_notification_outbox
  SET
    status = 'failed',
    next_retry_at = NULL,
    last_error = COALESCE(NULLIF(TRIM(last_error), ''), 'stale_processing_max_attempts'),
    updated_at = now_ts
  WHERE status = 'processing'
    AND attempt_count >= max_attempts
    AND updated_at <= stale_cutoff;

  RETURN QUERY
  WITH eligible AS (
    SELECT o.id
    FROM public.push_notification_outbox o
    WHERE o.attempt_count < o.max_attempts
      AND (
        (o.status = 'failed' AND (o.next_retry_at IS NULL OR o.next_retry_at <= now_ts))
        OR (o.status = 'processing' AND o.updated_at <= stale_cutoff)
      )
    ORDER BY COALESCE(o.next_retry_at, o.updated_at) ASC, o.created_at ASC
    LIMIT safe_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.push_notification_outbox target
  SET
    status = 'pending',
    next_retry_at = NULL,
    updated_at = now_ts
  FROM eligible
  WHERE target.id = eligible.id
  RETURNING target.*;
END;
$$;

REVOKE ALL ON FUNCTION public.requeue_retryable_push_outbox(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_retryable_push_outbox(integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.prune_completed_push_outbox(
  p_retention_days integer DEFAULT 30
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  safe_days integer := GREATEST(COALESCE(p_retention_days, 30), 7);
  deleted_count integer := 0;
BEGIN
  DELETE FROM public.push_notification_outbox
  WHERE (
      status IN ('sent', 'skipped')
      OR (status = 'failed' AND attempt_count >= max_attempts)
    )
    AND updated_at < now() - make_interval(days => safe_days);

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_completed_push_outbox(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_completed_push_outbox(integer) TO service_role;

-- ============================================================================
-- 9. STORAGE CLEANUP QUEUE, ACCOUNT ARCHIVE & ADMIN MODERATION (Latest 009)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.decode_uri_component_safe(
  p_input text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  len integer;
  i integer := 1;
  ch text;
  hex_acc text := '';
  out_text text := '';
BEGIN
  IF p_input IS NULL OR p_input = '' THEN
    RETURN COALESCE(p_input, '');
  END IF;

  IF STRPOS(p_input, '%') = 0 THEN
    RETURN p_input;
  END IF;

  len := length(p_input);
  WHILE i <= len LOOP
    ch := SUBSTRING(p_input FROM i FOR 1);
    IF ch = '%' AND i + 2 <= len AND SUBSTRING(p_input FROM i + 1 FOR 2) ~ '^[0-9A-Fa-f]{2}$' THEN
      hex_acc := hex_acc || SUBSTRING(p_input FROM i + 1 FOR 2);
      i := i + 3;
    ELSE
      IF hex_acc <> '' THEN
        BEGIN
          out_text := out_text || convert_from(decode(hex_acc, 'hex'), 'UTF8');
        EXCEPTION WHEN OTHERS THEN
          RETURN p_input;
        END;
        hex_acc := '';
      END IF;
      out_text := out_text || ch;
      i := i + 1;
    END IF;
  END LOOP;

  IF hex_acc <> '' THEN
    BEGIN
      out_text := out_text || convert_from(decode(hex_acc, 'hex'), 'UTF8');
    EXCEPTION WHEN OTHERS THEN
      RETURN p_input;
    END;
  END IF;

  RETURN out_text;
END;
$$;

CREATE OR REPLACE FUNCTION public.extract_storage_object_path(
  p_raw text,
  p_expected_bucket text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  cleaned text := TRIM(COALESCE(p_raw, ''));
  bucket text := TRIM(COALESCE(p_expected_bucket, ''));
  extracted text := NULL;
  marker text;
  pos integer;
  uuid_prefix_regex text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/].*$';
BEGIN
  IF cleaned = '' OR bucket = '' THEN
    RETURN NULL;
  END IF;

  cleaned := SPLIT_PART(SPLIT_PART(cleaned, '?', 1), '#', 1);

  IF cleaned LIKE 'sb-storage://' || bucket || '/%' THEN
    extracted := SUBSTRING(cleaned FROM length('sb-storage://' || bucket || '/') + 1);
  ELSE
    FOREACH marker IN ARRAY ARRAY[
      '/storage/v1/object/public/' || bucket || '/',
      '/storage/v1/object/sign/' || bucket || '/',
      '/storage/v1/object/authenticated/' || bucket || '/',
      '/storage/v1/object/' || bucket || '/'
    ] LOOP
      pos := STRPOS(cleaned, marker);
      IF pos > 0 THEN
        extracted := SUBSTRING(cleaned FROM pos + length(marker));
        EXIT;
      END IF;
    END LOOP;

    IF extracted IS NULL AND cleaned NOT LIKE 'http://%' AND cleaned NOT LIKE 'https://%' AND cleaned NOT LIKE 'data:%' AND cleaned NOT LIKE 'blob:%' THEN
      IF cleaned LIKE bucket || '/%' THEN
        extracted := SUBSTRING(cleaned FROM length(bucket || '/') + 1);
      ELSE
        extracted := cleaned;
      END IF;
    END IF;
  END IF;

  extracted := public.decode_uri_component_safe(TRIM(BOTH '/' FROM COALESCE(extracted, '')));
  IF extracted = ''
     OR extracted LIKE '%..%'
     OR extracted ~ '(^|/)\.\.?(/|$)'
     OR extracted ~ E'[\\x00-\\x1f]'
     OR extracted !~* uuid_prefix_regex THEN
    RETURN NULL;
  END IF;

  RETURN extracted;
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_pet_storage_paths_for_cleanup(
  p_pet_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pet_owner uuid;
  inserted_count integer := 0;
BEGIN
  IF p_pet_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT p.owner_id INTO pet_owner
  FROM public.pets p
  WHERE p.id = p_pet_id;

  IF pet_owner IS NULL THEN
    RETURN 0;
  END IF;

  WITH raw_urls AS (
    SELECT jsonb_array_elements_text(COALESCE(p.photos, '[]'::jsonb)) AS url
    FROM public.pets p
    WHERE p.id = p_pet_id
      AND jsonb_typeof(COALESCE(p.photos, '[]'::jsonb)) = 'array'
    UNION ALL
    SELECT jsonb_array_elements_text(COALESCE(p.shared_group_photos, '[]'::jsonb)) AS url
    FROM public.pets p
    WHERE p.id = p_pet_id
      AND jsonb_typeof(COALESCE(p.shared_group_photos, '[]'::jsonb)) = 'array'
    UNION ALL
    SELECT elem ->> 'url' AS url
    FROM public.pets p,
         LATERAL jsonb_array_elements(COALESCE(p.photo_entries, '[]'::jsonb)) AS elem
    WHERE p.id = p_pet_id
      AND jsonb_typeof(COALESCE(p.photo_entries, '[]'::jsonb)) = 'array'
    UNION ALL
    SELECT jsonb_array_elements_text(COALESCE(gm.individual_photos, '[]'::jsonb)) AS url
    FROM public.group_adoption_members gm
    LEFT JOIN public.pets lp ON lp.id = gm.linked_pet_id
    WHERE (
        gm.linked_pet_id = p_pet_id
        OR (
          gm.group_pet_id = p_pet_id
          AND (gm.linked_pet_id IS NULL OR lp.id IS NULL OR lp.deleted_at IS NOT NULL)
        )
      )
      AND jsonb_typeof(COALESCE(gm.individual_photos, '[]'::jsonb)) = 'array'
  ),
  parsed AS (
    SELECT DISTINCT public.extract_storage_object_path(url, 'pet-photos') AS object_path
    FROM raw_urls
  ),
  still_active_paths AS (
    SELECT public.extract_storage_object_path(u.url, 'pet-photos') AS object_path
    FROM public.pets p2,
         LATERAL jsonb_array_elements_text(COALESCE(p2.photos, '[]'::jsonb)) AS u(url)
    WHERE p2.owner_id = pet_owner
      AND p2.id <> p_pet_id
      AND p2.deleted_at IS NULL
      AND jsonb_typeof(COALESCE(p2.photos, '[]'::jsonb)) = 'array'
    UNION ALL
    SELECT public.extract_storage_object_path(u.url, 'pet-photos') AS object_path
    FROM public.pets p2,
         LATERAL jsonb_array_elements_text(COALESCE(p2.shared_group_photos, '[]'::jsonb)) AS u(url)
    WHERE p2.owner_id = pet_owner
      AND p2.id <> p_pet_id
      AND p2.deleted_at IS NULL
      AND jsonb_typeof(COALESCE(p2.shared_group_photos, '[]'::jsonb)) = 'array'
    UNION ALL
    SELECT public.extract_storage_object_path(e.elem ->> 'url', 'pet-photos') AS object_path
    FROM public.pets p2,
         LATERAL jsonb_array_elements(COALESCE(p2.photo_entries, '[]'::jsonb)) AS e(elem)
    WHERE p2.owner_id = pet_owner
      AND p2.id <> p_pet_id
      AND p2.deleted_at IS NULL
      AND jsonb_typeof(COALESCE(p2.photo_entries, '[]'::jsonb)) = 'array'
    UNION ALL
    SELECT public.extract_storage_object_path(u.url, 'pet-photos') AS object_path
    FROM public.group_adoption_members gm2
    JOIN public.pets gp2 ON gp2.id = gm2.group_pet_id
    LEFT JOIN public.pets lp2 ON lp2.id = gm2.linked_pet_id
    CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(gm2.individual_photos, '[]'::jsonb)) AS u(url)
    WHERE gm2.owner_id = pet_owner
      AND gm2.deleted_at IS NULL
      AND gp2.deleted_at IS NULL
      AND gm2.group_pet_id <> p_pet_id
      AND (gm2.linked_pet_id IS NULL OR gm2.linked_pet_id <> p_pet_id)
      AND (lp2.id IS NULL OR lp2.deleted_at IS NULL)
      AND jsonb_typeof(COALESCE(gm2.individual_photos, '[]'::jsonb)) = 'array'
  )
  INSERT INTO public.storage_cleanup_queue (target_user_id, target_pet_id, bucket_id, object_path)
  SELECT pet_owner, p_pet_id, 'pet-photos', parsed.object_path
  FROM parsed
  WHERE parsed.object_path IS NOT NULL
    AND parsed.object_path LIKE (pet_owner::text || '/%')
    AND NOT EXISTS (
      SELECT 1
      FROM still_active_paths sap
      WHERE sap.object_path = parsed.object_path
    )
  ON CONFLICT (bucket_id, object_path) DO NOTHING;

  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  RETURN inserted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_pet_storage_paths_for_cleanup(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_pet_storage_paths_for_cleanup(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_user_storage_paths_for_cleanup(
  p_target_user_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  inserted_count integer := 0;
BEGIN
  IF p_target_user_id IS NULL THEN
    RETURN 0;
  END IF;

  WITH candidate_paths AS (
    SELECT
      NULL::uuid AS pet_id,
      'avatars'::text AS bucket_id,
      public.extract_storage_object_path(pr.avatar_url, 'avatars') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.profiles pr
    WHERE pr.id = p_target_user_id

    UNION ALL
    SELECT
      p.id AS pet_id,
      'pet-photos'::text AS bucket_id,
      public.extract_storage_object_path(u.url, 'pet-photos') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.pets p,
         LATERAL jsonb_array_elements_text(COALESCE(p.photos, '[]'::jsonb)) AS u(url)
    WHERE p.owner_id = p_target_user_id
      AND jsonb_typeof(COALESCE(p.photos, '[]'::jsonb)) = 'array'

    UNION ALL
    SELECT
      p.id AS pet_id,
      'pet-photos'::text AS bucket_id,
      public.extract_storage_object_path(u.url, 'pet-photos') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.pets p,
         LATERAL jsonb_array_elements_text(COALESCE(p.shared_group_photos, '[]'::jsonb)) AS u(url)
    WHERE p.owner_id = p_target_user_id
      AND jsonb_typeof(COALESCE(p.shared_group_photos, '[]'::jsonb)) = 'array'

    UNION ALL
    SELECT
      p.id AS pet_id,
      'pet-photos'::text AS bucket_id,
      public.extract_storage_object_path(e.elem ->> 'url', 'pet-photos') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.pets p,
         LATERAL jsonb_array_elements(COALESCE(p.photo_entries, '[]'::jsonb)) AS e(elem)
    WHERE p.owner_id = p_target_user_id
      AND jsonb_typeof(COALESCE(p.photo_entries, '[]'::jsonb)) = 'array'

    UNION ALL
    SELECT
      COALESCE(gm.linked_pet_id, gm.group_pet_id) AS pet_id,
      'pet-photos'::text AS bucket_id,
      public.extract_storage_object_path(u.url, 'pet-photos') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.group_adoption_members gm,
         LATERAL jsonb_array_elements_text(COALESCE(gm.individual_photos, '[]'::jsonb)) AS u(url)
    WHERE gm.owner_id = p_target_user_id
      AND jsonb_typeof(COALESCE(gm.individual_photos, '[]'::jsonb)) = 'array'

    UNION ALL
    SELECT
      NULL::uuid AS pet_id,
      'custom-stickers'::text AS bucket_id,
      public.extract_storage_object_path(s.image_url, 'custom-stickers') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.user_custom_stickers s
    WHERE s.user_id = p_target_user_id

    UNION ALL
    SELECT
      NULL::uuid AS pet_id,
      'report-attachments'::text AS bucket_id,
      public.extract_storage_object_path(r.attachment_path, 'report-attachments') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.reports r
    WHERE r.reporter_id = p_target_user_id

    UNION ALL
    SELECT
      NULL::uuid AS pet_id,
      'support-attachments'::text AS bucket_id,
      public.extract_storage_object_path(sm.attachment_path, 'support-attachments') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.support_messages sm
    WHERE sm.user_id = p_target_user_id

    UNION ALL
    SELECT
      NULL::uuid AS pet_id,
      'support-attachments'::text AS bucket_id,
      public.extract_storage_object_path(
        COALESCE(sm.metadata ->> 'attachmentPath', sm.metadata ->> 'attachment_path'),
        'support-attachments'
      ) AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.support_messages sm
    WHERE sm.user_id = p_target_user_id

    UNION ALL
    SELECT
      NULL::uuid AS pet_id,
      'chat-media'::text AS bucket_id,
      public.extract_storage_object_path(m.file_url, 'chat-media') AS object_path,
      (c.id::text || '/' || p_target_user_id::text || '/%') AS required_prefix
    FROM public.messages m
    JOIN public.conversations c ON c.id = m.conversation_id
    LEFT JOIN public.profiles other_p ON other_p.id = CASE
      WHEN c.user_a_id = p_target_user_id THEN c.user_b_id
      ELSE c.user_a_id
    END
    WHERE (c.user_a_id = p_target_user_id OR c.user_b_id = p_target_user_id)
      AND m.sender_id = p_target_user_id
      AND m.file_url LIKE 'sb-storage://chat-media/%'
      AND (
        m.deleted_at IS NOT NULL
        OR other_p.id IS NULL
        OR other_p.deleted_at IS NOT NULL
      )

    UNION ALL
    SELECT
      NULL::uuid AS pet_id,
      'chat-media'::text AS bucket_id,
      public.extract_storage_object_path(m.file_url, 'chat-media') AS object_path,
      (c.id::text || '/' || other_p.id::text || '/%') AS required_prefix
    FROM public.conversations c
    JOIN public.profiles other_p ON other_p.id = CASE
      WHEN c.user_a_id = p_target_user_id THEN c.user_b_id
      ELSE c.user_a_id
    END
    JOIN public.messages m ON m.conversation_id = c.id
    WHERE (c.user_a_id = p_target_user_id OR c.user_b_id = p_target_user_id)
      AND other_p.deleted_at IS NOT NULL
      AND m.sender_id = other_p.id
      AND m.file_url LIKE 'sb-storage://chat-media/%'
  ),
  deduped AS (
    SELECT DISTINCT ON (bucket_id, object_path)
      pet_id,
      bucket_id,
      object_path
    FROM candidate_paths
    WHERE object_path IS NOT NULL
      AND required_prefix IS NOT NULL
      AND object_path LIKE required_prefix
  )
  INSERT INTO public.storage_cleanup_queue (target_user_id, target_pet_id, bucket_id, object_path)
  SELECT p_target_user_id, d.pet_id, d.bucket_id, d.object_path
  FROM deduped d
  ON CONFLICT (bucket_id, object_path) DO NOTHING;

  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  RETURN inserted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_user_storage_paths_for_cleanup(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_user_storage_paths_for_cleanup(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.set_storage_cleanup_retry_schedule()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  delay_sec integer;
BEGIN
  IF NEW.status = 'failed' THEN
    IF NEW.last_error = 'rejected_unsafe_storage_path'
       OR COALESCE(NEW.attempts, 0) >= COALESCE(NEW.max_attempts, 5) THEN
      NEW.next_retry_at := NULL;
    ELSE
      delay_sec := LEAST(1800, (30 * power(2, GREATEST(COALESCE(NEW.attempts, 1) - 1, 0)))::integer);
      NEW.next_retry_at := now() + make_interval(secs => delay_sec);
    END IF;
    NEW.processing_started_at := NULL;
  ELSIF NEW.status IN ('pending', 'deleted') THEN
    NEW.next_retry_at := NULL;
    NEW.processing_started_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.requeue_retryable_storage_cleanup(p_limit integer DEFAULT 100)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  requeued_count integer := 0;
BEGIN
  WITH candidates AS (
    SELECT id FROM public.storage_cleanup_queue
    WHERE status = 'failed'
      AND last_error IS DISTINCT FROM 'rejected_unsafe_storage_path'
      AND attempts < max_attempts
      AND next_retry_at IS NOT NULL
      AND next_retry_at <= now()
    ORDER BY next_retry_at ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 100), 500))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.storage_cleanup_queue q
  SET status = 'pending', next_retry_at = NULL, processing_started_at = NULL
  FROM candidates c
  WHERE q.id = c.id;

  GET DIAGNOSTICS requeued_count = ROW_COUNT;
  RETURN requeued_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_pending_storage_cleanup(
  p_limit integer DEFAULT 200,
  p_stale_seconds integer DEFAULT 300
)
RETURNS SETOF public.storage_cleanup_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  safe_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 200), 500));
  safe_stale integer := GREATEST(60, LEAST(COALESCE(p_stale_seconds, 300), 3600));
  now_ts timestamptz := now();
  stale_cutoff timestamptz := now_ts - make_interval(secs => safe_stale);
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT id FROM public.storage_cleanup_queue
    WHERE status = 'pending'
       OR (status = 'processing' AND COALESCE(processing_started_at, created_at) <= stale_cutoff)
    ORDER BY created_at ASC
    LIMIT safe_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.storage_cleanup_queue q
  SET status = 'processing',
      processing_started_at = now_ts
  FROM candidates c
  WHERE q.id = c.id
  RETURNING q.*;
END;
$$;

REVOKE ALL ON FUNCTION public.requeue_retryable_storage_cleanup(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_retryable_storage_cleanup(integer) TO service_role;

REVOKE ALL ON FUNCTION public.claim_pending_storage_cleanup(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_storage_cleanup(integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.execute_user_account_archive(
  p_target_user_id uuid,
  p_actor_user_id uuid DEFAULT NULL,
  p_reason text DEFAULT ''
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  now_ts timestamptz := now();
  target_exists boolean := false;
BEGIN
  IF p_target_user_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = p_target_user_id
  ) INTO target_exists;

  -- Snapshot all owned Storage object paths BEFORE wiping photos/avatar references
  PERFORM public.enqueue_user_storage_paths_for_cleanup(p_target_user_id);

  UPDATE public.pets
  SET
    deleted_at = now_ts,
    status = 'not_available',
    also_listed_individually = false,
    photos = '[]'::jsonb,
    shared_group_photos = '[]'::jsonb,
    photo_entries = '[]'::jsonb,
    updated_at = now_ts
  WHERE owner_id = p_target_user_id
    AND deleted_at IS NULL;

  UPDATE public.group_adoption_members
  SET deleted_at = now_ts, updated_at = now_ts
  WHERE owner_id = p_target_user_id
    AND deleted_at IS NULL;

  UPDATE public.health_records
  SET deleted_at = now_ts, updated_at = now_ts
  WHERE owner_id = p_target_user_id
    AND deleted_at IS NULL;

  UPDATE public.contact_requests
  SET status = 'withdrawn', updated_at = now_ts
  WHERE status = 'pending'
    AND (sender_id = p_target_user_id OR receiver_id = p_target_user_id);

  UPDATE public.conversation_user_state
  SET is_hidden = true, hidden_at = COALESCE(hidden_at, now_ts), unread_count = 0, updated_at = now_ts
  WHERE user_id = p_target_user_id;

  DELETE FROM public.saved_pets WHERE user_id = p_target_user_id;
  DELETE FROM public.user_custom_stickers WHERE user_id = p_target_user_id;
  DELETE FROM public.user_push_tokens WHERE user_id = p_target_user_id;
  DELETE FROM public.push_notification_outbox
  WHERE recipient_user_id = p_target_user_id OR sender_user_id = p_target_user_id;
  DELETE FROM public.blocked_users
  WHERE blocker_id = p_target_user_id OR blocked_id = p_target_user_id;
  DELETE FROM public.notifications WHERE user_id = p_target_user_id;
  DELETE FROM public.user_private_details WHERE user_id = p_target_user_id;
  DELETE FROM public.account_deletion_otps WHERE user_id = p_target_user_id;

  IF target_exists THEN
    UPDATE public.profiles
    SET
      role = 'user',
      name = 'حساب محذوف',
      avatar_url = '',
      gender = NULL,
      city = '',
      governorate = NULL,
      markaz = NULL,
      village = NULL,
      location_id = NULL,
      governorate_id = NULL,
      markaz_id = NULL,
      city_id = NULL,
      village_id = NULL,
      lat = NULL,
      lng = NULL,
      show_phone_in_profile = false,
      privacy_mode = 'private',
      show_phone_only_after_approval = false,
      notifications_enabled = false,
      onboarding_done = false,
      deleted_at = COALESCE(deleted_at, now_ts),
      updated_at = now_ts
    WHERE id = p_target_user_id;
  END IF;

  IF p_actor_user_id IS NOT NULL AND p_actor_user_id <> p_target_user_id THEN
    INSERT INTO public.admin_moderation_logs (admin_id, action, target_user_id, reason)
    VALUES (p_actor_user_id, 'delete_user', p_target_user_id, COALESCE(p_reason, ''));
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.execute_user_account_archive(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_user_account_archive(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_soft_delete_pet(
  p_pet_id uuid,
  p_admin_id uuid,
  p_reason text DEFAULT ''
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  now_ts timestamptz := now();
  caller_role text;
  target_owner_id uuid;
BEGIN
  IF p_pet_id IS NULL OR p_admin_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT role INTO caller_role
  FROM public.profiles
  WHERE id = p_admin_id AND deleted_at IS NULL;

  IF caller_role IS NULL OR caller_role NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'Forbidden: admin or moderator privileges required';
  END IF;

  SELECT owner_id INTO target_owner_id
  FROM public.pets
  WHERE id = p_pet_id AND deleted_at IS NULL;

  IF target_owner_id IS NULL THEN
    RETURN false;
  END IF;

  PERFORM public.enqueue_pet_storage_paths_for_cleanup(p_pet_id);

  UPDATE public.pets
  SET deleted_at = now_ts,
      status = 'not_available',
      also_listed_individually = false,
      photos = '[]'::jsonb,
      shared_group_photos = '[]'::jsonb,
      photo_entries = '[]'::jsonb,
      updated_at = now_ts
  WHERE id = p_pet_id AND deleted_at IS NULL;

  INSERT INTO public.admin_moderation_logs (admin_id, action, target_user_id, target_pet_id, reason)
  VALUES (p_admin_id, 'delete_pet', target_owner_id, p_pet_id, COALESCE(p_reason, ''));

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) FROM anon;
REVOKE ALL ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) TO service_role;

-- ============================================================================
-- 10. ATTACH ALL TRIGGERS ONCE (Ordered & Zero Duplicates)
-- ============================================================================

-- 10.1 Auth signup bootstrap
DROP TRIGGER IF EXISTS trg_auth_user_created ON auth.users;
CREATE TRIGGER trg_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- 10.2 updated_at triggers (STRICTLY tables declaring updated_at: 12 tables)
DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_private_details_updated_at ON public.user_private_details;
CREATE TRIGGER trg_private_details_updated_at BEFORE UPDATE ON public.user_private_details FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_pets_updated_at ON public.pets;
CREATE TRIGGER trg_pets_updated_at BEFORE UPDATE ON public.pets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_group_members_updated_at ON public.group_adoption_members;
CREATE TRIGGER trg_group_members_updated_at BEFORE UPDATE ON public.group_adoption_members FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_health_records_updated_at ON public.health_records;
CREATE TRIGGER trg_health_records_updated_at BEFORE UPDATE ON public.health_records FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_contact_requests_updated_at ON public.contact_requests;
CREATE TRIGGER trg_contact_requests_updated_at BEFORE UPDATE ON public.contact_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_conversations_updated_at ON public.conversations;
CREATE TRIGGER trg_conversations_updated_at BEFORE UPDATE ON public.conversations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_conv_user_state_updated_at ON public.conversation_user_state;
CREATE TRIGGER trg_conv_user_state_updated_at BEFORE UPDATE ON public.conversation_user_state FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_reports_updated_at ON public.reports;
CREATE TRIGGER trg_reports_updated_at BEFORE UPDATE ON public.reports FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_support_messages_updated_at ON public.support_messages;
CREATE TRIGGER trg_support_messages_updated_at BEFORE UPDATE ON public.support_messages FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_user_push_tokens_updated_at ON public.user_push_tokens;
CREATE TRIGGER trg_user_push_tokens_updated_at BEFORE UPDATE ON public.user_push_tokens FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_push_outbox_updated_at ON public.push_notification_outbox;
CREATE TRIGGER trg_push_outbox_updated_at BEFORE UPDATE ON public.push_notification_outbox FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 10.3 profiles privacy & role protection
DROP TRIGGER IF EXISTS trg_profiles_privacy_sync ON public.profiles;
CREATE TRIGGER trg_profiles_privacy_sync
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_profile_privacy_flags();

DROP TRIGGER IF EXISTS trg_profiles_protect_role ON public.profiles;
CREATE TRIGGER trg_profiles_protect_role
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_role();

-- 10.4 pets & group adoption integrity
DROP TRIGGER IF EXISTS trg_pets_soft_delete ON public.pets;
CREATE TRIGGER trg_pets_soft_delete
  BEFORE UPDATE ON public.pets
  FOR EACH ROW EXECUTE FUNCTION public.handle_pet_soft_delete();

DROP TRIGGER IF EXISTS trg_pets_soft_delete_cascade ON public.pets;
CREATE TRIGGER trg_pets_soft_delete_cascade
  AFTER UPDATE ON public.pets
  FOR EACH ROW EXECUTE FUNCTION public.cascade_pet_soft_delete();

DROP TRIGGER IF EXISTS trg_group_members_validate ON public.group_adoption_members;
CREATE TRIGGER trg_group_members_validate
  BEFORE INSERT OR UPDATE ON public.group_adoption_members
  FOR EACH ROW EXECUTE FUNCTION public.validate_group_adoption_member();

-- 10.5 contact_requests lifecycle
DROP TRIGGER IF EXISTS trg_contact_requests_validate_insert ON public.contact_requests;
CREATE TRIGGER trg_contact_requests_validate_insert
  BEFORE INSERT ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.validate_contact_request_insert();

DROP TRIGGER IF EXISTS trg_contact_requests_validate_update ON public.contact_requests;
CREATE TRIGGER trg_contact_requests_validate_update
  BEFORE UPDATE ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.validate_contact_request_update();

DROP TRIGGER IF EXISTS trg_contact_requests_created_notif ON public.contact_requests;
CREATE TRIGGER trg_contact_requests_created_notif
  AFTER INSERT ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.handle_contact_request_created();

DROP TRIGGER IF EXISTS trg_contact_requests_accepted ON public.contact_requests;
CREATE TRIGGER trg_contact_requests_accepted
  AFTER UPDATE ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.handle_contact_request_accepted();

-- 10.6 conversations, messages, conversation_user_state & notifications
DROP TRIGGER IF EXISTS trg_conversations_ensure_user_state ON public.conversations;
CREATE TRIGGER trg_conversations_ensure_user_state
  AFTER INSERT ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.ensure_conversation_user_state_rows();

DROP TRIGGER IF EXISTS trg_messages_validate_insert ON public.messages;
CREATE TRIGGER trg_messages_validate_insert
  BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.validate_message_insert();

DROP TRIGGER IF EXISTS trg_messages_protect_update ON public.messages;
CREATE TRIGGER trg_messages_protect_update
  BEFORE UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.protect_message_update();

DROP TRIGGER IF EXISTS trg_messages_after_insert ON public.messages;
CREATE TRIGGER trg_messages_after_insert
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_message_events();

DROP TRIGGER IF EXISTS trg_messages_after_update_sync_last_msg ON public.messages;
CREATE TRIGGER trg_messages_after_update_sync_last_msg
  AFTER UPDATE OF deleted_at, text ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.sync_conversation_last_message_on_message_update();

DROP TRIGGER IF EXISTS trg_conv_user_state_protect ON public.conversation_user_state;
CREATE TRIGGER trg_conv_user_state_protect
  BEFORE UPDATE ON public.conversation_user_state
  FOR EACH ROW EXECUTE FUNCTION public.protect_conversation_user_state();

DROP TRIGGER IF EXISTS trg_notifications_protect_update ON public.notifications;
CREATE TRIGGER trg_notifications_protect_update
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.protect_notification_update();

DROP TRIGGER IF EXISTS trg_notifications_enqueue_push ON public.notifications;
CREATE TRIGGER trg_notifications_enqueue_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_external_push_for_notification();

-- 10.7 moderation & support tables protection + rate limits
DROP TRIGGER IF EXISTS trg_reports_rate_limit ON public.reports;
CREATE TRIGGER trg_reports_rate_limit
  BEFORE INSERT ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.enforce_report_rate_limit();

DROP TRIGGER IF EXISTS trg_reports_protect_fields ON public.reports;
CREATE TRIGGER trg_reports_protect_fields
  BEFORE UPDATE ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.protect_report_immutable_fields();

DROP TRIGGER IF EXISTS trg_support_messages_rate_limit ON public.support_messages;
CREATE TRIGGER trg_support_messages_rate_limit
  BEFORE INSERT ON public.support_messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_support_message_rate_limit();

DROP TRIGGER IF EXISTS trg_support_messages_protect_fields ON public.support_messages;
CREATE TRIGGER trg_support_messages_protect_fields
  BEFORE UPDATE ON public.support_messages
  FOR EACH ROW EXECUTE FUNCTION public.protect_support_message_fields();

-- 10.8 worker queue retry scheduling
DROP TRIGGER IF EXISTS trg_push_outbox_retry_schedule ON public.push_notification_outbox;
CREATE TRIGGER trg_push_outbox_retry_schedule
  BEFORE INSERT OR UPDATE OF status, attempt_count ON public.push_notification_outbox
  FOR EACH ROW EXECUTE FUNCTION public.set_push_outbox_retry_schedule();

DROP TRIGGER IF EXISTS trg_storage_cleanup_retry_schedule ON public.storage_cleanup_queue;
CREATE TRIGGER trg_storage_cleanup_retry_schedule
  BEFORE INSERT OR UPDATE OF status, attempts ON public.storage_cleanup_queue
  FOR EACH ROW EXECUTE FUNCTION public.set_storage_cleanup_retry_schedule();

-- ============================================================================
-- 11. SCHEDULED WORKER SETUP REFERENCE (Enable ONLY in Approved Live Setup)
-- ============================================================================
-- Canonical Webhook/Cron setup, failure classification and monitoring:
--   supabase/admin/PUSH_OUTBOX_OPERATIONS.md
-- Requires pg_cron + pg_net enabled in Supabase Dashboard and Vault secrets:
--   supabase_project_url, background_jobs_secret (= BACKGROUND_JOBS_SECRET)
-- Webhook: public.push_notification_outbox for INSERT + UPDATE -> send-push-notification
--          with x-webhook-secret matching PUSH_WEBHOOK_SECRET.
--
-- SELECT cron.schedule(
--   'meow-process-background-jobs',
--   '*/2 * * * *',
--   $$
--   SELECT net.http_post(
--     url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'supabase_project_url')
--            || '/functions/v1/process-background-jobs',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-worker-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'background_jobs_secret')
--     ),
--     body := '{}'::jsonb,
--     timeout_milliseconds := 60000
--   );
--   $$
-- );
