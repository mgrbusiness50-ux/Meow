-- ============================================================================
-- Meow Clean-Start Rebuild — Admin Backend Completion (optional migration 009)
-- Depends on: supabase/foundation/001..008 (ADDITIVE ONLY — does not modify them)
-- Target (reference only, DO NOT execute automatically):
--   name: meow-staging
--   ref:  xpqddjbccaqqygrmhkme
--   url:  https://xpqddjbccaqqygrmhkme.supabase.co
--
-- STATUS: Prepared + tested locally only. Requires explicit owner approval
-- before it is applied to any Supabase project.
--
-- Scope:
--   1. Column-scoped UPDATE privileges for reports & support_messages
--      (keeps existing RLS policies from 004, blocks tampering with other columns).
--   2. Full CRUD (INSERT/UPDATE/DELETE) + RLS + audit triggers for the 9
--      reference tables, gated by RBAC permission `options.write`.
--   3. New table `public.ad_placements` for Google AdMob placement management
--      (enable/disable, test/live mode, frequency controls, scheduling window),
--      RLS gated by `config.write`, audit trigger, public read RPC
--      `get_public_ad_placements()` (master switch: feature_flags.ads_enabled).
--   4. Admin dashboard stats RPC + admin email/push outbox listing RPCs for ToolJet.
--   5. Safe Super Admin bootstrap by email (service_role only; never guesses IDs).
--   6. schema_metadata marker `admin_backend_version = 1.0.0`.
--
-- Security notes:
--   - All functions use SET search_path = '' and explicit REVOKE/GRANT.
--   - No service_role key or DB password is stored anywhere in this file.
--   - ad_placements live AdMob unit IDs are NOT secrets (public ad unit IDs)
--     and live IDs stay empty until the owner registers the AdMob app.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Reports & Support Tickets: least-privilege column-level UPDATE grants
--    Existing RLS policies in 004:
--      reports_staff_update          -> requires reports.manage
--      support_staff_update          -> requires support.manage
--    Existing audit triggers in 004:
--      trg_audit_reports_status      -> status, reviewed_by, admin_notes
--      trg_audit_support_status      -> status, priority, assigned_admin_id, admin_reply
-- ----------------------------------------------------------------------------
REVOKE UPDATE ON TABLE public.reports FROM authenticated;
GRANT UPDATE (status, reviewed_by, admin_notes)
  ON TABLE public.reports TO authenticated;

REVOKE UPDATE ON TABLE public.support_messages FROM authenticated;
GRANT UPDATE (status, priority, assigned_admin_id, admin_reply, replied_at)
  ON TABLE public.support_messages TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Reference Data Management (9 tables) — permission: options.write
--    Public read (is_active = true) stays unchanged; staff with options.write
--    or config.read can list inactive rows too, and options.write can
--    INSERT / UPDATE / DELETE with full audit logging.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_ref_tables text[] := ARRAY[
    'pet_species',
    'pet_breeds',
    'pet_colors',
    'pet_personality_traits',
    'health_statuses',
    'vaccination_statuses',
    'geo_locations',
    'report_reasons',
    'support_categories'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_ref_tables LOOP
    EXECUTE format('GRANT INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', v_tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_staff_read', v_tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.has_permission(''options.write'') OR public.has_permission(''config.read''))',
      v_tbl || '_staff_read',
      v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_staff_insert', v_tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.has_permission(''options.write''))',
      v_tbl || '_staff_insert',
      v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_staff_update', v_tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.has_permission(''options.write'')) WITH CHECK (public.has_permission(''options.write''))',
      v_tbl || '_staff_update',
      v_tbl
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_staff_delete', v_tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.has_permission(''options.write''))',
      v_tbl || '_staff_delete',
      v_tbl
    );

    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_audit_' || v_tbl, v_tbl);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.trg_write_admin_audit()',
      'trg_audit_' || v_tbl,
      v_tbl
    );
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Ad Placements (Google AdMob) — permission: config.read / config.write
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ad_placements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  title_ar text NOT NULL,
  placement text NOT NULL,
  format text NOT NULL DEFAULT 'banner',
  platform text NOT NULL DEFAULT 'android',
  -- Live AdMob unit ID (empty until the owner registers the AdMob app)
  admob_unit_id text NOT NULL DEFAULT '',
  -- Test AdMob unit ID (official Google test IDs are seeded below)
  test_admob_unit_id text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT false,
  test_mode boolean NOT NULL DEFAULT true,
  -- Frequency / throttling controls evaluated by the Android client
  frequency_every_n_requests integer NOT NULL DEFAULT 1,
  min_interval_seconds integer NOT NULL DEFAULT 60,
  max_impressions_per_session integer NOT NULL DEFAULT 3,
  starts_at timestamptz NULL,
  ends_at timestamptz NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT ad_placements_code_key UNIQUE (code),
  CONSTRAINT ad_placements_code_chk CHECK (code ~ '^[a-z][a-z0-9_]{1,49}$'),
  CONSTRAINT ad_placements_placement_chk CHECK (placement ~ '^[a-z][a-z0-9_]{1,49}$'),
  CONSTRAINT ad_placements_title_chk CHECK (char_length(btrim(title_ar)) BETWEEN 1 AND 120),
  CONSTRAINT ad_placements_format_chk CHECK (
    format IN ('banner', 'native', 'interstitial', 'rewarded', 'app_open')
  ),
  CONSTRAINT ad_placements_platform_chk CHECK (platform IN ('android', 'ios', 'web', 'all')),
  CONSTRAINT ad_placements_frequency_chk CHECK (frequency_every_n_requests BETWEEN 1 AND 100),
  CONSTRAINT ad_placements_min_interval_chk CHECK (min_interval_seconds BETWEEN 0 AND 86400),
  CONSTRAINT ad_placements_session_cap_chk CHECK (max_impressions_per_session BETWEEN 0 AND 100),
  CONSTRAINT ad_placements_window_chk CHECK (
    ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at
  ),
  CONSTRAINT ad_placements_sort_order_chk CHECK (sort_order >= 0),
  CONSTRAINT ad_placements_unit_ids_chk CHECK (
    char_length(admob_unit_id) <= 120
    AND char_length(test_admob_unit_id) <= 120
    AND (admob_unit_id = '' OR admob_unit_id ~ '^ca-app-pub-[0-9]{16}/[0-9]{10}$')
    AND (test_admob_unit_id = '' OR test_admob_unit_id ~ '^ca-app-pub-[0-9]{16}/[0-9]{10}$')
  )
);

CREATE INDEX IF NOT EXISTS idx_ad_placements_enabled_sort
  ON public.ad_placements (enabled, platform, sort_order ASC);

COMMENT ON TABLE public.ad_placements IS
  'Google AdMob placements managed from ToolJet. Master switch is feature_flags.ads_enabled. Test mode uses Google official test unit IDs.';

DROP TRIGGER IF EXISTS trg_ad_placements_updated_at ON public.ad_placements;
CREATE TRIGGER trg_ad_placements_updated_at
  BEFORE UPDATE ON public.ad_placements
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

DROP TRIGGER IF EXISTS trg_audit_ad_placements ON public.ad_placements;
CREATE TRIGGER trg_audit_ad_placements
  AFTER INSERT OR UPDATE OR DELETE ON public.ad_placements
  FOR EACH ROW EXECUTE FUNCTION public.trg_write_admin_audit();

REVOKE ALL ON TABLE public.ad_placements FROM PUBLIC, anon, authenticated;
ALTER TABLE public.ad_placements ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.ad_placements TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ad_placements TO authenticated;

DROP POLICY IF EXISTS ad_placements_staff_read ON public.ad_placements;
CREATE POLICY ad_placements_staff_read
  ON public.ad_placements FOR SELECT TO authenticated
  USING (public.has_permission('config.read') OR public.has_permission('config.write'));

DROP POLICY IF EXISTS ad_placements_admin_insert ON public.ad_placements;
CREATE POLICY ad_placements_admin_insert
  ON public.ad_placements FOR INSERT TO authenticated
  WITH CHECK (public.has_permission('config.write'));

DROP POLICY IF EXISTS ad_placements_admin_update ON public.ad_placements;
CREATE POLICY ad_placements_admin_update
  ON public.ad_placements FOR UPDATE TO authenticated
  USING (public.has_permission('config.write'))
  WITH CHECK (public.has_permission('config.write'));

DROP POLICY IF EXISTS ad_placements_admin_delete ON public.ad_placements;
CREATE POLICY ad_placements_admin_delete
  ON public.ad_placements FOR DELETE TO authenticated
  USING (public.has_permission('config.write'));

-- Seed placements in TEST mode (official Google AdMob Android test banner ID).
-- Live unit IDs are intentionally empty; master flag ads_enabled remains false.
INSERT INTO public.ad_placements (
  code, title_ar, placement, format, platform,
  admob_unit_id, test_admob_unit_id, enabled, test_mode,
  frequency_every_n_requests, min_interval_seconds, max_impressions_per_session, sort_order
)
VALUES
  ('home_top_banner',       'بانر أعلى الصفحة الرئيسية',   'home_top_banner',       'banner', 'android', '', 'ca-app-pub-3940256099942544/6300978111', true, true, 1,  60, 3, 10),
  ('mating_list_inline',    'بانر داخل قائمة التزاوج',     'mating_list_inline',    'banner', 'android', '', 'ca-app-pub-3940256099942544/6300978111', true, true, 3, 120, 2, 20),
  ('adoption_list_inline',  'بانر داخل قائمة التبني',      'adoption_list_inline',  'banner', 'android', '', 'ca-app-pub-3940256099942544/6300978111', true, true, 3, 120, 2, 30),
  ('pet_detail_bottom',     'بانر أسفل تفاصيل الحيوان',    'pet_detail_bottom',     'banner', 'android', '', 'ca-app-pub-3940256099942544/6300978111', true, true, 1,  90, 3, 40),
  ('chat_list_banner',      'بانر داخل قائمة المحادثات',   'chat_list_banner',      'banner', 'android', '', 'ca-app-pub-3940256099942544/6300978111', true, true, 2, 180, 1, 50)
ON CONFLICT (code) DO NOTHING;

-- Public (anon + authenticated) read RPC for the Android client.
-- Returns only enabled placements inside their scheduling window, only when
-- feature_flags.ads_enabled is true for the requested platform, and resolves
-- test vs live unit IDs according to test_mode.
CREATE OR REPLACE FUNCTION public.get_public_ad_placements(
  p_platform text DEFAULT 'android'
)
RETURNS TABLE (
  code text,
  title_ar text,
  placement text,
  format text,
  platform text,
  admob_unit_id text,
  is_test boolean,
  frequency_every_n_requests integer,
  min_interval_seconds integer,
  max_impressions_per_session integer,
  sort_order integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH cfg AS (
    SELECT
      LOWER(TRIM(COALESCE(p_platform, 'android'))) AS requested_platform,
      LOWER(TRIM(COALESCE(p_platform, 'android'))) IN ('android', 'ios', 'web') AS valid_platform,
      EXISTS (
        SELECT 1
        FROM public.feature_flags f
        WHERE f.key = 'ads_enabled'
          AND f.enabled = true
          AND (f.starts_at IS NULL OR f.starts_at <= timezone('utc', now()))
          AND (f.ends_at IS NULL OR f.ends_at > timezone('utc', now()))
          AND LOWER(TRIM(COALESCE(p_platform, 'android'))) = ANY (f.target_platforms)
      ) AS master_enabled
  )
  SELECT
    ap.code,
    ap.title_ar,
    ap.placement,
    ap.format,
    ap.platform,
    CASE WHEN ap.test_mode THEN ap.test_admob_unit_id ELSE ap.admob_unit_id END AS admob_unit_id,
    ap.test_mode AS is_test,
    ap.frequency_every_n_requests,
    ap.min_interval_seconds,
    ap.max_impressions_per_session,
    ap.sort_order
  FROM public.ad_placements ap, cfg
  WHERE cfg.valid_platform
    AND cfg.master_enabled
    AND ap.enabled = true
    AND (ap.platform = 'all' OR ap.platform = cfg.requested_platform)
    AND (ap.starts_at IS NULL OR ap.starts_at <= timezone('utc', now()))
    AND (ap.ends_at IS NULL OR ap.ends_at > timezone('utc', now()))
    AND CASE WHEN ap.test_mode THEN ap.test_admob_unit_id <> '' ELSE ap.admob_unit_id <> '' END
  ORDER BY ap.sort_order ASC, ap.code ASC;
$$;

REVOKE ALL ON FUNCTION public.get_public_ad_placements(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_ad_placements(text) TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Admin Console RPCs for ToolJet (session JWT + RLS/RBAC)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN public.is_p2_service_role() THEN true
    WHEN auth.uid() IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.user_role_assignments ura
      JOIN public.admin_roles ar ON ar.id = ura.role_id AND ar.is_active = true
      WHERE ura.user_id = auth.uid()
        AND ura.is_active = true
        AND (ura.expires_at IS NULL OR ura.expires_at > timezone('utc', now()))
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.is_admin_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_staff() TO authenticated, service_role;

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

CREATE OR REPLACE FUNCTION public.admin_list_email_outbox(
  p_limit integer DEFAULT 50,
  p_status text DEFAULT NULL
)
RETURNS SETOF public.email_delivery_outbox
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
    OR public.has_permission('support.read')
  ) THEN
    RAISE EXCEPTION 'permission_denied_list_email_outbox' USING ERRCODE = '42501';
  END IF;

  IF v_status IS NOT NULL AND v_status NOT IN ('pending', 'processing', 'sent', 'failed') THEN
    RAISE EXCEPTION 'invalid_outbox_status';
  END IF;

  RETURN QUERY
  SELECT e.*
  FROM public.email_delivery_outbox e
  WHERE v_status IS NULL OR e.status = v_status
  ORDER BY e.created_at DESC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_email_outbox(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_email_outbox(integer, text) TO authenticated, service_role;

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

-- ----------------------------------------------------------------------------
-- 5. Safe Super Admin Bootstrap by email (service_role only)
--    Never guesses or hardcodes a User ID. Example (run in SQL editor or via
--    a server-side service_role call):
--      SELECT public.admin_bootstrap_super_admin('owner@example.com');
--    Returns { ok, userId, role: 'super_admin', alreadyAssigned }.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_bootstrap_super_admin(p_email text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := LOWER(BTRIM(COALESCE(p_email, '')));
  v_uid uuid;
  v_role_id uuid;
  v_existing boolean := false;
BEGIN
  IF v_email = '' OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'invalid_email';
  END IF;

  SELECT u.id INTO v_uid
  FROM auth.users u
  WHERE LOWER(u.email) = v_email
  ORDER BY u.created_at ASC
  LIMIT 1;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'user_not_found_for_email';
  END IF;

  SELECT ar.id INTO v_role_id
  FROM public.admin_roles ar
  WHERE ar.code = 'super_admin' AND ar.is_active = true
  LIMIT 1;

  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'super_admin_role_missing';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.user_role_assignments ura
    WHERE ura.user_id = v_uid
      AND ura.role_id = v_role_id
      AND ura.is_active = true
      AND (ura.expires_at IS NULL OR ura.expires_at > timezone('utc', now()))
  ) INTO v_existing;

  IF NOT v_existing THEN
    UPDATE public.user_role_assignments
    SET
      is_active = false,
      revoked_at = COALESCE(revoked_at, timezone('utc', now())),
      revoked_by = NULL
    WHERE user_id = v_uid
      AND role_id = v_role_id
      AND is_active = true;

    INSERT INTO public.user_role_assignments (user_id, role_id, assigned_by, reason, is_active)
    VALUES (v_uid, v_role_id, NULL, 'bootstrap_super_admin', true);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'userId', v_uid,
    'role', 'super_admin',
    'alreadyAssigned', v_existing
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_bootstrap_super_admin(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_bootstrap_super_admin(text) TO service_role;

-- ----------------------------------------------------------------------------
-- 6. Schema metadata
-- ----------------------------------------------------------------------------
INSERT INTO public.schema_metadata (key, value, description)
VALUES (
  'admin_backend_version',
  '"1.0.0"'::jsonb,
  'Admin backend completion: reports/support edit grants, reference CRUD policies, ad_placements, admin dashboard/outbox RPCs, safe super_admin bootstrap'
)
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  description = EXCLUDED.description;

COMMIT;
