-- ============================================================================
-- Meow Clean-Start Rebuild — P1 Foundation Schema
-- Target Project (reference only, NOT executed automatically):
--   name: meow-staging
--   ref:  xpqddjbccaqqygrmhkme
--   url:  https://xpqddjbccaqqygrmhkme.supabase.co
--
-- Scope:
--   1. Schema versioning metadata (schema_metadata)
--   2. Dynamic App Sections (app_sections)
--   3. Feature Flags (feature_flags)
--   4. Non-secret App Configuration & immutable version history
--      (app_config_entries, app_config_versions)
--   5. Reference / Lookup Data matching the existing Meow Frontend:
--      - pet_species
--      - pet_breeds
--      - pet_colors (matching src/state.ts getColorFamilies)
--      - pet_personality_traits
--      - health_statuses
--      - vaccination_statuses
--      - geo_locations (supports country -> governorate -> markaz -> city -> village)
--      - report_reasons
--      - support_categories
--   6. Strict Default-Deny RLS & safe read-only RPC (get_public_app_config)
--
-- Security Model (P1):
--   - All write operations (INSERT/UPDATE/DELETE) are restricted to service_role.
--   - RBAC write policies (admin_roles / role_permissions / user_role_assignments)
--     will be attached in P2/P3 once identity and RBAC tables exist.
--   - No secrets, API keys, passwords, or private tokens may be stored in
--     app_config_entries (enforced via CHECK constraint).
--   - No user email column is added here; auth.users / user_private_details (P2)
--     remain the authoritative source for user emails.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. Extensions & Shared Utility Trigger Functions
-- ----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION public.set_p1_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := timezone('utc', now());
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_p1_updated_at() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.set_p1_updated_at() IS
  'Maintains UTC updated_at timestamps on P1 foundation tables.';

-- ----------------------------------------------------------------------------
-- 1. Schema Metadata (Clean-Start Migration Tracking)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.schema_metadata (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  description text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT schema_metadata_key_format_chk CHECK (key ~ '^[a-z0-9][a-z0-9._-]{1,79}$')
);

COMMENT ON TABLE public.schema_metadata IS
  'Tracks clean-start backend foundation versions and non-secret environment metadata. service_role only.';

DROP TRIGGER IF EXISTS trg_schema_metadata_updated_at ON public.schema_metadata;
CREATE TRIGGER trg_schema_metadata_updated_at
  BEFORE UPDATE ON public.schema_metadata
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

-- ----------------------------------------------------------------------------
-- 2. App Sections
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  name_ar text NOT NULL,
  name_en text NOT NULL,
  description_ar text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'disabled',
  route_key text NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_visible_in_nav boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT app_sections_code_key UNIQUE (code),
  CONSTRAINT app_sections_code_format_chk CHECK (code ~ '^[a-z][a-z0-9_]{1,49}$'),
  CONSTRAINT app_sections_status_chk CHECK (status IN ('active', 'coming_soon', 'disabled', 'maintenance')),
  CONSTRAINT app_sections_sort_order_chk CHECK (sort_order >= 0),
  CONSTRAINT app_sections_metadata_obj_chk CHECK (jsonb_typeof(metadata) = 'object'),
  CONSTRAINT app_sections_nav_visibility_chk CHECK (
    is_visible_in_nav = false OR status IN ('active', 'coming_soon')
  )
);

CREATE INDEX IF NOT EXISTS idx_app_sections_status_sort
  ON public.app_sections (status, sort_order ASC);

COMMENT ON TABLE public.app_sections IS
  'Registry of current and future Meow app sections. Only mating, adoption, and chat are active in P1; clinics, store, and rescue are coming_soon.';

DROP TRIGGER IF EXISTS trg_app_sections_updated_at ON public.app_sections;
CREATE TRIGGER trg_app_sections_updated_at
  BEFORE UPDATE ON public.app_sections
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Feature Flags
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feature_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  description text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT false,
  rollout_percent integer NOT NULL DEFAULT 0,
  target_platforms text[] NOT NULL DEFAULT ARRAY['web', 'android']::text[],
  starts_at timestamptz NULL,
  ends_at timestamptz NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT feature_flags_key_key UNIQUE (key),
  CONSTRAINT feature_flags_key_format_chk CHECK (key ~ '^[a-z][a-z0-9_]{1,79}$'),
  CONSTRAINT feature_flags_rollout_pct_chk CHECK (rollout_percent BETWEEN 0 AND 100),
  CONSTRAINT feature_flags_platforms_chk CHECK (
    cardinality(target_platforms) >= 1
    AND target_platforms <@ ARRAY['web', 'android', 'ios']::text[]
  ),
  CONSTRAINT feature_flags_window_chk CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at),
  CONSTRAINT feature_flags_metadata_obj_chk CHECK (jsonb_typeof(metadata) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_feature_flags_enabled_key
  ON public.feature_flags (enabled, key);

COMMENT ON TABLE public.feature_flags IS
  'Non-secret feature rollout flags. All deferred/future flags default to false in P1.';

DROP TRIGGER IF EXISTS trg_feature_flags_updated_at ON public.feature_flags;
CREATE TRIGGER trg_feature_flags_updated_at
  BEFORE UPDATE ON public.feature_flags
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

-- ----------------------------------------------------------------------------
-- 4. App Configuration & Immutable Version History
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_config_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  namespace text NOT NULL,
  key text NOT NULL,
  value jsonb NOT NULL,
  value_type text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_public boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  effective_from timestamptz NULL,
  effective_until timestamptz NULL,
  -- Nullable without FK until P2 introduces public.profiles (or auth linkage policy).
  updated_by uuid NULL,
  change_reason text NOT NULL DEFAULT 'initial seed',
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT app_config_entries_ns_key UNIQUE (namespace, key),
  CONSTRAINT app_config_namespace_chk CHECK (namespace ~ '^[a-z][a-z0-9_]{1,49}$'),
  CONSTRAINT app_config_key_chk CHECK (key ~ '^[a-z][a-z0-9_]{1,79}$'),
  CONSTRAINT app_config_value_type_chk CHECK (value_type IN ('string', 'number', 'boolean', 'json')),
  CONSTRAINT app_config_value_matches_type_chk CHECK (
    (value_type = 'string'  AND jsonb_typeof(value) = 'string')  OR
    (value_type = 'number'  AND jsonb_typeof(value) = 'number')  OR
    (value_type = 'boolean' AND jsonb_typeof(value) = 'boolean') OR
    (value_type = 'json'    AND jsonb_typeof(value) IN ('object', 'array'))
  ),
  CONSTRAINT app_config_no_secret_keys_chk CHECK (
    key !~* '(secret|password|passwd|private_key|api_key|service_role|access_token|refresh_token|webhook_key)'
  ),
  CONSTRAINT app_config_version_positive_chk CHECK (version >= 1),
  CONSTRAINT app_config_window_chk CHECK (
    effective_until IS NULL OR effective_from IS NULL OR effective_until > effective_from
  )
);

CREATE INDEX IF NOT EXISTS idx_app_config_public_ns
  ON public.app_config_entries (is_public, namespace, key);

COMMENT ON TABLE public.app_config_entries IS
  'Non-secret, versioned app configuration entries. Secret-like key names are blocked by CHECK constraint. Writes are service_role only in P1 (RBAC config.write attaches in P3).';

CREATE TABLE IF NOT EXISTS public.app_config_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  config_entry_id uuid NOT NULL REFERENCES public.app_config_entries(id) ON DELETE RESTRICT,
  namespace text NOT NULL,
  key text NOT NULL,
  version integer NOT NULL,
  change_action text NOT NULL,
  old_value jsonb NULL,
  new_value jsonb NOT NULL,
  value_type text NOT NULL,
  is_public boolean NOT NULL,
  effective_from timestamptz NULL,
  effective_until timestamptz NULL,
  changed_by uuid NULL,
  change_reason text NOT NULL DEFAULT '',
  changed_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT app_config_versions_entry_version_key UNIQUE (config_entry_id, version),
  CONSTRAINT app_config_versions_action_chk CHECK (change_action IN ('insert', 'update')),
  CONSTRAINT app_config_versions_version_positive_chk CHECK (version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_app_config_versions_lookup
  ON public.app_config_versions (namespace, key, version DESC);

CREATE INDEX IF NOT EXISTS idx_app_config_versions_changed_at
  ON public.app_config_versions (changed_at DESC);

COMMENT ON TABLE public.app_config_versions IS
  'Append-only immutable version history for app_config_entries. service_role read only in P1.';

CREATE OR REPLACE FUNCTION public.prepare_app_config_entry_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.version := 1;
    NEW.updated_at := timezone('utc', now());
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.value IS DISTINCT FROM OLD.value
       OR NEW.value_type IS DISTINCT FROM OLD.value_type
       OR NEW.is_public IS DISTINCT FROM OLD.is_public
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
       OR NEW.effective_until IS DISTINCT FROM OLD.effective_until THEN
      NEW.version := OLD.version + 1;
    ELSE
      NEW.version := OLD.version;
    END IF;
    NEW.updated_at := timezone('utc', now());
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prepare_app_config_entry_version() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.append_app_config_version_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.app_config_versions (
      config_entry_id,
      namespace,
      key,
      version,
      change_action,
      old_value,
      new_value,
      value_type,
      is_public,
      effective_from,
      effective_until,
      changed_by,
      change_reason
    )
    VALUES (
      NEW.id,
      NEW.namespace,
      NEW.key,
      NEW.version,
      'insert',
      NULL,
      NEW.value,
      NEW.value_type,
      NEW.is_public,
      NEW.effective_from,
      NEW.effective_until,
      NEW.updated_by,
      COALESCE(NULLIF(btrim(NEW.change_reason), ''), 'initial insert')
    );
  ELSIF TG_OP = 'UPDATE' AND NEW.version > OLD.version THEN
    INSERT INTO public.app_config_versions (
      config_entry_id,
      namespace,
      key,
      version,
      change_action,
      old_value,
      new_value,
      value_type,
      is_public,
      effective_from,
      effective_until,
      changed_by,
      change_reason
    )
    VALUES (
      NEW.id,
      NEW.namespace,
      NEW.key,
      NEW.version,
      'update',
      OLD.value,
      NEW.value,
      NEW.value_type,
      NEW.is_public,
      NEW.effective_from,
      NEW.effective_until,
      NEW.updated_by,
      COALESCE(NULLIF(btrim(NEW.change_reason), ''), 'config update')
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.append_app_config_version_row() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prevent_app_config_versions_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'app_config_versions is append-only; % is not permitted', TG_OP;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_app_config_versions_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_app_config_entries_prepare ON public.app_config_entries;
CREATE TRIGGER trg_app_config_entries_prepare
  BEFORE INSERT OR UPDATE ON public.app_config_entries
  FOR EACH ROW EXECUTE FUNCTION public.prepare_app_config_entry_version();

DROP TRIGGER IF EXISTS trg_app_config_entries_audit ON public.app_config_entries;
CREATE TRIGGER trg_app_config_entries_audit
  AFTER INSERT OR UPDATE ON public.app_config_entries
  FOR EACH ROW EXECUTE FUNCTION public.append_app_config_version_row();

DROP TRIGGER IF EXISTS trg_app_config_versions_immutable ON public.app_config_versions;
CREATE TRIGGER trg_app_config_versions_immutable
  BEFORE UPDATE OR DELETE ON public.app_config_versions
  FOR EACH ROW EXECUTE FUNCTION public.prevent_app_config_versions_mutation();

-- ----------------------------------------------------------------------------
-- 5. Reference Data: Pet Species
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pet_species (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  label_ar text NOT NULL,
  label_en text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT pet_species_code_key UNIQUE (code),
  CONSTRAINT pet_species_code_chk CHECK (code ~ '^[a-z][a-z0-9_]{1,29}$'),
  CONSTRAINT pet_species_sort_order_chk CHECK (sort_order >= 0)
);

CREATE INDEX IF NOT EXISTS idx_pet_species_active_sort
  ON public.pet_species (is_active, sort_order ASC);

COMMENT ON TABLE public.pet_species IS
  'Supported pet species matching src/types.ts PetType (cat, dog).';

DROP TRIGGER IF EXISTS trg_pet_species_updated_at ON public.pet_species;
CREATE TRIGGER trg_pet_species_updated_at
  BEFORE UPDATE ON public.pet_species
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Reference Data: Pet Breeds
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pet_breeds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  species_id uuid NOT NULL REFERENCES public.pet_species(id) ON DELETE RESTRICT,
  code text NOT NULL,
  label_ar text NOT NULL,
  label_en text NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT pet_breeds_species_code_key UNIQUE (species_id, code),
  CONSTRAINT pet_breeds_species_label_ar_key UNIQUE (species_id, label_ar),
  CONSTRAINT pet_breeds_code_chk CHECK (code ~ '^[a-z][a-z0-9_]{1,59}$'),
  CONSTRAINT pet_breeds_sort_order_chk CHECK (sort_order >= 0)
);

CREATE INDEX IF NOT EXISTS idx_pet_breeds_species_active_sort
  ON public.pet_breeds (species_id, is_active, sort_order ASC);

COMMENT ON TABLE public.pet_breeds IS
  'Pet breeds matching CAT_BREEDS (27) and DOG_BREEDS (26) from src/data/egyptLocations.ts.';

DROP TRIGGER IF EXISTS trg_pet_breeds_updated_at ON public.pet_breeds;
CREATE TRIGGER trg_pet_breeds_updated_at
  BEFORE UPDATE ON public.pet_breeds
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

-- ----------------------------------------------------------------------------
-- 7. Reference Data: Pet Color Families
-- ----------------------------------------------------------------------------
-- Note: Current UI uses a free-text coat color input (AddPetModal.ts / FilterModal.ts).
-- This table codifies the 6 canonical color families used by getColorFamilies()
-- in src/state.ts for compatibility scoring and future structured autocomplete.
CREATE TABLE IF NOT EXISTS public.pet_colors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  label_ar text NOT NULL,
  label_en text NOT NULL,
  match_keywords text[] NOT NULL DEFAULT ARRAY[]::text[],
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT pet_colors_code_key UNIQUE (code),
  CONSTRAINT pet_colors_code_chk CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT pet_colors_sort_order_chk CHECK (sort_order >= 0)
);

CREATE INDEX IF NOT EXISTS idx_pet_colors_active_sort
  ON public.pet_colors (is_active, sort_order ASC);

COMMENT ON TABLE public.pet_colors IS
  'Canonical coat color families matching getColorFamilies() in src/state.ts. Free-text color input remains preserved in UI.';

DROP TRIGGER IF EXISTS trg_pet_colors_updated_at ON public.pet_colors;
CREATE TRIGGER trg_pet_colors_updated_at
  BEFORE UPDATE ON public.pet_colors
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

-- ----------------------------------------------------------------------------
-- 8. Reference Data: Pet Personality Traits
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pet_personality_traits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  label_ar text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT pet_personality_traits_code_key UNIQUE (code),
  CONSTRAINT pet_personality_traits_label_ar_key UNIQUE (label_ar),
  CONSTRAINT pet_personality_traits_code_chk CHECK (code ~ '^[a-z][a-z0-9_]{1,49}$'),
  CONSTRAINT pet_personality_traits_sort_order_chk CHECK (sort_order >= 0)
);

CREATE INDEX IF NOT EXISTS idx_pet_personality_traits_active_sort
  ON public.pet_personality_traits (is_active, sort_order ASC);

COMMENT ON TABLE public.pet_personality_traits IS
  'Personality trait presets matching PERSONALITY_TRAITS (18) in src/ui/views/OnboardingView.ts.';

DROP TRIGGER IF EXISTS trg_pet_personality_traits_updated_at ON public.pet_personality_traits;
CREATE TRIGGER trg_pet_personality_traits_updated_at
  BEFORE UPDATE ON public.pet_personality_traits
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

-- ----------------------------------------------------------------------------
-- 9. Reference Data: Health & Vaccination Statuses
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.health_statuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  label_ar text NOT NULL,
  compat_bonus integer NOT NULL DEFAULT 0,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT health_statuses_code_key UNIQUE (code),
  CONSTRAINT health_statuses_label_ar_key UNIQUE (label_ar),
  CONSTRAINT health_statuses_code_chk CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT health_statuses_compat_bonus_chk CHECK (compat_bonus BETWEEN 0 AND 20),
  CONSTRAINT health_statuses_sort_order_chk CHECK (sort_order >= 0)
);

CREATE INDEX IF NOT EXISTS idx_health_statuses_active_sort
  ON public.health_statuses (is_active, sort_order ASC);

COMMENT ON TABLE public.health_statuses IS
  'Health status reference values matching src/types.ts and src/state.ts compatibility bonuses.';

DROP TRIGGER IF EXISTS trg_health_statuses_updated_at ON public.health_statuses;
CREATE TRIGGER trg_health_statuses_updated_at
  BEFORE UPDATE ON public.health_statuses
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

CREATE TABLE IF NOT EXISTS public.vaccination_statuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  label_ar text NOT NULL,
  compat_bonus integer NOT NULL DEFAULT 0,
  pair_compat_bonus integer NOT NULL DEFAULT 0,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT vaccination_statuses_code_key UNIQUE (code),
  CONSTRAINT vaccination_statuses_label_ar_key UNIQUE (label_ar),
  CONSTRAINT vaccination_statuses_code_chk CHECK (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT vaccination_statuses_bonus_chk CHECK (compat_bonus BETWEEN 0 AND 20 AND pair_compat_bonus BETWEEN 0 AND 20),
  CONSTRAINT vaccination_statuses_sort_order_chk CHECK (sort_order >= 0)
);

CREATE INDEX IF NOT EXISTS idx_vaccination_statuses_active_sort
  ON public.vaccination_statuses (is_active, sort_order ASC);

COMMENT ON TABLE public.vaccination_statuses IS
  'Vaccination status reference values matching VaccinationStatus in src/types.ts and compatibility bonuses in src/state.ts.';

DROP TRIGGER IF EXISTS trg_vaccination_statuses_updated_at ON public.vaccination_statuses;
CREATE TRIGGER trg_vaccination_statuses_updated_at
  BEFORE UPDATE ON public.vaccination_statuses
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

-- ----------------------------------------------------------------------------
-- 10. Reference Data: Egypt Geographic Hierarchy
-- ----------------------------------------------------------------------------
-- NOTE (Conflict vs Blueprint resolved):
--   src/data/egyptGeoData.ts includes root level 'country' (id: 'eg').
--   The Blueprint listed only ['governorate','markaz','city','village'].
--   We include 'country' so the 518-node hierarchy stays lossless and referentially intact.
CREATE TABLE IF NOT EXISTS public.geo_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  name_ar text NOT NULL,
  level text NOT NULL,
  parent_id uuid NULL REFERENCES public.geo_locations(id) ON DELETE RESTRICT,
  parent_code text NULL,
  governorate_code text NULL,
  lat double precision NULL,
  lng double precision NULL,
  aliases text[] NOT NULL DEFAULT ARRAY[]::text[],
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT geo_locations_code_key UNIQUE (code),
  CONSTRAINT geo_locations_code_chk CHECK (code ~ '^[a-z0-9][a-z0-9_-]{1,79}$'),
  CONSTRAINT geo_locations_level_chk CHECK (level IN ('country', 'governorate', 'markaz', 'city', 'village')),
  CONSTRAINT geo_locations_no_self_parent_chk CHECK (parent_id IS NULL OR parent_id <> id),
  CONSTRAINT geo_locations_root_parent_chk CHECK (
    (level = 'country' AND parent_id IS NULL AND parent_code IS NULL)
    OR (level <> 'country' AND parent_code IS NOT NULL)
  ),
  CONSTRAINT geo_locations_lat_chk CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  CONSTRAINT geo_locations_lng_chk CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
  CONSTRAINT geo_locations_sort_order_chk CHECK (sort_order >= 0)
);

CREATE INDEX IF NOT EXISTS idx_geo_locations_level_active
  ON public.geo_locations (level, is_active, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_geo_locations_parent_id
  ON public.geo_locations (parent_id);

CREATE INDEX IF NOT EXISTS idx_geo_locations_governorate_code
  ON public.geo_locations (governorate_code)
  WHERE governorate_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_geo_locations_aliases_gin
  ON public.geo_locations USING gin (aliases);

COMMENT ON TABLE public.geo_locations IS
  'Hierarchical Egypt geographic catalog matching INITIAL_EGYPT_GEO_NODES (518 nodes) in src/data/egyptGeoData.ts.';

CREATE OR REPLACE FUNCTION public.enforce_geo_location_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_curr uuid;
  v_depth integer := 0;
BEGIN
  IF NEW.parent_code IS NULL THEN
    NEW.parent_id := NULL;
  ELSIF TG_OP = 'INSERT' AND NEW.parent_id IS NULL THEN
    SELECT id INTO NEW.parent_id
    FROM public.geo_locations
    WHERE code = NEW.parent_code;
    IF NEW.parent_id IS NULL THEN
      RAISE EXCEPTION 'geo_locations parent_code % does not exist', NEW.parent_code;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND (NEW.parent_id IS NULL OR NEW.parent_code IS DISTINCT FROM OLD.parent_code) THEN
    SELECT id INTO NEW.parent_id
    FROM public.geo_locations
    WHERE code = NEW.parent_code;
    IF NEW.parent_id IS NULL THEN
      RAISE EXCEPTION 'geo_locations parent_code % does not exist', NEW.parent_code;
    END IF;
  END IF;

  IF NEW.parent_id IS NOT NULL THEN
    v_curr := NEW.parent_id;
    WHILE v_curr IS NOT NULL LOOP
      v_depth := v_depth + 1;
      IF v_curr = NEW.id THEN
        RAISE EXCEPTION 'geo_locations hierarchy cycle detected for code %', NEW.code;
      END IF;
      IF v_depth > 16 THEN
        RAISE EXCEPTION 'geo_locations hierarchy depth exceeded limit for code %', NEW.code;
      END IF;
      SELECT parent_id INTO v_curr
      FROM public.geo_locations
      WHERE id = v_curr;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_geo_location_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_geo_locations_integrity ON public.geo_locations;
CREATE TRIGGER trg_geo_locations_integrity
  BEFORE INSERT OR UPDATE ON public.geo_locations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_geo_location_integrity();

DROP TRIGGER IF EXISTS trg_geo_locations_updated_at ON public.geo_locations;
CREATE TRIGGER trg_geo_locations_updated_at
  BEFORE UPDATE ON public.geo_locations
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

-- ----------------------------------------------------------------------------
-- 11. Reference Data: Report Reasons & Support Categories
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.report_reasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  label_ar text NOT NULL,
  applicable_targets text[] NOT NULL DEFAULT ARRAY['pet', 'content', 'user']::text[],
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT report_reasons_code_key UNIQUE (code),
  CONSTRAINT report_reasons_code_chk CHECK (code ~ '^[a-z][a-z0-9_]{1,49}$'),
  CONSTRAINT report_reasons_targets_chk CHECK (
    cardinality(applicable_targets) >= 1
    AND applicable_targets <@ ARRAY['pet', 'chat', 'request', 'content', 'user', 'message']::text[]
  ),
  CONSTRAINT report_reasons_sort_order_chk CHECK (sort_order >= 0)
);

CREATE INDEX IF NOT EXISTS idx_report_reasons_active_sort
  ON public.report_reasons (is_active, sort_order ASC);

COMMENT ON TABLE public.report_reasons IS
  'Report reason lookup matching REPORT_REASONS (5) in src/ui/components/BlockMenu.ts.';

DROP TRIGGER IF EXISTS trg_report_reasons_updated_at ON public.report_reasons;
CREATE TRIGGER trg_report_reasons_updated_at
  BEFORE UPDATE ON public.report_reasons
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

CREATE TABLE IF NOT EXISTS public.support_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  label_ar text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT support_categories_code_key UNIQUE (code),
  CONSTRAINT support_categories_code_chk CHECK (code ~ '^[a-z][a-z0-9_]{1,49}$'),
  CONSTRAINT support_categories_sort_order_chk CHECK (sort_order >= 0)
);

CREATE INDEX IF NOT EXISTS idx_support_categories_active_sort
  ON public.support_categories (is_active, sort_order ASC);

COMMENT ON TABLE public.support_categories IS
  'Support contact category lookup matching SUBJECT_QUICK_CHIPS (5) in src/ui/views/ContactView.ts.';

DROP TRIGGER IF EXISTS trg_support_categories_updated_at ON public.support_categories;
CREATE TRIGGER trg_support_categories_updated_at
  BEFORE UPDATE ON public.support_categories
  FOR EACH ROW EXECUTE FUNCTION public.set_p1_updated_at();

-- ----------------------------------------------------------------------------
-- 12. Security: Default-Deny REVOKE + RLS + Explicit Read-Only Grants
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.schema_metadata,
  public.app_sections,
  public.feature_flags,
  public.app_config_entries,
  public.app_config_versions,
  public.pet_species,
  public.pet_breeds,
  public.pet_colors,
  public.pet_personality_traits,
  public.health_statuses,
  public.vaccination_statuses,
  public.geo_locations,
  public.report_reasons,
  public.support_categories
FROM PUBLIC, anon, authenticated;

-- Enable Row Level Security on ALL 14 tables
ALTER TABLE public.schema_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_config_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_config_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pet_species ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pet_breeds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pet_colors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pet_personality_traits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_statuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vaccination_statuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.geo_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_reasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_categories ENABLE ROW LEVEL SECURITY;

-- Service role full management (server-side / migrations / future Edge Functions)
GRANT ALL ON TABLE
  public.schema_metadata,
  public.app_sections,
  public.feature_flags,
  public.app_config_entries,
  public.app_config_versions,
  public.pet_species,
  public.pet_breeds,
  public.pet_colors,
  public.pet_personality_traits,
  public.health_statuses,
  public.vaccination_statuses,
  public.geo_locations,
  public.report_reasons,
  public.support_categories
TO service_role;

-- Explicit SELECT grants for clients (NO INSERT/UPDATE/DELETE granted!)
GRANT SELECT ON TABLE
  public.app_sections,
  public.feature_flags,
  public.app_config_entries,
  public.pet_species,
  public.pet_breeds,
  public.pet_colors,
  public.pet_personality_traits,
  public.health_statuses,
  public.vaccination_statuses,
  public.geo_locations,
  public.report_reasons,
  public.support_categories
TO anon, authenticated;

-- RLS Policies: Public Read-Only (Default-Deny on schema_metadata & app_config_versions)
DROP POLICY IF EXISTS app_sections_public_read ON public.app_sections;
CREATE POLICY app_sections_public_read
  ON public.app_sections
  FOR SELECT
  TO anon, authenticated
  USING (status IN ('active', 'coming_soon'));

DROP POLICY IF EXISTS feature_flags_public_read ON public.feature_flags;
CREATE POLICY feature_flags_public_read
  ON public.feature_flags
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS app_config_entries_public_read ON public.app_config_entries;
CREATE POLICY app_config_entries_public_read
  ON public.app_config_entries
  FOR SELECT
  TO anon, authenticated
  USING (
    is_public = true
    AND (effective_from IS NULL OR effective_from <= timezone('utc', now()))
    AND (effective_until IS NULL OR effective_until > timezone('utc', now()))
  );

DROP POLICY IF EXISTS pet_species_public_read ON public.pet_species;
CREATE POLICY pet_species_public_read
  ON public.pet_species
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS pet_breeds_public_read ON public.pet_breeds;
CREATE POLICY pet_breeds_public_read
  ON public.pet_breeds
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS pet_colors_public_read ON public.pet_colors;
CREATE POLICY pet_colors_public_read
  ON public.pet_colors
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS pet_personality_traits_public_read ON public.pet_personality_traits;
CREATE POLICY pet_personality_traits_public_read
  ON public.pet_personality_traits
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS health_statuses_public_read ON public.health_statuses;
CREATE POLICY health_statuses_public_read
  ON public.health_statuses
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS vaccination_statuses_public_read ON public.vaccination_statuses;
CREATE POLICY vaccination_statuses_public_read
  ON public.vaccination_statuses
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS geo_locations_public_read ON public.geo_locations;
CREATE POLICY geo_locations_public_read
  ON public.geo_locations
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS report_reasons_public_read ON public.report_reasons;
CREATE POLICY report_reasons_public_read
  ON public.report_reasons
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS support_categories_public_read ON public.support_categories;
CREATE POLICY support_categories_public_read
  ON public.support_categories
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

-- ----------------------------------------------------------------------------
-- 13. Read-Only Public Bootstrap RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_app_config()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'sections', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'code', s.code,
          'name_ar', s.name_ar,
          'name_en', s.name_en,
          'status', s.status,
          'route_key', s.route_key,
          'sort_order', s.sort_order,
          'is_visible_in_nav', s.is_visible_in_nav
        )
        ORDER BY s.sort_order ASC, s.code ASC
      )
      FROM public.app_sections s
      WHERE s.status IN ('active', 'coming_soon')
    ), '[]'::jsonb),
    'feature_flags', COALESCE((
      SELECT jsonb_object_agg(
        f.key,
        jsonb_build_object(
          'enabled', (
            f.enabled = true
            AND (f.starts_at IS NULL OR f.starts_at <= timezone('utc', now()))
            AND (f.ends_at IS NULL OR f.ends_at > timezone('utc', now()))
          ),
          'rollout_percent', f.rollout_percent,
          'target_platforms', to_jsonb(f.target_platforms)
        )
        ORDER BY f.key ASC
      )
      FROM public.feature_flags f
    ), '{}'::jsonb),
    'config', COALESCE((
      SELECT jsonb_object_agg(
        c.namespace || '.' || c.key,
        c.value
        ORDER BY c.namespace ASC, c.key ASC
      )
      FROM public.app_config_entries c
      WHERE c.is_public = true
        AND (c.effective_from IS NULL OR c.effective_from <= timezone('utc', now()))
        AND (c.effective_until IS NULL OR c.effective_until > timezone('utc', now()))
    ), '{}'::jsonb),
    'generated_at', timezone('utc', now())
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_app_config() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_app_config() TO anon, authenticated, service_role;

COMMENT ON FUNCTION public.get_public_app_config() IS
  'Returns active/coming_soon sections, feature flag states, and effective public non-secret configuration entries.';

COMMIT;
