-- ============================================================================
-- Meow Clean-Start Rebuild — P4 Operations, Push, Email Outbox, OTP & Storage
-- Depends on:
--   - supabase/foundation/001_p1_foundation_schema.sql
--   - supabase/foundation/002_p1_reference_seed.sql
--   - supabase/foundation/003_p2_domain_schema.sql
--   - supabase/foundation/004_p3_rbac_security_audit.sql
-- Target Project (reference only, NOT executed automatically):
--   name: meow-staging
--   ref:  xpqddjbccaqqygrmhkme
--   url:  https://xpqddjbccaqqygrmhkme.supabase.co
--
-- Scope (5 operational tables + worker/account-deletion RPCs + Storage policies):
--   1. public.user_push_tokens (atomic register_my_push_token RPC)
--   2. public.push_notification_outbox (service_role only, retryable queue)
--   3. public.email_delivery_outbox (service_role only, reports/support/OTP retry queue)
--   4. public.account_deletion_otps (service_role only, hashed OTP only — zero plaintext!)
--   5. public.storage_cleanup_queue (service_role only, protects shared pet-photos)
--   6. Worker & moderation RPCs matching existing Edge Functions verbatim:
--        - register_my_push_token(p_token, p_platform, p_app_version)
--        - requeue_retryable_push_outbox(p_batch_limit, p_stale_processing_seconds)
--        - prune_completed_push_outbox(p_retention_days)
--        - requeue_retryable_storage_cleanup(p_limit)
--        - claim_pending_storage_cleanup(p_limit, p_stale_seconds)
--        - enqueue_email_outbox(...)
--        - admin_soft_delete_pet(p_pet_id, p_admin_id, p_reason)
--        - execute_user_account_archive(p_user_id)
--   7. Supabase Storage Buckets & least-privilege RLS policies matching
--      STORAGE_BUCKET_CONFIG in src/utils/sanitize.ts 1:1 (guarded safely).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. User Push Tokens (Owner-scoped; atomic token ownership transfer)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token text NOT NULL,
  platform text NOT NULL DEFAULT 'android',
  app_version text NULL,
  is_active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT upt_token_len_chk CHECK (char_length(btrim(token)) BETWEEN 16 AND 512),
  CONSTRAINT upt_platform_chk CHECK (platform IN ('android', 'web', 'ios')),
  CONSTRAINT upt_app_version_len_chk CHECK (app_version IS NULL OR char_length(app_version) <= 40)
);

-- One active owner per physical device token (reassigned safely via register_my_push_token RPC)
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_push_tokens_active_token
  ON public.user_push_tokens (token)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_user_push_tokens_user_active
  ON public.user_push_tokens (user_id, is_active)
  WHERE is_active = true;

DROP TRIGGER IF EXISTS trg_upt_updated_at ON public.user_push_tokens;
CREATE TRIGGER trg_upt_updated_at
  BEFORE UPDATE ON public.user_push_tokens
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

CREATE OR REPLACE FUNCTION public.register_my_push_token(
  p_token text,
  p_platform text DEFAULT 'android',
  p_app_version text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_token text := btrim(COALESCE(p_token, ''));
  v_platform text := lower(btrim(COALESCE(p_platform, 'android')));
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;
  IF char_length(v_clean_token) < 16 OR char_length(v_clean_token) > 512 THEN
    RETURN false;
  END IF;
  IF v_platform NOT IN ('android', 'web', 'ios') THEN
    v_platform := 'android';
  END IF;

  -- Deactivate previous owner bindings for this physical token atomically
  UPDATE public.user_push_tokens
  SET is_active = false
  WHERE token = v_clean_token
    AND is_active = true
    AND user_id <> v_uid;

  IF EXISTS (
    SELECT 1 FROM public.user_push_tokens
    WHERE user_id = v_uid AND token = v_clean_token
  ) THEN
    UPDATE public.user_push_tokens
    SET
      platform = v_platform,
      app_version = left(NULLIF(btrim(COALESCE(p_app_version, '')), ''), 40),
      is_active = true,
      last_seen_at = timezone('utc', now())
    WHERE user_id = v_uid AND token = v_clean_token;
  ELSE
    INSERT INTO public.user_push_tokens (user_id, token, platform, app_version, is_active, last_seen_at)
    VALUES (
      v_uid,
      v_clean_token,
      v_platform,
      left(NULLIF(btrim(COALESCE(p_app_version, '')), ''), 40),
      true,
      timezone('utc', now())
    );
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.register_my_push_token(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_my_push_token(text, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Push Notification Outbox (service_role only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.push_notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NULL,
  recipient_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  notification_type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  data_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_retry_at timestamptz NULL,
  locked_at timestamptz NULL,
  last_error text NULL,
  processed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT pno_status_chk CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'skipped')),
  CONSTRAINT pno_attempts_chk CHECK (attempt_count >= 0 AND max_attempts BETWEEN 1 AND 20),
  CONSTRAINT pno_payload_obj_chk CHECK (jsonb_typeof(data_payload) = 'object')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pno_idempotency
  ON public.push_notification_outbox (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pno_retry_queue
  ON public.push_notification_outbox (status, next_retry_at, created_at)
  WHERE status IN ('pending', 'failed', 'processing');

CREATE INDEX IF NOT EXISTS idx_pno_prune
  ON public.push_notification_outbox (processed_at)
  WHERE status IN ('sent', 'skipped');

DROP TRIGGER IF EXISTS trg_pno_updated_at ON public.push_notification_outbox;
CREATE TRIGGER trg_pno_updated_at
  BEFORE UPDATE ON public.push_notification_outbox
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Email Delivery Outbox (service_role only; reports, support, OTP retry)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.email_delivery_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NULL,
  email_kind text NOT NULL,
  source_table text NULL,
  source_record_id uuid NULL,
  recipient_email text NOT NULL,
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_retry_at timestamptz NULL,
  last_error text NULL,
  sent_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT edo_kind_chk CHECK (email_kind IN ('report_alert', 'support_alert', 'account_deletion_otp')),
  CONSTRAINT edo_status_chk CHECK (status IN ('pending', 'processing', 'sent', 'failed')),
  CONSTRAINT edo_attempts_chk CHECK (attempt_count >= 0 AND max_attempts BETWEEN 1 AND 20),
  CONSTRAINT edo_recipient_len_chk CHECK (char_length(btrim(recipient_email)) BETWEEN 3 AND 254),
  CONSTRAINT edo_subject_len_chk CHECK (char_length(btrim(subject)) BETWEEN 1 AND 200)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_edo_idempotency
  ON public.email_delivery_outbox (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_edo_retry
  ON public.email_delivery_outbox (status, next_retry_at, created_at)
  WHERE status IN ('pending', 'failed');

COMMENT ON TABLE public.email_delivery_outbox IS
  'Transactional email retry queue (NEVER stores plaintext OTP codes). Default admin recipient resolved from P1 app_config_entries (global.support_email_recipient).';

DROP TRIGGER IF EXISTS trg_edo_updated_at ON public.email_delivery_outbox;
CREATE TRIGGER trg_edo_updated_at
  BEFORE UPDATE ON public.email_delivery_outbox
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Account Deletion OTPs (service_role only; SHA-256 hash ONLY)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.account_deletion_otps (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  otp_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  last_sent_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT ado_hash_format_chk CHECK (otp_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ado_attempts_chk CHECK (attempts BETWEEN 0 AND 10)
);

COMMENT ON TABLE public.account_deletion_otps IS
  'Stores SHA-256 hashed 6-digit OTPs (peppered with mandatory ACCOUNT_DELETION_OTP_SECRET) with cooldown, TTL, and attempt limit. Zero plaintext OTPs.';

-- ----------------------------------------------------------------------------
-- 5. Storage Cleanup Queue (service_role only; avoids blind pet-photos deletion)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.storage_cleanup_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket text NOT NULL,
  object_path text NOT NULL,
  owner_user_id uuid NULL,
  reason text NOT NULL DEFAULT 'account_deletion',
  status text NOT NULL DEFAULT 'pending',
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_retry_at timestamptz NULL,
  last_error text NULL,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT scq_bucket_chk CHECK (
    bucket IN ('avatars', 'pet-photos', 'custom-stickers', 'support-attachments', 'report-attachments', 'chat-media')
  ),
  CONSTRAINT scq_no_traversal_chk CHECK (object_path !~ '(\.\.|^/|\\)'),
  CONSTRAINT scq_status_chk CHECK (status IN ('pending', 'processing', 'deleted', 'failed')),
  CONSTRAINT scq_attempts_chk CHECK (attempt_count >= 0 AND max_attempts BETWEEN 1 AND 20)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_scq_bucket_path_active
  ON public.storage_cleanup_queue (bucket, object_path)
  WHERE status IN ('pending', 'processing', 'failed');

CREATE INDEX IF NOT EXISTS idx_scq_pending_retry
  ON public.storage_cleanup_queue (status, next_retry_at, created_at)
  WHERE status IN ('pending', 'failed');

DROP TRIGGER IF EXISTS trg_scq_updated_at ON public.storage_cleanup_queue;
CREATE TRIGGER trg_scq_updated_at
  BEFORE UPDATE ON public.storage_cleanup_queue
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Worker & Account Archival RPCs (service_role only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.requeue_retryable_push_outbox(
  p_batch_limit integer DEFAULT 50,
  p_stale_processing_seconds integer DEFAULT 120
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_batch_limit, 50), 1), 500);
  v_stale integer := LEAST(GREATEST(COALESCE(p_stale_processing_seconds, 120), 30), 3600);
  v_count integer := 0;
BEGIN
  WITH candidates AS (
    SELECT id
    FROM public.push_notification_outbox
    WHERE (
      status = 'failed'
      AND attempt_count < max_attempts
      AND (next_retry_at IS NULL OR next_retry_at <= timezone('utc', now()))
    )
    OR (
      status = 'processing'
      AND locked_at IS NOT NULL
      AND locked_at < timezone('utc', now()) - make_interval(secs => v_stale)
    )
    ORDER BY created_at ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.push_notification_outbox o
  SET
    status = 'pending',
    locked_at = NULL,
    next_retry_at = NULL
  FROM candidates c
  WHERE o.id = c.id;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.requeue_retryable_push_outbox(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_retryable_push_outbox(integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.prune_completed_push_outbox(
  p_retention_days integer DEFAULT 14
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_days integer := LEAST(GREATEST(COALESCE(p_retention_days, 14), 1), 365);
  v_deleted integer := 0;
BEGIN
  DELETE FROM public.push_notification_outbox
  WHERE status IN ('sent', 'skipped')
    AND COALESCE(processed_at, updated_at) < timezone('utc', now()) - make_interval(days => v_days);

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_completed_push_outbox(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_completed_push_outbox(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.requeue_retryable_storage_cleanup(
  p_limit integer DEFAULT 100
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500);
  v_count integer := 0;
BEGIN
  WITH candidates AS (
    SELECT id
    FROM public.storage_cleanup_queue
    WHERE status = 'failed'
      AND attempt_count < max_attempts
      AND (next_retry_at IS NULL OR next_retry_at <= timezone('utc', now()))
    ORDER BY created_at ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.storage_cleanup_queue q
  SET
    status = 'pending',
    next_retry_at = NULL
  FROM candidates c
  WHERE q.id = c.id;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.requeue_retryable_storage_cleanup(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_retryable_storage_cleanup(integer) TO service_role;

-- Atomically claim due pending/failed or stale processing storage cleanup items
-- using FOR UPDATE SKIP LOCKED to prevent concurrent workers double-deleting objects.
CREATE OR REPLACE FUNCTION public.claim_pending_storage_cleanup(
  p_limit integer DEFAULT 200,
  p_stale_seconds integer DEFAULT 300
)
RETURNS TABLE (
  id uuid,
  bucket text,
  object_path text,
  owner_user_id uuid,
  attempt_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500);
  v_stale integer := LEAST(GREATEST(COALESCE(p_stale_seconds, 300), 30), 3600);
  v_now timestamptz := timezone('utc', now());
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT q.id
    FROM public.storage_cleanup_queue q
    WHERE (
      q.status = 'pending'
      AND (q.next_retry_at IS NULL OR q.next_retry_at <= v_now)
    )
    OR (
      q.status = 'failed'
      AND q.attempt_count < q.max_attempts
      AND (q.next_retry_at IS NULL OR q.next_retry_at <= v_now)
    )
    OR (
      q.status = 'processing'
      AND q.updated_at < v_now - make_interval(secs => v_stale)
    )
    ORDER BY q.created_at ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.storage_cleanup_queue q
  SET
    status = 'processing',
    updated_at = v_now
  FROM candidates c
  WHERE q.id = c.id
  RETURNING
    q.id,
    q.bucket,
    q.object_path,
    q.owner_user_id,
    q.attempt_count;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pending_storage_cleanup(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_storage_cleanup(integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_email_outbox(
  p_email_kind text,
  p_source_table text,
  p_source_record_id uuid,
  p_subject text,
  p_recipient_email text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_recipient text;
  v_id uuid;
BEGIN
  v_recipient := NULLIF(btrim(COALESCE(p_recipient_email, '')), '');
  IF v_recipient IS NULL THEN
    SELECT btrim(value #>> '{}') INTO v_recipient
    FROM public.app_config_entries
    WHERE namespace = 'global'
      AND key = 'support_email_recipient'
    LIMIT 1;
  END IF;

  IF v_recipient IS NULL OR v_recipient = '' THEN
    RAISE EXCEPTION 'email_recipient_not_configured';
  END IF;

  INSERT INTO public.email_delivery_outbox (
    idempotency_key, email_kind, source_table, source_record_id, recipient_email, subject
  )
  VALUES (
    p_idempotency_key, p_email_kind, p_source_table, p_source_record_id, v_recipient, left(p_subject, 200)
  )
  ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL
  DO NOTHING
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_email_outbox(text, text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_email_outbox(text, text, uuid, text, text, text) TO service_role;

-- Permanent account deletion archive routine:
--   1. Freezes conversations read-only & preserves ALL old messages/attachments for the survivor.
--   2. Queues only unreferenced owned pet-photos paths (never blind prefix deletion).
--   3. Soft-archives pets, withdraws pending contact requests, deletes private records/tokens/OTPs.
CREATE OR REPLACE FUNCTION public.execute_user_account_archive(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_frozen_chats integer := 0;
  v_queued_photos integer := 0;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'archive_requires_user_id';
  END IF;

  -- Queue owned pet-photos that are NOT referenced by any other active pet
  INSERT INTO public.storage_cleanup_queue (bucket, object_path, owner_user_id, reason)
  SELECT DISTINCT 'pet-photos', pp.storage_path, p_user_id, 'account_deletion'
  FROM public.pet_photos pp
  JOIN public.pets p ON p.id = pp.pet_id
  WHERE p.owner_id = p_user_id
    AND pp.storage_path IS NOT NULL
    AND pp.storage_path <> ''
    AND pp.storage_path !~ '(\.\.|^/|\\)'
    AND NOT EXISTS (
      SELECT 1
      FROM public.pet_photos other_pp
      JOIN public.pets other_p ON other_p.id = other_pp.pet_id
      WHERE other_pp.storage_path = pp.storage_path
        AND other_p.owner_id <> p_user_id
        AND other_p.deleted_at IS NULL
    )
  ON CONFLICT (bucket, object_path) WHERE status IN ('pending', 'processing', 'failed')
  DO NOTHING;

  GET DIAGNOSTICS v_queued_photos = ROW_COUNT;

  -- Archive user's pets and group listings
  UPDATE public.group_adoption_members
  SET deleted_at = COALESCE(deleted_at, v_now)
  WHERE owner_id = p_user_id AND deleted_at IS NULL;

  UPDATE public.pets
  SET
    deleted_at = COALESCE(deleted_at, v_now),
    status = 'not_available',
    adoption_type = NULL,
    also_listed_individually = false
  WHERE owner_id = p_user_id AND deleted_at IS NULL;

  UPDATE public.pet_health_records
  SET deleted_at = COALESCE(deleted_at, v_now)
  WHERE owner_id = p_user_id AND deleted_at IS NULL;

  -- Close pending contact requests involving deleted user
  UPDATE public.contact_requests
  SET
    status = CASE WHEN sender_id = p_user_id THEN 'withdrawn' ELSE 'rejected' END,
    responded_at = COALESCE(responded_at, v_now)
  WHERE status = 'pending'
    AND (sender_id = p_user_id OR receiver_id = p_user_id);

  -- Preserve messages, anonymize sender ('مستخدم غير متاح'), freeze conversations read-only
  v_frozen_chats := public.freeze_conversations_for_deleted_user(p_user_id);

  -- Remove strictly personal transient data
  DELETE FROM public.saved_pets WHERE user_id = p_user_id;
  DELETE FROM public.blocked_users WHERE blocker_id = p_user_id OR blocked_id = p_user_id;
  DELETE FROM public.notifications WHERE user_id = p_user_id;
  DELETE FROM public.user_push_tokens WHERE user_id = p_user_id;
  DELETE FROM public.account_deletion_otps WHERE user_id = p_user_id;
  DELETE FROM public.conversation_participants WHERE user_id = p_user_id;

  RETURN jsonb_build_object(
    'ok', true,
    'frozen_conversations', v_frozen_chats,
    'queued_storage_objects', v_queued_photos,
    'archived_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.execute_user_account_archive(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_user_account_archive(uuid) TO service_role;

-- Admin moderation soft-delete routine (service_role only; RBAC-verified in DB):
--   1. Confirms p_admin_id holds an active, non-expired super_admin/admin/moderator role.
--   2. Soft-deletes the pet (and group members if group listing).
--   3. Closes pending contact_requests targeting the pet.
--   4. Queues only unreferenced pet-photos paths into storage_cleanup_queue.
--   5. Appends an immutable record to public.admin_audit_logs.
CREATE OR REPLACE FUNCTION public.admin_soft_delete_pet(
  p_pet_id uuid,
  p_admin_id uuid,
  p_reason text DEFAULT 'admin_moderation_delete'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_pet record;
  v_clean_reason text := left(COALESCE(NULLIF(btrim(p_reason), ''), 'admin_moderation_delete'), 200);
  v_authorized boolean := false;
BEGIN
  IF p_pet_id IS NULL OR p_admin_id IS NULL THEN
    RETURN false;
  END IF;

  -- Authoritative P3 RBAC check (active profile + active, non-expired role)
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles prof
    JOIN public.user_role_assignments ura ON ura.user_id = prof.id
    JOIN public.admin_roles ar ON ar.id = ura.role_id
    WHERE prof.id = p_admin_id
      AND prof.deleted_at IS NULL
      AND ura.is_active = true
      AND ura.revoked_at IS NULL
      AND (ura.expires_at IS NULL OR ura.expires_at > v_now)
      AND ar.is_active = true
      AND ar.code IN ('super_admin', 'admin', 'moderator')
  ) INTO v_authorized;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'permission_denied_admin_moderation';
  END IF;

  SELECT p.id, p.owner_id, p.name, p.status, p.adoption_type, p.deleted_at
  INTO v_pet
  FROM public.pets p
  WHERE p.id = p_pet_id
  FOR UPDATE;

  IF NOT FOUND OR v_pet.deleted_at IS NOT NULL THEN
    RETURN false;
  END IF;

  -- Queue unreferenced pet-photos only (never delete shared photos used by other active pets)
  INSERT INTO public.storage_cleanup_queue (bucket, object_path, owner_user_id, reason)
  SELECT DISTINCT 'pet-photos', pp.storage_path, v_pet.owner_id, 'admin_pet_delete'
  FROM public.pet_photos pp
  WHERE pp.pet_id = p_pet_id
    AND pp.storage_path IS NOT NULL
    AND pp.storage_path <> ''
    AND pp.storage_path !~ '(\.\.|^/|\\)'
    AND NOT EXISTS (
      SELECT 1
      FROM public.pet_photos other_pp
      JOIN public.pets other_p ON other_p.id = other_pp.pet_id
      WHERE other_pp.storage_path = pp.storage_path
        AND other_pp.pet_id <> p_pet_id
        AND other_p.deleted_at IS NULL
    )
  ON CONFLICT (bucket, object_path) WHERE status IN ('pending', 'processing', 'failed')
  DO NOTHING;

  -- Soft-delete group adoption members if applicable
  UPDATE public.group_adoption_members
  SET deleted_at = COALESCE(deleted_at, v_now)
  WHERE group_pet_id = p_pet_id
    AND deleted_at IS NULL;

  -- Soft-delete pet record
  UPDATE public.pets
  SET
    deleted_at = v_now,
    status = 'not_available',
    adoption_type = NULL,
    also_listed_individually = false
  WHERE id = p_pet_id
    AND deleted_at IS NULL;

  -- Close pending contact requests targeting this pet
  UPDATE public.contact_requests
  SET
    status = 'rejected',
    responded_at = COALESCE(responded_at, v_now)
  WHERE status = 'pending'
    AND (receiver_pet_id = p_pet_id OR sender_pet_id = p_pet_id);

  -- Append immutable audit trail entry
  INSERT INTO public.admin_audit_logs (
    actor_user_id, action, target_table, target_id, old_data, new_data, reason
  )
  VALUES (
    p_admin_id,
    'pet.soft_delete',
    'pets',
    p_pet_id::text,
    jsonb_build_object(
      'owner_id', v_pet.owner_id,
      'name', v_pet.name,
      'status', v_pet.status,
      'adoption_type', v_pet.adoption_type
    ),
    jsonb_build_object(
      'status', 'not_available',
      'deleted_at', v_now
    ),
    v_clean_reason
  );

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_soft_delete_pet(uuid, uuid, text) TO service_role;

-- ----------------------------------------------------------------------------
-- 7. Default-Deny Security on P4 Tables
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.user_push_tokens,
  public.push_notification_outbox,
  public.email_delivery_outbox,
  public.account_deletion_otps,
  public.storage_cleanup_queue
FROM PUBLIC, anon, authenticated;

ALTER TABLE public.user_push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_delivery_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_deletion_otps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_cleanup_queue ENABLE ROW LEVEL SECURITY;

GRANT ALL ON TABLE
  public.user_push_tokens,
  public.push_notification_outbox,
  public.email_delivery_outbox,
  public.account_deletion_otps,
  public.storage_cleanup_queue
TO service_role;

-- Least-privilege: authenticated users may ONLY view/deactivate/delete their own push tokens;
-- insertion/reassignment goes strictly through register_my_push_token() RPC.
GRANT SELECT, UPDATE, DELETE ON TABLE public.user_push_tokens TO authenticated;

DROP POLICY IF EXISTS upt_select_own ON public.user_push_tokens;
CREATE POLICY upt_select_own
  ON public.user_push_tokens FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS upt_update_own ON public.user_push_tokens;
CREATE POLICY upt_update_own
  ON public.user_push_tokens FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS upt_delete_own ON public.user_push_tokens;
CREATE POLICY upt_delete_own
  ON public.user_push_tokens FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 8. Supabase Storage Buckets & RLS Policies (Safely guarded)
--    Exact limits & MIME allowlists matching src/utils/sanitize.ts STORAGE_BUCKET_CONFIG.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES
      ('avatars', 'avatars', true, 5242880,
       ARRAY['image/jpeg','image/png','image/webp','image/gif','image/avif','image/heic','image/heif']),
      ('pet-photos', 'pet-photos', true, 12582912,
       ARRAY['image/jpeg','image/png','image/webp','image/gif','image/avif','image/heic','image/heif']),
      -- Disabled future feature: private bucket, uploads blocked while stickers_enabled = false
      ('custom-stickers', 'custom-stickers', false, 4194304,
       ARRAY['image/jpeg','image/png','image/webp','image/gif','image/avif','image/heic','image/heif']),
      ('support-attachments', 'support-attachments', false, 12582912,
       ARRAY['image/jpeg','image/png','image/webp','image/gif','image/avif','image/heic','image/heif']),
      ('report-attachments', 'report-attachments', false, 8388608,
       ARRAY['image/jpeg','image/png','image/webp','image/gif','image/avif','image/heic','image/heif']),
      ('chat-media', 'chat-media', false, 26214400,
       ARRAY['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','image/avif',
             'video/mp4','video/webm','video/quicktime','video/3gpp','video/x-m4v',
             'audio/webm','audio/mp4','audio/x-m4a','audio/ogg','audio/mpeg','audio/wav','audio/aac','audio/3gpp','audio/amr',
             'application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain'])
    ON CONFLICT (id) DO UPDATE SET
      public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
    -- Public read for avatars & pet-photos
    DROP POLICY IF EXISTS meow_public_img_read ON storage.objects;
    CREATE POLICY meow_public_img_read
      ON storage.objects FOR SELECT
      TO anon, authenticated
      USING (bucket_id IN ('avatars', 'pet-photos'));

    -- Owner-scoped uploads for avatars, pet-photos, support-attachments, report-attachments
    DROP POLICY IF EXISTS meow_owner_upload ON storage.objects;
    CREATE POLICY meow_owner_upload
      ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id IN ('avatars', 'pet-photos', 'support-attachments', 'report-attachments')
        AND (storage.foldername(name))[1] = auth.uid()::text
      );

    -- Owner delete allowed ONLY for own avatars and pet-photos (never delete audit/support/report evidence)
    DROP POLICY IF EXISTS meow_owner_delete_media ON storage.objects;
    CREATE POLICY meow_owner_delete_media
      ON storage.objects FOR DELETE
      TO authenticated
      USING (
        bucket_id IN ('avatars', 'pet-photos')
        AND (storage.foldername(name))[1] = auth.uid()::text
      );

    -- Private support/report attachment read: owner OR authorized staff
    DROP POLICY IF EXISTS meow_support_att_read ON storage.objects;
    CREATE POLICY meow_support_att_read
      ON storage.objects FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'support-attachments'
        AND ((storage.foldername(name))[1] = auth.uid()::text OR public.has_permission('support.read'))
      );

    DROP POLICY IF EXISTS meow_report_att_read ON storage.objects;
    CREATE POLICY meow_report_att_read
      ON storage.objects FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'report-attachments'
        AND ((storage.foldername(name))[1] = auth.uid()::text OR public.has_permission('reports.read'))
      );

    -- Chat media read: participants only (remains readable when conversation is frozen!)
    DROP POLICY IF EXISTS meow_chat_media_read ON storage.objects;
    CREATE POLICY meow_chat_media_read
      ON storage.objects FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'chat-media'
        AND EXISTS (
          SELECT 1 FROM public.conversations c
          WHERE c.id::text = (storage.foldername(name))[1]
            AND auth.uid() IN (c.user_a_id, c.user_b_id)
        )
      );

    -- Chat media upload: participants ONLY when conversation is UNFROZEN and accepted
    DROP POLICY IF EXISTS meow_chat_media_insert ON storage.objects;
    CREATE POLICY meow_chat_media_insert
      ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'chat-media'
        AND (storage.foldername(name))[2] = auth.uid()::text
        AND EXISTS (
          SELECT 1 FROM public.conversations c
          JOIN public.contact_requests cr ON cr.id = c.request_id
          WHERE c.id::text = (storage.foldername(name))[1]
            AND c.is_frozen = false
            AND cr.status = 'accepted'
            AND auth.uid() IN (c.user_a_id, c.user_b_id)
            AND NOT public.are_users_blocked(c.user_a_id, c.user_b_id)
        )
      );

    -- Custom stickers strictly gated behind feature_flags.stickers_enabled
    DROP POLICY IF EXISTS meow_stickers_insert_gated ON storage.objects;
    CREATE POLICY meow_stickers_insert_gated
      ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'custom-stickers'
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND EXISTS (
          SELECT 1 FROM public.feature_flags f
          WHERE f.key = 'stickers_enabled' AND f.enabled = true
        )
      );
  END IF;
END;
$$;

-- Record schema phase
INSERT INTO public.schema_metadata (key, value, description)
VALUES ('p4_ops_version', '"1.0.0"'::jsonb, 'P4 operations, push/email outbox, OTP hashing, storage cleanup & bucket RLS')
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  description = EXCLUDED.description;

COMMIT;
