-- ============================================================================
-- Meow App - Migration 009: Production Hardening
-- Compatible with Migrations 001 through 008.
--
-- Scope:
-- 1. Secure RPC for FCM Token Registration & Cross-Account Ownership Transfer
-- 2. Composite Message Pagination & Core Performance Indexes
-- 3. Hardened Push Notification Enqueue Trigger (deleted_at, sender_user_id, block guard)
-- 4. Safe Outbox Retry & Backoff Mechanism with Max Attempts (no blind cron/webhook setup)
-- 5. Exception-Guarded Admin Search Indexes (pg_trgm GIN + fallback B-tree)
-- 6. Storage Path Collection Queue for Account & Pet Deletion Cleanup (no SQL data deletion)
--
-- IMPORTANT:
-- - Local migration file ONLY. DO NOT auto-execute from client/app code.
-- - Review and apply manually in Supabase SQL Editor after backing up schema.
-- - Does NOT delete existing user data or Storage objects directly.
-- - Does NOT assume pg_trgm, pg_cron, or pg_net are pre-installed or auto-enable jobs.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Secure FCM Push Token Registration & Ownership Transfer RPC
--    Allows authenticated user B signing into a shared device to safely claim
--    an FCM token previously bound to user A, deactivating A's row atomically.
-- ----------------------------------------------------------------------------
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

  -- Serialize concurrent ownership transfers for the same device token across transactions
  PERFORM pg_advisory_xact_lock(hashtextextended('push_token:' || clean_token, 0));

  -- Transfer ownership safely: deactivate active tokens matching this device token for any other user
  UPDATE public.user_push_tokens
  SET
    is_active = false,
    updated_at = now_ts
  WHERE token = clean_token
    AND user_id <> uid
    AND is_active = true;

  -- Upsert active token binding for the current authenticated user
  INSERT INTO public.user_push_tokens (
    user_id,
    token,
    platform,
    app_version,
    is_active,
    last_seen_at
  )
  VALUES (
    uid,
    clean_token,
    clean_platform,
    clean_app_version,
    true,
    now_ts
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

REVOKE ALL ON FUNCTION public.register_my_push_token(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_my_push_token(text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.register_my_push_token(text, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Composite Pagination & Performance Indexes
-- ----------------------------------------------------------------------------
-- Supports deterministic descending pagination: (created_at, id) < (cursor_ts, cursor_id)
CREATE INDEX IF NOT EXISTS idx_messages_conv_created_desc
  ON public.messages (conversation_id, created_at DESC, id DESC);

-- Deduplicate any legacy duplicate active rows per token before enforcing unique active token
WITH ranked_active_tokens AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY token
      ORDER BY last_seen_at DESC, updated_at DESC, created_at DESC, id DESC
    ) AS rn
  FROM public.user_push_tokens
  WHERE is_active = true
)
UPDATE public.user_push_tokens t
SET
  is_active = false,
  updated_at = now()
FROM ranked_active_tokens r
WHERE t.id = r.id
  AND r.rn > 1;

DROP INDEX IF EXISTS public.idx_user_push_tokens_active_token;
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_push_tokens_active_token
  ON public.user_push_tokens (token)
  WHERE is_active = true;

-- Speeds up atomic outbox claim & stale processing recovery
CREATE INDEX IF NOT EXISTS idx_push_outbox_retry_recovery
  ON public.push_notification_outbox (status, updated_at ASC)
  WHERE status IN ('pending', 'failed', 'processing');

-- ----------------------------------------------------------------------------
-- 3. Hardened Push Notification Enqueue Trigger
--    Fixes 007 missing-row NULL COALESCE pitfall when recipient profile is
--    deleted, resolves sender_user_id safely, enforces block checks, and
--    respects per-conversation mute state.
-- ----------------------------------------------------------------------------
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

  -- Strictly require an active (non-deleted) recipient profile with notifications_enabled = true
  SELECT p.notifications_enabled INTO notif_enabled
  FROM public.profiles p
  WHERE p.id = NEW.user_id
    AND p.deleted_at IS NULL;

  IF NOT FOUND OR NOT COALESCE(notif_enabled, false) THEN
    RETURN NEW;
  END IF;

  -- Resolve sender_user_id cleanly (metadata -> conversation participant -> contact_request participant)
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

  -- Guard FK push_notification_outbox.sender_user_id -> profiles(id): nullify unknown metadata UUIDs
  IF resolved_sender_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.profiles sp
      WHERE sp.id = resolved_sender_id
    ) THEN
      resolved_sender_id := NULL;
    END IF;
  END IF;

  -- Never notify a user about their own action
  IF resolved_sender_id IS NOT NULL AND resolved_sender_id = NEW.user_id THEN
    RETURN NEW;
  END IF;

  -- Never enqueue push alerts between blocked users
  IF resolved_sender_id IS NOT NULL AND NOT public.is_not_blocked(NEW.user_id, resolved_sender_id) THEN
    RETURN NEW;
  END IF;

  -- Respect conversation mute setting for chat messages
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
    notification_id,
    recipient_user_id,
    sender_user_id,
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
    resolved_sender_id,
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
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_enqueue_push ON public.notifications;
CREATE TRIGGER trg_notifications_enqueue_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.enqueue_external_push_for_notification();

-- ----------------------------------------------------------------------------
-- 4. Safe Push Outbox Retry Mechanism with Max Attempts & Housekeeping
--    IMPORTANT: Does NOT auto-enable pg_cron or pg_net jobs silently.
--    See the manual optional setup comments at the bottom of this section.
-- ----------------------------------------------------------------------------
ALTER TABLE public.push_notification_outbox
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz NULL;

ALTER TABLE public.push_notification_outbox
  DROP CONSTRAINT IF EXISTS chk_push_outbox_max_attempts_valid;
ALTER TABLE public.push_notification_outbox
  ADD CONSTRAINT chk_push_outbox_max_attempts_valid
  CHECK (max_attempts BETWEEN 1 AND 20);

CREATE INDEX IF NOT EXISTS idx_push_outbox_retry_due
  ON public.push_notification_outbox (next_retry_at ASC, created_at ASC)
  WHERE status = 'failed';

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
        -- Exponential backoff: 30s, 60s, 120s, 240s... capped at 30 minutes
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

DROP TRIGGER IF EXISTS trg_push_outbox_retry_schedule ON public.push_notification_outbox;
CREATE TRIGGER trg_push_outbox_retry_schedule
  BEFORE INSERT OR UPDATE OF status, attempt_count ON public.push_notification_outbox
  FOR EACH ROW
  EXECUTE FUNCTION public.set_push_outbox_retry_schedule();

-- Service-role only RPC: atomically moves retryable failed or stale-processing
-- outbox rows back to 'pending' (respecting max_attempts) for dispatch workers.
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
  -- Fail permanently any stale 'processing' rows that already reached max_attempts
  UPDATE public.push_notification_outbox
  SET
    status = 'failed',
    next_retry_at = NULL,
    last_error = COALESCE(NULLIF(TRIM(last_error), ''), 'stale_processing_max_attempts'),
    updated_at = now_ts
  WHERE status = 'processing'
    AND attempt_count >= max_attempts
    AND updated_at <= stale_cutoff;

  -- Atomically requeue eligible retryable rows without lock contention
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

REVOKE ALL ON FUNCTION public.requeue_retryable_push_outbox(integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.requeue_retryable_push_outbox(integer, integer) FROM anon;
REVOKE ALL ON FUNCTION public.requeue_retryable_push_outbox(integer, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_retryable_push_outbox(integer, integer) TO service_role;

-- Service-role only RPC: explicitly prunes old terminal outbox rows (>= 7 days retention)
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

REVOKE ALL ON FUNCTION public.prune_completed_push_outbox(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prune_completed_push_outbox(integer) FROM anon;
REVOKE ALL ON FUNCTION public.prune_completed_push_outbox(integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.prune_completed_push_outbox(integer) TO service_role;

-- Optional Manual Scheduling Note (DO NOT auto-enable):
-- Configure a Supabase Database Webhook on public.push_notification_outbox for INSERT + UPDATE events
-- (send-push-notification ignores non-pending UPDATE payloads and enforces next_retry_at + max_attempts;
-- UPDATE is required so rows requeued back to pending are dispatched). If pg_cron + pg_net are enabled
-- manually, a worker may call requeue_retryable_push_outbox(25, 120) and dispatch returned rows directly.
-- Canonical setup: supabase/admin/PUSH_OUTBOX_OPERATIONS.md

-- ----------------------------------------------------------------------------
-- 5. Admin Search Indexes (Exception-Guarded pg_trgm + Standard B-tree)
--    Accelerates ILIKE '%...%' admin searches across profiles, pets, and
--    user_private_details without failing if the DB role cannot install extensions
--    or if pg_trgm is installed in the 'extensions' schema.
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_profiles_active_created_desc
  ON public.profiles (created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_pets_active_created_desc
  ON public.pets (created_at DESC)
  WHERE deleted_at IS NULL;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_trgm extension unavailable or insufficient privileges; skipping installation: %', SQLERRM;
END
$$;

DO $$
DECLARE
  trgm_schema text;
BEGIN
  SELECT n.nspname INTO trgm_schema
  FROM pg_opclass oc
  JOIN pg_am am ON am.oid = oc.opcmethod
  JOIN pg_namespace n ON n.oid = oc.opcnamespace
  WHERE am.amname = 'gin'
    AND oc.opcname = 'gin_trgm_ops'
  LIMIT 1;

  IF trgm_schema IS NOT NULL THEN
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_profiles_name_trgm ON public.profiles USING gin (name %I.gin_trgm_ops) WHERE deleted_at IS NULL', trgm_schema);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_profiles_city_trgm ON public.profiles USING gin (city %I.gin_trgm_ops) WHERE deleted_at IS NULL', trgm_schema);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_pets_name_trgm ON public.pets USING gin (name %I.gin_trgm_ops) WHERE deleted_at IS NULL', trgm_schema);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_pets_breed_trgm ON public.pets USING gin (breed %I.gin_trgm_ops) WHERE deleted_at IS NULL', trgm_schema);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_user_private_email_trgm ON public.user_private_details USING gin (email %I.gin_trgm_ops)', trgm_schema);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_user_private_phone_trgm ON public.user_private_details USING gin (phone %I.gin_trgm_ops)', trgm_schema);
  ELSE
    RAISE NOTICE 'gin_trgm_ops operator class unavailable; skipping trigram GIN indexes.';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Skipping pg_trgm GIN indexes due to error: %', SQLERRM;
END
$$;

-- ----------------------------------------------------------------------------
-- 6. Storage Path Preservation & Cleanup Queue for Account / Pet Deletion
--    Collects exact Storage object paths (avatars, pet-photos, custom-stickers,
--    support-attachments, report-attachments, and eligible chat-media) BEFORE
--    execute_user_account_archive zeroes JSONB arrays / profile avatar_url.
--    Note: Does NOT delete Storage files from SQL; Edge Functions remove files
--    via Storage API and mark queued rows 'deleted'.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.storage_cleanup_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_user_id uuid NULL,
  target_pet_id uuid NULL,
  bucket_id text NOT NULL CHECK (
    bucket_id IN (
      'avatars',
      'pet-photos',
      'custom-stickers',
      'support-attachments',
      'report-attachments',
      'chat-media'
    )
  ),
  object_path text NOT NULL CHECK (length(trim(object_path)) > 0 AND object_path NOT LIKE '%..%'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'deleted', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz NULL,
  CONSTRAINT uq_storage_cleanup_bucket_path UNIQUE (bucket_id, object_path)
);

CREATE INDEX IF NOT EXISTS idx_storage_cleanup_user_pending
  ON public.storage_cleanup_queue (target_user_id, created_at ASC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_storage_cleanup_pet_pending
  ON public.storage_cleanup_queue (target_pet_id, created_at ASC)
  WHERE status = 'pending';

ALTER TABLE public.storage_cleanup_queue ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.storage_cleanup_queue FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.storage_cleanup_queue TO service_role;

-- Zero client/anon policies: strictly service_role via Edge Functions & SECURITY DEFINER RPCs
DROP POLICY IF EXISTS storage_cleanup_queue_deny_all ON public.storage_cleanup_queue;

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

  -- Strip URL query/fragment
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

    -- Accept plain UUID-rooted object paths (e.g. '<uuid>/<file>' or '<bucket>/<uuid>/<file>')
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
    -- Only include group member individual_photos when deleting that linked pet directly OR when linked pet is not active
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
    -- Strictly enforce owner folder prefix so user-supplied URLs cannot target another user's storage objects
    AND parsed.object_path LIKE (pet_owner::text || '/%')
    -- Never queue paths still referenced by another active pet or active group listing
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

REVOKE ALL ON FUNCTION public.enqueue_pet_storage_paths_for_cleanup(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enqueue_pet_storage_paths_for_cleanup(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.enqueue_pet_storage_paths_for_cleanup(uuid) FROM authenticated;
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
    -- 1. Profile avatar (must belong to target user's folder prefix)
    SELECT
      NULL::uuid AS pet_id,
      'avatars'::text AS bucket_id,
      public.extract_storage_object_path(pr.avatar_url, 'avatars') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.profiles pr
    WHERE pr.id = p_target_user_id

    UNION ALL
    -- 2. Pet photos arrays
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
    -- 3. Pet shared group photos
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
    -- 4. Pet structured photo entries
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
    -- 5. Group adoption member individual photos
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
    -- 6. Custom stickers
    SELECT
      NULL::uuid AS pet_id,
      'custom-stickers'::text AS bucket_id,
      public.extract_storage_object_path(s.image_url, 'custom-stickers') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.user_custom_stickers s
    WHERE s.user_id = p_target_user_id

    UNION ALL
    -- 7. Report attachments submitted by user
    SELECT
      NULL::uuid AS pet_id,
      'report-attachments'::text AS bucket_id,
      public.extract_storage_object_path(r.attachment_path, 'report-attachments') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.reports r
    WHERE r.reporter_id = p_target_user_id

    UNION ALL
    -- 8A. Support attachments stored in dedicated support_messages.attachment_path column (Migration 004)
    SELECT
      NULL::uuid AS pet_id,
      'support-attachments'::text AS bucket_id,
      public.extract_storage_object_path(sm.attachment_path, 'support-attachments') AS object_path,
      (p_target_user_id::text || '/%') AS required_prefix
    FROM public.support_messages sm
    WHERE sm.user_id = p_target_user_id

    UNION ALL
    -- 8B. Legacy/metadata support attachments stored in support_messages.metadata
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
    -- 9A. Target user's chat-media ONLY when message is soft-deleted OR other participant is already archived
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
    -- 9B. Previously-preserved chat-media from an already-archived counterparty in shared conversations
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

REVOKE ALL ON FUNCTION public.enqueue_user_storage_paths_for_cleanup(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enqueue_user_storage_paths_for_cleanup(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.enqueue_user_storage_paths_for_cleanup(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_user_storage_paths_for_cleanup(uuid) TO service_role;

-- Update execute_user_account_archive so storage paths are preserved BEFORE wiping JSONB/avatar fields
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

REVOKE ALL ON FUNCTION public.execute_user_account_archive(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.execute_user_account_archive(uuid, uuid, text) FROM anon;
REVOKE ALL ON FUNCTION public.execute_user_account_archive(uuid, uuid, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.execute_user_account_archive(uuid, uuid, text) TO service_role;

-- Update admin_soft_delete_pet so pet photo storage paths are queued cleanly on moderation delete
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
  WHERE id = p_admin_id
    AND deleted_at IS NULL;

  IF caller_role IS NULL OR caller_role NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'Forbidden: admin or moderator privileges required';
  END IF;

  SELECT owner_id INTO target_owner_id
  FROM public.pets
  WHERE id = p_pet_id
    AND deleted_at IS NULL;

  IF target_owner_id IS NULL THEN
    RETURN false;
  END IF;

  PERFORM public.enqueue_pet_storage_paths_for_cleanup(p_pet_id);

  UPDATE public.pets
  SET
    deleted_at = now_ts,
    status = 'not_available',
    also_listed_individually = false,
    photos = '[]'::jsonb,
    shared_group_photos = '[]'::jsonb,
    photo_entries = '[]'::jsonb,
    updated_at = now_ts
  WHERE id = p_pet_id
    AND deleted_at IS NULL;

  INSERT INTO public.admin_moderation_logs (admin_id, action, target_user_id, target_pet_id, reason)
  VALUES (p_admin_id, 'delete_pet', target_owner_id, p_pet_id, COALESCE(p_reason, ''));

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) FROM anon;
REVOKE ALL ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) TO service_role;
