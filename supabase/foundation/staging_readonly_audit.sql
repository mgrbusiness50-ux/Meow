-- ============================================================================
-- Meow Staging — Read-Only Comprehensive Database Audit
-- File:   supabase/foundation/staging_readonly_audit.sql
-- Target: meow-staging (expected ref: xpqddjbccaqqygrmhkme)
-- Source of Truth: supabase/foundation/001..008
-- Mode:   STRICTLY READ-ONLY (single WITH ... SELECT statement).
--
-- SAFETY & LIMITATIONS (READ CAREFULLY):
--   * ZERO writes: NO INSERT, UPDATE, DELETE, TRUNCATE, ALTER, CREATE, DROP,
--     GRANT, REVOKE, SET, DO blocks, or mutating RPC calls.
--   * Dynamic reads use query_to_xml(..., false, false, '') + XMLTABLE()
--     (PostgreSQL 10+; Supabase uses PG 15/17), each guarded by:
--       1. schema USAGE privilege (has_schema_privilege)
--       2. table SELECT privilege (has_table_privilege)
--       3. required column existence (pg_attribute, non-dropped)
--       4. data-type guard where needed (e.g., schema_metadata.value is jsonb)
--   * HONEST DISCLAIMER: PostgreSQL does NOT formally guarantee CASE
--     short-circuiting in all planner edge cases, nor can a single read-only
--     SQL query guarantee zero runtime errors if a relation is a broken view,
--     undergoes concurrent DDL, contains illegal XML 1.0 control characters,
--     or fails inside a custom rule/type. When guards detect missing objects,
--     privileges, or columns, items are reported as 'NOT CHECKABLE'.
--   * ZERO secrets, PII, emails, phones, tokens, OTP hashes, Cron commands,
--     job names, Webhook URLs/headers/tgargs, or user message content are
--     selected or projected.
--   * If run by a role without BYPASSRLS/superuser, row counts on
--     RLS-protected tables may reflect only rows visible to that role (flagged
--     in 01_environment.current_role_and_rls_scope).
--   * A single read-only SQL query CANNOT prove:
--       - Supabase Edge Function deployment, version, or verify_jwt setting
--       - Supabase Secrets (EMAIL_PROVIDER=brevo, FIREBASE_SERVICE_ACCOUNT_JSON,
--         PUSH_WEBHOOK_SECRET, BACKGROUND_JOBS_SECRET, ALLOWED_ORIGINS,
--         ACCOUNT_DELETION_OTP_SECRET)
--       - Database Webhook target URL, HTTP headers, or secret equality
--       - Actual end-to-end delivery to FCM, Brevo, or Edge Functions
-- ============================================================================

WITH
role_ctx AS (
  SELECT
    current_user::text AS curr_user,
    session_user::text AS sess_user,
    current_database()::text AS db_name,
    version()::text AS pg_version,
    COALESCE((SELECT r.rolsuper FROM pg_catalog.pg_roles r WHERE r.rolname = current_user), false) AS is_super,
    COALESCE((SELECT r.rolbypassrls FROM pg_catalog.pg_roles r WHERE r.rolname = current_user), false) AS bypass_rls,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon') AS has_role_anon,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated') AS has_role_auth,
    EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = 'service_role') AS has_role_service,
    (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = 'anon') AS anon_oid,
    (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = 'authenticated') AS auth_oid,
    (SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname = 'service_role') AS service_oid
),

-- Expected 42 base tables from supabase/foundation/001..008
expected_tables(table_name) AS (
  VALUES
    ('account_deletion_otps'), ('admin_audit_logs'), ('admin_role_permissions'),
    ('admin_roles'), ('app_config_entries'), ('app_config_versions'),
    ('app_sections'), ('blocked_users'), ('contact_requests'),
    ('conversation_participants'), ('conversations'), ('email_delivery_outbox'),
    ('feature_flags'), ('geo_locations'), ('group_adoption_member_traits'),
    ('group_adoption_members'), ('health_statuses'), ('message_attachments'),
    ('messages'), ('notifications'), ('pet_breeds'), ('pet_colors'),
    ('pet_health_records'), ('pet_personality_traits'), ('pet_photos'),
    ('pet_species'), ('pet_traits'), ('pets'), ('profiles'),
    ('push_notification_outbox'), ('report_reasons'), ('reports'),
    ('role_permissions'), ('saved_pets'), ('schema_metadata'),
    ('storage_cleanup_queue'), ('support_categories'), ('support_messages'),
    ('user_private_details'), ('user_push_tokens'), ('user_role_assignments'),
    ('vaccination_statuses')
),

-- Expected table-level GRANT matrix from foundation/001, 003, 004, 005
-- (anon_sel, auth_sel, auth_ins, auth_upd, auth_del)
-- Note: anon MUST have zero INSERT/UPDATE/DELETE/TRUNCATE on ALL public tables.
--       service_role receives ALL privileges on all 42 tables.
expected_table_grants(table_name, anon_sel, auth_sel, auth_ins, auth_upd, auth_del) AS (
  VALUES
    ('account_deletion_otps',        false, false, false, false, false),
    ('admin_audit_logs',             false, true,  false, false, false),
    ('admin_role_permissions',       false, true,  false, false, false),
    ('admin_roles',                  false, true,  false, false, false),
    ('app_config_entries',           true,  true,  true,  true,  false),
    ('app_config_versions',          false, true,  false, false, false),
    ('app_sections',                 true,  true,  false, true,  false),
    ('blocked_users',                false, true,  true,  false, true),
    ('contact_requests',             false, true,  true,  true,  false),
    ('conversation_participants',    false, true,  false, true,  false),
    ('conversations',                false, true,  false, false, false),
    ('email_delivery_outbox',        false, false, false, false, false),
    ('feature_flags',                true,  true,  false, true,  false),
    ('geo_locations',                true,  true,  false, false, false),
    ('group_adoption_member_traits', true,  true,  true,  false, true),
    ('group_adoption_members',       true,  true,  true,  true,  false),
    ('health_statuses',              true,  true,  false, false, false),
    ('message_attachments',          false, true,  true,  false, false),
    ('messages',                     false, true,  true,  true,  false),
    ('notifications',                false, true,  false, true,  false),
    ('pet_breeds',                   true,  true,  false, false, false),
    ('pet_colors',                   true,  true,  false, false, false),
    ('pet_health_records',           false, true,  true,  true,  false),
    ('pet_personality_traits',       true,  true,  false, false, false),
    ('pet_photos',                   true,  true,  true,  true,  true),
    ('pet_species',                  true,  true,  false, false, false),
    ('pet_traits',                   true,  true,  true,  false, true),
    ('pets',                         true,  true,  true,  true,  false),
    ('profiles',                     true,  true,  true,  true,  false),
    ('push_notification_outbox',     false, false, false, false, false),
    ('report_reasons',               true,  true,  false, false, false),
    ('reports',                      false, true,  true,  true,  false),
    ('role_permissions',             false, true,  false, false, false),
    ('saved_pets',                   false, true,  true,  false, true),
    ('schema_metadata',              false, false, false, false, false),
    ('storage_cleanup_queue',        false, false, false, false, false),
    ('support_categories',           true,  true,  false, false, false),
    ('support_messages',             false, true,  true,  true,  false),
    ('user_private_details',         false, true,  true,  true,  false),
    ('user_push_tokens',             false, true,  false, true,  true),
    ('user_role_assignments',        false, true,  true,  true,  false),
    ('vaccination_statuses',         true,  true,  false, false, false)
),

-- 5 tables that intentionally have ZERO client RLS policies and ZERO client GRANTs
-- (NOTE: app_config_versions is NOT here — 004 grants SELECT + admin policy on it)
internal_zero_client_tables(table_name) AS (
  VALUES
    ('schema_metadata'),
    ('push_notification_outbox'),
    ('email_delivery_outbox'),
    ('account_deletion_otps'),
    ('storage_cleanup_queue')
),

-- 10 self-reported schema_metadata entries from 002, 004, 005, 006, 007, 008
expected_meta_keys(meta_key, expected_value) AS (
  VALUES
    ('target_project_ref',           'xpqddjbccaqqygrmhkme'),
    ('target_project_name',          'meow-staging'),
    ('foundation_phase',             'p1_foundation'),
    ('schema_version',               '1.0.0'),
    ('clean_start_mode',             'true'),
    ('p3_rbac_version',              '1.0.0'),
    ('p4_ops_version',               '1.0.0'),
    ('notifications_version',        '1.0.0'),
    ('push_recovery_version',        '1.0.0'),
    ('attachment_ownership_version', '1.0.0')
),

-- Expected 48 functions from foundation/001..008 with exact identity args,
-- SECURITY DEFINER requirement, and EXECUTE grant tier:
--   internal      (27): REVOKE ALL FROM PUBLIC, anon, authenticated (triggers/internal)
--   service_only   (9): service_role only (PUBLIC/anon/authenticated denied)
--   authenticated  (9): authenticated + service_role (PUBLIC/anon denied)
--   public_client  (3): anon + authenticated + service_role (PUBLIC revoked)
expected_functions(fn_name, identity_args, require_secdef, grant_tier) AS (
  VALUES
    ('admin_soft_delete_pet',                  'uuid, uuid, text',                                                                    true,  'service_only'),
    ('append_app_config_version_row',          '',                                                                                    true,  'internal'),
    ('are_users_blocked',                      'uuid, uuid',                                                                          true,  'authenticated'),
    ('claim_pending_storage_cleanup',          'integer, integer',                                                                    true,  'service_only'),
    ('create_conversation_on_request_accepted','',                                                                                    true,  'internal'),
    ('enforce_geo_location_integrity',         '',                                                                                    false, 'internal'),
    ('enforce_message_insert_policy',          '',                                                                                    true,  'internal'),
    ('enforce_message_update_policy',          '',                                                                                    false, 'internal'),
    ('enqueue_email_outbox',                   'text, text, uuid, text, text, text',                                                  true,  'service_only'),
    ('enqueue_external_push_for_notification', '',                                                                                    true,  'internal'),
    ('execute_user_account_archive',           'uuid',                                                                                true,  'service_only'),
    ('freeze_conversations_for_deleted_user',  'uuid',                                                                                true,  'service_only'),
    ('get_owner_phone_if_allowed',             'uuid',                                                                                true,  'authenticated'),
    ('get_public_app_config',                  '',                                                                                    true,  'public_client'),
    ('guard_private_attachment_update',        '',                                                                                    true,  'internal'),
    ('guard_report_insert',                    '',                                                                                    true,  'internal'),
    ('guard_support_message_insert',           '',                                                                                    true,  'internal'),
    ('handle_contact_request_accepted',        '',                                                                                    true,  'internal'),
    ('handle_contact_request_created',         '',                                                                                    true,  'internal'),
    ('handle_new_message_events',              '',                                                                                    true,  'internal'),
    ('handle_profile_delete_freeze_chats',     '',                                                                                    true,  'internal'),
    ('has_permission',                         'text',                                                                                true,  'authenticated'),
    ('hide_conversation_for_me',               'uuid',                                                                                true,  'authenticated'),
    ('is_p2_service_role',                     '',                                                                                    false, 'public_client'),
    ('is_valid_owned_attachment_path',         'uuid, text',                                                                          false, 'authenticated'),
    ('list_public_pet_listings',               'text, uuid, text, uuid, uuid, uuid, uuid, uuid, uuid, text, text, integer, integer',  true,  'public_client'),
    ('mark_conversation_read',                 'uuid',                                                                                true,  'authenticated'),
    ('mark_messages_delivered',                'uuid',                                                                                true,  'authenticated'),
    ('moderate_freeze_conversation',           'uuid, text',                                                                          true,  'authenticated'),
    ('prepare_app_config_entry_version',       '',                                                                                    false, 'internal'),
    ('prevent_admin_audit_mutation',           '',                                                                                    false, 'internal'),
    ('prevent_app_config_versions_mutation',   '',                                                                                    false, 'internal'),
    ('protect_notification_update',            '',                                                                                    false, 'internal'),
    ('prune_completed_push_outbox',            'integer',                                                                             true,  'service_only'),
    ('record_admin_audit_event',               'text, text, text, jsonb, jsonb, text',                                                true,  'service_only'),
    ('register_my_push_token',                 'text, text, text',                                                                    true,  'authenticated'),
    ('requeue_retryable_push_outbox',          'integer, integer',                                                                    true,  'service_only'),
    ('requeue_retryable_storage_cleanup',      'integer',                                                                             true,  'service_only'),
    ('set_p1_updated_at',                      '',                                                                                    false, 'internal'),
    ('set_p2_updated_at',                      '',                                                                                    false, 'internal'),
    ('set_push_outbox_retry_schedule',         '',                                                                                    false, 'internal'),
    ('sync_conversation_after_message_insert', '',                                                                                    true,  'internal'),
    ('trg_write_admin_audit',                  '',                                                                                    true,  'internal'),
    ('validate_contact_request_insert',        '',                                                                                    true,  'internal'),
    ('validate_contact_request_update',        '',                                                                                    false, 'internal'),
    ('validate_group_adoption_member',         '',                                                                                    false, 'internal'),
    ('validate_pet_breed_species',             '',                                                                                    false, 'internal'),
    ('validate_pet_health_record_owner',       '',                                                                                    false, 'internal')
),

-- Expected 58 triggers from foundation/001..008 with exact tgtype bitmask & target function
-- Bitmask: ROW=1, BEFORE=2, INSERT=4, DELETE=8, UPDATE=16
expected_triggers(table_name, trigger_name, expected_tgtype, expected_fn) AS (
  VALUES
    ('admin_audit_logs',             'trg_aal_immutable',                       27, 'prevent_admin_audit_mutation'),
    ('admin_roles',                  'trg_admin_roles_updated_at',              19, 'set_p2_updated_at'),
    ('app_config_entries',           'trg_app_config_entries_audit',            21, 'append_app_config_version_row'),
    ('app_config_entries',           'trg_app_config_entries_prepare',          23, 'prepare_app_config_entry_version'),
    ('app_config_versions',          'trg_app_config_versions_immutable',       27, 'prevent_app_config_versions_mutation'),
    ('app_sections',                 'trg_app_sections_updated_at',             19, 'set_p1_updated_at'),
    ('app_sections',                 'trg_audit_app_sections',                  29, 'trg_write_admin_audit'),
    ('contact_requests',             'trg_contact_requests_accept_conv',        17, 'create_conversation_on_request_accepted'),
    ('contact_requests',             'trg_contact_requests_insert',              7, 'validate_contact_request_insert'),
    ('contact_requests',             'trg_contact_requests_notify_accepted',    17, 'handle_contact_request_accepted'),
    ('contact_requests',             'trg_contact_requests_notify_created',      5, 'handle_contact_request_created'),
    ('contact_requests',             'trg_contact_requests_update',             19, 'validate_contact_request_update'),
    ('contact_requests',             'trg_contact_requests_updated_at',         19, 'set_p2_updated_at'),
    ('conversation_participants',    'trg_cp_updated_at',                       19, 'set_p2_updated_at'),
    ('conversations',                'trg_conversations_updated_at',            19, 'set_p2_updated_at'),
    ('email_delivery_outbox',        'trg_edo_updated_at',                      19, 'set_p2_updated_at'),
    ('feature_flags',                'trg_audit_feature_flags',                 29, 'trg_write_admin_audit'),
    ('feature_flags',                'trg_feature_flags_updated_at',            19, 'set_p1_updated_at'),
    ('geo_locations',                'trg_geo_locations_integrity',             23, 'enforce_geo_location_integrity'),
    ('geo_locations',                'trg_geo_locations_updated_at',            19, 'set_p1_updated_at'),
    ('group_adoption_members',       'trg_gam_updated_at',                      19, 'set_p2_updated_at'),
    ('group_adoption_members',       'trg_gam_validate',                        23, 'validate_group_adoption_member'),
    ('health_statuses',              'trg_health_statuses_updated_at',          19, 'set_p1_updated_at'),
    ('messages',                     'trg_messages_after_insert',                5, 'sync_conversation_after_message_insert'),
    ('messages',                     'trg_messages_after_insert_notify',         5, 'handle_new_message_events'),
    ('messages',                     'trg_messages_before_insert',               7, 'enforce_message_insert_policy'),
    ('messages',                     'trg_messages_before_update',              19, 'enforce_message_update_policy'),
    ('notifications',                'trg_notifications_enqueue_push',           5, 'enqueue_external_push_for_notification'),
    ('notifications',                'trg_notifications_protect_update',        19, 'protect_notification_update'),
    ('pet_breeds',                   'trg_pet_breeds_updated_at',               19, 'set_p1_updated_at'),
    ('pet_colors',                   'trg_pet_colors_updated_at',               19, 'set_p1_updated_at'),
    ('pet_health_records',           'trg_phr_updated_at',                      19, 'set_p2_updated_at'),
    ('pet_health_records',           'trg_phr_validate_owner',                  23, 'validate_pet_health_record_owner'),
    ('pet_personality_traits',       'trg_pet_personality_traits_updated_at',   19, 'set_p1_updated_at'),
    ('pet_species',                  'trg_pet_species_updated_at',              19, 'set_p1_updated_at'),
    ('pets',                         'trg_pets_breed_species',                  23, 'validate_pet_breed_species'),
    ('pets',                         'trg_pets_updated_at',                     19, 'set_p2_updated_at'),
    ('profiles',                     'trg_profiles_before_delete_freeze_chats', 11, 'handle_profile_delete_freeze_chats'),
    ('profiles',                     'trg_profiles_updated_at',                 19, 'set_p2_updated_at'),
    ('push_notification_outbox',     'trg_pno_updated_at',                      19, 'set_p2_updated_at'),
    ('push_notification_outbox',     'trg_push_outbox_retry_schedule',          23, 'set_push_outbox_retry_schedule'),
    ('report_reasons',               'trg_report_reasons_updated_at',           19, 'set_p1_updated_at'),
    ('reports',                      'trg_audit_reports_status',                17, 'trg_write_admin_audit'),
    ('reports',                      'trg_reports_attachment_ownership_guard',  19, 'guard_private_attachment_update'),
    ('reports',                      'trg_reports_before_insert',                7, 'guard_report_insert'),
    ('reports',                      'trg_reports_updated_at',                  19, 'set_p2_updated_at'),
    ('schema_metadata',              'trg_schema_metadata_updated_at',          19, 'set_p1_updated_at'),
    ('storage_cleanup_queue',        'trg_scq_updated_at',                      19, 'set_p2_updated_at'),
    ('support_categories',           'trg_support_categories_updated_at',       19, 'set_p1_updated_at'),
    ('support_messages',             'trg_audit_support_status',                17, 'trg_write_admin_audit'),
    ('support_messages',             'trg_support_attachment_ownership_guard',  19, 'guard_private_attachment_update'),
    ('support_messages',             'trg_support_before_insert',                7, 'guard_support_message_insert'),
    ('support_messages',             'trg_support_updated_at',                  19, 'set_p2_updated_at'),
    ('user_private_details',         'trg_user_private_details_updated_at',     19, 'set_p2_updated_at'),
    ('user_push_tokens',             'trg_upt_updated_at',                      19, 'set_p2_updated_at'),
    ('user_role_assignments',        'trg_audit_ura',                           29, 'trg_write_admin_audit'),
    ('user_role_assignments',        'trg_ura_updated_at',                      19, 'set_p2_updated_at'),
    ('vaccination_statuses',         'trg_vaccination_statuses_updated_at',     19, 'set_p1_updated_at')
),

expected_buckets(bucket_id, expected_public, expected_max_bytes) AS (
  VALUES
    ('avatars',             true,   5242880::bigint),
    ('pet-photos',          true,  12582912::bigint),
    ('custom-stickers',     false,  4194304::bigint),
    ('support-attachments', false, 12582912::bigint),
    ('report-attachments',  false,  8388608::bigint),
    ('chat-media',          false, 26214400::bigint)
),

expected_storage_policies(policy_name) AS (
  VALUES
    ('meow_public_img_read'),
    ('meow_owner_upload'),
    ('meow_owner_delete_media'),
    ('meow_support_att_read'),
    ('meow_report_att_read'),
    ('meow_chat_media_read'),
    ('meow_chat_media_insert'),
    ('meow_stickers_insert_gated')
),

expected_rt_tables(table_name) AS (
  VALUES
    ('contact_requests'),
    ('conversations'),
    ('conversation_participants'),
    ('messages'),
    ('notifications')
),

expected_columns(table_name, column_name, should_exist) AS (
  VALUES
    ('reports',                  'attachment_bucket',              true),
    ('reports',                  'attachment_path',                true),
    ('reports',                  'reason_id',                      true),
    ('reports',                  'target_user_name_snapshot',      true),
    ('reports',                  'email_status',                   true),
    ('reports',                  'email_notified_at',              true),
    ('reports',                  'email_attempt_count',            true),
    ('reports',                  'email_last_error',               true),
    ('support_messages',         'attachment_bucket',              true),
    ('support_messages',         'attachment_path',                true),
    ('support_messages',         'category_id',                    true),
    ('support_messages',         'reply_email',                    true),
    ('support_messages',         'email_status',                   true),
    ('push_notification_outbox', 'idempotency_key',                true),
    ('push_notification_outbox', 'recipient_user_id',              true),
    ('push_notification_outbox', 'actor_user_id',                  true),
    ('push_notification_outbox', 'notification_type',              true),
    ('push_notification_outbox', 'data_payload',                   true),
    ('push_notification_outbox', 'locked_at',                      true),
    ('push_notification_outbox', 'processed_at',                   true),
    ('push_notification_outbox', 'next_retry_at',                  true),
    ('push_notification_outbox', 'attempt_count',                  true),
    ('push_notification_outbox', 'max_attempts',                   true),
    ('conversations',            'is_frozen',                      true),
    ('conversations',            'frozen_reason',                  true),
    ('messages',                 'client_message_id',              true),
    ('messages',                 'sender_is_deleted',              true),
    ('profiles',                 'deleted_at',                     true),
    ('profiles',                 'show_phone_in_profile',          true),
    ('user_private_details',     'notifications_enabled',          true),
    -- Legacy columns that MUST NOT exist in clean-start foundation
    ('user_private_details',     'email',                          false),
    ('profiles',                 'role',                           false),
    ('profiles',                 'privacy_mode',                   false),
    ('profiles',                 'show_phone_only_after_approval', false),
    ('reports',                  'email_notified',                 false),
    ('support_messages',         'email_notified',                 false),
    ('push_notification_outbox', 'sent_at',                        false)
),

expected_ref_counts(table_name, expected_rows) AS (
  VALUES
    ('pet_species',            2),
    ('pet_breeds',             53),
    ('pet_colors',             6),
    ('pet_personality_traits', 18),
    ('health_statuses',        3),
    ('vaccination_statuses',   3),
    ('geo_locations',          518),
    ('report_reasons',         5),
    ('support_categories',     5),
    ('admin_roles',            5),
    ('role_permissions',       12)
),

-- Unified catalog metadata: checks schema USAGE, table SELECT, and column list
tbl_meta AS (
  SELECT
    n.nspname AS schema_name,
    c.relname AS table_name,
    c.oid AS rel_oid,
    c.relkind,
    c.relrowsecurity,
    c.relforcerowsecurity,
    c.relreplident,
    c.relacl,
    has_schema_privilege(current_user, n.oid, 'USAGE') AS can_use_schema,
    has_table_privilege(current_user, c.oid, 'SELECT') AS can_select_table,
    (has_schema_privilege(current_user, n.oid, 'USAGE')
     AND has_table_privilege(current_user, c.oid, 'SELECT')) AS can_read,
    COALESCE(
      (SELECT array_agg(a.attname::text)
       FROM pg_catalog.pg_attribute a
       WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped),
      ARRAY[]::text[]
    ) AS cols,
    COALESCE(
      (SELECT pg_catalog.format_type(a.atttypid, a.atttypmod)
       FROM pg_catalog.pg_attribute a
       WHERE a.attrelid = c.oid AND a.attname = 'value' AND a.attnum > 0 AND NOT a.attisdropped),
      ''
    ) AS value_col_type
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm')
    AND (
      (n.nspname = 'public')
      OR (n.nspname = 'storage' AND c.relname IN ('buckets', 'objects'))
      OR (n.nspname = 'supabase_migrations' AND c.relname = 'schema_migrations')
      OR (n.nspname = 'supabase_functions' AND c.relname = 'hooks')
      OR (n.nspname = 'cron' AND c.relname IN ('job', 'job_run_details'))
      OR (n.nspname = 'net' AND c.relname IN ('http_request_queue', '_http_response'))
    )
),

-- Catalog snapshot of ALL functions in public schema with parsed search_path
pub_procs AS (
  SELECT
    p.oid,
    p.proname::text AS fn_name,
    pg_catalog.pg_get_function_identity_arguments(p.oid)::text AS identity_args,
    p.prosecdef,
    p.proretset,
    p.proacl,
    pg_catalog.pg_get_userbyid(p.proowner)::text AS owner_name,
    (SELECT count(*)
     FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg
     WHERE split_part(cfg, '=', 1) = 'search_path') AS sp_entry_count,
    (SELECT substring(cfg FROM position('=' IN cfg) + 1)
     FROM unnest(COALESCE(p.proconfig, ARRAY[]::text[])) cfg
     WHERE split_part(cfg, '=', 1) = 'search_path'
     LIMIT 1) AS sp_raw_value,
    (p.proacl IS NULL OR EXISTS (
      SELECT 1 FROM pg_catalog.aclexplode(p.proacl) ae
      WHERE ae.grantee = 0::oid AND ae.privilege_type = 'EXECUTE'
    )) AS public_can_exec
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
),

-- Safe single-shot XML reads (each query_to_xml runs ONCE per CTE)
meta_xml AS (
  SELECT COALESCE(
    (SELECT query_to_xml(
       'SELECT key::text AS key, (value #>> ''{}'')::text AS val FROM public.schema_metadata ORDER BY key',
       false, false, ''
     )
     FROM tbl_meta tm
     WHERE tm.schema_name = 'public' AND tm.table_name = 'schema_metadata'
       AND tm.can_read
       AND tm.cols @> ARRAY['key', 'value']::text[]
       AND tm.value_col_type = 'jsonb'),
    '<table/>'::xml
  ) AS doc
),
meta_rows AS (
  SELECT x.meta_key, x.meta_val
  FROM meta_xml mx,
       XMLTABLE('/table/row' PASSING mx.doc
         COLUMNS meta_key text PATH 'key',
                 meta_val text PATH 'val'
       ) AS x
),

buckets_xml AS (
  SELECT COALESCE(
    (SELECT query_to_xml(
       'SELECT id::text AS id, public::boolean AS is_public, file_size_limit::bigint AS max_bytes FROM storage.buckets ORDER BY id',
       false, false, ''
     )
     FROM tbl_meta tm
     WHERE tm.schema_name = 'storage' AND tm.table_name = 'buckets'
       AND tm.can_read
       AND tm.cols @> ARRAY['id', 'public', 'file_size_limit']::text[]),
    '<table/>'::xml
  ) AS doc
),
bucket_rows AS (
  SELECT x.bucket_id, x.is_public, x.max_bytes
  FROM buckets_xml bx,
       XMLTABLE('/table/row' PASSING bx.doc
         COLUMNS bucket_id text PATH 'id',
                 is_public boolean PATH 'is_public',
                 max_bytes bigint PATH 'max_bytes'
       ) AS x
),

feature_flags_xml AS (
  SELECT COALESCE(
    (SELECT query_to_xml(
       'SELECT key::text AS key, enabled::boolean AS enabled FROM public.feature_flags ORDER BY key',
       false, false, ''
     )
     FROM tbl_meta tm
     WHERE tm.schema_name = 'public' AND tm.table_name = 'feature_flags'
       AND tm.can_read
       AND tm.cols @> ARRAY['key', 'enabled']::text[]),
    '<table/>'::xml
  ) AS doc
),
feature_flag_rows AS (
  SELECT x.flag_key, x.is_enabled
  FROM feature_flags_xml fx,
       XMLTABLE('/table/row' PASSING fx.doc
         COLUMNS flag_key text PATH 'key',
                 is_enabled boolean PATH 'enabled'
       ) AS x
),

-- Single-shot query_to_xml per reference seed table
ref_counts_raw AS (
  SELECT
    er.table_name,
    er.expected_rows,
    tm.rel_oid,
    tm.can_read,
    CASE
      WHEN tm.rel_oid IS NOT NULL AND tm.can_read THEN (
        SELECT x.cnt
        FROM (
          SELECT query_to_xml(
            format('SELECT count(*)::bigint AS cnt FROM public.%I', er.table_name),
            false, false, ''
          ) AS doc
        ) d,
        XMLTABLE('/table/row' PASSING d.doc COLUMNS cnt bigint PATH 'cnt') AS x
        LIMIT 1
      )
      ELSE NULL
    END AS actual_rows
  FROM expected_ref_counts er
  LEFT JOIN tbl_meta tm
    ON tm.schema_name = 'public' AND tm.table_name = er.table_name AND tm.relkind IN ('r', 'p')
),

-- Single-shot safe reads for migrations, hooks, cron, net, outbox, RBAC, sections, config keys
migrations_xml AS (
  SELECT COALESCE(
    (SELECT query_to_xml(
       'SELECT count(*)::bigint AS cnt, max(version)::text AS latest FROM supabase_migrations.schema_migrations',
       false, false, ''
     )
     FROM tbl_meta tm
     WHERE tm.schema_name = 'supabase_migrations' AND tm.table_name = 'schema_migrations'
       AND tm.can_read
       AND tm.cols @> ARRAY['version']::text[]),
    '<table/>'::xml
  ) AS doc
),
migrations_summary AS (
  SELECT x.cnt, x.latest
  FROM migrations_xml mx,
       XMLTABLE('/table/row' PASSING mx.doc
         COLUMNS cnt bigint PATH 'cnt',
                 latest text PATH 'latest'
       ) AS x
),

cron_jobs_xml AS (
  -- NEVER project cron.job.command, jobname, username, nodename, or database
  SELECT COALESCE(
    (SELECT query_to_xml(
       'SELECT jobid::bigint AS jobid, schedule::text AS schedule, active::boolean AS active, (COALESCE(command::text, '''') ILIKE ''%process-background-jobs%'') AS matches_bg_jobs FROM cron.job ORDER BY jobid',
       false, false, ''
     )
     FROM tbl_meta tm
     WHERE tm.schema_name = 'cron' AND tm.table_name = 'job'
       AND tm.can_read
       AND tm.cols @> ARRAY['jobid', 'schedule', 'active', 'command']::text[]),
    '<table/>'::xml
  ) AS doc
),
cron_job_rows AS (
  SELECT x.jobid, x.schedule, x.active, x.matches_bg_jobs
  FROM cron_jobs_xml cx,
       XMLTABLE('/table/row' PASSING cx.doc
         COLUMNS jobid bigint PATH 'jobid',
                 schedule text PATH 'schedule',
                 active boolean PATH 'active',
                 matches_bg_jobs boolean PATH 'matches_bg_jobs'
       ) AS x
),

cron_runs_xml AS (
  -- Aggregate counts ONLY (NEVER return_message, command, or job_pid)
  SELECT COALESCE(
    (SELECT query_to_xml(
       'SELECT count(*)::bigint AS total_24h, count(*) FILTER (WHERE status = ''succeeded'')::bigint AS ok_24h, count(*) FILTER (WHERE status = ''failed'')::bigint AS fail_24h, count(*) FILTER (WHERE status = ''running'')::bigint AS run_24h FROM cron.job_run_details WHERE start_time >= timezone(''utc'', now()) - interval ''24 hours''',
       false, false, ''
     )
     FROM tbl_meta tm
     WHERE tm.schema_name = 'cron' AND tm.table_name = 'job_run_details'
       AND tm.can_read
       AND tm.cols @> ARRAY['status', 'start_time']::text[]),
    '<table/>'::xml
  ) AS doc
),
cron_runs_summary AS (
  SELECT x.total_24h, x.ok_24h, x.fail_24h, x.run_24h
  FROM cron_runs_xml cx,
       XMLTABLE('/table/row' PASSING cx.doc
         COLUMNS total_24h bigint PATH 'total_24h',
                 ok_24h bigint PATH 'ok_24h',
                 fail_24h bigint PATH 'fail_24h',
                 run_24h bigint PATH 'run_24h'
       ) AS x
),

net_resp_xml AS (
  -- Aggregate counts & HTTP status classes ONLY (NEVER url, headers, content, or error_msg)
  SELECT COALESCE(
    (SELECT query_to_xml(
       'SELECT count(*)::bigint AS total_rows, count(*) FILTER (WHERE created >= timezone(''utc'', now()) - interval ''24 hours'' AND status_code BETWEEN 200 AND 299)::bigint AS s2xx_24h, count(*) FILTER (WHERE created >= timezone(''utc'', now()) - interval ''24 hours'' AND status_code BETWEEN 400 AND 499)::bigint AS s4xx_24h, count(*) FILTER (WHERE created >= timezone(''utc'', now()) - interval ''24 hours'' AND status_code >= 500)::bigint AS s5xx_24h, count(*) FILTER (WHERE created >= timezone(''utc'', now()) - interval ''24 hours'' AND (status_code IS NULL OR status_code < 200 OR status_code BETWEEN 300 AND 399))::bigint AS sother_24h FROM net._http_response',
       false, false, ''
     )
     FROM tbl_meta tm
     WHERE tm.schema_name = 'net' AND tm.table_name = '_http_response'
       AND tm.can_read
       AND tm.cols @> ARRAY['status_code', 'created']::text[]),
    '<table/>'::xml
  ) AS doc
),
net_resp_summary AS (
  SELECT x.total_rows, x.s2xx_24h, x.s4xx_24h, x.s5xx_24h, x.sother_24h
  FROM net_resp_xml nx,
       XMLTABLE('/table/row' PASSING nx.doc
         COLUMNS total_rows bigint PATH 'total_rows',
                 s2xx_24h bigint PATH 's2xx_24h',
                 s4xx_24h bigint PATH 's4xx_24h',
                 s5xx_24h bigint PATH 's5xx_24h',
                 sother_24h bigint PATH 'sother_24h'
       ) AS x
),

app_config_xml AS (
  -- Key visibility flags ONLY (NEVER select app_config_entries.value)
  SELECT COALESCE(
    (SELECT query_to_xml(
       'SELECT namespace::text AS ns, key::text AS k, is_public::boolean AS pub FROM public.app_config_entries WHERE namespace = ''legal'' OR (namespace = ''global'' AND key = ''support_email_recipient'') ORDER BY namespace, key',
       false, false, ''
     )
     FROM tbl_meta tm
     WHERE tm.schema_name = 'public' AND tm.table_name = 'app_config_entries' AND tm.relkind IN ('r', 'p')
       AND tm.can_read
       AND tm.cols @> ARRAY['namespace', 'key', 'is_public']::text[]),
    '<table/>'::xml
  ) AS doc
),
app_config_rows AS (
  SELECT x.ns, x.k, x.pub
  FROM app_config_xml ax,
       XMLTABLE('/table/row' PASSING ax.doc
         COLUMNS ns text PATH 'ns',
                 k text PATH 'k',
                 pub boolean PATH 'pub'
       ) AS x
),

-- Unified result rows
audit_rows(sort_order, section, item, status, detail) AS (

  -- ==========================================================================
  -- 01. ENVIRONMENT & EXTENSIONS
  -- ==========================================================================
  SELECT 10, '01_environment', 'current_role_and_rls_scope',
    CASE WHEN rc.bypass_rls OR rc.is_super THEN 'OK' ELSE 'WARN' END,
    format('db=%s | current_user=%s | session_user=%s | super=%s | bypassrls=%s%s',
      rc.db_name, rc.curr_user, rc.sess_user, rc.is_super, rc.bypass_rls,
      CASE WHEN NOT (rc.bypass_rls OR rc.is_super) THEN ' (row counts on RLS tables may be filtered)' ELSE '' END)
  FROM role_ctx rc

  UNION ALL
  SELECT 11, '01_environment', 'postgres_version', 'INFO', left(rc.pg_version, 100)
  FROM role_ctx rc

  UNION ALL
  SELECT 12, '01_environment', 'extension:' || e.ext_name,
    CASE
      WHEN pe.extname IS NOT NULL THEN 'OK'
      WHEN e.ext_name IN ('pg_cron', 'pg_net') THEN 'WARN'
      ELSE 'INFO'
    END,
    CASE
      WHEN pe.extname IS NOT NULL THEN 'installed v' || pe.extversion
      ELSE 'not installed'
    END
  FROM (VALUES ('pgcrypto'), ('pg_trgm'), ('pg_cron'), ('pg_net'), ('supabase_vault')) AS e(ext_name)
  LEFT JOIN pg_catalog.pg_extension pe ON pe.extname = e.ext_name

  -- ==========================================================================
  -- 02. MIGRATIONS TRACKING VS SELF-REPORTED SCHEMA_METADATA
  -- ==========================================================================
  UNION ALL
  SELECT 20, '02_migrations_and_metadata', 'supabase_migrations.schema_migrations',
    CASE
      WHEN NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'supabase_migrations') THEN 'ABSENT'
      WHEN tm.rel_oid IS NULL THEN 'ABSENT'
      WHEN NOT tm.can_read THEN 'NOT CHECKABLE'
      WHEN NOT (tm.cols @> ARRAY['version']::text[]) THEN 'NOT CHECKABLE'
      ELSE 'RECORDED'
    END,
    CASE
      WHEN NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'supabase_migrations')
        THEN 'schema supabase_migrations absent (no CLI migration history schema; normal if foundation SQL was run manually in SQL Editor)'
      WHEN tm.rel_oid IS NULL
        THEN 'schema supabase_migrations exists, but table schema_migrations is absent'
      WHEN NOT tm.can_use_schema
        THEN 'NOT CHECKABLE (no USAGE privilege on schema supabase_migrations)'
      WHEN NOT tm.can_select_table
        THEN 'NOT CHECKABLE (no SELECT privilege on supabase_migrations.schema_migrations)'
      WHEN NOT (tm.cols @> ARRAY['version']::text[])
        THEN 'NOT CHECKABLE (column version missing in supabase_migrations.schema_migrations)'
      ELSE COALESCE(
        (SELECT format('count=%s | latest_version=%s (history table only; verify DDL structurally in sections 03-07)',
           ms.cnt, COALESCE(ms.latest, 'none'))
         FROM migrations_summary ms LIMIT 1),
        'count=0 | latest_version=none'
      )
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'supabase_migrations' AND tm.table_name = 'schema_migrations'

  UNION ALL
  SELECT 21, '02_migrations_and_metadata', 'legacy_tables_check',
    CASE
      WHEN EXISTS (SELECT 1 FROM tbl_meta WHERE schema_name = 'public' AND relkind IN ('r', 'p') AND table_name IN ('health_records', 'conversation_user_state'))
      THEN 'WARN'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT 'known legacy tables present: ' || string_agg(table_name, ', ' ORDER BY table_name)
       FROM tbl_meta
       WHERE schema_name = 'public' AND relkind IN ('r', 'p') AND table_name IN ('health_records', 'conversation_user_state')),
      'none found (health_records / conversation_user_state absent)'
    )

  UNION ALL
  SELECT 22, '02_migrations_and_metadata', 'schema_metadata.' || em.meta_key,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'MISSING'
      WHEN NOT tm.can_read THEN 'NOT CHECKABLE'
      WHEN NOT (tm.cols @> ARRAY['key', 'value']::text[]) OR tm.value_col_type <> 'jsonb' THEN 'NOT CHECKABLE'
      WHEN mr.meta_key IS NULL THEN 'MISSING'
      WHEN mr.meta_val = em.expected_value THEN 'OK'
      ELSE 'MISMATCH'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'table public.schema_metadata missing'
      WHEN NOT tm.can_use_schema THEN 'NOT CHECKABLE (no USAGE privilege on schema public)'
      WHEN NOT tm.can_select_table THEN 'NOT CHECKABLE (no SELECT privilege on public.schema_metadata)'
      WHEN NOT (tm.cols @> ARRAY['key', 'value']::text[]) THEN 'NOT CHECKABLE (expected columns key/value missing)'
      WHEN tm.value_col_type <> 'jsonb' THEN format('NOT CHECKABLE (value column type is %s, expected jsonb)', tm.value_col_type)
      WHEN mr.meta_key IS NULL THEN format('missing (expected %s; self-reported metadata only)', em.expected_value)
      ELSE format('actual=%s | expected=%s (self-reported metadata only)', COALESCE(mr.meta_val, 'NULL'), em.expected_value)
    END
  FROM expected_meta_keys em
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.table_name = 'schema_metadata' AND tm.relkind IN ('r', 'p')
  LEFT JOIN meta_rows mr ON mr.meta_key = em.meta_key

  -- ==========================================================================
  -- 03A. TABLES & ROW LEVEL SECURITY (SEPARATED FROM GRANT/REVOKE)
  -- ==========================================================================
  UNION ALL
  SELECT 30, '03a_tables_and_rls', 'public_expected_tables_42',
    CASE
      WHEN (SELECT count(*) FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.table_name IN (SELECT table_name FROM expected_tables)) = 42
      THEN 'OK'
      ELSE 'FAIL'
    END,
    format('present=%s/42 | missing=[%s]',
      (SELECT count(*) FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.table_name IN (SELECT table_name FROM expected_tables)),
      COALESCE((SELECT string_agg(et.table_name, ', ' ORDER BY et.table_name)
                FROM expected_tables et
                WHERE NOT EXISTS (SELECT 1 FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.table_name = et.table_name)), 'none'))

  UNION ALL
  SELECT 31, '03a_tables_and_rls', 'public_additional_tables_info',
    'INFO',
    format('additional_tables=%s | names=[%s] (not treated as a defect automatically; review against architectural reference)',
      (SELECT count(*) FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.table_name NOT IN (SELECT table_name FROM expected_tables)),
      COALESCE((SELECT string_agg(tm.table_name, ', ' ORDER BY tm.table_name)
                FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.table_name NOT IN (SELECT table_name FROM expected_tables)), 'none'))

  UNION ALL
  SELECT 32, '03a_tables_and_rls', 'public_views_info',
    'INFO',
    format('views_or_matviews=%s | names=[%s]',
      (SELECT count(*) FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.relkind IN ('v', 'm')),
      COALESCE((SELECT string_agg(tm.table_name || '(' || tm.relkind || ')', ', ' ORDER BY tm.table_name)
                FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.relkind IN ('v', 'm')), 'none'))

  UNION ALL
  SELECT 33, '03a_tables_and_rls', 'rls_disabled_tables',
    CASE
      WHEN EXISTS (SELECT 1 FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND NOT tm.relrowsecurity) THEN 'FAIL'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT 'RLS DISABLED: ' || string_agg(tm.table_name, ', ' ORDER BY tm.table_name)
       FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND NOT tm.relrowsecurity),
      '0 public base/partitioned tables without RLS'
    )

  UNION ALL
  SELECT 34, '03a_tables_and_rls', 'rls_force_flag_info',
    'INFO',
    format('force_rls_count=%s (foundation 001..008 uses ENABLE RLS, not FORCE RLS)',
      (SELECT count(*) FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.relforcerowsecurity))

  UNION ALL
  SELECT 35, '03a_tables_and_rls', 'rls_internal_5_zero_client_policies',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname = 'public' AND tablename IN (SELECT table_name FROM internal_zero_client_tables)
      ) THEN 'WARN'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT 'unexpected policies: ' || string_agg(tablename || '.' || policyname, ', ' ORDER BY tablename, policyname)
       FROM pg_catalog.pg_policies
       WHERE schemaname = 'public' AND tablename IN (SELECT table_name FROM internal_zero_client_tables)),
      '0 client RLS policies on the 5 strictly internal tables (schema_metadata, push_notification_outbox, email_delivery_outbox, account_deletion_otps, storage_cleanup_queue)'
    )

  UNION ALL
  SELECT 36, '03a_tables_and_rls', 'rls_app_config_versions_admin_select_only',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname = 'public' AND tablename = 'app_config_versions'
          AND (cmd <> 'SELECT' OR (COALESCE(qual, '') NOT ILIKE '%has_permission%'))
      ) THEN 'WARN'
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname = 'public' AND tablename = 'app_config_versions' AND cmd = 'SELECT'
          AND COALESCE(qual, '') ILIKE '%config.read%' AND COALESCE(qual, '') ILIKE '%audit.read%'
      ) THEN 'OK'
      ELSE 'WARN'
    END,
    COALESCE(
      (SELECT string_agg(format('%s(%s)', policyname, cmd), ', ' ORDER BY policyname)
       FROM pg_catalog.pg_policies WHERE schemaname = 'public' AND tablename = 'app_config_versions'),
      'no policies on app_config_versions (expected app_config_versions_admin_read from 004)'
    )

  UNION ALL
  SELECT 37, '03a_tables_and_rls', 'rls_other_tables_with_zero_policies',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM tbl_meta tm
        WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.relrowsecurity
          AND tm.table_name NOT IN (SELECT table_name FROM internal_zero_client_tables)
          AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_policies pp
            WHERE pp.schemaname = 'public' AND pp.tablename = tm.table_name
          )
      ) THEN 'WARN'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT 'RLS enabled with 0 policies: ' || string_agg(tm.table_name, ', ' ORDER BY tm.table_name)
       FROM tbl_meta tm
       WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.relrowsecurity
         AND tm.table_name NOT IN (SELECT table_name FROM internal_zero_client_tables)
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_policies pp
           WHERE pp.schemaname = 'public' AND pp.tablename = tm.table_name
         )),
      'all non-internal RLS tables have at least 1 policy'
    )

  UNION ALL
  SELECT 38, '03a_tables_and_rls', 'rls_no_write_policies_for_anon_or_public',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies pp
        WHERE pp.schemaname = 'public'
          AND pp.cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
          AND (pp.roles @> ARRAY['anon']::name[] OR pp.roles @> ARRAY['public']::name[])
      ) THEN 'FAIL'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT 'write policy targets anon/public: ' || string_agg(format('%s.%s(%s)', tablename, policyname, cmd), ', ' ORDER BY tablename, policyname)
       FROM pg_catalog.pg_policies pp
       WHERE pp.schemaname = 'public'
         AND pp.cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
         AND (pp.roles @> ARRAY['anon']::name[] OR pp.roles @> ARRAY['public']::name[])),
      '0 public-schema write policies targeting anon or PUBLIC'
    )

  UNION ALL
  SELECT 39, '03a_tables_and_rls', 'rls_app_sections_admin_select_policy',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname = 'public' AND tablename = 'app_sections' AND cmd = 'SELECT'
          AND COALESCE(qual, '') ILIKE '%has_permission%'
      ) THEN 'OK'
      ELSE 'WARN'
    END,
    COALESCE(
      (SELECT 'select_policies=' || string_agg(policyname, ', ' ORDER BY policyname)
       FROM pg_catalog.pg_policies
       WHERE schemaname = 'public' AND tablename = 'app_sections' AND cmd = 'SELECT'),
      'none'
    ) || ' (disabled/maintenance rows hidden from admins without has_permission SELECT policy)'

  UNION ALL
  SELECT 40, '03a_tables_and_rls', 'rls_lookup_tables_options_write_policies',
    CASE
      WHEN (
        SELECT count(DISTINCT tablename) FROM pg_catalog.pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('pet_species', 'pet_breeds', 'pet_colors', 'pet_personality_traits', 'health_statuses', 'vaccination_statuses', 'geo_locations', 'report_reasons', 'support_categories')
          AND (COALESCE(qual, '') || COALESCE(with_check, '')) ILIKE '%options.write%'
      ) = 9 THEN 'OK'
      ELSE 'WARN'
    END,
    format('tables_with_options_write_policy=%s/9 (known post-E2E ToolJet item)',
      (SELECT count(DISTINCT tablename) FROM pg_catalog.pg_policies
       WHERE schemaname = 'public'
         AND tablename IN ('pet_species', 'pet_breeds', 'pet_colors', 'pet_personality_traits', 'health_statuses', 'vaccination_statuses', 'geo_locations', 'report_reasons', 'support_categories')
         AND (COALESCE(qual, '') || COALESCE(with_check, '')) ILIKE '%options.write%'))

  -- ==========================================================================
  -- 03B. TABLE GRANT / REVOKE & ROLE ATTRIBUTES (SEPARATED FROM RLS)
  -- ==========================================================================
  UNION ALL
  SELECT 41, '03b_grants_and_roles', 'role_attributes_safety',
    CASE
      WHEN NOT (rc.has_role_anon AND rc.has_role_auth) THEN 'NOT CHECKABLE'
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles r
        WHERE r.rolname IN ('anon', 'authenticated')
          AND (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole)
      ) THEN 'FAIL'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT string_agg(
         format('%s(super=%s,bypassrls=%s,createdb=%s,createrole=%s)',
           r.rolname, r.rolsuper, r.rolbypassrls, r.rolcreatedb, r.rolcreaterole),
         ' | ' ORDER BY r.rolname)
       FROM pg_catalog.pg_roles r
       WHERE r.rolname IN ('anon', 'authenticated', 'service_role')),
      'NOT CHECKABLE (Supabase roles not found)'
    )
  FROM role_ctx rc

  UNION ALL
  SELECT 42, '03b_grants_and_roles', 'grant_public_table_privileges_42',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM tbl_meta tm
        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(tm.relacl, ARRAY[]::aclitem[])) ae
        WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p')
          AND tm.table_name IN (SELECT table_name FROM expected_tables)
          AND ae.grantee = 0::oid
          AND ae.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
      ) THEN 'FAIL'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT 'PUBLIC grants: ' || string_agg(DISTINCT tm.table_name || ':' || ae.privilege_type, ', ' ORDER BY tm.table_name || ':' || ae.privilege_type)
       FROM tbl_meta tm
       CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(tm.relacl, ARRAY[]::aclitem[])) ae
       WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p')
         AND tm.table_name IN (SELECT table_name FROM expected_tables)
         AND ae.grantee = 0::oid
         AND ae.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')),
      '0 direct PUBLIC table grants (SELECT/INSERT/UPDATE/DELETE/TRUNCATE) on 42 foundation tables'
    )

  UNION ALL
  SELECT 43, '03b_grants_and_roles', 'grant_internal_5_revoked_from_clients',
    CASE
      WHEN NOT (rc.has_role_anon AND rc.has_role_auth) THEN 'NOT CHECKABLE'
      WHEN EXISTS (
        SELECT 1 FROM tbl_meta tm
        WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p')
          AND tm.table_name IN (SELECT table_name FROM internal_zero_client_tables)
          AND (
            has_table_privilege('anon', tm.rel_oid, 'SELECT')
            OR has_table_privilege('anon', tm.rel_oid, 'INSERT')
            OR has_table_privilege('anon', tm.rel_oid, 'UPDATE')
            OR has_table_privilege('anon', tm.rel_oid, 'DELETE')
            OR has_table_privilege('anon', tm.rel_oid, 'TRUNCATE')
            OR has_table_privilege('authenticated', tm.rel_oid, 'SELECT')
            OR has_table_privilege('authenticated', tm.rel_oid, 'INSERT')
            OR has_table_privilege('authenticated', tm.rel_oid, 'UPDATE')
            OR has_table_privilege('authenticated', tm.rel_oid, 'DELETE')
            OR has_table_privilege('authenticated', tm.rel_oid, 'TRUNCATE')
          )
      ) THEN 'FAIL'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT 'leaked internal grants: ' || string_agg(tm.table_name, ', ' ORDER BY tm.table_name)
       FROM tbl_meta tm
       WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p')
         AND tm.table_name IN (SELECT table_name FROM internal_zero_client_tables)
         AND (
           has_table_privilege('anon', tm.rel_oid, 'SELECT')
           OR has_table_privilege('anon', tm.rel_oid, 'INSERT')
           OR has_table_privilege('anon', tm.rel_oid, 'UPDATE')
           OR has_table_privilege('anon', tm.rel_oid, 'DELETE')
           OR has_table_privilege('anon', tm.rel_oid, 'TRUNCATE')
           OR has_table_privilege('authenticated', tm.rel_oid, 'SELECT')
           OR has_table_privilege('authenticated', tm.rel_oid, 'INSERT')
           OR has_table_privilege('authenticated', tm.rel_oid, 'UPDATE')
           OR has_table_privilege('authenticated', tm.rel_oid, 'DELETE')
           OR has_table_privilege('authenticated', tm.rel_oid, 'TRUNCATE')
         )),
      'all 5 internal tables revoke SELECT/INSERT/UPDATE/DELETE/TRUNCATE from anon and authenticated'
    )
  FROM role_ctx rc

  UNION ALL
  SELECT 44, '03b_grants_and_roles', 'grant_anon_write_privileges_public',
    CASE
      WHEN NOT rc.has_role_anon THEN 'NOT CHECKABLE'
      WHEN EXISTS (
        SELECT 1 FROM tbl_meta tm
        WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p')
          AND (
            has_table_privilege('anon', tm.rel_oid, 'INSERT')
            OR has_table_privilege('anon', tm.rel_oid, 'UPDATE')
            OR has_table_privilege('anon', tm.rel_oid, 'DELETE')
            OR has_table_privilege('anon', tm.rel_oid, 'TRUNCATE')
          )
      ) THEN 'FAIL'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT 'anon write grants: ' || string_agg(tm.table_name, ', ' ORDER BY tm.table_name)
       FROM tbl_meta tm
       WHERE tm.schema_name = 'public' AND tm.relkind IN ('r', 'p')
         AND (
           has_table_privilege('anon', tm.rel_oid, 'INSERT')
           OR has_table_privilege('anon', tm.rel_oid, 'UPDATE')
           OR has_table_privilege('anon', tm.rel_oid, 'DELETE')
           OR has_table_privilege('anon', tm.rel_oid, 'TRUNCATE')
         )),
      '0 public base/partitioned tables grant INSERT/UPDATE/DELETE/TRUNCATE to anon'
    )
  FROM role_ctx rc

  UNION ALL
  SELECT 45, '03b_grants_and_roles', 'grant_matrix_parity_anon_and_auth_42',
    CASE
      WHEN NOT (rc.has_role_anon AND rc.has_role_auth) THEN 'NOT CHECKABLE'
      WHEN EXISTS (
        SELECT 1 FROM expected_table_grants eg
        JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.table_name = eg.table_name
        WHERE has_table_privilege('anon', tm.rel_oid, 'SELECT') IS DISTINCT FROM eg.anon_sel
           OR has_table_privilege('authenticated', tm.rel_oid, 'SELECT') IS DISTINCT FROM eg.auth_sel
           OR has_table_privilege('authenticated', tm.rel_oid, 'INSERT') IS DISTINCT FROM eg.auth_ins
           OR has_table_privilege('authenticated', tm.rel_oid, 'UPDATE') IS DISTINCT FROM eg.auth_upd
           OR has_table_privilege('authenticated', tm.rel_oid, 'DELETE') IS DISTINCT FROM eg.auth_del
           OR has_table_privilege('authenticated', tm.rel_oid, 'TRUNCATE') = true
      ) THEN 'WARN'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT 'mismatches: ' || string_agg(
         eg.table_name || '[' ||
         concat_ws(',',
           CASE WHEN has_table_privilege('anon', tm.rel_oid, 'SELECT') IS DISTINCT FROM eg.anon_sel
             THEN format('anon.SEL=%s(exp %s)', has_table_privilege('anon', tm.rel_oid, 'SELECT'), eg.anon_sel) END,
           CASE WHEN has_table_privilege('authenticated', tm.rel_oid, 'SELECT') IS DISTINCT FROM eg.auth_sel
             THEN format('auth.SEL=%s(exp %s)', has_table_privilege('authenticated', tm.rel_oid, 'SELECT'), eg.auth_sel) END,
           CASE WHEN has_table_privilege('authenticated', tm.rel_oid, 'INSERT') IS DISTINCT FROM eg.auth_ins
             THEN format('auth.INS=%s(exp %s)', has_table_privilege('authenticated', tm.rel_oid, 'INSERT'), eg.auth_ins) END,
           CASE WHEN has_table_privilege('authenticated', tm.rel_oid, 'UPDATE') IS DISTINCT FROM eg.auth_upd
             THEN format('auth.UPD=%s(exp %s)', has_table_privilege('authenticated', tm.rel_oid, 'UPDATE'), eg.auth_upd) END,
           CASE WHEN has_table_privilege('authenticated', tm.rel_oid, 'DELETE') IS DISTINCT FROM eg.auth_del
             THEN format('auth.DEL=%s(exp %s)', has_table_privilege('authenticated', tm.rel_oid, 'DELETE'), eg.auth_del) END,
           CASE WHEN has_table_privilege('authenticated', tm.rel_oid, 'TRUNCATE')
             THEN 'auth.TRUNC=true(exp false)' END
         ) || ']',
         ' | ' ORDER BY eg.table_name)
       FROM expected_table_grants eg
       JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.table_name = eg.table_name
       WHERE has_table_privilege('anon', tm.rel_oid, 'SELECT') IS DISTINCT FROM eg.anon_sel
          OR has_table_privilege('authenticated', tm.rel_oid, 'SELECT') IS DISTINCT FROM eg.auth_sel
          OR has_table_privilege('authenticated', tm.rel_oid, 'INSERT') IS DISTINCT FROM eg.auth_ins
          OR has_table_privilege('authenticated', tm.rel_oid, 'UPDATE') IS DISTINCT FROM eg.auth_upd
          OR has_table_privilege('authenticated', tm.rel_oid, 'DELETE') IS DISTINCT FROM eg.auth_del
          OR has_table_privilege('authenticated', tm.rel_oid, 'TRUNCATE') = true),
      'all present foundation tables match exact anon/authenticated GRANT matrix from 001..008'
    )
  FROM role_ctx rc

  UNION ALL
  SELECT 46, '03b_grants_and_roles', 'grant_service_role_tables_42',
    CASE
      WHEN NOT rc.has_role_service THEN 'NOT CHECKABLE'
      WHEN EXISTS (
        SELECT 1 FROM expected_tables et
        JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.table_name = et.table_name
        WHERE NOT (
          has_table_privilege('service_role', tm.rel_oid, 'SELECT')
          AND has_table_privilege('service_role', tm.rel_oid, 'INSERT')
          AND has_table_privilege('service_role', tm.rel_oid, 'UPDATE')
          AND has_table_privilege('service_role', tm.rel_oid, 'DELETE')
        )
      ) THEN 'WARN'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT 'missing service_role DML: ' || string_agg(et.table_name, ', ' ORDER BY et.table_name)
       FROM expected_tables et
       JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.relkind IN ('r', 'p') AND tm.table_name = et.table_name
       WHERE NOT (
         has_table_privilege('service_role', tm.rel_oid, 'SELECT')
         AND has_table_privilege('service_role', tm.rel_oid, 'INSERT')
         AND has_table_privilege('service_role', tm.rel_oid, 'UPDATE')
         AND has_table_privilege('service_role', tm.rel_oid, 'DELETE')
       )),
      'service_role has SELECT/INSERT/UPDATE/DELETE on all present foundation tables'
    )
  FROM role_ctx rc

  -- ==========================================================================
  -- 04. CRITICAL COLUMNS & 008 ATTACHMENT CONSTRAINTS
  -- ==========================================================================
  UNION ALL
  SELECT 50, '04_columns_and_constraints', 'schema_columns_parity_37',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM expected_columns ec
        LEFT JOIN pg_catalog.pg_class c ON c.relname = ec.table_name AND c.relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = 'public') AND c.relkind IN ('r', 'p')
        LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attname = ec.column_name AND a.attnum > 0 AND NOT a.attisdropped
        WHERE (ec.should_exist AND a.attname IS NULL)
           OR (NOT ec.should_exist AND a.attname IS NOT NULL)
      ) THEN 'FAIL'
      ELSE 'OK'
    END,
    format('missing_required=[%s] | unexpected_legacy=[%s]',
      COALESCE((SELECT string_agg(ec.table_name || '.' || ec.column_name, ', ' ORDER BY ec.table_name, ec.column_name)
                FROM expected_columns ec
                LEFT JOIN pg_catalog.pg_class c ON c.relname = ec.table_name AND c.relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = 'public') AND c.relkind IN ('r', 'p')
                LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attname = ec.column_name AND a.attnum > 0 AND NOT a.attisdropped
                WHERE ec.should_exist AND a.attname IS NULL), 'none'),
      COALESCE((SELECT string_agg(ec.table_name || '.' || ec.column_name, ', ' ORDER BY ec.table_name, ec.column_name)
                FROM expected_columns ec
                JOIN pg_catalog.pg_class c ON c.relname = ec.table_name AND c.relnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = 'public') AND c.relkind IN ('r', 'p')
                JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attname = ec.column_name AND a.attnum > 0 AND NOT a.attisdropped
                WHERE NOT ec.should_exist), 'none'))

  UNION ALL
  SELECT 51, '04_columns_and_constraints', 'constraint:reports_attachment_chk_008',
    CASE
      WHEN con.conname IS NULL THEN 'MISSING'
      WHEN strpos(pg_get_constraintdef(con.oid), 'split_part') > 0
       AND strpos(pg_get_constraintdef(con.oid), 'reporter_id') > 0
       AND strpos(pg_get_constraintdef(con.oid), '\.\.') > 0
       AND strpos(pg_get_constraintdef(con.oid), '(^|/)') > 0
       AND strpos(pg_get_constraintdef(con.oid), '[0-9a-f]{8}-') > 0
      THEN 'OK'
      ELSE 'WARN'
    END,
    CASE
      WHEN con.conname IS NULL THEN 'missing on public.reports'
      ELSE left(pg_get_constraintdef(con.oid), 260)
    END
  FROM (SELECT 1) AS _
  LEFT JOIN pg_catalog.pg_constraint con
    ON con.conname = 'reports_attachment_chk'
   AND con.conrelid = (SELECT tm.rel_oid FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.table_name = 'reports' AND tm.relkind IN ('r', 'p'))

  UNION ALL
  SELECT 52, '04_columns_and_constraints', 'constraint:support_attachment_chk_008',
    CASE
      WHEN con.conname IS NULL THEN 'MISSING'
      WHEN strpos(pg_get_constraintdef(con.oid), 'split_part') > 0
       AND strpos(pg_get_constraintdef(con.oid), 'user_id') > 0
       AND strpos(pg_get_constraintdef(con.oid), '\.\.') > 0
       AND strpos(pg_get_constraintdef(con.oid), '(^|/)') > 0
       AND strpos(pg_get_constraintdef(con.oid), '[0-9a-f]{8}-') > 0
      THEN 'OK'
      ELSE 'WARN'
    END,
    CASE
      WHEN con.conname IS NULL THEN 'missing on public.support_messages'
      ELSE left(pg_get_constraintdef(con.oid), 260)
    END
  FROM (SELECT 1) AS _
  LEFT JOIN pg_catalog.pg_constraint con
    ON con.conname = 'support_attachment_chk'
   AND con.conrelid = (SELECT tm.rel_oid FROM tbl_meta tm WHERE tm.schema_name = 'public' AND tm.table_name = 'support_messages' AND tm.relkind IN ('r', 'p'))

  -- ==========================================================================
  -- 05. FUNCTIONS: SIGNATURES, SECURITY DEFINER, SEARCH_PATH & EXECUTE GRANTS
  -- ==========================================================================
  UNION ALL
  SELECT 60, '05_functions_and_rpcs', 'expected_functions_48_exact_signatures',
    CASE
      WHEN (
        SELECT count(*) FROM expected_functions ef
        WHERE EXISTS (
          SELECT 1 FROM pub_procs pp
          WHERE pp.fn_name = ef.fn_name AND pp.identity_args = ef.identity_args
        )
      ) = 48 THEN 'OK'
      ELSE 'FAIL'
    END,
    format('present=%s/48 | missing=[%s]',
      (SELECT count(*) FROM expected_functions ef
       WHERE EXISTS (
         SELECT 1 FROM pub_procs pp
         WHERE pp.fn_name = ef.fn_name AND pp.identity_args = ef.identity_args
       )),
      COALESCE((SELECT string_agg(ef.fn_name || '(' || ef.identity_args || ')', ', ' ORDER BY ef.fn_name)
                FROM expected_functions ef
                WHERE NOT EXISTS (
                  SELECT 1 FROM pub_procs pp
                  WHERE pp.fn_name = ef.fn_name AND pp.identity_args = ef.identity_args
                )), 'none'))

  UNION ALL
  SELECT 61, '05_functions_and_rpcs', 'fn_secdef_missing_or_unexpected_48',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM expected_functions ef
        JOIN pub_procs pp ON pp.fn_name = ef.fn_name AND pp.identity_args = ef.identity_args
        WHERE pp.prosecdef IS DISTINCT FROM ef.require_secdef
      ) THEN 'FAIL'
      ELSE 'OK'
    END,
    format('missing_secdef=[%s] | unexpected_secdef=[%s]',
      COALESCE((SELECT string_agg(ef.fn_name, ', ' ORDER BY ef.fn_name)
                FROM expected_functions ef
                JOIN pub_procs pp ON pp.fn_name = ef.fn_name AND pp.identity_args = ef.identity_args
                WHERE ef.require_secdef AND NOT pp.prosecdef), 'none'),
      COALESCE((SELECT string_agg(ef.fn_name, ', ' ORDER BY ef.fn_name)
                FROM expected_functions ef
                JOIN pub_procs pp ON pp.fn_name = ef.fn_name AND pp.identity_args = ef.identity_args
                WHERE NOT ef.require_secdef AND pp.prosecdef), 'none'))

  UNION ALL
  SELECT 62, '05_functions_and_rpcs', 'fn_search_path_expected_48',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM expected_functions ef
        JOIN pub_procs pp ON pp.fn_name = ef.fn_name AND pp.identity_args = ef.identity_args
        WHERE pp.sp_entry_count = 0
           OR COALESCE(pp.sp_raw_value, '') NOT IN ('""', '')
      ) THEN 'FAIL'
      ELSE 'OK'
    END,
    format('missing_sp=[%s] | non_empty_sp=[%s]',
      COALESCE((SELECT string_agg(ef.fn_name || CASE WHEN pp.prosecdef THEN '(SECDEF)' ELSE '(INV)' END, ', ' ORDER BY ef.fn_name)
                FROM expected_functions ef
                JOIN pub_procs pp ON pp.fn_name = ef.fn_name AND pp.identity_args = ef.identity_args
                WHERE pp.sp_entry_count = 0), 'none'),
      COALESCE((SELECT string_agg(ef.fn_name || '=' || COALESCE(pp.sp_raw_value, 'NULL'), ', ' ORDER BY ef.fn_name)
                FROM expected_functions ef
                JOIN pub_procs pp ON pp.fn_name = ef.fn_name AND pp.identity_args = ef.identity_args
                WHERE pp.sp_entry_count > 0 AND COALESCE(pp.sp_raw_value, '') NOT IN ('""', '')), 'none'))

  UNION ALL
  SELECT 63, '05_functions_and_rpcs', 'fn_extra_secdef_in_public',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pub_procs pp
        WHERE pp.prosecdef
          AND NOT EXISTS (
            SELECT 1 FROM expected_functions ef
            WHERE ef.fn_name = pp.fn_name AND ef.identity_args = pp.identity_args
          )
          AND (pp.sp_entry_count = 0 OR COALESCE(pp.sp_raw_value, '') NOT IN ('""', ''))
      ) THEN 'WARN'
      ELSE 'INFO'
    END,
    COALESCE(
      (SELECT string_agg(
         format('%s(%s)[sp=%s,pub_exec=%s]',
           pp.fn_name, pp.identity_args,
           CASE WHEN pp.sp_entry_count = 0 THEN 'MISSING' ELSE COALESCE(pp.sp_raw_value, 'empty') END,
           pp.public_can_exec),
         ' | ' ORDER BY pp.fn_name)
       FROM pub_procs pp
       WHERE pp.prosecdef
         AND NOT EXISTS (
           SELECT 1 FROM expected_functions ef
           WHERE ef.fn_name = pp.fn_name AND ef.identity_args = pp.identity_args
         )),
      '0 extra SECURITY DEFINER functions in public outside foundation/001..008'
    )

  UNION ALL
  SELECT 64, '05_functions_and_rpcs', 'fn_secdef_owners_info',
    'INFO',
    COALESCE(
      (SELECT string_agg(DISTINCT pp.owner_name, ', ' ORDER BY pp.owner_name)
       FROM pub_procs pp WHERE pp.prosecdef),
      'none'
    )

  UNION ALL
  SELECT 65, '05_functions_and_rpcs', 'fn_execute_grants_and_revokes_48',
    CASE
      WHEN NOT (rc.has_role_anon AND rc.has_role_auth AND rc.has_role_service) THEN 'NOT CHECKABLE'
      WHEN EXISTS (
        SELECT 1 FROM expected_functions ef
        JOIN pub_procs pp ON pp.fn_name = ef.fn_name AND pp.identity_args = ef.identity_args
        WHERE pp.public_can_exec
           OR (ef.grant_tier = 'internal' AND (
                 has_function_privilege('anon', pp.oid, 'EXECUTE')
                 OR has_function_privilege('authenticated', pp.oid, 'EXECUTE')
               ))
           OR (ef.grant_tier = 'service_only' AND (
                 has_function_privilege('anon', pp.oid, 'EXECUTE')
                 OR has_function_privilege('authenticated', pp.oid, 'EXECUTE')
                 OR NOT has_function_privilege('service_role', pp.oid, 'EXECUTE')
               ))
           OR (ef.grant_tier = 'authenticated' AND (
                 has_function_privilege('anon', pp.oid, 'EXECUTE')
                 OR NOT has_function_privilege('authenticated', pp.oid, 'EXECUTE')
                 OR NOT has_function_privilege('service_role', pp.oid, 'EXECUTE')
               ))
           OR (ef.grant_tier = 'public_client' AND (
                 NOT has_function_privilege('anon', pp.oid, 'EXECUTE')
                 OR NOT has_function_privilege('authenticated', pp.oid, 'EXECUTE')
                 OR NOT has_function_privilege('service_role', pp.oid, 'EXECUTE')
               ))
      ) THEN 'FAIL'
      ELSE 'OK'
    END,
    COALESCE(
      (SELECT 'mismatches: ' || string_agg(
         format('%s(%s:pub=%s,anon=%s,auth=%s,svc=%s)',
           ef.fn_name, ef.grant_tier, pp.public_can_exec,
           has_function_privilege('anon', pp.oid, 'EXECUTE'),
           has_function_privilege('authenticated', pp.oid, 'EXECUTE'),
           has_function_privilege('service_role', pp.oid, 'EXECUTE')),
         ' | ' ORDER BY ef.fn_name)
       FROM expected_functions ef
       JOIN pub_procs pp ON pp.fn_name = ef.fn_name AND pp.identity_args = ef.identity_args
       WHERE pp.public_can_exec
          OR (ef.grant_tier = 'internal' AND (
                has_function_privilege('anon', pp.oid, 'EXECUTE')
                OR has_function_privilege('authenticated', pp.oid, 'EXECUTE')
              ))
          OR (ef.grant_tier = 'service_only' AND (
                has_function_privilege('anon', pp.oid, 'EXECUTE')
                OR has_function_privilege('authenticated', pp.oid, 'EXECUTE')
                OR NOT has_function_privilege('service_role', pp.oid, 'EXECUTE')
              ))
          OR (ef.grant_tier = 'authenticated' AND (
                has_function_privilege('anon', pp.oid, 'EXECUTE')
                OR NOT has_function_privilege('authenticated', pp.oid, 'EXECUTE')
                OR NOT has_function_privilege('service_role', pp.oid, 'EXECUTE')
              ))
          OR (ef.grant_tier = 'public_client' AND (
                NOT has_function_privilege('anon', pp.oid, 'EXECUTE')
                OR NOT has_function_privilege('authenticated', pp.oid, 'EXECUTE')
                OR NOT has_function_privilege('service_role', pp.oid, 'EXECUTE')
              ))),
      'all present foundation functions match exact PUBLIC/anon/authenticated/service_role EXECUTE grants (27 internal, 9 service_only, 9 authenticated, 3 public_client)'
    )
  FROM role_ctx rc

  UNION ALL
  SELECT 66, '05_functions_and_rpcs', 'requeue_retryable_push_outbox_007',
    CASE
      WHEN pp.oid IS NULL THEN 'MISSING'
      WHEN pp.proretset AND pg_catalog.pg_get_function_result(pp.oid) ILIKE '%push_notification_outbox%' THEN 'OK'
      ELSE 'WARN'
    END,
    CASE
      WHEN pp.oid IS NULL THEN 'missing public.requeue_retryable_push_outbox(integer, integer)'
      ELSE format('proretset=%s | returns=%s', pp.proretset, pg_catalog.pg_get_function_result(pp.oid))
    END
  FROM (SELECT 1) AS _
  LEFT JOIN pub_procs pp
    ON pp.fn_name = 'requeue_retryable_push_outbox' AND pp.identity_args = 'integer, integer'

  -- ==========================================================================
  -- 06. TRIGGERS (EXACT TIMING / EVENTS / FUNCTION), REALTIME & INDEXES
  -- ==========================================================================
  UNION ALL
  SELECT 70, '06_triggers_and_realtime', 'expected_triggers_58_exact',
    CASE
      WHEN (
        SELECT count(*) FROM expected_triggers et
        WHERE EXISTS (
          SELECT 1 FROM pg_catalog.pg_trigger t
          JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
          JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
          WHERE n.nspname = 'public' AND c.relname = et.table_name
            AND t.tgname = et.trigger_name AND NOT t.tgisinternal
            AND t.tgenabled = 'O'
            AND (t.tgtype::int & 127) = et.expected_tgtype
            AND pn.nspname = 'public' AND p.proname = et.expected_fn
        )
      ) = 58 THEN 'OK'
      ELSE 'FAIL'
    END,
    format('exact_enabled=%s/58 | missing_disabled_or_mismatched=[%s]',
      (SELECT count(*) FROM expected_triggers et
       WHERE EXISTS (
         SELECT 1 FROM pg_catalog.pg_trigger t
         JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
         JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
         WHERE n.nspname = 'public' AND c.relname = et.table_name
           AND t.tgname = et.trigger_name AND NOT t.tgisinternal
           AND t.tgenabled = 'O'
           AND (t.tgtype::int & 127) = et.expected_tgtype
           AND pn.nspname = 'public' AND p.proname = et.expected_fn
       )),
      COALESCE((SELECT string_agg(et.table_name || '.' || et.trigger_name, ', ' ORDER BY et.table_name, et.trigger_name)
                FROM expected_triggers et
                WHERE NOT EXISTS (
                  SELECT 1 FROM pg_catalog.pg_trigger t
                  JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
                  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                  JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
                  JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
                  WHERE n.nspname = 'public' AND c.relname = et.table_name
                    AND t.tgname = et.trigger_name AND NOT t.tgisinternal
                    AND t.tgenabled = 'O'
                    AND (t.tgtype::int & 127) = et.expected_tgtype
                    AND pn.nspname = 'public' AND p.proname = et.expected_fn
                )), 'none'))

  UNION ALL
  SELECT 71, '06_triggers_and_realtime', 'realtime_publication_5_tables',
    CASE
      WHEN (SELECT count(*) FROM pg_catalog.pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename IN (SELECT table_name FROM expected_rt_tables)) = 5
      THEN 'OK'
      ELSE 'FAIL'
    END,
    format('present=[%s] | missing=[%s]',
      COALESCE((SELECT string_agg(tablename, ', ' ORDER BY tablename)
                FROM pg_catalog.pg_publication_tables
                WHERE pubname = 'supabase_realtime' AND schemaname = 'public'), 'none'),
      COALESCE((SELECT string_agg(rt.table_name, ', ' ORDER BY rt.table_name)
                FROM expected_rt_tables rt
                WHERE NOT EXISTS (
                  SELECT 1 FROM pg_catalog.pg_publication_tables pt
                  WHERE pt.pubname = 'supabase_realtime' AND pt.schemaname = 'public' AND pt.tablename = rt.table_name
                )), 'none'))

  UNION ALL
  SELECT 72, '06_triggers_and_realtime', 'replica_identity_full_5_tables',
    CASE
      WHEN (SELECT count(*) FROM expected_rt_tables rt
            JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.relkind = 'r' AND tm.table_name = rt.table_name
            WHERE tm.relreplident = 'f') = 5
      THEN 'OK'
      ELSE 'FAIL'
    END,
    COALESCE(
      (SELECT 'not_full=[' || string_agg(rt.table_name, ', ' ORDER BY rt.table_name) || ']'
       FROM expected_rt_tables rt
       LEFT JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.relkind = 'r' AND tm.table_name = rt.table_name
       WHERE COALESCE(tm.relreplident::text, 'MISSING') <> 'f'),
      'all 5 realtime tables have REPLICA IDENTITY FULL'
    )

  UNION ALL
  SELECT 73, '06_triggers_and_realtime', 'key_indexes_check',
    CASE
      WHEN (SELECT count(*) FROM pg_catalog.pg_indexes
            WHERE schemaname = 'public'
              AND indexname IN ('idx_pets_listing_oldest_first', 'idx_pno_stale_recovery', 'uq_notifications_user_dedupe', 'uq_pno_idempotency')) = 4
      THEN 'OK'
      ELSE 'WARN'
    END,
    format('present=[%s] | missing=[%s]',
      COALESCE((SELECT string_agg(indexname, ', ' ORDER BY indexname)
                FROM pg_catalog.pg_indexes
                WHERE schemaname = 'public'
                  AND indexname IN ('idx_pets_listing_oldest_first', 'idx_pno_stale_recovery', 'uq_notifications_user_dedupe', 'uq_pno_idempotency')), 'none'),
      COALESCE((SELECT string_agg(i.idx, ', ' ORDER BY i.idx)
                FROM (VALUES ('idx_pets_listing_oldest_first'), ('idx_pno_stale_recovery'), ('uq_notifications_user_dedupe'), ('uq_pno_idempotency')) AS i(idx)
                WHERE NOT EXISTS (
                  SELECT 1 FROM pg_catalog.pg_indexes pi
                  WHERE pi.schemaname = 'public' AND pi.indexname = i.idx
                )), 'none'))

  -- ==========================================================================
  -- 07. STORAGE BUCKETS & POLICIES
  -- ==========================================================================
  UNION ALL
  SELECT 80, '07_storage', 'bucket:' || eb.bucket_id,
    CASE
      WHEN tm.rel_oid IS NULL OR NOT tm.can_read OR NOT (tm.cols @> ARRAY['id', 'public', 'file_size_limit']::text[]) THEN 'NOT CHECKABLE'
      WHEN br.bucket_id IS NULL THEN 'MISSING'
      WHEN br.is_public = eb.expected_public AND br.max_bytes = eb.expected_max_bytes THEN 'OK'
      ELSE 'MISMATCH'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'NOT CHECKABLE (storage.buckets table not visible)'
      WHEN NOT tm.can_use_schema THEN 'NOT CHECKABLE (no USAGE privilege on schema storage)'
      WHEN NOT tm.can_select_table THEN 'NOT CHECKABLE (no SELECT privilege on storage.buckets)'
      WHEN NOT (tm.cols @> ARRAY['id', 'public', 'file_size_limit']::text[]) THEN 'NOT CHECKABLE (expected columns id/public/file_size_limit missing)'
      WHEN br.bucket_id IS NULL THEN format('missing (expected public=%s, max=%s bytes)', eb.expected_public, eb.expected_max_bytes)
      ELSE format('public=%s (exp %s) | max_bytes=%s (exp %s)', br.is_public, eb.expected_public, br.max_bytes, eb.expected_max_bytes)
    END
  FROM expected_buckets eb
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'storage' AND tm.table_name = 'buckets'
  LEFT JOIN bucket_rows br ON br.bucket_id = eb.bucket_id

  UNION ALL
  SELECT 81, '07_storage', 'storage_objects_policies_8',
    CASE
      WHEN (SELECT count(*) FROM pg_catalog.pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname IN (SELECT policy_name FROM expected_storage_policies)) = 8
      THEN 'OK'
      ELSE 'FAIL'
    END,
    format('present=%s/8 | missing=[%s]',
      (SELECT count(*) FROM pg_catalog.pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname IN (SELECT policy_name FROM expected_storage_policies)),
      COALESCE((SELECT string_agg(ep.policy_name, ', ' ORDER BY ep.policy_name)
                FROM expected_storage_policies ep
                WHERE NOT EXISTS (
                  SELECT 1 FROM pg_catalog.pg_policies pp
                  WHERE pp.schemaname = 'storage' AND pp.tablename = 'objects' AND pp.policyname = ep.policy_name
                )), 'none'))

  UNION ALL
  SELECT 82, '07_storage', 'storage_policies_008_path_guard',
    CASE
      WHEN (
        SELECT count(*) FROM pg_catalog.pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects'
          AND (
            (policyname = 'meow_owner_upload'
              AND strpos(COALESCE(with_check, ''), '\.\.') > 0
              AND strpos(COALESCE(with_check, ''), '(^|/)') > 0
              AND strpos(COALESCE(with_check, ''), '[0-9a-f]{8}-') > 0)
            OR (policyname IN ('meow_support_att_read', 'meow_report_att_read')
              AND strpos(COALESCE(qual, ''), '\.\.') > 0
              AND strpos(COALESCE(qual, ''), '(^|/)') > 0)
          )
      ) = 3 THEN 'OK'
      ELSE 'WARN'
    END,
    format('with_008_regex=%s/3 (checked via strpos for literal \.\. and (^|/), plus UUID regex on meow_owner_upload)',
      (SELECT count(*) FROM pg_catalog.pg_policies
       WHERE schemaname = 'storage' AND tablename = 'objects'
         AND (
           (policyname = 'meow_owner_upload'
             AND strpos(COALESCE(with_check, ''), '\.\.') > 0
             AND strpos(COALESCE(with_check, ''), '(^|/)') > 0
             AND strpos(COALESCE(with_check, ''), '[0-9a-f]{8}-') > 0)
           OR (policyname IN ('meow_support_att_read', 'meow_report_att_read')
             AND strpos(COALESCE(qual, ''), '\.\.') > 0
             AND strpos(COALESCE(qual, ''), '(^|/)') > 0)
         )))

  -- ==========================================================================
  -- 08. WEBHOOK TRIGGERS, CRON, PG_NET & OUTBOX COUNTS (NO SECRETS / NO PII)
  -- ==========================================================================
  UNION ALL
  SELECT 90, '08_webhooks_cron_and_outbox', 'push_outbox_webhook_trigger_structure',
    CASE
      WHEN NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_trigger t
        JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
        JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
        WHERE n.nspname = 'public' AND c.relname = 'push_notification_outbox'
          AND NOT t.tgisinternal AND pn.nspname IN ('supabase_functions', 'net')
      ) THEN 'MISSING'
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_trigger t
        JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
        JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
        WHERE n.nspname = 'public' AND c.relname = 'push_notification_outbox'
          AND NOT t.tgisinternal AND pn.nspname IN ('supabase_functions', 'net')
          AND t.tgenabled = 'O'
          AND (t.tgtype::int & 1) <> 0
          AND (t.tgtype::int & 2) = 0
          AND (t.tgtype::int & 4) <> 0
          AND (t.tgtype::int & 16) <> 0
      ) THEN 'INFO'
      ELSE 'WARN'
    END,
    COALESCE(
      (SELECT string_agg(
                format('%s (fn=%s.%s, enabled=%s, timing=%s, level=%s, ins=%s, upd=%s, del=%s)',
                  t.tgname, pn.nspname, p.proname, t.tgenabled,
                  CASE WHEN (t.tgtype::int & 2) <> 0 THEN 'BEFORE' ELSE 'AFTER' END,
                  CASE WHEN (t.tgtype::int & 1) <> 0 THEN 'ROW' ELSE 'STMT' END,
                  ((t.tgtype::int & 4) <> 0), ((t.tgtype::int & 16) <> 0), ((t.tgtype::int & 8) <> 0)),
                ' | ' ORDER BY t.tgname)
       FROM pg_catalog.pg_trigger t
       JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
       JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
       WHERE n.nspname = 'public' AND c.relname = 'push_notification_outbox'
         AND NOT t.tgisinternal AND pn.nspname IN ('supabase_functions', 'net')),
      'no supabase_functions/net trigger found on public.push_notification_outbox'
    ) || ' [tgargs intentionally unread; trigger existence does NOT prove target URL, headers, PUSH_WEBHOOK_SECRET, or delivery]'

  UNION ALL
  SELECT 91, '08_webhooks_cron_and_outbox', 'supabase_functions.hooks',
    CASE
      WHEN tm.rel_oid IS NULL THEN 'INFO'
      WHEN NOT tm.can_read THEN 'NOT CHECKABLE'
      ELSE 'INFO'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'table absent (Supabase Webhooks typically use pg_trigger -> supabase_functions.http_request)'
      WHEN NOT tm.can_use_schema THEN 'NOT CHECKABLE (no USAGE privilege on schema supabase_functions)'
      WHEN NOT tm.can_select_table THEN 'NOT CHECKABLE (no SELECT privilege on supabase_functions.hooks)'
      ELSE COALESCE(
        (SELECT x.cnt || ' row(s) in supabase_functions.hooks (payload/headers intentionally hidden; does NOT prove valid URL/secret)'
         FROM (SELECT query_to_xml('SELECT count(*)::bigint AS cnt FROM supabase_functions.hooks', false, false, '') AS doc) d,
              XMLTABLE('/table/row' PASSING d.doc COLUMNS cnt bigint PATH 'cnt') x
         LIMIT 1),
        '0 row(s)'
      )
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'supabase_functions' AND tm.table_name = 'hooks'

  UNION ALL
  SELECT 92, '08_webhooks_cron_and_outbox', 'pg_cron:cron.job',
    CASE
      WHEN tm.rel_oid IS NULL OR NOT tm.can_read OR NOT (tm.cols @> ARRAY['jobid', 'schedule', 'active', 'command']::text[]) THEN 'NOT CHECKABLE'
      ELSE 'INFO'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'NOT CHECKABLE (cron.job absent — pg_cron not installed)'
      WHEN NOT tm.can_use_schema THEN 'NOT CHECKABLE (no USAGE privilege on schema cron)'
      WHEN NOT tm.can_select_table THEN 'NOT CHECKABLE (no SELECT privilege on cron.job)'
      WHEN NOT (tm.cols @> ARRAY['jobid', 'schedule', 'active', 'command']::text[]) THEN 'NOT CHECKABLE (expected columns missing on cron.job)'
      ELSE COALESCE(
        (SELECT string_agg(
                  format('id=%s schedule=%s active=%s matches_bg_jobs=%s',
                    cj.jobid, cj.schedule, cj.active, cj.matches_bg_jobs),
                  ' | ' ORDER BY cj.jobid)
         FROM cron_job_rows cj),
        '0 cron jobs configured'
      ) || ' [commands & job names hidden; substring match does NOT prove valid URL/secret/HTTP 200]'
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'cron' AND tm.table_name = 'job'

  UNION ALL
  SELECT 93, '08_webhooks_cron_and_outbox', 'pg_cron:job_run_details_24h',
    CASE
      WHEN tm.rel_oid IS NULL OR NOT tm.can_read OR NOT (tm.cols @> ARRAY['status', 'start_time']::text[]) THEN 'NOT CHECKABLE'
      ELSE 'INFO'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'NOT CHECKABLE (cron.job_run_details absent)'
      WHEN NOT tm.can_use_schema THEN 'NOT CHECKABLE (no USAGE privilege on schema cron)'
      WHEN NOT tm.can_select_table THEN 'NOT CHECKABLE (no SELECT privilege on cron.job_run_details)'
      WHEN NOT (tm.cols @> ARRAY['status', 'start_time']::text[]) THEN 'NOT CHECKABLE (expected columns status/start_time missing)'
      ELSE COALESCE(
        (SELECT format('total_24h=%s | succeeded=%s | failed=%s | running=%s (return_message hidden)',
           cr.total_24h, cr.ok_24h, cr.fail_24h, cr.run_24h)
         FROM cron_runs_summary cr LIMIT 1),
        'total_24h=0'
      )
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'cron' AND tm.table_name = 'job_run_details'

  UNION ALL
  SELECT 94, '08_webhooks_cron_and_outbox', 'pg_net:queue_and_responses',
    CASE
      WHEN q.rel_oid IS NULL AND r.rel_oid IS NULL THEN 'NOT CHECKABLE'
      WHEN (q.rel_oid IS NOT NULL AND NOT q.can_read) OR (r.rel_oid IS NOT NULL AND NOT r.can_read) THEN 'NOT CHECKABLE'
      ELSE 'INFO'
    END,
    format('http_request_queue=%s | _http_response=%s (url/headers/body/error_msg hidden)',
      CASE
        WHEN q.rel_oid IS NULL THEN 'absent'
        WHEN NOT q.can_read THEN 'NOT CHECKABLE'
        ELSE COALESCE(
          (SELECT x.c::text
           FROM (SELECT query_to_xml('SELECT count(*)::bigint AS c FROM net.http_request_queue', false, false, '') AS doc) d,
                XMLTABLE('/table/row' PASSING d.doc COLUMNS c bigint PATH 'c') x
           LIMIT 1),
          '0'
        )
      END,
      CASE
        WHEN r.rel_oid IS NULL THEN 'absent'
        WHEN NOT r.can_read THEN 'NOT CHECKABLE'
        WHEN r.cols @> ARRAY['status_code', 'created']::text[] THEN COALESCE(
          (SELECT format('total=%s(2xx_24h=%s,4xx_24h=%s,5xx_24h=%s,other_24h=%s)',
             nr.total_rows, nr.s2xx_24h, nr.s4xx_24h, nr.s5xx_24h, nr.sother_24h)
           FROM net_resp_summary nr LIMIT 1),
          'total=0'
        )
        ELSE COALESCE(
          (SELECT 'total=' || x.c::text
           FROM (SELECT query_to_xml('SELECT count(*)::bigint AS c FROM net._http_response', false, false, '') AS doc) d,
                XMLTABLE('/table/row' PASSING d.doc COLUMNS c bigint PATH 'c') x
           LIMIT 1),
          'total=0'
        )
      END)
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta q ON q.schema_name = 'net' AND q.table_name = 'http_request_queue'
  LEFT JOIN tbl_meta r ON r.schema_name = 'net' AND r.table_name = '_http_response'

  UNION ALL
  SELECT 95, '08_webhooks_cron_and_outbox', 'runtime_proof_boundary',
    'NOT CHECKABLE',
    'Single read-only SQL cannot verify Edge Function deploys/verify_jwt, Secrets (EMAIL_PROVIDER=brevo, FIREBASE_SERVICE_ACCOUNT_JSON, PUSH_WEBHOOK_SECRET, BACKGROUND_JOBS_SECRET, ACCOUNT_DELETION_OTP_SECRET, ALLOWED_ORIGINS), Webhook target URL/headers, or real FCM/Brevo delivery.'

  UNION ALL
  SELECT 96, '08_webhooks_cron_and_outbox', 'counts:user_push_tokens',
    CASE
      WHEN tm.rel_oid IS NULL OR NOT tm.can_read OR NOT (tm.cols @> ARRAY['is_active', 'platform']::text[]) THEN 'NOT CHECKABLE'
      ELSE 'INFO'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'MISSING table public.user_push_tokens'
      WHEN NOT tm.can_use_schema THEN 'NOT CHECKABLE (no USAGE privilege on schema public)'
      WHEN NOT tm.can_select_table THEN 'NOT CHECKABLE (no SELECT privilege on public.user_push_tokens)'
      WHEN NOT (tm.cols @> ARRAY['is_active', 'platform']::text[]) THEN 'NOT CHECKABLE (expected columns is_active/platform missing)'
      ELSE COALESCE(
        (SELECT format('total=%s | active=%s | active_android=%s', x.total_cnt, x.active_cnt, x.active_android_cnt)
         FROM (SELECT query_to_xml(
                 'SELECT count(*)::bigint AS total_cnt, count(*) FILTER (WHERE is_active)::bigint AS active_cnt, count(*) FILTER (WHERE is_active AND platform = ''android'')::bigint AS active_android_cnt FROM public.user_push_tokens',
                 false, false, ''
               ) AS doc) d,
              XMLTABLE('/table/row' PASSING d.doc
                COLUMNS total_cnt bigint PATH 'total_cnt',
                        active_cnt bigint PATH 'active_cnt',
                        active_android_cnt bigint PATH 'active_android_cnt'
              ) x
         LIMIT 1),
        'total=0'
      )
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.table_name = 'user_push_tokens' AND tm.relkind IN ('r', 'p')

  UNION ALL
  SELECT 97, '08_webhooks_cron_and_outbox', 'counts:push_notification_outbox',
    CASE
      WHEN tm.rel_oid IS NULL OR NOT tm.can_read OR NOT (tm.cols @> ARRAY['status', 'attempt_count', 'max_attempts', 'locked_at', 'updated_at']::text[]) THEN 'NOT CHECKABLE'
      ELSE 'INFO'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'MISSING table public.push_notification_outbox'
      WHEN NOT tm.can_use_schema THEN 'NOT CHECKABLE (no USAGE privilege on schema public)'
      WHEN NOT tm.can_select_table THEN 'NOT CHECKABLE (no SELECT privilege on public.push_notification_outbox)'
      WHEN NOT (tm.cols @> ARRAY['status', 'attempt_count', 'max_attempts', 'locked_at', 'updated_at']::text[]) THEN 'NOT CHECKABLE (expected columns missing)'
      ELSE COALESCE(
        (SELECT format('total=%s | pending=%s | processing=%s | sent=%s | skipped=%s | failed=%s | exhausted=%s | stale_processing=%s',
           x.total_cnt, x.pending_cnt, x.processing_cnt, x.sent_cnt, x.skipped_cnt, x.failed_cnt, x.exhausted_cnt, x.stale_cnt)
         FROM (SELECT query_to_xml(
                 'SELECT count(*)::bigint AS total_cnt, count(*) FILTER (WHERE status = ''pending'')::bigint AS pending_cnt, count(*) FILTER (WHERE status = ''processing'')::bigint AS processing_cnt, count(*) FILTER (WHERE status = ''sent'')::bigint AS sent_cnt, count(*) FILTER (WHERE status = ''skipped'')::bigint AS skipped_cnt, count(*) FILTER (WHERE status = ''failed'')::bigint AS failed_cnt, count(*) FILTER (WHERE attempt_count >= max_attempts)::bigint AS exhausted_cnt, count(*) FILTER (WHERE status = ''processing'' AND COALESCE(locked_at, updated_at) <= timezone(''utc'', now()) - interval ''2 minutes'')::bigint AS stale_cnt FROM public.push_notification_outbox',
                 false, false, ''
               ) AS doc) d,
              XMLTABLE('/table/row' PASSING d.doc
                COLUMNS total_cnt bigint PATH 'total_cnt',
                        pending_cnt bigint PATH 'pending_cnt',
                        processing_cnt bigint PATH 'processing_cnt',
                        sent_cnt bigint PATH 'sent_cnt',
                        skipped_cnt bigint PATH 'skipped_cnt',
                        failed_cnt bigint PATH 'failed_cnt',
                        exhausted_cnt bigint PATH 'exhausted_cnt',
                        stale_cnt bigint PATH 'stale_cnt'
              ) x
         LIMIT 1),
        'total=0'
      )
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.table_name = 'push_notification_outbox' AND tm.relkind IN ('r', 'p')

  UNION ALL
  SELECT 98, '08_webhooks_cron_and_outbox', 'counts:email_delivery_outbox',
    CASE
      WHEN tm.rel_oid IS NULL OR NOT tm.can_read OR NOT (tm.cols @> ARRAY['status']::text[]) THEN 'NOT CHECKABLE'
      ELSE 'INFO'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'MISSING table public.email_delivery_outbox'
      WHEN NOT tm.can_use_schema THEN 'NOT CHECKABLE (no USAGE privilege on schema public)'
      WHEN NOT tm.can_select_table THEN 'NOT CHECKABLE (no SELECT privilege on public.email_delivery_outbox)'
      WHEN NOT (tm.cols @> ARRAY['status']::text[]) THEN 'NOT CHECKABLE (column status missing)'
      ELSE COALESCE(
        (SELECT format('total=%s | pending=%s | processing=%s | sent=%s | failed=%s',
           x.total_cnt, x.pending_cnt, x.processing_cnt, x.sent_cnt, x.failed_cnt)
         FROM (SELECT query_to_xml(
                 'SELECT count(*)::bigint AS total_cnt, count(*) FILTER (WHERE status = ''pending'')::bigint AS pending_cnt, count(*) FILTER (WHERE status = ''processing'')::bigint AS processing_cnt, count(*) FILTER (WHERE status = ''sent'')::bigint AS sent_cnt, count(*) FILTER (WHERE status = ''failed'')::bigint AS failed_cnt FROM public.email_delivery_outbox',
                 false, false, ''
               ) AS doc) d,
              XMLTABLE('/table/row' PASSING d.doc
                COLUMNS total_cnt bigint PATH 'total_cnt',
                        pending_cnt bigint PATH 'pending_cnt',
                        processing_cnt bigint PATH 'processing_cnt',
                        sent_cnt bigint PATH 'sent_cnt',
                        failed_cnt bigint PATH 'failed_cnt'
              ) x
         LIMIT 1),
        'total=0'
      )
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.table_name = 'email_delivery_outbox' AND tm.relkind IN ('r', 'p')

  UNION ALL
  SELECT 99, '08_webhooks_cron_and_outbox', 'counts:storage_cleanup_queue',
    CASE
      WHEN tm.rel_oid IS NULL OR NOT tm.can_read OR NOT (tm.cols @> ARRAY['status']::text[]) THEN 'NOT CHECKABLE'
      ELSE 'INFO'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'MISSING table public.storage_cleanup_queue'
      WHEN NOT tm.can_use_schema THEN 'NOT CHECKABLE (no USAGE privilege on schema public)'
      WHEN NOT tm.can_select_table THEN 'NOT CHECKABLE (no SELECT privilege on public.storage_cleanup_queue)'
      WHEN NOT (tm.cols @> ARRAY['status']::text[]) THEN 'NOT CHECKABLE (column status missing)'
      ELSE COALESCE(
        (SELECT format('total=%s | pending=%s | processing=%s | deleted=%s | failed=%s',
           x.total_cnt, x.pending_cnt, x.processing_cnt, x.deleted_cnt, x.failed_cnt)
         FROM (SELECT query_to_xml(
                 'SELECT count(*)::bigint AS total_cnt, count(*) FILTER (WHERE status = ''pending'')::bigint AS pending_cnt, count(*) FILTER (WHERE status = ''processing'')::bigint AS processing_cnt, count(*) FILTER (WHERE status = ''deleted'')::bigint AS deleted_cnt, count(*) FILTER (WHERE status = ''failed'')::bigint AS failed_cnt FROM public.storage_cleanup_queue',
                 false, false, ''
               ) AS doc) d,
              XMLTABLE('/table/row' PASSING d.doc
                COLUMNS total_cnt bigint PATH 'total_cnt',
                        pending_cnt bigint PATH 'pending_cnt',
                        processing_cnt bigint PATH 'processing_cnt',
                        deleted_cnt bigint PATH 'deleted_cnt',
                        failed_cnt bigint PATH 'failed_cnt'
              ) x
         LIMIT 1),
        'total=0'
      )
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.table_name = 'storage_cleanup_queue' AND tm.relkind IN ('r', 'p')

  -- ==========================================================================
  -- 09. ADMIN RBAC, APP SECTIONS, FEATURE FLAGS & CONFIG PRIVACY
  -- ==========================================================================
  UNION ALL
  SELECT 100, '09_admin_rbac_and_flags', 'active_role_assignments_by_role',
    CASE
      WHEN r.rel_oid IS NULL OR u.rel_oid IS NULL THEN 'MISSING'
      WHEN NOT (r.can_read AND u.can_read) THEN 'NOT CHECKABLE'
      WHEN NOT (r.cols @> ARRAY['id', 'code', 'is_active']::text[] AND u.cols @> ARRAY['role_id', 'is_active', 'revoked_at', 'expires_at']::text[]) THEN 'NOT CHECKABLE'
      ELSE 'INFO'
    END,
    CASE
      WHEN r.rel_oid IS NULL OR u.rel_oid IS NULL THEN 'MISSING public.admin_roles or public.user_role_assignments'
      WHEN NOT (r.can_read AND u.can_read) THEN 'NOT CHECKABLE (no USAGE/SELECT privilege on RBAC tables)'
      WHEN NOT (r.cols @> ARRAY['id', 'code', 'is_active']::text[] AND u.cols @> ARRAY['role_id', 'is_active', 'revoked_at', 'expires_at']::text[]) THEN 'NOT CHECKABLE (expected columns missing on RBAC tables)'
      ELSE COALESCE(
        (SELECT string_agg(format('%s=%s', x.role_code, x.active_cnt), ' | ' ORDER BY x.role_code)
         FROM (SELECT query_to_xml(
                 'SELECT ar.code::text AS role_code, COALESCE(cnt.active_cnt, 0)::bigint AS active_cnt FROM public.admin_roles ar LEFT JOIN (SELECT role_id, count(*) AS active_cnt FROM public.user_role_assignments WHERE is_active = true AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > timezone(''utc'', now())) GROUP BY role_id) cnt ON cnt.role_id = ar.id WHERE ar.is_active = true ORDER BY ar.code',
                 false, false, ''
               ) AS doc) d,
              XMLTABLE('/table/row' PASSING d.doc
                COLUMNS role_code text PATH 'role_code',
                        active_cnt bigint PATH 'active_cnt'
              ) x),
        '0 active role assignments'
      )
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta r ON r.schema_name = 'public' AND r.table_name = 'admin_roles' AND r.relkind IN ('r', 'p')
  LEFT JOIN tbl_meta u ON u.schema_name = 'public' AND u.table_name = 'user_role_assignments' AND u.relkind IN ('r', 'p')

  UNION ALL
  SELECT 101, '09_admin_rbac_and_flags', 'app_sections_state',
    CASE
      WHEN tm.rel_oid IS NULL THEN 'MISSING'
      WHEN NOT tm.can_read OR NOT (tm.cols @> ARRAY['code', 'status', 'is_visible_in_nav', 'sort_order']::text[]) THEN 'NOT CHECKABLE'
      ELSE 'INFO'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'MISSING public.app_sections'
      WHEN NOT tm.can_read THEN 'NOT CHECKABLE (no USAGE/SELECT privilege on public.app_sections)'
      WHEN NOT (tm.cols @> ARRAY['code', 'status', 'is_visible_in_nav', 'sort_order']::text[]) THEN 'NOT CHECKABLE (expected columns missing on public.app_sections)'
      ELSE COALESCE(
        (SELECT string_agg(format('%s:%s(nav=%s)', x.code, x.status, x.nav), ' | ' ORDER BY x.sort_order, x.code)
         FROM (SELECT query_to_xml(
                 'SELECT code::text AS code, status::text AS status, is_visible_in_nav::boolean AS nav, sort_order::int AS sort_order FROM public.app_sections ORDER BY sort_order, code',
                 false, false, ''
               ) AS doc) d,
              XMLTABLE('/table/row' PASSING d.doc
                COLUMNS code text PATH 'code',
                        status text PATH 'status',
                        nav boolean PATH 'nav',
                        sort_order integer PATH 'sort_order'
              ) x),
        '0 rows'
      )
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.table_name = 'app_sections' AND tm.relkind IN ('r', 'p')

  UNION ALL
  SELECT 102, '09_admin_rbac_and_flags', 'feature_flags_must_be_false',
    CASE
      WHEN tm.rel_oid IS NULL THEN 'MISSING'
      WHEN NOT tm.can_read OR NOT (tm.cols @> ARRAY['key', 'enabled']::text[]) THEN 'NOT CHECKABLE'
      WHEN EXISTS (SELECT 1 FROM feature_flag_rows fr WHERE fr.is_enabled = true) THEN 'WARN'
      ELSE 'OK'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'MISSING public.feature_flags'
      WHEN NOT tm.can_read THEN 'NOT CHECKABLE (no USAGE/SELECT privilege on public.feature_flags)'
      WHEN NOT (tm.cols @> ARRAY['key', 'enabled']::text[]) THEN 'NOT CHECKABLE (expected columns key/enabled missing)'
      ELSE COALESCE(
        (SELECT string_agg(format('%s=%s', fr.flag_key, fr.is_enabled), ' | ' ORDER BY fr.flag_key)
         FROM feature_flag_rows fr),
        '0 rows'
      )
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.table_name = 'feature_flags' AND tm.relkind IN ('r', 'p')

  UNION ALL
  SELECT 103, '09_admin_rbac_and_flags', 'app_config_key_visibility_no_values',
    CASE
      WHEN tm.rel_oid IS NULL THEN 'MISSING'
      WHEN NOT tm.can_read OR NOT (tm.cols @> ARRAY['namespace', 'key', 'is_public']::text[]) THEN 'NOT CHECKABLE'
      WHEN EXISTS (
        SELECT 1 FROM app_config_rows ar
        WHERE ar.ns = 'global' AND ar.k = 'support_email_recipient' AND ar.pub = true
      ) THEN 'FAIL'
      ELSE 'INFO'
    END,
    CASE
      WHEN tm.rel_oid IS NULL THEN 'MISSING public.app_config_entries'
      WHEN NOT tm.can_read THEN 'NOT CHECKABLE (no USAGE/SELECT privilege on public.app_config_entries)'
      WHEN NOT (tm.cols @> ARRAY['namespace', 'key', 'is_public']::text[]) THEN 'NOT CHECKABLE (expected columns namespace/key/is_public missing)'
      ELSE COALESCE(
        (SELECT string_agg(format('%s.%s(public=%s)', ar.ns, ar.k, ar.pub), ' | ' ORDER BY ar.ns, ar.k)
         FROM app_config_rows ar),
        '0 matching rows (values intentionally hidden)'
      )
    END
  FROM (SELECT 1) AS _
  LEFT JOIN tbl_meta tm ON tm.schema_name = 'public' AND tm.table_name = 'app_config_entries' AND tm.relkind IN ('r', 'p')

  -- ==========================================================================
  -- 10. REFERENCE SEED ROW COUNTS (FOUNDATION 002 & 004 — SINGLE READ/TABLE)
  -- ==========================================================================
  UNION ALL
  SELECT 110, '10_reference_seed_counts', 'rows:' || rc.table_name,
    CASE
      WHEN rc.rel_oid IS NULL THEN 'MISSING'
      WHEN NOT rc.can_read THEN 'NOT CHECKABLE'
      WHEN COALESCE(rc.actual_rows, -1) = rc.expected_rows THEN 'OK'
      ELSE 'MISMATCH'
    END,
    CASE
      WHEN rc.rel_oid IS NULL THEN format('missing table public.%s', rc.table_name)
      WHEN NOT rc.can_read THEN format('NOT CHECKABLE (no USAGE/SELECT privilege on public.%s)', rc.table_name)
      ELSE format('actual=%s | expected=%s', COALESCE(rc.actual_rows::text, 'NULL'), rc.expected_rows)
    END
  FROM ref_counts_raw rc
)

SELECT section, item, status, detail
FROM audit_rows
ORDER BY sort_order, section, item;
