// ============================================================================
// Meow Edge Function: send-push-notification
// Dispatches real external Android Push Notifications via Firebase Cloud
// Messaging (FCM HTTP v1 API) when triggered by Supabase Database Webhooks
// on public.push_notification_outbox / public.notifications / public.messages /
// public.contact_requests or service_role backend invocation.
//
// Security Guarantees:
// - Accepts ONLY service_role bearer tokens OR valid x-webhook-secret header
//   (client user JWTs are rejected so callers cannot spoof pushes).
// - Excludes the message/request sender so a user never receives their own push.
// - Checks profiles.notifications_enabled and conversation_user_state.is_muted.
// - Automatically deactivates UNREGISTERED / invalid FCM device tokens.
// - Uses collapse_key + dedupe_key to avoid duplicate notifications.
//
// Required Supabase Edge Function Secrets (DO NOT commit real values):
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   FIREBASE_SERVICE_ACCOUNT_JSON  (or FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY)
//   PUSH_WEBHOOK_SECRET            (recommended when called via Supabase Database Webhook)
// ============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_PUSH_EVENT_TYPES = new Set([
  'new_message',
  'contact_request',
  'mating_approved',
  'adoption_approved',
]);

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

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function sanitizeShortError(value: unknown): string {
  return String(value ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 240);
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
  for (let i = 0; i < bytes.length; i++) {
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
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function mintFcmOAuthToken(sa: FirebaseServiceAccountConfig): Promise<string> {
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
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }).toString(),
  });

  if (!tokenRes.ok) {
    const errTxt = await tokenRes.text().catch(() => '');
    throw new Error(`FCM OAuth token failed (${tokenRes.status}): ${sanitizeShortError(errTxt)}`);
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    throw new Error('FCM OAuth response missing access_token');
  }
  return tokenData.access_token;
}

export interface NormalizedPushJob {
  outboxId?: string;
  notificationId?: string;
  recipientUserId: string;
  senderUserId?: string;
  eventType: string;
  title: string;
  body: string;
  targetTab: string;
  targetSubTab?: string;
  targetConversationId?: string;
  targetRequestId?: string;
  targetPetId?: string;
  dedupeKey?: string;
}

function asTrimmedStr(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const t = val.trim();
  return t ? t : undefined;
}

export function normalizeIncomingPushPayload(
  rawBody: Record<string, unknown>
): NormalizedPushJob | null {
  const table = asTrimmedStr(rawBody.table);
  const record =
    rawBody.record && typeof rawBody.record === 'object'
      ? (rawBody.record as Record<string, unknown>)
      : rawBody;

  if (table === 'push_notification_outbox' || record.recipient_user_id) {
    const recipientUserId = asTrimmedStr(record.recipient_user_id);
    const eventType = asTrimmedStr(record.event_type);
    const title = asTrimmedStr(record.title);
    const body = asTrimmedStr(record.body);
    if (!recipientUserId || !eventType || !title || !body) return null;
    return {
      outboxId: asTrimmedStr(record.id),
      notificationId: asTrimmedStr(record.notification_id),
      recipientUserId,
      senderUserId: asTrimmedStr(record.sender_user_id),
      eventType,
      title,
      body,
      targetTab: asTrimmedStr(record.target_tab) || 'chat',
      targetSubTab: asTrimmedStr(record.target_sub_tab),
      targetConversationId: asTrimmedStr(record.target_conversation_id),
      targetRequestId: asTrimmedStr(record.target_request_id),
      targetPetId: asTrimmedStr(record.target_pet_id),
      dedupeKey: asTrimmedStr(record.dedupe_key),
    };
  }

  // notifications webhook or direct notification payload
  const recipientUserId =
    asTrimmedStr(record.user_id) || asTrimmedStr(record.recipientUserId);
  const eventType = asTrimmedStr(record.type) || asTrimmedStr(record.eventType);
  const title = asTrimmedStr(record.title);
  const body = asTrimmedStr(record.body);
  if (!recipientUserId || !eventType || !title || !body) return null;

  return {
    notificationId: asTrimmedStr(record.id) || asTrimmedStr(record.notificationId),
    recipientUserId,
    senderUserId: asTrimmedStr(record.senderId) || asTrimmedStr(record.sender_id),
    eventType,
    title,
    body,
    targetTab: asTrimmedStr(record.target_tab) || asTrimmedStr(record.targetTab) || 'chat',
    targetSubTab: asTrimmedStr(record.target_sub_tab) || asTrimmedStr(record.targetSubTab),
    targetConversationId:
      asTrimmedStr(record.target_conversation_id) ||
      asTrimmedStr(record.targetConversationId),
    targetRequestId:
      asTrimmedStr(record.target_request_id) || asTrimmedStr(record.targetRequestId),
    targetPetId: asTrimmedStr(record.target_pet_id) || asTrimmedStr(record.targetPetId),
    dedupeKey: asTrimmedStr(record.dedupe_key) || asTrimmedStr(record.dedupeKey),
  };
}

export interface PushDispatchDeps {
  createAdminClient?: (url: string, serviceRoleKey: string) => ReturnType<typeof createClient>;
  mintAccessToken?: (sa: FirebaseServiceAccountConfig) => Promise<string>;
  sendFcmMessage?: (params: {
    projectId: string;
    accessToken: string;
    payload: Record<string, unknown>;
  }) => Promise<{ ok: boolean; status: number; errorCode?: string; errorMessage?: string }>;
}

async function defaultSendFcmMessage(params: {
  projectId: string;
  accessToken: string;
  payload: Record<string, unknown>;
}): Promise<{ ok: boolean; status: number; errorCode?: string; errorMessage?: string }> {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
    params.projectId
  )}/messages:send`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify(params.payload),
  });

  if (res.ok) {
    return { ok: true, status: res.status };
  }

  let errorCode = '';
  let errorMessage = '';
  try {
    const errJson = (await res.json()) as {
      error?: {
        status?: string;
        message?: string;
        details?: Array<{ errorCode?: string }>;
      };
    };
    errorCode =
      errJson?.error?.details?.find((d) => d.errorCode)?.errorCode ||
      errJson?.error?.status ||
      '';
    errorMessage = errJson?.error?.message || '';
  } catch {
    errorMessage = `FCM HTTP ${res.status}`;
  }

  return {
    ok: false,
    status: res.status,
    errorCode: errorCode || undefined,
    errorMessage: sanitizeShortError(errorMessage || `FCM HTTP ${res.status}`),
  };
}

export async function handlePushNotificationRequest(
  req: Request,
  deps: PushDispatchDeps = {}
): Promise<Response> {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = getRuntimeEnv('SUPABASE_URL');
  const serviceRoleKey = getRuntimeEnv('SUPABASE_SERVICE_ROLE_KEY');
  const webhookSecret = getRuntimeEnv('PUSH_WEBHOOK_SECRET');

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Push service environment is not configured' }, 503);
  }

  // Strictly reject client/user callers: require service_role Bearer token or configured webhook secret
  const authHeader = req.headers.get('authorization') || '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const providedWebhookSecret = (req.headers.get('x-webhook-secret') || '').trim();

  const hasValidServiceRole = constantTimeEqual(bearerToken, serviceRoleKey);
  const hasValidWebhookSecret =
    Boolean(webhookSecret) && constantTimeEqual(providedWebhookSecret, webhookSecret);

  if (!hasValidServiceRole && !hasValidWebhookSecret) {
    return jsonResponse({ error: 'Unauthorized push dispatch caller' }, 401);
  }

  const serviceAccount = loadFirebaseServiceAccount();
  if (!serviceAccount) {
    return jsonResponse({ error: 'Firebase service account secret is not configured' }, 503);
  }

  let rawBody: Record<string, unknown>;
  try {
    rawBody = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400);
  }

  const job = normalizeIncomingPushPayload(rawBody);
  if (!job || !UUID_REGEX.test(job.recipientUserId)) {
    return jsonResponse({ error: 'Invalid push payload or recipient user ID' }, 400);
  }

  if (!ALLOWED_PUSH_EVENT_TYPES.has(job.eventType)) {
    return jsonResponse({ ok: true, skipped: 'unsupported_event_type' });
  }

  // Sender exclusion guarantee: never notify the sender of their own action
  if (job.senderUserId && job.senderUserId === job.recipientUserId) {
    return jsonResponse({ ok: true, skipped: 'sender_excluded' });
  }

  const adminClient = (deps.createAdminClient ?? createClient)(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Check user's global notification setting
  const { data: profileRow } = await adminClient
    .from('profiles')
    .select('notifications_enabled, deleted_at')
    .eq('id', job.recipientUserId)
    .maybeSingle();

  const profileData = profileRow as {
    notifications_enabled?: boolean;
    deleted_at?: string | null;
  } | null;

  if (!profileData || profileData.deleted_at || profileData.notifications_enabled === false) {
    if (job.outboxId) {
      await adminClient
        .from('push_notification_outbox')
        .update({ status: 'skipped', last_error: 'notifications_disabled' })
        .eq('id', job.outboxId);
    }
    return jsonResponse({ ok: true, skipped: 'notifications_disabled' });
  }

  // 2. Respect per-conversation mute state for chat messages
  if (job.eventType === 'new_message' && job.targetConversationId && UUID_REGEX.test(job.targetConversationId)) {
    const { data: stateRow } = await adminClient
      .from('conversation_user_state')
      .select('is_muted')
      .eq('conversation_id', job.targetConversationId)
      .eq('user_id', job.recipientUserId)
      .maybeSingle();

    if ((stateRow as { is_muted?: boolean } | null)?.is_muted === true) {
      if (job.outboxId) {
        await adminClient
          .from('push_notification_outbox')
          .update({ status: 'skipped', last_error: 'conversation_muted' })
          .eq('id', job.outboxId);
      }
      return jsonResponse({ ok: true, skipped: 'conversation_muted' });
    }
  }

  // 3. Load recipient's active Android FCM tokens
  const { data: tokenRows, error: tokenErr } = await adminClient
    .from('user_push_tokens')
    .select('id, token')
    .eq('user_id', job.recipientUserId)
    .eq('platform', 'android')
    .eq('is_active', true);

  if (tokenErr) {
    return jsonResponse({ error: 'Failed to load recipient push tokens' }, 500);
  }

  const tokens = (tokenRows as Array<{ id: string; token: string }> | null) || [];
  if (tokens.length === 0) {
    if (job.outboxId) {
      await adminClient
        .from('push_notification_outbox')
        .update({ status: 'skipped', last_error: 'no_active_tokens' })
        .eq('id', job.outboxId);
    }
    return jsonResponse({ ok: true, skipped: 'no_active_tokens', sentCount: 0 });
  }

  // 4. Mint FCM HTTP v1 OAuth access token and dispatch per device token
  let accessToken = '';
  try {
    accessToken = await (deps.mintAccessToken ?? mintFcmOAuthToken)(serviceAccount);
  } catch (err) {
    const safeErr = sanitizeShortError(err instanceof Error ? err.message : 'OAuth error');
    if (job.outboxId) {
      await adminClient
        .from('push_notification_outbox')
        .update({ status: 'failed', last_error: safeErr })
        .eq('id', job.outboxId);
    }
    return jsonResponse({ error: 'Failed to authenticate with FCM' }, 502);
  }

  const collapseKey =
    job.targetConversationId
      ? `conv_${job.targetConversationId}`
      : job.targetRequestId
      ? `req_${job.targetRequestId}`
      : job.dedupeKey || `meow_${job.eventType}`;

  const dataPayload: Record<string, string> = {
    type: job.eventType,
    targetTab: job.targetTab || 'chat',
  };
  if (job.notificationId) dataPayload.notificationId = job.notificationId;
  if (job.targetSubTab) dataPayload.targetSubTab = job.targetSubTab;
  if (job.targetConversationId) dataPayload.targetConversationId = job.targetConversationId;
  if (job.targetRequestId) dataPayload.targetRequestId = job.targetRequestId;
  if (job.targetPetId) dataPayload.targetPetId = job.targetPetId;

  const sendFn = deps.sendFcmMessage ?? defaultSendFcmMessage;
  let sentCount = 0;
  let lastFailureReason = '';
  const staleTokenIds: string[] = [];

  for (const row of tokens) {
    const fcmRes = await sendFn({
      projectId: serviceAccount.projectId,
      accessToken,
      payload: {
        message: {
          token: row.token,
          notification: {
            title: job.title,
            body: job.body,
          },
          android: {
            priority: 'high',
            collapse_key: collapseKey,
            notification: {
              channel_id: 'meow_notifications',
              tag: collapseKey,
              sound: 'default',
            },
          },
          data: dataPayload,
        },
      },
    });

    if (fcmRes.ok) {
      sentCount += 1;
    } else {
      lastFailureReason = fcmRes.errorMessage || fcmRes.errorCode || `HTTP ${fcmRes.status}`;
      if (
        fcmRes.errorCode === 'UNREGISTERED' ||
        fcmRes.errorCode === 'INVALID_ARGUMENT' ||
        fcmRes.status === 404
      ) {
        staleTokenIds.push(row.id);
      }
    }
  }

  if (staleTokenIds.length > 0) {
    await adminClient
      .from('user_push_tokens')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .in('id', staleTokenIds);
  }

  if (job.outboxId) {
    await adminClient
      .from('push_notification_outbox')
      .update({
        status: sentCount > 0 ? 'sent' : 'failed',
        sent_at: sentCount > 0 ? new Date().toISOString() : null,
        last_error: sentCount > 0 ? null : sanitizeShortError(lastFailureReason),
      })
      .eq('id', job.outboxId);
  }

  if (sentCount === 0 && staleTokenIds.length === tokens.length) {
    return jsonResponse({ ok: true, sentCount: 0, deactivatedTokens: staleTokenIds.length });
  }

  return jsonResponse(
    {
      ok: sentCount > 0,
      sentCount,
      deactivatedTokens: staleTokenIds.length,
    },
    sentCount > 0 ? 200 : 502
  );
}

const denoGlobal = (globalThis as { Deno?: DenoGlobalLike }).Deno;
if (denoGlobal && typeof denoGlobal.serve === 'function') {
  denoGlobal.serve((req) => handlePushNotificationRequest(req));
}
