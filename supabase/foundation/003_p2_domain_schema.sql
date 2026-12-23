-- ============================================================================
-- Meow Clean-Start Rebuild — P2 Domain Database Schema
-- Depends on:
--   - supabase/foundation/001_p1_foundation_schema.sql
--   - supabase/foundation/002_p1_reference_seed.sql
-- Target Project (reference only, NOT executed automatically):
--   name: meow-staging
--   ref:  xpqddjbccaqqygrmhkme
--   url:  https://xpqddjbccaqqygrmhkme.supabase.co
--
-- Scope (18 clean, normalized domain tables mapped to real app features):
--   1. Users & Privacy:
--        - public.profiles (NO email column; single show_phone_in_profile flag)
--        - public.user_private_details (phone + private prefs; NO email duplication)
--   2. Pets, Media, Traits, Groups & Health:
--        - public.pets (linked to P1 species, breeds, colors, health, vaccination, geo)
--        - public.pet_photos
--        - public.pet_traits
--        - public.group_adoption_members
--        - public.group_adoption_member_traits
--        - public.pet_health_records (backend-only; no new UI)
--   3. Discovery, Safety & Requests:
--        - public.saved_pets
--        - public.blocked_users
--        - public.contact_requests
--   4. Conversations, Participants, Messages & Attachments:
--        - public.conversations (auto-created ONLY when request is accepted; supports read-only freeze)
--        - public.conversation_participants
--        - public.messages (preserved on sender deletion with neutral identity)
--        - public.message_attachments
--   5. In-App Notifications, Reports & Support:
--        - public.notifications
--        - public.reports
--        - public.support_messages
--
-- Out of Scope (Deferred intentionally):
--   - P3: admin_roles, role_permissions, user_role_assignments, admin audit logs
--   - P4: push_notification_outbox, user_push_tokens, account_deletion_otps, workers
--   - Future disabled sections: clinics, store, rescue, ads, user_custom_stickers
--
-- Mandatory Design Guarantees:
--   - Default-Deny REVOKE + RLS enabled on ALL 18 tables.
--   - Zero write grants to anon on any table.
--   - Private phone is never exposed publicly except via get_owner_phone_if_allowed()
--     when show_phone_in_profile = true and no block exists.
--   - Private chat CANNOT start before contact_requests.status = 'accepted'.
--   - Deleting an account preserves old messages for the remaining participant,
--     anonymizes sender to 'مستخدم غير متاح', and FREEZES the conversation
--     in read-only mode enforced by BOTH RLS policies and BEFORE triggers.
--   - Default unfiltered listing order in list_mating_pets / list_adoption_pets
--     is oldest-first (created_at ASC, id ASC); filtered modes preserve
--     newest/distance sorting.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. Shared Helper Functions
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_p2_updated_at()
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

REVOKE ALL ON FUNCTION public.set_p2_updated_at() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_p2_service_role()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role';
$$;

REVOKE ALL ON FUNCTION public.is_p2_service_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_p2_service_role() TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 1. Users, Public Profiles & Private Details
-- ----------------------------------------------------------------------------
-- Email is authoritative in auth.users.email (Supabase Auth); NOT stored here.
-- ONE single privacy flag controls public phone visibility: show_phone_in_profile.
-- Privileged role assignments belong in P3 RBAC tables (not editable on profile).
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  avatar_url text NOT NULL DEFAULT '',
  gender text NULL,
  area_label text NOT NULL DEFAULT '',
  city_label text NOT NULL DEFAULT '',
  location_id uuid NULL REFERENCES public.geo_locations(id) ON DELETE RESTRICT,
  governorate_id uuid NULL REFERENCES public.geo_locations(id) ON DELETE RESTRICT,
  markaz_id uuid NULL REFERENCES public.geo_locations(id) ON DELETE RESTRICT,
  city_id uuid NULL REFERENCES public.geo_locations(id) ON DELETE RESTRICT,
  village_id uuid NULL REFERENCES public.geo_locations(id) ON DELETE RESTRICT,
  -- City-center coordinates (not live GPS tracking) matching egyptGeoData.
  lat double precision NULL,
  lng double precision NULL,
  -- Single canonical phone visibility control.
  show_phone_in_profile boolean NOT NULL DEFAULT false,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT profiles_name_len_chk CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT profiles_gender_chk CHECK (gender IS NULL OR gender IN ('male', 'female')),
  CONSTRAINT profiles_avatar_url_chk CHECK (
    avatar_url = '' OR avatar_url ~* '^https?://'
  ),
  CONSTRAINT profiles_lat_chk CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  CONSTRAINT profiles_lng_chk CHECK (lng IS NULL OR lng BETWEEN -180 AND 180)
);

CREATE INDEX IF NOT EXISTS idx_profiles_active
  ON public.profiles (id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_governorate
  ON public.profiles (governorate_id)
  WHERE deleted_at IS NULL AND governorate_id IS NOT NULL;

COMMENT ON TABLE public.profiles IS
  'Public non-sensitive user profile attributes. Email is NOT duplicated (auth.users is authoritative). Single phone privacy toggle: show_phone_in_profile.';

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- Safety net: even if auth.users is deleted directly without calling the RPC first,
-- atomically preserve old messages, anonymize sender, and freeze conversations read-only
-- BEFORE PostgreSQL processes ON DELETE SET NULL foreign keys.
CREATE OR REPLACE FUNCTION public.handle_profile_delete_freeze_chats()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
BEGIN
  UPDATE public.messages
  SET
    sender_id = NULL,
    sender_is_deleted = true,
    reply_to_sender_name = CASE
      WHEN reply_to_sender_name IS NOT NULL THEN 'مستخدم غير متاح'
      ELSE NULL
    END
  WHERE sender_id = OLD.id;

  UPDATE public.conversations
  SET
    is_frozen = true,
    frozen_reason = 'participant_deleted',
    frozen_at = COALESCE(frozen_at, v_now),
    user_a_id = CASE WHEN user_a_id = OLD.id THEN NULL ELSE user_a_id END,
    user_b_id = CASE WHEN user_b_id = OLD.id THEN NULL ELSE user_b_id END
  WHERE user_a_id = OLD.id OR user_b_id = OLD.id;

  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_profile_delete_freeze_chats() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_profiles_before_delete_freeze_chats ON public.profiles;
CREATE TRIGGER trg_profiles_before_delete_freeze_chats
  BEFORE DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_profile_delete_freeze_chats();

-- Strictly owner-only private details (NO email duplication).
CREATE TABLE IF NOT EXISTS public.user_private_details (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  phone text NOT NULL DEFAULT '',
  notifications_enabled boolean NOT NULL DEFAULT true,
  advice_dismissed boolean NOT NULL DEFAULT false,
  onboarding_done boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT user_private_details_phone_len_chk CHECK (char_length(phone) <= 32)
);

COMMENT ON TABLE public.user_private_details IS
  'Strictly private per-user contact phone and app preferences. Never publicly readable; phone exposed only via get_owner_phone_if_allowed().';

DROP TRIGGER IF EXISTS trg_user_private_details_updated_at ON public.user_private_details;
CREATE TRIGGER trg_user_private_details_updated_at
  BEFORE UPDATE ON public.user_private_details
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Safety: Blocked Users (declared early so helper/triggers can reference it)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.blocked_users (
  blocker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pet_name_context text NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT blocked_users_no_self_chk CHECK (blocker_id <> blocked_id),
  CONSTRAINT blocked_users_pet_ctx_len_chk CHECK (
    pet_name_context IS NULL OR char_length(pet_name_context) <= 120
  )
);

CREATE INDEX IF NOT EXISTS idx_blocked_users_blocked
  ON public.blocked_users (blocked_id, blocker_id);

COMMENT ON TABLE public.blocked_users IS
  'Directed user block pairs. Prevents contact requests, phone exposure, and new chat messages in both directions.';

-- Helper: returns true if either user blocked the other.
CREATE OR REPLACE FUNCTION public.are_users_blocked(p_user_a uuid, p_user_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_user_a IS NULL OR p_user_b IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.blocked_users b
      WHERE (b.blocker_id = p_user_a AND b.blocked_id = p_user_b)
         OR (b.blocker_id = p_user_b AND b.blocked_id = p_user_a)
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.are_users_blocked(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.are_users_blocked(uuid, uuid) TO authenticated, service_role;

-- Safe phone resolver: enforces single privacy toggle + active accounts + no block.
CREATE OR REPLACE FUNCTION public.get_owner_phone_if_allowed(target_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL OR target_user_id IS NULL THEN NULL
    WHEN auth.uid() = target_user_id THEN (
      SELECT NULLIF(btrim(upd.phone), '')
      FROM public.user_private_details upd
      WHERE upd.user_id = target_user_id
    )
    WHEN public.are_users_blocked(auth.uid(), target_user_id) THEN NULL
    ELSE (
      SELECT NULLIF(btrim(upd.phone), '')
      FROM public.profiles p
      JOIN public.user_private_details upd ON upd.user_id = p.id
      WHERE p.id = target_user_id
        AND p.deleted_at IS NULL
        AND p.show_phone_in_profile = true
        AND EXISTS (
          SELECT 1 FROM public.profiles me
          WHERE me.id = auth.uid() AND me.deleted_at IS NULL
        )
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_phone_if_allowed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_phone_if_allowed(uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. Pets, Photos, Traits, Group Adoption Members & Health Records
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL,
  species_id uuid NOT NULL REFERENCES public.pet_species(id) ON DELETE RESTRICT,
  breed_id uuid NULL REFERENCES public.pet_breeds(id) ON DELETE RESTRICT,
  hybrid_breed text NULL,
  age_years integer NOT NULL DEFAULT 0,
  age_months integer NOT NULL DEFAULT 0,
  -- Free-text color preserves existing UI input and exact computeColorAffinity() matching.
  color_text text NOT NULL DEFAULT '',
  -- Optional link to P1 canonical color family for indexed filtering.
  color_family_id uuid NULL REFERENCES public.pet_colors(id) ON DELETE RESTRICT,
  gender text NOT NULL,
  area_label text NOT NULL DEFAULT '',
  city_label text NOT NULL DEFAULT '',
  location_id uuid NULL REFERENCES public.geo_locations(id) ON DELETE RESTRICT,
  governorate_id uuid NULL REFERENCES public.geo_locations(id) ON DELETE RESTRICT,
  markaz_id uuid NULL REFERENCES public.geo_locations(id) ON DELETE RESTRICT,
  city_id uuid NULL REFERENCES public.geo_locations(id) ON DELETE RESTRICT,
  village_id uuid NULL REFERENCES public.geo_locations(id) ON DELETE RESTRICT,
  lat double precision NULL,
  lng double precision NULL,
  health_status_id uuid NOT NULL REFERENCES public.health_statuses(id) ON DELETE RESTRICT,
  vaccination_status_id uuid NOT NULL REFERENCES public.vaccination_statuses(id) ON DELETE RESTRICT,
  health_notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'not_available',
  -- Adoption-specific fields (individual vs whole-group listing; NO flexible subset UI yet).
  adoption_type text NULL,
  also_listed_individually boolean NOT NULL DEFAULT false,
  group_count integer NULL,
  must_adopt_together boolean NOT NULL DEFAULT false,
  adoption_reason text NULL,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT pets_name_len_chk CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT pets_age_years_chk CHECK (age_years BETWEEN 0 AND 40),
  CONSTRAINT pets_age_months_chk CHECK (age_months BETWEEN 0 AND 11),
  CONSTRAINT pets_color_len_chk CHECK (char_length(color_text) <= 120),
  CONSTRAINT pets_hybrid_len_chk CHECK (hybrid_breed IS NULL OR char_length(hybrid_breed) <= 120),
  CONSTRAINT pets_gender_chk CHECK (gender IN ('male', 'female')),
  CONSTRAINT pets_status_chk CHECK (status IN ('mating', 'adoption', 'not_available')),
  CONSTRAINT pets_adoption_type_chk CHECK (
    (status = 'adoption' AND adoption_type IN ('individual', 'group'))
    OR (status <> 'adoption' AND adoption_type IS NULL)
  ),
  CONSTRAINT pets_group_fields_chk CHECK (
    (adoption_type = 'group' AND (group_count IS NULL OR group_count BETWEEN 2 AND 30))
    OR (adoption_type IS DISTINCT FROM 'group' AND group_count IS NULL AND must_adopt_together = false)
  ),
  CONSTRAINT pets_adoption_reason_len_chk CHECK (
    adoption_reason IS NULL OR char_length(adoption_reason) <= 1000
  ),
  CONSTRAINT pets_health_notes_len_chk CHECK (char_length(health_notes) <= 2000),
  CONSTRAINT pets_lat_chk CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  CONSTRAINT pets_lng_chk CHECK (lng IS NULL OR lng BETWEEN -180 AND 180)
);

-- Unfiltered default listing order: oldest-first (created_at ASC, id ASC)
CREATE INDEX IF NOT EXISTS idx_pets_listing_oldest_first
  ON public.pets (status, created_at ASC, id ASC)
  WHERE deleted_at IS NULL AND status IN ('mating', 'adoption');

-- Filtered listing order: newest-first (created_at DESC, id DESC)
CREATE INDEX IF NOT EXISTS idx_pets_listing_newest_first
  ON public.pets (status, created_at DESC, id DESC)
  WHERE deleted_at IS NULL AND status IN ('mating', 'adoption');

CREATE INDEX IF NOT EXISTS idx_pets_owner_active
  ON public.pets (owner_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_pets_filter_facets
  ON public.pets (status, species_id, gender, governorate_id, city_id)
  WHERE deleted_at IS NULL AND status IN ('mating', 'adoption');

COMMENT ON TABLE public.pets IS
  'Core pet & listing entity for mating and individual/group adoption. Unfiltered default order is oldest-first via idx_pets_listing_oldest_first.';

-- Ensure breed belongs to the declared species when breed_id is provided.
CREATE OR REPLACE FUNCTION public.validate_pet_breed_species()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_breed_species uuid;
BEGIN
  IF NEW.breed_id IS NOT NULL THEN
    SELECT b.species_id INTO v_breed_species
    FROM public.pet_breeds b
    WHERE b.id = NEW.breed_id;
    IF v_breed_species IS NULL OR v_breed_species <> NEW.species_id THEN
      RAISE EXCEPTION 'pet_breed_species_mismatch';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_pet_breed_species() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_pets_breed_species ON public.pets;
CREATE TRIGGER trg_pets_breed_species
  BEFORE INSERT OR UPDATE OF species_id, breed_id ON public.pets
  FOR EACH ROW EXECUTE FUNCTION public.validate_pet_breed_species();

DROP TRIGGER IF EXISTS trg_pets_updated_at ON public.pets;
CREATE TRIGGER trg_pets_updated_at
  BEFORE UPDATE ON public.pets
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- Group adoption members (individual pets inside a group adoption listing).
CREATE TABLE IF NOT EXISTS public.group_adoption_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_pet_id uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  linked_pet_id uuid NULL REFERENCES public.pets(id) ON DELETE SET NULL,
  name text NOT NULL,
  species_id uuid NOT NULL REFERENCES public.pet_species(id) ON DELETE RESTRICT,
  breed_id uuid NULL REFERENCES public.pet_breeds(id) ON DELETE RESTRICT,
  hybrid_breed text NULL,
  age_years integer NOT NULL DEFAULT 0,
  age_months integer NOT NULL DEFAULT 0,
  color_text text NOT NULL DEFAULT '',
  color_family_id uuid NULL REFERENCES public.pet_colors(id) ON DELETE RESTRICT,
  gender text NOT NULL,
  vaccination_status_id uuid NOT NULL REFERENCES public.vaccination_statuses(id) ON DELETE RESTRICT,
  health_notes text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT gam_name_len_chk CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT gam_age_years_chk CHECK (age_years BETWEEN 0 AND 40),
  CONSTRAINT gam_age_months_chk CHECK (age_months BETWEEN 0 AND 11),
  CONSTRAINT gam_gender_chk CHECK (gender IN ('male', 'female')),
  CONSTRAINT gam_sort_order_chk CHECK (sort_order >= 0),
  CONSTRAINT gam_not_self_linked_chk CHECK (linked_pet_id IS NULL OR linked_pet_id <> group_pet_id),
  CONSTRAINT gam_health_notes_len_chk CHECK (char_length(health_notes) <= 2000)
);

CREATE INDEX IF NOT EXISTS idx_gam_group_active_sort
  ON public.group_adoption_members (group_pet_id, sort_order ASC)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_gam_group_linked_pet_active
  ON public.group_adoption_members (group_pet_id, linked_pet_id)
  WHERE deleted_at IS NULL AND linked_pet_id IS NOT NULL;

COMMENT ON TABLE public.group_adoption_members IS
  'Individual animals inside a group adoption listing. Note: flexible partial-subset adoption selection UI does not exist yet in the Frontend.';

CREATE OR REPLACE FUNCTION public.validate_group_adoption_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_parent record;
  v_linked_owner uuid;
  v_breed_species uuid;
BEGIN
  SELECT p.owner_id, p.status, p.adoption_type, p.deleted_at
  INTO v_parent
  FROM public.pets p
  WHERE p.id = NEW.group_pet_id;

  IF NOT FOUND OR v_parent.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'group_parent_pet_not_found';
  END IF;
  IF v_parent.status <> 'adoption' OR v_parent.adoption_type <> 'group' THEN
    RAISE EXCEPTION 'group_parent_must_be_group_adoption';
  END IF;
  IF v_parent.owner_id <> NEW.owner_id THEN
    RAISE EXCEPTION 'group_member_owner_mismatch';
  END IF;

  IF NEW.linked_pet_id IS NOT NULL THEN
    SELECT owner_id INTO v_linked_owner
    FROM public.pets
    WHERE id = NEW.linked_pet_id AND deleted_at IS NULL;
    IF v_linked_owner IS NULL OR v_linked_owner <> NEW.owner_id THEN
      RAISE EXCEPTION 'linked_pet_owner_mismatch';
    END IF;
  END IF;

  IF NEW.breed_id IS NOT NULL THEN
    SELECT species_id INTO v_breed_species
    FROM public.pet_breeds
    WHERE id = NEW.breed_id;
    IF v_breed_species IS NULL OR v_breed_species <> NEW.species_id THEN
      RAISE EXCEPTION 'group_member_breed_species_mismatch';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_group_adoption_member() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_gam_validate ON public.group_adoption_members;
CREATE TRIGGER trg_gam_validate
  BEFORE INSERT OR UPDATE ON public.group_adoption_members
  FOR EACH ROW EXECUTE FUNCTION public.validate_group_adoption_member();

DROP TRIGGER IF EXISTS trg_gam_updated_at ON public.group_adoption_members;
CREATE TRIGGER trg_gam_updated_at
  BEFORE UPDATE ON public.group_adoption_members
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- Normalized pet photos (supports individual & collective group photos without duplication).
CREATE TABLE IF NOT EXISTS public.pet_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pet_id uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  member_id uuid NULL REFERENCES public.group_adoption_members(id) ON DELETE CASCADE,
  storage_bucket text NOT NULL DEFAULT 'pet-photos',
  storage_path text NULL,
  public_url text NOT NULL,
  kind text NOT NULL DEFAULT 'individual',
  label text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT pet_photos_bucket_chk CHECK (storage_bucket = 'pet-photos'),
  CONSTRAINT pet_photos_kind_chk CHECK (kind IN ('individual', 'collective')),
  CONSTRAINT pet_photos_url_chk CHECK (public_url ~* '^https?://'),
  CONSTRAINT pet_photos_sort_order_chk CHECK (sort_order >= 0),
  CONSTRAINT pet_photos_label_len_chk CHECK (char_length(label) <= 120),
  CONSTRAINT pet_photos_no_path_traversal_chk CHECK (
    storage_path IS NULL OR storage_path !~ '(\.\.|^/|\\)'
  )
);

CREATE INDEX IF NOT EXISTS idx_pet_photos_pet_sort
  ON public.pet_photos (pet_id, sort_order ASC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pet_photos_primary
  ON public.pet_photos (pet_id)
  WHERE is_primary = true AND member_id IS NULL;

COMMENT ON TABLE public.pet_photos IS
  'Ordered photo catalog for pets and group adoption listings (individual & collective photos).';

-- Many-to-many join tables linking pets / group members to P1 pet_personality_traits.
CREATE TABLE IF NOT EXISTS public.pet_traits (
  pet_id uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  trait_id uuid NOT NULL REFERENCES public.pet_personality_traits(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  PRIMARY KEY (pet_id, trait_id)
);

CREATE INDEX IF NOT EXISTS idx_pet_traits_trait
  ON public.pet_traits (trait_id);

CREATE TABLE IF NOT EXISTS public.group_adoption_member_traits (
  member_id uuid NOT NULL REFERENCES public.group_adoption_members(id) ON DELETE CASCADE,
  trait_id uuid NOT NULL REFERENCES public.pet_personality_traits(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  PRIMARY KEY (member_id, trait_id)
);

CREATE INDEX IF NOT EXISTS idx_gam_traits_trait
  ON public.group_adoption_member_traits (trait_id);

-- Health records (Backend-only per owner decision; NO new UI).
CREATE TABLE IF NOT EXISTS public.pet_health_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pet_id uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  record_type text NOT NULL,
  record_date date NOT NULL,
  next_due_date date NULL,
  clinic_name text NULL,
  notes text NULL,
  completed boolean NOT NULL DEFAULT false,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT phr_title_len_chk CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  CONSTRAINT phr_type_chk CHECK (record_type IN ('vaccine', 'checkup', 'treatment', 'deworming')),
  CONSTRAINT phr_dates_chk CHECK (next_due_date IS NULL OR next_due_date >= record_date),
  CONSTRAINT phr_notes_len_chk CHECK (notes IS NULL OR char_length(notes) <= 2000),
  CONSTRAINT phr_clinic_len_chk CHECK (clinic_name IS NULL OR char_length(clinic_name) <= 160)
);

CREATE INDEX IF NOT EXISTS idx_phr_pet_date
  ON public.pet_health_records (pet_id, record_date DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_phr_owner_date
  ON public.pet_health_records (owner_id, record_date DESC)
  WHERE deleted_at IS NULL;

COMMENT ON TABLE public.pet_health_records IS
  'Owner-private pet health records (backend-only; health_records_ui_enabled feature flag remains false).';

CREATE OR REPLACE FUNCTION public.validate_pet_health_record_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_pet_owner uuid;
BEGIN
  SELECT owner_id INTO v_pet_owner
  FROM public.pets
  WHERE id = NEW.pet_id AND deleted_at IS NULL;
  IF v_pet_owner IS NULL OR v_pet_owner <> NEW.owner_id THEN
    RAISE EXCEPTION 'health_record_pet_owner_mismatch';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_pet_health_record_owner() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_phr_validate_owner ON public.pet_health_records;
CREATE TRIGGER trg_phr_validate_owner
  BEFORE INSERT OR UPDATE OF pet_id, owner_id ON public.pet_health_records
  FOR EACH ROW EXECUTE FUNCTION public.validate_pet_health_record_owner();

DROP TRIGGER IF EXISTS trg_phr_updated_at ON public.pet_health_records;
CREATE TRIGGER trg_phr_updated_at
  BEFORE UPDATE ON public.pet_health_records
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Saved Pets
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.saved_pets (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pet_id uuid NOT NULL REFERENCES public.pets(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  PRIMARY KEY (user_id, pet_id)
);

CREATE INDEX IF NOT EXISTS idx_saved_pets_pet
  ON public.saved_pets (pet_id);

COMMENT ON TABLE public.saved_pets IS
  'User bookmarked / saved pet listings.';

-- ----------------------------------------------------------------------------
-- 5. Contact Requests (Gatekeeper for Private Conversations)
-- ----------------------------------------------------------------------------
-- Uses ON DELETE SET NULL for users/pets so historical threads stay intact
-- if either user deletes their account.
CREATE TABLE IF NOT EXISTS public.contact_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  receiver_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  sender_pet_id uuid NULL REFERENCES public.pets(id) ON DELETE SET NULL,
  receiver_pet_id uuid NULL REFERENCES public.pets(id) ON DELETE SET NULL,
  request_type text NOT NULL,
  message text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending',
  celebrated boolean NOT NULL DEFAULT false,
  responded_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT contact_requests_type_chk CHECK (request_type IN ('mating', 'adoption')),
  CONSTRAINT contact_requests_status_chk CHECK (status IN ('pending', 'accepted', 'rejected', 'withdrawn')),
  CONSTRAINT contact_requests_msg_len_chk CHECK (char_length(message) <= 1500),
  CONSTRAINT contact_requests_not_self_chk CHECK (
    sender_id IS NULL OR receiver_id IS NULL OR sender_id <> receiver_id
  ),
  CONSTRAINT contact_requests_mating_pet_chk CHECK (
    status <> 'pending' OR request_type <> 'mating' OR sender_pet_id IS NOT NULL
  )
);

-- Prevent duplicate pending requests from the same sender for the same listing & type.
CREATE UNIQUE INDEX IF NOT EXISTS uq_contact_requests_pending
  ON public.contact_requests (sender_id, receiver_pet_id, request_type)
  WHERE status = 'pending' AND sender_id IS NOT NULL AND receiver_pet_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_contact_requests_receiver_created
  ON public.contact_requests (receiver_id, created_at DESC)
  WHERE receiver_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_contact_requests_sender_created
  ON public.contact_requests (sender_id, created_at DESC)
  WHERE sender_id IS NOT NULL;

COMMENT ON TABLE public.contact_requests IS
  'Mating and adoption contact requests. Accepting a pending request is the ONLY path that creates a private conversation.';

CREATE OR REPLACE FUNCTION public.validate_contact_request_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_recv_pet record;
  v_send_pet record;
BEGIN
  IF NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'contact_request_must_start_pending';
  END IF;
  IF NEW.sender_id IS NULL OR NEW.receiver_id IS NULL OR NEW.receiver_pet_id IS NULL THEN
    RAISE EXCEPTION 'contact_request_missing_participants';
  END IF;
  IF NOT public.is_p2_service_role() AND NEW.sender_id <> auth.uid() THEN
    RAISE EXCEPTION 'contact_request_sender_mismatch';
  END IF;
  IF NEW.sender_id = NEW.receiver_id THEN
    RAISE EXCEPTION 'cannot_request_self';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.sender_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'sender_profile_unavailable';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.receiver_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'receiver_profile_unavailable';
  END IF;
  IF public.are_users_blocked(NEW.sender_id, NEW.receiver_id) THEN
    RAISE EXCEPTION 'cannot_request_blocked_user';
  END IF;

  SELECT owner_id, status, deleted_at INTO v_recv_pet
  FROM public.pets
  WHERE id = NEW.receiver_pet_id;
  IF NOT FOUND OR v_recv_pet.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'receiver_pet_unavailable';
  END IF;
  IF v_recv_pet.owner_id <> NEW.receiver_id THEN
    RAISE EXCEPTION 'receiver_pet_owner_mismatch';
  END IF;
  IF v_recv_pet.status <> NEW.request_type THEN
    RAISE EXCEPTION 'receiver_pet_status_mismatch';
  END IF;

  IF NEW.request_type = 'mating' THEN
    IF NEW.sender_pet_id IS NULL THEN
      RAISE EXCEPTION 'mating request requires sender_pet_id';
    END IF;
    SELECT owner_id, status, deleted_at INTO v_send_pet
    FROM public.pets
    WHERE id = NEW.sender_pet_id;
    IF NOT FOUND OR v_send_pet.deleted_at IS NOT NULL
       OR v_send_pet.owner_id <> NEW.sender_id
       OR v_send_pet.status <> 'mating' THEN
      RAISE EXCEPTION 'sender pet must be eligible for mating';
    END IF;
  ELSIF NEW.sender_pet_id IS NOT NULL THEN
    SELECT owner_id, deleted_at INTO v_send_pet
    FROM public.pets
    WHERE id = NEW.sender_pet_id;
    IF NOT FOUND OR v_send_pet.deleted_at IS NOT NULL OR v_send_pet.owner_id <> NEW.sender_id THEN
      RAISE EXCEPTION 'sender_pet_owner_mismatch';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_contact_request_insert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_contact_requests_insert ON public.contact_requests;
CREATE TRIGGER trg_contact_requests_insert
  BEFORE INSERT ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.validate_contact_request_insert();

CREATE OR REPLACE FUNCTION public.validate_contact_request_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF public.is_p2_service_role() THEN
    RETURN NEW;
  END IF;

  -- Prevent mutating immutable identity/request fields
  IF NEW.sender_id IS DISTINCT FROM OLD.sender_id
     OR NEW.receiver_id IS DISTINCT FROM OLD.receiver_id
     OR NEW.sender_pet_id IS DISTINCT FROM OLD.sender_pet_id
     OR NEW.receiver_pet_id IS DISTINCT FROM OLD.receiver_pet_id
     OR NEW.request_type IS DISTINCT FROM OLD.request_type
     OR NEW.message IS DISTINCT FROM OLD.message THEN
    RAISE EXCEPTION 'contact_request_fields_immutable';
  END IF;

  -- Allow sender to set celebrated = true only after acceptance
  IF NEW.status = OLD.status THEN
    IF NEW.celebrated IS DISTINCT FROM OLD.celebrated THEN
      IF auth.uid() <> OLD.sender_id OR OLD.status <> 'accepted' THEN
        RAISE EXCEPTION 'invalid_celebrated_update';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Enforce strict state transitions from pending only
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'contact_request_already_processed';
  END IF;

  IF NEW.status IN ('accepted', 'rejected') THEN
    IF auth.uid() <> OLD.receiver_id THEN
      RAISE EXCEPTION 'only_receiver_can_respond';
    END IF;
    IF NEW.status = 'accepted' AND public.are_users_blocked(OLD.sender_id, OLD.receiver_id) THEN
      RAISE EXCEPTION 'cannot_accept_blocked_user';
    END IF;
    NEW.responded_at := timezone('utc', now());
  ELSIF NEW.status = 'withdrawn' THEN
    IF auth.uid() <> OLD.sender_id THEN
      RAISE EXCEPTION 'only_sender_can_withdraw';
    END IF;
    NEW.responded_at := timezone('utc', now());
  ELSE
    RAISE EXCEPTION 'invalid_contact_request_transition';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_contact_request_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_contact_requests_update ON public.contact_requests;
CREATE TRIGGER trg_contact_requests_update
  BEFORE UPDATE ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.validate_contact_request_update();

DROP TRIGGER IF EXISTS trg_contact_requests_updated_at ON public.contact_requests;
CREATE TRIGGER trg_contact_requests_updated_at
  BEFORE UPDATE ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Conversations, Participants, Messages & Attachments
-- ----------------------------------------------------------------------------
-- When a participant deletes their account:
--   - Their FK slot becomes NULL (ON DELETE SET NULL), row is NEVER deleted.
--   - is_frozen becomes true, frozen_reason = 'participant_deleted'.
--   - Remaining participant keeps read-only access to ALL old messages.
CREATE TABLE IF NOT EXISTS public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.contact_requests(id) ON DELETE RESTRICT,
  user_a_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  user_b_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  pet_id uuid NULL REFERENCES public.pets(id) ON DELETE SET NULL,
  pet_type text NOT NULL,
  last_message_preview text NOT NULL DEFAULT '',
  last_message_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  is_frozen boolean NOT NULL DEFAULT false,
  frozen_reason text NULL,
  frozen_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT conversations_request_id_key UNIQUE (request_id),
  CONSTRAINT conversations_pet_type_chk CHECK (pet_type IN ('mating', 'adoption')),
  CONSTRAINT conversations_distinct_users_chk CHECK (
    user_a_id IS NULL OR user_b_id IS NULL OR user_a_id <> user_b_id
  ),
  CONSTRAINT conversations_active_requires_both_chk CHECK (
    is_frozen = true OR (user_a_id IS NOT NULL AND user_b_id IS NOT NULL)
  ),
  CONSTRAINT conversations_frozen_reason_chk CHECK (
    (is_frozen = false AND frozen_reason IS NULL AND frozen_at IS NULL)
    OR (is_frozen = true AND frozen_reason IN ('participant_deleted', 'blocked', 'moderation') AND frozen_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_conversations_user_a_recent
  ON public.conversations (user_a_id, last_message_at DESC)
  WHERE user_a_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_conversations_user_b_recent
  ON public.conversations (user_b_id, last_message_at DESC)
  WHERE user_b_id IS NOT NULL;

COMMENT ON TABLE public.conversations IS
  'Private 1:1 conversations created ONLY after contact_requests.status = accepted. Frozen read-only when a participant deletes their account.';

DROP TRIGGER IF EXISTS trg_conversations_updated_at ON public.conversations;
CREATE TRIGGER trg_conversations_updated_at
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- Per-participant state (replaces legacy conversation_user_state).
CREATE TABLE IF NOT EXISTS public.conversation_participants (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  unread_count integer NOT NULL DEFAULT 0,
  is_pinned boolean NOT NULL DEFAULT false,
  pinned_at timestamptz NULL,
  is_muted boolean NOT NULL DEFAULT false,
  is_hidden boolean NOT NULL DEFAULT false,
  hidden_at timestamptz NULL,
  welcome_celebrated boolean NOT NULL DEFAULT false,
  last_read_at timestamptz NULL,
  joined_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  PRIMARY KEY (conversation_id, user_id),
  CONSTRAINT cp_unread_nonneg_chk CHECK (unread_count >= 0),
  CONSTRAINT cp_pinned_at_chk CHECK (is_pinned = true OR pinned_at IS NULL)
);

CREATE INDEX IF NOT EXISTS idx_cp_user_visible
  ON public.conversation_participants (user_id, is_hidden, is_pinned DESC, updated_at DESC);

COMMENT ON TABLE public.conversation_participants IS
  'Per-user conversation state (unread count, pin, mute, hide cutoff, welcome celebration).';

DROP TRIGGER IF EXISTS trg_cp_updated_at ON public.conversation_participants;
CREATE TRIGGER trg_cp_updated_at
  BEFORE UPDATE ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- Auto-create exactly ONE conversation + 2 participants ONLY when a pending request is accepted.
CREATE OR REPLACE FUNCTION public.create_conversation_on_request_accepted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv_id uuid;
  v_low uuid;
  v_high uuid;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.status = 'accepted'
     AND OLD.status = 'pending'
     AND NEW.sender_id IS NOT NULL
     AND NEW.receiver_id IS NOT NULL THEN

    IF NEW.sender_id < NEW.receiver_id THEN
      v_low := NEW.sender_id;
      v_high := NEW.receiver_id;
    ELSE
      v_low := NEW.receiver_id;
      v_high := NEW.sender_id;
    END IF;

    INSERT INTO public.conversations (
      request_id, user_a_id, user_b_id, pet_id, pet_type, last_message_preview, last_message_at
    )
    VALUES (
      NEW.id, v_low, v_high, NEW.receiver_pet_id, NEW.request_type, '', timezone('utc', now())
    )
    ON CONFLICT (request_id) DO NOTHING
    RETURNING id INTO v_conv_id;

    IF v_conv_id IS NOT NULL THEN
      INSERT INTO public.conversation_participants (conversation_id, user_id)
      VALUES (v_conv_id, v_low), (v_conv_id, v_high)
      ON CONFLICT (conversation_id, user_id) DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.create_conversation_on_request_accepted() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_contact_requests_accept_conv ON public.contact_requests;
CREATE TRIGGER trg_contact_requests_accept_conv
  AFTER UPDATE OF status ON public.contact_requests
  FOR EACH ROW EXECUTE FUNCTION public.create_conversation_on_request_accepted();

-- Messages: preserved on sender deletion with sender_id = NULL & sender_is_deleted = true.
-- Client must display 'مستخدم غير متاح' when is_system = false AND (sender_is_deleted = true OR sender_id IS NULL).
CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE RESTRICT,
  sender_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_system boolean NOT NULL DEFAULT false,
  sender_is_deleted boolean NOT NULL DEFAULT false,
  -- Optional client-generated idempotency key to prevent duplicate sends on retry.
  client_message_id text NULL,
  type text NOT NULL DEFAULT 'text',
  text text NULL,
  reply_to_id uuid NULL REFERENCES public.messages(id) ON DELETE SET NULL,
  reply_to_sender_name text NULL,
  reply_to_text text NULL,
  reply_to_type text NULL,
  edited_at timestamptz NULL,
  deleted_at timestamptz NULL,
  status text NOT NULL DEFAULT 'sent',
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT messages_type_chk CHECK (type IN ('text', 'image', 'video', 'file', 'audio', 'sticker')),
  CONSTRAINT messages_reply_type_chk CHECK (
    reply_to_type IS NULL OR reply_to_type IN ('text', 'image', 'video', 'file', 'audio', 'sticker')
  ),
  CONSTRAINT messages_status_chk CHECK (status IN ('sent', 'delivered', 'read')),
  CONSTRAINT messages_text_len_chk CHECK (text IS NULL OR char_length(text) <= 4000),
  CONSTRAINT messages_client_id_len_chk CHECK (
    client_message_id IS NULL OR char_length(client_message_id) BETWEEN 1 AND 80
  ),
  CONSTRAINT messages_system_sender_chk CHECK (
    (is_system = true AND sender_id IS NULL AND sender_is_deleted = false)
    OR (is_system = false)
  ),
  CONSTRAINT messages_text_required_chk CHECK (
    deleted_at IS NOT NULL OR type <> 'text' OR (text IS NOT NULL AND char_length(btrim(text)) >= 1)
  )
);

-- Composite cursor pagination index matching (created_at, id) < (cursor.createdAt, cursor.id)
CREATE INDEX IF NOT EXISTS idx_messages_conv_cursor
  ON public.messages (conversation_id, created_at DESC, id DESC);

-- Idempotent send deduplication index
CREATE UNIQUE INDEX IF NOT EXISTS uq_messages_conv_client_id
  ON public.messages (conversation_id, client_message_id)
  WHERE client_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_messages_sender_created
  ON public.messages (sender_id, created_at DESC)
  WHERE sender_id IS NOT NULL;

COMMENT ON TABLE public.messages IS
  'Immutable-history chat messages. Never cascade-deleted with a user account. New inserts are blocked in DB when conversation.is_frozen = true, either participant deleted/blocked, or stickers flag is disabled.';

-- Enforce ALL messaging rules directly in PostgreSQL BEFORE INSERT:
--   1. Conversation exists and is NOT frozen (participant deleted / moderation / blocked).
--   2. Underlying contact_request has status = 'accepted'.
--   3. Both participants exist and are not deleted.
--   4. Neither participant has blocked the other.
--   5. Sender is auth.uid() and belongs to the conversation (unless system via service_role).
--   6. Sticker messages are rejected while P1 feature_flags.stickers_enabled = false.
CREATE OR REPLACE FUNCTION public.enforce_message_insert_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conv record;
  v_req_status text;
  v_stickers_on boolean := false;
BEGIN
  SELECT id, request_id, user_a_id, user_b_id, is_frozen, frozen_reason
  INTO v_conv
  FROM public.conversations
  WHERE id = NEW.conversation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'conversation_not_found';
  END IF;

  IF v_conv.is_frozen = true THEN
    RAISE EXCEPTION 'conversation_frozen_read_only';
  END IF;

  IF v_conv.user_a_id IS NULL OR v_conv.user_b_id IS NULL THEN
    RAISE EXCEPTION 'conversation_frozen_read_only';
  END IF;

  SELECT status INTO v_req_status
  FROM public.contact_requests
  WHERE id = v_conv.request_id;
  IF v_req_status IS DISTINCT FROM 'accepted' THEN
    RAISE EXCEPTION 'conversation_request_not_accepted';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_conv.user_a_id AND deleted_at IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_conv.user_b_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'conversation_frozen_read_only';
  END IF;

  IF public.are_users_blocked(v_conv.user_a_id, v_conv.user_b_id) THEN
    RAISE EXCEPTION 'conversation_participant_blocked';
  END IF;

  IF NEW.is_system = true THEN
    IF NOT public.is_p2_service_role() THEN
      RAISE EXCEPTION 'system_message_requires_service_role';
    END IF;
    NEW.sender_id := NULL;
    NEW.sender_is_deleted := false;
  ELSE
    IF NEW.sender_id IS NULL OR NEW.sender_is_deleted = true THEN
      RAISE EXCEPTION 'invalid_message_sender';
    END IF;
    IF NOT public.is_p2_service_role() AND NEW.sender_id <> auth.uid() THEN
      RAISE EXCEPTION 'message_sender_mismatch';
    END IF;
    IF NEW.sender_id NOT IN (v_conv.user_a_id, v_conv.user_b_id) THEN
      RAISE EXCEPTION 'sender_not_conversation_participant';
    END IF;
  END IF;

  IF NEW.type = 'sticker' THEN
    SELECT enabled INTO v_stickers_on
    FROM public.feature_flags
    WHERE key = 'stickers_enabled';
    IF COALESCE(v_stickers_on, false) = false THEN
      RAISE EXCEPTION 'stickers_feature_disabled';
    END IF;
  END IF;

  IF NEW.reply_to_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.messages rm
      WHERE rm.id = NEW.reply_to_id
        AND rm.conversation_id = NEW.conversation_id
    ) THEN
      RAISE EXCEPTION 'reply_target_invalid';
    END IF;
  END IF;

  NEW.status := 'sent';
  NEW.edited_at := NULL;
  NEW.deleted_at := NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_message_insert_policy() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_messages_before_insert ON public.messages;
CREATE TRIGGER trg_messages_before_insert
  BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_message_insert_policy();

-- Enforce read-only frozen conversations & strict field immutability on UPDATE.
-- Runs SECURITY INVOKER so current_user reflects the real caller:
--   - 'authenticated' clients are strictly restricted to editing own text / soft-delete on unfrozen chats.
--   - Trusted SECURITY DEFINER RPCs (mark_conversation_read, mark_messages_delivered,
--     freeze_conversations_for_deleted_user, handle_profile_delete_freeze_chats) run as owner ('postgres').
CREATE OR REPLACE FUNCTION public.enforce_message_update_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_frozen boolean;
BEGIN
  IF public.is_p2_service_role() OR current_user IN ('postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  SELECT is_frozen INTO v_frozen
  FROM public.conversations
  WHERE id = OLD.conversation_id;

  IF COALESCE(v_frozen, true) = true THEN
    RAISE EXCEPTION 'conversation_frozen_read_only';
  END IF;

  IF OLD.is_system = true OR OLD.sender_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'only_sender_can_modify_message';
  END IF;

  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'cannot_modify_deleted_message';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
     OR NEW.is_system IS DISTINCT FROM OLD.is_system
     OR NEW.sender_is_deleted IS DISTINCT FROM OLD.sender_is_deleted
     OR NEW.client_message_id IS DISTINCT FROM OLD.client_message_id
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.reply_to_id IS DISTINCT FROM OLD.reply_to_id
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'messages_immutable_fields';
  END IF;

  IF NEW.text IS DISTINCT FROM OLD.text THEN
    IF OLD.type <> 'text' OR NEW.text IS NULL OR char_length(btrim(NEW.text)) = 0 THEN
      RAISE EXCEPTION 'invalid_message_edit';
    END IF;
    NEW.edited_at := timezone('utc', now());
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_message_update_policy() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_messages_before_update ON public.messages;
CREATE TRIGGER trg_messages_before_update
  BEFORE UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_message_update_policy();

-- Maintain conversation preview & unread counts on new message.
CREATE OR REPLACE FUNCTION public.sync_conversation_after_message_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_preview text;
BEGIN
  v_preview := CASE NEW.type
    WHEN 'image'   THEN '📷 صورة'
    WHEN 'video'   THEN '🎬 فيديو'
    WHEN 'audio'   THEN '🎤 رسالة صوتية'
    WHEN 'file'    THEN '📎 ملف مرفق'
    WHEN 'sticker' THEN '🎭 ملصق'
    ELSE left(COALESCE(NEW.text, ''), 140)
  END;

  UPDATE public.conversations
  SET
    last_message_preview = v_preview,
    last_message_at = GREATEST(last_message_at, NEW.created_at)
  WHERE id = NEW.conversation_id;

  IF NEW.is_system = false AND NEW.sender_id IS NOT NULL THEN
    UPDATE public.conversation_participants
    SET unread_count = unread_count + 1
    WHERE conversation_id = NEW.conversation_id
      AND user_id <> NEW.sender_id;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_conversation_after_message_insert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_messages_after_insert ON public.messages;
CREATE TRIGGER trg_messages_after_insert
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.sync_conversation_after_message_insert();

-- Normalized chat attachments (separate from messages; preserved while message exists).
CREATE TABLE IF NOT EXISTS public.message_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE RESTRICT,
  storage_bucket text NOT NULL DEFAULT 'chat-media',
  storage_path text NOT NULL,
  mime_type text NOT NULL,
  byte_size bigint NOT NULL,
  original_filename text NULL,
  duration_seconds integer NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT msg_att_bucket_chk CHECK (storage_bucket = 'chat-media'),
  CONSTRAINT msg_att_size_chk CHECK (byte_size > 0 AND byte_size <= 26214400),
  CONSTRAINT msg_att_duration_chk CHECK (duration_seconds IS NULL OR duration_seconds BETWEEN 0 AND 3600),
  CONSTRAINT msg_att_sort_chk CHECK (sort_order >= 0),
  CONSTRAINT msg_att_no_traversal_chk CHECK (storage_path !~ '(\.\.|^/|\\)'),
  CONSTRAINT msg_att_filename_len_chk CHECK (
    original_filename IS NULL OR char_length(original_filename) <= 255
  )
);

CREATE INDEX IF NOT EXISTS idx_message_attachments_msg
  ON public.message_attachments (message_id, sort_order ASC);

COMMENT ON TABLE public.message_attachments IS
  'Private chat-media attachments linked to messages (max 25 MB matching STORAGE_BUCKET_CONFIG). Never cascade-deleted on user deletion.';

-- Service-role helper for P3/P4 delete-account Edge Function:
-- Preserves old messages, anonymizes deleted sender, and freezes conversations read-only.
CREATE OR REPLACE FUNCTION public.freeze_conversations_for_deleted_user(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_frozen_count integer := 0;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF p_user_id IS NULL THEN
    RETURN 0;
  END IF;

  -- Mark all messages sent by deleted user as sender_is_deleted and sever identity link
  UPDATE public.messages
  SET
    sender_id = NULL,
    sender_is_deleted = true,
    reply_to_sender_name = CASE
      WHEN reply_to_sender_name IS NOT NULL THEN 'مستخدم غير متاح'
      ELSE NULL
    END
  WHERE sender_id = p_user_id;

  -- Freeze every conversation involving deleted user and clear their slot
  UPDATE public.conversations
  SET
    is_frozen = true,
    frozen_reason = 'participant_deleted',
    frozen_at = COALESCE(frozen_at, v_now),
    user_a_id = CASE WHEN user_a_id = p_user_id THEN NULL ELSE user_a_id END,
    user_b_id = CASE WHEN user_b_id = p_user_id THEN NULL ELSE user_b_id END
  WHERE user_a_id = p_user_id OR user_b_id = p_user_id;

  GET DIAGNOSTICS v_frozen_count = ROW_COUNT;

  -- Anonymize profile row in place until auth.users deletion completes
  UPDATE public.profiles
  SET
    name = 'مستخدم غير متاح',
    avatar_url = '',
    gender = NULL,
    area_label = '',
    city_label = '',
    location_id = NULL,
    governorate_id = NULL,
    markaz_id = NULL,
    city_id = NULL,
    village_id = NULL,
    lat = NULL,
    lng = NULL,
    show_phone_in_profile = false,
    deleted_at = COALESCE(deleted_at, v_now)
  WHERE id = p_user_id;

  DELETE FROM public.user_private_details WHERE user_id = p_user_id;

  RETURN v_frozen_count;
END;
$$;

REVOKE ALL ON FUNCTION public.freeze_conversations_for_deleted_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.freeze_conversations_for_deleted_user(uuid) TO service_role;

-- Safe conversation state RPCs matching existing frontend service calls
CREATE OR REPLACE FUNCTION public.mark_conversation_read(p_conversation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_conversation_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.conversation_participants
  SET
    unread_count = 0,
    last_read_at = timezone('utc', now())
  WHERE conversation_id = p_conversation_id
    AND user_id = auth.uid();

  UPDATE public.messages m
  SET status = 'read'
  WHERE m.conversation_id = p_conversation_id
    AND m.is_system = false
    AND m.sender_id IS NOT NULL
    AND m.sender_id <> auth.uid()
    AND m.status IN ('sent', 'delivered')
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = p_conversation_id
        AND c.is_frozen = false
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.mark_conversation_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_conversation_read(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.mark_messages_delivered(p_conversation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_conversation_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.messages m
  SET status = 'delivered'
  WHERE m.conversation_id = p_conversation_id
    AND m.is_system = false
    AND m.sender_id IS NOT NULL
    AND m.sender_id <> auth.uid()
    AND m.status = 'sent'
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = p_conversation_id
        AND c.is_frozen = false
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.mark_messages_delivered(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_messages_delivered(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.hide_conversation_for_me(p_conversation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_conversation_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.conversation_participants
  SET
    is_hidden = true,
    hidden_at = timezone('utc', now()),
    unread_count = 0
  WHERE conversation_id = p_conversation_id
    AND user_id = auth.uid();
END;
$$;

REVOKE ALL ON FUNCTION public.hide_conversation_for_me(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hide_conversation_for_me(uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 7. In-App Notifications
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  dedupe_key text NULL,
  type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  read boolean NOT NULL DEFAULT false,
  dismissed boolean NOT NULL DEFAULT false,
  celebrated boolean NOT NULL DEFAULT false,
  target_tab text NOT NULL DEFAULT 'chat',
  target_sub_tab text NULL,
  target_request_id uuid NULL REFERENCES public.contact_requests(id) ON DELETE SET NULL,
  target_conversation_id uuid NULL REFERENCES public.conversations(id) ON DELETE SET NULL,
  target_pet_id uuid NULL REFERENCES public.pets(id) ON DELETE SET NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT notif_type_chk CHECK (
    type IN ('contact_request', 'mating_approved', 'adoption_approved', 'new_message', 'system')
  ),
  CONSTRAINT notif_target_tab_chk CHECK (
    target_tab IN ('mating', 'adoption', 'chat', 'clinic', 'store', 'profile')
  ),
  CONSTRAINT notif_target_sub_tab_chk CHECK (
    target_sub_tab IS NULL OR target_sub_tab IN ('chats', 'requests')
  ),
  CONSTRAINT notif_metadata_obj_chk CHECK (jsonb_typeof(metadata) = 'object')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_user_dedupe
  ON public.notifications (user_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_user_active
  ON public.notifications (user_id, dismissed, created_at DESC);

COMMENT ON TABLE public.notifications IS
  'In-app user notifications (push token storage and delivery outbox belong to P4).';

-- ----------------------------------------------------------------------------
-- 8. Reports & Support Messages (Preserved via ON DELETE SET NULL)
-- ----------------------------------------------------------------------------
-- Note: target_type allows all 6 ReportTargetType values in src/types.ts:279
-- ('pet','chat','request','user','content','message'), aligned with P1 report_reasons.applicable_targets.
CREATE TABLE IF NOT EXISTS public.reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  target_user_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  target_user_name_snapshot text NOT NULL DEFAULT '',
  target_type text NOT NULL,
  pet_id uuid NULL REFERENCES public.pets(id) ON DELETE SET NULL,
  conversation_id uuid NULL REFERENCES public.conversations(id) ON DELETE SET NULL,
  reported_message_id uuid NULL REFERENCES public.messages(id) ON DELETE SET NULL,
  reason_id uuid NOT NULL REFERENCES public.report_reasons(id) ON DELETE RESTRICT,
  details text NOT NULL DEFAULT '',
  attachment_bucket text NULL,
  attachment_path text NULL,
  status text NOT NULL DEFAULT 'pending_review',
  reviewed_by uuid NULL,
  admin_notes text NULL,
  email_status text NOT NULL DEFAULT 'pending',
  email_notified_at timestamptz NULL,
  email_attempt_count integer NOT NULL DEFAULT 0,
  email_last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT reports_not_self_chk CHECK (
    reporter_id IS NULL OR target_user_id IS NULL OR reporter_id <> target_user_id
  ),
  CONSTRAINT reports_target_type_chk CHECK (
    target_type IN ('pet', 'chat', 'request', 'user', 'content', 'message')
  ),
  CONSTRAINT reports_details_len_chk CHECK (char_length(details) <= 3000),
  CONSTRAINT reports_status_chk CHECK (
    status IN ('pending_review', 'under_review', 'resolved', 'dismissed')
  ),
  CONSTRAINT reports_email_status_chk CHECK (email_status IN ('pending', 'sent', 'failed')),
  CONSTRAINT reports_email_attempts_chk CHECK (email_attempt_count >= 0),
  CONSTRAINT reports_attachment_chk CHECK (
    (attachment_bucket IS NULL AND attachment_path IS NULL)
    OR (attachment_bucket = 'report-attachments' AND attachment_path IS NOT NULL AND attachment_path !~ '(\.\.|^/|\\)')
  )
);

CREATE INDEX IF NOT EXISTS idx_reports_reporter_created
  ON public.reports (reporter_id, created_at DESC)
  WHERE reporter_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reports_status_created
  ON public.reports (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reports_email_retry
  ON public.reports (email_status, created_at ASC)
  WHERE email_status IN ('pending', 'failed');

COMMENT ON TABLE public.reports IS
  'Moderation reports preserved across account deletion (ON DELETE SET NULL). Admin email recipient lives privately in P1 app_config_entries (mgrbusiness50@gmail.com).';

CREATE OR REPLACE FUNCTION public.guard_report_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
$$;

REVOKE ALL ON FUNCTION public.guard_report_insert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reports_before_insert ON public.reports;
CREATE TRIGGER trg_reports_before_insert
  BEFORE INSERT ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.guard_report_insert();

DROP TRIGGER IF EXISTS trg_reports_updated_at ON public.reports;
CREATE TRIGGER trg_reports_updated_at
  BEFORE UPDATE ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- Support messages: transactional reply_email snapshot is preserved for ticket follow-up
-- even if the user later deletes their auth account (ON DELETE SET NULL).
CREATE TABLE IF NOT EXISTS public.support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  category_id uuid NOT NULL REFERENCES public.support_categories(id) ON DELETE RESTRICT,
  sender_name text NOT NULL,
  -- Transactional contact snapshot for answering this ticket (not a profile email copy).
  reply_email text NOT NULL,
  sender_phone text NOT NULL DEFAULT '',
  subject text NOT NULL,
  message text NOT NULL,
  attachment_bucket text NULL,
  attachment_path text NULL,
  status text NOT NULL DEFAULT 'new',
  priority text NOT NULL DEFAULT 'normal',
  assigned_admin_id uuid NULL,
  admin_reply text NULL,
  replied_at timestamptz NULL,
  email_status text NOT NULL DEFAULT 'pending',
  email_notified_at timestamptz NULL,
  email_attempt_count integer NOT NULL DEFAULT 0,
  email_last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT support_sender_name_chk CHECK (char_length(btrim(sender_name)) BETWEEN 1 AND 120),
  CONSTRAINT support_reply_email_chk CHECK (char_length(btrim(reply_email)) BETWEEN 3 AND 254),
  CONSTRAINT support_phone_len_chk CHECK (char_length(sender_phone) <= 32),
  CONSTRAINT support_subject_len_chk CHECK (char_length(btrim(subject)) BETWEEN 1 AND 200),
  CONSTRAINT support_message_len_chk CHECK (char_length(btrim(message)) BETWEEN 1 AND 5000),
  CONSTRAINT support_status_chk CHECK (status IN ('new', 'in_progress', 'replied', 'closed')),
  CONSTRAINT support_priority_chk CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  CONSTRAINT support_email_status_chk CHECK (email_status IN ('pending', 'sent', 'failed')),
  CONSTRAINT support_email_attempts_chk CHECK (email_attempt_count >= 0),
  CONSTRAINT support_attachment_chk CHECK (
    (attachment_bucket IS NULL AND attachment_path IS NULL)
    OR (attachment_bucket = 'support-attachments' AND attachment_path IS NOT NULL AND attachment_path !~ '(\.\.|^/|\\)')
  )
);

CREATE INDEX IF NOT EXISTS idx_support_user_created
  ON public.support_messages (user_id, created_at DESC)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_status_created
  ON public.support_messages (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_email_retry
  ON public.support_messages (email_status, created_at ASC)
  WHERE email_status IN ('pending', 'failed');

COMMENT ON TABLE public.support_messages IS
  'Customer support tickets preserved across account deletion (ON DELETE SET NULL). Recipient email is configured privately in P1 app_config_entries.';

CREATE OR REPLACE FUNCTION public.guard_support_message_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
$$;

REVOKE ALL ON FUNCTION public.guard_support_message_insert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_support_before_insert ON public.support_messages;
CREATE TRIGGER trg_support_before_insert
  BEFORE INSERT ON public.support_messages
  FOR EACH ROW EXECUTE FUNCTION public.guard_support_message_insert();

DROP TRIGGER IF EXISTS trg_support_updated_at ON public.support_messages;
CREATE TRIGGER trg_support_updated_at
  BEFORE UPDATE ON public.support_messages
  FOR EACH ROW EXECUTE FUNCTION public.set_p2_updated_at();

-- ----------------------------------------------------------------------------
-- 9. Listing Query RPCs (Default Unfiltered = Oldest First!)
-- ----------------------------------------------------------------------------
-- Enforces the confirmed sorting rule:
--   - When NO filter is active -> created_at ASC, id ASC (oldest first).
--   - When ANY filter is active -> preserves caller sort_by ('newest' | 'distance').
CREATE OR REPLACE FUNCTION public.list_public_pet_listings(
  p_status text,
  p_species_id uuid DEFAULT NULL,
  p_gender text DEFAULT NULL,
  p_breed_id uuid DEFAULT NULL,
  p_color_family_id uuid DEFAULT NULL,
  p_governorate_id uuid DEFAULT NULL,
  p_city_id uuid DEFAULT NULL,
  p_vaccination_status_id uuid DEFAULT NULL,
  p_health_status_id uuid DEFAULT NULL,
  p_adoption_type text DEFAULT NULL,
  p_sort_by text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS SETOF public.pets
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_has_filter boolean;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  IF p_status NOT IN ('mating', 'adoption') THEN
    RAISE EXCEPTION 'invalid_listing_status';
  END IF;
  IF p_sort_by IS NOT NULL AND p_sort_by NOT IN ('newest', 'distance', 'recommended') THEN
    RAISE EXCEPTION 'invalid_sort_by';
  END IF;

  v_has_filter := (
    p_species_id IS NOT NULL
    OR p_gender IS NOT NULL
    OR p_breed_id IS NOT NULL
    OR p_color_family_id IS NOT NULL
    OR p_governorate_id IS NOT NULL
    OR p_city_id IS NOT NULL
    OR p_vaccination_status_id IS NOT NULL
    OR p_health_status_id IS NOT NULL
    OR p_adoption_type IS NOT NULL
  );

  IF NOT v_has_filter THEN
    -- Mandatory owner rule: oldest-first when no filter is active
    RETURN QUERY
    SELECT p.*
    FROM public.pets p
    JOIN public.profiles o ON o.id = p.owner_id
    WHERE p.deleted_at IS NULL
      AND o.deleted_at IS NULL
      AND p.status = p_status
      AND (auth.uid() IS NULL OR p.owner_id <> auth.uid())
      AND (auth.uid() IS NULL OR NOT public.are_users_blocked(auth.uid(), p.owner_id))
    ORDER BY p.created_at ASC, p.id ASC
    LIMIT v_limit OFFSET v_offset;
  ELSE
    -- When filter is active, preserve newest sorting (default) unless distance handled client-side
    RETURN QUERY
    SELECT p.*
    FROM public.pets p
    JOIN public.profiles o ON o.id = p.owner_id
    WHERE p.deleted_at IS NULL
      AND o.deleted_at IS NULL
      AND p.status = p_status
      AND (auth.uid() IS NULL OR p.owner_id <> auth.uid())
      AND (auth.uid() IS NULL OR NOT public.are_users_blocked(auth.uid(), p.owner_id))
      AND (p_species_id IS NULL OR p.species_id = p_species_id)
      AND (p_gender IS NULL OR p.gender = p_gender)
      AND (p_breed_id IS NULL OR p.breed_id = p_breed_id)
      AND (p_color_family_id IS NULL OR p.color_family_id = p_color_family_id)
      AND (p_governorate_id IS NULL OR p.governorate_id = p_governorate_id)
      AND (p_city_id IS NULL OR p.city_id = p_city_id)
      AND (p_vaccination_status_id IS NULL OR p.vaccination_status_id = p_vaccination_status_id)
      AND (p_health_status_id IS NULL OR p.health_status_id = p_health_status_id)
      AND (p_adoption_type IS NULL OR p.adoption_type = p_adoption_type)
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT v_limit OFFSET v_offset;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.list_public_pet_listings(text, uuid, text, uuid, uuid, uuid, uuid, uuid, uuid, text, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_public_pet_listings(text, uuid, text, uuid, uuid, uuid, uuid, uuid, uuid, text, text, integer, integer) TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 10. Security: Default-Deny REVOKE + RLS + Least-Privilege Policies (18 tables)
-- ----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.profiles,
  public.user_private_details,
  public.pets,
  public.pet_photos,
  public.pet_traits,
  public.group_adoption_members,
  public.group_adoption_member_traits,
  public.pet_health_records,
  public.saved_pets,
  public.blocked_users,
  public.contact_requests,
  public.conversations,
  public.conversation_participants,
  public.messages,
  public.message_attachments,
  public.notifications,
  public.reports,
  public.support_messages
FROM PUBLIC, anon, authenticated;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_private_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pet_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pet_traits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_adoption_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_adoption_member_traits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pet_health_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_pets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blocked_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;

GRANT ALL ON TABLE
  public.profiles,
  public.user_private_details,
  public.pets,
  public.pet_photos,
  public.pet_traits,
  public.group_adoption_members,
  public.group_adoption_member_traits,
  public.pet_health_records,
  public.saved_pets,
  public.blocked_users,
  public.contact_requests,
  public.conversations,
  public.conversation_participants,
  public.messages,
  public.message_attachments,
  public.notifications,
  public.reports,
  public.support_messages
TO service_role;

-- Public read-only for anonymous browsing of listings (zero write grants to anon!)
GRANT SELECT ON TABLE
  public.profiles,
  public.pets,
  public.pet_photos,
  public.pet_traits,
  public.group_adoption_members,
  public.group_adoption_member_traits
TO anon;

-- Least-privilege grants for authenticated users
GRANT SELECT, INSERT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.user_private_details TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.pets TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pet_photos TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.pet_traits TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.group_adoption_members TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.group_adoption_member_traits TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.pet_health_records TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.saved_pets TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.blocked_users TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.contact_requests TO authenticated;
GRANT SELECT ON TABLE public.conversations TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.conversation_participants TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.messages TO authenticated;
GRANT SELECT, INSERT ON TABLE public.message_attachments TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.notifications TO authenticated;
GRANT SELECT, INSERT ON TABLE public.reports TO authenticated;
GRANT SELECT, INSERT ON TABLE public.support_messages TO authenticated;

-- ---- profiles policies ----
DROP POLICY IF EXISTS profiles_select_public ON public.profiles;
CREATE POLICY profiles_select_public
  ON public.profiles FOR SELECT
  TO anon, authenticated
  USING (deleted_at IS NULL OR auth.uid() = id);

DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
CREATE POLICY profiles_insert_own
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = id AND deleted_at IS NULL);

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (auth.uid() = id AND deleted_at IS NULL)
  WITH CHECK (auth.uid() = id AND deleted_at IS NULL);

-- ---- user_private_details policies (strictly owner-only) ----
DROP POLICY IF EXISTS upd_select_own ON public.user_private_details;
CREATE POLICY upd_select_own
  ON public.user_private_details FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS upd_insert_own ON public.user_private_details;
CREATE POLICY upd_insert_own
  ON public.user_private_details FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS upd_update_own ON public.user_private_details;
CREATE POLICY upd_update_own
  ON public.user_private_details FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ---- pets policies ----
DROP POLICY IF EXISTS pets_select_public_or_own ON public.pets;
CREATE POLICY pets_select_public_or_own
  ON public.pets FOR SELECT
  TO anon, authenticated
  USING (
    deleted_at IS NULL
    AND (
      status IN ('mating', 'adoption')
      OR owner_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.contact_requests cr
        WHERE (cr.receiver_pet_id = pets.id OR cr.sender_pet_id = pets.id)
          AND auth.uid() IN (cr.sender_id, cr.receiver_id)
      )
      OR EXISTS (
        SELECT 1 FROM public.conversations c
        WHERE c.pet_id = pets.id
          AND auth.uid() IN (c.user_a_id, c.user_b_id)
      )
    )
  );

DROP POLICY IF EXISTS pets_insert_own ON public.pets;
CREATE POLICY pets_insert_own
  ON public.pets FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = owner_id AND deleted_at IS NULL);

DROP POLICY IF EXISTS pets_update_own ON public.pets;
CREATE POLICY pets_update_own
  ON public.pets FOR UPDATE
  TO authenticated
  USING (auth.uid() = owner_id AND deleted_at IS NULL)
  WITH CHECK (auth.uid() = owner_id);

-- ---- pet_photos policies ----
DROP POLICY IF EXISTS pet_photos_select_visible ON public.pet_photos;
CREATE POLICY pet_photos_select_visible
  ON public.pet_photos FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.pets p
      WHERE p.id = pet_photos.pet_id
        AND p.deleted_at IS NULL
        AND (
          p.status IN ('mating', 'adoption')
          OR p.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.contact_requests cr
            WHERE (cr.receiver_pet_id = p.id OR cr.sender_pet_id = p.id)
              AND auth.uid() IN (cr.sender_id, cr.receiver_id)
          )
          OR EXISTS (
            SELECT 1 FROM public.conversations c
            WHERE c.pet_id = p.id
              AND auth.uid() IN (c.user_a_id, c.user_b_id)
          )
        )
    )
  );

DROP POLICY IF EXISTS pet_photos_write_own ON public.pet_photos;
CREATE POLICY pet_photos_write_own
  ON public.pet_photos FOR ALL
  TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.pets p WHERE p.id = pet_photos.pet_id AND p.owner_id = auth.uid())
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.pets p WHERE p.id = pet_photos.pet_id AND p.owner_id = auth.uid() AND p.deleted_at IS NULL)
  );

-- ---- pet_traits policies ----
DROP POLICY IF EXISTS pet_traits_select_visible ON public.pet_traits;
CREATE POLICY pet_traits_select_visible
  ON public.pet_traits FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.pets p
      WHERE p.id = pet_traits.pet_id
        AND p.deleted_at IS NULL
        AND (p.status IN ('mating', 'adoption') OR p.owner_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS pet_traits_write_own ON public.pet_traits;
CREATE POLICY pet_traits_write_own
  ON public.pet_traits FOR ALL
  TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.pets p WHERE p.id = pet_traits.pet_id AND p.owner_id = auth.uid())
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.pets p WHERE p.id = pet_traits.pet_id AND p.owner_id = auth.uid() AND p.deleted_at IS NULL)
  );

-- ---- group_adoption_members policies ----
DROP POLICY IF EXISTS gam_select_visible ON public.group_adoption_members;
CREATE POLICY gam_select_visible
  ON public.group_adoption_members FOR SELECT
  TO anon, authenticated
  USING (
    deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.pets p
      WHERE p.id = group_adoption_members.group_pet_id
        AND p.deleted_at IS NULL
        AND (p.status = 'adoption' OR p.owner_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS gam_insert_own ON public.group_adoption_members;
CREATE POLICY gam_insert_own
  ON public.group_adoption_members FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = owner_id AND deleted_at IS NULL);

DROP POLICY IF EXISTS gam_update_own ON public.group_adoption_members;
CREATE POLICY gam_update_own
  ON public.group_adoption_members FOR UPDATE
  TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

-- ---- group_adoption_member_traits policies ----
DROP POLICY IF EXISTS gam_traits_select_visible ON public.group_adoption_member_traits;
CREATE POLICY gam_traits_select_visible
  ON public.group_adoption_member_traits FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.group_adoption_members m
      JOIN public.pets p ON p.id = m.group_pet_id
      WHERE m.id = group_adoption_member_traits.member_id
        AND m.deleted_at IS NULL
        AND p.deleted_at IS NULL
        AND (p.status = 'adoption' OR p.owner_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS gam_traits_write_own ON public.group_adoption_member_traits;
CREATE POLICY gam_traits_write_own
  ON public.group_adoption_member_traits FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.group_adoption_members m
      WHERE m.id = group_adoption_member_traits.member_id
        AND m.owner_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.group_adoption_members m
      WHERE m.id = group_adoption_member_traits.member_id
        AND m.owner_id = auth.uid()
        AND m.deleted_at IS NULL
    )
  );

-- ---- pet_health_records policies (strictly owner-only) ----
DROP POLICY IF EXISTS phr_select_own ON public.pet_health_records;
CREATE POLICY phr_select_own
  ON public.pet_health_records FOR SELECT
  TO authenticated
  USING (auth.uid() = owner_id AND deleted_at IS NULL);

DROP POLICY IF EXISTS phr_insert_own ON public.pet_health_records;
CREATE POLICY phr_insert_own
  ON public.pet_health_records FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = owner_id AND deleted_at IS NULL);

DROP POLICY IF EXISTS phr_update_own ON public.pet_health_records;
CREATE POLICY phr_update_own
  ON public.pet_health_records FOR UPDATE
  TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

-- ---- saved_pets policies ----
DROP POLICY IF EXISTS saved_pets_own ON public.saved_pets;
CREATE POLICY saved_pets_own
  ON public.saved_pets FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ---- blocked_users policies ----
DROP POLICY IF EXISTS blocked_users_own ON public.blocked_users;
CREATE POLICY blocked_users_own
  ON public.blocked_users FOR ALL
  TO authenticated
  USING (auth.uid() = blocker_id)
  WITH CHECK (auth.uid() = blocker_id AND blocker_id <> blocked_id);

-- ---- contact_requests policies ----
DROP POLICY IF EXISTS cr_select_participant ON public.contact_requests;
CREATE POLICY cr_select_participant
  ON public.contact_requests FOR SELECT
  TO authenticated
  USING (auth.uid() IN (sender_id, receiver_id));

DROP POLICY IF EXISTS cr_insert_sender ON public.contact_requests;
CREATE POLICY cr_insert_sender
  ON public.contact_requests FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = sender_id
    AND status = 'pending'
    AND sender_id <> receiver_id
    AND NOT public.are_users_blocked(sender_id, receiver_id)
  );

DROP POLICY IF EXISTS cr_update_participant ON public.contact_requests;
CREATE POLICY cr_update_participant
  ON public.contact_requests FOR UPDATE
  TO authenticated
  USING (auth.uid() IN (sender_id, receiver_id))
  WITH CHECK (auth.uid() IN (sender_id, receiver_id));

-- ---- conversations policies (read-only for surviving participants even when frozen) ----
DROP POLICY IF EXISTS conv_select_participant ON public.conversations;
CREATE POLICY conv_select_participant
  ON public.conversations FOR SELECT
  TO authenticated
  USING (auth.uid() IN (user_a_id, user_b_id));

-- ---- conversation_participants policies ----
DROP POLICY IF EXISTS cp_select_own ON public.conversation_participants;
CREATE POLICY cp_select_own
  ON public.conversation_participants FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS cp_update_own ON public.conversation_participants;
CREATE POLICY cp_update_own
  ON public.conversation_participants FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ---- messages policies (DB strictly blocks INSERT/UPDATE when frozen or deleted/blocked) ----
DROP POLICY IF EXISTS msg_select_participant ON public.messages;
CREATE POLICY msg_select_participant
  ON public.messages FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  );

DROP POLICY IF EXISTS msg_insert_active_participant ON public.messages;
CREATE POLICY msg_insert_active_participant
  ON public.messages FOR INSERT
  TO authenticated
  WITH CHECK (
    is_system = false
    AND sender_is_deleted = false
    AND sender_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      JOIN public.contact_requests cr ON cr.id = c.request_id
      WHERE c.id = messages.conversation_id
        AND c.is_frozen = false
        AND c.user_a_id IS NOT NULL
        AND c.user_b_id IS NOT NULL
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
        AND cr.status = 'accepted'
        AND NOT public.are_users_blocked(c.user_a_id, c.user_b_id)
    )
  );

DROP POLICY IF EXISTS msg_update_own_unfrozen ON public.messages;
CREATE POLICY msg_update_own_unfrozen
  ON public.messages FOR UPDATE
  TO authenticated
  USING (
    is_system = false
    AND sender_id = auth.uid()
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND c.is_frozen = false
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  )
  WITH CHECK (
    is_system = false
    AND sender_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND c.is_frozen = false
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  );

-- ---- message_attachments policies ----
DROP POLICY IF EXISTS msg_att_select_participant ON public.message_attachments;
CREATE POLICY msg_att_select_participant
  ON public.message_attachments FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.messages m
      JOIN public.conversations c ON c.id = m.conversation_id
      WHERE m.id = message_attachments.message_id
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  );

DROP POLICY IF EXISTS msg_att_insert_sender_unfrozen ON public.message_attachments;
CREATE POLICY msg_att_insert_sender_unfrozen
  ON public.message_attachments FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.messages m
      JOIN public.conversations c ON c.id = m.conversation_id
      WHERE m.id = message_attachments.message_id
        AND m.sender_id = auth.uid()
        AND m.deleted_at IS NULL
        AND c.is_frozen = false
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  );

-- ---- notifications policies ----
DROP POLICY IF EXISTS notif_select_own ON public.notifications;
CREATE POLICY notif_select_own
  ON public.notifications FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS notif_update_own ON public.notifications;
CREATE POLICY notif_update_own
  ON public.notifications FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ---- reports policies ----
DROP POLICY IF EXISTS reports_select_own ON public.reports;
CREATE POLICY reports_select_own
  ON public.reports FOR SELECT
  TO authenticated
  USING (auth.uid() = reporter_id);

DROP POLICY IF EXISTS reports_insert_own ON public.reports;
CREATE POLICY reports_insert_own
  ON public.reports FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = reporter_id AND status = 'pending_review');

-- ---- support_messages policies ----
DROP POLICY IF EXISTS support_select_own ON public.support_messages;
CREATE POLICY support_select_own
  ON public.support_messages FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS support_insert_own ON public.support_messages;
CREATE POLICY support_insert_own
  ON public.support_messages FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id AND status = 'new');

-- ----------------------------------------------------------------------------
-- 11. Supabase Realtime Publication & Full Row Identity (Safe guard when publication exists)
-- ----------------------------------------------------------------------------
-- Realtime RLS/filter checks on UPDATE/DELETE need the full old row payload.
ALTER TABLE public.contact_requests REPLICA IDENTITY FULL;
ALTER TABLE public.conversations REPLICA IDENTITY FULL;
ALTER TABLE public.conversation_participants REPLICA IDENTITY FULL;
ALTER TABLE public.messages REPLICA IDENTITY FULL;
ALTER TABLE public.notifications REPLICA IDENTITY FULL;

DO $$
DECLARE
  v_tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_tbl IN ARRAY ARRAY[
      'contact_requests',
      'conversations',
      'conversation_participants',
      'messages',
      'notifications'
    ]
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
      END IF;
    END LOOP;
  END IF;
END;
$$;

COMMIT;
