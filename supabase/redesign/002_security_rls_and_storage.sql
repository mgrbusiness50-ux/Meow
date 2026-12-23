-- ============================================================================
-- Meow Clean Security Baseline - 002_security_rls_and_storage.sql
--
-- Purpose:
--   Security helper functions, explicit table/column privileges, Row Level
--   Security on ALL 20 tables, and unified Storage buckets (exact byte limits
--   and MIME allowlists aligned with src/utils/sanitize.ts & Migration 008)
--   with path traversal guards and strict owner/participant policies.
--
-- IMPORTANT:
--   - Local design file ONLY. Run AFTER 001_clean_schema.sql on Staging.
-- ============================================================================

-- ============================================================================
-- 1. SECURITY HELPER FUNCTIONS FOR RLS (Tamper-resistant)
-- ============================================================================

-- Authoritative admin check against active public.profiles row only
-- (instant revocation upon role demotion or account archive; never trusts user_metadata).
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.deleted_at IS NULL
      AND p.role IN ('admin', 'moderator')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_not_blocked(user_1 uuid, user_2 uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    user_1 IS NOT NULL
    AND user_2 IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.blocked_users b
      WHERE (b.blocker_id = user_1 AND b.blocked_id = user_2)
         OR (b.blocker_id = user_2 AND b.blocked_id = user_1)
    );
$$;

CREATE OR REPLACE FUNCTION public.get_my_profile_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.deleted_at IS NULL;
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_not_blocked(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_not_blocked(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_my_profile_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_profile_role() TO authenticated, service_role;

-- ============================================================================
-- 2. EXPLICIT SCHEMA, TABLE & COLUMN PRIVILEGES
-- ============================================================================
-- Clean-slate revocation before explicit per-table/column grants
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_private_details TO authenticated;

GRANT SELECT, INSERT, UPDATE ON public.pets TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.group_adoption_members TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.health_records TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.saved_pets TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.contact_requests TO authenticated;

GRANT SELECT ON public.conversations TO authenticated;
GRANT SELECT, UPDATE ON public.conversation_user_state TO authenticated;

-- Granular client UPDATE on messages: status, deleted_at, text, edited_at only
GRANT SELECT, INSERT ON public.messages TO authenticated;
GRANT UPDATE (status, deleted_at, text, edited_at) ON public.messages TO authenticated;

GRANT SELECT, INSERT, UPDATE ON public.notifications TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.blocked_users TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.reports TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.support_messages TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.user_custom_stickers TO authenticated;

-- Granular client privileges on user_push_tokens:
-- inserts/transfers go strictly through register_my_push_token() RPC;
-- direct client UPDATE is limited to deactivation (is_active, updated_at).
GRANT SELECT, DELETE ON public.user_push_tokens TO authenticated;
GRANT UPDATE (is_active, updated_at) ON public.user_push_tokens TO authenticated;

-- Internal/server-only tables: strictly zero direct access for anon/authenticated
REVOKE ALL ON TABLE public.push_notification_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.push_notification_outbox TO service_role;

REVOKE ALL ON TABLE public.account_deletion_otps FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.account_deletion_otps TO service_role;

REVOKE ALL ON TABLE public.storage_cleanup_queue FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.storage_cleanup_queue TO service_role;

REVOKE ALL ON TABLE public.admin_moderation_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.admin_moderation_logs TO authenticated;
GRANT ALL ON TABLE public.admin_moderation_logs TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- ============================================================================
-- 3. ENABLE ROW LEVEL SECURITY ON ALL 20 TABLES
-- ============================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_private_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_adoption_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_pets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_user_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blocked_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_custom_stickers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_deletion_otps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_moderation_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_cleanup_queue ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 4. RLS POLICIES FOR ALL 20 TABLES
-- ============================================================================

-- 4.1 public.profiles
DROP POLICY IF EXISTS profiles_select_policy ON public.profiles;
CREATE POLICY profiles_select_policy ON public.profiles
  FOR SELECT TO authenticated
  USING (
    auth.uid() = id
    OR public.is_admin()
    OR (deleted_at IS NULL AND public.is_not_blocked(auth.uid(), id))
  );

DROP POLICY IF EXISTS profiles_insert_self ON public.profiles;
CREATE POLICY profiles_insert_self ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = id
    AND COALESCE(role, 'user') = 'user'
    AND deleted_at IS NULL
  );

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id AND deleted_at IS NULL)
  WITH CHECK (
    auth.uid() = id
    AND deleted_at IS NULL
    AND role IS NOT DISTINCT FROM public.get_my_profile_role()
  );

-- 4.2 public.user_private_details
DROP POLICY IF EXISTS private_details_select_policy ON public.user_private_details;
CREATE POLICY private_details_select_policy ON public.user_private_details
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());

DROP POLICY IF EXISTS private_details_insert_self ON public.user_private_details;
CREATE POLICY private_details_insert_self ON public.user_private_details
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS private_details_update_self ON public.user_private_details;
CREATE POLICY private_details_update_self ON public.user_private_details
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS private_details_delete_self ON public.user_private_details;
CREATE POLICY private_details_delete_self ON public.user_private_details
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 4.3 public.pets
DROP POLICY IF EXISTS pets_select_policy ON public.pets;
CREATE POLICY pets_select_policy ON public.pets
  FOR SELECT TO authenticated
  USING (
    auth.uid() = owner_id
    OR public.is_admin()
    OR (
      deleted_at IS NULL
      AND status IN ('mating', 'adoption')
      AND public.is_not_blocked(auth.uid(), owner_id)
    )
  );

DROP POLICY IF EXISTS pets_insert_owner ON public.pets;
CREATE POLICY pets_insert_owner ON public.pets
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = owner_id AND deleted_at IS NULL);

DROP POLICY IF EXISTS pets_update_owner ON public.pets;
CREATE POLICY pets_update_owner ON public.pets
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

-- 4.4 public.group_adoption_members
DROP POLICY IF EXISTS group_members_select_policy ON public.group_adoption_members;
CREATE POLICY group_members_select_policy ON public.group_adoption_members
  FOR SELECT TO authenticated
  USING (
    auth.uid() = owner_id
    OR public.is_admin()
    OR (
      deleted_at IS NULL
      AND EXISTS (
        SELECT 1
        FROM public.pets p
        WHERE p.id = group_pet_id
          AND p.deleted_at IS NULL
          AND p.status = 'adoption'
          AND p.adoption_type = 'group'
          AND public.is_not_blocked(auth.uid(), p.owner_id)
      )
    )
  );

DROP POLICY IF EXISTS group_members_insert_owner ON public.group_adoption_members;
CREATE POLICY group_members_insert_owner ON public.group_adoption_members
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = owner_id AND deleted_at IS NULL);

DROP POLICY IF EXISTS group_members_update_owner ON public.group_adoption_members;
CREATE POLICY group_members_update_owner ON public.group_adoption_members
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

-- 4.5 public.health_records
DROP POLICY IF EXISTS health_records_select_owner ON public.health_records;
CREATE POLICY health_records_select_owner ON public.health_records
  FOR SELECT TO authenticated
  USING ((auth.uid() = owner_id AND deleted_at IS NULL) OR public.is_admin());

DROP POLICY IF EXISTS health_records_insert_owner ON public.health_records;
CREATE POLICY health_records_insert_owner ON public.health_records
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = owner_id AND deleted_at IS NULL);

DROP POLICY IF EXISTS health_records_update_owner ON public.health_records;
CREATE POLICY health_records_update_owner ON public.health_records
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

-- 4.6 public.saved_pets
DROP POLICY IF EXISTS saved_pets_select_self ON public.saved_pets;
CREATE POLICY saved_pets_select_self ON public.saved_pets
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS saved_pets_insert_self ON public.saved_pets;
CREATE POLICY saved_pets_insert_self ON public.saved_pets
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1
      FROM public.pets p
      WHERE p.id = pet_id
        AND p.deleted_at IS NULL
        AND (
          p.owner_id = auth.uid()
          OR (p.status IN ('mating', 'adoption') AND public.is_not_blocked(auth.uid(), p.owner_id))
        )
    )
  );

DROP POLICY IF EXISTS saved_pets_delete_self ON public.saved_pets;
CREATE POLICY saved_pets_delete_self ON public.saved_pets
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 4.7 public.contact_requests
DROP POLICY IF EXISTS contact_requests_select_participants ON public.contact_requests;
CREATE POLICY contact_requests_select_participants ON public.contact_requests
  FOR SELECT TO authenticated
  USING (auth.uid() IN (sender_id, receiver_id) OR public.is_admin());

DROP POLICY IF EXISTS contact_requests_insert_sender ON public.contact_requests;
CREATE POLICY contact_requests_insert_sender ON public.contact_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = sender_id
    AND sender_id <> receiver_id
    AND status = 'pending'
    AND celebrated = false
    AND public.is_not_blocked(sender_id, receiver_id)
    AND ((type <> 'mating') OR (sender_pet_id IS NOT NULL))
  );

DROP POLICY IF EXISTS contact_requests_update_receiver ON public.contact_requests;
CREATE POLICY contact_requests_update_receiver ON public.contact_requests
  FOR UPDATE TO authenticated
  USING (auth.uid() = receiver_id AND status = 'pending')
  WITH CHECK (auth.uid() = receiver_id AND status IN ('accepted', 'rejected'));

DROP POLICY IF EXISTS contact_requests_update_sender ON public.contact_requests;
CREATE POLICY contact_requests_update_sender ON public.contact_requests
  FOR UPDATE TO authenticated
  USING (auth.uid() = sender_id AND status IN ('pending', 'accepted'))
  WITH CHECK (auth.uid() = sender_id AND status IN ('withdrawn', 'accepted'));

-- 4.8 public.conversations (Read-only for participants; mutations via SECURITY DEFINER triggers)
DROP POLICY IF EXISTS conversations_select_participants ON public.conversations;
CREATE POLICY conversations_select_participants ON public.conversations
  FOR SELECT TO authenticated
  USING (auth.uid() IN (user_a_id, user_b_id) OR public.is_admin());

-- 4.9 public.conversation_user_state (Per-user isolation)
DROP POLICY IF EXISTS conv_user_state_select_self ON public.conversation_user_state;
CREATE POLICY conv_user_state_select_self ON public.conversation_user_state
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS conv_user_state_update_self ON public.conversation_user_state;
CREATE POLICY conv_user_state_update_self ON public.conversation_user_state
  FOR UPDATE TO authenticated
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = conversation_id
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  )
  WITH CHECK (auth.uid() = user_id);

-- 4.10 public.messages (Hidden cutoff + insert + granular soft-delete/edit/read policies)
DROP POLICY IF EXISTS messages_select_participant_after_hide ON public.messages;
CREATE POLICY messages_select_participant_after_hide ON public.messages
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.conversations c
      LEFT JOIN public.conversation_user_state cus
        ON cus.conversation_id = c.id AND cus.user_id = auth.uid()
      WHERE c.id = messages.conversation_id
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
        AND (cus.hidden_at IS NULL OR messages.created_at > cus.hidden_at)
    )
  );

DROP POLICY IF EXISTS messages_insert_participant ON public.messages;
CREATE POLICY messages_insert_participant ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    is_system = false
    AND auth.uid() = sender_id
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
        AND public.is_not_blocked(c.user_a_id, c.user_b_id)
    )
  );

DROP POLICY IF EXISTS messages_update_sender_soft_delete ON public.messages;
CREATE POLICY messages_update_sender_soft_delete ON public.messages
  FOR UPDATE TO authenticated
  USING (
    is_system = false
    AND auth.uid() = sender_id
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  )
  WITH CHECK (
    auth.uid() = sender_id
    AND deleted_at IS NOT NULL
  );

DROP POLICY IF EXISTS messages_update_sender_edit ON public.messages;
CREATE POLICY messages_update_sender_edit ON public.messages
  FOR UPDATE TO authenticated
  USING (
    is_system = false
    AND auth.uid() = sender_id
    AND type = 'text'
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
        AND public.is_not_blocked(c.user_a_id, c.user_b_id)
    )
  )
  WITH CHECK (
    is_system = false
    AND auth.uid() = sender_id
    AND type = 'text'
    AND deleted_at IS NULL
    AND edited_at IS NOT NULL
    AND length(trim(COALESCE(text, ''))) > 0
  );

DROP POLICY IF EXISTS messages_update_recipient_read ON public.messages;
CREATE POLICY messages_update_recipient_read ON public.messages
  FOR UPDATE TO authenticated
  USING (
    is_system = false
    AND auth.uid() <> sender_id
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  )
  WITH CHECK (status IN ('delivered', 'read'));

-- 4.11 public.notifications
DROP POLICY IF EXISTS notifications_select_self ON public.notifications;
CREATE POLICY notifications_select_self ON public.notifications
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS notifications_insert_system_self ON public.notifications;
CREATE POLICY notifications_insert_system_self ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND type = 'system');

DROP POLICY IF EXISTS notifications_update_self ON public.notifications;
CREATE POLICY notifications_update_self ON public.notifications
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 4.12 public.blocked_users
DROP POLICY IF EXISTS blocked_users_select_blocker ON public.blocked_users;
CREATE POLICY blocked_users_select_blocker ON public.blocked_users
  FOR SELECT TO authenticated
  USING (auth.uid() = blocker_id);

DROP POLICY IF EXISTS blocked_users_insert_blocker ON public.blocked_users;
CREATE POLICY blocked_users_insert_blocker ON public.blocked_users
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = blocker_id AND blocker_id <> blocked_id);

DROP POLICY IF EXISTS blocked_users_delete_blocker ON public.blocked_users;
CREATE POLICY blocked_users_delete_blocker ON public.blocked_users
  FOR DELETE TO authenticated
  USING (auth.uid() = blocker_id);

-- 4.13 public.reports
DROP POLICY IF EXISTS reports_select_reporter_or_admin ON public.reports;
CREATE POLICY reports_select_reporter_or_admin ON public.reports
  FOR SELECT TO authenticated
  USING (auth.uid() = reporter_id OR public.is_admin());

DROP POLICY IF EXISTS reports_insert_reporter ON public.reports;
CREATE POLICY reports_insert_reporter ON public.reports
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = reporter_id
    AND reporter_id <> target_user_id
    AND status = 'pending_review'
    AND reviewed_by IS NULL
    AND admin_notes IS NULL
    AND email_notified = false
    AND email_notified_at IS NULL
  );

DROP POLICY IF EXISTS reports_update_admin_only ON public.reports;
CREATE POLICY reports_update_admin_only ON public.reports
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 4.14 public.support_messages
DROP POLICY IF EXISTS support_messages_select_owner_or_admin ON public.support_messages;
CREATE POLICY support_messages_select_owner_or_admin ON public.support_messages
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());

DROP POLICY IF EXISTS support_messages_insert_owner ON public.support_messages;
CREATE POLICY support_messages_insert_owner ON public.support_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND status = 'new'
    AND priority = 'normal'
    AND assigned_admin_id IS NULL
    AND admin_reply IS NULL
    AND replied_at IS NULL
    AND email_notified = false
    AND email_notified_at IS NULL
  );

DROP POLICY IF EXISTS support_messages_update_admin_only ON public.support_messages;
CREATE POLICY support_messages_update_admin_only ON public.support_messages
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 4.15 public.user_custom_stickers
DROP POLICY IF EXISTS custom_stickers_select_self ON public.user_custom_stickers;
CREATE POLICY custom_stickers_select_self ON public.user_custom_stickers
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS custom_stickers_insert_self ON public.user_custom_stickers;
CREATE POLICY custom_stickers_insert_self ON public.user_custom_stickers
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS custom_stickers_delete_self ON public.user_custom_stickers;
CREATE POLICY custom_stickers_delete_self ON public.user_custom_stickers
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 4.16 public.user_push_tokens (Inserts/transfers strictly via register_my_push_token RPC)
DROP POLICY IF EXISTS user_push_tokens_select_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_select_own ON public.user_push_tokens
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS user_push_tokens_insert_own ON public.user_push_tokens;

DROP POLICY IF EXISTS user_push_tokens_update_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_update_own ON public.user_push_tokens
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id AND is_active = false);

DROP POLICY IF EXISTS user_push_tokens_delete_own ON public.user_push_tokens;
CREATE POLICY user_push_tokens_delete_own ON public.user_push_tokens
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- 4.17 public.admin_moderation_logs (Admin SELECT only; writes strictly via service_role RPCs)
DROP POLICY IF EXISTS admin_moderation_logs_select_admin ON public.admin_moderation_logs;
CREATE POLICY admin_moderation_logs_select_admin ON public.admin_moderation_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- 4.18–4.20 push_notification_outbox, account_deletion_otps, storage_cleanup_queue:
-- ZERO anon/authenticated policies (default deny; accessed solely via service_role).

-- ============================================================================
-- 5. UNIFIED STORAGE BUCKETS (6 buckets, exact limits & MIMEs + traversal guard)
-- ============================================================================

-- 5.1 Public avatars (5 MB)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'avatars',
  'avatars',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif'];

-- Public URLs are served by Supabase without a public SELECT policy on storage.objects;
-- scope metadata SELECT to authenticated owners to block bucket enumeration while keeping upsert/remove working.
DROP POLICY IF EXISTS avatars_select_public ON storage.objects;
DROP POLICY IF EXISTS avatars_select_owner ON storage.objects;
CREATE POLICY avatars_select_owner ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'avatars'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS avatars_insert_owner ON storage.objects;
CREATE POLICY avatars_insert_owner ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS avatars_update_owner ON storage.objects;
CREATE POLICY avatars_update_owner ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS avatars_delete_owner ON storage.objects;
CREATE POLICY avatars_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- 5.2 Public pet-photos (12 MB)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'pet-photos',
  'pet-photos',
  true,
  12582912,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = true,
  file_size_limit = 12582912,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif'];

DROP POLICY IF EXISTS pet_photos_select_public ON storage.objects;
DROP POLICY IF EXISTS pet_photos_select_owner ON storage.objects;
CREATE POLICY pet_photos_select_owner ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'pet-photos'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS pet_photos_insert_owner ON storage.objects;
CREATE POLICY pet_photos_insert_owner ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'pet-photos'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS pet_photos_update_owner ON storage.objects;
CREATE POLICY pet_photos_update_owner ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'pet-photos'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'pet-photos'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS pet_photos_delete_owner ON storage.objects;
CREATE POLICY pet_photos_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'pet-photos'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- 5.3 Public custom-stickers (4 MB)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'custom-stickers',
  'custom-stickers',
  true,
  4194304,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = true,
  file_size_limit = 4194304,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif'];

DROP POLICY IF EXISTS custom_stickers_select_public ON storage.objects;
DROP POLICY IF EXISTS custom_stickers_select_owner ON storage.objects;
CREATE POLICY custom_stickers_select_owner ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'custom-stickers'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS custom_stickers_insert_owner ON storage.objects;
CREATE POLICY custom_stickers_insert_owner ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'custom-stickers'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS custom_stickers_delete_owner ON storage.objects;
CREATE POLICY custom_stickers_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'custom-stickers'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- 5.4 Private support-attachments (12 MB)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'support-attachments',
  'support-attachments',
  false,
  12582912,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 12582912,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif'];

DROP POLICY IF EXISTS support_attachments_select_owner ON storage.objects;
CREATE POLICY support_attachments_select_owner ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'support-attachments'
    AND name NOT LIKE '%..%'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS support_attachments_insert_owner ON storage.objects;
CREATE POLICY support_attachments_insert_owner ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'support-attachments'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS support_attachments_delete_owner ON storage.objects;
CREATE POLICY support_attachments_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'support-attachments'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- 5.5 Private report-attachments (8 MB)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'report-attachments',
  'report-attachments',
  false,
  8388608,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 8388608,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif'];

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

-- 5.6 Private chat-media (25 MB; path: <conversation_id>/<auth.uid()>/<filename>)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'chat-media',
  'chat-media',
  false,
  26214400,
  ARRAY[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif',
    'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp', 'video/x-m4v',
    'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/mpeg', 'audio/mp3',
    'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/3gpp', 'audio/amr',
    'application/pdf', 'text/plain', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 26214400,
  allowed_mime_types = ARRAY[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif',
    'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp', 'video/x-m4v',
    'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/mpeg', 'audio/mp3',
    'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/3gpp', 'audio/amr',
    'application/pdf', 'text/plain', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ];

DROP POLICY IF EXISTS chat_media_select_participants ON storage.objects;
CREATE POLICY chat_media_select_participants ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND name NOT LIKE '%..%'
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id::text = (storage.foldername(name))[1]
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  );

DROP POLICY IF EXISTS chat_media_insert_participants ON storage.objects;
CREATE POLICY chat_media_insert_participants ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'chat-media'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[2] = auth.uid()::text
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id::text = (storage.foldername(name))[1]
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
        AND public.is_not_blocked(c.user_a_id, c.user_b_id)
    )
  );

DROP POLICY IF EXISTS chat_media_delete_owner ON storage.objects;
CREATE POLICY chat_media_delete_owner ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[2] = auth.uid()::text
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      WHERE c.id::text = (storage.foldername(name))[1]
        AND auth.uid() IN (c.user_a_id, c.user_b_id)
    )
  );
