-- ============================================================================
-- Meow Staging — Idempotent Repair for Missing Foundation 006 Functions & Triggers
-- Target: meow-staging (ref: xpqddjbccaqqygrmhkme) ONLY
-- Source of Truth: supabase/foundation/006_notifications_push_completion.sql
-- Usage: Paste and run directly in Supabase SQL Editor (no Terminal/DATABASE_URL).
-- Dollar-Quoting Safety:
--   * No bare double-dollar delimiters anywhere in this file.
--   * Every DO block, EXECUTE block, and CREATE FUNCTION body uses a globally
--     unique named dollar-quote tag (each tag appears exactly twice: open/close).
-- Guarantees:
--   * Single transaction (BEGIN ... COMMIT) — rolls back completely on ANY error.
--   * Does NOT drop/recreate existing triggers or overwrite existing functions.
--   * Does NOT re-run Foundation 001-007 or modify tables/data.
--   * Creates ONLY missing functions/triggers with verbatim 006 logic.
--   * Sets REPLICA IDENTITY FULL on the 5 Realtime tables ONLY if not already 'f'.
--   * Ends with strict post-checks (auto-rollback on fail) + visual SELECT output.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Pre-flight Safety Checks (target ref, required tables, helpers, columns)
-- ----------------------------------------------------------------------------
DO $do_preflight$
DECLARE
  v_target_ref text;
  v_missing text[];
  v_tbl text;
  v_req_tables text[] := ARRAY[
    'schema_metadata', 'profiles', 'user_private_details', 'pets',
    'contact_requests', 'conversations', 'conversation_participants',
    'messages', 'notifications', 'push_notification_outbox', 'blocked_users'
  ];
  v_req_cols text[][] := ARRAY[
    ARRAY['conversations', 'is_frozen'],
    ARRAY['conversation_participants', 'is_muted'],
    ARRAY['user_private_details', 'notifications_enabled'],
    ARRAY['profiles', 'deleted_at'],
    ARRAY['notifications', 'dedupe_key'],
    ARRAY['notifications', 'metadata'],
    ARRAY['push_notification_outbox', 'idempotency_key'],
    ARRAY['push_notification_outbox', 'recipient_user_id'],
    ARRAY['push_notification_outbox', 'actor_user_id'],
    ARRAY['push_notification_outbox', 'notification_type'],
    ARRAY['push_notification_outbox', 'data_payload'],
    ARRAY['push_notification_outbox', 'attempt_count'],
    ARRAY['push_notification_outbox', 'max_attempts'],
    ARRAY['push_notification_outbox', 'next_retry_at']
  ];
  v_i int;
BEGIN
  v_missing := ARRAY[]::text[];
  FOREACH v_tbl IN ARRAY v_req_tables LOOP
    IF to_regclass('public.' || v_tbl) IS NULL THEN
      v_missing := array_append(v_missing, v_tbl);
    END IF;
  END LOOP;
  IF array_length(v_missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'ABORT: Missing required public tables: %', array_to_string(v_missing, ', ');
  END IF;

  -- Guard strictly against running on any non-staging project
  SELECT value #>> '{}' INTO v_target_ref
  FROM public.schema_metadata
  WHERE key = 'target_project_ref';

  IF v_target_ref IS DISTINCT FROM 'xpqddjbccaqqygrmhkme' THEN
    RAISE EXCEPTION 'ABORT: schema_metadata.target_project_ref is "%" (expected "xpqddjbccaqqygrmhkme"). Refusing to modify this database.', COALESCE(v_target_ref, 'NULL');
  END IF;

  -- Verify helper functions from Foundation 003 exist
  IF to_regprocedure('public.are_users_blocked(uuid, uuid)') IS NULL THEN
    RAISE EXCEPTION 'ABORT: Missing dependency function public.are_users_blocked(uuid, uuid) from Foundation 003.';
  END IF;
  IF to_regprocedure('public.is_p2_service_role()') IS NULL THEN
    RAISE EXCEPTION 'ABORT: Missing dependency function public.is_p2_service_role() from Foundation 003.';
  END IF;

  -- Verify required columns referenced by 006 exist
  v_missing := ARRAY[]::text[];
  FOR v_i IN 1 .. array_length(v_req_cols, 1) LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = v_req_cols[v_i][1]
        AND column_name = v_req_cols[v_i][2]
    ) THEN
      v_missing := array_append(v_missing, v_req_cols[v_i][1] || '.' || v_req_cols[v_i][2]);
    END IF;
  END LOOP;
  IF array_length(v_missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'ABORT: Missing required columns for 006: %', array_to_string(v_missing, ', ');
  END IF;

  -- Verify partial unique indexes required by ON CONFLICT clauses in 006
  IF to_regclass('public.uq_notifications_user_dedupe') IS NULL THEN
    RAISE EXCEPTION 'ABORT: Missing required unique index public.uq_notifications_user_dedupe from Foundation 003.';
  END IF;
  IF to_regclass('public.uq_pno_idempotency') IS NULL THEN
    RAISE EXCEPTION 'ABORT: Missing required unique index public.uq_pno_idempotency from Foundation 005.';
  END IF;

  RAISE NOTICE '[OK] Pre-flight passed for meow-staging (%)', v_target_ref;
END;
$do_preflight$;

-- ----------------------------------------------------------------------------
-- 2. Ensure REPLICA IDENTITY FULL on the 5 Realtime tables (ONLY if missing)
-- ----------------------------------------------------------------------------
DO $do_replica_identity$
DECLARE
  v_tbl text;
  v_ident char;
  v_rt_tables text[] := ARRAY['contact_requests', 'conversations', 'conversation_participants', 'messages', 'notifications'];
BEGIN
  FOREACH v_tbl IN ARRAY v_rt_tables LOOP
    SELECT c.relreplident INTO v_ident
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl AND c.relkind = 'r';

    IF v_ident = 'f' THEN
      RAISE NOTICE '[KEEP] REPLICA IDENTITY FULL already set on public.%', v_tbl;
    ELSE
      EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', v_tbl);
      RAISE NOTICE '[FIX]  Set REPLICA IDENTITY FULL on public.% (was %)', v_tbl, v_ident;
    END IF;
  END LOOP;
END;
$do_replica_identity$;

-- ----------------------------------------------------------------------------
-- 3. Create ONLY Missing Functions (verbatim from Foundation 006)
--    Each function has its own isolated DO block and unique 3-level tags.
-- ----------------------------------------------------------------------------
-- 3.1 public.handle_contact_request_created()
DO $do_fn_1$
BEGIN
  IF to_regprocedure('public.handle_contact_request_created()') IS NOT NULL THEN
    RAISE NOTICE '[KEEP] Function already exists: public.handle_contact_request_created()';
  ELSE
    EXECUTE $create_fn_1$
CREATE OR REPLACE FUNCTION public.handle_contact_request_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function_body_1$
DECLARE
  v_sender_name text;
  v_pet_name text;
  v_receiver_notif_enabled boolean := true;
BEGIN
  IF public.are_users_blocked(NEW.sender_id, NEW.receiver_id) THEN
    RETURN NEW;
  END IF;

  SELECT p.name INTO v_sender_name
  FROM public.profiles p
  WHERE p.id = NEW.sender_id;

  SELECT pt.name INTO v_pet_name
  FROM public.pets pt
  WHERE pt.id = NEW.receiver_pet_id;

  SELECT COALESCE(upd.notifications_enabled, true) INTO v_receiver_notif_enabled
  FROM public.profiles p
  LEFT JOIN public.user_private_details upd ON upd.user_id = p.id
  WHERE p.id = NEW.receiver_id
    AND p.deleted_at IS NULL;

  IF NOT FOUND OR COALESCE(v_receiver_notif_enabled, true) = false THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (
    user_id, dedupe_key, type, title, body,
    read, dismissed, celebrated,
    target_tab, target_sub_tab, target_request_id, target_pet_id, metadata
  )
  VALUES (
    NEW.receiver_id,
    'req_created:' || NEW.id::text || ':' || NEW.receiver_id::text,
    'contact_request',
    CASE WHEN NEW.request_type = 'mating' THEN 'طلب تزاوج جديد' ELSE 'طلب تبني جديد' END,
    COALESCE(NULLIF(btrim(v_sender_name), ''), 'مستخدم')
      || ' أرسل لك طلبًا بخصوص «'
      || COALESCE(NULLIF(btrim(v_pet_name), ''), 'أليفك')
      || '».',
    false, false, false,
    'chat', 'requests', NEW.id, NEW.receiver_pet_id,
    jsonb_build_object(
      'sender_user_id', NEW.sender_id,
      'request_type', NEW.request_type
    )
  )
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$function_body_1$;
$create_fn_1$;
    REVOKE ALL ON FUNCTION public.handle_contact_request_created() FROM PUBLIC, anon, authenticated;
    RAISE NOTICE '[FIX]  Created missing function: public.handle_contact_request_created()';
  END IF;
END;
$do_fn_1$;

-- 3.2 public.handle_contact_request_accepted()
DO $do_fn_2$
BEGIN
  IF to_regprocedure('public.handle_contact_request_accepted()') IS NOT NULL THEN
    RAISE NOTICE '[KEEP] Function already exists: public.handle_contact_request_accepted()';
  ELSE
    EXECUTE $create_fn_2$
CREATE OR REPLACE FUNCTION public.handle_contact_request_accepted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function_body_2$
DECLARE
  v_conv_id uuid;
  v_receiver_name text;
  v_pet_name text;
  v_sender_notif_enabled boolean := true;
BEGIN
  IF NOT (OLD.status = 'pending' AND NEW.status = 'accepted') THEN
    RETURN NEW;
  END IF;

  IF public.are_users_blocked(NEW.sender_id, NEW.receiver_id) THEN
    RETURN NEW;
  END IF;

  SELECT c.id INTO v_conv_id
  FROM public.conversations c
  WHERE c.request_id = NEW.id;

  SELECT p.name INTO v_receiver_name
  FROM public.profiles p
  WHERE p.id = NEW.receiver_id;

  SELECT pt.name INTO v_pet_name
  FROM public.pets pt
  WHERE pt.id = NEW.receiver_pet_id;

  SELECT COALESCE(upd.notifications_enabled, true) INTO v_sender_notif_enabled
  FROM public.profiles p
  LEFT JOIN public.user_private_details upd ON upd.user_id = p.id
  WHERE p.id = NEW.sender_id
    AND p.deleted_at IS NULL;

  IF NOT FOUND OR COALESCE(v_sender_notif_enabled, true) = false THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (
    user_id, dedupe_key, type, title, body,
    read, dismissed, celebrated,
    target_tab, target_sub_tab, target_request_id, target_conversation_id,
    target_pet_id, metadata
  )
  VALUES (
    NEW.sender_id,
    'req_accepted:' || NEW.id::text || ':' || NEW.sender_id::text,
    CASE WHEN NEW.request_type = 'mating' THEN 'mating_approved' ELSE 'adoption_approved' END,
    CASE WHEN NEW.request_type = 'mating'
      THEN 'تمت الموافقة على التزاوج 🎉'
      ELSE 'تمت الموافقة على طلب التبني 🏠'
    END,
    CASE WHEN NEW.request_type = 'mating'
      THEN 'مبارك! تمت الموافقة على طلب التزاوج مع '
        || COALESCE(NULLIF(btrim(v_receiver_name), ''), 'المالك')
        || ' بخصوص «' || COALESCE(NULLIF(btrim(v_pet_name), ''), 'الأليف') || '».'
      ELSE 'تمت الموافقة على طلب التبني مع '
        || COALESCE(NULLIF(btrim(v_receiver_name), ''), 'المالك')
        || ' بخصوص «' || COALESCE(NULLIF(btrim(v_pet_name), ''), 'الأليف') || '».'
    END,
    false, false, false,
    'chat', 'chats', NEW.id, v_conv_id, NEW.receiver_pet_id,
    jsonb_build_object(
      'sender_user_id', NEW.receiver_id,
      'request_type', NEW.request_type
    )
  )
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$function_body_2$;
$create_fn_2$;
    REVOKE ALL ON FUNCTION public.handle_contact_request_accepted() FROM PUBLIC, anon, authenticated;
    RAISE NOTICE '[FIX]  Created missing function: public.handle_contact_request_accepted()';
  END IF;
END;
$do_fn_2$;

-- 3.3 public.handle_new_message_events()
DO $do_fn_3$
BEGIN
  IF to_regprocedure('public.handle_new_message_events()') IS NOT NULL THEN
    RAISE NOTICE '[KEEP] Function already exists: public.handle_new_message_events()';
  ELSE
    EXECUTE $create_fn_3$
CREATE OR REPLACE FUNCTION public.handle_new_message_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function_body_3$
DECLARE
  v_conv record;
  v_recipient_id uuid;
  v_sender_name text;
  v_recipient_notif_enabled boolean := true;
  v_preview text;
BEGIN
  IF NEW.is_system = true OR NEW.sender_id IS NULL OR NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT c.user_a_id, c.user_b_id, c.pet_id, c.is_frozen
  INTO v_conv
  FROM public.conversations c
  WHERE c.id = NEW.conversation_id;

  IF NOT FOUND OR COALESCE(v_conv.is_frozen, false) = true THEN
    RETURN NEW;
  END IF;

  v_recipient_id := CASE
    WHEN v_conv.user_a_id = NEW.sender_id THEN v_conv.user_b_id
    WHEN v_conv.user_b_id = NEW.sender_id THEN v_conv.user_a_id
    ELSE NULL
  END;

  IF v_recipient_id IS NULL OR v_recipient_id = NEW.sender_id THEN
    RETURN NEW;
  END IF;

  IF public.are_users_blocked(NEW.sender_id, v_recipient_id) THEN
    RETURN NEW;
  END IF;

  v_preview := CASE NEW.type
    WHEN 'image'   THEN '📷 صورة'
    WHEN 'video'   THEN '🎬 فيديو'
    WHEN 'audio'   THEN '🎤 رسالة صوتية'
    WHEN 'file'    THEN '📎 ملف مرفق'
    WHEN 'sticker' THEN '🎭 ملصق'
    ELSE left(COALESCE(NEW.text, ''), 140)
  END;

  IF btrim(COALESCE(v_preview, '')) = '' THEN
    v_preview := 'رسالة جديدة';
  END IF;

  SELECT COALESCE(upd.notifications_enabled, true) INTO v_recipient_notif_enabled
  FROM public.profiles p
  LEFT JOIN public.user_private_details upd ON upd.user_id = p.id
  WHERE p.id = v_recipient_id
    AND p.deleted_at IS NULL;

  IF NOT FOUND OR COALESCE(v_recipient_notif_enabled, true) = false THEN
    RETURN NEW;
  END IF;

  SELECT p.name INTO v_sender_name
  FROM public.profiles p
  WHERE p.id = NEW.sender_id;

  INSERT INTO public.notifications (
    user_id, dedupe_key, type, title, body,
    read, dismissed, celebrated,
    target_tab, target_sub_tab, target_conversation_id, target_pet_id, metadata
  )
  VALUES (
    v_recipient_id,
    'new_msg:' || NEW.id::text || ':' || v_recipient_id::text,
    'new_message',
    'رسالة جديدة من ' || COALESCE(NULLIF(btrim(v_sender_name), ''), 'مستخدم'),
    v_preview,
    false, false, false,
    'chat', 'chats', NEW.conversation_id, v_conv.pet_id,
    jsonb_build_object(
      'sender_user_id', NEW.sender_id,
      'message_id', NEW.id
    )
  )
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$function_body_3$;
$create_fn_3$;
    REVOKE ALL ON FUNCTION public.handle_new_message_events() FROM PUBLIC, anon, authenticated;
    RAISE NOTICE '[FIX]  Created missing function: public.handle_new_message_events()';
  END IF;
END;
$do_fn_3$;

-- 3.4 public.protect_notification_update()
DO $do_fn_4$
BEGIN
  IF to_regprocedure('public.protect_notification_update()') IS NOT NULL THEN
    RAISE NOTICE '[KEEP] Function already exists: public.protect_notification_update()';
  ELSE
    EXECUTE $create_fn_4$
CREATE OR REPLACE FUNCTION public.protect_notification_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function_body_4$
BEGIN
  IF public.is_p2_service_role()
     OR current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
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
    RAISE EXCEPTION 'notification_metadata_immutable';
  END IF;

  RETURN NEW;
END;
$function_body_4$;
$create_fn_4$;
    REVOKE ALL ON FUNCTION public.protect_notification_update() FROM PUBLIC, anon, authenticated;
    RAISE NOTICE '[FIX]  Created missing function: public.protect_notification_update()';
  END IF;
END;
$do_fn_4$;

-- 3.5 public.enqueue_external_push_for_notification()
DO $do_fn_5$
BEGIN
  IF to_regprocedure('public.enqueue_external_push_for_notification()') IS NOT NULL THEN
    RAISE NOTICE '[KEEP] Function already exists: public.enqueue_external_push_for_notification()';
  ELSE
    EXECUTE $create_fn_5$
CREATE OR REPLACE FUNCTION public.enqueue_external_push_for_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function_body_5$
DECLARE
  v_notif_enabled boolean := false;
  v_conv_muted boolean := false;
  v_actor_id uuid := NULL;
  v_raw_meta_sender text := NULL;
  v_payload jsonb;
BEGIN
  IF NEW.type NOT IN ('new_message', 'contact_request', 'mating_approved', 'adoption_approved') THEN
    RETURN NEW;
  END IF;

  IF NEW.dismissed = true OR NEW.read = true THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(upd.notifications_enabled, true) INTO v_notif_enabled
  FROM public.profiles p
  LEFT JOIN public.user_private_details upd ON upd.user_id = p.id
  WHERE p.id = NEW.user_id
    AND p.deleted_at IS NULL;

  IF NOT FOUND OR v_notif_enabled IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  v_raw_meta_sender := COALESCE(
    NULLIF(btrim(NEW.metadata ->> 'sender_user_id'), ''),
    NULLIF(btrim(NEW.metadata ->> 'sender_id'), '')
  );
  IF v_raw_meta_sender IS NOT NULL
     AND v_raw_meta_sender ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    v_actor_id := v_raw_meta_sender::uuid;
  END IF;

  IF v_actor_id IS NULL
     AND NEW.type = 'new_message'
     AND NEW.target_conversation_id IS NOT NULL THEN
    SELECT CASE
      WHEN c.user_a_id = NEW.user_id THEN c.user_b_id
      WHEN c.user_b_id = NEW.user_id THEN c.user_a_id
      ELSE NULL
    END
    INTO v_actor_id
    FROM public.conversations c
    WHERE c.id = NEW.target_conversation_id;
  ELSIF v_actor_id IS NULL
        AND NEW.type IN ('contact_request', 'mating_approved', 'adoption_approved')
        AND NEW.target_request_id IS NOT NULL THEN
    SELECT CASE
      WHEN cr.sender_id = NEW.user_id THEN cr.receiver_id
      WHEN cr.receiver_id = NEW.user_id THEN cr.sender_id
      ELSE NULL
    END
    INTO v_actor_id
    FROM public.contact_requests cr
    WHERE cr.id = NEW.target_request_id;
  END IF;

  IF v_actor_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles sp WHERE sp.id = v_actor_id) THEN
      v_actor_id := NULL;
    END IF;
  END IF;

  IF v_actor_id IS NOT NULL AND v_actor_id = NEW.user_id THEN
    RETURN NEW;
  END IF;

  IF v_actor_id IS NOT NULL AND public.are_users_blocked(NEW.user_id, v_actor_id) THEN
    RETURN NEW;
  END IF;

  IF NEW.type = 'new_message' AND NEW.target_conversation_id IS NOT NULL THEN
    SELECT cp.is_muted INTO v_conv_muted
    FROM public.conversation_participants cp
    WHERE cp.conversation_id = NEW.target_conversation_id
      AND cp.user_id = NEW.user_id;

    IF FOUND AND COALESCE(v_conv_muted, false) THEN
      RETURN NEW;
    END IF;
  END IF;

  v_payload := jsonb_strip_nulls(jsonb_build_object(
    'notification_id', NEW.id,
    'target_tab', COALESCE(NEW.target_tab, 'chat'),
    'target_sub_tab', NEW.target_sub_tab,
    'target_conversation_id', NEW.target_conversation_id,
    'target_request_id', NEW.target_request_id,
    'target_pet_id', NEW.target_pet_id,
    'sender_user_id', v_actor_id
  ));

  INSERT INTO public.push_notification_outbox (
    idempotency_key,
    recipient_user_id,
    actor_user_id,
    notification_type,
    title,
    body,
    data_payload,
    status
  )
  VALUES (
    'notif:' || NEW.id::text,
    NEW.user_id,
    v_actor_id,
    NEW.type,
    NEW.title,
    COALESCE(NEW.body, ''),
    v_payload,
    'pending'
  )
  ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$function_body_5$;
$create_fn_5$;
    REVOKE ALL ON FUNCTION public.enqueue_external_push_for_notification() FROM PUBLIC, anon, authenticated;
    RAISE NOTICE '[FIX]  Created missing function: public.enqueue_external_push_for_notification()';
  END IF;
END;
$do_fn_5$;

-- 3.6 public.set_push_outbox_retry_schedule()
DO $do_fn_6$
BEGIN
  IF to_regprocedure('public.set_push_outbox_retry_schedule()') IS NOT NULL THEN
    RAISE NOTICE '[KEEP] Function already exists: public.set_push_outbox_retry_schedule()';
  ELSE
    EXECUTE $create_fn_6$
CREATE OR REPLACE FUNCTION public.set_push_outbox_retry_schedule()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function_body_6$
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
        IF (OLD.status IS DISTINCT FROM 'failed')
           OR (NEW.attempt_count IS DISTINCT FROM OLD.attempt_count) THEN
          should_schedule := true;
        END IF;
      END IF;

      IF should_schedule THEN
        backoff_seconds := LEAST(
          1800,
          (30 * POWER(2, LEAST(GREATEST(NEW.attempt_count - 1, 0), 6)))::integer
        );
        NEW.next_retry_at := now() + make_interval(secs => backoff_seconds);
      END IF;
    END IF;
  ELSIF NEW.status IN ('pending', 'processing', 'sent', 'skipped') THEN
    NEW.next_retry_at := NULL;
  END IF;

  RETURN NEW;
END;
$function_body_6$;
$create_fn_6$;
    REVOKE ALL ON FUNCTION public.set_push_outbox_retry_schedule() FROM PUBLIC, anon, authenticated;
    RAISE NOTICE '[FIX]  Created missing function: public.set_push_outbox_retry_schedule()';
  END IF;
END;
$do_fn_6$;

-- ----------------------------------------------------------------------------
-- 4. Create ONLY Missing Triggers (verbatim from Foundation 006; NO DROP)
-- ----------------------------------------------------------------------------
DO $do_triggers$
BEGIN
  -- 4.1 contact_requests.trg_contact_requests_notify_created
  IF EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'contact_requests'
      AND t.tgname = 'trg_contact_requests_notify_created'
      AND NOT t.tgisinternal
  ) THEN
    RAISE NOTICE '[KEEP] Trigger already exists: public.contact_requests.trg_contact_requests_notify_created';
  ELSE
    EXECUTE $create_trg_1$
CREATE TRIGGER trg_contact_requests_notify_created
  AFTER INSERT ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.handle_contact_request_created();
$create_trg_1$;
    RAISE NOTICE '[FIX]  Created missing trigger: public.contact_requests.trg_contact_requests_notify_created';
  END IF;

  -- 4.2 contact_requests.trg_contact_requests_notify_accepted
  IF EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'contact_requests'
      AND t.tgname = 'trg_contact_requests_notify_accepted'
      AND NOT t.tgisinternal
  ) THEN
    RAISE NOTICE '[KEEP] Trigger already exists: public.contact_requests.trg_contact_requests_notify_accepted';
  ELSE
    EXECUTE $create_trg_2$
CREATE TRIGGER trg_contact_requests_notify_accepted
  AFTER UPDATE OF status ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.handle_contact_request_accepted();
$create_trg_2$;
    RAISE NOTICE '[FIX]  Created missing trigger: public.contact_requests.trg_contact_requests_notify_accepted';
  END IF;

  -- 4.3 messages.trg_messages_after_insert_notify
  IF EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'messages'
      AND t.tgname = 'trg_messages_after_insert_notify'
      AND NOT t.tgisinternal
  ) THEN
    RAISE NOTICE '[KEEP] Trigger already exists: public.messages.trg_messages_after_insert_notify';
  ELSE
    EXECUTE $create_trg_3$
CREATE TRIGGER trg_messages_after_insert_notify
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_message_events();
$create_trg_3$;
    RAISE NOTICE '[FIX]  Created missing trigger: public.messages.trg_messages_after_insert_notify';
  END IF;

  -- 4.4 notifications.trg_notifications_protect_update
  IF EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'notifications'
      AND t.tgname = 'trg_notifications_protect_update'
      AND NOT t.tgisinternal
  ) THEN
    RAISE NOTICE '[KEEP] Trigger already exists: public.notifications.trg_notifications_protect_update';
  ELSE
    EXECUTE $create_trg_4$
CREATE TRIGGER trg_notifications_protect_update
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.protect_notification_update();
$create_trg_4$;
    RAISE NOTICE '[FIX]  Created missing trigger: public.notifications.trg_notifications_protect_update';
  END IF;

  -- 4.5 notifications.trg_notifications_enqueue_push
  IF EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'notifications'
      AND t.tgname = 'trg_notifications_enqueue_push'
      AND NOT t.tgisinternal
  ) THEN
    RAISE NOTICE '[KEEP] Trigger already exists: public.notifications.trg_notifications_enqueue_push';
  ELSE
    EXECUTE $create_trg_5$
CREATE TRIGGER trg_notifications_enqueue_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_external_push_for_notification();
$create_trg_5$;
    RAISE NOTICE '[FIX]  Created missing trigger: public.notifications.trg_notifications_enqueue_push';
  END IF;

  -- 4.6 push_notification_outbox.trg_push_outbox_retry_schedule
  IF EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'push_notification_outbox'
      AND t.tgname = 'trg_push_outbox_retry_schedule'
      AND NOT t.tgisinternal
  ) THEN
    RAISE NOTICE '[KEEP] Trigger already exists: public.push_notification_outbox.trg_push_outbox_retry_schedule';
  ELSE
    EXECUTE $create_trg_6$
CREATE TRIGGER trg_push_outbox_retry_schedule
  BEFORE INSERT OR UPDATE OF status, attempt_count ON public.push_notification_outbox
  FOR EACH ROW EXECUTE FUNCTION public.set_push_outbox_retry_schedule();
$create_trg_6$;
    RAISE NOTICE '[FIX]  Created missing trigger: public.push_notification_outbox.trg_push_outbox_retry_schedule';
  END IF;

END;
$do_triggers$;

-- ----------------------------------------------------------------------------
-- 5. Record schema_metadata.notifications_version = "1.0.0" (verbatim from 006)
-- ----------------------------------------------------------------------------
INSERT INTO public.schema_metadata (key, value, description)
VALUES (
  'notifications_version',
  '"1.0.0"'::jsonb,
  'Notification producers, push outbox enqueue, retry backoff & notification immutability'
)
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  description = EXCLUDED.description;

-- ----------------------------------------------------------------------------
-- 6. Strict Post-Repair Assertions (any failure rolls back the entire tx)
-- ----------------------------------------------------------------------------
DO $do_verify$
DECLARE
  v_missing text[];
  v_bad_fn text[];
  v_bad_repl text[];
  v_expected_trgs text[][] := ARRAY[
    ARRAY['contact_requests', 'trg_contact_requests_notify_created'],
    ARRAY['contact_requests', 'trg_contact_requests_notify_accepted'],
    ARRAY['messages', 'trg_messages_after_insert_notify'],
    ARRAY['notifications', 'trg_notifications_protect_update'],
    ARRAY['notifications', 'trg_notifications_enqueue_push'],
    ARRAY['push_notification_outbox', 'trg_push_outbox_retry_schedule']
  ];
  v_expected_fns text[] := ARRAY[
    'handle_contact_request_created', 'handle_contact_request_accepted',
    'handle_new_message_events', 'protect_notification_update',
    'enqueue_external_push_for_notification', 'set_push_outbox_retry_schedule'
  ];
  v_rt_tables text[] := ARRAY['contact_requests', 'conversations', 'conversation_participants', 'messages', 'notifications'];
  v_i int;
  v_fn text;
  v_prosecdef boolean;
  v_proconfig text[];
  v_enabled char;
BEGIN
  -- Verify all 6 triggers exist and are enabled (tgenabled = 'O')
  v_missing := ARRAY[]::text[];
  FOR v_i IN 1 .. array_length(v_expected_trgs, 1) LOOP
    SELECT t.tgenabled INTO v_enabled
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = v_expected_trgs[v_i][1]
      AND t.tgname = v_expected_trgs[v_i][2]
      AND NOT t.tgisinternal;
    IF v_enabled IS DISTINCT FROM 'O' THEN
      v_missing := array_append(v_missing, v_expected_trgs[v_i][1] || '.' || v_expected_trgs[v_i][2] || ' (state=' || COALESCE(v_enabled::text, 'MISSING') || ')');
    END IF;
  END LOOP;
  IF array_length(v_missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'VERIFY FAIL: Missing/disabled 006 triggers: %', array_to_string(v_missing, ', ');
  END IF;

  -- Verify all 6 functions exist with SET search_path = '' (and SECURITY DEFINER on the 4 required in 006)
  v_bad_fn := ARRAY[]::text[];
  FOREACH v_fn IN ARRAY v_expected_fns LOOP
    SELECT p.prosecdef, p.proconfig INTO v_prosecdef, v_proconfig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = v_fn AND p.pronargs = 0;
    IF NOT FOUND THEN
      v_bad_fn := array_append(v_bad_fn, v_fn || ' (MISSING)');
    ELSIF NOT (COALESCE(v_proconfig, ARRAY[]::text[]) @> ARRAY['search_path=""'] OR COALESCE(v_proconfig, ARRAY[]::text[]) @> ARRAY['search_path=']) THEN
      v_bad_fn := array_append(v_bad_fn, v_fn || ' (missing empty search_path)');
    ELSIF v_fn IN ('handle_contact_request_created', 'handle_contact_request_accepted', 'handle_new_message_events', 'enqueue_external_push_for_notification') AND NOT COALESCE(v_prosecdef, false) THEN
      v_bad_fn := array_append(v_bad_fn, v_fn || ' (missing SECURITY DEFINER)');
    END IF;
  END LOOP;
  IF array_length(v_bad_fn, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'VERIFY FAIL: Invalid 006 functions: %', array_to_string(v_bad_fn, ', ');
  END IF;

  -- Verify all 5 Realtime tables have REPLICA IDENTITY FULL
  SELECT array_agg(t ORDER BY t) INTO v_bad_repl
  FROM unnest(v_rt_tables) AS t
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'r' AND c.relreplident = 'f'
  );
  IF array_length(v_bad_repl, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'VERIFY FAIL: Missing REPLICA IDENTITY FULL on: %', array_to_string(v_bad_repl, ', ');
  END IF;

  RAISE NOTICE '[PASS] All 6 triggers (enabled), 6 functions (search_path/SECDEF), and 5 REPLICA IDENTITY FULL verified.';
END;
$do_verify$;

COMMIT;

-- ----------------------------------------------------------------------------
-- 7. Read-Only Visual Confirmation Output (shown directly in SQL Editor)
-- ----------------------------------------------------------------------------
WITH expected_trgs(tbl, trg, fn) AS (
  VALUES
    ('contact_requests',         'trg_contact_requests_notify_created',  'handle_contact_request_created'),
    ('contact_requests',         'trg_contact_requests_notify_accepted', 'handle_contact_request_accepted'),
    ('messages',                 'trg_messages_after_insert_notify',     'handle_new_message_events'),
    ('notifications',            'trg_notifications_protect_update',     'protect_notification_update'),
    ('notifications',            'trg_notifications_enqueue_push',       'enqueue_external_push_for_notification'),
    ('push_notification_outbox', 'trg_push_outbox_retry_schedule',       'set_push_outbox_retry_schedule')
)
SELECT
  e.tbl AS table_name,
  e.trg AS trigger_name,
  e.fn  AS function_name,
  (t.oid IS NOT NULL AND t.tgenabled = 'O') AS trigger_ok,
  (p.oid IS NOT NULL) AS function_ok,
  p.prosecdef AS is_security_definer,
  p.proconfig AS fn_config
FROM expected_trgs e
LEFT JOIN pg_class c ON c.relname = e.tbl AND c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
LEFT JOIN pg_trigger t ON t.tgrelid = c.oid AND t.tgname = e.trg AND NOT t.tgisinternal
LEFT JOIN pg_proc p ON p.proname = e.fn AND p.pronamespace = 'public'::regnamespace AND p.pronargs = 0
ORDER BY e.tbl, e.trg;

SELECT
  t.tablename,
  (c.relreplident = 'f') AS replica_identity_full
FROM unnest(ARRAY['contact_requests', 'conversations', 'conversation_participants', 'messages', 'notifications']) AS t(tablename)
LEFT JOIN pg_class c ON c.relname = t.tablename AND c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
ORDER BY t.tablename;

SELECT key, value FROM public.schema_metadata
WHERE key IN ('target_project_ref', 'notifications_version', 'push_recovery_version')
ORDER BY key;

SELECT p.proname, p.proretset, pg_get_function_result(p.oid) AS return_type
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'requeue_retryable_push_outbox';
