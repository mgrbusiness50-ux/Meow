// ============================================================================
// Meow Edge Function: send-support-email (Unified Admin Notification Pipeline)
// Sends real admin notification emails via Resend to the sole official admin
// inbox (mgrbusiness50@gmail.com) for ALL user-to-admin submissions:
//   - Contact Us, Technical Issues, Complaints, Suggestions (public.support_messages)
//   - User/Account Reports, Pet Profile Reports, Mating/Adoption Listing Reports,
//     Published Media/Content Reports, and Chat/Message Reports (public.reports)
//
// Security Guarantees:
// - Recipient address is locked server-side to mgrbusiness50@gmail.com (never client-controlled).
// - Caller JWT and record ownership are verified before reading or emailing.
// - Attachments are read from private Storage buckets via signed URLs (never public).
// - Chat report emails NEVER query or leak private chat message history.
// - Idempotency & delivery tracking prevent duplicate emails while preserving retryability.
//
// Required Supabase Edge Function Secrets (DO NOT commit real values):
//   SUPABASE_URL
//   SUPABASE_ANON_KEY
//   SUPABASE_SERVICE_ROLE_KEY
//   RESEND_API_KEY
//   EMAIL_FROM             (e.g. "Meow Support <onboarding@resend.dev>")
//   SUPPORT_TO_EMAIL       (must remain mgrbusiness50@gmail.com; server enforces this)
// ============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

export const FIXED_ADMIN_EMAIL = 'mgrbusiness50@gmail.com';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SUPPORT_CATEGORY_LABELS_AR: Record<string, string> = {
  general: 'استفسار عام / اتصل بنا',
  technical: 'مشكلة تقنية',
  report: 'بلاغ أو شكوى',
  suggestion: 'اقتراح تحسين',
  account: 'مشكلة في الحساب والخصوصية',
};

const REPORT_TARGET_TYPE_LABELS_AR: Record<string, string> = {
  user: 'بلاغ عن حساب مستخدم',
  pet: 'بلاغ عن ملف حيوان / إعلان تزاوج أو تبني',
  request: 'بلاغ عن طلب تواصل (تزاوج / تبني)',
  content: 'بلاغ عن صورة أو محتوى منشور',
  chat: 'بلاغ عن محادثة',
  message: 'بلاغ عن رسالة داخل محادثة',
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type NotificationKind = 'support' | 'report';

interface DenoEnvLike {
  get: (key: string) => string | undefined;
}

interface DenoGlobalLike {
  env?: DenoEnvLike;
  serve?: (handler: (req: Request) => Response | Promise<Response>) => void;
}

function getRuntimeEnv(key: string): string {
  const denoObj = (globalThis as { Deno?: DenoGlobalLike }).Deno;
  const fromDeno = denoObj?.env?.get?.(key);
  if (typeof fromDeno === 'string') return fromDeno.trim();
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const fromNode = proc?.env?.[key];
  return typeof fromNode === 'string' ? fromNode.trim() : '';
}

function sanitizeHeaderValue(value: unknown): string {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function sanitizeShortError(value: unknown): string {
  return String(value ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/re_[A-Za-z0-9_]+/g, '[redacted]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 240);
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatArabicDateTime(isoValue: unknown): string {
  const raw = String(isoValue ?? '').trim();
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return raw || 'غير متوفر';
  try {
    const cairoText = new Date(parsed).toLocaleString('ar-EG', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    return `${cairoText} (${new Date(parsed).toISOString()})`;
  } catch {
    return new Date(parsed).toISOString();
  }
}

function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { code?: unknown; message?: unknown };
  const code = String(errObj.code ?? '').trim();
  const msg = String(errObj.message ?? '').toLowerCase();
  return code === '42703' || code === 'PGRST204' || msg.includes('column');
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

type AdminClientLike = ReturnType<typeof createClient>;

async function updateDeliveryTracking(
  adminClient: AdminClientLike,
  table: 'support_messages' | 'reports',
  recordId: string,
  payload: {
    email_notified?: boolean;
    email_notified_at?: string | null;
    email_status: 'sending' | 'sent' | 'failed';
    email_attempt_count: number;
    email_last_attempt_at: string;
    email_last_error: string | null;
  }
): Promise<void> {
  const { error } = await adminClient.from(table).update(payload).eq('id', recordId);
  if (!error) return;

  if (isMissingColumnError(error) && table === 'support_messages' && payload.email_notified) {
    // Graceful fallback if migration 005 has not been applied yet on support_messages
    const { error: fallbackErr } = await adminClient
      .from('support_messages')
      .update({
        email_notified: true,
        email_notified_at: payload.email_notified_at || payload.email_last_attempt_at,
      })
      .eq('id', recordId);
    if (fallbackErr) {
      console.warn(`[send-support-email] Fallback delivery flag update failed:`, fallbackErr.message);
    }
    return;
  }

  console.warn(`[send-support-email] Failed to update ${table} delivery tracking:`, error.message);
}

async function tryAtomicEmailClaim(
  adminClient: AdminClientLike,
  table: 'support_messages' | 'reports',
  recordId: string,
  prevAttempts: number,
  nowMs: number,
  nowIso: string
): Promise<'claimed' | 'busy' | 'unsupported'> {
  const staleLockCutoffIso = new Date(nowMs - 2 * 60 * 1000).toISOString();
  const baseQuery = adminClient
    .from(table)
    .update({
      email_status: 'sending',
      email_attempt_count: prevAttempts + 1,
      email_last_attempt_at: nowIso,
      email_last_error: null,
    })
    .eq('id', recordId) as unknown as {
    eq?: (col: string, val: unknown) => {
      or?: (filter: string) => {
        select?: (cols: string) => Promise<{ data: Array<{ id: string }> | null; error: unknown }>;
      };
    };
  };

  if (typeof baseQuery?.eq !== 'function') {
    return 'unsupported';
  }
  const notNotifiedQuery = baseQuery.eq('email_notified', false);
  if (typeof notNotifiedQuery?.or !== 'function') {
    return 'unsupported';
  }
  const statusQuery = notNotifiedQuery.or(
    `email_status.in.(pending,failed),and(email_status.eq.sending,email_last_attempt_at.lt.${staleLockCutoffIso})`
  );
  if (typeof statusQuery?.select !== 'function') {
    return 'unsupported';
  }

  const { data, error } = await statusQuery.select('id');
  if (error) {
    if (isMissingColumnError(error)) {
      return 'unsupported';
    }
    console.warn(`[send-support-email] Atomic claim error (${table}):`, error);
    return 'busy';
  }
  return Array.isArray(data) && data.length > 0 ? 'claimed' : 'busy';
}

async function createPrivateAttachmentSignedUrl(
  adminClient: AdminClientLike,
  bucket: 'support-attachments' | 'report-attachments',
  attachmentPath: unknown
): Promise<string | null> {
  const cleanPath = String(attachmentPath ?? '').trim();
  if (!cleanPath || cleanPath.includes('..') || cleanPath.startsWith('/')) return null;
  try {
    const { data, error } = await adminClient.storage
      .from(bucket)
      .createSignedUrl(cleanPath, 7 * 24 * 3600);
    if (error) {
      console.warn(`[send-support-email] Signed URL error (${bucket}):`, error.message);
      return null;
    }
    return data?.signedUrl ?? null;
  } catch {
    return null;
  }
}

export async function handleAdminNotificationRequest(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = getRuntimeEnv('SUPABASE_URL');
  const supabaseAnonKey = getRuntimeEnv('SUPABASE_ANON_KEY');
  const serviceRoleKey = getRuntimeEnv('SUPABASE_SERVICE_ROLE_KEY');
  const resendApiKey = getRuntimeEnv('RESEND_API_KEY');
  const emailFrom =
    sanitizeHeaderValue(getRuntimeEnv('EMAIL_FROM')) || 'Meow Support <onboarding@resend.dev>';

  // Hard-lock recipient solely to mgrbusiness50@gmail.com; never read from request or stale defaults.
  const configuredTo = sanitizeHeaderValue(getRuntimeEnv('SUPPORT_TO_EMAIL')).toLowerCase();
  if (configuredTo && configuredTo !== FIXED_ADMIN_EMAIL) {
    console.warn(
      '[send-support-email] Ignoring mismatched SUPPORT_TO_EMAIL override; locking to official admin inbox.'
    );
  }
  const adminRecipient = FIXED_ADMIN_EMAIL;

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'Server environment is not configured' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse({ error: 'Missing bearer token' }, 401);
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: 'Invalid or expired session' }, 401);
  }

  let body: {
    kind?: string;
    recordId?: string;
    supportMessageId?: string;
    reportId?: string;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }

  const explicitReportId = String(body.reportId ?? '').trim();
  const explicitSupportId = String(body.supportMessageId ?? '').trim();
  const explicitRecordId = String(body.recordId ?? '').trim();
  const requestedKind = String(body.kind ?? '').trim().toLowerCase();

  let kind: NotificationKind = 'support';
  let recordId = '';

  if (requestedKind === 'report' || (explicitReportId && requestedKind !== 'support')) {
    kind = 'report';
    recordId = explicitReportId || explicitRecordId || explicitSupportId;
  } else if (requestedKind === 'support' || explicitSupportId || explicitRecordId) {
    kind = 'support';
    recordId = explicitSupportId || explicitRecordId;
  }

  if (!recordId || !UUID_REGEX.test(recordId)) {
    return jsonResponse({ error: 'Valid recordId, supportMessageId, or reportId is required' }, 400);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey);
  const table: 'support_messages' | 'reports' =
    kind === 'report' ? 'reports' : 'support_messages';

  let row: Record<string, unknown> | null = null;
  let fetchError: { message?: string } | null = null;

  if (table === 'support_messages') {
    const fullSelect =
      'id, user_id, sender_name, sender_email, sender_phone, category, attachment_path, subject, message, email_notified, email_notified_at, email_status, email_attempt_count, email_last_attempt_at, email_last_error, created_at';
    const primary = await adminClient
      .from('support_messages')
      .select(fullSelect)
      .eq('id', recordId)
      .maybeSingle();

    if (primary.error && isMissingColumnError(primary.error)) {
      const legacy = await adminClient
        .from('support_messages')
        .select(
          'id, user_id, sender_name, sender_email, sender_phone, category, attachment_path, subject, message, email_notified, email_notified_at, created_at'
        )
        .eq('id', recordId)
        .maybeSingle();
      row = (legacy.data as Record<string, unknown> | null) ?? null;
      fetchError = legacy.error;
    } else {
      row = (primary.data as Record<string, unknown> | null) ?? null;
      fetchError = primary.error;
    }
  } else {
    const fullSelect =
      'id, reporter_id, target_user_id, target_user_name, target_type, pet_id, pet_name, conversation_id, reported_message_id, attachment_path, reason, reason_label, details, email_notified, email_notified_at, email_status, email_attempt_count, email_last_attempt_at, email_last_error, created_at';
    const primary = await adminClient
      .from('reports')
      .select(fullSelect)
      .eq('id', recordId)
      .maybeSingle();

    if (primary.error && isMissingColumnError(primary.error)) {
      const legacy = await adminClient
        .from('reports')
        .select(
          'id, reporter_id, target_user_id, target_user_name, target_type, pet_id, pet_name, conversation_id, reason, reason_label, details, created_at'
        )
        .eq('id', recordId)
        .maybeSingle();
      row = (legacy.data as Record<string, unknown> | null) ?? null;
      fetchError = legacy.error;
    } else {
      row = (primary.data as Record<string, unknown> | null) ?? null;
      fetchError = primary.error;
    }
  }

  if (fetchError || !row) {
    return jsonResponse({ error: `${kind === 'report' ? 'Report' : 'Support ticket'} not found` }, 404);
  }

  const ownerId = String(table === 'support_messages' ? row.user_id ?? '' : row.reporter_id ?? '');
  if (ownerId !== user.id) {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }

  // Idempotency guard: never re-send already notified records
  if (row.email_notified === true || row.email_status === 'sent') {
    return jsonResponse({
      ok: true,
      alreadySent: true,
      id: recordId,
      kind,
      emailStatus: 'sent',
    });
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const prevAttempts = Number(row.email_attempt_count ?? 0) || 0;
  const lastAttemptMs = row.email_last_attempt_at
    ? Date.parse(String(row.email_last_attempt_at))
    : Number.NaN;

  // Prevent concurrent / rapid duplicate retries within 4 seconds on the same record
  if (!Number.isNaN(lastAttemptMs) && nowMs - lastAttemptMs < 4000) {
    return jsonResponse(
      { error: 'Notification attempt already in progress. Please wait a few seconds.', retryable: true },
      429
    );
  }

  // Server-side per-user email rate limit (max 15 sent admin emails / 10 minutes across support + reports)
  const tenMinutesAgo = new Date(nowMs - 10 * 60 * 1000).toISOString();
  let recentSentCount = 0;
  try {
    const [{ count: supportRecentCount }, { count: reportRecentCount }] = await Promise.all([
      adminClient
        .from('support_messages')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('email_notified', true)
        .gte('email_notified_at', tenMinutesAgo),
      adminClient
        .from('reports')
        .select('id', { count: 'exact', head: true })
        .eq('reporter_id', user.id)
        .eq('email_notified', true)
        .gte('email_notified_at', tenMinutesAgo),
    ]);
    recentSentCount = (supportRecentCount ?? 0) + (reportRecentCount ?? 0);
  } catch {
    recentSentCount = 0;
  }

  if (recentSentCount >= 15) {
    return jsonResponse({ error: 'Rate limit exceeded for admin notification emails' }, 429);
  }

  if (!resendApiKey) {
    await updateDeliveryTracking(adminClient, table, recordId, {
      email_status: 'failed',
      email_attempt_count: prevAttempts + 1,
      email_last_attempt_at: nowIso,
      email_last_error: 'RESEND_API_KEY secret is not configured',
    });
    return jsonResponse(
      { error: 'RESEND_API_KEY secret is not configured', emailStatus: 'failed', retryable: true },
      503
    );
  }

  // Atomic compare-and-set DB lock ('sending') prevents duplicate emails under concurrent requests
  const claimStatus = await tryAtomicEmailClaim(
    adminClient,
    table,
    recordId,
    prevAttempts,
    nowMs,
    nowIso
  );
  if (claimStatus === 'busy') {
    return jsonResponse(
      { error: 'Notification attempt already in progress. Please wait a few seconds.', retryable: true },
      429
    );
  }

  let subjectLine = '';
  let html = '';
  let replyToEmail = '';

  if (table === 'support_messages') {
    const categoryKey = String(row.category || 'general');
    const categoryLabel = SUPPORT_CATEGORY_LABELS_AR[categoryKey] || categoryKey;
    const rawReplyEmail = sanitizeHeaderValue(row.sender_email || user.email || '');
    replyToEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawReplyEmail) ? rawReplyEmail : '';
    const safeSubject = sanitizeHeaderValue(row.subject || '').slice(0, 140);
    const attachmentSignedUrl = await createPrivateAttachmentSignedUrl(
      adminClient,
      'support-attachments',
      row.attachment_path
    );
    const submittedAtFormatted = formatArabicDateTime(row.created_at);

    subjectLine = `[Meow][${sanitizeHeaderValue(categoryLabel)}] ${safeSubject}`;
    html = `
      <div dir="rtl" style="font-family: Arial, sans-serif; line-height: 1.7; color: #2A2521; background: #FFF9E9; padding: 24px;">
        <div style="max-width: 640px; margin: 0 auto; background: #ffffff; border: 2px solid #FFE2C5; border-radius: 20px; padding: 24px;">
          <h2 style="margin: 0 0 12px; color: #E67E22;">إشعار دعم / تواصل جديد — تطبيق Meow</h2>
          <p style="margin: 4px 0;"><strong>نوع الإجراء:</strong> ${escapeHtml(categoryLabel)}</p>
          <p style="margin: 4px 0;"><strong>اسم المرسل:</strong> ${escapeHtml(row.sender_name || 'مستخدم Meow')}</p>
          <p style="margin: 4px 0;"><strong>البريد المسجل:</strong> ${escapeHtml(replyToEmail || 'غير متوفر')}</p>
          <p style="margin: 4px 0;"><strong>رقم الهاتف:</strong> ${escapeHtml(row.sender_phone || 'غير متوفر')}</p>
          <p style="margin: 4px 0;"><strong>معرّف المرسل:</strong> ${escapeHtml(row.user_id)}</p>
          <p style="margin: 4px 0;"><strong>معرّف الرسالة:</strong> ${escapeHtml(row.id)}</p>
          <p style="margin: 4px 0;"><strong>وقت الإرسال:</strong> ${escapeHtml(submittedAtFormatted)}</p>
          <hr style="border: 0; border-top: 1px solid #FFE2C5; margin: 16px 0;" />
          <p style="margin: 4px 0;"><strong>الموضوع:</strong> ${escapeHtml(row.subject)}</p>
          <div style="margin-top: 10px; padding: 14px; background: #FFFDF7; border: 1px solid #FFE2C5; border-radius: 12px; white-space: pre-wrap;">${escapeHtml(row.message)}</div>
          ${
            attachmentSignedUrl
              ? `<p style="margin-top: 14px;"><strong>لقطة الشاشة المرفقة (رابط خاص مؤقت):</strong> <a href="${escapeHtml(attachmentSignedUrl)}" target="_blank" rel="noopener noreferrer">عرض الصورة المرفقة</a></p>`
              : ''
          }
        </div>
      </div>
    `;
  } else {
    // Report notification — fetch reporter profile name & email safely without touching private chats
    let reporterName = sanitizeHeaderValue(
      (user.user_metadata as { full_name?: string; name?: string } | undefined)?.full_name ||
        (user.user_metadata as { name?: string } | undefined)?.name ||
        ''
    );
    let reporterEmail = sanitizeHeaderValue(user.email || '');

    try {
      const [{ data: reporterProfile }, { data: reporterPrivate }] = await Promise.all([
        adminClient.from('profiles').select('name').eq('id', ownerId).maybeSingle(),
        adminClient.from('user_private_details').select('email').eq('user_id', ownerId).maybeSingle(),
      ]);
      if (reporterProfile && typeof reporterProfile === 'object' && 'name' in reporterProfile) {
        const profName = sanitizeHeaderValue((reporterProfile as { name?: string }).name);
        if (profName) reporterName = profName;
      }
      if (
        !reporterEmail &&
        reporterPrivate &&
        typeof reporterPrivate === 'object' &&
        'email' in reporterPrivate
      ) {
        reporterEmail = sanitizeHeaderValue((reporterPrivate as { email?: string }).email);
      }
    } catch {
      // Fallback to auth user details already loaded
    }

    if (!reporterName) reporterName = 'مستخدم Meow';
    replyToEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reporterEmail) ? reporterEmail : '';

    const targetType = String(row.target_type || 'pet');
    const targetTypeLabel = REPORT_TARGET_TYPE_LABELS_AR[targetType] || `بلاغ (${targetType})`;
    const reasonLabel = sanitizeHeaderValue(row.reason_label || row.reason || 'بلاغ');
    const targetUserName = sanitizeHeaderValue(row.target_user_name || 'غير محدد');
    const safeDetails = String(row.details ?? '').trim();
    const submittedAtFormatted = formatArabicDateTime(row.created_at);

    // Strictly signed URL from private bucket (never public); ZERO automatic chat messages included
    const attachmentSignedUrl = await createPrivateAttachmentSignedUrl(
      adminClient,
      'report-attachments',
      row.attachment_path
    );

    subjectLine = `[Meow][${sanitizeHeaderValue(targetTypeLabel)}] ${reasonLabel.slice(0, 70)} — ${targetUserName.slice(0, 50)}`;

    const targetMetaRows: string[] = [
      `<p style="margin: 4px 0;"><strong>نوع البلاغ:</strong> ${escapeHtml(targetTypeLabel)} (${escapeHtml(targetType)})</p>`,
      `<p style="margin: 4px 0;"><strong>سبب البلاغ:</strong> ${escapeHtml(reasonLabel)} (${escapeHtml(row.reason || '')})</p>`,
      `<p style="margin: 4px 0;"><strong>الحساب المبلَّغ عنه:</strong> ${escapeHtml(targetUserName)} — <code>${escapeHtml(row.target_user_id)}</code></p>`,
    ];

    if (row.pet_id || row.pet_name) {
      targetMetaRows.push(
        `<p style="margin: 4px 0;"><strong>الحيوان / الإعلان المبلَّغ عنه:</strong> ${escapeHtml(row.pet_name || 'غير محدد')}${row.pet_id ? ` — <code>${escapeHtml(row.pet_id)}</code>` : ''}</p>`
      );
    }
    if (row.conversation_id) {
      targetMetaRows.push(
        `<p style="margin: 4px 0;"><strong>معرّف المحادثة:</strong> <code>${escapeHtml(row.conversation_id)}</code></p>`
      );
    }
    if (row.reported_message_id) {
      targetMetaRows.push(
        `<p style="margin: 4px 0;"><strong>معرّف الرسالة المشار إليها:</strong> <code>${escapeHtml(row.reported_message_id)}</code></p>`
      );
    }

    html = `
      <div dir="rtl" style="font-family: Arial, sans-serif; line-height: 1.7; color: #2A2521; background: #FFF9E9; padding: 24px;">
        <div style="max-width: 640px; margin: 0 auto; background: #ffffff; border: 2px solid #FFE2C5; border-radius: 20px; padding: 24px;">
          <h2 style="margin: 0 0 12px; color: #D97706;">بلاغ جديد موجه للإدارة — تطبيق Meow</h2>
          <p style="margin: 4px 0;"><strong>مقدّم البلاغ:</strong> ${escapeHtml(reporterName)}</p>
          <p style="margin: 4px 0;"><strong>بريد مقدّم البلاغ:</strong> ${escapeHtml(replyToEmail || 'غير متوفر')}</p>
          <p style="margin: 4px 0;"><strong>معرّف مقدّم البلاغ:</strong> <code>${escapeHtml(ownerId)}</code></p>
          <p style="margin: 4px 0;"><strong>معرّف البلاغ:</strong> <code>${escapeHtml(row.id)}</code></p>
          <p style="margin: 4px 0;"><strong>وقت البلاغ:</strong> ${escapeHtml(submittedAtFormatted)}</p>
          <hr style="border: 0; border-top: 1px solid #FFE2C5; margin: 16px 0;" />
          ${targetMetaRows.join('\n          ')}
          <div style="margin-top: 12px; padding: 14px; background: #FFFDF7; border: 1px solid #FFE2C5; border-radius: 12px; white-space: pre-wrap;">${escapeHtml(safeDetails || 'لم يكتب المستخدم تفاصيل إضافية.')}</div>
          ${
            targetType === 'chat' || targetType === 'message'
              ? '<p style="margin-top: 10px; font-size: 12px; color: #7C6E63;">ملاحظة خصوصية: لا يتم إرفاق سجل المحادثة تلقائيًا، ويصل للإدارة فقط ما اختاره المستخدم أو أرفقه بنفسه.</p>'
              : ''
          }
          ${
            attachmentSignedUrl
              ? `<p style="margin-top: 14px;"><strong>لقطة الشاشة المرفقة (رابط خاص مؤقت):</strong> <a href="${escapeHtml(attachmentSignedUrl)}" target="_blank" rel="noopener noreferrer">عرض الصورة المرفقة</a></p>`
              : ''
          }
        </div>
      </div>
    `;
  }

  const emailPayload: Record<string, unknown> = {
    from: emailFrom,
    to: [adminRecipient],
    subject: subjectLine,
    html,
  };
  if (replyToEmail) {
    emailPayload.reply_to = replyToEmail;
  }

  let resendRes: Response;
  try {
    resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(emailPayload),
    });
  } catch (networkErr) {
    const safeErr = sanitizeShortError(
      networkErr instanceof Error ? networkErr.message : 'Resend network error'
    );
    await updateDeliveryTracking(adminClient, table, recordId, {
      email_status: 'failed',
      email_attempt_count: prevAttempts + 1,
      email_last_attempt_at: nowIso,
      email_last_error: safeErr || 'Resend network error',
    });
    return jsonResponse(
      { error: 'Failed to reach email delivery service', emailStatus: 'failed', retryable: true },
      502
    );
  }

  if (!resendRes.ok) {
    const errText = await resendRes.text().catch(() => '');
    const safeErr = sanitizeShortError(`Resend HTTP ${resendRes.status}: ${errText}`);
    console.error('[send-support-email] Resend error:', resendRes.status);
    await updateDeliveryTracking(adminClient, table, recordId, {
      email_status: 'failed',
      email_attempt_count: prevAttempts + 1,
      email_last_attempt_at: nowIso,
      email_last_error: safeErr,
    });
    return jsonResponse(
      { error: 'Failed to deliver notification email', emailStatus: 'failed', retryable: true },
      502
    );
  }

  const sentIso = new Date().toISOString();
  await updateDeliveryTracking(adminClient, table, recordId, {
    email_notified: true,
    email_notified_at: sentIso,
    email_status: 'sent',
    email_attempt_count: prevAttempts + 1,
    email_last_attempt_at: sentIso,
    email_last_error: null,
  });

  return jsonResponse({
    ok: true,
    id: recordId,
    kind,
    emailStatus: 'sent',
  });
}

const denoGlobal = (globalThis as { Deno?: DenoGlobalLike }).Deno;
if (denoGlobal && typeof denoGlobal.serve === 'function') {
  denoGlobal.serve(handleAdminNotificationRequest);
}
