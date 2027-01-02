// ============================================================================
// Meow Edge Function: notify-apk-release
// Dispatches FCM HTTP v1 notifications to active Android devices when a new
// signed APK release is explicitly published (requires service_role or valid
// x-webhook-secret header; never callable by end-user JWTs).
// Zero schema/SQL changes required: reads active tokens from public.user_push_tokens.
// ============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import {
  constantTimeEqual,
  getDenoGlobal,
  getRuntimeEnv,
  jsonResponse as baseJsonResponse,
  sanitizeShortError,
} from '../_shared/http.ts';

const SHA256_REGEX = /^[0-9a-f]{64}$/i;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_TOKENS_PER_INVOCATION = 500;

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return baseJsonResponse(body, status, undefined, { includeCors: false });
}

interface FirebaseServiceAccountConfig {
  projectId: string;
  clientEmail: string;
  privateKeyPem: string;
}

function loadFirebaseServiceAccount(): FirebaseServiceAccountConfig | null {
  const rawJson = getRuntimeEnv('FIREBASE_SERVICE_ACCOUNT_JSON');
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as {
        project_id?: string;
        client_email?: string;
        private_key?: string;
      };
      if (parsed.project_id && parsed.client_email && parsed.private_key) {
        return {
          projectId: parsed.project_id.trim(),
          clientEmail: parsed.client_email.trim(),
          privateKeyPem: parsed.private_key.replace(/\\n/g, '\n'),
        };
      }
    } catch {
      return null;
    }
  }
  const projectId = getRuntimeEnv('FIREBASE_PROJECT_ID');
  const clientEmail = getRuntimeEnv('FIREBASE_CLIENT_EMAIL');
  const privateKey = getRuntimeEnv('FIREBASE_PRIVATE_KEY');
  if (projectId && clientEmail && privateKey) {
    return {
      projectId,
      clientEmail,
      privateKeyPem: privateKey.replace(/\\n/g, '\n'),
    };
  }
  return null;
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function pemToPkcs8ArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getFcmAccessToken(sa: FirebaseServiceAccountConfig): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${header}.${claimSet}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8ArrayBuffer(sa.privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput)
  );
  const assertion = `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
  const res = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`,
  });
  if (!res.ok) {
    throw new Error(`FCM OAuth token exchange failed (${res.status}).`);
  }
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) {
    throw new Error('FCM OAuth response missing access_token.');
  }
  return json.access_token;
}

export function validateReleaseNotificationBody(raw: unknown): {
  ok: true;
  payload: {
    version: string;
    buildNumber: number;
    mandatory: boolean;
    title: string;
    body: string;
    url: string;
    sha256: string;
  };
} | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const version = String(obj.version || '').trim();
  const buildNumber = Number(obj.buildNumber || 0);
  const mandatory = Boolean(obj.mandatory);
  const url = String(obj.url || '').trim();
  const sha256 = String(obj.sha256 || '').trim().toLowerCase();
  const title = String(obj.title || `تحديث Meow v${version} متاح الآن`).trim().slice(0, 100);
  const body = String(
    obj.body || 'نسخة رسمية جديدة بتحسينات مهمة في الأداء والأمان.'
  )
    .trim()
    .slice(0, 180);

  if (!version || !/^\d+\.\d+\.\d+/.test(version)) {
    return { ok: false, error: 'Invalid version format.' };
  }
  if (!Number.isInteger(buildNumber) || buildNumber <= 0) {
    return { ok: false, error: 'Invalid buildNumber.' };
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return { ok: false, error: 'url must be a valid HTTPS URL.' };
  }
  if (parsedUrl.protocol !== 'https:') {
    return { ok: false, error: 'url must use https://.' };
  }
  if (parsedUrl.username || parsedUrl.password) {
    return { ok: false, error: 'url must not include embedded credentials.' };
  }
  if (!SHA256_REGEX.test(sha256)) {
    return { ok: false, error: 'sha256 must be a valid 64-char hex checksum.' };
  }

  return {
    ok: true,
    payload: {
      version,
      buildNumber,
      mandatory,
      title,
      body,
      url: parsedUrl.toString(),
      sha256,
    },
  };
}

function isAuthorized(req: Request): boolean {
  const serviceRoleKey = getRuntimeEnv('SUPABASE_SERVICE_ROLE_KEY');
  const webhookSecret = getRuntimeEnv('PUSH_WEBHOOK_SECRET');
  const authHeader = (req.headers.get('authorization') || '').trim();
  const providedWebhook = (req.headers.get('x-webhook-secret') || '').trim();

  if (serviceRoleKey && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && constantTimeEqual(token, serviceRoleKey)) {
      return true;
    }
  }
  if (webhookSecret && providedWebhook && constantTimeEqual(providedWebhook, webhookSecret)) {
    return true;
  }
  return false;
}

export async function handleNotifyApkRelease(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }
  if (!isAuthorized(req)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let parsedBody: unknown;
  try {
    parsedBody = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const validation = validateReleaseNotificationBody(parsedBody);
  if (!validation.ok) {
    return jsonResponse({ error: validation.error }, 400);
  }

  const supabaseUrl = getRuntimeEnv('SUPABASE_URL');
  const serviceRoleKey = getRuntimeEnv('SUPABASE_SERVICE_ROLE_KEY');
  const sa = loadFirebaseServiceAccount();
  if (!supabaseUrl || !serviceRoleKey || !sa) {
    return jsonResponse({ error: 'Release push backend is not fully configured.' }, 503);
  }

  try {
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: tokenRows, error: tokenErr } = await admin
      .from('user_push_tokens')
      .select('token')
      .eq('is_active', true)
      .eq('platform', 'android')
      .limit(MAX_TOKENS_PER_INVOCATION);

    if (tokenErr) {
      return jsonResponse({ error: sanitizeShortError(tokenErr.message) }, 500);
    }

    const tokens: string[] = Array.from(
      new Set(
        (tokenRows || [])
          .map((row: { token?: unknown }) => (typeof row.token === 'string' ? row.token.trim() : ''))
          .filter((token: string): token is string => token.length > 0)
      )
    );

    if (tokens.length === 0) {
      return jsonResponse({ ok: true, sent: 0, total: 0, version: validation.payload.version });
    }

    const accessToken = await getFcmAccessToken(sa);
    const fcmUrl = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/messages:send`;

    let sent = 0;
    const staleTokens: string[] = [];

    for (const token of tokens) {
      const res = await fetchWithTimeout(fcmUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token,
            notification: {
              title: validation.payload.title,
              body: validation.payload.body,
            },
            data: {
              eventType: 'apk_release_available',
              version: validation.payload.version,
              buildNumber: String(validation.payload.buildNumber),
              mandatory: validation.payload.mandatory ? 'true' : 'false',
              url: validation.payload.url,
              sha256: validation.payload.sha256,
            },
            android: {
              priority: 'normal',
              notification: {
                channel_id: 'meow_notifications',
              },
            },
          },
        }),
      });

      if (res.ok) {
        sent += 1;
      } else if (res.status === 404) {
        staleTokens.push(token);
      } else {
        try {
          const errText = await res.text();
          if (/UNREGISTERED|SENDER_ID_MISMATCH/i.test(errText)) {
            staleTokens.push(token);
          }
        } catch {
          // Non-fatal
        }
      }
    }

    if (staleTokens.length > 0) {
      const { error: staleErr } = await admin
        .from('user_push_tokens')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .in('token', staleTokens);
      if (staleErr) {
        console.warn('[Meow Release Push] Failed to deactivate stale tokens:', staleTokens.length);
      }
    }

    console.log('[Meow Release Push]', {
      version: validation.payload.version,
      sent,
      total: tokens.length,
      deactivated: staleTokens.length,
    });

    return jsonResponse({
      ok: true,
      version: validation.payload.version,
      sent,
      total: tokens.length,
      deactivated: staleTokens.length,
    });
  } catch (err) {
    return jsonResponse({ error: sanitizeShortError(err) }, 500);
  }
}

const denoRuntime = getDenoGlobal();
if (denoRuntime && typeof denoRuntime.serve === 'function') {
  denoRuntime.serve(handleNotifyApkRelease);
}
