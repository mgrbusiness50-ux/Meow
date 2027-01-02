-- ============================================================================
-- Meow — Push Outbox Activation (meow-staging ONLY)
-- Target project ref: xpqddjbccaqqygrmhkme (meow-staging)
--
-- READ FIRST:
--   - Run only in Supabase Dashboard -> SQL Editor while the selected project
--     is meow-staging (xpqddjbccaqqygrmhkme). NEVER run on any other project.
--   - This file is ordered in stages. Run ONE stage at a time in SQL Editor,
--     read its verification query result, then continue to the next stage.
--   - No secret values are stored in this file. Vault and Edge Function secrets
--     are managed separately (see 02_dashboard_steps.md).
--   - The two function definitions below are copied from the reviewed local
--     source: supabase/foundation/009_admin_backend_completion.sql
--   - Canonical operations reference: supabase/admin/PUSH_OUTBOX_OPERATIONS.md
--   - Project guard: each mutating stage checks schema_metadata.target_project_ref
--     and target_project_name, and raises an exception on a mismatch.
-- ============================================================================


-- ============================================================================
-- STAGE 0 — PREFLIGHT (READ ONLY)
-- Confirm target project and capture the current function definitions before
-- changing anything. Save the query output outside the repository if needed
-- for a later manual rollback.
-- ============================================================================

-- 0.0 HARD STOP if the database target metadata is not meow-staging.
-- SQL Editor does not expose the Dashboard project ref directly, so this guard
-- uses the project marker written by 002_p1_reference_seed.sql. It is repeated
-- before every mutating stage. If it raises an exception, STOP immediately.
DO $$
DECLARE
  v_target_ref text;
  v_target_name text;
BEGIN
  IF to_regclass('public.schema_metadata') IS NULL THEN
    RAISE EXCEPTION 'wrong_project_or_missing_schema_metadata_stop';
  END IF;

  SELECT value #>> '{}' INTO v_target_ref
  FROM public.schema_metadata
  WHERE key = 'target_project_ref';

  SELECT value #>> '{}' INTO v_target_name
  FROM public.schema_metadata
  WHERE key = 'target_project_name';

  IF v_target_ref IS DISTINCT FROM 'xpqddjbccaqqygrmhkme'
     OR v_target_name IS DISTINCT FROM 'meow-staging' THEN
    RAISE EXCEPTION 'wrong_project_target_ref=%_target_name=%_expected=xpqddjbccaqqygrmhkme/meow-staging',
      COALESCE(v_target_ref, 'missing'), COALESCE(v_target_name, 'missing');
  END IF;
END
$$;

-- 0.1 Target and health check.
SELECT
  current_database() AS database_name,
  current_user AS connected_role,
  inet_server_addr() AS server_addr,
  version() AS postgres_version,
  now() AS checked_at;

-- Expected on meow-staging:
--   database_name = postgres, connected_role = postgres (or SQL Editor role)
--   and Dashboard project selector shows: meow-staging (xpqddjbccaqqygrmhkme)

-- 0.2 Verify the required foundation metadata exists on meow-staging.
SELECT key, value
FROM public.schema_metadata
WHERE key IN (
  'target_project_ref',
  'target_project_name',
  'schema_version',
  'foundation_phase',
  'p3_rbac_version',
  'p4_ops_version',
  'notifications_version',
  'push_recovery_version',
  'attachment_ownership_version',
  'admin_backend_version'
)
ORDER BY key;

-- Expected values on meow-staging:
--   target_project_ref = "xpqddjbccaqqygrmhkme"
--   target_project_name = "meow-staging"
--   foundation_phase = "p1_foundation"
--   p3_rbac_version / p4_ops_version / notifications_version /
--   push_recovery_version / attachment_ownership_version / admin_backend_version = "1.0.0"
-- If target_project_ref is missing or different, STOP: the Stage 0.0 guard has
-- already failed, and this database is not the approved staging project.

-- 0.3 Confirm the outbox table and the two RPCs currently exist.
SELECT
  to_regclass('public.push_notification_outbox') AS push_outbox_table,
  to_regprocedure('public.admin_dashboard_stats()') AS dashboard_stats_fn,
  to_regprocedure('public.admin_list_push_outbox(integer,text)') AS list_push_outbox_fn;

-- 0.4 Confirm currently installed extensions and Vault relation availability.
SELECT extname, extversion, extnamespace::regnamespace AS schema_name
FROM pg_extension
WHERE extname IN ('pg_cron', 'pg_net', 'supabase_vault')
ORDER BY extname;

SELECT
  to_regclass('vault.secrets') AS vault_secrets_table,
  to_regclass('vault.decrypted_secrets') AS vault_decrypted_secrets_view;
-- If vault_decrypted_secrets_view is NULL, STOP and enable Vault in Dashboard
-- before Stage 3. Do not invent a different secret source.

-- 0.5 Capture current RPC definitions for emergency manual rollback.
-- Copy the result to a safe operational note before continuing. This output
-- contains function bodies only, not secret values.
SELECT
  p.proname,
  pg_get_functiondef(p.oid) AS definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('admin_dashboard_stats', 'admin_list_push_outbox')
ORDER BY p.proname;

-- 0.6 Inspect triggers on the outbox table (read only).
-- Do NOT select pg_get_triggerdef() here because trigger arguments can contain
-- the x-webhook-secret value. This query only shows names and event flags.
-- The normal retry trigger trg_push_outbox_retry_schedule is expected. A
-- Database Webhook is identified by is_database_webhook = true.
-- Before creating the Push webhook, there must be 0 rows with
-- is_database_webhook = true. Do not stop just because the retry trigger exists.
SELECT
  t.tgname AS trigger_name,
  n.nspname || '.' || c.relname AS table_name,
  pn.nspname || '.' || p.proname AS trigger_function,
  (pn.nspname = 'supabase_functions' AND p.proname = 'http_request') AS is_database_webhook,
  (t.tgtype & 4) <> 0 AS on_insert,
  (t.tgtype & 16) <> 0 AS on_update,
  (t.tgtype & 8) <> 0 AS on_delete
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_proc p ON p.oid = t.tgfoid
JOIN pg_namespace pn ON pn.oid = p.pronamespace
WHERE NOT t.tgisinternal
  AND n.nspname = 'public'
  AND c.relname = 'push_notification_outbox'
ORDER BY t.tgname;

-- 0.7 Check webhooks integration state (it is enabled by Dashboard when the
-- first Database Webhook is created; enabling creates supabase_functions).
SELECT
  EXISTS (
    SELECT 1
    FROM information_schema.schemata
    WHERE schema_name = 'supabase_functions'
  ) AS webhooks_integration_enabled;

-- 0.8 If pg_cron is already installed, inspect existing jobs for duplicates.
-- Safe before pg_cron exists: prints a NOTICE instead of erroring. Command text
-- is intentionally not printed because it may contain SQL expressions; it is
-- checked again in Stage 4.2 without exposing any secret values.
DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RAISE NOTICE 'pg_cron_not_installed_yet_no_existing_cron_jobs';
    RETURN;
  END IF;
  FOR r IN
    SELECT jobid, jobname, schedule, active
    FROM cron.job
    WHERE jobname = 'meow-process-background-jobs'
       OR command ILIKE '%/functions/v1/process-background-jobs%'
    ORDER BY jobid
  LOOP
    RAISE NOTICE 'existing_cron_job: jobid=%, jobname=%, schedule=%, active=%',
      r.jobid, r.jobname, r.schedule, r.active;
  END LOOP;
END
$$;


-- ============================================================================
-- STAGE 1 — APPLY UPDATED ADMIN RPCS (transactional, backward compatible)
-- Same signatures, return types, SECURITY DEFINER, search_path and grants.
-- Adds push_outbox_retryable_failed / push_outbox_terminal_failed and the
-- failed_retryable / failed_terminal filters to admin_list_push_outbox.
-- ============================================================================

BEGIN;

-- Target guard: abort before changing functions if this is not staging.
DO $$
DECLARE
  v_target_ref text;
  v_target_name text;
BEGIN
  IF to_regclass('public.schema_metadata') IS NULL THEN
    RAISE EXCEPTION 'wrong_project_or_missing_schema_metadata_stop';
  END IF;
  SELECT value #>> '{}' INTO v_target_ref
  FROM public.schema_metadata WHERE key = 'target_project_ref';
  SELECT value #>> '{}' INTO v_target_name
  FROM public.schema_metadata WHERE key = 'target_project_name';
  IF v_target_ref IS DISTINCT FROM 'xpqddjbccaqqygrmhkme'
     OR v_target_name IS DISTINCT FROM 'meow-staging' THEN
    RAISE EXCEPTION 'wrong_project_target_ref=%_target_name=%_expected=xpqddjbccaqqygrmhkme/meow-staging',
      COALESCE(v_target_ref, 'missing'), COALESCE(v_target_name, 'missing');
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.admin_dashboard_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT public.is_admin_staff() THEN
    RAISE EXCEPTION 'permission_denied_admin_stats' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'users_total', (SELECT count(*) FROM public.profiles WHERE deleted_at IS NULL),
    'pets_total', (SELECT count(*) FROM public.pets WHERE deleted_at IS NULL),
    'reports_pending', (SELECT count(*) FROM public.reports WHERE status IN ('pending_review', 'under_review')),
    'reports_total', (SELECT count(*) FROM public.reports),
    'support_open', (SELECT count(*) FROM public.support_messages WHERE status IN ('new', 'in_progress')),
    'support_total', (SELECT count(*) FROM public.support_messages),
    'staff_active', (
      SELECT count(DISTINCT ura.user_id)
      FROM public.user_role_assignments ura
      WHERE ura.is_active = true
        AND (ura.expires_at IS NULL OR ura.expires_at > timezone('utc', now()))
    ),
    'admin_audit_total', (SELECT count(*) FROM public.admin_audit_logs),
    'email_outbox_pending', (SELECT count(*) FROM public.email_delivery_outbox WHERE status IN ('pending', 'processing')),
    'email_outbox_failed', (SELECT count(*) FROM public.email_delivery_outbox WHERE status = 'failed'),
    'push_outbox_pending', (SELECT count(*) FROM public.push_notification_outbox WHERE status IN ('pending', 'processing')),
    'push_outbox_failed', (SELECT count(*) FROM public.push_notification_outbox WHERE status = 'failed'),
    'push_outbox_retryable_failed', (SELECT count(*) FROM public.push_notification_outbox WHERE status = 'failed' AND attempt_count < max_attempts),
    'push_outbox_terminal_failed', (SELECT count(*) FROM public.push_notification_outbox WHERE status = 'failed' AND attempt_count >= max_attempts),
    'ads_enabled', COALESCE((SELECT enabled FROM public.feature_flags WHERE key = 'ads_enabled'), false)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_dashboard_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_dashboard_stats() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_list_push_outbox(
  p_limit integer DEFAULT 50,
  p_status text DEFAULT NULL
)
RETURNS SETOF public.push_notification_outbox
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_status text := NULLIF(LOWER(TRIM(COALESCE(p_status, ''))), '');
BEGIN
  IF NOT (
    public.has_permission('audit.read')
    OR public.has_permission('config.read')
    OR public.has_permission('reports.read')
  ) THEN
    RAISE EXCEPTION 'permission_denied_list_push_outbox' USING ERRCODE = '42501';
  END IF;

  IF v_status IS NOT NULL AND v_status NOT IN (
    'pending', 'processing', 'sent', 'failed', 'skipped',
    'failed_retryable', 'failed_terminal'
  ) THEN
    RAISE EXCEPTION 'invalid_outbox_status';
  END IF;

  RETURN QUERY
  SELECT p.*
  FROM public.push_notification_outbox p
  WHERE v_status IS NULL
     OR (v_status = 'failed' AND p.status = 'failed')
     OR (v_status = 'failed_retryable' AND p.status = 'failed' AND p.attempt_count < p.max_attempts)
     OR (v_status = 'failed_terminal' AND p.status = 'failed' AND p.attempt_count >= p.max_attempts)
     OR (v_status IN ('pending', 'processing', 'sent', 'skipped') AND p.status = v_status)
  ORDER BY p.created_at DESC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_push_outbox(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_push_outbox(integer, text) TO authenticated, service_role;

COMMIT;

-- STAGE 1 VERIFICATION
SELECT
  p.proname,
  pg_get_function_identity_arguments(p.oid) AS args,
  pg_get_function_result(p.oid) AS returns,
  p.prosecdef AS security_definer,
  p.proconfig AS function_settings
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('admin_dashboard_stats', 'admin_list_push_outbox')
ORDER BY p.proname;

SELECT
  has_function_privilege('authenticated', 'public.admin_dashboard_stats()', 'EXECUTE') AS auth_can_stats,
  has_function_privilege('service_role', 'public.admin_dashboard_stats()', 'EXECUTE') AS service_can_stats,
  has_function_privilege('anon', 'public.admin_dashboard_stats()', 'EXECUTE') AS anon_can_stats,
  has_function_privilege('authenticated', 'public.admin_list_push_outbox(integer,text)', 'EXECUTE') AS auth_can_list,
  has_function_privilege('service_role', 'public.admin_list_push_outbox(integer,text)', 'EXECUTE') AS service_can_list,
  has_function_privilege('anon', 'public.admin_list_push_outbox(integer,text)', 'EXECUTE') AS anon_can_list;

-- Expected:
--   auth_can_stats = true, service_can_stats = true, anon_can_stats = false
--   auth_can_list  = true, service_can_list  = true, anon_can_list  = false
-- Both functions: security_definer = true and function_settings includes search_path=""

-- Functional check. SQL Editor runs without a user JWT, so simulate the
-- service_role claim inside a transaction and ROLLBACK (read-only check).
BEGIN;
SELECT set_config('request.jwt.claim.role', 'service_role', true);

SELECT public.admin_dashboard_stats() AS dashboard_stats;

SELECT id, status, attempt_count, max_attempts, last_error
FROM public.admin_list_push_outbox(5, 'failed_retryable');

SELECT id, status, attempt_count, max_attempts, last_error
FROM public.admin_list_push_outbox(5, 'failed_terminal');

ROLLBACK;

SELECT count(*) AS push_rows_all,
       count(*) FILTER (WHERE status = 'failed' AND attempt_count < max_attempts) AS retryable_failed_expected,
       count(*) FILTER (WHERE status = 'failed' AND attempt_count >= max_attempts) AS terminal_failed_expected
FROM public.push_notification_outbox;


-- ============================================================================
-- STAGE 2 — EXTENSIONS + SCHEMA PREFLIGHT (after completed Stage 0 and Stage 1)
-- Run Stage 2.0 first (read only). Run Stage 2.1 only if Stage 2.0 passes.
-- ============================================================================

-- STAGE 2.0 — SCHEMA PREFLIGHT (READ ONLY)
-- Confirms the clean-start schema in supabase/foundation/ matches the current
-- Edge Functions. Stops if the legacy migrations/007/009 schema is detected.
-- This is a guard only: it returns no secret values and changes nothing.
DO $$
DECLARE
  v_target_ref text;
  v_target_name text;
  v_table_oid oid;
  v_outbox_rowtype oid;
  v_mismatches text;
  v_legacy_columns text;
  v_requeue_oid oid;
  v_prune_oid oid;
  v_retset boolean;
  v_rettype oid;
  v_prosecdef boolean;
  v_argnames text[];
BEGIN
  -- Target guard: abort before checking schema if this is not staging.
  IF to_regclass('public.schema_metadata') IS NULL THEN
    RAISE EXCEPTION 'wrong_project_or_missing_schema_metadata_stop';
  END IF;
  SELECT value #>> '{}' INTO v_target_ref
  FROM public.schema_metadata WHERE key = 'target_project_ref';
  SELECT value #>> '{}' INTO v_target_name
  FROM public.schema_metadata WHERE key = 'target_project_name';
  IF v_target_ref IS DISTINCT FROM 'xpqddjbccaqqygrmhkme'
     OR v_target_name IS DISTINCT FROM 'meow-staging' THEN
    RAISE EXCEPTION 'wrong_project_target_ref=%_target_name=%_expected=xpqddjbccaqqygrmhkme/meow-staging',
      COALESCE(v_target_ref, 'missing'), COALESCE(v_target_name, 'missing');
  END IF;

  IF to_regclass('public.push_notification_outbox') IS NULL THEN
    RAISE EXCEPTION 'missing_table_public_push_notification_outbox';
  END IF;
  v_table_oid := 'public.push_notification_outbox'::regclass;
  SELECT c.reltype INTO v_outbox_rowtype
  FROM pg_catalog.pg_class c
  WHERE c.oid = v_table_oid;

  -- Legacy migrations/007/009 columns must not exist on the clean-start schema.
  SELECT string_agg(a.attname, ', ' ORDER BY a.attname)
  INTO v_legacy_columns
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = v_table_oid
    AND a.attnum > 0
    AND NOT a.attisdropped
    AND a.attname IN (
      'notification_id', 'sender_user_id', 'event_type', 'target_tab',
      'target_sub_tab', 'target_conversation_id', 'target_request_id',
      'target_pet_id', 'dedupe_key', 'sent_at'
    );
  IF v_legacy_columns IS NOT NULL THEN
    RAISE EXCEPTION 'legacy_migrations_007_009_push_outbox_schema_detected_stop: %', v_legacy_columns;
  END IF;

  -- Exact clean-start columns and PostgreSQL types required by the Edge Functions.
  SELECT string_agg(
    e.column_name || ' expected ' || e.expected_type || ' got ' ||
      COALESCE(pg_catalog.format_type(a.atttypid, a.atttypmod), 'missing'),
    ', ' ORDER BY e.column_name
  )
  INTO v_mismatches
  FROM (VALUES
    ('id', 'uuid'),
    ('idempotency_key', 'text'),
    ('recipient_user_id', 'uuid'),
    ('actor_user_id', 'uuid'),
    ('notification_type', 'text'),
    ('title', 'text'),
    ('body', 'text'),
    ('data_payload', 'jsonb'),
    ('status', 'text'),
    ('attempt_count', 'integer'),
    ('max_attempts', 'integer'),
    ('next_retry_at', 'timestamp with time zone'),
    ('locked_at', 'timestamp with time zone'),
    ('last_error', 'text'),
    ('processed_at', 'timestamp with time zone'),
    ('created_at', 'timestamp with time zone'),
    ('updated_at', 'timestamp with time zone')
  ) AS e(column_name, expected_type)
  LEFT JOIN pg_catalog.pg_attribute a
    ON a.attrelid = v_table_oid
   AND a.attname = e.column_name
   AND a.attnum > 0
   AND NOT a.attisdropped
  WHERE a.attname IS NULL
     OR pg_catalog.format_type(a.atttypid, a.atttypmod) IS DISTINCT FROM e.expected_type;
  IF v_mismatches IS NOT NULL THEN
    RAISE EXCEPTION 'schema_preflight_push_outbox_column_mismatch: %', v_mismatches;
  END IF;

  -- requeue_retryable_push_outbox(integer, integer) must exist and return
  -- SETOF public.push_notification_outbox for the worker fallback dispatch.
  v_requeue_oid := to_regprocedure('public.requeue_retryable_push_outbox(integer,integer)');
  IF v_requeue_oid IS NULL THEN
    RAISE EXCEPTION 'missing_function_public_requeue_retryable_push_outbox_integer_integer';
  END IF;
  SELECT p.proretset, p.prorettype, p.prosecdef, p.proargnames
    INTO v_retset, v_rettype, v_prosecdef, v_argnames
  FROM pg_catalog.pg_proc p
  WHERE p.oid = v_requeue_oid;
  IF v_retset IS DISTINCT FROM true
     OR v_rettype IS DISTINCT FROM v_outbox_rowtype THEN
    RAISE EXCEPTION 'requeue_retryable_push_outbox_must_return_setof_public_push_notification_outbox';
  END IF;
  IF v_argnames IS DISTINCT FROM ARRAY['p_batch_limit', 'p_stale_processing_seconds'] THEN
    RAISE EXCEPTION 'requeue_retryable_push_outbox_argument_names_mismatch';
  END IF;
  IF v_prosecdef IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'requeue_retryable_push_outbox_must_be_security_definer';
  END IF;
  IF NOT has_function_privilege(
    'service_role',
    'public.requeue_retryable_push_outbox(integer,integer)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'service_role_lacks_execute_on_requeue_retryable_push_outbox';
  END IF;

  -- prune_completed_push_outbox(integer) must exist and return integer.
  v_prune_oid := to_regprocedure('public.prune_completed_push_outbox(integer)');
  IF v_prune_oid IS NULL THEN
    RAISE EXCEPTION 'missing_function_public_prune_completed_push_outbox_integer';
  END IF;
  SELECT p.proretset, p.prorettype, p.prosecdef, p.proargnames
    INTO v_retset, v_rettype, v_prosecdef, v_argnames
  FROM pg_catalog.pg_proc p
  WHERE p.oid = v_prune_oid;
  IF v_retset IS DISTINCT FROM false
     OR v_rettype IS DISTINCT FROM 'integer'::regtype THEN
    RAISE EXCEPTION 'prune_completed_push_outbox_must_return_integer';
  END IF;
  IF v_argnames IS DISTINCT FROM ARRAY['p_retention_days'] THEN
    RAISE EXCEPTION 'prune_completed_push_outbox_argument_names_mismatch';
  END IF;
  IF v_prosecdef IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'prune_completed_push_outbox_must_be_security_definer';
  END IF;
  IF NOT has_function_privilege(
    'service_role',
    'public.prune_completed_push_outbox(integer)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'service_role_lacks_execute_on_prune_completed_push_outbox';
  END IF;

  RAISE NOTICE 'schema_preflight_ok_clean_start_push_outbox';
END
$$;

-- STAGE 2.0 verification output (read only).
SELECT
  to_regclass('public.push_notification_outbox') AS push_outbox_table,
  (SELECT count(*)
   FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'push_notification_outbox') AS push_outbox_column_count,
  to_regprocedure('public.requeue_retryable_push_outbox(integer,integer)') AS requeue_fn,
  to_regprocedure('public.prune_completed_push_outbox(integer)') AS prune_fn;

SELECT
  p.proname,
  pg_get_function_identity_arguments(p.oid) AS args,
  pg_get_function_result(p.oid) AS returns,
  p.prosecdef AS security_definer
FROM pg_catalog.pg_proc p
WHERE p.oid IN (
  to_regprocedure('public.requeue_retryable_push_outbox(integer,integer)'),
  to_regprocedure('public.prune_completed_push_outbox(integer)')
)
ORDER BY p.proname;
-- Expected: push_outbox_column_count = 17; requeue returns
-- SETOF public.push_notification_outbox; prune returns integer.

-- ============================================================================
-- STAGE 2.1 — ENABLE pg_cron AND pg_net
-- Idempotent: does not drop or reconfigure an already installed extension.
-- If an extension is already installed in another schema, the existing one is kept.
-- ============================================================================

BEGIN;

-- Target guard: abort before enabling extensions if this is not staging.
DO $$
DECLARE
  v_target_ref text;
  v_target_name text;
BEGIN
  IF to_regclass('public.schema_metadata') IS NULL THEN
    RAISE EXCEPTION 'wrong_project_or_missing_schema_metadata_stop';
  END IF;
  SELECT value #>> '{}' INTO v_target_ref
  FROM public.schema_metadata WHERE key = 'target_project_ref';
  SELECT value #>> '{}' INTO v_target_name
  FROM public.schema_metadata WHERE key = 'target_project_name';
  IF v_target_ref IS DISTINCT FROM 'xpqddjbccaqqygrmhkme'
     OR v_target_name IS DISTINCT FROM 'meow-staging' THEN
    RAISE EXCEPTION 'wrong_project_target_ref=%_target_name=%_expected=xpqddjbccaqqygrmhkme/meow-staging',
      COALESCE(v_target_ref, 'missing'), COALESCE(v_target_name, 'missing');
  END IF;
END
$$;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

GRANT USAGE ON SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA cron TO postgres;

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

COMMIT;

-- STAGE 2.2 — VERIFICATION
SELECT extname, extversion, extnamespace::regnamespace AS schema_name
FROM pg_extension
WHERE extname IN ('pg_cron', 'pg_net')
ORDER BY extname;

-- Confirm pg_cron cron schema and tables are accessible.
SELECT
  to_regclass('cron.job') AS cron_job_table,
  to_regclass('cron.job_run_details') AS cron_run_details_table,
  to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') AS net_http_post_fn;
-- Note: pg_net versions may expose net.http_post with jsonb defaults; the
-- regprocedure above is the standard signature used by this project.
-- If the version uses a different signature, verify with:
SELECT n.nspname AS schema_name, p.proname, pg_get_function_identity_arguments(p.oid) AS args
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'net' AND p.proname = 'http_post'
ORDER BY p.oid;


-- ============================================================================
-- STAGE 3 — VAULT SECRET PRE-CHECK (READ ONLY)
-- Run AFTER creating Edge Function Secrets and Vault secrets in Dashboard
-- (see 02_dashboard_steps.md). This stage never returns secret values.
-- Required Vault secret names:
--   supabase_project_url   = https://xpqddjbccaqqygrmhkme.supabase.co (no trailing /)
--   background_jobs_secret = same value as Edge Secret BACKGROUND_JOBS_SECRET
-- ============================================================================

-- STAGE 3.0 Vault guard: stop with a clear error if Vault is not enabled.
DO $$
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'vault_not_available_enable_vault_in_dashboard_first';
  END IF;
END
$$;

-- STAGE 3.1 — Secret presence and project URL correctness (no secret output).
-- Always returns both required names, even when one is missing.
WITH required_secrets(name, expected_value) AS (
  VALUES
    ('supabase_project_url', 'https://xpqddjbccaqqygrmhkme.supabase.co'),
    ('background_jobs_secret', NULL::text)
),
present AS (
  SELECT
    d.name,
    bool_or(d.decrypted_secret IS NOT NULL AND btrim(d.decrypted_secret) <> '') AS is_present,
    bool_or(d.decrypted_secret = r.expected_value) AS matches_expected_url
  FROM vault.decrypted_secrets d
  JOIN required_secrets r ON r.name = d.name
  GROUP BY d.name
)
SELECT
  r.name,
  COALESCE(p.is_present, false) AS is_present,
  CASE
    WHEN r.name = 'supabase_project_url' THEN COALESCE(p.matches_expected_url, false)
    ELSE NULL
  END AS matches_expected_staging_url
FROM required_secrets r
LEFT JOIN present p ON p.name = r.name
ORDER BY r.name;

-- Expected: two rows, both is_present = true, and
-- matches_expected_staging_url = true for supabase_project_url.
-- If either is_present = false, STOP and create it in Dashboard -> Vault,
-- then rerun this query. If matches_expected_staging_url = false, STOP and
-- correct supabase_project_url to the exact staging URL (no trailing slash).
-- For background_jobs_secret, SQL cannot verify equality with the Edge Function
-- Secret value; follow the manual matching/rotation steps in 02_dashboard_steps.md.

-- Duplicate-name guard: must return 0 rows. If it returns rows, STOP and review
-- vault.decrypted_secrets metadata only (never select decrypted_secret values).
SELECT name, count(*) AS duplicate_count
FROM vault.decrypted_secrets
WHERE name IN ('supabase_project_url', 'background_jobs_secret')
GROUP BY name
HAVING count(*) > 1;


-- ============================================================================
-- STAGE 4 — GUARDED CRON SCHEDULING (after Dashboard secrets + Webhook)
-- Creates the worker Cron job only if no duplicate/conflicting job exists.
-- Never puts secret values in the job command: values are read from Vault.
-- ============================================================================

-- STAGE 4.1 — Guarded, idempotent scheduling (no duplicates).
DO $$
DECLARE
  v_target_ref text;
  v_target_name text;
  v_url_exists boolean;
  v_secret_exists boolean;
  v_url_count integer;
  v_secret_count integer;
  v_project_url text;
  v_existing_count integer;
  v_existing_schedule text;
  v_existing_command text;
  v_existing_active boolean;
  v_conflict_count integer;
BEGIN
  -- Target guard: abort before scheduling if this is not staging.
  IF to_regclass('public.schema_metadata') IS NULL THEN
    RAISE EXCEPTION 'wrong_project_or_missing_schema_metadata_stop';
  END IF;
  SELECT value #>> '{}' INTO v_target_ref
  FROM public.schema_metadata WHERE key = 'target_project_ref';
  SELECT value #>> '{}' INTO v_target_name
  FROM public.schema_metadata WHERE key = 'target_project_name';
  IF v_target_ref IS DISTINCT FROM 'xpqddjbccaqqygrmhkme'
     OR v_target_name IS DISTINCT FROM 'meow-staging' THEN
    RAISE EXCEPTION 'wrong_project_target_ref=%_target_name=%_expected=xpqddjbccaqqygrmhkme/meow-staging',
      COALESCE(v_target_ref, 'missing'), COALESCE(v_target_name, 'missing');
  END IF;

  IF to_regclass('cron.job') IS NULL THEN
    RAISE EXCEPTION 'pg_cron_not_installed_run_stage_2_1_first';
  END IF;
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'vault_not_available_enable_vault_in_dashboard_first';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM vault.decrypted_secrets
    WHERE name = 'supabase_project_url'
      AND decrypted_secret IS NOT NULL
      AND btrim(decrypted_secret) <> ''
  ) INTO v_url_exists;

  SELECT EXISTS (
    SELECT 1
    FROM vault.decrypted_secrets
    WHERE name = 'background_jobs_secret'
      AND decrypted_secret IS NOT NULL
      AND btrim(decrypted_secret) <> ''
  ) INTO v_secret_exists;

  IF NOT v_url_exists THEN
    RAISE EXCEPTION 'missing_vault_secret_supabase_project_url';
  END IF;
  IF NOT v_secret_exists THEN
    RAISE EXCEPTION 'missing_vault_secret_background_jobs_secret';
  END IF;

  SELECT count(*) INTO v_url_count
  FROM vault.decrypted_secrets WHERE name = 'supabase_project_url';
  IF v_url_count <> 1 THEN
    RAISE EXCEPTION 'vault_supabase_project_url_must_exist_exactly_once_found_%', v_url_count;
  END IF;
  SELECT count(*) INTO v_secret_count
  FROM vault.decrypted_secrets WHERE name = 'background_jobs_secret';
  IF v_secret_count <> 1 THEN
    RAISE EXCEPTION 'vault_background_jobs_secret_must_exist_exactly_once_found_%', v_secret_count;
  END IF;

  SELECT decrypted_secret INTO v_project_url
  FROM vault.decrypted_secrets
  WHERE name = 'supabase_project_url'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_project_url IS NULL
     OR v_project_url <> 'https://xpqddjbccaqqygrmhkme.supabase.co' THEN
    RAISE EXCEPTION 'vault_supabase_project_url_must_be_https___xpqddjbccaqqygrmhkme.supabase.co_without_trailing_slash';
  END IF;

  SELECT
    count(*),
    min(schedule),
    min(command),
    bool_and(active)
  INTO v_existing_count, v_existing_schedule, v_existing_command, v_existing_active
  FROM cron.job
  WHERE jobname = 'meow-process-background-jobs';

  SELECT count(*)
  INTO v_conflict_count
  FROM cron.job
  WHERE command ILIKE '%/functions/v1/process-background-jobs%'
    AND jobname <> 'meow-process-background-jobs';

  IF v_conflict_count > 0 THEN
    RAISE EXCEPTION 'another_cron_job_already_targets_process_background_jobs_review_cron_job_table';
  END IF;
  IF v_existing_count > 1 THEN
    RAISE EXCEPTION 'multiple_cron_jobs_named_meow_process_background_jobs_inspect_and_remove_duplicates_manually';
  END IF;

  IF v_existing_count = 1 THEN
    IF v_existing_schedule IS DISTINCT FROM '*/2 * * * *'
       OR COALESCE(v_existing_active, false) IS DISTINCT FROM true
       OR v_existing_command NOT ILIKE '%/functions/v1/process-background-jobs%'
       OR v_existing_command NOT ILIKE '%vault.decrypted_secrets%'
       OR v_existing_command NOT ILIKE '%supabase_project_url%'
       OR v_existing_command NOT ILIKE '%background_jobs_secret%'
       OR v_existing_command NOT ILIKE '%timeout_milliseconds := 60000%' THEN
      RAISE EXCEPTION 'existing_cron_job_definition_mismatch_inspect_and_unschedule_manually';
    END IF;
    RAISE NOTICE 'cron_job_already_exists_with_expected_definition_no_duplicate_created';
    RETURN;
  END IF;

  PERFORM cron.schedule(
    'meow-process-background-jobs',
    '*/2 * * * *',
    $cron$
    SELECT net.http_post(
      url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'supabase_project_url')
             || '/functions/v1/process-background-jobs',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-worker-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'background_jobs_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    );
    $cron$
  );
END
$$;

-- STAGE 4.2 — Verification after scheduling.
SELECT
  jobid,
  jobname,
  schedule,
  active,
  command
FROM cron.job
WHERE jobname = 'meow-process-background-jobs';

-- Expected: exactly ONE row:
--   jobname = meow-process-background-jobs
--   schedule = */2 * * * *
--   active = true
--   command references vault.decrypted_secrets and timeout_milliseconds := 60000
-- The command must NOT contain literal secret values.

-- Duplicate guard check (other job names): must return 0 rows.
SELECT jobid, jobname, schedule
FROM cron.job
WHERE command ILIKE '%/functions/v1/process-background-jobs%'
  AND jobname <> 'meow-process-background-jobs';

-- Duplicate guard check (same job name): must return 0 rows.
SELECT jobid, jobname, schedule
FROM cron.job
WHERE jobname = 'meow-process-background-jobs'
  AND jobid <> (
    SELECT min(jobid) FROM cron.job WHERE jobname = 'meow-process-background-jobs'
  );


-- ============================================================================
-- STAGE 5 — FINAL VERIFICATION (READ ONLY)
-- Run after SQL Stages 1-4 and all Dashboard steps are complete.
-- ============================================================================

-- 5.1 Confirm target metadata, extensions, and RPC signatures/grants.
-- Expected: target_project_ref = "xpqddjbccaqqygrmhkme", target_project_name = "meow-staging".
SELECT key, value
FROM public.schema_metadata
WHERE key IN ('target_project_ref', 'target_project_name')
ORDER BY key;

SELECT extname, extversion, extnamespace::regnamespace AS schema_name
FROM pg_extension
WHERE extname IN ('pg_cron', 'pg_net')
ORDER BY extname;

SELECT
  p.proname,
  pg_get_function_identity_arguments(p.oid) AS args,
  pg_get_function_result(p.oid) AS returns,
  p.prosecdef AS security_definer
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('admin_dashboard_stats', 'admin_list_push_outbox')
ORDER BY p.proname;

-- 5.2 Vault secrets exist (names only; no values).
WITH required_secrets(name) AS (
  VALUES ('supabase_project_url'), ('background_jobs_secret')
), present AS (
  SELECT
    d.name,
    bool_or(d.decrypted_secret IS NOT NULL AND btrim(d.decrypted_secret) <> '') AS is_present,
    bool_or(d.decrypted_secret = 'https://xpqddjbccaqqygrmhkme.supabase.co') AS matches_expected_url
  FROM vault.decrypted_secrets d
  JOIN required_secrets r ON r.name = d.name
  GROUP BY d.name
)
SELECT
  r.name,
  COALESCE(p.is_present, false) AS is_present,
  CASE
    WHEN r.name = 'supabase_project_url' THEN COALESCE(p.matches_expected_url, false)
    ELSE NULL
  END AS matches_expected_staging_url
FROM required_secrets r
LEFT JOIN present p ON p.name = r.name
ORDER BY r.name;

-- 5.3 Cron job exists once and is active.
SELECT jobid, jobname, schedule, active
FROM cron.job
WHERE jobname = 'meow-process-background-jobs';

-- 5.4 Triggers on the outbox table (names/events only; no secrets).
-- trg_push_outbox_retry_schedule is a normal retry trigger and is expected.
-- Database Webhooks are identified by is_database_webhook = true.
SELECT
  t.tgname AS trigger_name,
  pn.nspname || '.' || p.proname AS trigger_function,
  (pn.nspname = 'supabase_functions' AND p.proname = 'http_request') AS is_database_webhook,
  (t.tgtype & 4) <> 0 AS on_insert,
  (t.tgtype & 16) <> 0 AS on_update,
  (t.tgtype & 8) <> 0 AS on_delete
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_proc p ON p.oid = t.tgfoid
JOIN pg_namespace pn ON pn.oid = p.pronamespace
WHERE NOT t.tgisinternal
  AND n.nspname = 'public'
  AND c.relname = 'push_notification_outbox'
ORDER BY t.tgname;

-- Expected after Dashboard Webhook creation: exactly ONE row with
-- is_database_webhook = true, named meow-push-outbox-webhook, with
-- on_insert = true, on_update = true, on_delete = false, and trigger_function
-- = supabase_functions.http_request. Other normal triggers are allowed.
-- Before creation: 0 rows with is_database_webhook = true is expected.
SELECT count(*) AS database_webhook_trigger_count
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_proc p ON p.oid = t.tgfoid
JOIN pg_namespace pn ON pn.oid = p.pronamespace
WHERE NOT t.tgisinternal
  AND n.nspname = 'public'
  AND c.relname = 'push_notification_outbox'
  AND pn.nspname = 'supabase_functions'
  AND p.proname = 'http_request';
-- Expected: 0 before Webhook creation; exactly 1 after creation.

-- 5.5 Webhooks integration readiness (no dependency on internal audit tables).
SELECT
  EXISTS (
    SELECT 1 FROM information_schema.schemata WHERE schema_name = 'supabase_functions'
  ) AS webhooks_integration_enabled,
  to_regprocedure('supabase_functions.http_request()') IS NOT NULL AS webhook_trigger_function_present;

-- 5.6 Optional pg_net response inspection. net._http_response is an internal
-- pg_net table; this guarded block never fails the stage. If the table is
-- missing, altered, or not readable, use Edge Function logs instead.
DO $$
DECLARE
  v_rows jsonb;
BEGIN
  IF to_regclass('net._http_response') IS NULL THEN
    RAISE NOTICE 'net_http_response_table_missing_skip_use_edge_function_logs';
    RETURN;
  END IF;
  BEGIN
    SELECT jsonb_agg(row_to_json(x)) INTO v_rows
    FROM (
      SELECT id, status_code, error_msg, created
      FROM net._http_response
      ORDER BY id DESC
      LIMIT 10
    ) x;
    RAISE NOTICE 'recent_net_http_response: %', COALESCE(v_rows, '[]'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'net_http_response_unavailable_skip: %', SQLERRM;
  END;
END
$$;

-- 5.7 Optional pg_cron run history (part of the pg_cron extension).
-- Guarded the same way; a missing table or permission issue is skipped.
DO $$
DECLARE
  v_rows jsonb;
BEGIN
  IF to_regclass('cron.job_run_details') IS NULL THEN
    RAISE NOTICE 'cron_job_run_details_missing_skip';
    RETURN;
  END IF;
  BEGIN
    SELECT jsonb_agg(row_to_json(x)) INTO v_rows
    FROM (
      SELECT jobid, runid, job_pid, status, return_message, start_time, end_time
      FROM cron.job_run_details
      ORDER BY start_time DESC
      LIMIT 10
    ) x;
    RAISE NOTICE 'recent_cron_run_details: %', COALESCE(v_rows, '[]'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'cron_job_run_details_unavailable_skip: %', SQLERRM;
  END;
END
$$;

-- 5.8 Outbox state summary and failed classification.
SELECT
  status,
  count(*) AS rows_count,
  count(*) FILTER (WHERE status = 'failed' AND attempt_count < max_attempts) AS retryable_failed,
  count(*) FILTER (WHERE status = 'failed' AND attempt_count >= max_attempts) AS terminal_failed
FROM public.push_notification_outbox
GROUP BY status
ORDER BY status;

-- Stage 5 is structural/read-only. It does not call RPCs with a simulated
-- JWT role; Stage 1 structural and privilege checks are already complete.


-- ============================================================================
-- ROLLBACK — RUN MANUALLY ONLY ON FAILURE / ABORT (DO NOT RUN NORMALLY)
-- ============================================================================
-- Order: remove delivery path first (Webhook + Cron), then restore RPCs only
-- if needed. Never drop pg_cron/pg_net or Vault secrets automatically.
--
-- 1) Remove the Database Webhook:
--    Preferred: Dashboard -> Integrations -> Database Webhooks -> delete
--    meow-push-outbox-webhook.
--    Or, ONLY if you confirmed it is the Push Outbox webhook:
--      DROP TRIGGER IF EXISTS "meow-push-outbox-webhook" ON public.push_notification_outbox;
--
-- 2) Remove the Cron job only (safe/idempotent):
--      DO $$
--      BEGIN
--        IF to_regclass('cron.job') IS NOT NULL
--           AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'meow-process-background-jobs') THEN
--          PERFORM cron.unschedule('meow-process-background-jobs');
--        END IF;
--      END
--      $$;
--
-- 3) Restore the previous RPC definitions captured in Stage 0.5, if a full
--    RPC rollback is required. Do not DROP the functions: existing app/ToolJet
--    callers depend on them. The new definitions are additive and backward
--    compatible, so restoring them is usually unnecessary.
--
-- 4) Leave pg_cron/pg_net installed and leave Vault secrets in place unless
--    the owner explicitly requests removal. Dropping pg_cron deletes ALL jobs
--    on the project; dropping pg_net can break other webhooks/features.
-- ============================================================================
