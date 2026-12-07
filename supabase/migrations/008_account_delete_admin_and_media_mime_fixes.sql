-- ============================================================================
-- Meow App - Migration 008:
-- 1. Account deletion OTP store (server-only RLS) & safe account archive RPC
-- 2. Admin moderation logs & admin-verified pet soft-delete RPC
-- 3. Drop profiles_id_fkey so auth.admin.deleteUser() can hard-delete auth.users
--    while scrubbed profile tombstones preserve historical chat/report FKs
-- 4. Expand Storage bucket MIME allowlists (audio/3gpp, audio/x-m4a, audio/amr,
--    video/x-m4v, image/heic, image/heif, image/avif) idempotently
-- Safe & Idempotent. DO NOT run automatically from app code; apply in Supabase SQL Editor.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Storage Bucket MIME Allowlist Hardening (idempotent even if 006 already ran)
-- ----------------------------------------------------------------------------
UPDATE storage.buckets
SET allowed_mime_types = ARRAY[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'image/heic', 'image/heif', 'image/avif',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp', 'video/x-m4v',
  'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/mpeg', 'audio/mp3',
  'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/3gpp', 'audio/amr',
  'application/pdf', 'text/plain', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]
WHERE id = 'chat-media';

UPDATE storage.buckets
SET allowed_mime_types = ARRAY[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'image/heic', 'image/heif', 'image/avif'
]
WHERE id IN ('support-attachments', 'report-attachments', 'avatars', 'pet-photos', 'custom-stickers');

-- ----------------------------------------------------------------------------
-- 2. Release auth.users -> profiles FK restriction for safe Auth deletion
--    (profiles rows remain scrubbed with deleted_at IS NOT NULL so conversations/
--    messages/reports keep relational integrity when auth.users row is purged)
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_id_fkey;

-- ----------------------------------------------------------------------------
-- 3. Account Deletion OTP Verification Table (service_role ONLY)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.account_deletion_otps (
  user_id uuid PRIMARY KEY,
  otp_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.account_deletion_otps ENABLE ROW LEVEL SECURITY;

-- Zero authenticated/anon client policies: accessed strictly via service_role in Edge Function.
DROP POLICY IF EXISTS account_deletion_otps_deny_all ON public.account_deletion_otps;

-- ----------------------------------------------------------------------------
-- 4. Admin Moderation Audit Log Table (Admin-only SELECT)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_moderation_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('delete_user', 'delete_pet')),
  target_user_id uuid,
  target_pet_id uuid,
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_moderation_logs_created
  ON public.admin_moderation_logs (created_at DESC);

ALTER TABLE public.admin_moderation_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_moderation_logs_select_admin ON public.admin_moderation_logs;
CREATE POLICY admin_moderation_logs_select_admin ON public.admin_moderation_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- 5. Atomic User Account Archive & PII Scrub RPC (service_role ONLY)
-- ----------------------------------------------------------------------------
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

  -- Soft-delete all pets owned by target user (triggers cascade saved_pets, group_adoption_members, health_records)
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

  -- Clean up any remaining group_adoption_members or health_records belonging to target user
  UPDATE public.group_adoption_members
  SET deleted_at = now_ts, updated_at = now_ts
  WHERE owner_id = p_target_user_id
    AND deleted_at IS NULL;

  UPDATE public.health_records
  SET deleted_at = now_ts, updated_at = now_ts
  WHERE owner_id = p_target_user_id
    AND deleted_at IS NULL;

  -- Withdraw open contact requests involving this user
  UPDATE public.contact_requests
  SET status = 'withdrawn', updated_at = now_ts
  WHERE status = 'pending'
    AND (sender_id = p_target_user_id OR receiver_id = p_target_user_id);

  -- Hide conversations for this user and clear push tokens / private data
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

-- ----------------------------------------------------------------------------
-- 6. Admin-Verified Pet Soft-Delete RPC (service_role ONLY)
-- ----------------------------------------------------------------------------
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

  IF caller_role NOT IN ('admin', 'moderator') THEN
    RAISE EXCEPTION 'Forbidden: admin or moderator privileges required';
  END IF;

  SELECT owner_id INTO target_owner_id
  FROM public.pets
  WHERE id = p_pet_id
    AND deleted_at IS NULL;

  IF target_owner_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.pets
  SET
    deleted_at = now_ts,
    status = 'not_available',
    also_listed_individually = false,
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
