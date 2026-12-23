-- ============================================================================
-- Meow Clean-Start Rebuild — P3 RBAC, Admin Authorization & Audit Log
-- Depends on:
--   - supabase/foundation/001_p1_foundation_schema.sql
--   - supabase/foundation/002_p1_reference_seed.sql
--   - supabase/foundation/003_p2_domain_schema.sql
-- Target Project (reference only, NOT executed automatically):
--   name: meow-staging
--   ref:  xpqddjbccaqqygrmhkme
--   url:  https://xpqddjbccaqqygrmhkme.supabase.co
--
-- Scope (5 RBAC & immutable audit tables + permission helper + P1/P2 admin policies):
--   1. public.admin_roles
--   2. public.role_permissions
--   3. public.admin_role_permissions
--   4. public.user_role_assignments (time-bound, revocable, never self-editable)
--   5. public.admin_audit_logs (append-only immutable audit trail)
--   6. public.has_permission(p_permission text) helper
--   7. Forward RBAC RLS policies attached cleanly onto P1 config/reference tables
--      and P2 moderation/support tables (reports, support_messages, conversations).
--   8. Moderation RPC: public.moderate_freeze_conversation()
--   9. Auto-audit triggers on sensitive administrative mutations.
--
-- Security Guarantees:
--   - Zero self-escalation: authenticated users CANNOT read/write RBAC tables
--     except checking their own permission via has_permission() or reading if granted rbac.manage.
--   - Default-Deny REVOKE + RLS enabled on ALL 5 tables.
--   - admin_audit_logs blocks UPDATE and DELETE unconditionally via trigger.
--   - All functions set search_path = ''.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. RBAC Tables
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  name_ar text NOT NULL,
  name_en text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_system boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT admin_roles_code_key UNIQUE (code),
  CONSTRAINT admin_roles_code_chk CHECK (code ~ '^[a-z][a-z0-9_]{1,49}$')
);

COMMENT ON TABLE public.admin_roles IS
  'Authoritative administrative/staff roles for Meow RBAC (replaces mutable profiles.role).';

CREATE TABLE IF NOT EXISTS public.role_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT role_permissions_code_key UNIQUE (code),
  CONSTRAINT role_permissions_code_chk CHECK (code ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$')
);

COMMENT ON TABLE public.role_permissions IS
  'Granular dot-namespaced RBAC permissions (e.g. config.write, reports.manage, audit.read).';

CREATE TABLE IF NOT EXISTS public.admin_role_permissions (
  role_id uuid NOT NULL REFERENCES public.admin_roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES public.role_permissions(id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS public.user_role_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES public.admin_roles(id) ON DELETE RESTRICT,
  assigned_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  reason text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  expires_at timestamptz NULL,
  revoked_at timestamptz NULL,
  revoked_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT ura_revoke_state_chk CHECK (
    (is_active = true AND revoked_at IS NULL)
    OR (is_active = false)
  ),
  CONSTRAINT ura_no_self_grant_chk CHECK (assigned_by IS NULL OR assigned_by <> user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ura_active_user_role
  ON public.user_role_assignments (user_id, role_id)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_ura_user_active
  ON public.user_role_assignments (user_id, is_active, expires_at)
  WHERE is_active = true;

COMMENT ON TABLE public.user_role_assignments IS
  'Time-bound, revocable role assignments. Self-assignment blocked by CHECK constraint.';

-- ----------------------------------------------------------------------------
-- 2. Immutable Administrative Audit Log
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  action text NOT NULL,
  target_table text NOT NULL,
  target_id text NULL,
  old_data jsonb NULL,
  new_data jsonb NULL,
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT aal_action_len_chk CHECK (char_length(btrim(action)) BETWEEN 2 AND 80),
  CONSTRAINT aal_target_table_chk CHECK (char_length(btrim(target_table)) BETWEEN 2 AND 80)
);

CREATE INDEX IF NOT EXISTS idx_aal_created_at
  ON public.admin_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_aal_actor_created
  ON public.admin_audit_logs (actor_user_id, created_at DESC)
  WHERE actor_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_aal_target_lookup
  ON public.admin_audit_logs (target_table, target_id, created_at DESC);

COMMENT ON TABLE public.admin_audit_logs IS
  'Append-only immutable audit log for RBAC, configuration, moderation, and support actions.';

CREATE OR REPLACE FUNCTION public.prevent_admin_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_logs is append-only; % is not permitted', TG_OP;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_admin_audit_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_aal_immutable ON public.admin_audit_logs;
CREATE TRIGGER trg_aal_immutable
  BEFORE UPDATE OR DELETE ON public.admin_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_admin_audit_mutation();

-- Reuse updated_at helper from P2
DROP TRIGGER IF EXISTS trg_admin_roles_updated_at ON public.admin_roles;
CREATE TRIGGER trg_admin_roles_updated_at
  BEFORE UPDATE ON public.admin_roles
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

DROP TRIGGER IF EXISTS trg_ura_updated_at ON public.user_role_assignments;
CREATE TRIGGER trg_ura_updated_at
  BEFORE UPDATE ON public.user_role_assignments
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Permission Evaluation Helper & Audit Writer
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_permission(p_permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN public.is_p2_service_role() THEN true
    WHEN auth.uid() IS NULL OR p_permission IS NULL OR btrim(p_permission) = '' THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.user_role_assignments ura
      JOIN public.admin_roles ar ON ar.id = ura.role_id AND ar.is_active = true
      JOIN public.admin_role_permissions arp ON arp.role_id = ar.id
      JOIN public.role_permissions rp ON rp.id = arp.permission_id
      WHERE ura.user_id = auth.uid()
        AND ura.is_active = true
        AND (ura.expires_at IS NULL OR ura.expires_at > timezone('utc', now()))
        AND rp.code = btrim(p_permission)
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.has_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_permission(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_admin_audit_event(
  p_action text,
  p_target_table text,
  p_target_id text,
  p_old_data jsonb DEFAULT NULL,
  p_new_data jsonb DEFAULT NULL,
  p_reason text DEFAULT ''
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.admin_audit_logs (
    actor_user_id, action, target_table, target_id, old_data, new_data, reason
  )
  VALUES (
    auth.uid(),
    COALESCE(NULLIF(btrim(p_action), ''), 'unknown'),
    COALESCE(NULLIF(btrim(p_target_table), ''), 'unknown'),
    p_target_id,
    p_old_data,
    p_new_data,
    COALESCE(p_reason, '')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_admin_audit_event(text, text, text, jsonb, jsonb, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_admin_audit_event(text, text, text, jsonb, jsonb, text)
  TO service_role;

-- Generic audit trigger for P1/P3 configuration & RBAC tables
CREATE OR REPLACE FUNCTION public.trg_write_admin_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_target_id text;
  v_action text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_target_id := COALESCE(to_jsonb(NEW)->>'id', to_jsonb(NEW)->>'code', to_jsonb(NEW)->>'key');
    v_action := TG_TABLE_NAME || '.insert';
    PERFORM public.record_admin_audit_event(v_action, TG_TABLE_NAME, v_target_id, NULL, to_jsonb(NEW), '');
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    v_target_id := COALESCE(to_jsonb(NEW)->>'id', to_jsonb(NEW)->>'code', to_jsonb(NEW)->>'key');
    v_action := TG_TABLE_NAME || '.update';
    PERFORM public.record_admin_audit_event(v_action, TG_TABLE_NAME, v_target_id, to_jsonb(OLD), to_jsonb(NEW), '');
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    v_target_id := COALESCE(to_jsonb(OLD)->>'id', to_jsonb(OLD)->>'code', to_jsonb(OLD)->>'key');
    v_action := TG_TABLE_NAME || '.delete';
    PERFORM public.record_admin_audit_event(v_action, TG_TABLE_NAME, v_target_id, to_jsonb(OLD), NULL, '');
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_write_admin_audit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_app_sections ON public.app_sections;
CREATE TRIGGER trg_audit_app_sections
  AFTER INSERT OR UPDATE OR DELETE ON public.app_sections
  FOR EACH ROW EXECUTE FUNCTION public.trg_write_admin_audit();

DROP TRIGGER IF EXISTS trg_audit_feature_flags ON public.feature_flags;
CREATE TRIGGER trg_audit_feature_flags
  AFTER INSERT OR UPDATE OR DELETE ON public.feature_flags
  FOR EACH ROW EXECUTE FUNCTION public.trg_write_admin_audit();

DROP TRIGGER IF EXISTS trg_audit_ura ON public.user_role_assignments;
CREATE TRIGGER trg_audit_ura
  AFTER INSERT OR UPDATE OR DELETE ON public.user_role_assignments
  FOR EACH ROW EXECUTE FUNCTION public.trg_write_admin_audit();

DROP TRIGGER IF EXISTS trg_audit_reports_status ON public.reports;
CREATE TRIGGER trg_audit_reports_status
  AFTER UPDATE OF status, reviewed_by, admin_notes ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.trg_write_admin_audit();

DROP TRIGGER IF EXISTS trg_audit_support_status ON public.support_messages;
CREATE TRIGGER trg_audit_support_status
  AFTER UPDATE OF status, priority, assigned_admin_id, admin_reply ON public.support_messages
  FOR EACH ROW EXECUTE FUNCTION public.trg_write_admin_audit();

-- ----------------------------------------------------------------------------
-- 4. Moderation Freeze RPC (Permitted only for users.moderate / service_role)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.moderate_freeze_conversation(
  p_conversation_id uuid,
  p_reason text DEFAULT 'moderation'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_updated integer := 0;
BEGIN
  IF NOT public.has_permission('users.moderate') THEN
    RAISE EXCEPTION 'permission_denied_users_moderate';
  END IF;
  IF p_conversation_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.conversations
  SET
    is_frozen = true,
    frozen_reason = CASE
      WHEN p_reason IN ('participant_deleted', 'blocked', 'moderation') THEN p_reason
      ELSE 'moderation'
    END,
    frozen_at = COALESCE(frozen_at, timezone('utc', now()))
  WHERE id = p_conversation_id
    AND is_frozen = false;

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated > 0 THEN
    PERFORM public.record_admin_audit_event(
      'conversation.freeze',
      'conversations',
      p_conversation_id::text,
      NULL,
      jsonb_build_object('frozen_reason', COALESCE(p_reason, 'moderation')),
      COALESCE(p_reason, 'moderation')
    );
  END IF;

  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.moderate_freeze_conversation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moderate_freeze_conversation(uuid, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. Deferred Cross-Phase Foreign Keys (Safe Idempotent Guards)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_app_config_entries_updated_by'
  ) THEN
    ALTER TABLE public.app_config_entries
      ADD CONSTRAINT fk_app_config_entries_updated_by
      FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_reports_reviewed_by'
  ) THEN
    ALTER TABLE public.reports
      ADD CONSTRAINT fk_reports_reviewed_by
      FOREIGN KEY (reviewed_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_support_messages_assigned_admin'
  ) THEN
    ALTER TABLE public.support_messages
      ADD CONSTRAINT fk_support_messages_assigned_admin
      FOREIGN KEY (assigned_admin_id) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Default-Deny Security on P3 Tables
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.admin_roles,
  public.role_permissions,
  public.admin_role_permissions,
  public.user_role_assignments,
  public.admin_audit_logs
FROM PUBLIC, anon, authenticated;

ALTER TABLE public.admin_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_role_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

GRANT ALL ON TABLE
  public.admin_roles,
  public.role_permissions,
  public.admin_role_permissions,
  public.user_role_assignments,
  public.admin_audit_logs
TO service_role;

GRANT SELECT ON TABLE
  public.admin_roles,
  public.role_permissions,
  public.admin_role_permissions,
  public.user_role_assignments,
  public.admin_audit_logs
TO authenticated;

GRANT INSERT, UPDATE ON TABLE public.user_role_assignments TO authenticated;

-- RBAC policies (strictly gated by has_permission)
DROP POLICY IF EXISTS admin_roles_read_staff ON public.admin_roles;
CREATE POLICY admin_roles_read_staff
  ON public.admin_roles FOR SELECT TO authenticated
  USING (public.has_permission('rbac.manage') OR public.has_permission('audit.read'));

DROP POLICY IF EXISTS role_permissions_read_staff ON public.role_permissions;
CREATE POLICY role_permissions_read_staff
  ON public.role_permissions FOR SELECT TO authenticated
  USING (public.has_permission('rbac.manage'));

DROP POLICY IF EXISTS arp_read_staff ON public.admin_role_permissions;
CREATE POLICY arp_read_staff
  ON public.admin_role_permissions FOR SELECT TO authenticated
  USING (public.has_permission('rbac.manage'));

DROP POLICY IF EXISTS ura_select_self_or_manager ON public.user_role_assignments;
CREATE POLICY ura_select_self_or_manager
  ON public.user_role_assignments FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.has_permission('rbac.manage'));

DROP POLICY IF EXISTS ura_manage_insert ON public.user_role_assignments;
CREATE POLICY ura_manage_insert
  ON public.user_role_assignments FOR INSERT TO authenticated
  WITH CHECK (public.has_permission('rbac.manage') AND user_id <> auth.uid());

DROP POLICY IF EXISTS ura_manage_update ON public.user_role_assignments;
CREATE POLICY ura_manage_update
  ON public.user_role_assignments FOR UPDATE TO authenticated
  USING (public.has_permission('rbac.manage') AND user_id <> auth.uid())
  WITH CHECK (public.has_permission('rbac.manage') AND user_id <> auth.uid());

DROP POLICY IF EXISTS aal_read_auditor ON public.admin_audit_logs;
CREATE POLICY aal_read_auditor
  ON public.admin_audit_logs FOR SELECT TO authenticated
  USING (public.has_permission('audit.read'));

-- ----------------------------------------------------------------------------
-- 7. Attach RBAC Policies onto P1 & P2 Tables
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON TABLE public.app_config_entries TO authenticated;
GRANT SELECT ON TABLE public.app_config_versions TO authenticated;
GRANT UPDATE ON TABLE public.app_sections TO authenticated;
GRANT UPDATE ON TABLE public.feature_flags TO authenticated;
GRANT UPDATE ON TABLE public.reports TO authenticated;
GRANT UPDATE ON TABLE public.support_messages TO authenticated;

-- P1 config & versioning (admin-only writes & non-public reads)
DROP POLICY IF EXISTS app_config_entries_admin_read ON public.app_config_entries;
CREATE POLICY app_config_entries_admin_read
  ON public.app_config_entries FOR SELECT TO authenticated
  USING (public.has_permission('config.read') OR public.has_permission('config.write'));

DROP POLICY IF EXISTS app_config_entries_admin_insert ON public.app_config_entries;
CREATE POLICY app_config_entries_admin_insert
  ON public.app_config_entries FOR INSERT TO authenticated
  WITH CHECK (public.has_permission('config.write'));

DROP POLICY IF EXISTS app_config_entries_admin_update ON public.app_config_entries;
CREATE POLICY app_config_entries_admin_update
  ON public.app_config_entries FOR UPDATE TO authenticated
  USING (public.has_permission('config.write'))
  WITH CHECK (public.has_permission('config.write'));

DROP POLICY IF EXISTS app_config_versions_admin_read ON public.app_config_versions;
CREATE POLICY app_config_versions_admin_read
  ON public.app_config_versions FOR SELECT TO authenticated
  USING (public.has_permission('config.read') OR public.has_permission('audit.read'));

DROP POLICY IF EXISTS app_sections_admin_update ON public.app_sections;
CREATE POLICY app_sections_admin_update
  ON public.app_sections FOR UPDATE TO authenticated
  USING (public.has_permission('sections.write'))
  WITH CHECK (public.has_permission('sections.write'));

DROP POLICY IF EXISTS feature_flags_admin_update ON public.feature_flags;
CREATE POLICY feature_flags_admin_update
  ON public.feature_flags FOR UPDATE TO authenticated
  USING (public.has_permission('flags.write'))
  WITH CHECK (public.has_permission('flags.write'));

-- P2 moderation & support (staff read/update only with explicit permission)
DROP POLICY IF EXISTS reports_staff_select ON public.reports;
CREATE POLICY reports_staff_select
  ON public.reports FOR SELECT TO authenticated
  USING (public.has_permission('reports.read') OR public.has_permission('reports.manage'));

DROP POLICY IF EXISTS reports_staff_update ON public.reports;
CREATE POLICY reports_staff_update
  ON public.reports FOR UPDATE TO authenticated
  USING (public.has_permission('reports.manage'))
  WITH CHECK (public.has_permission('reports.manage'));

DROP POLICY IF EXISTS support_staff_select ON public.support_messages;
CREATE POLICY support_staff_select
  ON public.support_messages FOR SELECT TO authenticated
  USING (public.has_permission('support.read') OR public.has_permission('support.manage'));

DROP POLICY IF EXISTS support_staff_update ON public.support_messages;
CREATE POLICY support_staff_update
  ON public.support_messages FOR UPDATE TO authenticated
  USING (public.has_permission('support.manage'))
  WITH CHECK (public.has_permission('support.manage'));

-- ----------------------------------------------------------------------------
-- 8. Seed Initial Roles & Permissions (Idempotent; ZERO auto-assigned users!)
-- ----------------------------------------------------------------------------
INSERT INTO public.admin_roles (code, name_ar, name_en, description)
VALUES
  ('super_admin',   'مدير عام',      'Super Admin',   'Full system governance including RBAC management'),
  ('admin',         'مدير',          'Admin',         'Configuration, sections, flags, reports, and support management'),
  ('moderator',     'مشرف محتوى',    'Moderator',     'Review and resolve user/content reports and freeze abusive chats'),
  ('support_agent', 'دعم فني',       'Support Agent', 'Read and reply to customer support tickets'),
  ('analyst',       'مراجع بيانات',  'Analyst',       'Read-only access to configuration versions and audit logs')
ON CONFLICT (code) DO UPDATE SET
  name_ar = EXCLUDED.name_ar,
  name_en = EXCLUDED.name_en,
  description = EXCLUDED.description;

INSERT INTO public.role_permissions (code, description)
VALUES
  ('config.read',    'Read non-public app configuration entries and version history'),
  ('config.write',   'Create or update app configuration entries'),
  ('sections.write', 'Manage app section visibility and status'),
  ('flags.write',    'Toggle feature flags and rollout percentages'),
  ('options.write',  'Manage reference data lookup tables'),
  ('reports.read',   'View submitted moderation reports'),
  ('reports.manage', 'Update status and notes on moderation reports'),
  ('support.read',   'View submitted support tickets'),
  ('support.manage', 'Reply to and update status on support tickets'),
  ('users.moderate', 'Freeze conversations or moderate abusive accounts'),
  ('audit.read',     'Read immutable admin audit logs'),
  ('rbac.manage',    'Assign and revoke administrative roles')
ON CONFLICT (code) DO UPDATE SET
  description = EXCLUDED.description;

-- Map permissions to roles
INSERT INTO public.admin_role_permissions (role_id, permission_id)
SELECT ar.id, rp.id
FROM public.admin_roles ar
JOIN public.role_permissions rp ON (
  ar.code = 'super_admin'
  OR (ar.code = 'admin' AND rp.code <> 'rbac.manage')
  OR (ar.code = 'moderator' AND rp.code IN ('reports.read', 'reports.manage', 'users.moderate'))
  OR (ar.code = 'support_agent' AND rp.code IN ('support.read', 'support.manage'))
  OR (ar.code = 'analyst' AND rp.code IN ('config.read', 'audit.read', 'reports.read', 'support.read'))
)
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Record schema phase
INSERT INTO public.schema_metadata (key, value, description)
VALUES ('p3_rbac_version', '"1.0.0"'::jsonb, 'P3 RBAC, security hardening, and immutable audit log')
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  description = EXCLUDED.description;

COMMIT;
