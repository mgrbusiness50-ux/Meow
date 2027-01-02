import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SQL_009 = fs.readFileSync(
  path.join(ROOT, 'supabase/foundation/009_admin_backend_completion.sql'),
  'utf8'
);
const ANSWER_FN = fs.readFileSync(
  path.join(ROOT, 'supabase/functions/admin-reply-support/index.ts'),
  'utf8'
);
const CONFIG_TOML = fs.readFileSync(path.join(ROOT, 'supabase/config.toml'), 'utf8');

describe('Migration 009 (prepared locally, not auto-applied) + admin-reply-support contract', () => {
  it('uses column-scoped UPDATE grants for reports & support_messages with RBAC-gated RLS from 004', () => {
    expect(SQL_009).toContain('REVOKE UPDATE ON TABLE public.reports FROM authenticated;');
    expect(SQL_009).toContain(
      'GRANT UPDATE (status, reviewed_by, admin_notes)\n  ON TABLE public.reports TO authenticated;'
    );
    expect(SQL_009).toContain(
      'REVOKE UPDATE ON TABLE public.support_messages FROM authenticated;'
    );
    expect(SQL_009).toContain(
      'GRANT UPDATE (status, priority, assigned_admin_id, admin_reply, replied_at)\n  ON TABLE public.support_messages TO authenticated;'
    );
    expect(SQL_009).not.toMatch(/GRANT UPDATE ON TABLE public\.reports TO authenticated/i);
    expect(SQL_009).not.toMatch(/GRANT UPDATE ON TABLE public\.support_messages TO authenticated/i);
  });

  it('grants CRUD on all nine reference tables gated by options.write with audit triggers', () => {
    const referenceTables = [
      'pet_species',
      'pet_breeds',
      'pet_colors',
      'pet_personality_traits',
      'health_statuses',
      'vaccination_statuses',
      'geo_locations',
      'report_reasons',
      'support_categories',
    ];
    for (const table of referenceTables) {
      expect(SQL_009).toContain(`'${table}'`);
    }
    expect(SQL_009).toContain("public.has_permission(''options.write'')");
    expect(SQL_009).toContain('FOR INSERT TO authenticated WITH CHECK');
    expect(SQL_009).toContain('FOR DELETE TO authenticated USING');
    expect(SQL_009).toContain('EXECUTE FUNCTION public.trg_write_admin_audit()');
    expect(SQL_009).toContain('GRANT INSERT, UPDATE, DELETE ON TABLE');
  });

  it('defines ad_placements with RLS, audit trigger, frequency controls, test/live mode, and public RPC', () => {
    expect(SQL_009).toContain('CREATE TABLE IF NOT EXISTS public.ad_placements');
    expect(SQL_009).toContain('ENABLE ROW LEVEL SECURITY');
    expect(SQL_009).toContain('test_mode boolean NOT NULL DEFAULT true');
    expect(SQL_009).toContain('frequency_every_n_requests integer NOT NULL DEFAULT 1');
    expect(SQL_009).toContain('min_interval_seconds integer NOT NULL DEFAULT 60');
    expect(SQL_009).toContain('max_impressions_per_session integer NOT NULL DEFAULT 3');
    expect(SQL_009).toContain('ca-app-pub-3940256099942544/6300978111');
    expect(SQL_009).toContain("public.has_permission('config.write')");
    expect(SQL_009).toContain('CREATE OR REPLACE FUNCTION public.get_public_ad_placements');
    expect(SQL_009).toContain("f.key = 'ads_enabled'");
    expect(SQL_009).toContain('GRANT EXECUTE ON FUNCTION public.get_public_ad_placements(text) TO anon, authenticated, service_role;');
    expect(SQL_009).toContain('trg_audit_ad_placements');
  });

  it('adds admin dashboard/outbox RPCs and a service_role-only super admin bootstrap by email', () => {
    expect(SQL_009).toContain('CREATE OR REPLACE FUNCTION public.admin_dashboard_stats()');
    expect(SQL_009).toContain('CREATE OR REPLACE FUNCTION public.admin_list_email_outbox(');
    expect(SQL_009).toContain('CREATE OR REPLACE FUNCTION public.admin_list_push_outbox(');
    expect(SQL_009).toContain('CREATE OR REPLACE FUNCTION public.admin_bootstrap_super_admin(p_email text)');
    expect(SQL_009).toContain('LOWER(u.email) = v_email');
    expect(SQL_009).toContain('REVOKE ALL ON FUNCTION public.admin_bootstrap_super_admin(text) FROM PUBLIC, anon, authenticated;');
    expect(SQL_009).toContain('GRANT EXECUTE ON FUNCTION public.admin_bootstrap_super_admin(text) TO service_role;');
    expect(SQL_009).toContain("'admin_backend_version'");
    expect(SQL_009).toMatch(/BEGIN;[\s\S]*COMMIT;/);
    expect(SQL_009).not.toMatch(/password\s*=\s*['"][^'"]+['"]/i);
  });

  it('registers admin-reply-support with verify_jwt=true and enforces RBAC + Brevo + audit with no admin email', () => {
    expect(CONFIG_TOML).toContain('[functions.admin-reply-support]');
    const section = CONFIG_TOML.split('[functions.admin-reply-support]')[1] ?? '';
    expect(section.slice(0, 80)).toContain('verify_jwt = true');

    expect(ANSWER_FN).toContain("hasPermissionRpc('has_permission'");
    expect(ANSWER_FN).toContain("p_permission: 'support.manage'");
    expect(ANSWER_FN).toContain("emailConfig.provider !== 'brevo'");
    expect(ANSWER_FN).toContain("from('admin_audit_logs')");
    expect(ANSWER_FN).toContain("action: 'support.reply'");
    expect(ANSWER_FN).toContain("from('support_messages')");
    expect(ANSWER_FN).toContain('sendTransactionalEmail');
    expect(ANSWER_FN).not.toContain('send-support-email');
    expect(ANSWER_FN).not.toContain('mgrbusiness50@gmail.com');
    expect(ANSWER_FN).not.toContain('SUPABASE_SERVICE_ROLE_KEY=');
  });
});
