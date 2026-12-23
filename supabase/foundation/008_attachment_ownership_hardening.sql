-- ============================================================================
-- Meow Clean-Start Rebuild - P0 Private Attachment Ownership / IDOR Hardening
-- Depends on 001..007. Earlier foundation files (001..007) are NOT modified.
-- Idempotent migration safe for meow-staging databases already at 001..007.
--
-- Scope:
--   1. Create immutable helper public.is_valid_owned_attachment_path(uuid, text):
--        - Enforces safe relative ASCII path format (<= 512 chars),
--          blocks '..', leading/trailing '/', '//', '\', '%', '?', '#',
--          whitespace, control chars, and '.' / '..' path segments.
--        - Enforces canonical lowercase UUID as the first folder segment.
--        - When owner_id IS NOT NULL, enforces exact owner prefix match:
--            split_part(path, '/', 1) = owner_id::text
--   2. Replace weak CHECK constraints on public.reports and
--      public.support_messages with strict bucket + safe path + owner-prefix
--      enforcement (preserving ON DELETE SET NULL on account deletion by
--      still validating path format when reporter_id / user_id becomes NULL).
--   3. Harden guard_report_insert() and guard_support_message_insert() to
--      explicitly reject invalid or cross-user attachment paths while keeping
--      all existing 003 rate-limit, duplicate, and column-reset rules intact.
--   4. Add BEFORE UPDATE ownership guard triggers on public.reports and
--      public.support_messages to block reassigning attachment_bucket or
--      attachment_path to invalid or cross-user paths.
--   5. Harden Storage RLS policies (meow_owner_upload, meow_support_att_read,
--      meow_report_att_read) on storage.objects for defense in depth.
--   6. Record schema_metadata.attachment_ownership_version = "1.0.0".
-- ============================================================================
BEGIN;

-- ----------------------------------------------------------------------------
-- 0. Pre-flight: abort loudly if any existing row has an unsafe/mismatched path
-- ----------------------------------------------------------------------------
DO $preflight_008$
DECLARE
  v_bad_reports bigint := 0;
  v_bad_support bigint := 0;
BEGIN
  SELECT count(*) INTO v_bad_reports
  FROM public.reports r
  WHERE NOT (
    (r.attachment_bucket IS NULL AND r.attachment_path IS NULL)
    OR (
      r.attachment_bucket = 'report-attachments'
      AND r.attachment_path IS NOT NULL
      AND char_length(r.attachment_path) <= 512
      AND r.attachment_path !~ '\.\.'
      AND r.attachment_path !~ '(^|/)\.($|/)'
      AND r.attachment_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(/[A-Za-z0-9._-]+)+$'
      AND (r.reporter_id IS NULL OR split_part(r.attachment_path, '/', 1) = r.reporter_id::text)
    )
  );

  SELECT count(*) INTO v_bad_support
  FROM public.support_messages sm
  WHERE NOT (
    (sm.attachment_bucket IS NULL AND sm.attachment_path IS NULL)
    OR (
      sm.attachment_bucket = 'support-attachments'
      AND sm.attachment_path IS NOT NULL
      AND char_length(sm.attachment_path) <= 512
      AND sm.attachment_path !~ '\.\.'
      AND sm.attachment_path !~ '(^|/)\.($|/)'
      AND sm.attachment_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(/[A-Za-z0-9._-]+)+$'
      AND (sm.user_id IS NULL OR split_part(sm.attachment_path, '/', 1) = sm.user_id::text)
    )
  );

  IF v_bad_reports > 0 OR v_bad_support > 0 THEN
    RAISE EXCEPTION
      'attachment_ownership_preflight_failed: reports=%, support_messages=%',
      v_bad_reports, v_bad_support;
  END IF;
END;
$preflight_008$;

-- ----------------------------------------------------------------------------
-- 1. Strict immutable path & ownership validator
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_valid_owned_attachment_path(
  p_owner_id uuid,
  p_path text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn_validate_attachment_path$
  SELECT
    p_path IS NOT NULL
    AND p_path = btrim(p_path)
    AND char_length(p_path) BETWEEN 38 AND 512
    AND p_path !~ '\.\.'
    AND p_path !~ '(^|/)\.($|/)'
    AND p_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(/[A-Za-z0-9._-]+)+$'
    AND (
      p_owner_id IS NULL
      OR split_part(p_path, '/', 1) = p_owner_id::text
    );
$fn_validate_attachment_path$;

REVOKE ALL ON FUNCTION public.is_valid_owned_attachment_path(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_valid_owned_attachment_path(uuid, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Strict CHECK constraints on reports & support_messages
--    Pure SQL expressions ensure safe pg_dump/restore and preserve
--    ON DELETE SET NULL when a user deletes their account.
-- ----------------------------------------------------------------------------
ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS reports_attachment_chk;

ALTER TABLE public.reports
  ADD CONSTRAINT reports_attachment_chk CHECK (
    (attachment_bucket IS NULL AND attachment_path IS NULL)
    OR (
      attachment_bucket = 'report-attachments'
      AND attachment_path IS NOT NULL
      AND char_length(attachment_path) BETWEEN 38 AND 512
      AND attachment_path !~ '\.\.'
      AND attachment_path !~ '(^|/)\.($|/)'
      AND attachment_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(/[A-Za-z0-9._-]+)+$'
      AND (reporter_id IS NULL OR split_part(attachment_path, '/', 1) = reporter_id::text)
    )
  );

ALTER TABLE public.support_messages
  DROP CONSTRAINT IF EXISTS support_attachment_chk;

ALTER TABLE public.support_messages
  ADD CONSTRAINT support_attachment_chk CHECK (
    (attachment_bucket IS NULL AND attachment_path IS NULL)
    OR (
      attachment_bucket = 'support-attachments'
      AND attachment_path IS NOT NULL
      AND char_length(attachment_path) BETWEEN 38 AND 512
      AND attachment_path !~ '\.\.'
      AND attachment_path !~ '(^|/)\.($|/)'
      AND attachment_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(/[A-Za-z0-9._-]+)+$'
      AND (user_id IS NULL OR split_part(attachment_path, '/', 1) = user_id::text)
    )
  );

-- ----------------------------------------------------------------------------
-- 3. Harden BEFORE INSERT guard functions (preserving all 003 rules)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_report_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn_guard_report_insert$
DECLARE
  v_recent_count integer;
  v_dup_exists boolean;
BEGIN
  IF NEW.reporter_id IS NULL THEN
    RAISE EXCEPTION 'report_requires_reporter';
  END IF;
  IF NOT public.is_p2_service_role() AND NEW.reporter_id <> auth.uid() THEN
    RAISE EXCEPTION 'report_reporter_mismatch';
  END IF;

  IF NEW.attachment_bucket IS NOT NULL OR NEW.attachment_path IS NOT NULL THEN
    IF NEW.attachment_bucket IS DISTINCT FROM 'report-attachments'
       OR NOT public.is_valid_owned_attachment_path(NEW.reporter_id, NEW.attachment_path) THEN
      RAISE EXCEPTION 'invalid_report_attachment_path';
    END IF;
  END IF;

  SELECT count(*) INTO v_recent_count
  FROM public.reports
  WHERE reporter_id = NEW.reporter_id
    AND created_at > timezone('utc', now()) - interval '15 minutes';
  IF v_recent_count >= 10 THEN
    RAISE EXCEPTION 'too many reports';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.reports
    WHERE reporter_id = NEW.reporter_id
      AND target_user_id IS NOT DISTINCT FROM NEW.target_user_id
      AND target_type = NEW.target_type
      AND reason_id = NEW.reason_id
      AND pet_id IS NOT DISTINCT FROM NEW.pet_id
      AND reported_message_id IS NOT DISTINCT FROM NEW.reported_message_id
      AND created_at > timezone('utc', now()) - interval '5 minutes'
  ) INTO v_dup_exists;
  IF v_dup_exists THEN
    RAISE EXCEPTION 'duplicate report';
  END IF;

  NEW.status := 'pending_review';
  NEW.reviewed_by := NULL;
  NEW.admin_notes := NULL;
  NEW.email_status := 'pending';
  NEW.email_notified_at := NULL;
  NEW.email_attempt_count := 0;
  NEW.email_last_error := NULL;
  RETURN NEW;
END;
$fn_guard_report_insert$;

REVOKE ALL ON FUNCTION public.guard_report_insert() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_support_message_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn_guard_support_insert$
DECLARE
  v_recent_count integer;
  v_dup_exists boolean;
BEGIN
  IF NEW.user_id IS NULL THEN
    RAISE EXCEPTION 'support_requires_user';
  END IF;
  IF NOT public.is_p2_service_role() AND NEW.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'support_user_mismatch';
  END IF;

  IF NEW.attachment_bucket IS NOT NULL OR NEW.attachment_path IS NOT NULL THEN
    IF NEW.attachment_bucket IS DISTINCT FROM 'support-attachments'
       OR NOT public.is_valid_owned_attachment_path(NEW.user_id, NEW.attachment_path) THEN
      RAISE EXCEPTION 'invalid_support_attachment_path';
    END IF;
  END IF;

  SELECT count(*) INTO v_recent_count
  FROM public.support_messages
  WHERE user_id = NEW.user_id
    AND created_at > timezone('utc', now()) - interval '15 minutes';
  IF v_recent_count >= 5 THEN
    RAISE EXCEPTION 'too many support messages';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.support_messages
    WHERE user_id = NEW.user_id
      AND subject = NEW.subject
      AND message = NEW.message
      AND created_at > timezone('utc', now()) - interval '5 minutes'
  ) INTO v_dup_exists;
  IF v_dup_exists THEN
    RAISE EXCEPTION 'duplicate support message';
  END IF;

  NEW.status := 'new';
  NEW.priority := 'normal';
  NEW.assigned_admin_id := NULL;
  NEW.admin_reply := NULL;
  NEW.replied_at := NULL;
  NEW.email_status := 'pending';
  NEW.email_notified_at := NULL;
  NEW.email_attempt_count := 0;
  NEW.email_last_error := NULL;
  RETURN NEW;
END;
$fn_guard_support_insert$;

REVOKE ALL ON FUNCTION public.guard_support_message_insert() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. BEFORE UPDATE ownership guard triggers (reports & support_messages)
--    Blocks reassigning attachment_path / attachment_bucket to invalid or
--    cross-user paths while permitting ON DELETE SET NULL and service cleanup.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_private_attachment_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn_guard_att_update$
DECLARE
  v_expected_bucket text;
  v_owner_id uuid;
  v_old_owner_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'reports' THEN
    v_expected_bucket := 'report-attachments';
    v_owner_id := NEW.reporter_id;
    v_old_owner_id := OLD.reporter_id;
  ELSIF TG_TABLE_NAME = 'support_messages' THEN
    v_expected_bucket := 'support-attachments';
    v_owner_id := NEW.user_id;
    v_old_owner_id := OLD.user_id;
  ELSE
    RAISE EXCEPTION 'unsupported_attachment_guard_table: %', TG_TABLE_NAME;
  END IF;

  -- Allow unchanged attachment columns (including FK ON DELETE SET NULL).
  IF NEW.attachment_bucket IS NOT DISTINCT FROM OLD.attachment_bucket
     AND NEW.attachment_path IS NOT DISTINCT FROM OLD.attachment_path THEN
    -- Also prevent reparenting a row with an attachment to a different non-null owner.
    IF NEW.attachment_path IS NOT NULL
       AND v_owner_id IS NOT NULL
       AND v_owner_id IS DISTINCT FROM v_old_owner_id
       AND split_part(NEW.attachment_path, '/', 1) <> v_owner_id::text THEN
      RAISE EXCEPTION 'invalid_attachment_owner_change';
    END IF;
    RETURN NEW;
  END IF;

  -- Allow clearing both attachment columns together (e.g., retention cleanup).
  IF NEW.attachment_bucket IS NULL AND NEW.attachment_path IS NULL THEN
    RETURN NEW;
  END IF;

  -- Reject any attempt to attach/replace with a mismatched bucket, unsafe path,
  -- or path not prefixed by the trusted row owner.
  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'attachment_requires_owner';
  END IF;

  IF NEW.attachment_bucket IS DISTINCT FROM v_expected_bucket
     OR NOT public.is_valid_owned_attachment_path(v_owner_id, NEW.attachment_path) THEN
    RAISE EXCEPTION 'invalid_attachment_path_update';
  END IF;

  RETURN NEW;
END;
$fn_guard_att_update$;

REVOKE ALL ON FUNCTION public.guard_private_attachment_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reports_attachment_ownership_guard ON public.reports;
CREATE TRIGGER trg_reports_attachment_ownership_guard
  BEFORE UPDATE OF reporter_id, attachment_bucket, attachment_path ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.guard_private_attachment_update();

DROP TRIGGER IF EXISTS trg_support_attachment_ownership_guard ON public.support_messages;
CREATE TRIGGER trg_support_attachment_ownership_guard
  BEFORE UPDATE OF user_id, attachment_bucket, attachment_path ON public.support_messages
  FOR EACH ROW EXECUTE FUNCTION public.guard_private_attachment_update();

-- ----------------------------------------------------------------------------
-- 5. Defense-in-depth Storage RLS policies for private attachment buckets
-- ----------------------------------------------------------------------------
DO $storage_policies_008$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage'
      AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS meow_owner_upload ON storage.objects;
    CREATE POLICY meow_owner_upload
      ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id IN ('avatars', 'pet-photos', 'support-attachments', 'report-attachments')
        AND (storage.foldername(name))[1] = auth.uid()::text
        AND name !~ '\.\.'
        AND name !~ '(^|/)\.($|/)'
        AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(/[A-Za-z0-9._-]+)+$'
      );

    DROP POLICY IF EXISTS meow_support_att_read ON storage.objects;
    CREATE POLICY meow_support_att_read
      ON storage.objects FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'support-attachments'
        AND name !~ '\.\.'
        AND name !~ '(^|/)\.($|/)'
        AND (
          ((storage.foldername(name))[1] = auth.uid()::text)
          OR public.has_permission('support.read')
        )
      );

    DROP POLICY IF EXISTS meow_report_att_read ON storage.objects;
    CREATE POLICY meow_report_att_read
      ON storage.objects FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'report-attachments'
        AND name !~ '\.\.'
        AND name !~ '(^|/)\.($|/)'
        AND (
          ((storage.foldername(name))[1] = auth.uid()::text)
          OR public.has_permission('reports.read')
        )
      );
  END IF;
END;
$storage_policies_008$;

-- ----------------------------------------------------------------------------
-- 6. Version metadata
-- ----------------------------------------------------------------------------
INSERT INTO public.schema_metadata (key, value, description)
VALUES (
  'attachment_ownership_version',
  '"1.0.0"'::jsonb,
  'P0 strict owner-prefix and safe-path enforcement for reports/support_messages attachments and private storage policies'
)
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  description = EXCLUDED.description;

COMMIT;
