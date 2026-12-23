// ============================================================================
// P0 Private Attachment Ownership / IDOR Hardening Tests
// Covers:
//  1. Foundation 008 static SQL contract & unique balanced dollar-quoting
//  2. Deploy-MeowStaging.ps1 inclusion & VerifyOnly/assertion coverage for 008
//  3. validateOwnedPrivateAttachmentPath positive & negative matrix
//  4. send-support-email runtime end-to-end positive & negative tests:
//     - Cross-user attachment paths blocked BEFORE Storage createSignedUrl
//     - Bucket mismatch blocked BEFORE Storage createSignedUrl
//     - Traversal, encoded, absolute, backslash, whitespace paths blocked
//     - Client-supplied ownerId / attachmentPath tampering ignored
//     - Legitimate owner-prefixed attachments signed & emailed cleanly
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ATTACKER_UID = '11111111-1111-4111-8111-111111111111';
const VICTIM_UID = '22222222-2222-4222-8222-222222222222';
const REPORT_ID = '33333333-3333-4333-8333-333333333333';
const SUPPORT_ID = '44444444-4444-4444-8444-444444444444';

function readFoundationFile(name: string): string {
  return readFileSync(join(process.cwd(), 'supabase/foundation', name), 'utf8');
}

describe('P0 Private Attachment Ownership / IDOR Hardening', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('npm:@supabase/supabase-js@2.49.1');
    delete (globalThis as { Deno?: unknown }).Deno;
  });

  it('1. Foundation 008 enforces DB-layer ownership, safe path rules, update guards, Storage RLS, and balanced dollar-quotes', () => {
    const sql008 = readFoundationFile('008_attachment_ownership_hardening.sql');

    // Immutable helper locked down from PUBLIC/anon
    expect(sql008).toContain('CREATE OR REPLACE FUNCTION public.is_valid_owned_attachment_path(');
    expect(sql008).toContain('IMMUTABLE');
    expect(sql008).toContain("SET search_path = ''");
    expect(sql008).toContain(
      'REVOKE ALL ON FUNCTION public.is_valid_owned_attachment_path(uuid, text) FROM PUBLIC, anon;'
    );
    expect(sql008).toContain(
      'GRANT EXECUTE ON FUNCTION public.is_valid_owned_attachment_path(uuid, text) TO authenticated, service_role;'
    );

    // Strict CHECK constraints preserving ON DELETE SET NULL
    expect(sql008).toContain('ADD CONSTRAINT reports_attachment_chk CHECK');
    expect(sql008).toContain("attachment_bucket = 'report-attachments'");
    expect(sql008).toContain("reporter_id IS NULL OR split_part(attachment_path, '/', 1) = reporter_id::text");

    expect(sql008).toContain('ADD CONSTRAINT support_attachment_chk CHECK');
    expect(sql008).toContain("attachment_bucket = 'support-attachments'");
    expect(sql008).toContain("user_id IS NULL OR split_part(attachment_path, '/', 1) = user_id::text");

    // Hardened INSERT guards preserve 003 rate limits & duplicate checks
    expect(sql008).toContain('CREATE OR REPLACE FUNCTION public.guard_report_insert()');
    expect(sql008).toContain("RAISE EXCEPTION 'invalid_report_attachment_path'");
    expect(sql008).toContain('v_recent_count >= 10');
    expect(sql008).toContain("RAISE EXCEPTION 'duplicate report'");

    expect(sql008).toContain('CREATE OR REPLACE FUNCTION public.guard_support_message_insert()');
    expect(sql008).toContain("RAISE EXCEPTION 'invalid_support_attachment_path'");
    expect(sql008).toContain('v_recent_count >= 5');
    expect(sql008).toContain("RAISE EXCEPTION 'duplicate support message'");

    // BEFORE UPDATE triggers guard against reassignment
    expect(sql008).toContain('CREATE TRIGGER trg_reports_attachment_ownership_guard');
    expect(sql008).toContain(
      'BEFORE UPDATE OF reporter_id, attachment_bucket, attachment_path ON public.reports'
    );
    expect(sql008).toContain('CREATE TRIGGER trg_support_attachment_ownership_guard');
    expect(sql008).toContain(
      'BEFORE UPDATE OF user_id, attachment_bucket, attachment_path ON public.support_messages'
    );

    // Storage RLS defense-in-depth policies
    expect(sql008).toContain('CREATE POLICY meow_owner_upload');
    expect(sql008).toContain('CREATE POLICY meow_support_att_read');
    expect(sql008).toContain('CREATE POLICY meow_report_att_read');

    // Version metadata recorded
    expect(sql008).toContain("'attachment_ownership_version'");
    expect(sql008).toContain('"1.0.0"');

    // Transaction wrapper & balanced unique dollar-quote delimiters
    expect(sql008.trimStart().startsWith('--')).toBe(true);
    expect(sql008).toContain('BEGIN;');
    expect(sql008).toContain('COMMIT;');
    expect(sql008).not.toContain('$$');

    const tags = sql008.match(/\$[A-Za-z_][A-Za-z0-9_]*\$/g) ?? [];
    const counts = new Map<string, number>();
    for (const tag of tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    expect(counts.size).toBeGreaterThanOrEqual(5);
    for (const [tag, count] of counts.entries()) {
      expect(count, `Dollar-quote tag ${tag} must appear exactly twice`).toBe(2);
    }
  });

  it('2. Deploy-MeowStaging.ps1 includes Foundation 008 in ordered SQL list, VerifyOnly state, and assertions', () => {
    const ps1 = readFoundationFile('Deploy-MeowStaging.ps1');

    expect(ps1).toContain("'008_attachment_ownership_hardening.sql'");
    expect(ps1).toContain("schema_metadata.attachment_ownership_version");
    expect(ps1).toContain("is_valid_owned_attachment_path");
    expect(ps1).toContain("trg_reports_attachment_ownership_guard");
    expect(ps1).toContain("trg_support_attachment_ownership_guard");
    expect(ps1).toContain("reports_attachment_chk");
    expect(ps1).toContain("support_attachment_chk");
    expect(ps1).toContain("008 storage policy meow_owner_upload hardened");
    expect(ps1).toContain("008 storage policy meow_support_att_read hardened");
    expect(ps1).toContain("008 storage policy meow_report_att_read hardened");
    expect(ps1).toContain("All 8 phases (001..008)");
  });

  it('3. validateOwnedPrivateAttachmentPath accepts strict owner paths and rejects IDOR/traversal/unsafe inputs', async () => {
    vi.doMock('npm:@supabase/supabase-js@2.49.1', () => ({
      createClient: vi.fn(),
    }));
    const { validateOwnedPrivateAttachmentPath } = await import(
      '../supabase/functions/send-support-email/index.ts'
    );

    // Positive cases
    expect(
      validateOwnedPrivateAttachmentPath(
        `${ATTACKER_UID}/proof.jpg`,
        ATTACKER_UID,
        'report-attachments',
        'report-attachments'
      )
    ).toBe(`${ATTACKER_UID}/proof.jpg`);

    expect(
      validateOwnedPrivateAttachmentPath(
        `${ATTACKER_UID}/nested/1734999-ab12cd34.webp`,
        ATTACKER_UID,
        'support-attachments',
        'support-attachments'
      )
    ).toBe(`${ATTACKER_UID}/nested/1734999-ab12cd34.webp`);

    expect(
      validateOwnedPrivateAttachmentPath(
        `${ATTACKER_UID}/proof.png`,
        ATTACKER_UID,
        'report-attachments',
        null
      )
    ).toBe(`${ATTACKER_UID}/proof.png`);

    // Negative cases: cross-user IDOR, spoofing, bucket mismatch, traversal, unsafe chars
    const badPaths: Array<[unknown, unknown, 'support-attachments' | 'report-attachments', unknown]> = [
      [`${VICTIM_UID}/secret.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${VICTIM_UID}/nested/secret.jpg`, ATTACKER_UID, 'support-attachments', 'support-attachments'],
      [`${ATTACKER_UID}-extra/file.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`11111111-1111-4111-8111-11111111111A/file.png`, '11111111-1111-4111-8111-11111111111a', 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/../${VICTIM_UID}/secret.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`../etc/passwd`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/..`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/./file.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/.`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`/${ATTACKER_UID}/file.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/file.png/`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}//file.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}\\file.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}\\..\\${VICTIM_UID}\\file.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/%2e%2e/${VICTIM_UID}/secret.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/file%2fname.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/file.png?download=1`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/file.png#frag`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [` ${ATTACKER_UID}/file.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/file.png `, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/file\n.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/file\u0000.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/file name.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}／file.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/${'a'.repeat(500)}.png`, ATTACKER_UID, 'report-attachments', 'report-attachments'],
      // Bucket mismatch
      [`${ATTACKER_UID}/file.png`, ATTACKER_UID, 'report-attachments', 'support-attachments'],
      [`${ATTACKER_UID}/file.png`, ATTACKER_UID, 'support-attachments', 'report-attachments'],
      // Invalid ownerId
      [`${ATTACKER_UID}/file.png`, '', 'report-attachments', 'report-attachments'],
      [`${ATTACKER_UID}/file.png`, 'not-a-uuid', 'report-attachments', 'report-attachments'],
      [null, ATTACKER_UID, 'report-attachments', 'report-attachments'],
    ];

    for (const [pathVal, ownerVal, expectedBucket, rowBucket] of badPaths) {
      expect(
        validateOwnedPrivateAttachmentPath(pathVal, ownerVal, expectedBucket, rowBucket),
        `Expected rejection for path=${String(pathVal)}, rowBucket=${String(rowBucket)}`
      ).toBeNull();
    }
  });

  it('4. send-support-email blocks cross-user IDOR, bucket mismatch, and encoded traversal while signing valid owner attachments and ignoring body tampering', async () => {
    const signedUrlCalls: Array<{ bucket: string; path: string }> = [];
    const sentEmails: Array<{ html: string; subject: string }> = [];

    let supportRow: Record<string, unknown> = {
      id: SUPPORT_ID,
      user_id: ATTACKER_UID,
      sender_name: 'مستخدم اختبار',
      reply_email: 'attacker@example.com',
      sender_phone: '',
      category_id: null,
      attachment_bucket: 'support-attachments',
      attachment_path: `${VICTIM_UID}/victim-support.png`,
      subject: 'اختبار ملكية مرفق دعم',
      message: 'محاولة إرفاق مسار مستخدم آخر',
      email_status: 'pending',
      email_notified_at: null,
      email_attempt_count: 0,
      created_at: '2026-12-23T05:00:00.000Z',
    };

    let reportRow: Record<string, unknown> = {
      id: REPORT_ID,
      reporter_id: ATTACKER_UID,
      target_user_id: VICTIM_UID,
      target_user_name_snapshot: 'الضحية',
      target_type: 'user',
      pet_id: null,
      conversation_id: null,
      reported_message_id: null,
      reason_id: null,
      details: 'اختبار ملكية مرفق بلاغ',
      attachment_bucket: 'report-attachments',
      attachment_path: `${VICTIM_UID}/victim-report.jpg`,
      email_status: 'pending',
      email_notified_at: null,
      email_attempt_count: 0,
      created_at: '2026-12-23T05:01:00.000Z',
    };

    (globalThis as { Deno?: unknown }).Deno = {
      env: {
        get: (key: string) =>
          ({
            SUPABASE_URL: 'https://proj.supabase.co',
            SUPABASE_ANON_KEY: 'anon-key',
            SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
            RESEND_API_KEY: 're_test_key',
            EMAIL_FROM: 'Meow <noreply@meow.app>',
          })[key],
      },
      serve: vi.fn(),
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body || '{}')) as { html: string; subject: string };
      sentEmails.push(parsed);
      return new Response(JSON.stringify({ id: `email_${sentEmails.length}` }), { status: 200 });
    });

    vi.doMock('npm:@supabase/supabase-js@2.49.1', () => ({
      createClient: (_url: string, key: string) => {
        if (key === 'anon-key') {
          return {
            auth: {
              getUser: async () => ({
                data: {
                  user: {
                    id: ATTACKER_UID,
                    email: 'attacker@example.com',
                    user_metadata: { full_name: 'مستخدم' },
                  },
                },
                error: null,
              }),
            },
          };
        }
        return {
          storage: {
            from: (bucket: string) => ({
              createSignedUrl: async (path: string) => {
                signedUrlCalls.push({ bucket, path });
                return {
                  data: { signedUrl: `https://signed.local/${bucket}/${path}?sig=ok` },
                  error: null,
                };
              },
            }),
          },
          from: (table: string) => ({
            select: (_cols: string, opts?: { count?: string; head?: boolean }) => {
              if (opts?.head) {
                const chain = {
                  eq: () => chain,
                  gte: async () => ({ count: 0, error: null }),
                };
                return chain;
              }
              return {
                eq: (_col: string, val: string) => ({
                  maybeSingle: async () => {
                    if (table === 'support_messages' && val === SUPPORT_ID) {
                      return { data: supportRow, error: null };
                    }
                    if (table === 'reports' && val === REPORT_ID) {
                      return { data: reportRow, error: null };
                    }
                    if (table === 'profiles') {
                      return { data: { name: 'مستخدم' }, error: null };
                    }
                    return { data: null, error: null };
                  },
                }),
              };
            },
            update: () => ({
              eq: async () => ({ error: null }),
            }),
          }),
        };
      },
    }));

    const { handleAdminNotificationRequest } = await import(
      '../supabase/functions/send-support-email/index.ts'
    );

    const post = (body: Record<string, unknown>) =>
      handleAdminNotificationRequest(
        new Request('https://edge.local/send-support-email', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer attacker-jwt',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        })
      );

    // A) Cross-user support attachment MUST NOT be signed or embedded
    const resA = await post({
      kind: 'support',
      supportMessageId: SUPPORT_ID,
      ownerId: VICTIM_UID,
      attachmentPath: `${VICTIM_UID}/victim-support.png`,
    });
    expect(resA.status).toBe(200);
    expect(signedUrlCalls).toHaveLength(0);
    expect(sentEmails[0].html).not.toContain('signed.local');
    expect(sentEmails[0].html).not.toContain('victim-support.png');

    // B) Cross-user report attachment MUST NOT be signed or embedded
    const resB = await post({
      kind: 'report',
      reportId: REPORT_ID,
      ownerId: VICTIM_UID,
      attachmentPath: `${VICTIM_UID}/victim-report.jpg`,
    });
    expect(resB.status).toBe(200);
    expect(signedUrlCalls).toHaveLength(0);
    expect(sentEmails[1].html).not.toContain('signed.local');
    expect(sentEmails[1].html).not.toContain('victim-report.jpg');

    // C) Bucket mismatch on report MUST NOT be signed
    reportRow = {
      ...reportRow,
      attachment_bucket: 'support-attachments',
      attachment_path: `${ATTACKER_UID}/own-file.jpg`,
    };
    const resC = await post({ kind: 'report', reportId: REPORT_ID });
    expect(resC.status).toBe(200);
    expect(signedUrlCalls).toHaveLength(0);
    expect(sentEmails[2].html).not.toContain('signed.local');

    // D) Percent-encoded traversal MUST NOT be signed
    reportRow = {
      ...reportRow,
      attachment_bucket: 'report-attachments',
      attachment_path: `${ATTACKER_UID}/%2e%2e/${VICTIM_UID}/secret.jpg`,
    };
    const resD = await post({ kind: 'report', reportId: REPORT_ID });
    expect(resD.status).toBe(200);
    expect(signedUrlCalls).toHaveLength(0);
    expect(sentEmails[3].html).not.toContain('signed.local');

    // E) Valid owner attachment succeeds even if caller tampers body with victim ownerId/path
    supportRow = {
      ...supportRow,
      attachment_bucket: 'support-attachments',
      attachment_path: `${ATTACKER_UID}/sub/own-screen.png`,
    };
    const resE = await post({
      kind: 'support',
      supportMessageId: SUPPORT_ID,
      ownerId: VICTIM_UID,
      attachmentPath: `${VICTIM_UID}/should-be-ignored.png`,
    });
    expect(resE.status).toBe(200);
    expect(signedUrlCalls).toEqual([
      { bucket: 'support-attachments', path: `${ATTACKER_UID}/sub/own-screen.png` },
    ]);
    expect(sentEmails[4].html).toContain(
      `https://signed.local/support-attachments/${ATTACKER_UID}/sub/own-screen.png?sig=ok`
    );
    expect(sentEmails[4].html).not.toContain('should-be-ignored.png');

    // F) Valid owner report attachment succeeds
    reportRow = {
      ...reportRow,
      attachment_bucket: 'report-attachments',
      attachment_path: `${ATTACKER_UID}/own-report.webp`,
    };
    const resF = await post({ kind: 'report', reportId: REPORT_ID });
    expect(resF.status).toBe(200);
    expect(signedUrlCalls).toEqual([
      { bucket: 'support-attachments', path: `${ATTACKER_UID}/sub/own-screen.png` },
      { bucket: 'report-attachments', path: `${ATTACKER_UID}/own-report.webp` },
    ]);
    expect(sentEmails[5].html).toContain(
      `https://signed.local/report-attachments/${ATTACKER_UID}/own-report.webp?sig=ok`
    );
  });
});
