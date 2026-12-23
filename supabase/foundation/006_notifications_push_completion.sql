-- ============================================================================
-- Meow Clean-Start Rebuild — Notifications Completion (In-App + Push Outbox)
-- Depends on:
--   - supabase/foundation/001_p1_foundation_schema.sql
--   - supabase/foundation/002_p1_reference_seed.sql
--   - supabase/foundation/003_p2_domain_schema.sql
--   - supabase/foundation/004_p3_rbac_security_audit.sql
--   - supabase/foundation/005_p4_ops_storage_outbox.sql
-- Target Project (reference only, NOT executed automatically):
--   name: meow-staging
--   ref:  xpqddjbccaqqygrmhkme
--   url:  https://xpqddjbccaqqygrmhkme.supabase.co
--
-- Scope (no new tables; keeps 001-005 untouched and idempotent):
--   1. In-app notifications producers:
--        - contact_request created  -> notify receiver
--        - contact_request accepted -> notify sender (mating_approved / adoption_approved)
--        - new non-system message   -> notify recipient (new_message)
--      All respect profiles.deleted_at and user_private_details.notifications_enabled.
--   2. Notification metadata immutability (clients may only change read/dismissed/celebrated).
--   3. Push outbox enqueue on notifications INSERT with recipient settings, sender
--      resolution, block check and per-conversation mute check using Foundation columns
--      (idempotency_key, recipient_user_id, actor_user_id, notification_type, data_payload).
--   4. Push outbox retry backoff schedule (failed -> next_retry_at exponential backoff).
--   5. schema_metadata.notifications_version = 1.0.0.
--
--   Functions added: 6 (all SET search_path = '')
--   Triggers added : 6
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Contact Request Created -> In-App Notification to Receiver
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_contact_request_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_sender_name text;
  v_pet_name text;
  v_receiver_notif_enabled boolean := true;
BEGIN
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

  IF public.are_users_blocked(NEW.receiver_id, NEW.sender_id) THEN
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
$$;

REVOKE ALL ON FUNCTION public.handle_contact_request_created() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Contact Request Accepted -> In-App Notification to Sender
--    Runs after trg_contact_requests_accept_conv (alphabetical AFTER order),
--    so the conversation created by 003 is already available.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_contact_request_accepted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv_id uuid;
  v_receiver_name text;
  v_pet_name text;
  v_sender_notif_enabled boolean := true;
BEGIN
  IF NOT (OLD.status = 'pending' AND NEW.status = 'accepted') THEN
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

  IF public.are_users_blocked(NEW.sender_id, NEW.receiver_id) THEN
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
$$;

REVOKE ALL ON FUNCTION public.handle_contact_request_accepted() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3. New Chat Message -> In-App Notification to the Other Participant
--    Conversation preview/unread counters are already handled by 003's
--    sync_conversation_after_message_insert().
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_message_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF COALESCE(v_conv.is_frozen, false) THEN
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

  IF public.are_users_blocked(v_recipient_id, NEW.sender_id) THEN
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
$$;

REVOKE ALL ON FUNCTION public.handle_new_message_events() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Notification Immutability (clients may only change read/dismissed/celebrated)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_notification_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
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
$$;

REVOKE ALL ON FUNCTION public.protect_notification_update() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. Notifications INSERT -> Push Outbox Enqueue (Foundation outbox schema)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enqueue_external_push_for_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
$$;

REVOKE ALL ON FUNCTION public.enqueue_external_push_for_notification() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. Push Outbox Retry Backoff Schedule (30s .. 1800s, max_attempts aware)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_push_outbox_retry_schedule()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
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
$$;

REVOKE ALL ON FUNCTION public.set_push_outbox_retry_schedule() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 7. Attach Triggers (idempotent; names preserve AFTER ordering after 003)
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_contact_requests_notify_created ON public.contact_requests;
CREATE TRIGGER trg_contact_requests_notify_created
  AFTER INSERT ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.handle_contact_request_created();

DROP TRIGGER IF EXISTS trg_contact_requests_notify_accepted ON public.contact_requests;
CREATE TRIGGER trg_contact_requests_notify_accepted
  AFTER UPDATE OF status ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.handle_contact_request_accepted();

DROP TRIGGER IF EXISTS trg_messages_after_insert_notify ON public.messages;
CREATE TRIGGER trg_messages_after_insert_notify
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_message_events();

DROP TRIGGER IF EXISTS trg_notifications_protect_update ON public.notifications;
CREATE TRIGGER trg_notifications_protect_update
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.protect_notification_update();

DROP TRIGGER IF EXISTS trg_notifications_enqueue_push ON public.notifications;
CREATE TRIGGER trg_notifications_enqueue_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_external_push_for_notification();

DROP TRIGGER IF EXISTS trg_push_outbox_retry_schedule ON public.push_notification_outbox;
CREATE TRIGGER trg_push_outbox_retry_schedule
  BEFORE INSERT OR UPDATE OF status, attempt_count ON public.push_notification_outbox
  FOR EACH ROW EXECUTE FUNCTION public.set_push_outbox_retry_schedule();

-- Record schema phase
INSERT INTO public.schema_metadata (key, value, description)
VALUES (
  'notifications_version',
  '"1.0.0"'::jsonb,
  'Notification producers, push outbox enqueue, retry backoff & notification immutability'
)
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  description = EXCLUDED.description;

COMMIT;
