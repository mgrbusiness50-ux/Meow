// ============================================================================
// Meow Edge Function: process-background-jobs
// Service-role-only maintenance worker invoked on a schedule (Supabase Cron /
// pg_cron + pg_net or external scheduler) to drain deferred background tasks:
//   1. Recover push_notification_outbox rows: requeue retryable rows and dispatch
//      returned rows to send-push-notification as a webhook fallback
//   2. Prune old sent/skipped/terminal failed push_notification_outbox rows
//   3. Requeue retryable failed storage_cleanup_queue rows & drain pending deletions
//   4. Report counts of pending/failed admin notification emails (no PII exposed)
//
// Security Guarantees:
// - Accepts ONLY service_role Bearer token OR valid x-worker-secret header.
// - Rejects all browser/user JWT requests (401).
// - Zero secrets or user PII returned in JSON response.
// - Run summary and sanitized warnings are logged for Supabase Function logs.
// - Canonical Webhook/Cron setup and failure classification: supabase/admin/PUSH_OUTBOX_OPERATIONS.md
// ============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import {
  drainPendingStorageCleanupGlobal,
  type StorageApiLike,
} from '../_shared/accountCleanup.ts';
import {
  constantTimeEqual,
  getDenoGlobal,
  getRuntimeEnv,
  jsonResponse as baseJsonResponse,
  sanitizeShortError,
} from '../_shared/http.ts';

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return baseJsonResponse(body, status, undefined, { includeCors: false });
}

export interface PushRecoveryDispatchResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export interface BackgroundJobsDeps {
  createAdminClient?: (url: string, serviceRoleKey: string) => ReturnType<typeof createClient>;
  nowMs?: () => number;
  dispatchPushRow?: (row: Record<string, unknown>) => Promise<PushRecoveryDispatchResult>;
}

const PUSH_FALLBACK_TIMEOUT_MS = 10_000;
const PUSH_FALLBACK_PARALLEL = 5;
const PUSH_FALLBACK_MAX_ROWS = 25;

function isRecoverableOutboxRow(row: unknown): row is Record<string, unknown> {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const r = row as Record<string, unknown>;
  return (
    r.status === 'pending' &&
    typeof r.id === 'string' &&
    r.id.trim().length > 0 &&
    typeof r.recipient_user_id === 'string' &&
    r.recipient_user_id.trim().length > 0 &&
    typeof r.notification_type === 'string' &&
    r.notification_type.trim().length > 0 &&
    typeof r.title === 'string' &&
    r.title.trim().length > 0 &&
    typeof r.body === 'string'
  );
}

async function defaultDispatchPushRow(
  supabaseUrl: string,
  serviceRoleKey: string,
  row: Record<string, unknown>
): Promise<PushRecoveryDispatchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUSH_FALLBACK_TIMEOUT_MS);
  try {
    const baseUrl = supabaseUrl.replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/functions/v1/send-push-notification`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ table: 'push_notification_outbox', record: row }),
      signal: controller.signal,
    });
    if (res.ok) return { ok: true, status: res.status };
    return { ok: false, status: res.status, error: `push_dispatch_http_${res.status}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: sanitizeShortError(msg || 'push_dispatch_failed') };
  } finally {
    clearTimeout(timer);
  }
}

function logWorkerRun(summary: {
  pushRequeued: number;
  pushDispatched: number;
  pushDispatchFailed: number;
  pushPruned: number;
  storageRequeued: number;
  storageDeleted: number;
  storageFailed: number;
  pendingSupportEmails: number;
  pendingReportEmails: number;
  pendingEmailOutbox: number;
  warnings: string[];
}): void {
  const payload = JSON.stringify({
    pushRequeued: summary.pushRequeued,
    pushDispatched: summary.pushDispatched,
    pushDispatchFailed: summary.pushDispatchFailed,
    pushPruned: summary.pushPruned,
    storageRequeued: summary.storageRequeued,
    storageDeleted: summary.storageDeleted,
    storageFailed: summary.storageFailed,
    pendingSupportEmails: summary.pendingSupportEmails,
    pendingReportEmails: summary.pendingReportEmails,
    pendingEmailOutbox: summary.pendingEmailOutbox,
    warningCount: summary.warnings.length,
    warnings: summary.warnings,
  });
  if (summary.warnings.length > 0) {
    console.warn(`[process-background-jobs] completed with warnings ${payload}`);
  } else {
    console.info(`[process-background-jobs] completed ${payload}`);
  }
}

export async function handleBackgroundJobsRequest(
  req: Request,
  deps: BackgroundJobsDeps = {}
): Promise<Response> {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = getRuntimeEnv('SUPABASE_URL');
  const serviceRoleKey = getRuntimeEnv('SUPABASE_SERVICE_ROLE_KEY');
  const workerSecret = getRuntimeEnv('BACKGROUND_JOBS_SECRET');

  if (!supabaseUrl || !serviceRoleKey) {
    console.error('[process-background-jobs] missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    return jsonResponse({ error: 'Worker environment is not configured' }, 503);
  }

  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const providedSecret = (req.headers.get('x-worker-secret') || '').trim();

  const hasValidServiceRole = constantTimeEqual(bearerToken, serviceRoleKey);
  const hasValidWorkerSecret =
    Boolean(workerSecret) && constantTimeEqual(providedSecret, workerSecret);

  if (!hasValidServiceRole && !hasValidWorkerSecret) {
    console.warn(
      `[process-background-jobs] unauthorized caller ${JSON.stringify({
        workerSecretConfigured: Boolean(workerSecret),
      })}`
    );
    return jsonResponse({ error: 'Unauthorized background worker caller' }, 401);
  }

  const adminClient = (deps.createAdminClient ?? createClient)(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const nowMs = (deps.nowMs ?? Date.now)();

  const summary: {
    ok: true;
    pushRequeued: number;
    pushDispatched: number;
    pushDispatchFailed: number;
    pushPruned: number;
    storageRequeued: number;
    storageDeleted: number;
    storageFailed: number;
    pendingSupportEmails: number;
    pendingReportEmails: number;
    pendingEmailOutbox: number;
    warnings: string[];
  } = {
    ok: true,
    pushRequeued: 0,
    pushDispatched: 0,
    pushDispatchFailed: 0,
    pushPruned: 0,
    storageRequeued: 0,
    storageDeleted: 0,
    storageFailed: 0,
    pendingSupportEmails: 0,
    pendingReportEmails: 0,
    pendingEmailOutbox: 0,
    warnings: [],
  };

  // 1. Recover push_notification_outbox rows and dispatch them as a webhook fallback
  try {
    const { data, error } = await adminClient.rpc('requeue_retryable_push_outbox', {
      p_batch_limit: PUSH_FALLBACK_MAX_ROWS,
      p_stale_processing_seconds: 120,
    });
    if (error) {
      summary.warnings.push(`requeue_push:${sanitizeShortError(error.message)}`);
    } else {
      const requeuedRows = Array.isArray(data) ? data : [];
      if (Array.isArray(data)) {
        summary.pushRequeued = data.length;
      } else if (typeof data === 'number') {
        summary.pushRequeued = data;
      }

      const injectedDispatch = deps.dispatchPushRow;
      const dispatchFn =
        injectedDispatch ??
        ((row: Record<string, unknown>) => defaultDispatchPushRow(supabaseUrl, serviceRoleKey, row));
      const validRows = requeuedRows
        .filter(isRecoverableOutboxRow)
        .slice(0, PUSH_FALLBACK_MAX_ROWS);
      for (let i = 0; i < validRows.length; i += PUSH_FALLBACK_PARALLEL) {
        const chunk = validRows.slice(i, i + PUSH_FALLBACK_PARALLEL);
        const results = await Promise.all(
          chunk.map(async (row) => {
            try {
              return await dispatchFn(row);
            } catch (err) {
              return {
                ok: false,
                error: sanitizeShortError(err instanceof Error ? err.message : String(err)),
              };
            }
          })
        );
        for (const result of results) {
          if (result.ok) {
            summary.pushDispatched += 1;
          } else {
            summary.pushDispatchFailed += 1;
            const reason = result.error || (result.status ? `http_${result.status}` : 'failed');
            summary.warnings.push(`dispatch_push:${sanitizeShortError(reason)}`);
          }
        }
      }
    }
  } catch (err) {
    summary.warnings.push(
      `requeue_push:${sanitizeShortError(err instanceof Error ? err.message : err)}`
    );
  }

  // 2. Prune completed push_notification_outbox rows older than 14 days
  try {
    const { data, error } = await adminClient.rpc('prune_completed_push_outbox', {
      p_retention_days: 14,
    });
    if (error) {
      summary.warnings.push(`prune_push:${sanitizeShortError(error.message)}`);
    } else if (typeof data === 'number') {
      summary.pushPruned = data;
    }
  } catch (err) {
    summary.warnings.push(
      `prune_push:${sanitizeShortError(err instanceof Error ? err.message : err)}`
    );
  }

  // 3. Requeue retryable failed storage_cleanup_queue rows
  try {
    const { data, error } = await adminClient.rpc('requeue_retryable_storage_cleanup', {
      p_limit: 100,
    });
    if (error) {
      summary.warnings.push(`requeue_storage:${sanitizeShortError(error.message)}`);
    } else if (typeof data === 'number') {
      summary.storageRequeued = data;
    }
  } catch (err) {
    summary.warnings.push(
      `requeue_storage:${sanitizeShortError(err instanceof Error ? err.message : err)}`
    );
  }

  // 4. Drain pending storage_cleanup_queue items atomically (never blind-deletes pet-photos)
  try {
    const storageApi = (adminClient as unknown as { storage?: StorageApiLike }).storage;
    if (storageApi && typeof storageApi.from === 'function') {
      const drained = await drainPendingStorageCleanupGlobal(adminClient, storageApi, 200, nowMs);
      summary.storageDeleted = drained.deletedCount;
      summary.storageFailed = drained.failedCount;
    }
  } catch (err) {
    summary.warnings.push(
      `storage_drain:${sanitizeShortError(err instanceof Error ? err.message : err)}`
    );
  }

  // 5. Inspect pending/failed admin email & outbox counts (read-only telemetry; no PII)
  try {
    const [supRes, repRes, outboxRes] = await Promise.all([
      adminClient
        .from('support_messages')
        .select('id', { count: 'exact', head: true })
        .in('email_status', ['pending', 'failed']),
      adminClient
        .from('reports')
        .select('id', { count: 'exact', head: true })
        .in('email_status', ['pending', 'failed']),
      adminClient
        .from('email_delivery_outbox')
        .select('id', { count: 'exact', head: true })
        .in('status', ['pending', 'failed']),
    ]);
    if (!supRes?.error && typeof supRes?.count === 'number') {
      summary.pendingSupportEmails = supRes.count;
    }
    if (!repRes?.error && typeof repRes?.count === 'number') {
      summary.pendingReportEmails = repRes.count;
    }
    if (!outboxRes?.error && typeof outboxRes?.count === 'number') {
      summary.pendingEmailOutbox = outboxRes.count;
    }
  } catch {
    // Non-fatal read-only check
  }

  logWorkerRun(summary);
  return jsonResponse(summary, 200);
}

const denoGlobal = getDenoGlobal();
if (denoGlobal && typeof denoGlobal.serve === 'function') {
  denoGlobal.serve((req) => handleBackgroundJobsRequest(req));
}
