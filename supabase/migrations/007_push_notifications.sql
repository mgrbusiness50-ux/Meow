-- ============================================================================
-- Meow App - Migration 007:
-- External Android Push Notifications (FCM HTTP v1) Schema & Outbox Queue
--
-- Features:
-- 1. public.user_push_tokens with strict owner-only RLS policies
-- 2. public.push_notification_outbox (service_role / Edge Function only)
-- 3. Trigger trg_notifications_enqueue_push on public.notifications
--    (automatically respects profiles.notifications_enabled & conversation_user_state.is_muted)
--
-- IMPORTANT:
-- - Additive & Idempotent only. Does NOT drop or alter old data.
-- - Does NOT touch 'report-attachments' or any existing storage bucket/policies.
-- - DO NOT run automatically from client code. Review and apply in Supabase SQL Editor.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. public.user_push_tokens (Per-user FCM / native push device tokens)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  token text NOT NULL,
  platform text NOT NULL DEFAULT 'android'
    CHECK (platform IN ('android', 'ios', 'web')),
  device_label text,
  app_version text,
  is_active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_user_push_tokens_nonempty CHECK (length(trim(token)) >= 16),
  CONSTRAINT uq_user_push_tokens_user_token UNIQUE (user_id, token)
);

CREATE INDEX IF NOT EXISTS idx_user_push_tokens_user_active
  ON public.user_push_tokens (user_id, last_seen_at DESC)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_user_push_tokens_token
  ON public.user_push_tokens (token);

DROP TRIGGER IF EXISTS trg_user_push_tokens_updated_at ON public.user_push_tokens;
CREATE TRIGGER trg_user_push_tokens_updated_at
  BEFORE UPDATE ON public.user_push_tokens
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.user_push_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_push_tokens_select_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_select_own ON public.user_push_tokens
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS user_push_tokens_insert_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_insert_own ON public.user_push_tokens
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS user_push_tokens_update_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_update_own ON public.user_push_tokens
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS user_push_tokens_delete_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_delete_own ON public.user_push_tokens
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 2. public.push_notification_outbox (Server-side FCM dispatch queue)
--    RLS enabled with ZERO authenticated/anon policies -> strictly service_role.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.push_notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid UNIQUE REFERENCES public.notifications(id) ON DELETE CASCADE,
  recipient_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_user_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  event_type text NOT NULL
    CHECK (event_type IN ('new_message', 'contact_request', 'mating_approved', 'adoption_approved')),
  title text NOT NULL,
  body text NOT NULL,
  target_tab text NOT NULL DEFAULT 'chat',
  target_sub_tab text,
  target_conversation_id uuid REFERENCES public.conversations(id) ON DELETE CASCADE,
  target_request_id uuid REFERENCES public.contact_requests(id) ON DELETE CASCADE,
  target_pet_id uuid REFERENCES public.pets(id) ON DELETE SET NULL,
  dedupe_key text UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'skipped', 'failed')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error text,
  sent_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_outbox_pending
  ON public.push_notification_outbox (status, created_at ASC)
  WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS idx_push_outbox_recipient
  ON public.push_notification_outbox (recipient_user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_push_outbox_updated_at ON public.push_notification_outbox;
CREATE TRIGGER trg_push_outbox_updated_at
  BEFORE UPDATE ON public.push_notification_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.push_notification_outbox ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 3. Trigger: enqueue push alerts when notifications are created server-side
--    Covers: new_message, contact_request, mating_approved, adoption_approved.
--    Configure a Supabase Database Webhook on public.push_notification_outbox
--    for INSERT + UPDATE events pointing to Edge Function:
--      send-push-notification
--    with header x-webhook-secret = <PUSH_WEBHOOK_SECRET>.
--    Canonical setup: supabase/admin/PUSH_OUTBOX_OPERATIONS.md
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enqueue_external_push_for_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  notif_enabled boolean := true;
  conv_muted boolean := false;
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

  IF NOT COALESCE(notif_enabled, true) THEN
    RETURN NEW;
  END IF;

  IF NEW.type = 'new_message' AND NEW.target_conversation_id IS NOT NULL THEN
    SELECT cus.is_muted INTO conv_muted
    FROM public.conversation_user_state cus
    WHERE cus.conversation_id = NEW.target_conversation_id
      AND cus.user_id = NEW.user_id;

    IF COALESCE(conv_muted, false) THEN
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO public.push_notification_outbox (
    notification_id,
    recipient_user_id,
    event_type,
    title,
    body,
    target_tab,
    target_sub_tab,
    target_conversation_id,
    target_request_id,
    target_pet_id,
    dedupe_key,
    status
  )
  VALUES (
    NEW.id,
    NEW.user_id,
    NEW.type,
    NEW.title,
    NEW.body,
    COALESCE(NEW.target_tab, 'chat'),
    NEW.target_sub_tab,
    NEW.target_conversation_id,
    NEW.target_request_id,
    NEW.target_pet_id,
    COALESCE(NEW.dedupe_key, 'notif:' || NEW.id::text),
    'pending'
  )
  ON CONFLICT (notification_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_enqueue_push ON public.notifications;
CREATE TRIGGER trg_notifications_enqueue_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.enqueue_external_push_for_notification();
