import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient.ts';
import { isValidUuid } from '../utils/uuid.ts';

export interface AccountDeletionOtpRequestResult {
  success: boolean;
  maskedEmail?: string;
  cooldownSeconds?: number;
  retryAfterSeconds?: number;
  errorMessage?: string;
}

export interface AccountDeletionConfirmResult {
  success: boolean;
  remainingAttempts?: number;
  errorMessage?: string;
}

export interface AdminModerationUserItem {
  id: string;
  role: string;
  name: string;
  city: string;
  email: string;
  phone: string;
  petsCount: number;
  createdAt: string;
}

export interface AdminModerationPetItem {
  id: string;
  ownerId: string;
  ownerName: string;
  name: string;
  species: string;
  breed: string;
  status: string;
  adoptionType: string | null;
  photo: string;
  createdAt: string;
}

export interface AdminModerationOverviewResult {
  success: boolean;
  callerRole?: string;
  users: AdminModerationUserItem[];
  pets: AdminModerationPetItem[];
  errorMessage?: string;
}

export interface AdminModerationActionResult {
  success: boolean;
  errorMessage?: string;
}

async function extractEdgeFunctionErrorDetails(
  error: unknown,
  fallbackMessage: string
): Promise<{
  message: string;
  status: number;
  retryAfterSeconds?: number;
  remainingAttempts?: number;
}> {
  const errObj = error as {
    message?: unknown;
    status?: unknown;
    context?: { status?: unknown; json?: () => Promise<unknown> };
  } | null;

  const status = Number(errObj?.context?.status ?? errObj?.status ?? 0) || 0;
  let parsedBody: Record<string, unknown> | null = null;

  if (errObj?.context && typeof errObj.context.json === 'function') {
    try {
      const jsonVal = await errObj.context.json();
      if (jsonVal && typeof jsonVal === 'object') {
        parsedBody = jsonVal as Record<string, unknown>;
      }
    } catch {
      // Response body already consumed or non-JSON
    }
  }

  const serverMsg =
    parsedBody && typeof parsedBody.error === 'string' && parsedBody.error.trim()
      ? parsedBody.error.trim()
      : '';
  const retryAfterSeconds =
    parsedBody && typeof parsedBody.retryAfterSeconds === 'number'
      ? parsedBody.retryAfterSeconds
      : undefined;
  const remainingAttempts =
    parsedBody && typeof parsedBody.remainingAttempts === 'number'
      ? parsedBody.remainingAttempts
      : undefined;

  if (serverMsg) {
    return {
      message: serverMsg,
      status,
      retryAfterSeconds,
      remainingAttempts,
    };
  }

  const rawMsg = String(errObj?.message || '').toLowerCase();
  if (
    rawMsg.includes('failed to fetch') ||
    rawMsg.includes('failed to send a request to the edge function') ||
    rawMsg.includes('network')
  ) {
    return {
      message:
        'تعذر الوصول إلى خدمة الخادم حاليًا (مشكلة اتصال أو حظر CORS/النطاق المسموح). تأكد من الاتصال وإعدادات ALLOWED_ORIGINS ثم أعد المحاولة.',
      status,
    };
  }

  if (status === 401) {
    return { message: 'انتهت صلاحية الجلسة، سجّل دخولك مرة أخرى.', status };
  }
  if (status === 403) {
    return {
      message: rawMsg.includes('origin')
        ? 'تم رفض الطلب بسبب إعدادات النطاق المسموح (ALLOWED_ORIGINS) على السيرفر.'
        : 'غير مصرح لك بتنفيذ هذا الإجراء.',
      status,
    };
  }
  if (status === 404 || status === 503) {
    return {
      message: 'الخدمة غير مفعّلة بالكامل على السيرفر بعد. راجع إعداد Edge Functions والتحديثات.',
      status,
    };
  }

  return { message: fallbackMessage, status };
}

export async function requestAccountDeletionOtpInSupabase(): Promise<AccountDeletionOtpRequestResult> {
  if (!isSupabaseConfigured()) {
    return { success: false, errorMessage: 'خدمة حذف الحساب غير متاحة في وضع المعاينة.' };
  }

  const client = getSupabaseClient();
  if (!client || typeof client.functions?.invoke !== 'function') {
    return { success: false, errorMessage: 'تعذر الاتصال بخدمة التحقق حاليًا.' };
  }

  try {
    const fnRes = await client.functions.invoke('delete-account', {
      body: { action: 'request_otp' },
    });

    const data = fnRes.data as {
      ok?: boolean;
      maskedEmail?: string;
      cooldownSeconds?: number;
      error?: string;
    } | null;

    if (fnRes.error || data?.ok !== true) {
      if (data?.error) {
        return { success: false, errorMessage: data.error };
      }
      const details = await extractEdgeFunctionErrorDetails(
        fnRes.error,
        'تعذر إرسال رمز تأكيد الحذف عبر البريد الإلكتروني.'
      );
      return {
        success: false,
        retryAfterSeconds: details.retryAfterSeconds,
        errorMessage: details.message,
      };
    }

    return {
      success: true,
      maskedEmail: data.maskedEmail,
      cooldownSeconds: data.cooldownSeconds ?? 45,
    };
  } catch (err) {
    const details = await extractEdgeFunctionErrorDetails(
      err,
      'تعذر إرسال رمز تأكيد الحذف عبر البريد الإلكتروني.'
    );
    return {
      success: false,
      retryAfterSeconds: details.retryAfterSeconds,
      errorMessage: details.message,
    };
  }
}

export async function confirmAccountDeletionOtpInSupabase(params: {
  otp: string;
  acknowledged: boolean;
}): Promise<AccountDeletionConfirmResult> {
  const cleanOtp = (params.otp || '').trim();
  if (!/^\d{6}$/.test(cleanOtp)) {
    return { success: false, errorMessage: 'أدخل رمز التأكيد المكون من 6 أرقام.' };
  }
  if (!params.acknowledged) {
    return { success: false, errorMessage: 'يجب تحديد مربع تأكيد حذف الحساب نهائيًا.' };
  }
  if (!isSupabaseConfigured()) {
    return { success: false, errorMessage: 'خدمة حذف الحساب غير متاحة في وضع المعاينة.' };
  }

  const client = getSupabaseClient();
  if (!client || typeof client.functions?.invoke !== 'function') {
    return { success: false, errorMessage: 'تعذر الاتصال بخدمة حذف الحساب حاليًا.' };
  }

  try {
    const fnRes = await client.functions.invoke('delete-account', {
      body: {
        action: 'confirm_delete',
        otp: cleanOtp,
        acknowledged: true,
      },
    });

    const data = fnRes.data as { ok?: boolean; error?: string } | null;
    if (fnRes.error || data?.ok !== true) {
      if (data?.error) {
        return { success: false, errorMessage: data.error };
      }
      const details = await extractEdgeFunctionErrorDetails(
        fnRes.error,
        'تعذر إتمام حذف الحساب. تأكد من صحة الرمز وحاول مرة أخرى.'
      );
      return {
        success: false,
        remainingAttempts: details.remainingAttempts,
        errorMessage: details.message,
      };
    }

    return { success: true };
  } catch (err) {
    const details = await extractEdgeFunctionErrorDetails(
      err,
      'تعذر إتمام حذف الحساب حاليًا.'
    );
    return {
      success: false,
      remainingAttempts: details.remainingAttempts,
      errorMessage: details.message,
    };
  }
}

export async function fetchAdminModerationOverviewInSupabase(
  query = ''
): Promise<AdminModerationOverviewResult> {
  if (!isSupabaseConfigured()) {
    return {
      success: false,
      users: [],
      pets: [],
      errorMessage: 'لوحة الإدارة تتطلب اتصالًا فعليًا بقاعدة البيانات.',
    };
  }

  const client = getSupabaseClient();
  if (!client || typeof client.functions?.invoke !== 'function') {
    return {
      success: false,
      users: [],
      pets: [],
      errorMessage: 'خدمة الإدارة غير متوفرة حاليًا.',
    };
  }

  try {
    const fnRes = await client.functions.invoke('admin-moderation', {
      body: {
        action: 'list_overview',
        query: (query || '').trim().slice(0, 80),
      },
    });

    const data = fnRes.data as {
      ok?: boolean;
      callerRole?: string;
      users?: AdminModerationUserItem[];
      pets?: AdminModerationPetItem[];
      error?: string;
    } | null;

    if (fnRes.error || data?.ok !== true) {
      if (data?.error) {
        return { success: false, users: [], pets: [], errorMessage: data.error };
      }
      const details = await extractEdgeFunctionErrorDetails(
        fnRes.error,
        'تعذر تحميل بيانات لوحة الإدارة.'
      );
      return { success: false, users: [], pets: [], errorMessage: details.message };
    }

    return {
      success: true,
      callerRole: data.callerRole,
      users: Array.isArray(data.users) ? data.users : [],
      pets: Array.isArray(data.pets) ? data.pets : [],
    };
  } catch (err) {
    const details = await extractEdgeFunctionErrorDetails(
      err,
      'تعذر تحميل بيانات لوحة الإدارة.'
    );
    return { success: false, users: [], pets: [], errorMessage: details.message };
  }
}

export async function adminDeletePetInSupabase(params: {
  petId: string;
  reason?: string;
}): Promise<AdminModerationActionResult> {
  if (!isValidUuid(params.petId)) {
    return { success: false, errorMessage: 'معرّف ملف الحيوان غير صالح.' };
  }
  if (!isSupabaseConfigured()) {
    return { success: false, errorMessage: 'هذه العملية تتطلب اتصالًا بالسيرفر.' };
  }
  const client = getSupabaseClient();
  if (!client || typeof client.functions?.invoke !== 'function') {
    return { success: false, errorMessage: 'خدمة الإدارة غير متوفرة حاليًا.' };
  }

  try {
    const fnRes = await client.functions.invoke('admin-moderation', {
      body: {
        action: 'delete_pet',
        petId: params.petId,
        reason: (params.reason || '').trim().slice(0, 200),
      },
    });

    const data = fnRes.data as { ok?: boolean; error?: string } | null;
    if (fnRes.error || data?.ok !== true) {
      if (data?.error) {
        return { success: false, errorMessage: data.error };
      }
      const details = await extractEdgeFunctionErrorDetails(
        fnRes.error,
        'تعذر حذف ملف الحيوان.'
      );
      return { success: false, errorMessage: details.message };
    }

    return { success: true };
  } catch (err) {
    const details = await extractEdgeFunctionErrorDetails(err, 'تعذر حذف ملف الحيوان.');
    return { success: false, errorMessage: details.message };
  }
}

export async function adminDeleteUserInSupabase(params: {
  targetUserId: string;
  reason?: string;
}): Promise<AdminModerationActionResult> {
  if (!isValidUuid(params.targetUserId)) {
    return { success: false, errorMessage: 'معرّف الحساب غير صالح.' };
  }
  if (!isSupabaseConfigured()) {
    return { success: false, errorMessage: 'هذه العملية تتطلب اتصالًا بالسيرفر.' };
  }
  const client = getSupabaseClient();
  if (!client || typeof client.functions?.invoke !== 'function') {
    return { success: false, errorMessage: 'خدمة الإدارة غير متوفرة حاليًا.' };
  }

  try {
    const fnRes = await client.functions.invoke('admin-moderation', {
      body: {
        action: 'delete_user',
        targetUserId: params.targetUserId,
        reason: (params.reason || '').trim().slice(0, 200),
      },
    });

    const data = fnRes.data as { ok?: boolean; error?: string } | null;
    if (fnRes.error || data?.ok !== true) {
      if (data?.error) {
        return { success: false, errorMessage: data.error };
      }
      const details = await extractEdgeFunctionErrorDetails(
        fnRes.error,
        'تعذر حذف حساب المستخدم.'
      );
      return { success: false, errorMessage: details.message };
    }

    return { success: true };
  } catch (err) {
    const details = await extractEdgeFunctionErrorDetails(err, 'تعذر حذف حساب المستخدم.');
    return { success: false, errorMessage: details.message };
  }
}
