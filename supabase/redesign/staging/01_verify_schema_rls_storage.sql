-- ============================================================================
-- Meow — Read-Only Structural Verification for New Supabase Staging DB
-- Checks:
--   1. All 20 public tables exist
--   2. Row Level Security enabled on all 20 tables
--   3. Zero anon/authenticated access on internal tables + anon revoked across
--      public tables + granular messages & user_push_tokens grants + RLS policies
--   4. All 43 functions exist (no overloading), SECURITY DEFINER sets search_path=public,
--      service_role-only RPCs revoked from anon/authenticated, and client RPCs granted
--   5. All 36 triggers exist (35 on public.*, 1 on auth.users)
--   6. All 6 Storage Buckets exist with exact public flag, byte limit, exact MIME list,
--      and required storage.objects RLS policies (zero public listing policies)
--   7. All 5 Realtime tables registered in public schema with REPLICA IDENTITY FULL
--
-- Purely read-only (SELECT only). Safe to re-run at any time.
-- ============================================================================

WITH expected_tables(tbl) AS (
  VALUES
    ('profiles'), ('user_private_details'), ('pets'), ('group_adoption_members'),
    ('health_records'), ('saved_pets'), ('contact_requests'), ('conversations'),
    ('conversation_user_state'), ('messages'), ('notifications'), ('blocked_users'),
    ('reports'), ('support_messages'), ('user_custom_stickers'), ('user_push_tokens'),
    ('push_notification_outbox'), ('account_deletion_otps'), ('admin_moderation_logs'),
    ('storage_cleanup_queue')
),
expected_internal_no_client(tbl) AS (
  VALUES
    ('push_notification_outbox'),
    ('account_deletion_otps'),
    ('storage_cleanup_queue')
),
expected_buckets(bucket_id, is_public, max_bytes, expected_mimes) AS (
  VALUES
    (
      'avatars', true, 5242880::bigint,
      ARRAY['image/avif', 'image/gif', 'image/heic', 'image/heif', 'image/jpeg', 'image/png', 'image/webp']
    ),
    (
      'pet-photos', true, 12582912::bigint,
      ARRAY['image/avif', 'image/gif', 'image/heic', 'image/heif', 'image/jpeg', 'image/png', 'image/webp']
    ),
    (
      'custom-stickers', true, 4194304::bigint,
      ARRAY['image/avif', 'image/gif', 'image/heic', 'image/heif', 'image/jpeg', 'image/png', 'image/webp']
    ),
    (
      'support-attachments', false, 12582912::bigint,
      ARRAY['image/avif', 'image/gif', 'image/heic', 'image/heif', 'image/jpeg', 'image/png', 'image/webp']
    ),
    (
      'report-attachments', false, 8388608::bigint,
      ARRAY['image/avif', 'image/gif', 'image/heic', 'image/heif', 'image/jpeg', 'image/png', 'image/webp']
    ),
    (
      'chat-media', false, 26214400::bigint,
      ARRAY[
        'application/msword', 'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'audio/3gpp', 'audio/aac', 'audio/amr', 'audio/mp3', 'audio/mp4',
        'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/x-m4a', 'audio/x-wav',
        'image/avif', 'image/gif', 'image/heic', 'image/heif', 'image/jpeg', 'image/png', 'image/webp',
        'text/plain', 'video/3gpp', 'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'
      ]
    )
),
expected_storage_policies(policy_name) AS (
  VALUES
    ('avatars_select_owner'), ('avatars_insert_owner'), ('avatars_update_owner'), ('avatars_delete_owner'),
    ('pet_photos_select_owner'), ('pet_photos_insert_owner'), ('pet_photos_update_owner'), ('pet_photos_delete_owner'),
    ('custom_stickers_select_owner'), ('custom_stickers_insert_owner'), ('custom_stickers_delete_owner'),
    ('support_attachments_select_owner'), ('support_attachments_insert_owner'), ('support_attachments_delete_owner'),
    ('report_attachments_select_owner'), ('report_attachments_insert_owner'), ('report_attachments_delete_owner'),
    ('chat_media_select_participants'), ('chat_media_insert_participants'), ('chat_media_delete_owner')
),
expected_realtime(tbl) AS (
  VALUES
    ('contact_requests'), ('conversations'), ('conversation_user_state'),
    ('messages'), ('notifications')
),
expected_functions(fn_name) AS (
  VALUES
    ('is_admin'), ('is_not_blocked'), ('get_my_profile_role'),
    ('set_updated_at'), ('sync_profile_privacy_flags'), ('protect_profile_role'),
    ('handle_new_auth_user'),
    ('get_owner_phone_if_allowed'), ('hide_conversation_for_me'),
    ('mark_conversation_read'), ('mark_messages_delivered'),
    ('handle_pet_soft_delete'), ('cascade_pet_soft_delete'), ('validate_group_adoption_member'),
    ('validate_contact_request_insert'), ('validate_contact_request_update'),
    ('handle_contact_request_created'), ('handle_contact_request_accepted'),
    ('ensure_conversation_user_state_rows'), ('validate_message_insert'),
    ('protect_message_update'), ('handle_new_message_events'),
    ('sync_conversation_last_message_on_message_update'),
    ('protect_conversation_user_state'), ('protect_notification_update'),
    ('enforce_report_rate_limit'), ('enforce_support_message_rate_limit'),
    ('protect_report_immutable_fields'), ('protect_support_message_fields'),
    ('register_my_push_token'), ('enqueue_external_push_for_notification'),
    ('set_push_outbox_retry_schedule'), ('requeue_retryable_push_outbox'),
    ('prune_completed_push_outbox'),
    ('decode_uri_component_safe'), ('extract_storage_object_path'),
    ('enqueue_pet_storage_paths_for_cleanup'), ('enqueue_user_storage_paths_for_cleanup'),
    ('set_storage_cleanup_retry_schedule'), ('requeue_retryable_storage_cleanup'),
    ('claim_pending_storage_cleanup'),
    ('execute_user_account_archive'), ('admin_soft_delete_pet')
),
expected_service_only_rpcs(signature) AS (
  VALUES
    ('public.execute_user_account_archive(uuid,uuid,text)'),
    ('public.admin_soft_delete_pet(uuid,uuid,text)'),
    ('public.enqueue_pet_storage_paths_for_cleanup(uuid)'),
    ('public.enqueue_user_storage_paths_for_cleanup(uuid)'),
    ('public.requeue_retryable_push_outbox(integer,integer)'),
    ('public.prune_completed_push_outbox(integer)'),
    ('public.requeue_retryable_storage_cleanup(integer)'),
    ('public.claim_pending_storage_cleanup(integer,integer)')
),
expected_client_rpcs(signature) AS (
  VALUES
    ('public.get_owner_phone_if_allowed(uuid)'),
    ('public.hide_conversation_for_me(uuid)'),
    ('public.mark_conversation_read(uuid)'),
    ('public.mark_messages_delivered(uuid)'),
    ('public.register_my_push_token(text,text,text)')
),
expected_triggers(schema_name, table_name, trigger_name) AS (
  VALUES
    ('auth', 'users', 'trg_auth_user_created'),
    ('public', 'profiles', 'trg_profiles_updated_at'),
    ('public', 'user_private_details', 'trg_private_details_updated_at'),
    ('public', 'pets', 'trg_pets_updated_at'),
    ('public', 'group_adoption_members', 'trg_group_members_updated_at'),
    ('public', 'health_records', 'trg_health_records_updated_at'),
    ('public', 'contact_requests', 'trg_contact_requests_updated_at'),
    ('public', 'conversations', 'trg_conversations_updated_at'),
    ('public', 'conversation_user_state', 'trg_conv_user_state_updated_at'),
    ('public', 'reports', 'trg_reports_updated_at'),
    ('public', 'support_messages', 'trg_support_messages_updated_at'),
    ('public', 'user_push_tokens', 'trg_user_push_tokens_updated_at'),
    ('public', 'push_notification_outbox', 'trg_push_outbox_updated_at'),
    ('public', 'profiles', 'trg_profiles_privacy_sync'),
    ('public', 'profiles', 'trg_profiles_protect_role'),
    ('public', 'pets', 'trg_pets_soft_delete'),
    ('public', 'pets', 'trg_pets_soft_delete_cascade'),
    ('public', 'group_adoption_members', 'trg_group_members_validate'),
    ('public', 'contact_requests', 'trg_contact_requests_validate_insert'),
    ('public', 'contact_requests', 'trg_contact_requests_validate_update'),
    ('public', 'contact_requests', 'trg_contact_requests_created_notif'),
    ('public', 'contact_requests', 'trg_contact_requests_accepted'),
    ('public', 'conversations', 'trg_conversations_ensure_user_state'),
    ('public', 'messages', 'trg_messages_validate_insert'),
    ('public', 'messages', 'trg_messages_protect_update'),
    ('public', 'messages', 'trg_messages_after_insert'),
    ('public', 'messages', 'trg_messages_after_update_sync_last_msg'),
    ('public', 'conversation_user_state', 'trg_conv_user_state_protect'),
    ('public', 'notifications', 'trg_notifications_protect_update'),
    ('public', 'notifications', 'trg_notifications_enqueue_push'),
    ('public', 'reports', 'trg_reports_rate_limit'),
    ('public', 'reports', 'trg_reports_protect_fields'),
    ('public', 'support_messages', 'trg_support_messages_rate_limit'),
    ('public', 'support_messages', 'trg_support_messages_protect_fields'),
    ('public', 'push_notification_outbox', 'trg_push_outbox_retry_schedule'),
    ('public', 'storage_cleanup_queue', 'trg_storage_cleanup_retry_schedule')
),
checks AS (
  -- 1. Tables count & existence
  SELECT
    'tables' AS check_group,
    'all_20_tables_exist' AS check_name,
    CASE WHEN (
      SELECT count(*)
      FROM expected_tables e
      JOIN information_schema.tables t
        ON t.table_schema = 'public' AND t.table_name = e.tbl AND t.table_type = 'BASE TABLE'
    ) = 20 THEN 'PASS' ELSE 'FAIL' END AS status,
    (
      SELECT count(*)::text || '/20 found'
      FROM expected_tables e
      JOIN information_schema.tables t
        ON t.table_schema = 'public' AND t.table_name = e.tbl AND t.table_type = 'BASE TABLE'
    ) AS details

  UNION ALL
  -- 2. RLS enabled on all 20 tables
  SELECT
    'rls',
    'rls_enabled_all_20_tables',
    CASE WHEN (
      SELECT count(*)
      FROM expected_tables e
      JOIN pg_class c ON c.relname = e.tbl
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      WHERE c.relrowsecurity = true
    ) = 20 THEN 'PASS' ELSE 'FAIL' END,
    (
      SELECT count(*)::text || '/20 with RLS'
      FROM expected_tables e
      JOIN pg_class c ON c.relname = e.tbl
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      WHERE c.relrowsecurity = true
    )

  UNION ALL
  -- 3. Internal tables blocked from anon/authenticated
  SELECT
    'rls',
    'internal_table_no_client_access:' || e.tbl,
    CASE WHEN NOT has_table_privilege('anon', 'public.' || e.tbl, 'SELECT,INSERT,UPDATE,DELETE')
          AND NOT has_table_privilege('authenticated', 'public.' || e.tbl, 'SELECT,INSERT,UPDATE,DELETE')
         THEN 'PASS' ELSE 'FAIL' END,
    'anon+authenticated must have zero privileges'
  FROM expected_internal_no_client e

  UNION ALL
  -- 4. admin_moderation_logs is SELECT-only for authenticated
  SELECT
    'rls',
    'admin_moderation_logs_read_only_auth',
    CASE WHEN NOT has_table_privilege('anon', 'public.admin_moderation_logs', 'SELECT,INSERT,UPDATE,DELETE')
          AND has_table_privilege('authenticated', 'public.admin_moderation_logs', 'SELECT')
          AND NOT has_table_privilege('authenticated', 'public.admin_moderation_logs', 'INSERT,UPDATE,DELETE')
         THEN 'PASS' ELSE 'FAIL' END,
    'authenticated=SELECT only (RLS admin-gated); zero writes'

  UNION ALL
  -- 5. messages granular UPDATE & no DELETE for authenticated
  SELECT
    'rls',
    'messages_granular_column_update',
    CASE WHEN NOT has_table_privilege('authenticated', 'public.messages', 'DELETE')
          AND has_column_privilege('authenticated', 'public.messages', 'status', 'UPDATE')
          AND has_column_privilege('authenticated', 'public.messages', 'deleted_at', 'UPDATE')
          AND has_column_privilege('authenticated', 'public.messages', 'text', 'UPDATE')
          AND has_column_privilege('authenticated', 'public.messages', 'edited_at', 'UPDATE')
          AND NOT has_column_privilege('authenticated', 'public.messages', 'sender_id', 'UPDATE')
          AND NOT has_column_privilege('authenticated', 'public.messages', 'file_url', 'UPDATE')
         THEN 'PASS' ELSE 'FAIL' END,
    'UPDATE limited to status/deleted_at/text/edited_at'

  UNION ALL
  -- 5b. user_push_tokens tightened privileges (no direct INSERT; UPDATE limited to is_active, updated_at)
  SELECT
    'rls',
    'user_push_tokens_tightened_grants',
    CASE WHEN NOT has_table_privilege('anon', 'public.user_push_tokens', 'SELECT,INSERT,UPDATE,DELETE')
          AND has_table_privilege('authenticated', 'public.user_push_tokens', 'SELECT')
          AND has_table_privilege('authenticated', 'public.user_push_tokens', 'DELETE')
          AND NOT has_table_privilege('authenticated', 'public.user_push_tokens', 'INSERT')
          AND has_column_privilege('authenticated', 'public.user_push_tokens', 'is_active', 'UPDATE')
          AND has_column_privilege('authenticated', 'public.user_push_tokens', 'updated_at', 'UPDATE')
          AND NOT has_column_privilege('authenticated', 'public.user_push_tokens', 'user_id', 'UPDATE')
          AND NOT has_column_privilege('authenticated', 'public.user_push_tokens', 'token', 'UPDATE')
          AND NOT EXISTS (
            SELECT 1 FROM pg_policies p
            WHERE p.schemaname = 'public'
              AND p.tablename = 'user_push_tokens'
              AND p.policyname = 'user_push_tokens_insert_own'
          )
         THEN 'PASS' ELSE 'FAIL' END,
    'SELECT/DELETE + UPDATE(is_active,updated_at) only; inserts via RPC'

  UNION ALL
  -- 5c. Zero anon table privileges across all 20 public tables
  SELECT
    'rls',
    'anon_zero_table_privileges',
    CASE WHEN (
      SELECT count(*)
      FROM expected_tables e
      WHERE has_table_privilege('anon', 'public.' || e.tbl, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    ) = 0 THEN 'PASS' ELSE 'FAIL' END,
    '0/20 tables accessible to anon'

  UNION ALL
  -- 5d. Every non-internal table has >=1 RLS policy; internal tables have 0
  SELECT
    'rls',
    'rls_policy_presence_all_20_tables',
    CASE WHEN (
      SELECT count(*)
      FROM expected_tables e
      WHERE (
        e.tbl IN (SELECT tbl FROM expected_internal_no_client)
        AND (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = e.tbl) = 0
      ) OR (
        e.tbl NOT IN (SELECT tbl FROM expected_internal_no_client)
        AND (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = e.tbl) >= 1
      )
    ) = 20 THEN 'PASS' ELSE 'FAIL' END,
    (
      SELECT count(*)::text || '/20 tables match expected policy presence'
      FROM expected_tables e
      WHERE (
        e.tbl IN (SELECT tbl FROM expected_internal_no_client)
        AND (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = e.tbl) = 0
      ) OR (
        e.tbl NOT IN (SELECT tbl FROM expected_internal_no_client)
        AND (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = e.tbl) >= 1
      )
    )

  UNION ALL
  -- 6. All 43 functions exist without accidental overloading
  SELECT
    'functions',
    'all_43_functions_exist',
    CASE WHEN (
      SELECT count(DISTINCT p.proname)
      FROM expected_functions e
      JOIN pg_proc p ON p.proname = e.fn_name
      JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
    ) = 43
    AND (
      SELECT count(*)
      FROM expected_functions e
      JOIN pg_proc p ON p.proname = e.fn_name
      JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
    ) = 43 THEN 'PASS' ELSE 'FAIL' END,
    (
      SELECT count(DISTINCT p.proname)::text || ' distinct, ' || count(*)::text || ' total (expect 43/43)'
      FROM expected_functions e
      JOIN pg_proc p ON p.proname = e.fn_name
      JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
    )

  UNION ALL
  -- 7. Every SECURITY DEFINER function sets search_path=public
  SELECT
    'functions',
    'secdef_search_path_locked',
    CASE WHEN (
      SELECT count(*)
      FROM expected_functions e
      JOIN pg_proc p ON p.proname = e.fn_name
      JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
      WHERE p.prosecdef = true
        AND NOT EXISTS (
          SELECT 1
          FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg
          WHERE cfg = 'search_path=public'
        )
    ) = 0 THEN 'PASS' ELSE 'FAIL' END,
    '0 SECURITY DEFINER functions without search_path=public'

  UNION ALL
  -- 8. service_role-only RPCs revoked from anon/authenticated
  SELECT
    'rpc_privileges',
    'service_only:' || e.signature,
    CASE WHEN to_regprocedure(e.signature) IS NOT NULL
          AND NOT has_function_privilege('anon', to_regprocedure(e.signature), 'EXECUTE')
          AND NOT has_function_privilege('authenticated', to_regprocedure(e.signature), 'EXECUTE')
          AND has_function_privilege('service_role', to_regprocedure(e.signature), 'EXECUTE')
         THEN 'PASS' ELSE 'FAIL' END,
    'EXECUTE granted to service_role only'
  FROM expected_service_only_rpcs e

  UNION ALL
  -- 8b. Client RPCs revoked from anon and granted to authenticated
  SELECT
    'rpc_privileges',
    'client_rpc:' || e.signature,
    CASE WHEN to_regprocedure(e.signature) IS NOT NULL
          AND NOT has_function_privilege('anon', to_regprocedure(e.signature), 'EXECUTE')
          AND has_function_privilege('authenticated', to_regprocedure(e.signature), 'EXECUTE')
         THEN 'PASS' ELSE 'FAIL' END,
    'EXECUTE granted to authenticated, revoked from anon'
  FROM expected_client_rpcs e

  UNION ALL
  -- 9. All 36 triggers exist
  SELECT
    'triggers',
    'all_36_triggers_exist',
    CASE WHEN (
      SELECT count(*)
      FROM expected_triggers e
      JOIN pg_trigger t ON t.tgname = e.trigger_name AND NOT t.tgisinternal
      JOIN pg_class c ON c.oid = t.tgrelid AND c.relname = e.table_name
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = e.schema_name
    ) = 36 THEN 'PASS' ELSE 'FAIL' END,
    (
      SELECT count(*)::text || '/36 found'
      FROM expected_triggers e
      JOIN pg_trigger t ON t.tgname = e.trigger_name AND NOT t.tgisinternal
      JOIN pg_class c ON c.oid = t.tgrelid AND c.relname = e.table_name
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = e.schema_name
    )

  UNION ALL
  -- 10. All 6 Storage buckets match public flag, max byte size & exact MIME allowlist
  SELECT
    'storage',
    'bucket:' || e.bucket_id,
    CASE WHEN b.id IS NOT NULL
          AND b.public = e.is_public
          AND b.file_size_limit = e.max_bytes
          AND (
            SELECT array_agg(m ORDER BY m COLLATE "C")
            FROM unnest(COALESCE(b.allowed_mime_types, ARRAY[]::text[])) m
          ) = e.expected_mimes
         THEN 'PASS' ELSE 'FAIL' END,
    COALESCE(
      'public=' || b.public::text || ', limit=' || b.file_size_limit::text || ', mimes=' || COALESCE(array_length(b.allowed_mime_types, 1), 0)::text || '/' || array_length(e.expected_mimes, 1)::text,
      'MISSING BUCKET'
    )
  FROM expected_buckets e
  LEFT JOIN storage.buckets b ON b.id = e.bucket_id

  UNION ALL
  -- 10b. All expected storage.objects RLS policies exist
  SELECT
    'storage_policies',
    'all_20_storage_policies_exist',
    CASE WHEN (
      SELECT count(*)
      FROM expected_storage_policies ep
      JOIN pg_policies p
        ON p.schemaname = 'storage'
       AND p.tablename = 'objects'
       AND p.policyname = ep.policy_name
    ) = 20 THEN 'PASS' ELSE 'FAIL' END,
    (
      SELECT count(*)::text || '/20 storage.objects policies found'
      FROM expected_storage_policies ep
      JOIN pg_policies p
        ON p.schemaname = 'storage'
       AND p.tablename = 'objects'
       AND p.policyname = ep.policy_name
    )

  UNION ALL
  -- 10c. Zero anonymous/public SELECT listing policies remain on public buckets
  SELECT
    'storage_policies',
    'no_public_bucket_listing_select',
    CASE WHEN (
      SELECT count(*)
      FROM pg_policies p
      WHERE p.schemaname = 'storage'
        AND p.tablename = 'objects'
        AND p.cmd = 'SELECT'
        AND p.policyname IN ('avatars_select_public', 'pet_photos_select_public', 'custom_stickers_select_public')
    ) = 0 THEN 'PASS' ELSE 'FAIL' END,
    '0 legacy public SELECT listing policies on storage.objects'

  UNION ALL
  -- 11. All 5 Realtime tables registered in public schema & REPLICA IDENTITY FULL
  SELECT
    'realtime',
    'realtime_table:' || e.tbl,
    CASE WHEN EXISTS (
           SELECT 1 FROM pg_publication_tables pt
           WHERE pt.pubname = 'supabase_realtime'
             AND pt.schemaname = 'public'
             AND pt.tablename = e.tbl
         )
         AND c.relreplident = 'f'
         THEN 'PASS' ELSE 'FAIL' END,
    'in supabase_realtime + REPLICA IDENTITY FULL'
  FROM expected_realtime e
  LEFT JOIN (
    SELECT cl.relname, cl.relreplident
    FROM pg_class cl
    JOIN pg_namespace ns ON ns.oid = cl.relnamespace AND ns.nspname = 'public'
  ) c ON c.relname = e.tbl
)
SELECT check_group, check_name, status, details
FROM checks
ORDER BY check_group, check_name;
