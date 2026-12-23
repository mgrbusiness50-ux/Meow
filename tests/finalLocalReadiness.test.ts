// ============================================================================
// Meow P1-P5 Final Local Readiness Verification Suite
// Verifies static SQL integrity (balanced syntax, RLS, search_path, REVOKE/GRANT),
// 100% RPC name & argument alignment across app/Edge Functions vs 001-005 SQL,
// newly added claim_pending_storage_cleanup & admin_soft_delete_pet contracts,
// send-push-notification processed_at/locked_at alignment, and P2 mapper/service
// alignment (blocked_users, contact_requests, pet_health_records, reports,
// support_messages, deferred user_custom_stickers guard).
// NOTE: Local PostgreSQL is NOT installed; these tests verify contracts & static
// SQL integrity ONLY and do NOT substitute for live meow-staging execution.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  mapContactRequestToDbInsert,
  mapDbBlockedUserToModel,
  mapDbContactRequestToModel,
  mapDbHealthRecordToModel,
  mapDbReportToModel,
  mapDbSupportMessageToModel,
  mapHealthRecordToDbPayload,
} from '../src/services/supabaseMappers.ts';

const SQL_FILES = [
  'supabase/foundation/001_p1_foundation_schema.sql',
  'supabase/foundation/002_p1_reference_seed.sql',
  'supabase/foundation/003_p2_domain_schema.sql',
  'supabase/foundation/004_p3_rbac_security_audit.sql',
  'supabase/foundation/005_p4_ops_storage_outbox.sql',
  'supabase/foundation/006_notifications_push_completion.sql',
  'supabase/foundation/007_push_outbox_recovery.sql',
];

function readAllFoundationSql(): string {
  return SQL_FILES.map((f) => fs.readFileSync(path.resolve(f), 'utf8')).join('\n');
}

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectSourceFiles(full, out);
    else if (/\.(ts|tsx|js)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('P1-P5 Final Local Readiness', () => {
  const allSql = readAllFoundationSql();
  const p4Sql = fs.readFileSync(
    path.resolve('supabase/foundation/005_p4_ops_storage_outbox.sql'),
    'utf8'
  );

  it('1. All foundation SQL files have balanced dollar-quotes and parentheses', () => {
    for (const rel of SQL_FILES) {
      const txt = fs.readFileSync(path.resolve(rel), 'utf8');
      const dqCount = (txt.match(/\$\$/g) || []).length;
      expect(dqCount % 2, `${rel} dollar-quote parity`).toBe(0);

      let depth = 0;
      let inStr = false;
      let inLineComment = false;
      for (let i = 0; i < txt.length; i++) {
        const ch = txt[i];
        const nx = txt[i + 1];
        if (inLineComment) {
          if (ch === '\n') inLineComment = false;
          continue;
        }
        if (!inStr && ch === '-' && nx === '-') {
          inLineComment = true;
          i++;
          continue;
        }
        if (ch === "'") {
          if (inStr && nx === "'") {
            i++;
            continue;
          }
          inStr = !inStr;
          continue;
        }
        if (!inStr) {
          if (ch === '(') depth++;
          else if (ch === ')') depth--;
        }
      }
      expect(depth, `${rel} paren balance`).toBe(0);
    }
  });

  it('2. Every public table enables RLS and every public function sets search_path = empty', () => {
    const tables = [
      ...allSql.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+public\.([a-z0-9_]+)/gi),
    ].map((m) => m[1]);
    expect(tables.length).toBe(42);

    const rlsTables = new Set(
      [
        ...allSql.matchAll(
          /ALTER\s+TABLE\s+public\.([a-z0-9_]+)\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/gi
        ),
      ].map((m) => m[1])
    );
    const missingRls = tables.filter((t) => !rlsTables.has(t));
    expect(missingRls).toEqual([]);

    const fnDefs = [
      ...allSql.matchAll(
        /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-z0-9_]+)\s*\([^)]*\)([\s\S]*?)AS\s+\$\$/gi
      ),
    ];
    const fnNames = new Set(fnDefs.map((m) => m[1]));
    expect(fnNames.size).toBe(46);
    expect(fnDefs.length).toBe(48);
    const missingSearchPath = fnDefs
      .filter((m) => !/SET\s+search_path\s*=\s*''/i.test(m[2]))
      .map((m) => m[1]);
    expect(missingSearchPath).toEqual([]);
  });

  it('3. Every .rpc() call across src/ and supabase/functions/ matches SQL function name and parameter names', () => {
    const fnArgs = new Map<string, string[]>();
    const fnRe =
      /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-z0-9_]+)\s*\(([\s\S]*?)\)\s*RETURNS/gi;
    let m: RegExpExecArray | null;
    while ((m = fnRe.exec(allSql))) {
      const name = m[1];
      const rawArgs = m[2].trim();
      const names = rawArgs
        ? rawArgs
            .split(',')
            .map((s) => s.trim().split(/\s+/)[0])
            .filter(Boolean)
        : [];
      fnArgs.set(name, names);
    }

    const sourceFiles = [
      ...collectSourceFiles(path.resolve('src')),
      ...collectSourceFiles(path.resolve('supabase/functions')),
    ];
    const mismatches: string[] = [];

    for (const file of sourceFiles) {
      const txt = fs.readFileSync(file, 'utf8');
      const rpcRe = /\.rpc\s*\(\s*['"]([a-z0-9_]+)['"](?:\s*,\s*\{([\s\S]*?)\})?/g;
      let r: RegExpExecArray | null;
      while ((r = rpcRe.exec(txt))) {
        const fn = r[1];
        const expected = fnArgs.get(fn);
        if (!expected) {
          mismatches.push(`MISSING_RPC:${fn}`);
          continue;
        }
        if (r[2]) {
          const keys = [...r[2].matchAll(/\b([a-z_][a-z0-9_]*)\s*:/gi)].map((k) => k[1]);
          for (const key of keys) {
            if (!expected.includes(key)) {
              mismatches.push(`ARG_MISMATCH:${fn}.${key}`);
            }
          }
        }
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('4. claim_pending_storage_cleanup and admin_soft_delete_pet are strictly service_role-only with safety guards', () => {
    expect(p4Sql).toMatch(/CREATE OR REPLACE FUNCTION public\.claim_pending_storage_cleanup\(/);
    expect(p4Sql).toMatch(/FOR UPDATE SKIP LOCKED/);
    expect(p4Sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.claim_pending_storage_cleanup\(integer, integer\) FROM PUBLIC, anon, authenticated;/
    );
    expect(p4Sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.claim_pending_storage_cleanup\(integer, integer\) TO service_role;/
    );

    expect(p4Sql).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_soft_delete_pet\(/);
    expect(p4Sql).toMatch(/permission_denied_admin_moderation/);
    expect(p4Sql).toMatch(/INSERT INTO public\.admin_audit_logs/);
    expect(p4Sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.admin_soft_delete_pet\(uuid, uuid, text\) FROM PUBLIC, anon, authenticated;/
    );
    expect(p4Sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.admin_soft_delete_pet\(uuid, uuid, text\) TO service_role;/
    );
    // Traversal guard inside storage_cleanup_queue inserts
    const traversalGuards = p4Sql.match(/pp\.storage_path !~ '\(\\\.\\\.\|\^\/\|\\\\\)'/g) || [];
    expect(traversalGuards.length).toBeGreaterThanOrEqual(2);
  });

  it('5. Edge Functions match P2/P4 column contracts (processed_at/locked_at, P2 pets columns, no legacy 008 message)', () => {
    const pushFn = fs.readFileSync(
      path.resolve('supabase/functions/send-push-notification/index.ts'),
      'utf8'
    );
    expect(pushFn).toContain('processed_at:');
    expect(pushFn).toContain('locked_at:');
    expect(pushFn).not.toMatch(/\bsent_at\s*:/);

    const adminFn = fs.readFileSync(
      path.resolve('supabase/functions/admin-moderation/index.ts'),
      'utf8'
    );
    expect(adminFn).toContain('species_id, breed_id, hybrid_breed');
    expect(adminFn).toContain(".from('pet_species')");
    expect(adminFn).toContain(".from('pet_breeds')");
    expect(adminFn).toContain(".from('pet_photos')");
    expect(adminFn).not.toContain('name, species, breed, status, adoption_type, photos');

    const delFn = fs.readFileSync(
      path.resolve('supabase/functions/delete-account/index.ts'),
      'utf8'
    );
    expect(delFn).not.toContain('التحديث 008');
  });

  it('6. P2 mappers & data service use canonical P2 columns and guard deferred user_custom_stickers', () => {
    const crInsert = mapContactRequestToDbInsert({
      senderId: 'u1',
      receiverId: 'u2',
      receiverPetId: 'p2',
      type: 'adoption',
      message: 'مرحبا',
    });
    expect(crInsert.request_type).toBe('adoption');
    expect(crInsert).not.toHaveProperty('type');

    const hrInsert = mapHealthRecordToDbPayload(
      {
        petId: 'p1',
        title: 'تطعيم رباعي',
        type: 'vaccine',
        date: '2026-12-01',
        completed: true,
      },
      'u1'
    );
    expect(hrInsert.record_type).toBe('vaccine');
    expect(hrInsert).not.toHaveProperty('type');

    expect(
      mapDbContactRequestToModel({
        id: 'cr1',
        legacy_id: null,
        sender_id: 'u1',
        receiver_id: 'u2',
        sender_pet_id: null,
        receiver_pet_id: 'p2',
        request_type: 'adoption',
        message: 'hi',
        status: 'pending',
        celebrated: false,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      }).type
    ).toBe('adoption');

    expect(
      mapDbHealthRecordToModel({
        id: 'hr1',
        legacy_id: null,
        pet_id: 'p1',
        owner_id: 'u1',
        title: 'فحص',
        record_type: 'checkup',
        record_date: '2026-12-01',
        next_due_date: null,
        clinic_name: null,
        notes: null,
        completed: false,
        deleted_at: null,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      }).type
    ).toBe('checkup');

    expect(
      mapDbBlockedUserToModel({
        blocker_id: 'u1',
        blocked_id: 'u2',
        pet_name_context: 'ميشو',
        created_at: '2026-12-01T00:00:00Z',
      }).petName
    ).toBe('ميشو');

    expect(
      mapDbReportToModel({
        id: 'r1',
        reporter_id: 'u1',
        target_user_id: 'u2',
        target_user_name_snapshot: 'مستخدم مخالف',
        target_type: 'user',
        pet_id: null,
        conversation_id: null,
        reason_id: 'rr1',
        details: 'تفاصيل',
        status: 'pending_review',
        reviewed_by: null,
        admin_notes: null,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      }).targetUserName
    ).toBe('مستخدم مخالف');

    expect(
      mapDbSupportMessageToModel({
        id: 's1',
        user_id: 'u1',
        category_id: 'sc1',
        sender_name: 'أحمد',
        reply_email: 'ahmed@example.com',
        sender_phone: '01000000000',
        subject: 'موضوع',
        message: 'رسالة',
        status: 'new',
        priority: 'normal',
        assigned_admin_id: null,
        admin_reply: null,
        replied_at: null,
        email_notified: false,
        email_notified_at: null,
        metadata: {},
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      }).senderEmail
    ).toBe('ahmed@example.com');

    const dataSvc = fs.readFileSync(
      path.resolve('src/services/supabaseDataService.ts'),
      'utf8'
    );
    expect(dataSvc).toContain('isMissingRelationError');
    expect(dataSvc).toContain('pet_name_context');
    expect(dataSvc).toContain('target_user_name_snapshot');
    expect(dataSvc).toContain('attachment_bucket');
    expect(dataSvc).toContain('resolveReportReasonId');
    expect(dataSvc).toContain('resolveSupportCategoryId');
    expect(dataSvc).toContain('reply_email');
  });

  it('7. 006 completes notification producers, push outbox enqueue, retry schedule, and immutability', () => {
    const p6Sql = fs.readFileSync(
      path.resolve('supabase/foundation/006_notifications_push_completion.sql'),
      'utf8'
    );
    for (const fn of [
      'handle_contact_request_created',
      'handle_contact_request_accepted',
      'handle_new_message_events',
      'protect_notification_update',
      'enqueue_external_push_for_notification',
      'set_push_outbox_retry_schedule',
    ]) {
      expect(p6Sql).toContain(`CREATE OR REPLACE FUNCTION public.${fn}`);
    }
    for (const trg of [
      'trg_contact_requests_notify_created',
      'trg_contact_requests_notify_accepted',
      'trg_messages_after_insert_notify',
      'trg_notifications_protect_update',
      'trg_notifications_enqueue_push',
      'trg_push_outbox_retry_schedule',
    ]) {
      expect(p6Sql).toContain(`CREATE TRIGGER ${trg}`);
    }
    expect(p6Sql).toContain('public.user_private_details');
    expect(p6Sql).toContain('public.conversation_participants');
    expect(p6Sql).toContain('actor_user_id');
    expect(p6Sql).toContain('notification_type');
    expect(p6Sql).toContain('idempotency_key');
    expect(p6Sql).not.toContain('conversation_user_state');
    expect(p6Sql).not.toContain('legacy_id');
    expect(p6Sql).toContain("'notifications_version'");
    expect(p6Sql).toContain('"1.0.0"');
    expect(p6Sql).toContain('BEGIN;');
    expect(p6Sql.trim().endsWith('COMMIT;')).toBe(true);
  });

  it('8. 007 terminalizes exhausted push rows, limits recovery to attempts below max, and prunes terminal failed rows', () => {
    const p7Sql = fs.readFileSync(
      path.resolve('supabase/foundation/007_push_outbox_recovery.sql'),
      'utf8'
    );
    expect(p7Sql).toContain(
      'DROP FUNCTION IF EXISTS public.requeue_retryable_push_outbox(integer, integer);'
    );
    expect(p7Sql).toMatch(
      /CREATE OR REPLACE FUNCTION public\.requeue_retryable_push_outbox\([\s\S]*?RETURNS SETOF public\.push_notification_outbox/
    );
    expect(p7Sql).toContain("WHERE status = 'pending'");
    expect(p7Sql).toContain("WHERE status = 'processing'");
    expect(p7Sql).toContain('attempt_count >= max_attempts');
    expect(p7Sql).toContain('o.attempt_count < o.max_attempts');
    expect(p7Sql).toContain("o.status = 'pending' AND o.updated_at <= v_stale_cutoff");
    expect(p7Sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(p7Sql).toContain('stale_processing_max_attempts');
    expect(p7Sql).toContain('max_attempts_reached');
    expect(p7Sql).toContain("OR (status = 'failed' AND attempt_count >= max_attempts)");
    expect(p7Sql).toContain(
      'GRANT EXECUTE ON FUNCTION public.requeue_retryable_push_outbox(integer, integer) TO service_role;'
    );
    expect(p7Sql).toContain(
      'GRANT EXECUTE ON FUNCTION public.prune_completed_push_outbox(integer) TO service_role;'
    );
    expect(p7Sql).toContain("'push_recovery_version'");
    expect(p7Sql).toContain('"1.0.0"');
    expect(p7Sql).toContain('BEGIN;');
    expect(p7Sql.trim().endsWith('COMMIT;')).toBe(true);
  });
});
