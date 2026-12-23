// ============================================================================
// Meow Edge Function: delete-account
// Handles OTP-verified permanent user account deletion:
//   - action: 'request_otp' -> verifies confirmed email, generates crypto
//     6-digit OTP, stores SHA-256 hash in public.account_deletion_otps (with
//     45s cooldown & 10m TTL), emails OTP via configured provider (Brevo when
//     EMAIL_PROVIDER=brevo).
//   - action: 'confirm_delete' -> verifies caller JWT + OTP hash (max 5
//     attempts, concurrency-hardened), atomically consumes OTP row BEFORE
//     archiving, runs execute_user_account_archive RPC, cleans owned non-shared
//     storage + cleanup queue, and deletes auth.users record via service_role.
// ============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import {
  cleanupUserStorageObjects,
  deleteAuthUserWithRetry,
} from '../_shared/accountCleanup.ts';
import {
  resolveEmailProviderConfig,
  sendTransactionalEmail,
} from '../_shared/emailProvider.ts';
import {
  constantTimeEqual,
  escapeHtml,
  getDenoGlobal,
  getRuntimeEnv,
  handleCorsPreflight,
  jsonResponse,
  sanitizeHeaderValue,
  sanitizeShortError,
  UUID_REGEX,
} from '../_shared/http.ts';

const OTP_COOLDOWN_MS = 45 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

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

export async function handleDeleteAccountRequest(
  req: Request,
  deps: DeleteAccountDeps = {}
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
  const emailConfig = resolveEmailProviderConfig(getRuntimeEnv);
  const otpPepper = getRuntimeEnv('ACCOUNT_DELETION_OTP_SECRET');

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey || !otpPepper) {
    return jsonResponse({ error: 'Server environment is not configured' }, 503, req);
  }

  const authHeader = req.headers.get('Authorization') || req.headers.get('authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse({ error: 'يجب تسجيل الدخول أولًا لإتمام حذف الحساب.' }, 401, req);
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
    return jsonResponse({ error: 'انتهت صلاحية الجلسة، سجّل دخولك مرة أخرى.' }, 401, req);
  }

  let body: {
    action?: string;
    otp?: string;
    acknowledged?: boolean;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400, req);
  }

  const action = String(body.action || '').trim().toLowerCase();
  if (action !== 'request_otp' && action !== 'confirm_delete') {
    return jsonResponse({ error: 'إجراء غير مدعوم.' }, 400, req);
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
    return jsonResponse({ error: 'تعذر التحقق من حالة الحساب حاليًا.' }, 500, req);
  }

  if ((profileRow as { deleted_at?: string | null } | null)?.deleted_at) {
    return jsonResponse({ error: 'هذا الحساب محذوف بالفعل.' }, 410, req);
  }

  const nowMs = (deps.nowMs ?? Date.now)();
  const nowIso = new Date(nowMs).toISOString();

  if (action === 'request_otp') {
    const targetEmail = sanitizeHeaderValue(user.email || '').toLowerCase();
    const emailConfirmedAt =
      typeof (user as { email_confirmed_at?: unknown }).email_confirmed_at === 'string'
        ? String((user as { email_confirmed_at?: string }).email_confirmed_at).trim()
        : '';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      return jsonResponse(
        { error: 'لا يوجد بريد إلكتروني موثق مرتبط بهذا الحساب لإرسال رمز التأكيد.' },
        400,
        req
      );
    }

    if (!emailConfirmedAt) {
      return jsonResponse(
        { error: 'يجب تأكيد بريدك الإلكتروني أولًا قبل طلب رمز حذف الحساب.' },
        400,
        req
      );
    }

    if (!emailConfig.configured) {
      return jsonResponse(
        {
          error:
            emailConfig.missingReason === 'missing_api_key'
              ? `خدمة إرسال رموز التحقق عبر البريد غير مفعّلة بعد على السيرفر (${emailConfig.missingEnvKey}).`
              : 'عنوان الإرسال الموثق غير مهيأ بعد على السيرفر (EMAIL_FROM).',
        },
        503,
        req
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
        429,
        req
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
        { error: 'تعذر تجهيز رمز التأكيد؛ تحقق من تطبيق مخطط P4 في قاعدة البيانات.' },
        503,
        req
      );
    }

    const displayName = sanitizeHeaderValue(
      (profileRow as { name?: string } | null)?.name || 'مستخدم Meow'
    );
    const emailHtml = `
          <div dir="rtl" style="font-family: Arial, sans-serif; line-height: 1.7; color: #2A2521; background: #FFF9E9; padding: 24px;">
            <div style="max-width: 520px; margin: 0 auto; background: #ffffff; border: 2px solid #FFE2C5; border-radius: 22px; padding: 24px;">
              <h2 style="margin: 0 0 10px; color: #D97706;">تأكيد حذف حساب Meow</h2>
              <p style="margin: 6px 0;">مرحبًا ${escapeHtml(displayName)}،</p>
              <p style="margin: 6px 0;">طلبتَ حذف حسابك نهائيًا من تطبيق Meow. استخدم رمز التحقق التالي لإتمام الحذف:</p>
              <div style="margin: 18px 0; padding: 14px; background: #FFF5EA; border: 2px dashed #E67E22; border-radius: 16px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #2A2521;" dir="ltr">${otpCode}</div>
              <p style="margin: 6px 0; font-size: 13px; color: #7C6E63;">صلاحية الرمز <strong>10 دقائق</strong> فقط. لا تشارك هذا الرمز مع أي شخص، وإذا لم تطلب حذف حسابك تجاهل هذه الرسالة فورًا.</p>
            </div>
          </div>
        `;
    const emailSubject = 'رمز تأكيد حذف حساب Meow نهائيًا';

    let sendRes: { ok: boolean; status: number; errorText?: string };
    try {
      sendRes = deps.sendEmail
        ? await deps.sendEmail({
            apiKey: emailConfig.apiKey,
            from: emailConfig.emailFrom,
            to: targetEmail,
            subject: emailSubject,
            html: emailHtml,
          })
        : await sendTransactionalEmail(emailConfig, {
            to: targetEmail,
            subject: emailSubject,
            html: emailHtml,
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
        if (
          typedExistingOtp?.otp_hash &&
          typedExistingOtp?.expires_at &&
          typedExistingOtp?.last_sent_at
        ) {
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
        502,
        req
      );
    }

    return jsonResponse(
      {
        ok: true,
        sent: true,
        maskedEmail: maskEmail(targetEmail),
        cooldownSeconds: Math.round(OTP_COOLDOWN_MS / 1000),
        expiresInMinutes: Math.round(OTP_TTL_MS / 60000),
      },
      200,
      req
    );
  }

  // action === 'confirm_delete'
  if (body.acknowledged !== true) {
    return jsonResponse({ error: 'يجب تأكيد الموافقة على حذف الحساب نهائيًا.' }, 400, req);
  }

  const submittedOtp = String(body.otp || '').trim();
  if (!/^\d{6}$/.test(submittedOtp)) {
    return jsonResponse({ error: 'أدخل رمز التأكيد المكون من 6 أرقام.' }, 400, req);
  }

  const { data: otpRow, error: otpFetchErr } = await adminClient
    .from('account_deletion_otps')
    .select('otp_hash, attempts, expires_at')
    .eq('user_id', user.id)
    .maybeSingle();

  if (otpFetchErr || !otpRow) {
    return jsonResponse({ error: 'اطلب رمز تأكيد جديد أولًا.' }, 400, req);
  }

  const typedOtpRow = otpRow as {
    otp_hash: string;
    attempts: number;
    expires_at: string;
  };

  if (Date.parse(typedOtpRow.expires_at) < nowMs) {
    await adminClient.from('account_deletion_otps').delete().eq('user_id', user.id);
    return jsonResponse({ error: 'انتهت صلاحية رمز التأكيد. اطلب رمزًا جديدًا.' }, 400, req);
  }

  if (typedOtpRow.attempts >= MAX_OTP_ATTEMPTS) {
    await adminClient.from('account_deletion_otps').delete().eq('user_id', user.id);
    return jsonResponse(
      { error: 'تم استنفاد عدد المحاولات المسموح. اطلب رمز تأكيد جديدًا.' },
      429,
      req
    );
  }

  const expectedHash = await hashOtp(submittedOtp, user.id, otpPepper);
  if (!constantTimeEqual(expectedHash, typedOtpRow.otp_hash)) {
    const attemptUpdateWithCompare = async (
      observedAttempts: number
    ): Promise<'locked' | 'updated' | 'raced' | 'legacy'> => {
      const nextAttempts = observedAttempts + 1;
      if (nextAttempts >= MAX_OTP_ATTEMPTS) {
        await adminClient.from('account_deletion_otps').delete().eq('user_id', user.id);
        return 'locked';
      }

      const eqAttempts = adminClient
        .from('account_deletion_otps')
        .update({ attempts: nextAttempts })
        .eq('user_id', user.id) as unknown as {
        eq?: (col: string, val: unknown) => {
          select?: (cols: string) => Promise<{ data: Array<Record<string, unknown>> | null; error: unknown }>;
        } & Promise<{ error: unknown }>;
      };

      if (typeof eqAttempts?.eq !== 'function') {
        await eqAttempts;
        return 'legacy';
      }

      const chained = eqAttempts.eq('attempts', observedAttempts);
      if (typeof chained?.select === 'function') {
        const { data: updatedRows, error: updateErr } = await chained.select('attempts');
        if (updateErr) return 'raced';
        if (!Array.isArray(updatedRows) || updatedRows.length === 0) return 'raced';
        return 'updated';
      }
      await chained;
      return 'legacy';
    };

    let currentObserved = typedOtpRow.attempts;
    let outcome = await attemptUpdateWithCompare(currentObserved);
    if (outcome === 'raced') {
      const { data: latestOtpRow } = await adminClient
        .from('account_deletion_otps')
        .select('otp_hash, attempts, expires_at')
        .eq('user_id', user.id)
        .maybeSingle();
      if (!latestOtpRow) {
        return jsonResponse({ error: 'اطلب رمز تأكيد جديد أولًا.' }, 400, req);
      }
      currentObserved = Number((latestOtpRow as { attempts?: number }).attempts ?? 0);
      if (currentObserved >= MAX_OTP_ATTEMPTS) {
        await adminClient.from('account_deletion_otps').delete().eq('user_id', user.id);
        return jsonResponse(
          { error: 'تم استنفاد عدد المحاولات المسموح. اطلب رمز تأكيد جديدًا.' },
          429,
          req
        );
      }
      outcome = await attemptUpdateWithCompare(currentObserved);
      if (outcome === 'raced') {
        return jsonResponse(
          { error: 'تم رصد محاولات متزامنة غير صالحة. انتظر لحظة أو اطلب رمزًا جديدًا.' },
          429,
          req
        );
      }
    }

    if (outcome === 'locked') {
      return jsonResponse(
        { error: 'رمز التأكيد غير صحيح وتم قفل الرمز الحالي. اطلب رمزًا جديدًا.' },
        429,
        req
      );
    }

    const remainingAttempts = Math.max(0, MAX_OTP_ATTEMPTS - (currentObserved + 1));
    return jsonResponse(
      {
        error: `رمز التأكيد غير صحيح. تبقى لك ${remainingAttempts} محاولات.`,
        remainingAttempts,
      },
      400,
      req
    );
  }

  // OTP verified -> consume it atomically BEFORE archiving so two concurrent confirm_delete
  // requests with the same OTP cannot both pass (only one caller can delete the matching row).
  const { data: consumedOtpRows, error: consumeOtpErr } = await adminClient
    .from('account_deletion_otps')
    .delete()
    .eq('user_id', user.id)
    .eq('otp_hash', expectedHash)
    .select('user_id');

  if (consumeOtpErr) {
    return jsonResponse(
      { error: 'تعذر تأكيد استهلاك رمز التحقق حاليًا. أعد المحاولة بعد قليل.' },
      503,
      req
    );
  }
  if (!Array.isArray(consumedOtpRows) || consumedOtpRows.length !== 1) {
    return jsonResponse(
      { error: 'تم استخدام رمز التأكيد بالفعل أو لم يعد صالحًا. اطلب رمزًا جديدًا.' },
      400,
      req
    );
  }

  // Archive PII & pets atomically via RPC, clean up storage safely, then delete auth.users
  const { error: archiveErr } = await adminClient.rpc('execute_user_account_archive', {
    p_user_id: user.id,
  });

  if (archiveErr) {
    return jsonResponse(
      {
        error: `تعذر إتمام أرشفة بيانات الحساب؛ تم استهلاك رمز التأكيد، اطلب رمز تأكيد جديدًا لإعادة المحاولة. (${sanitizeShortError(
          archiveErr.message
        )})`,
        otpConsumed: true,
      },
      503,
      req
    );
  }

  await cleanupUserStorageObjects(adminClient, user.id);

  const deleteAuthRes = await deleteAuthUserWithRetry(adminClient, user.id);
  if (!deleteAuthRes.ok) {
    return jsonResponse(
      {
        error: `تم مسح بيانات الحساب لكن تعذر إزالة سجل المصادقة: ${sanitizeShortError(
          deleteAuthRes.errorMessage
        )}`,
        archived: true,
        authDeleted: false,
        authDisabled: Boolean(deleteAuthRes.bannedFallbackApplied),
      },
      502,
      req
    );
  }

  return jsonResponse(
    {
      ok: true,
      deleted: true,
      userId: user.id,
    },
    200,
    req
  );
}

const denoGlobal = getDenoGlobal();
if (denoGlobal && typeof denoGlobal.serve === 'function') {
  denoGlobal.serve((req) => handleDeleteAccountRequest(req));
}
