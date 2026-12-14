// ============================================================================
// Meow Edge Function: delete-account
// Handles OTP-verified permanent user account deletion:
//   - action: 'request_otp' -> generates crypto 6-digit OTP, stores SHA-256 hash
//     in public.account_deletion_otps (with 45s cooldown & 10m TTL), emails OTP
//     to verified account email via Resend.
//   - action: 'confirm_delete' -> verifies caller JWT + OTP hash (max 5 attempts),
//     runs execute_user_account_archive RPC (scrubs PII, archives pets/requests),
//     and deletes auth.users record via service_role.
//
// Security Guarantees:
// - Authenticated user JWT strictly verified via userClient.auth.getUser().
// - OTP is hashed with server secret pepper + user_id before persistence.
// - Cooldown (45s), TTL (10 min), and max wrong attempts (5) enforced server-side.
// ============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OTP_COOLDOWN_MS = 45 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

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

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

function sanitizeShortError(value: unknown): string {
  return String(value ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/re_[A-Za-z0-9_]+/g, '[redacted]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 240);
}

function sanitizeHeaderValue(value: unknown): string {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function maskEmail(email: string): string {
  const parts = email.split('@');
  if (parts.length !== 2) return '***';
  const [local, domain] = parts;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function generateSixDigitOtp(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 1_000_000).padStart(6, '0');
}

async function hashOtp(otp: string, userId: string, pepper: string): Promise<string> {
  const encoded = new TextEncoder().encode(`${otp}:${userId}:${pepper}`);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface DeleteAccountDeps {
  createUserClient?: (
    url: string,
    anonKey: string,
    authHeader: string
  ) => ReturnType<typeof createClient>;
  createAdminClient?: (url: string, serviceRoleKey: string) => ReturnType<typeof createClient>;
  sendEmail?: (params: {
    apiKey: string;
    from: string;
    to: string;
    subject: string;
    html: string;
  }) => Promise<{ ok: boolean; status: number; errorText?: string }>;
  generateOtp?: () => string;
  nowMs?: () => number;
}

async function defaultSendEmail(params: {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
}): Promise<{ ok: boolean; status: number; errorText?: string }> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: params.from,
      to: [params.to],
      subject: params.subject,
      html: params.html,
    }),
  });
  if (res.ok) return { ok: true, status: res.status };
  const errorText = await res.text().catch(() => '');
  return { ok: false, status: res.status, errorText };
}

export async function handleDeleteAccountRequest(
  req: Request,
  deps: DeleteAccountDeps = {}
): Promise<Response> {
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
    sanitizeHeaderValue(getRuntimeEnv('EMAIL_FROM')) || 'Meow Security <onboarding@resend.dev>';
  const otpPepper = getRuntimeEnv('ACCOUNT_DELETION_OTP_SECRET') || serviceRoleKey;

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'Server environment is not configured' }, 503);
  }

  const authHeader = req.headers.get('Authorization') || req.headers.get('authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse({ error: 'يجب تسجيل الدخول أولًا لإتمام حذف الحساب.' }, 401);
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
    return jsonResponse({ error: 'انتهت صلاحية الجلسة، سجّل دخولك مرة أخرى.' }, 401);
  }

  let body: {
    action?: string;
    otp?: string;
    acknowledged?: boolean;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
  }

  const action = String(body.action || '').trim().toLowerCase();
  if (action !== 'request_otp' && action !== 'confirm_delete') {
    return jsonResponse({ error: 'إجراء غير مدعوم.' }, 400);
  }

  const adminClient = deps.createAdminClient
    ? deps.createAdminClient(supabaseUrl, serviceRoleKey)
    : createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

  const { data: profileRow, error: profileErr } = await adminClient
    .from('profiles')
    .select('id, name, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (profileErr) {
    return jsonResponse({ error: 'تعذر التحقق من حالة الحساب حاليًا.' }, 500);
  }

  if ((profileRow as { deleted_at?: string | null } | null)?.deleted_at) {
    return jsonResponse({ error: 'هذا الحساب محذوف بالفعل.' }, 410);
  }

  const nowMs = (deps.nowMs ?? Date.now)();
  const nowIso = new Date(nowMs).toISOString();

  if (action === 'request_otp') {
    let targetEmail = sanitizeHeaderValue(user.email || '').toLowerCase();
    if (!targetEmail) {
      const { data: privRow } = await adminClient
        .from('user_private_details')
        .select('email')
        .eq('user_id', user.id)
        .maybeSingle();
      targetEmail = sanitizeHeaderValue(
        (privRow as { email?: string } | null)?.email || ''
      ).toLowerCase();
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      return jsonResponse(
        { error: 'لا يوجد بريد إلكتروني موثق مرتبط بهذا الحساب لإرسال رمز التأكيد.' },
        400
      );
    }

    if (!resendApiKey) {
      return jsonResponse(
        {
          error: 'خدمة إرسال رموز التحقق عبر البريد غير مفعّلة بعد على السيرفر (RESEND_API_KEY).',
        },
        503
      );
    }

    const { data: existingOtp } = await adminClient
      .from('account_deletion_otps')
      .select('otp_hash, attempts, expires_at, last_sent_at')
      .eq('user_id', user.id)
      .maybeSingle();

    const typedExistingOtp = existingOtp as {
      otp_hash?: string;
      attempts?: number;
      expires_at?: string;
      last_sent_at?: string;
    } | null;

    const lastSentMs = typedExistingOtp?.last_sent_at
      ? Date.parse(String(typedExistingOtp.last_sent_at))
      : Number.NaN;

    if (!Number.isNaN(lastSentMs) && nowMs - lastSentMs < OTP_COOLDOWN_MS) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((OTP_COOLDOWN_MS - (nowMs - lastSentMs)) / 1000)
      );
      return jsonResponse(
        {
          error: `برجاء الانتظار ${retryAfterSeconds} ثانية قبل طلب رمز جديد.`,
          retryAfterSeconds,
        },
        429
      );
    }

    const otpCode = (deps.generateOtp ?? generateSixDigitOtp)();
    const otpHash = await hashOtp(otpCode, user.id, otpPepper);
    const expiresAtIso = new Date(nowMs + OTP_TTL_MS).toISOString();

    const { error: upsertOtpErr } = await adminClient.from('account_deletion_otps').upsert(
      {
        user_id: user.id,
        otp_hash: otpHash,
        attempts: 0,
        expires_at: expiresAtIso,
        last_sent_at: nowIso,
      },
      { onConflict: 'user_id' }
    );

    if (upsertOtpErr) {
      return jsonResponse(
        { error: 'تعذر تجهيز رمز التأكيد؛ تأكد من تطبيق التحديث 008 في قاعدة البيانات.' },
        503
      );
    }

    const displayName = sanitizeHeaderValue(
      (profileRow as { name?: string } | null)?.name || 'مستخدم Meow'
    );
    let sendRes: { ok: boolean; status: number; errorText?: string };
    try {
      sendRes = await (deps.sendEmail ?? defaultSendEmail)({
        apiKey: resendApiKey,
        from: emailFrom,
        to: targetEmail,
        subject: 'رمز تأكيد حذف حساب Meow نهائيًا',
        html: `
          <div dir="rtl" style="font-family: Arial, sans-serif; line-height: 1.7; color: #2A2521; background: #FFF9E9; padding: 24px;">
            <div style="max-width: 520px; margin: 0 auto; background: #ffffff; border: 2px solid #FFE2C5; border-radius: 22px; padding: 24px;">
              <h2 style="margin: 0 0 10px; color: #D97706;">تأكيد حذف حساب Meow</h2>
              <p style="margin: 6px 0;">مرحبًا ${escapeHtml(displayName)}،</p>
              <p style="margin: 6px 0;">طلبتَ حذف حسابك نهائيًا من تطبيق Meow. استخدم رمز التحقق التالي لإتمام الحذف:</p>
              <div style="margin: 18px 0; padding: 14px; background: #FFF5EA; border: 2px dashed #E67E22; border-radius: 16px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #2A2521;" dir="ltr">${otpCode}</div>
              <p style="margin: 6px 0; font-size: 13px; color: #7C6E63;">صلاحية الرمز <strong>10 دقائق</strong> فقط. لا تشارك هذا الرمز مع أي شخص، وإذا لم تطلب حذف حسابك تجاهل هذه الرسالة فورًا.</p>
            </div>
          </div>
        `,
      });
    } catch (sendErr) {
      sendRes = {
        ok: false,
        status: 502,
        errorText: sendErr instanceof Error ? sendErr.message : String(sendErr || 'network error'),
      };
    }

    if (!sendRes.ok) {
      try {
        if (typedExistingOtp?.otp_hash && typedExistingOtp?.expires_at && typedExistingOtp?.last_sent_at) {
          await adminClient.from('account_deletion_otps').upsert(
            {
              user_id: user.id,
              otp_hash: typedExistingOtp.otp_hash,
              attempts: typedExistingOtp.attempts ?? 0,
              expires_at: typedExistingOtp.expires_at,
              last_sent_at: typedExistingOtp.last_sent_at,
            },
            { onConflict: 'user_id' }
          );
        } else {
          await adminClient.from('account_deletion_otps').delete().eq('user_id', user.id);
        }
      } catch {
        // Non-fatal rollback error
      }
      return jsonResponse(
        {
          error: `تعذر إرسال رمز التأكيد عبر البريد الإلكتروني (${sanitizeShortError(
            sendRes.errorText || `HTTP ${sendRes.status}`
          )}).`,
        },
        502
      );
    }

    return jsonResponse({
      ok: true,
      sent: true,
      maskedEmail: maskEmail(targetEmail),
      cooldownSeconds: Math.round(OTP_COOLDOWN_MS / 1000),
      expiresInMinutes: Math.round(OTP_TTL_MS / 60000),
    });
  }

  // action === 'confirm_delete'
  if (body.acknowledged !== true) {
    return jsonResponse({ error: 'يجب تأكيد الموافقة على حذف الحساب نهائيًا.' }, 400);
  }

  const submittedOtp = String(body.otp || '').trim();
  if (!/^\d{6}$/.test(submittedOtp)) {
    return jsonResponse({ error: 'أدخل رمز التأكيد المكون من 6 أرقام.' }, 400);
  }

  const { data: otpRow, error: otpFetchErr } = await adminClient
    .from('account_deletion_otps')
    .select('otp_hash, attempts, expires_at')
    .eq('user_id', user.id)
    .maybeSingle();

  if (otpFetchErr || !otpRow) {
    return jsonResponse({ error: 'اطلب رمز تأكيد جديد أولًا.' }, 400);
  }

  const typedOtpRow = otpRow as {
    otp_hash: string;
    attempts: number;
    expires_at: string;
  };

  if (Date.parse(typedOtpRow.expires_at) < nowMs) {
    await adminClient.from('account_deletion_otps').delete().eq('user_id', user.id);
    return jsonResponse({ error: 'انتهت صلاحية رمز التأكيد. اطلب رمزًا جديدًا.' }, 400);
  }

  if (typedOtpRow.attempts >= MAX_OTP_ATTEMPTS) {
    await adminClient.from('account_deletion_otps').delete().eq('user_id', user.id);
    return jsonResponse(
      { error: 'تم استنفاد عدد المحاولات المسموح. اطلب رمز تأكيد جديدًا.' },
      429
    );
  }

  const expectedHash = await hashOtp(submittedOtp, user.id, otpPepper);
  if (!constantTimeEqual(expectedHash, typedOtpRow.otp_hash)) {
    const nextAttempts = typedOtpRow.attempts + 1;
    if (nextAttempts >= MAX_OTP_ATTEMPTS) {
      await adminClient.from('account_deletion_otps').delete().eq('user_id', user.id);
      return jsonResponse(
        { error: 'رمز التأكيد غير صحيح وتم قفل الرمز الحالي. اطلب رمزًا جديدًا.' },
        429
      );
    }

    await adminClient
      .from('account_deletion_otps')
      .update({ attempts: nextAttempts })
      .eq('user_id', user.id);

    return jsonResponse(
      {
        error: `رمز التأكيد غير صحيح. تبقى لك ${MAX_OTP_ATTEMPTS - nextAttempts} محاولات.`,
        remainingAttempts: MAX_OTP_ATTEMPTS - nextAttempts,
      },
      400
    );
  }

  // OTP verified -> archive PII & pets atomically via RPC, then hard-delete auth.users
  const { error: archiveErr } = await adminClient.rpc('execute_user_account_archive', {
    p_target_user_id: user.id,
    p_actor_user_id: user.id,
    p_reason: 'self_otp_delete',
  });

  if (archiveErr) {
    return jsonResponse(
      {
        error: `تعذر إتمام أرشفة بيانات الحساب: ${sanitizeShortError(archiveErr.message)}`,
      },
      503
    );
  }

  const { error: authDeleteErr } = await adminClient.auth.admin.deleteUser(user.id);
  if (authDeleteErr) {
    return jsonResponse(
      {
        error: `تم مسح بيانات الحساب لكن تعذر إزالة سجل المصادقة: ${sanitizeShortError(
          authDeleteErr.message
        )}`,
      },
      502
    );
  }

  return jsonResponse({
    ok: true,
    deleted: true,
    userId: user.id,
  });
}

const denoGlobal = (globalThis as { Deno?: DenoGlobalLike }).Deno;
if (denoGlobal && typeof denoGlobal.serve === 'function') {
  denoGlobal.serve((req) => handleDeleteAccountRequest(req));
}
