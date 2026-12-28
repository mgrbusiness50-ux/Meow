import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  EXPECTED_SUPABASE_PROJECT_REF,
  extractSupabaseProjectRef,
  normalizeSupabaseUrl,
  validateSupabaseProjectConfig,
} from '../config/supabaseProject.ts';

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export type SupabaseConnectionErrorCategory =
  | 'unconfigured'
  | 'client_init'
  | 'api_key'
  | 'endpoint'
  | 'project_mismatch'
  | 'server'
  | 'tls'
  | 'timeout'
  | 'network'
  | 'unknown';

export interface SupabaseConnectionResult {
  ok: boolean;
  configured: boolean;
  hasSession?: boolean;
  reachable?: boolean;
  httpStatus?: number | null;
  projectRef?: string | null;
  expectedProjectRef?: string;
  errorCategory?: SupabaseConnectionErrorCategory;
  message: string;
}

let cachedSupabaseClient: SupabaseClient | null = null;
let cachedConfigSignature: string | null = null;

function readEnvString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function getSupabaseConfig(): SupabaseConfig {
  const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : undefined;
  return {
    url: normalizeSupabaseUrl(env?.VITE_SUPABASE_URL),
    anonKey: readEnvString(env?.VITE_SUPABASE_ANON_KEY),
  };
}

export function isSupabaseConfigured(): boolean {
  const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : undefined;
  const rawUrl = readEnvString(env?.VITE_SUPABASE_URL);
  const rawAnonKey = readEnvString(env?.VITE_SUPABASE_ANON_KEY);
  const validation = validateSupabaseProjectConfig({
    url: rawUrl,
    anonKey: rawAnonKey,
    requireHttps: false,
    allowPlaceholder: false,
  });
  return validation.ok;
}

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) {
    return null;
  }

  const { url, anonKey } = getSupabaseConfig();
  const signature = `${url}::${anonKey}`;

  if (!cachedSupabaseClient || cachedConfigSignature !== signature) {
    cachedSupabaseClient = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
        storageKey: 'meow_supabase_auth_v1',
      },
    });
    cachedConfigSignature = signature;
  }

  return cachedSupabaseClient;
}

function classifyProbeError(err: unknown): {
  category: SupabaseConnectionErrorCategory;
  message: string;
} {
  const name = err instanceof Error ? err.name.toLowerCase() : '';
  const rawMessage = (err instanceof Error ? err.message : String(err || '')).toLowerCase();

  if (name === 'aborterror' || rawMessage.includes('timeout') || rawMessage.includes('timed out')) {
    return {
      category: 'timeout',
      message: 'انتهت مهلة الاتصال بخادم المصادقة في Supabase.',
    };
  }
  if (
    rawMessage.includes('ssl') ||
    rawMessage.includes('tls') ||
    rawMessage.includes('certificate') ||
    rawMessage.includes('err_cert')
  ) {
    return {
      category: 'tls',
      message: 'تعذر التحقق من شهادة الأمان (TLS/SSL) لخادم Supabase.',
    };
  }
  if (
    rawMessage.includes('failed to fetch') ||
    rawMessage.includes('fetch failed') ||
    rawMessage.includes('network') ||
    rawMessage.includes('enotfound') ||
    rawMessage.includes('econnrefused') ||
    rawMessage.includes('econnreset')
  ) {
    return {
      category: 'network',
      message: 'تعذر الوصول إلى خادم المصادقة في Supabase عبر الشبكة.',
    };
  }
  return {
    category: 'unknown',
    message: 'حدث خطأ غير متوقع أثناء اختبار اتصال Supabase.',
  };
}

export async function testSupabaseConnection(options?: {
  timeoutMs?: number;
}): Promise<SupabaseConnectionResult> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      configured: false,
      reachable: false,
      httpStatus: null,
      projectRef: null,
      expectedProjectRef: EXPECTED_SUPABASE_PROJECT_REF,
      errorCategory: 'unconfigured',
      message: 'إعدادات Supabase غير مضبوطة بعد (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).',
    };
  }

  const { url, anonKey } = getSupabaseConfig();
  const projectRef = extractSupabaseProjectRef(url);
  const client = getSupabaseClient();
  if (!client || !url || !anonKey) {
    return {
      ok: false,
      configured: false,
      reachable: false,
      httpStatus: null,
      projectRef,
      expectedProjectRef: EXPECTED_SUPABASE_PROJECT_REF,
      errorCategory: 'client_init',
      message: 'تعذر إنشاء عميل Supabase.',
    };
  }

  const timeoutMs =
    typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : 6000;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const response = await fetch(`${url}/auth/v1/health`, {
      method: 'GET',
      headers: {
        apikey: anonKey,
      },
      ...(controller ? { signal: controller.signal } : {}),
    });

    const httpStatus = response.status;
    const headerProjectRef = (response.headers?.get?.('sb-project-ref') || '').trim().toLowerCase() || null;
    const observedRef = headerProjectRef || projectRef;

    if (headerProjectRef && headerProjectRef !== EXPECTED_SUPABASE_PROJECT_REF) {
      const result: SupabaseConnectionResult = {
        ok: false,
        configured: true,
        reachable: true,
        httpStatus,
        projectRef: observedRef,
        expectedProjectRef: EXPECTED_SUPABASE_PROJECT_REF,
        errorCategory: 'project_mismatch',
        message: 'الخادم المتصل لا يطابق مشروع Supabase المعتمد للتطبيق.',
      };
      console.warn('[Meow Supabase Probe]', {
        category: result.errorCategory,
        httpStatus,
        projectRef: observedRef,
        expectedProjectRef: EXPECTED_SUPABASE_PROJECT_REF,
      });
      return result;
    }

    if (httpStatus === 401 || httpStatus === 403) {
      const result: SupabaseConnectionResult = {
        ok: false,
        configured: true,
        reachable: true,
        httpStatus,
        projectRef: observedRef,
        expectedProjectRef: EXPECTED_SUPABASE_PROJECT_REF,
        errorCategory: 'api_key',
        message: 'خادم المصادقة متاح لكن مفتاح API مرفوض أو غير صالح.',
      };
      console.warn('[Meow Supabase Probe]', {
        category: result.errorCategory,
        httpStatus,
        projectRef: observedRef,
      });
      return result;
    }

    if (httpStatus === 404) {
      const result: SupabaseConnectionResult = {
        ok: false,
        configured: true,
        reachable: true,
        httpStatus,
        projectRef: observedRef,
        expectedProjectRef: EXPECTED_SUPABASE_PROJECT_REF,
        errorCategory: 'endpoint',
        message: 'مسار خادم المصادقة غير موجود في العنوان المضبوط.',
      };
      console.warn('[Meow Supabase Probe]', {
        category: result.errorCategory,
        httpStatus,
        projectRef: observedRef,
      });
      return result;
    }

    if (httpStatus >= 500) {
      const result: SupabaseConnectionResult = {
        ok: false,
        configured: true,
        reachable: true,
        httpStatus,
        projectRef: observedRef,
        expectedProjectRef: EXPECTED_SUPABASE_PROJECT_REF,
        errorCategory: 'server',
        message: 'خادم المصادقة في Supabase غير متاح مؤقتًا.',
      };
      console.warn('[Meow Supabase Probe]', {
        category: result.errorCategory,
        httpStatus,
        projectRef: observedRef,
      });
      return result;
    }

    if (!response.ok) {
      const result: SupabaseConnectionResult = {
        ok: false,
        configured: true,
        reachable: true,
        httpStatus,
        projectRef: observedRef,
        expectedProjectRef: EXPECTED_SUPABASE_PROJECT_REF,
        errorCategory: 'unknown',
        message: `أعاد خادم المصادقة حالة غير متوقعة (${httpStatus}).`,
      };
      console.warn('[Meow Supabase Probe]', {
        category: result.errorCategory,
        httpStatus,
        projectRef: observedRef,
      });
      return result;
    }

    const { data, error } = await client.auth.getSession();
    if (error) {
      return {
        ok: false,
        configured: true,
        reachable: true,
        httpStatus,
        projectRef: observedRef,
        expectedProjectRef: EXPECTED_SUPABASE_PROJECT_REF,
        errorCategory: 'unknown',
        message: `تعذر التحقق من الجلسة المحلية بعد الاتصال بخادم Supabase: ${error.message}`,
      };
    }

    return {
      ok: true,
      configured: true,
      reachable: true,
      httpStatus,
      projectRef: observedRef,
      expectedProjectRef: EXPECTED_SUPABASE_PROJECT_REF,
      hasSession: Boolean(data.session),
      message: 'عميل Supabase مهيأ وخادم المصادقة متاح ويستجيب بنجاح.',
    };
  } catch (err) {
    const classified = classifyProbeError(err);
    console.warn('[Meow Supabase Probe]', {
      category: classified.category,
      httpStatus: null,
      projectRef,
    });
    return {
      ok: false,
      configured: true,
      reachable: false,
      httpStatus: null,
      projectRef,
      expectedProjectRef: EXPECTED_SUPABASE_PROJECT_REF,
      errorCategory: classified.category,
      message: classified.message,
    };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}
