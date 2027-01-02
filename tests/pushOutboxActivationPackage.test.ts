import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const PKG_DIR = 'supabase/admin/push-outbox-activation';

function read(relPath: string): string {
  return readFileSync(join(ROOT, relPath), 'utf8');
}

const sql = read(`${PKG_DIR}/01_sql_editor.sql`);
const dashboard = read(`${PKG_DIR}/02_dashboard_steps.md`);
const readme = read(`${PKG_DIR}/README.md`);
const sql009 = read('supabase/foundation/009_admin_backend_completion.sql');
const reference = read('supabase/admin/PUSH_OUTBOX_OPERATIONS.md');

describe('Push Outbox manual activation package', () => {
  it('1. embeds the exact updated RPC definitions and grants from Foundation 009', () => {
    const statsStart = sql009.indexOf('CREATE OR REPLACE FUNCTION public.admin_dashboard_stats()');
    const statsEnd = sql009.indexOf('CREATE OR REPLACE FUNCTION public.admin_list_email_outbox(');
    expect(statsStart).toBeGreaterThan(-1);
    expect(statsEnd).toBeGreaterThan(statsStart);
    const statsBlock = sql009.slice(statsStart, statsEnd).trim();

    const listStart = sql009.indexOf('CREATE OR REPLACE FUNCTION public.admin_list_push_outbox(');
    const listEnd = sql009.indexOf(
      '-- ----------------------------------------------------------------------------\n-- 5. Safe Super Admin Bootstrap',
      listStart
    );
    expect(listStart).toBeGreaterThan(-1);
    expect(listEnd).toBeGreaterThan(listStart);
    const listBlock = sql009.slice(listStart, listEnd).trim();

    expect(sql).toContain(statsBlock);
    expect(sql).toContain(listBlock);
    expect(sql).toContain("'push_outbox_retryable_failed'");
    expect(sql).toContain("'push_outbox_terminal_failed'");
    expect(sql).toContain("'failed_retryable'");
    expect(sql).toContain("'failed_terminal'");

    const revokeStats = 'REVOKE ALL ON FUNCTION public.admin_dashboard_stats() FROM PUBLIC, anon;';
    const grantStats = 'GRANT EXECUTE ON FUNCTION public.admin_dashboard_stats() TO authenticated, service_role;';
    const revokeList = 'REVOKE ALL ON FUNCTION public.admin_list_push_outbox(integer, text) FROM PUBLIC, anon;';
    const grantList = 'GRANT EXECUTE ON FUNCTION public.admin_list_push_outbox(integer, text) TO authenticated, service_role;';
    for (const line of [revokeStats, grantStats, revokeList, grantList]) {
      expect(sql.split(line).length - 1).toBe(1);
    }
  });

  it('2. includes extensions, guarded Cron scheduling with Vault and 60s timeout, and stage verifications', () => {
    expect(sql).toContain('CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;');
    expect(sql).toContain('CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;');
    expect(sql).toContain('GRANT USAGE ON SCHEMA cron TO postgres;');

    expect(sql).toContain("'meow-process-background-jobs'");
    expect(sql).toContain("'*/2 * * * *'");
    expect(sql).toContain('timeout_milliseconds := 60000');
    expect(sql).toContain("name = 'supabase_project_url'");
    expect(sql).toContain("name = 'background_jobs_secret'");
    expect(sql).toContain("'https://xpqddjbccaqqygrmhkme.supabase.co'");
    expect(sql).toContain('another_cron_job_already_targets_process_background_jobs_review_cron_job_table');
    expect(sql).toContain('cron_job_already_exists_with_expected_definition_no_duplicate_created');
    expect(sql).toContain('PERFORM cron.schedule(');

    for (const required of [
      'FROM pg_extension',
      'FROM cron.job',
      'FROM cron.job_run_details',
      'FROM vault.decrypted_secrets',
      'FROM net._http_response',
      'SELECT public.admin_dashboard_stats()',
      "FROM public.admin_list_push_outbox(5, 'failed_retryable')",
      "FROM public.admin_list_push_outbox(5, 'failed_terminal')",
    ]) {
      expect(sql).toContain(required);
    }

    expect(sql).toContain("PERFORM cron.unschedule('meow-process-background-jobs');");
    expect(sql).toContain('DROP TRIGGER IF EXISTS "meow-push-outbox-webhook" ON public.push_notification_outbox;');
    expect(sql).not.toMatch(/^\s*DROP\s+EXTENSION\b/im);
    expect(sql).not.toMatch(/^\s*DELETE\s+FROM\s+vault\./im);
  });

  it('3. matches the reference configuration and documents Dashboard steps separately', () => {
    expect(reference).toContain('INSERT + UPDATE');
    expect(reference).toContain('*/2 * * * *');
    expect(reference).toContain('timeout_milliseconds := 60000');
    expect(reference).toContain('supabase_project_url');
    expect(reference).toContain('background_jobs_secret');
    expect(reference).toContain('supabase/admin/push-outbox-activation/01_sql_editor.sql');

    for (const doc of [dashboard, readme, sql]) {
      expect(doc).toContain('xpqddjbccaqqygrmhkme');
    }

    for (const required of [
      'PUSH_WEBHOOK_SECRET',
      'BACKGROUND_JOBS_SECRET',
      'FIREBASE_SERVICE_ACCOUNT_JSON',
      'functions/secrets',
      'settings/vault/secrets',
      'supabase_project_url',
      'background_jobs_secret',
      'meow-push-outbox-webhook',
      'push_notification_outbox',
      'Insert',
      'Update',
      'HTTP Request',
      'x-webhook-secret',
      'send-push-notification',
      'Database Webhooks',
      'cron.job',
      'net._http_response',
      'cron.job_run_details',
      'webhook_trigger_function_present',
      'database_webhook_trigger_count',
      'is_database_webhook',
      'trg_push_outbox_retry_schedule',
      '5.8',
    ]) {
      expect(dashboard, `dashboard steps should mention ${required}`).toContain(required);
    }

    expect(readme).toContain('01_sql_editor.sql');
    expect(readme).toContain('02_dashboard_steps.md');
    expect(readme).toContain('Stage 0');
    expect(readme).toContain('Stage 1');
    expect(readme).toContain('Stage 2');
    expect(readme).toContain('Stage 3');
    expect(readme).toContain('Stage 4');
    expect(readme).toContain('Stage 5');
  });

  it('4. contains no real/weak secrets and no direct secret-value verification queries', () => {
    const combined = `${sql}\n${dashboard}\n${readme}`;

    expect(combined).not.toMatch(/sbp_[A-Za-z0-9]+/);
    expect(combined).not.toMatch(/eyJhbGci[A-Za-z0-9._-]+/);
    expect(combined).not.toMatch(/xkeysib-[A-Za-z0-9_-]+/);
    expect(combined).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----/);
    expect(combined).not.toMatch(/\bwhsec_[A-Za-z0-9+/=]+/);
    expect(combined.toLowerCase()).not.toContain('changeme');

    expect(sql).not.toContain('SELECT * FROM vault.decrypted_secrets');
    expect(sql).toContain('SELECT decrypted_secret INTO v_project_url');
    expect(sql).not.toContain('length(decrypted_secret)');

    expect(sql).not.toMatch(/'x-worker-secret'\s*,\s*'[^']+'/);
    expect(sql).not.toMatch(/'x-webhook-secret'\s*,\s*'[^']+'/);

    expect(dashboard).toContain('x-webhook-secret: $PUSH_WEBHOOK_SECRET');
    expect(dashboard).toContain('x-webhook-secret: $env:PUSH_WEBHOOK_SECRET');
  });
});

describe('Regression: final code review fixes', () => {
  it('5. guards the project target before every mutating stage', () => {
    const seed = read('supabase/foundation/002_p1_reference_seed.sql');
    expect(seed).toContain(`('target_project_ref', '"xpqddjbccaqqygrmhkme"'::jsonb`);
    expect(seed).toContain(`('target_project_name', '"meow-staging"'::jsonb`);
    expect(sql).toContain("WHERE key = 'target_project_ref'");
    expect(sql).toContain("WHERE key = 'target_project_name'");
    expect(sql).toContain("value #>> '{}'");
    expect(sql).toContain('wrong_project_or_missing_schema_metadata_stop');
    expect(sql).toContain('wrong_project_target_ref=');
    expect(sql.split('wrong_project_target_ref=').length - 1).toBeGreaterThanOrEqual(5);
    expect(sql).toContain("v_target_name IS DISTINCT FROM 'meow-staging'");
    expect(readme).toContain('توقف فورًا');
    expect(dashboard).toContain('توقف فورًا');
  });

  it('6. handles missing Vault safely without leaking values', () => {
    expect(sql).toContain('vault_not_available_enable_vault_in_dashboard_first');
    expect(sql).toContain('vault_decrypted_secrets_view');
    expect(dashboard).toContain('بعد Stage 4');
    expect(dashboard).not.toContain('4. انتظر دورة Cron التالية');
    expect(sql).toContain('WITH required_secrets');
    expect(sql).toContain('COALESCE(p.is_present, false)');
    expect(sql).toContain('matches_expected_staging_url');
    expect(sql).toContain("OR v_project_url <> 'https://xpqddjbccaqqygrmhkme.supabase.co'");
    expect(sql).toContain('SELECT decrypted_secret INTO v_project_url');
    expect(sql).toContain('vault_supabase_project_url_must_exist_exactly_once_found_%');
    expect(sql).toContain('vault_background_jobs_secret_must_exist_exactly_once_found_%');
    expect(sql).toContain('v_url_count <> 1');
    expect(sql).toContain('v_secret_count <> 1');
  });

  it('7. rejects duplicate or wrong existing Cron definitions', () => {
    expect(sql).toContain('multiple_cron_jobs_named_meow_process_background_jobs_inspect_and_remove_duplicates_manually');
    expect(sql).toContain('existing_cron_job_definition_mismatch_inspect_and_unschedule_manually');
    expect(sql).toContain('v_existing_command NOT ILIKE');
    expect(sql).toContain("OR COALESCE(v_existing_active, false) IS DISTINCT FROM true");
    expect(sql).toContain('v_existing_count > 1');
    expect(sql).toContain('v_conflict_count > 0');
    expect(sql).toContain('AND jobid <> (');
  });

  it('8. identifies webhook triggers without confusing the retry trigger or relying on internal hooks table', () => {
    const combined = `${sql}\n${dashboard}\n${readme}`;
    expect(sql).toContain('is_database_webhook');
    expect(sql).toContain('database_webhook_trigger_count');
    expect(sql).toContain("pn.nspname = 'supabase_functions' AND p.proname = 'http_request'");
    expect(sql).toContain('trg_push_outbox_retry_schedule');
    expect(dashboard).toContain('trg_push_outbox_retry_schedule');
    expect(dashboard).not.toContain('يجب أن يعيد 0 صفوف قبل الإنشاء');
    expect(combined).not.toMatch(/FROM\s+supabase_functions\.hooks/i);
    expect(combined).not.toMatch(/JOIN\s+net\._http_response/i);
    expect(sql).toContain("to_regclass('net._http_response')");
    expect(sql).toContain("to_regclass('cron.job_run_details')");
    expect(sql).toContain('net_http_response_table_missing_skip_use_edge_function_logs');
    expect(sql).toContain('cron_job_run_details_missing_skip');
    expect(sql).toContain('EXCEPTION WHEN OTHERS THEN');
    expect(dashboard).toContain('كتلة `DO` محمية');
  });

  it('9. uses the allowed webhook timeout and a valid PowerShell probe', () => {
    expect(dashboard).toContain('`10000` ms');
    expect(dashboard).toContain('Timeout=10000');
    expect(reference).toContain('`10000` ms');
    expect(`${sql}\n${dashboard}\n${readme}\n${reference}`).not.toContain('15000');
    expect(dashboard).toContain("--data-binary '@-'");
    expect(dashboard).toContain("'{\"table\":\"push_notification_outbox\",\"type\":\"UPDATE\",\"record\":{\"status\":\"failed\"}}' | curl.exe");
    expect(dashboard).not.toContain('--data \'{\\"table\\"');
  });

  it('10. blocks legacy schema and verifies clean-start outbox columns, retry/prune RPC signatures and grants', () => {
    const preflightStart = sql.indexOf('-- STAGE 2.0 — SCHEMA PREFLIGHT');
    const extensionsStart = sql.indexOf('-- STAGE 2.1 — ENABLE pg_cron AND pg_net');
    expect(preflightStart).toBeGreaterThan(-1);
    expect(extensionsStart).toBeGreaterThan(preflightStart);
    const preflight = sql.slice(preflightStart, extensionsStart);

    expect(preflight).toContain("WHERE key = 'target_project_ref'");
    expect(preflight).toContain("WHERE key = 'target_project_name'");
    expect(preflight).toContain('wrong_project_target_ref=');
    expect(preflight).toContain('legacy_migrations_007_009_push_outbox_schema_detected_stop');
    for (const legacyColumn of [
      'notification_id',
      'sender_user_id',
      'event_type',
      'sent_at',
      'target_tab',
      'dedupe_key',
    ]) {
      expect(preflight).toContain(`'${legacyColumn}'`);
    }

    for (const columnPair of [
      "('id', 'uuid')",
      "('idempotency_key', 'text')",
      "('recipient_user_id', 'uuid')",
      "('actor_user_id', 'uuid')",
      "('notification_type', 'text')",
      "('data_payload', 'jsonb')",
      "('status', 'text')",
      "('attempt_count', 'integer')",
      "('max_attempts', 'integer')",
      "('next_retry_at', 'timestamp with time zone')",
      "('locked_at', 'timestamp with time zone')",
      "('processed_at', 'timestamp with time zone')",
      "('created_at', 'timestamp with time zone')",
      "('updated_at', 'timestamp with time zone')",
    ]) {
      expect(preflight).toContain(columnPair);
    }
    expect(preflight).toContain('schema_preflight_push_outbox_column_mismatch');
    expect(preflight).toContain('push_outbox_column_count');
    expect(readme).toContain('push_outbox_column_count = 17');

    expect(preflight).toContain("to_regprocedure('public.requeue_retryable_push_outbox(integer,integer)')");
    expect(preflight).toContain("to_regprocedure('public.prune_completed_push_outbox(integer)')");
    expect(preflight).toContain('requeue_retryable_push_outbox_must_return_setof_public_push_notification_outbox');
    expect(preflight).toContain('v_outbox_rowtype');
    expect(preflight).toContain('SELECT c.reltype INTO v_outbox_rowtype');
    expect(preflight).toContain('v_rettype IS DISTINCT FROM v_outbox_rowtype');
    expect(preflight).toContain("ARRAY['p_batch_limit', 'p_stale_processing_seconds']");
    expect(preflight).toContain('requeue_retryable_push_outbox_argument_names_mismatch');
    expect(preflight).toContain('prune_completed_push_outbox_must_return_integer');
    expect(preflight).toContain("ARRAY['p_retention_days']");
    expect(preflight).toContain('prune_completed_push_outbox_argument_names_mismatch');
    expect(preflight).toContain("'integer'::regtype");
    expect(preflight).toContain('has_function_privilege(');
    expect(preflight).toContain("'service_role'");
    expect(preflight).toContain('service_role_lacks_execute_on_requeue_retryable_push_outbox');
    expect(preflight).toContain('service_role_lacks_execute_on_prune_completed_push_outbox');

    expect(preflight).not.toContain('CREATE EXTENSION');
    expect(preflight).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|ALTER)\b/im);
  });

  it('11. keeps legacy migrations preserved but blocks their path and points to foundation only', () => {
    const migrationsReadme = read('supabase/migrations/README.md');
    const foundationReadme = read('supabase/foundation/README.md');
    const migration007 = read('supabase/migrations/007_push_notifications.sql');
    const migration009 = read('supabase/migrations/009_production_hardening.sql');
    const deploySh = read('supabase/foundation/deploy_staging.sh');
    const deployPs1 = read('supabase/foundation/Deploy-MeowStaging.ps1');

    expect(migration007).toContain('sent_at');
    expect(migration007).toContain('event_type');
    expect(migration009).toContain('requeue_retryable_push_outbox');
    expect(migrationsReadme).toContain('007_push_notifications.sql');
    expect(migrationsReadme).toContain('009_production_hardening.sql');
    expect(migrationsReadme).toContain('supabase/foundation/');
    expect(migrationsReadme).toContain('لا تنفّذ');
    expect(migrationsReadme).toContain('لا تعدّل ولا تحذف');
    expect(migrationsReadme).toContain('legacy_migrations_007_009_push_outbox_schema_detected_stop');
    expect(foundationReadme).toContain('supabase/migrations/README.md');
    expect(foundationReadme).toContain('المرجع الوحيد');

    expect(readme).toContain('supabase/migrations/README.md');
    expect(readme).toContain('لا تطبّقه ولا تعدّله ولا تحذفه');
    expect(reference).toContain('supabase/migrations/README.md');
    expect(reference).toContain('لا يُطبَّق');

    expect(deploySh).toContain('Never touches supabase/migrations/');
    expect(deployPs1).toContain("'007_push_outbox_recovery.sql'");
    expect(deployPs1).not.toContain('supabase/migrations/007_push_notifications.sql');
    expect(deploySh).not.toContain('007_push_notifications.sql');
  });

  it('12. docs reflect completed Stage 0/1 and the Stage 2.0 to Stage 2.1 order', () => {
    expect(readme).toContain('Stage 0 وStage 1 **مكتملتان**');
    expect(readme).toContain('**Stage 2.0 — Schema Preflight');
    expect(readme).toContain('**Stage 2.1 — تفعيل `pg_cron` و`pg_net`**');
    expect(readme).toContain('legacy_migrations_007_009_push_outbox_schema_detected_stop');
    expect(readme).not.toContain('**Stage 2 — تفعيل `pg_cron` و`pg_net`**');

    expect(dashboard).toContain('Stage 0 وStage 1 مكتملتان');
    expect(dashboard).toContain('Stage 2.0');
    expect(dashboard).toContain('Stage 2.1');
    expect(reference).toContain('Stage 0 وStage 1 مكتملتان');
    expect(reference).toContain('Stage 2.0');
    expect(reference).toContain('Stage 2.1');

    expect(sql).toContain('-- STAGE 2.0 — SCHEMA PREFLIGHT (READ ONLY)');
    expect(sql).toContain('-- STAGE 2.1 — ENABLE pg_cron AND pg_net');
    expect(sql).toContain('-- STAGE 2.2 — VERIFICATION');
  });

  it('13. keeps Stage 5 structural and read-only without simulated-role RPC calls', () => {
    const stage5Start = sql.indexOf('-- STAGE 5 — FINAL VERIFICATION');
    const rollbackStart = sql.indexOf('-- ROLLBACK — RUN MANUALLY ONLY ON FAILURE');
    expect(stage5Start).toBeGreaterThan(-1);
    expect(rollbackStart).toBeGreaterThan(stage5Start);
    const stage5 = sql.slice(stage5Start, rollbackStart);
    expect(stage5).not.toContain('set_config(');
    expect(stage5).not.toContain('SELECT public.admin_dashboard_stats() AS dashboard_stats');
    expect(stage5).not.toContain('FROM public.admin_list_push_outbox(');
    expect(stage5).not.toContain('last_error');
    expect(dashboard).not.toContain('service_role` وهمية');
    expect(dashboard).toContain('ملخص الطابور فقط');
  });
});
