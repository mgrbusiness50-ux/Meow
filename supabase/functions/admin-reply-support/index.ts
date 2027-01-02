// ============================================================================
// Meow Edge Function: admin-reply-support
// Admin-only endpoint for replying to a support ticket:
//   1. Verifies caller session (JWT) and authoritative RBAC permission
//      `support.manage` via public.has_permission('support.manage').
//   2. Sends the reply email to the registered user's email via Brevo
//      (EMAIL_PROVIDER=brevo + BREVO_API_KEY + verified EMAIL_FROM).
//   3. Saves admin_reply + ticket status + replied_at + assigned_admin_id.
//   4. Writes an explicit row in public.admin_audit_logs with the caller as actor.
//   5. NEVER sends any email notification to the admin inbox.
//
// Request (POST JSON):
//   { "ticketId": "<uuid>", "reply": "text", "status"?: "replied"|"in_progress"|"closed" }
//
// Server secrets (never expose to clients):
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
//   EMAIL_PROVIDER=brevo, BREVO_API_KEY, EMAIL_FROM
// ============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import {
  resolveEmailProviderConfig,
  sendTransactionalEmail,
  type EmailProviderConfig,
  type EmailSendParams,
  type EmailSendResult,
} from '../_shared/emailProvider.ts';
import {
  escapeHtml,
  getDenoGlobal,
  getRuntimeEnv,
  handleCorsPreflight,
  jsonResponse,
  sanitizeHeaderValue,
  sanitizeShortError,
  UUID_REGEX,
} from '../_shared/http.ts';

const MAX_REPLY_LENGTH = 5000;
const ALLOWED_NEXT_STATUSES = new Set(['in_progress', 'replied', 'closed']);
const SAFE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface AdminReplySupportDeps {
  createUserClient?: (
    url: string,
    anonKey: string,
    authHeader: string
  ) => ReturnType<typeof createClient>;
  createAdminClient?: (url: string, serviceRoleKey: string) => ReturnType<typeof createClient>;
  sendEmail?: (config: EmailProviderConfig, params: EmailSendParams) => Promise<EmailSendResult>;
  nowMs?: () => number;
}

function maskEmail(email: string): string {
  const parts = email.split('@');
  if (parts.length !== 2) return '***';
  const [local, domain] = parts;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function buildReplyEmailHtml(params: {
  senderName: string;
  ticketSubject: string;
  replyText: string;
  ticketId: string;
}): string {
  return `
    <div dir="rtl" style="font-family: Arial, sans-serif; line-height: 1.8; color: #2A2521; background: #FFF9E9; padding: 24px;">
      <div style="max-width: 640px; margin: 0 auto; background: #ffffff; border: 2px solid #FFE2C5; border-radius: 20px; padding: 24px;">
        <h2 style="margin: 0 0 12px; color: #E67E22;">رد فريق دعم Meow</h2>
        <p style="margin: 4px 0;">مرحبًا ${escapeHtml(params.senderName || 'مستخدم Meow')}،</p>
        <p style="margin: 4px 0;">تلقّينا استفسارك بخصوص: <strong>${escapeHtml(params.ticketSubject)}</strong></p>
        <div style="margin: 14px 0; padding: 14px; background: #FFFDF7; border: 1px solid #FFE2C5; border-radius: 12px; white-space: pre-wrap;">${escapeHtml(params.replyText)}</div>
        <p style="margin: 6px 0; font-size: 13px; color: #7C6E63;">رقم التذكرة: ${escapeHtml(params.ticketId)}</p>
        <p style="margin: 6px 0; font-size: 13px; color: #7C6E63;">هذه رسالة آلية من فريق دعم تطبيق Meow. يمكنك الرد على نفس التذكرة من داخل التطبيق.</p>
      </div>
    </div>
  `;
}

export async function handleAdminReplySupportRequest(
  req: Request,
  deps: AdminReplySupportDeps = {}
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return handleCorsPreflight(req);
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, req);
  }

  const supabaseUrl = getRuntimeEnv('SUPABASE_URL');
  const supabaseAnonKey = getRuntimeEnv('SUPABASE_ANON_KEY');
  const serviceRoleKey = getRuntimeEnv('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'Server environment is not configured' }, 503, req);
  }

  const authHeader = req.headers.get('Authorization') || req.headers.get('authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse({ error: 'يجب تسجيل الدخول أولًا.' }, 401, req);
  }

  const userClient = deps.createUserClient
    ? deps.createUserClient(supabaseUrl, supabaseAnonKey, authHeader)
    : createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false, autoRefreshToken: false },
      });

  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();

  if (authError || !user || !UUID_REGEX.test(user.id)) {
    return jsonResponse({ error: 'انتهت صلاحية الجلسة.' }, 401, req);
  }

  const adminClient = deps.createAdminClient
    ? deps.createAdminClient(supabaseUrl, serviceRoleKey)
    : createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

  const { data: callerProfile, error: callerErr } = await adminClient
    .from('profiles')
    .select('id, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (callerErr) {
    return jsonResponse({ error: 'تعذر التحقق من صلاحيات الإدارة.' }, 500, req);
  }
  if (
    !callerProfile ||
    (callerProfile as { deleted_at?: string | null }).deleted_at
  ) {
    return jsonResponse({ error: 'غير مصرح لك بالوصول إلى لوحة الإدارة.' }, 403, req);
  }

  // Authoritative P3 RBAC check using the caller's JWT-scoped client.
  const hasPermissionRpc = (
    userClient as unknown as {
      rpc?: (
        fn: string,
        args: Record<string, unknown>
      ) => Promise<{ data?: unknown; error?: { message?: string } | null }>;
    }
  ).rpc;

  let canManageSupport = false;
  try {
    if (typeof hasPermissionRpc !== 'function') {
      return jsonResponse({ error: 'تعذر التحقق من صلاحيات الدعم.' }, 500, req);
    }
    const permissionRes = await hasPermissionRpc('has_permission', {
      p_permission: 'support.manage',
    });
    if (permissionRes.error) {
      return jsonResponse({ error: 'تعذر التحقق من صلاحيات الدعم.' }, 500, req);
    }
    canManageSupport = permissionRes.data === true;
  } catch {
    return jsonResponse({ error: 'تعذر التحقق من صلاحيات الدعم.' }, 500, req);
  }

  if (!canManageSupport) {
    return jsonResponse({ error: 'غير مصرح لك بالرد على تذاكر الدعم.' }, 403, req);
  }

  let body: { ticketId?: string; reply?: string; status?: string } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400, req);
  }

  const ticketId = String(body.ticketId || '').trim();
  const replyText = String(body.reply || '').trim();
  const requestedStatus = String(body.status || 'replied').trim().toLowerCase();

  if (!UUID_REGEX.test(ticketId)) {
    return jsonResponse({ error: 'معرّف التذكرة غير صالح.' }, 400, req);
  }
  if (replyText.length < 1 || replyText.length > MAX_REPLY_LENGTH) {
    return jsonResponse(
      { error: `نص الرد مطلوب ويجب ألا يتجاوز ${MAX_REPLY_LENGTH} حرف.` },
      400,
      req
    );
  }
  if (!ALLOWED_NEXT_STATUSES.has(requestedStatus)) {
    return jsonResponse({ error: 'حالة التذكرة غير صالحة.' }, 400, req);
  }

  // Brevo is the required provider for admin replies (no silent Resend fallback).
  const emailConfig = resolveEmailProviderConfig(getRuntimeEnv);
  if (emailConfig.provider !== 'brevo') {
    return jsonResponse(
      { error: 'خدمة البريد Brevo غير مفعّلة على السيرفر (EMAIL_PROVIDER=brevo).' },
      503,
      req
    );
  }
  if (!emailConfig.configured) {
    return jsonResponse(
      {
        error:
          emailConfig.missingReason === 'missing_api_key'
            ? 'مفتاح Brevo غير مهيأ على السيرفر (BREVO_API_KEY).'
            : 'عنوان الإرسال الموثق غير مهيأ على السيرفر (EMAIL_FROM).',
      },
      503,
      req
    );
  }

  const { data: ticketRow, error: ticketErr } = await adminClient
    .from('support_messages')
    .select(
      'id, user_id, reply_email, sender_name, subject, status, admin_reply, replied_at, assigned_admin_id'
    )
    .eq('id', ticketId)
    .maybeSingle();

  if (ticketErr) {
    return jsonResponse({ error: 'تعذر قراءة تذكرة الدعم.' }, 500, req);
  }
  if (!ticketRow) {
    return jsonResponse({ error: 'تذكرة الدعم غير موجودة.' }, 404, req);
  }

  const ticket = ticketRow as {
    id: string;
    user_id?: string | null;
    reply_email?: string | null;
    sender_name?: string | null;
    subject?: string | null;
    status?: string | null;
    admin_reply?: string | null;
  };

  // Recipient = registered user's auth email when available; otherwise the
  // transactional reply_email snapshot stored with the ticket.
  let recipientEmail = '';
  if (typeof ticket.user_id === 'string' && UUID_REGEX.test(ticket.user_id)) {
    try {
      const authLookup = await (
        adminClient as unknown as {
          auth?: {
            admin?: {
              getUserById?: (id: string) => Promise<{
                data?: { user?: { email?: string | null } | null } | null;
                error?: unknown;
              }>;
            };
          };
        }
      ).auth?.admin?.getUserById?.(ticket.user_id);
      const authEmail = sanitizeHeaderValue(authLookup?.data?.user?.email || '').toLowerCase();
      if (SAFE_EMAIL_REGEX.test(authEmail)) recipientEmail = authEmail;
    } catch {
      // Fallback to reply_email snapshot below
    }
  }
  if (!recipientEmail) {
    const snapshotEmail = sanitizeHeaderValue(ticket.reply_email || '').toLowerCase();
    if (SAFE_EMAIL_REGEX.test(snapshotEmail)) recipientEmail = snapshotEmail;
  }
  if (!recipientEmail) {
    return jsonResponse(
      { error: 'لا يوجد بريد إلكتروني صالح لإرسال الرد إلى المستخدم.' },
      400,
      req
    );
  }

  const senderName = sanitizeHeaderValue(ticket.sender_name || 'مستخدم Meow').slice(0, 120);
  const ticketSubject = sanitizeHeaderValue(ticket.subject || 'تذكرة دعم').slice(0, 160);
  const emailSubject = `رد فريق دعم Meow — ${ticketSubject}`;
  const emailHtml = buildReplyEmailHtml({
    senderName,
    ticketSubject,
    replyText,
    ticketId,
  });

  let sendResult: EmailSendResult;
  try {
    sendResult = deps.sendEmail
      ? await deps.sendEmail(emailConfig, {
          to: recipientEmail,
          subject: emailSubject,
          html: emailHtml,
        })
      : await sendTransactionalEmail(emailConfig, {
          to: recipientEmail,
          subject: emailSubject,
          html: emailHtml,
        });
  } catch (sendErr) {
    sendResult = {
      ok: false,
      status: 502,
      provider: 'brevo',
      errorText: sendErr instanceof Error ? sendErr.message : 'network error',
    };
  }

  if (!sendResult.ok) {
    return jsonResponse(
      {
        error: `تعذر إرسال الرد عبر البريد: ${sanitizeShortError(
          sendResult.errorText || `HTTP ${sendResult.status}`
        )}`,
      },
      502,
      req
    );
  }

  const nowMs = (deps.nowMs ?? Date.now)();
  const nowIso = new Date(nowMs).toISOString();
  const previousStatus = String(ticket.status || 'new');

  const { error: updateErr } = await adminClient
    .from('support_messages')
    .update({
      admin_reply: replyText,
      status: requestedStatus,
      replied_at: nowIso,
      assigned_admin_id: user.id,
    })
    .eq('id', ticketId);

  if (updateErr) {
    return jsonResponse(
      {
        error: `تم إرسال الرد للمستخدم لكن تعذر حفظه في التذكرة: ${sanitizeShortError(
          updateErr.message
        )}`,
        emailSent: true,
        saved: false,
      },
      500,
      req
    );
  }

  const { error: auditErr } = await adminClient.from('admin_audit_logs').insert({
    actor_user_id: user.id,
    action: 'support.reply',
    target_table: 'support_messages',
    target_id: ticketId,
    old_data: {
      status: previousStatus,
      had_reply: Boolean(ticket.admin_reply),
    },
    new_data: {
      status: requestedStatus,
      reply_length: replyText.length,
      email_provider: sendResult.provider,
      email_sent_to_masked: maskEmail(recipientEmail),
    },
    reason: 'admin_reply_support',
  });

  if (auditErr) {
    console.warn(
      '[admin-reply-support] Reply saved + email sent, but audit log insert failed:',
      sanitizeShortError(auditErr.message)
    );
  }

  return jsonResponse(
    {
      ok: true,
      ticketId,
      status: requestedStatus,
      repliedAt: nowIso,
      recipient: maskEmail(recipientEmail),
      emailProvider: sendResult.provider,
      emailSent: true,
      auditLogged: !auditErr,
    },
    200,
    req
  );
}

const denoGlobal = getDenoGlobal();
if (denoGlobal && typeof denoGlobal.serve === 'function') {
  denoGlobal.serve((req) => handleAdminReplySupportRequest(req));
}
