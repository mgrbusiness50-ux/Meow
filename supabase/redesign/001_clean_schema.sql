-- ============================================================================
-- Meow Clean Database Baseline - 001_clean_schema.sql
--
-- Purpose:
--   Single, ordered, non-duplicated schema consolidating legacy Migrations
--   001 through 009 into one clean baseline with exact client/server column
--   compatibility (20 tables + constraints + indexes + Realtime publication).
--
-- IMPORTANT:
--   - Local design file ONLY. Do NOT auto-execute from app code.
--   - Apply manually ONLY on an isolated Staging / fresh Supabase project
--     after explicit approval.
--   - profiles.id is intentionally decoupled from auth.users(id) FK so
--     scrubbed tombstones (deleted_at IS NOT NULL) preserve historical chat,
--     request, and report foreign-key integrity after auth.admin.deleteUser().
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. ACCOUNTS & PRIVACY (2 tables)
-- ============================================================================

-- 1.1 public.profiles (No FK to auth.users so tombstones survive Auth deletion)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY,
  role text NOT NULL DEFAULT 'user'
    CHECK (role IN ('user', 'admin', 'moderator', 'vet', 'vendor', 'rescuer')),
  name text NOT NULL DEFAULT '',
  avatar_url text NOT NULL DEFAULT '',
  gender text CHECK (gender IN ('male', 'female')),
  city text NOT NULL DEFAULT '',
  governorate text,
  markaz text,
  village text,
  location_id text,
  governorate_id text,
  markaz_id text,
  city_id text,
  village_id text,
  lat double precision,
  lng double precision,
  show_phone_in_profile boolean NOT NULL DEFAULT false,
  privacy_mode text NOT NULL DEFAULT 'private'
    CHECK (privacy_mode IN ('public', 'private')),
  show_phone_only_after_approval boolean NOT NULL DEFAULT false,
  notifications_enabled boolean NOT NULL DEFAULT true,
  advice_dismissed boolean NOT NULL DEFAULT false,
  onboarding_done boolean NOT NULL DEFAULT false,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_profiles_privacy_consistency CHECK (
    (show_phone_in_profile = true AND privacy_mode = 'public' AND show_phone_only_after_approval = true)
    OR
    (show_phone_in_profile = false AND privacy_mode = 'private' AND show_phone_only_after_approval = false)
  )
);

CREATE INDEX IF NOT EXISTS idx_profiles_geo
  ON public.profiles (governorate_id, city_id)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_role
  ON public.profiles (role);
CREATE INDEX IF NOT EXISTS idx_profiles_active_created_desc
  ON public.profiles (created_at DESC)
  WHERE deleted_at IS NULL;

-- 1.2 public.user_private_details (Isolated sensitive PII: email & phone)
CREATE TABLE IF NOT EXISTS public.user_private_details (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================================
-- 2. PETS, GROUP ADOPTION, HEALTH & FAVORITES (4 tables)
-- ============================================================================

-- 2.1 public.pets (Individual & Group adoption root listings with soft delete)
CREATE TABLE IF NOT EXISTS public.pets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  name text NOT NULL,
  species text NOT NULL CHECK (species IN ('cat', 'dog')),
  breed text NOT NULL DEFAULT '',
  hybrid_breed text,
  age_years integer NOT NULL DEFAULT 0 CHECK (age_years >= 0),
  age_months integer NOT NULL DEFAULT 0 CHECK (age_months BETWEEN 0 AND 11),
  color text NOT NULL DEFAULT '',
  gender text NOT NULL CHECK (gender IN ('male', 'female')),
  photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  area text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  governorate text,
  markaz text,
  village text,
  location_id text,
  governorate_id text,
  markaz_id text,
  city_id text,
  village_id text,
  lat double precision,
  lng double precision,
  health_status text NOT NULL DEFAULT 'ممتازة'
    CHECK (health_status IN ('ممتازة', 'جيدة جدًا', 'تحت المتابعة')),
  vaccination_status text NOT NULL DEFAULT 'not_vaccinated'
    CHECK (vaccination_status IN ('fully_vaccinated', 'partially_vaccinated', 'not_vaccinated')),
  personality text[] NOT NULL DEFAULT '{}',
  health_notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'not_available'
    CHECK (status IN ('mating', 'adoption', 'not_available')),
  adoption_type text CHECK (adoption_type IN ('individual', 'group')),
  also_listed_individually boolean NOT NULL DEFAULT false,
  group_count integer CHECK (group_count IS NULL OR group_count >= 1),
  must_adopt_together boolean NOT NULL DEFAULT false,
  adoption_reason text,
  shared_group_photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  photo_entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_pets_id_owner UNIQUE (id, owner_id),
  CONSTRAINT chk_pets_adoption_type_consistency CHECK (
    (status = 'adoption' AND adoption_type IS NOT NULL)
    OR
    (status <> 'adoption')
  )
);

CREATE INDEX IF NOT EXISTS idx_pets_active_feed
  ON public.pets (status, species, adoption_type, created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_pets_filter_attributes
  ON public.pets (status, species, gender, vaccination_status, created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_pets_owner_active
  ON public.pets (owner_id, created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_pets_geo_active
  ON public.pets (governorate_id, markaz_id, city_id, village_id)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_pets_active_created_desc
  ON public.pets (created_at DESC)
  WHERE deleted_at IS NULL;

-- 2.2 public.group_adoption_members (Ownership guaranteed via composite FK to pets)
CREATE TABLE IF NOT EXISTS public.group_adoption_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_pet_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  linked_pet_id uuid NULL,
  name text NOT NULL,
  species text NOT NULL CHECK (species IN ('cat', 'dog')),
  breed text NOT NULL DEFAULT '',
  hybrid_breed text,
  age_years integer NOT NULL DEFAULT 0 CHECK (age_years >= 0),
  age_months integer NOT NULL DEFAULT 0 CHECK (age_months BETWEEN 0 AND 11),
  color text NOT NULL DEFAULT '',
  gender text NOT NULL CHECK (gender IN ('male', 'female')),
  vaccination_status text NOT NULL DEFAULT 'not_vaccinated'
    CHECK (vaccination_status IN ('fully_vaccinated', 'partially_vaccinated', 'not_vaccinated')),
  personality text[] NOT NULL DEFAULT '{}',
  health_notes text NOT NULL DEFAULT '',
  individual_photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_group_member_group_owner
    FOREIGN KEY (group_pet_id, owner_id) REFERENCES public.pets(id, owner_id) ON DELETE RESTRICT,
  CONSTRAINT fk_group_member_linked_pet_owner
    FOREIGN KEY (linked_pet_id, owner_id) REFERENCES public.pets(id, owner_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_group_members_active
  ON public.group_adoption_members (group_pet_id, sort_order)
  WHERE deleted_at IS NULL;

-- 2.3 public.health_records (Owner must match pet owner via composite FK)
CREATE TABLE IF NOT EXISTS public.health_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  pet_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  title text NOT NULL,
  type text NOT NULL CHECK (type IN ('vaccine', 'checkup', 'treatment', 'deworming')),
  record_date date NOT NULL,
  next_due_date date,
  clinic_name text,
  notes text,
  completed boolean NOT NULL DEFAULT true,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_health_records_pet_owner
    FOREIGN KEY (pet_id, owner_id) REFERENCES public.pets(id, owner_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_health_records_pet_active
  ON public.health_records (pet_id, record_date DESC)
  WHERE deleted_at IS NULL;

-- 2.4 public.saved_pets (Favorites)
CREATE TABLE IF NOT EXISTS public.saved_pets (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pet_id uuid NOT NULL REFERENCES public.pets(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, pet_id)
);

-- ============================================================================
-- 3. CONTACT REQUESTS, CHAT, NOTIFICATIONS & BLOCKS (6 tables)
-- ============================================================================

-- 3.1 public.contact_requests (Mating requires owned eligible pet; Adoption optional)
CREATE TABLE IF NOT EXISTS public.contact_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  receiver_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  sender_pet_id uuid NULL,
  receiver_pet_id uuid NOT NULL,
  type text NOT NULL CHECK (type IN ('mating', 'adoption')),
  message text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'rejected', 'withdrawn')),
  celebrated boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_request_distinct_users CHECK (sender_id <> receiver_id),
  CONSTRAINT chk_mating_requires_sender_pet CHECK (
    (type <> 'mating') OR (sender_pet_id IS NOT NULL)
  ),
  CONSTRAINT fk_request_sender_pet_owner
    FOREIGN KEY (sender_pet_id, sender_id) REFERENCES public.pets(id, owner_id) ON DELETE RESTRICT,
  CONSTRAINT fk_request_receiver_pet_owner
    FOREIGN KEY (receiver_pet_id, receiver_id) REFERENCES public.pets(id, owner_id) ON DELETE RESTRICT,
  CONSTRAINT uq_request_id_participants UNIQUE (id, sender_id, receiver_id)
);

CREATE INDEX IF NOT EXISTS idx_requests_receiver
  ON public.contact_requests (receiver_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_requests_sender
  ON public.contact_requests (sender_id, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_contact_requests_pending_pair
  ON public.contact_requests (
    sender_id,
    receiver_pet_id,
    COALESCE(sender_pet_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  WHERE status = 'pending';

-- 3.2 public.conversations (Strictly tied to accepted request & exact participants)
CREATE TABLE IF NOT EXISTS public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  request_id uuid UNIQUE NOT NULL,
  user_a_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  user_b_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  pet_id uuid NULL REFERENCES public.pets(id) ON DELETE SET NULL,
  pet_type text NOT NULL CHECK (pet_type IN ('mating', 'adoption')),
  last_message text NOT NULL DEFAULT '',
  last_message_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_conversations_distinct_users CHECK (user_a_id <> user_b_id),
  CONSTRAINT fk_conversations_request_participants
    FOREIGN KEY (request_id, user_a_id, user_b_id)
    REFERENCES public.contact_requests(id, sender_id, receiver_id)
    ON DELETE RESTRICT,
  CONSTRAINT uq_conversations_id_participants UNIQUE (id, user_a_id, user_b_id)
);

CREATE INDEX IF NOT EXISTS idx_conversations_user_a
  ON public.conversations (user_a_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_user_b
  ON public.conversations (user_b_id, last_message_at DESC);

-- 3.3 public.conversation_user_state (Per-user pin, mute, celebration, unread, hide)
CREATE TABLE IF NOT EXISTS public.conversation_user_state (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  unread_count integer NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  is_pinned boolean NOT NULL DEFAULT false,
  pinned_at timestamptz NULL,
  is_muted boolean NOT NULL DEFAULT false,
  welcome_celebrated boolean NOT NULL DEFAULT false,
  is_hidden boolean NOT NULL DEFAULT false,
  hidden_at timestamptz NULL,
  last_read_at timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_conv_user_state_visible
  ON public.conversation_user_state (user_id, is_hidden, is_pinned DESC, updated_at DESC);

-- 3.4 public.messages (Unified 001 + 003 + 004 + 009; no updated_at column)
CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE RESTRICT,
  sender_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_system boolean NOT NULL DEFAULT false,
  type text NOT NULL DEFAULT 'text'
    CONSTRAINT chk_messages_type_valid CHECK (type IN ('text', 'image', 'video', 'file', 'audio', 'sticker')),
  text text,
  file_url text,
  file_name text,
  file_size text,
  audio_duration integer CHECK (audio_duration IS NULL OR audio_duration >= 0),
  sticker_url text,
  sticker_emoji text,
  sticker_title text,
  reply_to_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  reply_to_sender_name text,
  reply_to_text text,
  reply_to_type text
    CONSTRAINT chk_messages_reply_to_type_valid CHECK (
      reply_to_type IS NULL OR reply_to_type IN ('text', 'image', 'video', 'file', 'audio', 'sticker')
    ),
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'delivered', 'read')),
  edited_at timestamptz NULL,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_messages_system_or_sender CHECK (
    (is_system = true AND sender_id IS NULL)
    OR
    (is_system = false AND sender_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_messages_conv_created
  ON public.messages (conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_messages_conv_created_desc
  ON public.messages (conversation_id, created_at DESC, id DESC);

-- 3.5 public.notifications (Idempotent via dedupe_key; no updated_at column)
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  dedupe_key text UNIQUE,
  type text NOT NULL
    CHECK (type IN ('contact_request', 'mating_approved', 'adoption_approved', 'new_message', 'system')),
  title text NOT NULL,
  body text NOT NULL,
  read boolean NOT NULL DEFAULT false,
  dismissed boolean NOT NULL DEFAULT false,
  celebrated boolean NOT NULL DEFAULT false,
  target_tab text NOT NULL CHECK (target_tab IN ('mating', 'adoption', 'chat', 'clinic', 'store', 'profile')),
  target_sub_tab text CHECK (target_sub_tab IN ('chats', 'requests')),
  target_request_id uuid REFERENCES public.contact_requests(id) ON DELETE SET NULL,
  target_conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  target_pet_id uuid REFERENCES public.pets(id) ON DELETE SET NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_active
  ON public.notifications (user_id, dismissed, created_at DESC);

-- 3.6 public.blocked_users
CREATE TABLE IF NOT EXISTS public.blocked_users (
  blocker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  blocked_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  blocked_user_name text,
  blocked_user_avatar text,
  pet_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT chk_blocked_distinct_users CHECK (blocker_id <> blocked_id)
);

-- ============================================================================
-- 4. MODERATION, SUPPORT & CUSTOM STICKERS (3 tables)
-- ============================================================================

-- 4.1 public.reports (Unified 001 + 005)
CREATE TABLE IF NOT EXISTS public.reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  target_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  target_user_name text NOT NULL,
  target_type text NOT NULL
    CONSTRAINT chk_reports_target_type_valid CHECK (
      target_type IN ('pet', 'chat', 'request', 'user', 'content', 'message')
    ),
  pet_id uuid NULL REFERENCES public.pets(id) ON DELETE SET NULL,
  pet_name text,
  conversation_id uuid NULL REFERENCES public.conversations(id) ON DELETE SET NULL,
  reported_message_id uuid NULL,
  attachment_path text NULL,
  reason text NOT NULL CHECK (
    reason IN ('inappropriate_content', 'fraud_or_misleading', 'unsafe_animal_care', 'spam_or_harassment', 'other')
  ),
  reason_label text NOT NULL,
  details text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'under_review', 'resolved', 'dismissed')),
  reviewed_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  admin_notes text,
  email_notified boolean NOT NULL DEFAULT false,
  email_notified_at timestamptz NULL,
  email_status text NOT NULL DEFAULT 'pending'
    CONSTRAINT chk_reports_email_status_valid CHECK (email_status IN ('pending', 'sending', 'sent', 'failed')),
  email_attempt_count integer NOT NULL DEFAULT 0
    CONSTRAINT chk_reports_email_attempt_count_nonneg CHECK (email_attempt_count >= 0),
  email_last_attempt_at timestamptz NULL,
  email_last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_reports_distinct_users CHECK (reporter_id <> target_user_id)
);

CREATE INDEX IF NOT EXISTS idx_reports_status_created
  ON public.reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_reporter
  ON public.reports (reporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_email_pending
  ON public.reports (email_status, created_at DESC)
  WHERE email_notified = false;

-- 4.2 public.support_messages (Unified 001 + 004 + 005)
CREATE TABLE IF NOT EXISTS public.support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  sender_name text NOT NULL,
  sender_email text NOT NULL DEFAULT '',
  sender_phone text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'general'
    CHECK (category IN ('general', 'technical', 'report', 'suggestion', 'account')),
  attachment_path text NULL,
  subject text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'in_progress', 'replied', 'closed')),
  priority text NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assigned_admin_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  admin_reply text,
  replied_at timestamptz NULL,
  email_notified boolean NOT NULL DEFAULT false,
  email_notified_at timestamptz NULL,
  email_status text NOT NULL DEFAULT 'pending'
    CONSTRAINT chk_support_email_status_valid CHECK (email_status IN ('pending', 'sending', 'sent', 'failed')),
  email_attempt_count integer NOT NULL DEFAULT 0
    CONSTRAINT chk_support_email_attempt_count_nonneg CHECK (email_attempt_count >= 0),
  email_last_attempt_at timestamptz NULL,
  email_last_error text NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_status_created
  ON public.support_messages (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_user_created
  ON public.support_messages (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_email_pending
  ON public.support_messages (email_status, created_at DESC)
  WHERE email_notified = false;

-- 4.3 public.user_custom_stickers
CREATE TABLE IF NOT EXISTS public.user_custom_stickers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  image_url text NOT NULL,
  title text NOT NULL DEFAULT 'استيكر مخصص',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_custom_stickers_user_created
  ON public.user_custom_stickers (user_id, created_at DESC);

-- ============================================================================
-- 5. EXTERNAL PUSH, AUDIT, OTP & STORAGE CLEANUP (5 tables)
-- ============================================================================

-- 5.1 public.user_push_tokens (Unified 007 + 009)
CREATE TABLE IF NOT EXISTS public.user_push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  token text NOT NULL,
  platform text NOT NULL DEFAULT 'android'
    CHECK (platform IN ('android', 'ios', 'web')),
  device_label text,
  app_version text,
  is_active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_user_push_tokens_nonempty CHECK (length(trim(token)) >= 16 AND length(token) <= 4096),
  CONSTRAINT uq_user_push_tokens_user_token UNIQUE (user_id, token)
);

CREATE INDEX IF NOT EXISTS idx_user_push_tokens_user_active
  ON public.user_push_tokens (user_id, last_seen_at DESC)
  WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_user_push_tokens_token
  ON public.user_push_tokens (token);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_push_tokens_active_token
  ON public.user_push_tokens (token)
  WHERE is_active = true;

-- 5.2 public.push_notification_outbox (Unified 007 + 009; service_role only)
CREATE TABLE IF NOT EXISTS public.push_notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid UNIQUE REFERENCES public.notifications(id) ON DELETE CASCADE,
  recipient_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_user_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  event_type text NOT NULL
    CHECK (event_type IN ('new_message', 'contact_request', 'mating_approved', 'adoption_approved')),
  title text NOT NULL,
  body text NOT NULL,
  target_tab text NOT NULL DEFAULT 'chat',
  target_sub_tab text,
  target_conversation_id uuid REFERENCES public.conversations(id) ON DELETE CASCADE,
  target_request_id uuid REFERENCES public.contact_requests(id) ON DELETE CASCADE,
  target_pet_id uuid REFERENCES public.pets(id) ON DELETE SET NULL,
  dedupe_key text UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'skipped', 'failed')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts integer NOT NULL DEFAULT 5
    CONSTRAINT chk_push_outbox_max_attempts_valid CHECK (max_attempts BETWEEN 1 AND 20),
  next_retry_at timestamptz NULL,
  last_error text,
  sent_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_outbox_pending
  ON public.push_notification_outbox (status, created_at ASC)
  WHERE status IN ('pending', 'failed');
CREATE INDEX IF NOT EXISTS idx_push_outbox_recipient
  ON public.push_notification_outbox (recipient_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_push_outbox_retry_recovery
  ON public.push_notification_outbox (status, updated_at ASC)
  WHERE status IN ('pending', 'failed', 'processing');
CREATE INDEX IF NOT EXISTS idx_push_outbox_retry_due
  ON public.push_notification_outbox (next_retry_at ASC, created_at ASC)
  WHERE status = 'failed';

-- 5.3 public.account_deletion_otps (008; service_role only)
CREATE TABLE IF NOT EXISTS public.account_deletion_otps (
  user_id uuid PRIMARY KEY,
  otp_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 5.4 public.admin_moderation_logs (008; admin SELECT only)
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

-- 5.5 public.storage_cleanup_queue (Unified 009 + atomic worker columns)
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
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'deleted', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5
    CHECK (max_attempts BETWEEN 1 AND 20),
  next_retry_at timestamptz NULL,
  processing_started_at timestamptz NULL,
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
CREATE INDEX IF NOT EXISTS idx_storage_cleanup_retry_due
  ON public.storage_cleanup_queue (next_retry_at ASC, created_at ASC)
  WHERE status = 'failed';
CREATE INDEX IF NOT EXISTS idx_storage_cleanup_processing_stale
  ON public.storage_cleanup_queue (processing_started_at ASC)
  WHERE status = 'processing';

-- ============================================================================
-- 6. REALTIME PUBLICATION & REPLICA IDENTITY FULL
-- ============================================================================
ALTER TABLE public.contact_requests REPLICA IDENTITY FULL;
ALTER TABLE public.conversations REPLICA IDENTITY FULL;
ALTER TABLE public.conversation_user_state REPLICA IDENTITY FULL;
ALTER TABLE public.messages REPLICA IDENTITY FULL;
ALTER TABLE public.notifications REPLICA IDENTITY FULL;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'contact_requests',
    'conversations',
    'conversation_user_state',
    'messages',
    'notifications'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'supabase_realtime publication unavailable; skipping table registration: %', SQLERRM;
END
$$;

-- ============================================================================
-- 7. SCHEMA-AWARE OPTIONAL pg_trgm SEARCH INDEXES (Non-failing)
-- ============================================================================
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
