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
// - Checks profiles.deleted_at, user_private_details.notifications_enabled, and conversation_participants.is_muted.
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
import {
  constantTimeEqual,
  getDenoGlobal,
  getRuntimeEnv,
  jsonResponse as baseJsonResponse,
  sanitizeShortError,
  UUID_REGEX,
} from '../_shared/http.ts';

const ALLOWED_PUSH_EVENT_TYPES = new Set([
  'new_message',
  'contact_request',
  'mating_approved',
  'adoption_approved',
]);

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

const FETCH_TIMEOUT_MS = 10_000;
const FCM_OAUTH_CACHE_BUFFER_MS = 5 * 60 * 1000;

interface CachedOAuthToken {
  token: string;
  expiresAtMs: number;
}

const fcmOAuthCache = new Map<string, CachedOAuthToken>();
const fcmOAuthInFlight = new Map<string, Promise<string>>();

export function clearFcmOAuthTokenCacheForTests(): void {
  fcmOAuthCache.clear();
  fcmOAuthInFlight.clear();
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function getFcmOAuthCacheKey(sa: FirebaseServiceAccountConfig): string {
  return `${sa.projectId}:${sa.clientEmail}`;
}

function invalidateCachedFcmOAuthToken(sa: FirebaseServiceAccountConfig): void {
  fcmOAuthCache.delete(getFcmOAuthCacheKey(sa));
}

async function mintFcmOAuthToken(sa: FirebaseServiceAccountConfig): Promise<string> {
  const cacheKey = getFcmOAuthCacheKey(sa);
  const nowMs = Date.now();
  const cached = fcmOAuthCache.get(cacheKey);
  if (cached && cached.expiresAtMs - FCM_OAUTH_CACHE_BUFFER_MS > nowMs) {
    return cached.token;
  }

  const pending = fcmOAuthInFlight.get(cacheKey);
  if (pending) {
    return pending;
  }

  const mintPromise = (async () => {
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

    const tokenRes = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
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

    const tokenData = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
    if (!tokenData.access_token) {
      throw new Error('FCM OAuth response missing access_token');
    }
    const expiresInSec =
      typeof tokenData.expires_in === 'number' && Number.isFinite(tokenData.expires_in)
        ? Math.max(60, tokenData.expires_in)
        : 3600;
    fcmOAuthCache.set(cacheKey, {
      token: tokenData.access_token,
      expiresAtMs: Date.now() + expiresInSec * 1000,
    });
    return tokenData.access_token;
  })();

  fcmOAuthInFlight.set(cacheKey, mintPromise);
  try {
    return await mintPromise;
  } finally {
    fcmOAuthInFlight.delete(cacheKey);
  }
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
  attemptCount?: number;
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
    const payload =
      record.data_payload && typeof record.data_payload === 'object' && !Array.isArray(record.data_payload)
        ? (record.data_payload as Record<string, unknown>)
        : {};
    const recipientUserId =
      asTrimmedStr(record.recipient_user_id) || asTrimmedStr(record.recipientUserId);
    const eventType =
      asTrimmedStr(record.event_type) ||
      asTrimmedStr(record.notification_type) ||
      asTrimmedStr(payload.event_type) ||
      asTrimmedStr(payload.notification_type);
    const title = asTrimmedStr(record.title);
    const body = typeof record.body === 'string' ? record.body.trim() : '';
    if (!recipientUserId || !eventType || !title) return null;
    const rawAttempt = Number(record.attempt_count ?? 0);
    return {
      outboxId: asTrimmedStr(record.id),
      notificationId:
        asTrimmedStr(record.notification_id) ||
        asTrimmedStr(payload.notification_id) ||
        asTrimmedStr(payload.notificationId),
      recipientUserId,
      senderUserId:
        asTrimmedStr(record.sender_user_id) ||
        asTrimmedStr(record.actor_user_id) ||
        asTrimmedStr(payload.sender_user_id) ||
        asTrimmedStr(payload.sender_id),
      eventType,
      title,
      body,
      targetTab:
        asTrimmedStr(record.target_tab) ||
        asTrimmedStr(payload.target_tab) ||
        asTrimmedStr(payload.targetTab) ||
        'chat',
      targetSubTab:
        asTrimmedStr(record.target_sub_tab) ||
        asTrimmedStr(payload.target_sub_tab) ||
        asTrimmedStr(payload.targetSubTab),
      targetConversationId:
        asTrimmedStr(record.target_conversation_id) ||
        asTrimmedStr(payload.target_conversation_id) ||
        asTrimmedStr(payload.targetConversationId),
      targetRequestId:
        asTrimmedStr(record.target_request_id) ||
        asTrimmedStr(payload.target_request_id) ||
        asTrimmedStr(payload.targetRequestId),
      targetPetId:
        asTrimmedStr(record.target_pet_id) ||
        asTrimmedStr(payload.target_pet_id) ||
        asTrimmedStr(payload.targetPetId),
      dedupeKey:
        asTrimmedStr(record.dedupe_key) ||
        asTrimmedStr(record.idempotency_key) ||
        asTrimmedStr(payload.dedupe_key) ||
        asTrimmedStr(payload.dedupeKey),
      attemptCount: Number.isFinite(rawAttempt) && rawAttempt >= 0 ? rawAttempt : 0,
    };
  }

  // notifications webhook or direct notification payload
  const metadata =
    record.metadata && typeof record.metadata === 'object' && !Array.isArray(record.metadata)
      ? (record.metadata as Record<string, unknown>)
      : {};
  const recipientUserId =
    asTrimmedStr(record.user_id) || asTrimmedStr(record.recipientUserId);
  const eventType = asTrimmedStr(record.type) || asTrimmedStr(record.eventType);
  const title = asTrimmedStr(record.title);
  const body = asTrimmedStr(record.body);
  if (!recipientUserId || !eventType || !title || !body) return null;

  return {
    notificationId: asTrimmedStr(record.id) || asTrimmedStr(record.notificationId),
    recipientUserId,
    senderUserId:
      asTrimmedStr(record.senderId) ||
      asTrimmedStr(record.sender_id) ||
      asTrimmedStr(metadata.sender_user_id) ||
      asTrimmedStr(metadata.sender_id),
    eventType,
    title,
    body,
    targetTab: asTrimmedStr(record.target_tab) || asTrimmedStr(record.targetTab) || 'chat',
    targetSubTab: asTrimmedStr(record.target_sub_tab) || asTrimmedStr(record.targetSubTab),
    targetConversationId:
      asTrimmedStr(record.target_conversation_id) ||
      asTrimmedStr(record.targetConversationId),
    targetRequestId: asTrimmedStr(record.target_request_id) || asTrimmedStr(record.targetRequestId),
    targetPetId: asTrimmedStr(record.target_pet_id) || asTrimmedStr(record.targetPetId),
    dedupeKey: asTrimmedStr(record.dedupe_key) || asTrimmedStr(record.dedupeKey),
    attemptCount: 0,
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

  const res = await fetchWithTimeout(endpoint, {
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

type PushClaimStatus =
  | 'claimed'
  | 'busy'
  | 'already_sent'
  | 'retry_not_due'
  | 'max_attempts_reached'
  | 'claim_read_error'
  | 'not_found'
  | 'unsupported';

interface PushClaimResult {
  status: PushClaimStatus;
  attemptCount: number;
  currentStatus?: string;
  processingStale?: boolean;
}

async function tryAtomicPushOutboxClaim(
  adminClient: ReturnType<typeof createClient>,
  outboxId: string,
  prevAttemptCount: number,
  nowMs: number,
  nowIso: string
): Promise<PushClaimResult> {
  const outboxTable = adminClient.from('push_notification_outbox') as unknown as {
    select?: (cols: string) => {
      eq?: (col: string, val: unknown) => {
        maybeSingle?: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
      };
    };
    update?: (values: Record<string, unknown>) => {
      eq?: (col: string, val: unknown) => {
        or?: (filter: string) => {
          select?: (cols: string) => Promise<{ data: Array<Record<string, unknown>> | null; error: unknown }>;
        };
      };
    };
  };

  // Feature-detect PostgREST select/or support BEFORE calling update() so minimal mocks aren't polluted
  if (typeof outboxTable?.select !== 'function') {
    return { status: 'unsupported', attemptCount: prevAttemptCount + 1 };
  }

  const selectChain = outboxTable.select(
    'id, status, attempt_count, max_attempts, next_retry_at, locked_at, updated_at'
  );
  const eqSelect = typeof selectChain?.eq === 'function' ? selectChain.eq('id', outboxId) : null;
  if (typeof eqSelect?.maybeSingle !== 'function') {
    return { status: 'unsupported', attemptCount: prevAttemptCount + 1 };
  }

  const { data: currentRow, error: readErr } = await eqSelect.maybeSingle();
  if (readErr) {
    return { status: 'claim_read_error', attemptCount: prevAttemptCount };
  }
  if (!currentRow) {
    return { status: 'not_found', attemptCount: prevAttemptCount };
  }

  const currentStatus = String(currentRow.status ?? '');
  const currentAttempt = Number(currentRow.attempt_count ?? prevAttemptCount) || 0;
  const rawMaxAttempts = Number(currentRow.max_attempts ?? 5);
  const maxAttempts = Number.isFinite(rawMaxAttempts) && rawMaxAttempts > 0 ? rawMaxAttempts : 5;
  const nextRetryAtRaw =
    typeof currentRow.next_retry_at === 'string' ? currentRow.next_retry_at.trim() : '';
  const nextRetryAtMs = nextRetryAtRaw ? Date.parse(nextRetryAtRaw) : Number.NaN;
  const lockedAtRaw = typeof currentRow.locked_at === 'string' ? currentRow.locked_at.trim() : '';
  const updatedAtRaw =
    typeof currentRow.updated_at === 'string' ? currentRow.updated_at.trim() : '';
  const lockedMs = lockedAtRaw ? Date.parse(lockedAtRaw) : Number.NaN;
  const updatedMs = updatedAtRaw ? Date.parse(updatedAtRaw) : Number.NaN;
  const staleCutoffMs = nowMs - 2 * 60 * 1000;
  const processingStale =
    (Number.isFinite(lockedMs) && lockedMs <= staleCutoffMs) ||
    (Number.isFinite(updatedMs) && updatedMs <= staleCutoffMs);

  if (currentStatus === 'sent' || currentStatus === 'skipped') {
    return { status: 'already_sent', attemptCount: currentAttempt, currentStatus };
  }

  if (currentAttempt >= maxAttempts) {
    return {
      status: 'max_attempts_reached',
      attemptCount: currentAttempt,
      currentStatus,
      processingStale,
    };
  }

  if (currentStatus === 'failed' && !Number.isNaN(nextRetryAtMs) && nextRetryAtMs > nowMs) {
    return { status: 'retry_not_due', attemptCount: currentAttempt, currentStatus };
  }

  const nextAttempt = currentAttempt + 1;
  const staleCutoffIso = new Date(staleCutoffMs).toISOString();

  const updateEq = outboxTable
    .update?.({
      status: 'processing',
      attempt_count: nextAttempt,
      locked_at: nowIso,
      updated_at: nowIso,
      last_error: null,
    })
    ?.eq?.('id', outboxId);

  if (typeof updateEq?.or !== 'function') {
    return { status: 'unsupported', attemptCount: nextAttempt };
  }
  const orQuery = updateEq.or(
    [
      'status.eq.pending',
      `and(status.eq.failed,attempt_count.lt.${maxAttempts},next_retry_at.is.null)`,
      `and(status.eq.failed,attempt_count.lt.${maxAttempts},next_retry_at.lte.${nowIso})`,
      `and(status.eq.processing,attempt_count.lt.${maxAttempts},locked_at.lt.${staleCutoffIso})`,
      `and(status.eq.processing,attempt_count.lt.${maxAttempts},updated_at.lt.${staleCutoffIso})`,
    ].join(',')
  );
  if (typeof orQuery?.select !== 'function') {
    return { status: 'unsupported', attemptCount: nextAttempt };
  }

  const { data: claimedRows, error: claimErr } = await orQuery.select('id, attempt_count');
  if (claimErr) {
    return { status: 'busy', attemptCount: nextAttempt };
  }
  if (!Array.isArray(claimedRows) || claimedRows.length === 0) {
    return { status: 'busy', attemptCount: nextAttempt };
  }
  return { status: 'claimed', attemptCount: nextAttempt };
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

  const webhookEventType = asTrimmedStr(rawBody.type)?.toUpperCase();
  const webhookTable = asTrimmedStr(rawBody.table);
  const webhookRecord =
    rawBody.record && typeof rawBody.record === 'object'
      ? (rawBody.record as Record<string, unknown>)
      : null;
  const webhookRecordStatus = asTrimmedStr(webhookRecord?.status)?.toLowerCase();

  // Prevent UPDATE webhook echo loops when outbox status transitions to processing/failed/sent/skipped
  if (
    webhookEventType === 'UPDATE' &&
    webhookTable === 'push_notification_outbox' &&
    webhookRecordStatus &&
    webhookRecordStatus !== 'pending'
  ) {
    return jsonResponse({ ok: true, skipped: 'non_pending_update_ignored' });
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

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let nextAttemptCount = (job.attemptCount ?? 0) + 1;

  if (job.outboxId) {
    const claimRes = await tryAtomicPushOutboxClaim(
      adminClient,
      job.outboxId,
      job.attemptCount ?? 0,
      nowMs,
      nowIso
    );
    nextAttemptCount = claimRes.attemptCount;
    if (claimRes.status === 'claim_read_error') {
      return jsonResponse({ error: 'Failed to read push outbox row' }, 500);
    }
    if (claimRes.status === 'not_found') {
      return jsonResponse({ ok: true, skipped: 'outbox_row_not_found' });
    }
    if (claimRes.status === 'already_sent') {
      return jsonResponse({ ok: true, skipped: 'already_processed' });
    }
    if (claimRes.status === 'busy') {
      return jsonResponse({ ok: true, skipped: 'dispatch_in_progress' });
    }
    if (claimRes.status === 'retry_not_due') {
      return jsonResponse({ ok: true, skipped: 'retry_not_due' });
    }
    if (claimRes.status === 'max_attempts_reached') {
      const shouldTerminalize =
        claimRes.currentStatus === 'pending' ||
        (claimRes.currentStatus === 'processing' && claimRes.processingStale === true);
      if (job.outboxId && shouldTerminalize) {
        const staleCutoffIso = new Date(nowMs - 2 * 60 * 1000).toISOString();
        const finalizeFilter = [
          'status.eq.pending',
          `and(status.eq.processing,locked_at.lt.${staleCutoffIso})`,
          `and(status.eq.processing,updated_at.lt.${staleCutoffIso})`,
        ].join(',');
        const { data: finalizedRows, error: finalizeError } = await adminClient
          .from('push_notification_outbox')
          .update({
            status: 'failed',
            attempt_count: claimRes.attemptCount,
            locked_at: null,
            next_retry_at: null,
            updated_at: new Date().toISOString(),
            last_error: 'max_attempts_reached',
          })
          .eq('id', job.outboxId)
          .or(finalizeFilter)
          .select('id');
        if (finalizeError) {
          return jsonResponse({ error: 'Failed to finalize exhausted push outbox row' }, 500);
        }
        if (!Array.isArray(finalizedRows) || finalizedRows.length === 0) {
          return jsonResponse({ ok: true, skipped: 'already_processed' });
        }
      }
      return jsonResponse({ ok: true, skipped: 'max_attempts_reached' });
    }
  }

  // 1. Check user's deleted state (profiles) and global notification setting (user_private_details)
  const [{ data: profileRow, error: profileErr }, { data: privateRow, error: privateErr }] =
    await Promise.all([
      adminClient
        .from('profiles')
        .select('deleted_at')
        .eq('id', job.recipientUserId)
        .maybeSingle(),
      adminClient
        .from('user_private_details')
        .select('notifications_enabled')
        .eq('user_id', job.recipientUserId)
        .maybeSingle(),
    ]);

  if (profileErr || privateErr) {
    // Fail closed: never send a push when preference checks fail.
    const rawErr = (profileErr || privateErr) as { message?: string } | null;
    const safeErr = sanitizeShortError(rawErr?.message || 'preferences_check_failed');
    if (job.outboxId) {
      await adminClient
        .from('push_notification_outbox')
        .update({
          status: 'failed',
          attempt_count: nextAttemptCount,
          locked_at: null,
          updated_at: new Date().toISOString(),
          last_error: safeErr,
        })
        .eq('id', job.outboxId);
    }
    return jsonResponse({ error: 'Failed to verify notification preferences before push dispatch' }, 500);
  }

  const profileData = profileRow as { deleted_at?: string | null } | null;
  const privateData = privateRow as { notifications_enabled?: boolean } | null;

  if (!profileData || profileData.deleted_at || privateData?.notifications_enabled === false) {
    if (job.outboxId) {
      await adminClient
        .from('push_notification_outbox')
        .update({
          status: 'skipped',
          attempt_count: nextAttemptCount,
          locked_at: null,
          processed_at: nowIso,
          updated_at: new Date().toISOString(),
          last_error: 'notifications_disabled',
        })
        .eq('id', job.outboxId);
    }
    return jsonResponse({ ok: true, skipped: 'notifications_disabled' });
  }

  // 2. Re-verify block status at actual dispatch time (prevents delayed/retried pushes after blocking)
  if (job.senderUserId && UUID_REGEX.test(job.senderUserId)) {
    const blockedTable = adminClient.from('blocked_users') as unknown as {
      select?: (cols: string) => {
        or?: (expr: string) => {
          limit?: (n: number) => Promise<{
            data: Array<Record<string, unknown>> | null;
            error: unknown;
          }>;
        };
      };
    };
    const blockSelect = blockedTable?.select?.('blocker_id, blocked_id');
    const blockOr =
      typeof blockSelect?.or === 'function'
        ? blockSelect.or(
            `and(blocker_id.eq.${job.recipientUserId},blocked_id.eq.${job.senderUserId}),and(blocker_id.eq.${job.senderUserId},blocked_id.eq.${job.recipientUserId})`
          )
        : null;
    if (typeof blockOr?.limit === 'function') {
      const { data: blockRows, error: blockErr } = await blockOr.limit(1);
      if (blockErr) {
        // Fail closed: never send a push when the block check itself fails.
        const safeErr = sanitizeShortError(
          (blockErr as { message?: string })?.message || 'blocked_users_check_failed'
        );
        if (job.outboxId) {
          await adminClient
            .from('push_notification_outbox')
            .update({
              status: 'failed',
              attempt_count: nextAttemptCount,
              locked_at: null,
              updated_at: new Date().toISOString(),
              last_error: safeErr,
            })
            .eq('id', job.outboxId);
        }
        return jsonResponse({ error: 'Failed to verify block status before push dispatch' }, 500);
      }
      if (Array.isArray(blockRows) && blockRows.length > 0) {
        if (job.outboxId) {
          await adminClient
            .from('push_notification_outbox')
            .update({
              status: 'skipped',
              attempt_count: nextAttemptCount,
              locked_at: null,
              processed_at: nowIso,
              updated_at: new Date().toISOString(),
              last_error: 'blocked_users',
            })
            .eq('id', job.outboxId);
        }
        return jsonResponse({ ok: true, skipped: 'blocked_users' });
      }
    }
  }

  // 3. Respect per-conversation mute state for chat messages
  if (job.eventType === 'new_message' && job.targetConversationId && UUID_REGEX.test(job.targetConversationId)) {
    const { data: stateRow, error: stateErr } = await adminClient
      .from('conversation_participants')
      .select('is_muted')
      .eq('conversation_id', job.targetConversationId)
      .eq('user_id', job.recipientUserId)
      .maybeSingle();

    if (stateErr) {
      // Fail closed: never send a push when mute-state lookup fails.
      const safeErr = sanitizeShortError(
        (stateErr as { message?: string })?.message || 'conversation_mute_check_failed'
      );
      if (job.outboxId) {
        await adminClient
          .from('push_notification_outbox')
          .update({
            status: 'failed',
            attempt_count: nextAttemptCount,
            locked_at: null,
            updated_at: new Date().toISOString(),
            last_error: safeErr,
          })
          .eq('id', job.outboxId);
      }
      return jsonResponse({ error: 'Failed to verify conversation mute state before push dispatch' }, 500);
    }

    if ((stateRow as { is_muted?: boolean } | null)?.is_muted === true) {
      if (job.outboxId) {
        await adminClient
          .from('push_notification_outbox')
          .update({
            status: 'skipped',
            attempt_count: nextAttemptCount,
            locked_at: null,
            processed_at: nowIso,
            updated_at: new Date().toISOString(),
            last_error: 'conversation_muted',
          })
          .eq('id', job.outboxId);
      }
      return jsonResponse({ ok: true, skipped: 'conversation_muted' });
    }
  }

  // 3b. Re-check frozen conversation at dispatch time (deleted participant freezes chat)
  if (job.eventType === 'new_message' && job.targetConversationId && UUID_REGEX.test(job.targetConversationId)) {
    const conversationsTable = adminClient.from('conversations') as unknown as {
      select: (cols: string) => {
        eq: (col: string, val: unknown) => {
          maybeSingle: () => Promise<{
            data: Record<string, unknown> | null;
            error: { message?: string } | null;
          }>;
        };
      };
    };
    const { data: convRow, error: convErr } = await conversationsTable
      .select('is_frozen')
      .eq('id', job.targetConversationId)
      .maybeSingle();

    if (convErr) {
      const safeErr = sanitizeShortError(convErr.message || 'conversation_state_check_failed');
      if (job.outboxId) {
        await adminClient
          .from('push_notification_outbox')
          .update({
            status: 'failed',
            attempt_count: nextAttemptCount,
            locked_at: null,
            updated_at: new Date().toISOString(),
            last_error: safeErr,
          })
          .eq('id', job.outboxId);
      }
      return jsonResponse({ error: 'Failed to verify conversation state before push dispatch' }, 500);
    }

    if ((convRow as { is_frozen?: boolean } | null)?.is_frozen === true) {
      if (job.outboxId) {
        await adminClient
          .from('push_notification_outbox')
                      .update({
              status: 'skipped',
              attempt_count: nextAttemptCount,
              locked_at: null,
              processed_at: nowIso,
              updated_at: new Date().toISOString(),
              last_error: 'conversation_frozen',
            })
          .eq('id', job.outboxId);
      }
      return jsonResponse({ ok: true, skipped: 'conversation_frozen' });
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
    if (job.outboxId) {
      await adminClient
        .from('push_notification_outbox')
        .update({
          status: 'failed',
          attempt_count: nextAttemptCount,
          locked_at: null,
          updated_at: new Date().toISOString(),
          last_error: sanitizeShortError(tokenErr.message || 'token_query_failed'),
        })
        .eq('id', job.outboxId);
    }
    return jsonResponse({ error: 'Failed to load recipient push tokens' }, 500);
  }

  const tokens = (tokenRows as Array<{ id: string; token: string }> | null) || [];
  if (tokens.length === 0) {
    if (job.outboxId) {
      await adminClient
        .from('push_notification_outbox')
        .update({
          status: 'skipped',
          attempt_count: nextAttemptCount,
          locked_at: null,
          processed_at: nowIso,
          updated_at: new Date().toISOString(),
          last_error: 'no_active_tokens',
        })
        .eq('id', job.outboxId);
    }
    return jsonResponse({ ok: true, skipped: 'no_active_tokens', sentCount: 0 });
  }

  // 4. Mint FCM HTTP v1 OAuth access token and dispatch per device token
  const mintFn = deps.mintAccessToken ?? mintFcmOAuthToken;
  let accessToken = '';
  try {
    accessToken = await mintFn(serviceAccount);
  } catch (err) {
    const safeErr = sanitizeShortError(err instanceof Error ? err.message : 'OAuth error');
    if (job.outboxId) {
      await adminClient
        .from('push_notification_outbox')
        .update({
          status: 'failed',
          attempt_count: nextAttemptCount,
          locked_at: null,
          updated_at: new Date().toISOString(),
          last_error: safeErr,
        })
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
  let refreshedOnAuthErr = false;
  const staleTokenIds: string[] = [];

  for (const row of tokens) {
    const messagePayload = {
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
    };

    let fcmRes: { ok: boolean; status: number; errorCode?: string; errorMessage?: string };
    try {
      fcmRes = await sendFn({
        projectId: serviceAccount.projectId,
        accessToken,
        payload: messagePayload,
      });
    } catch (sendErr) {
      fcmRes = {
        ok: false,
        status: 502,
        errorMessage: sanitizeShortError(
          sendErr instanceof Error ? sendErr.message : 'FCM network error'
        ),
      };
    }

    if (!fcmRes.ok && fcmRes.status === 401 && !refreshedOnAuthErr) {
      refreshedOnAuthErr = true;
      invalidateCachedFcmOAuthToken(serviceAccount);
      try {
        accessToken = await mintFn(serviceAccount);
        fcmRes = await sendFn({
          projectId: serviceAccount.projectId,
          accessToken,
          payload: messagePayload,
        });
      } catch (retryErr) {
        fcmRes = {
          ok: false,
          status: 502,
          errorMessage: sanitizeShortError(
            retryErr instanceof Error ? retryErr.message : 'FCM OAuth retry failed'
          ),
        };
      }
    }

    if (fcmRes.ok) {
      sentCount += 1;
    } else {
      lastFailureReason = fcmRes.errorMessage || fcmRes.errorCode || `HTTP ${fcmRes.status}`;
      if (
        fcmRes.errorCode === 'UNREGISTERED' ||
        fcmRes.errorCode === 'SENDER_ID_MISMATCH' ||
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

  const allTokensStale = sentCount === 0 && staleTokenIds.length === tokens.length;

  if (job.outboxId) {
    const finishedAt = new Date().toISOString();
    await adminClient
      .from('push_notification_outbox')
      .update({
        status: sentCount > 0 ? 'sent' : allTokensStale ? 'skipped' : 'failed',
        attempt_count: nextAttemptCount,
        locked_at: null,
        processed_at: sentCount > 0 || allTokensStale ? finishedAt : null,
        updated_at: finishedAt,
        last_error:
          sentCount > 0
            ? null
            : allTokensStale
            ? 'all_tokens_deactivated'
            : sanitizeShortError(lastFailureReason),
      })
      .eq('id', job.outboxId);
  }

  if (allTokensStale) {
    return jsonResponse({
      ok: true,
      sentCount: 0,
      deactivatedTokens: staleTokenIds.length,
      skipped: 'all_tokens_deactivated',
    });
  }

  return jsonResponse(
    {
      ok: sentCount > 0,
      sentCount,
      deactivatedTokens: staleTokenIds.length,
      retryable: sentCount === 0,
    },
    sentCount > 0 ? 200 : 502
  );
}

const denoGlobal = getDenoGlobal();
if (denoGlobal && typeof denoGlobal.serve === 'function') {
  denoGlobal.serve((req) => handlePushNotificationRequest(req));
}
