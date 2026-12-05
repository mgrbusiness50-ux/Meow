-- ============================================================================
-- Meow App - Migration 005:
-- Unified Admin Email Notifications (Reports + Contact Us + Complaints/Suggestions)
-- Target Admin Recipient: mgrbusiness50@gmail.com (enforced in Edge Function)
--
-- IMPORTANT:
-- - Additive & Idempotent only. Does NOT drop or alter old data.
-- - DO NOT run automatically from client code. Review and execute in Supabase SQL Editor.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend public.reports for attachments, expanded target types, & email delivery tracking
-- ----------------------------------------------------------------------------
ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS attachment_path text NULL,
  ADD COLUMN IF NOT EXISTS reported_message_id uuid NULL,
  ADD COLUMN IF NOT EXISTS email_notified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_notified_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS email_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS email_attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS email_last_attempt_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS email_last_error text NULL;

-- Expand target_type CHECK constraint safely to support all report scopes
DO $$
DECLARE
  con_name text;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  JOIN pg_class t ON c.conrelid = t.oid
  JOIN pg_namespace n ON t.relnamespace = n.oid
  WHERE n.nspname = 'public'
    AND t.relname = 'reports'
    AND c.contype = 'c'
    AND c.conname <> 'chk_reports_target_type_valid'
    AND pg_get_constraintdef(c.oid) ~* 'target_type\s+IN';

  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.reports DROP CONSTRAINT %I', con_name);
  END IF;
END
$$;

ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS chk_reports_target_type_valid;
ALTER TABLE public.reports
  ADD CONSTRAINT chk_reports_target_type_valid
  CHECK (target_type IN ('pet', 'chat', 'request', 'user', 'content', 'message'));

ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS chk_reports_email_status_valid;
ALTER TABLE public.reports
  ADD CONSTRAINT chk_reports_email_status_valid
  CHECK (email_status IN ('pending', 'sending', 'sent', 'failed'));

ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS chk_reports_email_attempt_count_nonneg;
ALTER TABLE public.reports
  ADD CONSTRAINT chk_reports_email_attempt_count_nonneg
  CHECK (email_attempt_count >= 0);

CREATE INDEX IF NOT EXISTS idx_reports_email_pending
  ON public.reports (email_status, created_at DESC)
  WHERE email_notified = false;

-- ----------------------------------------------------------------------------
-- 2. Extend public.support_messages with delivery tracking & retry metadata
-- ----------------------------------------------------------------------------
ALTER TABLE public.support_messages
  ADD COLUMN IF NOT EXISTS email_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS email_attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS email_last_attempt_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS email_last_error text NULL;

ALTER TABLE public.support_messages
  DROP CONSTRAINT IF EXISTS chk_support_email_status_valid;
ALTER TABLE public.support_messages
  ADD CONSTRAINT chk_support_email_status_valid
  CHECK (email_status IN ('pending', 'sending', 'sent', 'failed'));

ALTER TABLE public.support_messages
  DROP CONSTRAINT IF EXISTS chk_support_email_attempt_count_nonneg;
ALTER TABLE public.support_messages
  ADD CONSTRAINT chk_support_email_attempt_count_nonneg
  CHECK (email_attempt_count >= 0);

UPDATE public.support_messages
SET email_status = 'sent',
    email_attempt_count = GREATEST(email_attempt_count, 1),
    email_last_attempt_at = COALESCE(email_last_attempt_at, email_notified_at, updated_at)
WHERE email_notified = true
  AND email_status = 'pending';

CREATE INDEX IF NOT EXISTS idx_support_email_pending
  ON public.support_messages (email_status, created_at DESC)
  WHERE email_notified = false;

-- ----------------------------------------------------------------------------
-- 3. Private Storage Bucket: report-attachments (Screenshot uploads for reports)
--    Strictly private (public = false); admin emails receive signed URLs only.
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'report-attachments',
  'report-attachments',
  false,
  8388608,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 8388608,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS report_attachments_select_owner ON storage.objects;
CREATE POLICY report_attachments_select_owner ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'report-attachments'
    AND name NOT LIKE '%..%'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS report_attachments_insert_owner ON storage.objects;
CREATE POLICY report_attachments_insert_owner ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'report-attachments'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS report_attachments_delete_owner ON storage.objects;
CREATE POLICY report_attachments_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'report-attachments'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- ----------------------------------------------------------------------------
-- 4. Anti-spam & Immutability Triggers for reports and support_messages
-- ----------------------------------------------------------------------------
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

  -- Clients cannot spoof email notification delivery flags on insert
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

DROP TRIGGER IF EXISTS trg_reports_rate_limit ON public.reports;
CREATE TRIGGER trg_reports_rate_limit
  BEFORE INSERT ON public.reports
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_report_rate_limit();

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

  -- Clients cannot spoof email notification delivery flags on insert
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

DROP TRIGGER IF EXISTS trg_support_messages_rate_limit ON public.support_messages;
CREATE TRIGGER trg_support_messages_rate_limit
  BEFORE INSERT ON public.support_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_support_message_rate_limit();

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

DROP TRIGGER IF EXISTS trg_reports_protect_fields ON public.reports;
CREATE TRIGGER trg_reports_protect_fields
  BEFORE UPDATE ON public.reports
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_report_immutable_fields();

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

DROP TRIGGER IF EXISTS trg_support_messages_protect_fields ON public.support_messages;
CREATE TRIGGER trg_support_messages_protect_fields
  BEFORE UPDATE ON public.support_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_support_message_fields();
