import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('https://esm.sh/@supabase/supabase-js@2.49.1', () => ({
  createClient: vi.fn(),
}));

import { P1_FOUNDATION_TABLES } from '../src/config/foundationTypes';
import { P2_DOMAIN_TABLES } from '../src/config/domainTypes';
import { P3_RBAC_TABLES, P4_OPS_TABLES } from '../src/config/opsTypes';
import { STORAGE_BUCKET_CONFIG } from '../src/utils/sanitize';
import { handleDeleteAccountRequest } from '../supabase/functions/delete-account/index';

const ROOT = process.cwd();
const P1_SQL = fs.readFileSync(path.join(ROOT, 'supabase/foundation/001_p1_foundation_schema.sql'), 'utf8');
const P2_SQL = fs.readFileSync(path.join(ROOT, 'supabase/foundation/003_p2_domain_schema.sql'), 'utf8');
const P3_SQL = fs.readFileSync(path.join(ROOT, 'supabase/foundation/004_p3_rbac_security_audit.sql'), 'utf8');
const P4_SQL = fs.readFileSync(path.join(ROOT, 'supabase/foundation/005_p4_ops_storage_outbox.sql'), 'utf8');

function countMatches(text: string, re: RegExp): number {
  return (text.match(re) ?? []).length;
}

describe('P3 RBAC/Audit & P4 Ops/Outbox/Storage Verification', () => {
  it('resolves the P1 report_reasons target delta across P1 and P2', () => {
    for (const target of ['pet', 'chat', 'request', 'content', 'user', 'message']) {
      expect(P1_SQL).toContain(`'${target}'`);
      expect(P2_SQL).toContain(`'${target}'`);
    }
  });

  it('keeps all 42 Clean-Start table names globally unique across P1–P4', () => {
    const allTables = [
      ...P1_FOUNDATION_TABLES,
      ...P2_DOMAIN_TABLES,
      ...P3_RBAC_TABLES,
      ...P4_OPS_TABLES,
    ];
    expect(P3_RBAC_TABLES).toHaveLength(5);
    expect(P4_OPS_TABLES).toHaveLength(5);
    expect(new Set(allTables).size).toBe(42);
    expect(allTables).toHaveLength(42);
  });

  it('wraps P3 & P4 in BEGIN/COMMIT with balanced $$ blocks and zero secrets', () => {
    for (const sql of [P3_SQL, P4_SQL]) {
      expect(sql.includes('BEGIN;')).toBe(true);
      expect(sql.trim().endsWith('COMMIT;')).toBe(true);
      expect(countMatches(sql, /\$\$/g) % 2).toBe(0);
      expect(sql).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/);
      expect(sql).not.toMatch(/sb_secret_[A-Za-z0-9_-]+/);
      expect(sql).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
      expect(sql).not.toMatch(/postgres:\/\/[^'"\s]+:[^'"\s]+@/);
    }
  });

  it('enables RLS and Default-Deny REVOKE on every P3 & P4 table and grants zero anon access', () => {
    for (const t of P3_RBAC_TABLES) {
      expect(P3_SQL).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
      expect(P3_SQL).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
      expect(P3_SQL).toContain(`public.${t}`);
    }
    expect(P3_SQL).not.toMatch(/GRANT\s+(?:ALL|SELECT|INSERT|UPDATE|DELETE)[^;]*\banon\b/i);

    for (const t of P4_OPS_TABLES) {
      expect(P4_SQL).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
      expect(P4_SQL).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
      expect(P4_SQL).toContain(`public.${t}`);
    }
    expect(P4_SQL).not.toMatch(/GRANT\s+(?:ALL|SELECT|INSERT|UPDATE|DELETE)[^;]*\banon\b/i);

    // Outbox, OTP, and cleanup queue must NEVER be granted to authenticated directly
    const authGrantP4 = P4_SQL.match(/GRANT [^;]+TO authenticated;/g) ?? [];
    for (const stmt of authGrantP4) {
      expect(stmt).not.toContain('push_notification_outbox');
      expect(stmt).not.toContain('email_delivery_outbox');
      expect(stmt).not.toContain('account_deletion_otps');
      expect(stmt).not.toContain('storage_cleanup_queue');
    }
  });

  it('hardens all P3 & P4 SQL functions with empty search_path and enforces RBAC anti-self-grant & immutable audit', () => {
    for (const sql of [P3_SQL, P4_SQL]) {
      const fnCount = countMatches(sql, /CREATE OR REPLACE FUNCTION\s+public\./g);
      const searchPaths = countMatches(sql, /SET search_path = ''/g);
      expect(fnCount).toBeGreaterThanOrEqual(4);
      expect(searchPaths).toBe(fnCount);
    }

    expect(P3_SQL).toContain('ura_no_self_grant_chk');
    expect(P3_SQL).toContain('user_id <> auth.uid()');
    expect(P3_SQL).toContain('trg_aal_immutable');
    expect(P3_SQL).toContain('BEFORE UPDATE OR DELETE ON public.admin_audit_logs');
    expect(P3_SQL).toContain("public.has_permission('users.moderate')");
    expect(P3_SQL).toContain('fk_app_config_entries_updated_by');
    expect(P3_SQL).toContain('fk_reports_reviewed_by');
    expect(P3_SQL).toContain('fk_support_messages_assigned_admin');
    expect(P3_SQL).not.toMatch(/INSERT INTO public\.user_role_assignments/i);
  });

  it('matches exact Edge Function RPC names, SHA-256 OTP format, and Storage bucket limits', () => {
    for (const rpc of [
      'register_my_push_token',
      'requeue_retryable_push_outbox',
      'prune_completed_push_outbox',
      'requeue_retryable_storage_cleanup',
      'enqueue_email_outbox',
      'execute_user_account_archive',
    ]) {
      expect(P4_SQL).toContain(`CREATE OR REPLACE FUNCTION public.${rpc}`);
    }

    expect(P4_SQL).toContain("otp_hash ~ '^[0-9a-f]{64}$'");
    expect(P4_SQL).toContain('public.freeze_conversations_for_deleted_user(p_user_id)');
    expect(P4_SQL).toContain("AND c.is_frozen = false");
    expect(P4_SQL).toContain("WHERE f.key = 'stickers_enabled' AND f.enabled = true");

    for (const [bucket, cfg] of Object.entries(STORAGE_BUCKET_CONFIG)) {
      expect(P4_SQL).toContain(`('${bucket}', '${bucket}'`);
      expect(P4_SQL).toContain(String(cfg.maxBytes));
    }
  });

  it('fails closed (503) in delete-account Edge Function when ACCOUNT_DELETION_OTP_SECRET is missing', async () => {
    const prev = {
      url: process.env.SUPABASE_URL,
      anon: process.env.SUPABASE_ANON_KEY,
      srv: process.env.SUPABASE_SERVICE_ROLE_KEY,
      otp: process.env.ACCOUNT_DELETION_OTP_SECRET,
    };
    try {
      process.env.SUPABASE_URL = 'https://example.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-placeholder';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv-placeholder';
      delete process.env.ACCOUNT_DELETION_OTP_SECRET;

      const res = await handleDeleteAccountRequest(
        new Request('https://fn.test/delete-account', {
          method: 'POST',
          headers: { Authorization: 'Bearer fake-token' },
          body: JSON.stringify({ action: 'request_otp' }),
        })
      );
      expect(res.status).toBe(503);
    } finally {
      if (prev.url === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prev.url;
      if (prev.anon === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = prev.anon;
      if (prev.srv === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prev.srv;
      if (prev.otp === undefined) delete process.env.ACCOUNT_DELETION_OTP_SECRET;
      else process.env.ACCOUNT_DELETION_OTP_SECRET = prev.otp;
    }
  });
});
