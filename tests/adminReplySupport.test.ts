import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('npm:@supabase/supabase-js@2.49.1', () => ({
  createClient: vi.fn(),
}));

import {
  handleAdminReplySupportRequest,
  type AdminReplySupportDeps,
} from '../supabase/functions/admin-reply-support/index.ts';
import type {
  EmailProviderConfig,
  EmailSendParams,
} from '../supabase/functions/_shared/emailProvider.ts';

const AGENT_ID = '11111111-1111-4111-8111-111111111111';
const TICKET_ID = '22222222-2222-4222-8222-222222222222';
const TICKET_USER_ID = '33333333-3333-4333-8333-333333333333';

interface FakeOptions {
  authUser?: { id: string; email?: string } | null;
  profiles?: Array<Record<string, unknown>>;
  tickets?: Array<Record<string, unknown>>;
  permission?: { data?: unknown; error?: { message?: string } | null };
  authUsers?: Record<string, { email?: string | null } | null>;
  updateError?: { message: string } | null;
  auditError?: { message: string } | null;
  selectErrorTables?: Record<string, { message: string }>;
}

function makeFakeClients(options: FakeOptions = {}) {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const updates: Array<{
    table: string;
    payload: Record<string, unknown>;
    filters: Array<[string, unknown]>;
  }> = [];
  const auditInserts: Array<Record<string, unknown>> = [];

  const tableRows = (table: string): Array<Record<string, unknown>> => {
    if (table === 'profiles') return options.profiles ?? [];
    if (table === 'support_messages') return options.tickets ?? [];
    return [];
  };

  const userClient = {
    auth: {
      getUser: async () =>
        options.authUser
          ? { data: { user: options.authUser }, error: null }
          : { data: { user: null }, error: { message: 'Invalid JWT' } },
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return options.permission ?? { data: true, error: null };
    },
  };

  const adminClient = {
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const builder = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters.push([col, val]);
          return builder;
        },
        maybeSingle: async () => {
          const selectErr = options.selectErrorTables?.[table];
          if (selectErr) return { data: null, error: selectErr };
          const matched = tableRows(table).filter((row) =>
            filters.every(([col, val]) => row[col] === val)
          );
          return { data: matched[0] ?? null, error: null };
        },
        update: (payload: Record<string, unknown>) => ({
          eq: async (col: string, val: unknown) => {
            updates.push({
              table,
              payload,
              filters: [[col, val]],
            });
            return { error: options.updateError ?? null };
          },
        }),
        insert: async (payload: Record<string, unknown>) => {
          if (table === 'admin_audit_logs') auditInserts.push(payload);
          return { error: options.auditError ?? null };
        },
      };
      return builder;
    },
    auth: {
      admin: {
        getUserById: async (id: string) => {
          const found = options.authUsers?.[id];
          return found
            ? { data: { user: found }, error: null }
            : { data: { user: null }, error: { message: 'not found' } };
        },
      },
    },
  };

  return { userClient, adminClient, rpcCalls, updates, auditInserts };
}

describe('Edge Function: admin-reply-support', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.SUPABASE_URL = 'https://staging.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-placeholder';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-placeholder';
    process.env.EMAIL_PROVIDER = 'brevo';
    process.env.BREVO_API_KEY = 'xkeysib-test-key';
    process.env.EMAIL_FROM = 'Meow Support <support@meow.app>';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('requires server env, bearer session, active profile, and support.manage permission', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const missingEnv = await handleAdminReplySupportRequest(
      new Request('https://fn.test/admin-reply-support', {
        method: 'POST',
        body: JSON.stringify({ ticketId: TICKET_ID, reply: 'رد' }),
      })
    );
    expect(missingEnv.status).toBe(503);
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-placeholder';

    const noAuth = await handleAdminReplySupportRequest(
      new Request('https://fn.test/admin-reply-support', {
        method: 'POST',
        body: JSON.stringify({ ticketId: TICKET_ID, reply: 'رد' }),
      })
    );
    expect(noAuth.status).toBe(401);

    // Moderator-like caller without support.manage -> 403
    const forbiddenClients = makeFakeClients({
      authUser: { id: AGENT_ID },
      profiles: [{ id: AGENT_ID, deleted_at: null }],
      tickets: [
        {
          id: TICKET_ID,
          user_id: TICKET_USER_ID,
          reply_email: 'user@example.com',
          subject: 'مشكلة',
          status: 'new',
        },
      ],
      permission: { data: false, error: null },
    });
    const sendEmail = vi.fn();
    const forbiddenRes = await handleAdminReplySupportRequest(
      new Request('https://fn.test/admin-reply-support', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-jwt' },
        body: JSON.stringify({ ticketId: TICKET_ID, reply: 'رد' }),
      }),
      {
        createUserClient: () => forbiddenClients.userClient as never,
        createAdminClient: () => forbiddenClients.adminClient as never,
        sendEmail,
      }
    );
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenClients.rpcCalls).toEqual([
      { fn: 'has_permission', args: { p_permission: 'support.manage' } },
    ]);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(forbiddenClients.updates).toHaveLength(0);

    // Permission RPC error -> 500
    const errorClients = makeFakeClients({
      authUser: { id: AGENT_ID },
      profiles: [{ id: AGENT_ID, deleted_at: null }],
      permission: { data: null, error: { message: 'boom' } },
    });
    const errorRes = await handleAdminReplySupportRequest(
      new Request('https://fn.test/admin-reply-support', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-jwt' },
        body: JSON.stringify({ ticketId: TICKET_ID, reply: 'رد' }),
      }),
      {
        createUserClient: () => errorClients.userClient as never,
        createAdminClient: () => errorClients.adminClient as never,
      }
    );
    expect(errorRes.status).toBe(500);
  });

  it('validates input and requires Brevo configuration', async () => {
    const baseOptions: FakeOptions = {
      authUser: { id: AGENT_ID },
      profiles: [{ id: AGENT_ID, deleted_at: null }],
      tickets: [
        {
          id: TICKET_ID,
          user_id: TICKET_USER_ID,
          reply_email: 'user@example.com',
          subject: 'استفسار',
          status: 'new',
        },
      ],
    };

    const run = async (body: Record<string, unknown>) => {
      const clients = makeFakeClients(baseOptions);
      return handleAdminReplySupportRequest(
        new Request('https://fn.test/admin-reply-support', {
          method: 'POST',
          headers: { Authorization: 'Bearer user-jwt' },
          body: JSON.stringify(body),
        }),
        {
          createUserClient: () => clients.userClient as never,
          createAdminClient: () => clients.adminClient as never,
        }
      );
    };

    expect((await run({ ticketId: 'bad', reply: 'رد' })).status).toBe(400);
    expect((await run({ ticketId: TICKET_ID, reply: '   ' })).status).toBe(400);
    expect(
      (await run({ ticketId: TICKET_ID, reply: 'رد', status: 'new' })).status
    ).toBe(400);

    process.env.EMAIL_PROVIDER = 'resend';
    const resendRes = await run({ ticketId: TICKET_ID, reply: 'رد' });
    expect(resendRes.status).toBe(503);

    process.env.EMAIL_PROVIDER = 'brevo';
    delete process.env.BREVO_API_KEY;
    const noKeyRes = await run({ ticketId: TICKET_ID, reply: 'رد' });
    expect(noKeyRes.status).toBe(503);
  });

  it('sends the reply only to the registered user via Brevo, saves ticket state, and logs admin audit', async () => {
    const clients = makeFakeClients({
      authUser: { id: AGENT_ID },
      profiles: [{ id: AGENT_ID, deleted_at: null }],
      tickets: [
        {
          id: TICKET_ID,
          user_id: TICKET_USER_ID,
          reply_email: 'snapshot@example.com',
          sender_name: '<script>سارة</script>',
          subject: 'مشكلة في الإشعارات',
          status: 'new',
          admin_reply: null,
          replied_at: null,
        },
      ],
      authUsers: {
        [TICKET_USER_ID]: { email: 'Registered.User@Example.com' },
      },
    });

    const sent: Array<{ config: EmailProviderConfig; params: EmailSendParams }> = [];
    const deps: AdminReplySupportDeps = {
      createUserClient: () => clients.userClient as never,
      createAdminClient: () => clients.adminClient as never,
      nowMs: () => Date.UTC(2026, 11, 24, 12, 0, 0),
      sendEmail: async (config, params) => {
        sent.push({ config, params });
        return { ok: true, status: 201, provider: 'brevo' };
      },
    };

    const res = await handleAdminReplySupportRequest(
      new Request('https://fn.test/admin-reply-support', {
        method: 'POST',
        headers: { Authorization: 'Bearer agent-jwt' },
        body: JSON.stringify({
          ticketId: TICKET_ID,
          reply: 'تم حل المشكلة <b>بنجاح</b>',
          status: 'replied',
        }),
      }),
      deps
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      ticketId: string;
      status: string;
      recipient: string;
      emailProvider: string;
      emailSent: boolean;
      auditLogged: boolean;
    };
    expect(body.ok).toBe(true);
    expect(body.ticketId).toBe(TICKET_ID);
    expect(body.status).toBe('replied');
    expect(body.emailProvider).toBe('brevo');
    expect(body.emailSent).toBe(true);
    expect(body.auditLogged).toBe(true);
    expect(body.recipient).toBe('re***@example.com');

    expect(sent).toHaveLength(1);
    expect(sent[0].config.provider).toBe('brevo');
    expect(sent[0].params.to).toBe('registered.user@example.com');
    expect(sent[0].params.to).not.toContain('mgrbusiness50');
    expect(sent[0].params.subject).toContain('رد فريق دعم Meow');
    expect(sent[0].params.html).toContain('&lt;script&gt;سارة&lt;/script&gt;');
    expect(sent[0].params.html).toContain('&lt;b&gt;بنجاح&lt;/b&gt;');
    expect(sent[0].params.html).not.toContain('<script>سارة');

    expect(clients.updates).toEqual([
      {
        table: 'support_messages',
        payload: {
          admin_reply: 'تم حل المشكلة <b>بنجاح</b>',
          status: 'replied',
          replied_at: '2026-12-24T12:00:00.000Z',
          assigned_admin_id: AGENT_ID,
        },
        filters: [['id', TICKET_ID]],
      },
    ]);

    expect(clients.auditInserts).toHaveLength(1);
    const audit = clients.auditInserts[0];
    expect(audit.actor_user_id).toBe(AGENT_ID);
    expect(audit.action).toBe('support.reply');
    expect(audit.target_table).toBe('support_messages');
    expect(audit.target_id).toBe(TICKET_ID);
    expect(audit.reason).toBe('admin_reply_support');
    expect(JSON.stringify(audit)).not.toContain('registered.user@example.com');
  });

  it('uses Brevo HTTP endpoint with the API key and only the user recipient', async () => {
    const clients = makeFakeClients({
      authUser: { id: AGENT_ID },
      profiles: [{ id: AGENT_ID, deleted_at: null }],
      tickets: [
        {
          id: TICKET_ID,
          user_id: TICKET_USER_ID,
          reply_email: 'snapshot@example.com',
          sender_name: 'سارة',
          subject: 'استفسار',
          status: 'new',
        },
      ],
      authUsers: { [TICKET_USER_ID]: { email: 'user@example.com' } },
    });

    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      fetchCalls.push({ url: String(url), init });
      return new Response(JSON.stringify({ messageId: 'msg_1' }), { status: 201 });
    });

    const res = await handleAdminReplySupportRequest(
      new Request('https://fn.test/admin-reply-support', {
        method: 'POST',
        headers: { Authorization: 'Bearer agent-jwt' },
        body: JSON.stringify({ ticketId: TICKET_ID, reply: 'رد تجريبي' }),
      }),
      {
        createUserClient: () => clients.userClient as never,
        createAdminClient: () => clients.adminClient as never,
      }
    );
    expect(res.status).toBe(200);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe('https://api.brevo.com/v3/smtp/email');
    const headers = fetchCalls[0].init?.headers as Record<string, string>;
    expect(headers['api-key']).toBe('xkeysib-test-key');
    const payload = JSON.parse(String(fetchCalls[0].init?.body)) as {
      to: Array<{ email: string }>;
      sender: { email: string };
      subject: string;
    };
    expect(payload.to).toEqual([{ email: 'user@example.com' }]);
    expect(payload.sender.email).toBe('support@meow.app');
    expect(JSON.stringify(payload)).not.toContain('mgrbusiness50');
  });

  it('does not update the ticket or write audit when the email fails, and falls back to reply_email snapshot', async () => {
    const failClients = makeFakeClients({
      authUser: { id: AGENT_ID },
      profiles: [{ id: AGENT_ID, deleted_at: null }],
      tickets: [
        {
          id: TICKET_ID,
          user_id: TICKET_USER_ID,
          reply_email: 'snapshot@example.com',
          subject: 'استفسار',
          status: 'new',
        },
      ],
    });
    const failRes = await handleAdminReplySupportRequest(
      new Request('https://fn.test/admin-reply-support', {
        method: 'POST',
        headers: { Authorization: 'Bearer agent-jwt' },
        body: JSON.stringify({ ticketId: TICKET_ID, reply: 'رد' }),
      }),
      {
        createUserClient: () => failClients.userClient as never,
        createAdminClient: () => failClients.adminClient as never,
        sendEmail: async () => ({
          ok: false,
          status: 401,
          provider: 'brevo',
          errorText: 'xkeysib-secret-leak-should-be-redacted',
        }),
      }
    );
    expect(failRes.status).toBe(502);
    const failBody = (await failRes.json()) as { error: string };
    expect(failBody.error).not.toContain('xkeysib-secret-leak');
    expect(failClients.updates).toHaveLength(0);
    expect(failClients.auditInserts).toHaveLength(0);

    const fallbackClients = makeFakeClients({
      authUser: { id: AGENT_ID },
      profiles: [{ id: AGENT_ID, deleted_at: null }],
      tickets: [
        {
          id: TICKET_ID,
          user_id: TICKET_USER_ID,
          reply_email: 'snapshot@example.com',
          subject: 'استفسار',
          status: 'new',
        },
      ],
      authUsers: { [TICKET_USER_ID]: { email: null } },
    });
    const sentTo: string[] = [];
    const fallbackRes = await handleAdminReplySupportRequest(
      new Request('https://fn.test/admin-reply-support', {
        method: 'POST',
        headers: { Authorization: 'Bearer agent-jwt' },
        body: JSON.stringify({ ticketId: TICKET_ID, reply: 'رد' }),
      }),
      {
        createUserClient: () => fallbackClients.userClient as never,
        createAdminClient: () => fallbackClients.adminClient as never,
        sendEmail: async (_config, params) => {
          sentTo.push(params.to);
          return { ok: true, status: 201, provider: 'brevo' };
        },
      }
    );
    expect(fallbackRes.status).toBe(200);
    expect(sentTo).toEqual(['snapshot@example.com']);
  });
});
