// ============================================================================
// Meow Edge Function: send-support-email (Unified Admin Notification Pipeline)
// Sends real admin notification emails via configured provider (Resend default,
// Brevo-ready via EMAIL_PROVIDER=brevo) to the sole official admin inbox
// (mgrbusiness50@gmail.com) for ALL user-to-admin submissions:
//   - Contact Us, Technical Issues, Complaints, Suggestions (public.support_messages)
//   - User/Account Reports, Pet Profile Reports, Mating/Adoption Listing Reports,
//     Published Media/Content Reports, and Chat/Message Reports (public.reports)
//
// P1-P4 Clean-Start Schema Alignment:
// - Uses public.email_delivery_outbox (enqueue_email_outbox RPC + status='processing')
//   for atomic locking, deduplication (idempotency_key), and retry tracking.
// - Writes ONLY 'pending' | 'sent' | 'failed' (+ email_notified_at, email_attempt_count,
//   email_last_error) to public.support_messages / public.reports.
// - Zero references to removed email_notified boolean, email_last_attempt_at,
//   'sending' status, or user_private_details.email.
//
// Security Guarantees:
// - Recipient address is locked server-side to mgrbusiness50@gmail.com (never client-controlled).
// - Caller JWT and record ownership are verified before reading or emailing.
// - Attachments are read from private Storage buckets via signed URLs (never public).
// - Chat report emails NEVER query or leak private chat message history.
// - Rate-limit check fails CLOSED (503 retryable) if count queries error.
// - Idempotency & outbox locking prevent duplicate emails while preserving retryability.
//
// Required Supabase Edge Function Secrets (DO NOT commit real values):
//   SUPABASE_URL
//   SUPABASE_ANON_KEY
//   SUPABASE_SERVICE_ROLE_KEY
//   EMAIL_PROVIDER         (optional: 'resend' default | 'brevo')
//   RESEND_API_KEY         (when EMAIL_PROVIDER=resend)
//   BREVO_API_KEY          (when EMAIL_PROVIDER=brevo)
//   EMAIL_FROM             (verified domain address; onboarding@resend.dev is rejected on Resend)
//   SUPPORT_TO_EMAIL       (must remain mgrbusiness50@gmail.com; server enforces this)
// ============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import {
  resolveEmailProviderConfig,
  sendTransactionalEmail,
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

export const FIXED_ADMIN_EMAIL = 'mgrbusiness50@gmail.com';

const OUTBOX_STALE_PROCESSING_MS = 2 * 60 * 1000;
const OUTBOX_MAX_ATTEMPTS = 5;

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

type NotificationKind = 'support' | 'report';
type AdminClientLike = ReturnType<typeof createClient>;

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

function computeNextRetryIso(attemptCount: number, nowMs: number): string {
  const safeAttempts = Math.max(1, Math.min(attemptCount, OUTBOX_MAX_ATTEMPTS));
  const delaySec = Math.min(1800, 30 * Math.pow(2, safeAttempts - 1));
  return new Date(nowMs + delaySec * 1000).toISOString();
}

async function updateSourceDeliveryTracking(
  adminClient: AdminClientLike,
  table: 'support_messages' | 'reports',
  recordId: string,
  payload: {
    email_status: 'pending' | 'sent' | 'failed';
    email_notified_at?: string | null;
    email_attempt_count: number;
    email_last_error: string | null;
  }
): Promise<void> {
  const { error } = await adminClient.from(table).update(payload).eq('id', recordId);
  if (!error) return;
  console.warn(`[send-support-email] Failed to update ${table} delivery tracking:`, error.message);
}

interface OutboxClaimResult {
  status: 'claimed' | 'already_sent' | 'busy' | 'unsupported';
  outboxId: string | null;
  attemptCount: number;
}

/**
 * Atomically enqueues & claims the idempotent email_delivery_outbox record
 * keyed by `${kind}:${recordId}` so concurrent invocations never send duplicates
 * while failed attempts remain cleanly retryable without new rows.
 */
async function enqueueAndClaimEmailOutbox(
  adminClient: AdminClientLike,
  params: {
    kind: NotificationKind;
    table: 'support_messages' | 'reports';
    recordId: string;
    subject: string;
    recipientEmail: string;
    prevAttempts: number;
    nowMs: number;
    nowIso: string;
  }
): Promise<OutboxClaimResult> {
  const idempotencyKey = `${params.kind}:${params.recordId}`;
  const emailKind = params.kind === 'report' ? 'report_alert' : 'support_alert';

  const rpcFn = (
    adminClient as unknown as {
      rpc?: (
        fn: string,
        args: Record<string, unknown>
      ) => Promise<{ data?: unknown; error?: { message?: string } | null }>;
    }
  ).rpc;

  if (typeof rpcFn === 'function') {
    try {
      await rpcFn('enqueue_email_outbox', {
        p_email_kind: emailKind,
        p_source_table: params.table,
        p_source_record_id: params.recordId,
        p_subject: sanitizeHeaderValue(params.subject).slice(0, 200) || `Meow ${params.kind}`,
        p_recipient_email: params.recipientEmail,
        p_idempotency_key: idempotencyKey,
      });
    } catch {
      // Fall through to lookup in case row already existed or mock omits RPC
    }
  }

  let outboxRow: {
    id?: string;
    status?: string;
    attempt_count?: number;
    updated_at?: string;
  } | null = null;

  try {
    const outboxQuery = adminClient
      .from('email_delivery_outbox')
      .select('id, status, attempt_count, updated_at')
      .eq('idempotency_key', idempotencyKey) as unknown as {
      maybeSingle?: () => Promise<{ data: typeof outboxRow; error: unknown }>;
    };
    if (typeof outboxQuery?.maybeSingle === 'function') {
      const { data, error } = await outboxQuery.maybeSingle();
      if (!error && data) {
        outboxRow = data;
      }
    } else {
      return { status: 'unsupported', outboxId: null, attemptCount: params.prevAttempts + 1 };
    }
  } catch {
    return { status: 'unsupported', outboxId: null, attemptCount: params.prevAttempts + 1 };
  }

  if (!outboxRow?.id) {
    return { status: 'unsupported', outboxId: null, attemptCount: params.prevAttempts + 1 };
  }

  if (outboxRow.status === 'sent') {
    return {
      status: 'already_sent',
      outboxId: outboxRow.id,
      attemptCount: Number(outboxRow.attempt_count ?? params.prevAttempts) || params.prevAttempts,
    };
  }

  const staleCutoffMs = params.nowMs - OUTBOX_STALE_PROCESSING_MS;
  const updatedAtMs = outboxRow.updated_at ? Date.parse(outboxRow.updated_at) : Number.NaN;
  const isFreshProcessing =
    outboxRow.status === 'processing' && !Number.isNaN(updatedAtMs) && updatedAtMs >= staleCutoffMs;

  if (isFreshProcessing) {
    return {
      status: 'busy',
      outboxId: outboxRow.id,
      attemptCount: Number(outboxRow.attempt_count ?? params.prevAttempts) || params.prevAttempts,
    };
  }

  const nextAttempt = Math.max(params.prevAttempts, Number(outboxRow.attempt_count ?? 0) || 0) + 1;
  const staleCutoffIso = new Date(staleCutoffMs).toISOString();

  const updateQuery = adminClient
    .from('email_delivery_outbox')
    .update({
      status: 'processing',
      attempt_count: nextAttempt,
      last_error: null,
      updated_at: params.nowIso,
    })
    .eq('id', outboxRow.id) as unknown as {
    or?: (expr: string) => {
      select?: (cols: string) => Promise<{ data: Array<{ id: string }> | null; error: unknown }>;
    };
  };

  if (typeof updateQuery?.or === 'function') {
    const step = updateQuery.or(
      `status.in.(pending,failed),and(status.eq.processing,updated_at.lt.${staleCutoffIso})`
    );
    if (typeof step?.select === 'function') {
      const { data, error } = await step.select('id');
      if (error) {
        console.warn('[send-support-email] Outbox claim error:', error);
        return { status: 'busy', outboxId: outboxRow.id, attemptCount: nextAttempt };
      }
      return Array.isArray(data) && data.length > 0
        ? { status: 'claimed', outboxId: outboxRow.id, attemptCount: nextAttempt }
        : { status: 'busy', outboxId: outboxRow.id, attemptCount: nextAttempt };
    }
  }

  return { status: 'claimed', outboxId: outboxRow.id, attemptCount: nextAttempt };
}

async function finalizeEmailOutbox(
  adminClient: AdminClientLike,
  outboxId: string | null,
  result:
    | { ok: true; attemptCount: number; sentIso: string }
    | { ok: false; attemptCount: number; errorMsg: string; nowMs: number; nowIso: string }
): Promise<void> {
  if (!outboxId) return;
  try {
    const payload = result.ok
      ? {
          status: 'sent',
          attempt_count: result.attemptCount,
          sent_at: result.sentIso,
          last_error: null,
          next_retry_at: null,
          updated_at: result.sentIso,
        }
      : {
          status: 'failed',
          attempt_count: result.attemptCount,
          last_error: result.errorMsg,
          next_retry_at:
            result.attemptCount < OUTBOX_MAX_ATTEMPTS
              ? computeNextRetryIso(result.attemptCount, result.nowMs)
              : null,
          updated_at: result.nowIso,
        };
    await adminClient.from('email_delivery_outbox').update(payload).eq('id', outboxId);
  } catch {
    // Non-fatal outbox tracking update
  }
}

const CANONICAL_UUID_LOWER_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SAFE_RELATIVE_ATTACHMENT_PATH_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/[A-Za-z0-9._-]+)+$/;
const MAX_PRIVATE_ATTACHMENT_PATH_LEN = 512;

export function validateOwnedPrivateAttachmentPath(
  attachmentPath: unknown,
  ownerId: unknown,
  expectedBucket: 'support-attachments' | 'report-attachments',
  actualBucket?: unknown
): string | null {
  if (typeof ownerId !== 'string' || !CANONICAL_UUID_LOWER_RE.test(ownerId)) {
    return null;
  }
  if (actualBucket !== undefined && actualBucket !== null) {
    if (typeof actualBucket !== 'string') return null;
    const trimmedBucket = actualBucket.trim();
    if (trimmedBucket !== '' && trimmedBucket !== expectedBucket) {
      return null;
    }
  }
  if (typeof attachmentPath !== 'string') {
    return null;
  }
  // Reject leading/trailing whitespace, control characters, traversal, absolute/UNC paths,
  // encoded characters (%), query/fragment delimiters (?, #), backslashes, and empty segments.
  if (
    attachmentPath.length < 38 ||
    attachmentPath.length > MAX_PRIVATE_ATTACHMENT_PATH_LEN ||
    attachmentPath !== attachmentPath.trim() ||
    attachmentPath.includes('..') ||
    attachmentPath.includes('\\') ||
    !SAFE_RELATIVE_ATTACHMENT_PATH_RE.test(attachmentPath)
  ) {
    return null;
  }
  const segments = attachmentPath.split('/');
  if (segments.length < 2) return null;
  if (segments[0] !== ownerId) return null;
  for (let i = 1; i < segments.length; i += 1) {
    if (!segments[i] || segments[i] === '.' || segments[i] === '..') {
      return null;
    }
  }
  return attachmentPath;
}

async function createPrivateAttachmentSignedUrl(
  adminClient: AdminClientLike,
  bucket: 'support-attachments' | 'report-attachments',
  attachmentPath: unknown,
  ownerId: string,
  rowBucket?: unknown
): Promise<string | null> {
  const safePath = validateOwnedPrivateAttachmentPath(attachmentPath, ownerId, bucket, rowBucket);
  if (!safePath) {
    if (attachmentPath !== null && attachmentPath !== undefined && String(attachmentPath).trim() !== '') {
      console.warn(
        `[send-support-email] Blocked invalid or cross-user attachment path (${bucket})`
      );
    }
    return null;
  }
  try {
    const { data, error } = await adminClient.storage
      .from(bucket)
      .createSignedUrl(safePath, 24 * 3600);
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
    return handleCorsPreflight(req);
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, req);
  }

  const supabaseUrl = getRuntimeEnv('SUPABASE_URL');
  const supabaseAnonKey = getRuntimeEnv('SUPABASE_ANON_KEY');
  const serviceRoleKey = getRuntimeEnv('SUPABASE_SERVICE_ROLE_KEY');
  const emailConfig = resolveEmailProviderConfig(getRuntimeEnv);

  // Hard-lock recipient solely to mgrbusiness50@gmail.com; never read from request or stale defaults.
  const configuredTo = sanitizeHeaderValue(getRuntimeEnv('SUPPORT_TO_EMAIL')).toLowerCase();
  if (configuredTo && configuredTo !== FIXED_ADMIN_EMAIL) {
    console.warn(
      '[send-support-email] Ignoring mismatched SUPPORT_TO_EMAIL override; locking to official admin inbox.'
    );
  }
  const adminRecipient = FIXED_ADMIN_EMAIL;

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'Server environment is not configured' }, 500, req);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse({ error: 'Missing bearer token' }, 401, req);
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: 'Invalid or expired session' }, 401, req);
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
    return jsonResponse({ error: 'Invalid JSON payload' }, 400, req);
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
    return jsonResponse(
      { error: 'Valid recordId, supportMessageId, or reportId is required' },
      400,
      req
    );
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const table: 'support_messages' | 'reports' =
    kind === 'report' ? 'reports' : 'support_messages';

  let row: Record<string, unknown> | null = null;
  let fetchError: { message?: string } | null = null;

  if (table === 'support_messages') {
    const fullSelect =
      'id, user_id, category_id, sender_name, reply_email, sender_phone, subject, message, attachment_bucket, attachment_path, email_status, email_notified_at, email_attempt_count, email_last_error, created_at';
    const primary = await adminClient
      .from('support_messages')
      .select(fullSelect)
      .eq('id', recordId)
      .maybeSingle();
    row = (primary.data as Record<string, unknown> | null) ?? null;
    fetchError = primary.error;
  } else {
    const fullSelect =
      'id, reporter_id, target_user_id, target_user_name_snapshot, target_type, pet_id, conversation_id, reported_message_id, reason_id, details, attachment_bucket, attachment_path, email_status, email_notified_at, email_attempt_count, email_last_error, created_at';
    const primary = await adminClient
      .from('reports')
      .select(fullSelect)
      .eq('id', recordId)
      .maybeSingle();
    row = (primary.data as Record<string, unknown> | null) ?? null;
    fetchError = primary.error;
  }

  if (fetchError || !row) {
    return jsonResponse(
      { error: `${kind === 'report' ? 'Report' : 'Support ticket'} not found` },
      404,
      req
    );
  }

  const ownerId = String(
    table === 'support_messages' ? row.user_id ?? '' : row.reporter_id ?? ''
  ).toLowerCase();
  if (!ownerId || !UUID_REGEX.test(ownerId) || ownerId !== String(user.id ?? '').toLowerCase()) {
    return jsonResponse({ error: 'Forbidden' }, 403, req);
  }

  // Idempotency guard: never re-send already notified records
  if (row.email_status === 'sent' || Boolean(row.email_notified_at)) {
    return jsonResponse(
      {
        ok: true,
        alreadySent: true,
        id: recordId,
        kind,
        emailStatus: 'sent',
      },
      200,
      req
    );
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const prevAttempts = Number(row.email_attempt_count ?? 0) || 0;

  // Server-side per-user email rate limit (max 15 sent OR 20 total created incl. pending/failed per 10 minutes) — FAIL CLOSED
  const tenMinutesAgo = new Date(nowMs - 10 * 60 * 1000).toISOString();
  let recentSentCount = 0;
  let recentTotalCount = 0;
  try {
    const [supportCountRes, reportCountRes, supportTotalRes, reportTotalRes] = await Promise.all([
      Promise.resolve().then(() =>
        adminClient
          .from('support_messages')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user.id)
          .eq('email_status', 'sent')
          .gte('email_notified_at', tenMinutesAgo)
      ),
      Promise.resolve().then(() =>
        adminClient
          .from('reports')
          .select('id', { count: 'exact', head: true })
          .eq('reporter_id', user.id)
          .eq('email_status', 'sent')
          .gte('email_notified_at', tenMinutesAgo)
      ),
      Promise.resolve().then(() =>
        adminClient
          .from('support_messages')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user.id)
          .gte('created_at', tenMinutesAgo)
      ),
      Promise.resolve().then(() =>
        adminClient
          .from('reports')
          .select('id', { count: 'exact', head: true })
          .eq('reporter_id', user.id)
          .gte('created_at', tenMinutesAgo)
      ),
    ]);
    if (
      supportCountRes?.error ||
      reportCountRes?.error ||
      supportTotalRes?.error ||
      reportTotalRes?.error
    ) {
      return jsonResponse(
        {
          error: 'Rate limit verification temporarily unavailable. Please retry shortly.',
          retryable: true,
        },
        503,
        req
      );
    }
    recentSentCount = (supportCountRes?.count ?? 0) + (reportCountRes?.count ?? 0);
    recentTotalCount = (supportTotalRes?.count ?? 0) + (reportTotalRes?.count ?? 0);
  } catch {
    return jsonResponse(
      {
        error: 'Rate limit verification temporarily unavailable. Please retry shortly.',
        retryable: true,
      },
      503,
      req
    );
  }

  if (recentSentCount >= 15 || recentTotalCount >= 20) {
    return jsonResponse({ error: 'Rate limit exceeded for admin notification emails' }, 429, req);
  }

  // Build subject & HTML first so outbox record stores the exact sanitized subject
  let subjectLine = '';
  let html = '';
  let replyToEmail = '';

  if (table === 'support_messages') {
    let categoryKey = String(row.category || 'general');
    let categoryLabel = SUPPORT_CATEGORY_LABELS_AR[categoryKey] || categoryKey;

    if (typeof row.category_id === 'string' && UUID_REGEX.test(row.category_id)) {
      try {
        const { data: catRow } = await adminClient
          .from('support_categories')
          .select('code, label_ar')
          .eq('id', row.category_id)
          .maybeSingle();
        if (catRow && typeof catRow === 'object') {
          const typed = catRow as { code?: string; label_ar?: string };
          if (typed.code) categoryKey = typed.code;
          if (typed.label_ar) categoryLabel = typed.label_ar;
        }
      } catch {
        // Non-fatal label lookup
      }
    }

    const rawReplyEmail = sanitizeHeaderValue(
      row.reply_email || row.sender_email || user.email || ''
    );
    replyToEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawReplyEmail) ? rawReplyEmail : '';
    const safeSubject = sanitizeHeaderValue(row.subject || '').slice(0, 140);
    const attachmentSignedUrl = await createPrivateAttachmentSignedUrl(
      adminClient,
      'support-attachments',
      row.attachment_path,
      ownerId,
      row.attachment_bucket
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
    let reporterName = sanitizeHeaderValue(
      (user.user_metadata as { full_name?: string; name?: string } | undefined)?.full_name ||
        (user.user_metadata as { name?: string } | undefined)?.name ||
        ''
    );
    // Authoritative account email comes solely from auth.users (user.email)
    const reporterEmail = sanitizeHeaderValue(user.email || '');

    try {
      const { data: reporterProfile } = await adminClient
        .from('profiles')
        .select('name')
        .eq('id', ownerId)
        .maybeSingle();
      if (reporterProfile && typeof reporterProfile === 'object' && 'name' in reporterProfile) {
        const profName = sanitizeHeaderValue((reporterProfile as { name?: string }).name);
        if (profName) reporterName = profName;
      }
    } catch {
      // Fallback to auth user details already loaded
    }

    if (!reporterName) reporterName = 'مستخدم Meow';
    replyToEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reporterEmail) ? reporterEmail : '';

    const targetType = String(row.target_type || 'pet');
    const targetTypeLabel = REPORT_TARGET_TYPE_LABELS_AR[targetType] || `بلاغ (${targetType})`;

    let reasonCode = String(row.reason || 'other');
    let reasonLabel = sanitizeHeaderValue(row.reason_label || row.reason || 'بلاغ');
    if (typeof row.reason_id === 'string' && UUID_REGEX.test(row.reason_id)) {
      try {
        const { data: reasonRow } = await adminClient
          .from('report_reasons')
          .select('code, label_ar')
          .eq('id', row.reason_id)
          .maybeSingle();
        if (reasonRow && typeof reasonRow === 'object') {
          const typed = reasonRow as { code?: string; label_ar?: string };
          if (typed.code) reasonCode = typed.code;
          if (typed.label_ar) reasonLabel = sanitizeHeaderValue(typed.label_ar);
        }
      } catch {
        // Non-fatal label lookup
      }
    }

    const targetUserName = sanitizeHeaderValue(
      row.target_user_name_snapshot || row.target_user_name || 'غير محدد'
    );
    const safeDetails = String(row.details ?? '').trim();
    const submittedAtFormatted = formatArabicDateTime(row.created_at);

    // Strictly signed URL from private bucket (never public); ZERO automatic chat messages included
    const attachmentSignedUrl = await createPrivateAttachmentSignedUrl(
      adminClient,
      'report-attachments',
      row.attachment_path,
      ownerId,
      row.attachment_bucket
    );

    subjectLine = `[Meow][${sanitizeHeaderValue(targetTypeLabel)}] ${reasonLabel.slice(0, 70)} — ${targetUserName.slice(0, 50)}`;

    const targetMetaRows: string[] = [
      `<p style="margin: 4px 0;"><strong>نوع البلاغ:</strong> ${escapeHtml(targetTypeLabel)} (${escapeHtml(targetType)})</p>`,
      `<p style="margin: 4px 0;"><strong>سبب البلاغ:</strong> ${escapeHtml(reasonLabel)} (${escapeHtml(reasonCode)})</p>`,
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

  // Enqueue into P4 email_delivery_outbox BEFORE sending (idempotent & durable on provider outage)
  if (!emailConfig.configured) {
    const configErr =
      emailConfig.missingReason === 'missing_api_key'
        ? `${emailConfig.missingEnvKey} secret is not configured`
        : 'EMAIL_FROM verified domain secret is not configured';
    const claimed = await enqueueAndClaimEmailOutbox(adminClient, {
      kind,
      table,
      recordId,
      subject: subjectLine,
      recipientEmail: adminRecipient,
      prevAttempts,
      nowMs,
      nowIso,
    });
    const nextAttempt = claimed.attemptCount || prevAttempts + 1;
    await finalizeEmailOutbox(adminClient, claimed.outboxId, {
      ok: false,
      attemptCount: nextAttempt,
      errorMsg: configErr,
      nowMs,
      nowIso,
    });
    await updateSourceDeliveryTracking(adminClient, table, recordId, {
      email_status: 'failed',
      email_attempt_count: nextAttempt,
      email_last_error: configErr,
    });
    return jsonResponse(
      { error: configErr, emailStatus: 'failed', retryable: true },
      503,
      req
    );
  }

  // Atomic idempotent outbox claim prevents duplicate sends under concurrent requests
  const claim = await enqueueAndClaimEmailOutbox(adminClient, {
    kind,
    table,
    recordId,
    subject: subjectLine,
    recipientEmail: adminRecipient,
    prevAttempts,
    nowMs,
    nowIso,
  });

  if (claim.status === 'already_sent') {
    return jsonResponse(
      {
        ok: true,
        alreadySent: true,
        id: recordId,
        kind,
        emailStatus: 'sent',
      },
      200,
      req
    );
  }
  if (claim.status === 'busy') {
    return jsonResponse(
      {
        error: 'Notification attempt already in progress. Please wait a few seconds.',
        retryable: true,
      },
      429,
      req
    );
  }

  const sendRes = await sendTransactionalEmail(emailConfig, {
    to: adminRecipient,
    subject: subjectLine,
    html,
    replyTo: replyToEmail || undefined,
  });

  if (!sendRes.ok) {
    const providerLabel = sendRes.provider === 'brevo' ? 'Brevo' : 'Resend';
    const safeErr = sanitizeShortError(
      `${providerLabel} HTTP ${sendRes.status}: ${sendRes.errorText || 'delivery error'}`
    );
    console.error(`[send-support-email] ${providerLabel} error:`, sendRes.status);
    await finalizeEmailOutbox(adminClient, claim.outboxId, {
      ok: false,
      attemptCount: claim.attemptCount,
      errorMsg: safeErr,
      nowMs,
      nowIso,
    });
    await updateSourceDeliveryTracking(adminClient, table, recordId, {
      email_status: 'failed',
      email_attempt_count: claim.attemptCount,
      email_last_error: safeErr,
    });
    return jsonResponse(
      { error: 'Failed to deliver notification email', emailStatus: 'failed', retryable: true },
      502,
      req
    );
  }

  const sentIso = new Date().toISOString();
  await finalizeEmailOutbox(adminClient, claim.outboxId, {
    ok: true,
    attemptCount: claim.attemptCount,
    sentIso,
  });
  await updateSourceDeliveryTracking(adminClient, table, recordId, {
    email_status: 'sent',
    email_notified_at: sentIso,
    email_attempt_count: claim.attemptCount,
    email_last_error: null,
  });

  return jsonResponse(
    {
      ok: true,
      id: recordId,
      kind,
      emailStatus: 'sent',
      provider: sendRes.provider,
    },
    200,
    req
  );
}

const denoGlobal = getDenoGlobal();
if (denoGlobal && typeof denoGlobal.serve === 'function') {
  denoGlobal.serve(handleAdminNotificationRequest);
}
