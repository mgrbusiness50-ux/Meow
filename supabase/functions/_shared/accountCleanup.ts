// ============================================================================
// Shared Account Archive, Storage Cleanup Queue & Auth Deletion Helpers
// Used by delete-account, admin-moderation, and process-background-jobs.
//
// P4 Clean-Start Schema Alignment (public.storage_cleanup_queue):
//   Columns: id, bucket, object_path, owner_user_id, reason, status,
//            attempt_count, max_attempts, next_retry_at, last_error, deleted_at
//
// Critical safety rule:
//   'pet-photos' and 'chat-media' are NEVER blindly deleted via recursive prefix
//   listing because group adoption / shared photos or surviving chat attachments
//   may still be referenced by active records. Only unreferenced paths explicitly
//   enqueued by DB RPC into public.storage_cleanup_queue are removed.
// ============================================================================

import { sanitizeShortError } from './http.ts';

export const USER_STORAGE_BUCKETS = [
  'avatars',
  'pet-photos',
  'custom-stickers',
  'support-attachments',
  'report-attachments',
] as const;

export const DIRECT_USER_STORAGE_BUCKETS = [
  'avatars',
  'custom-stickers',
  'support-attachments',
  'report-attachments',
] as const;

export const STORAGE_REMOVE_BATCH_SIZE = 100;
export const STORAGE_QUEUE_PAGE_SIZE = 500;
export const STORAGE_QUEUE_MAX_PAGES = 20;
export const STORAGE_CLEANUP_MAX_ATTEMPTS = 5;

const STORAGE_UUID_PATH_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[^/].*$/i;

export type StorageBucketClientLike = {
  list?: (
    path: string,
    opts?: { limit?: number }
  ) => Promise<{ data: Array<{ name?: string; id?: string | null }> | null; error: unknown }>;
  remove?: (paths: string[]) => Promise<{ error: unknown }>;
};

export type StorageApiLike = {
  from?: (bucket: string) => StorageBucketClientLike;
};

export type CleanupFilterCol = 'owner_user_id';

export function computeStorageRetryIso(attempts: number, nowMs = Date.now()): string {
  const safeAttempts = Math.max(1, Math.min(attempts, STORAGE_CLEANUP_MAX_ATTEMPTS));
  const delaySec = Math.min(1800, 30 * Math.pow(2, safeAttempts - 1));
  return new Date(nowMs + delaySec * 1000).toISOString();
}

export async function removeStoragePrefixRecursively(
  bucketClient: StorageBucketClientLike,
  rootPrefix: string
): Promise<void> {
  if (typeof bucketClient?.list !== 'function' || typeof bucketClient?.remove !== 'function') {
    return;
  }
  const queue: Array<{ prefix: string; depth: number }> = [{ prefix: rootPrefix, depth: 0 }];
  const visited = new Set<string>();
  const filesToRemove: string[] = [];

  while (queue.length > 0 && visited.size < 50) {
    const current = queue.shift()!;
    if (visited.has(current.prefix)) continue;
    visited.add(current.prefix);

    const { data: items, error } = await bucketClient.list(current.prefix, { limit: 100 });
    if (error || !Array.isArray(items) || items.length === 0) continue;

    for (const item of items) {
      const name = typeof item?.name === 'string' ? item.name.trim() : '';
      if (!name || name === '.' || name === '..' || name.includes('..')) continue;
      const fullPath = `${current.prefix}/${name}`;
      if (item.id === null && current.depth < 3) {
        queue.push({ prefix: fullPath, depth: current.depth + 1 });
      } else {
        filesToRemove.push(fullPath);
      }
    }
  }

  for (let i = 0; i < filesToRemove.length; i += STORAGE_REMOVE_BATCH_SIZE) {
    const batch = filesToRemove.slice(i, i + STORAGE_REMOVE_BATCH_SIZE);
    if (batch.length > 0) {
      await bucketClient.remove(batch);
    }
  }
}

export function isSafeCleanupQueuePath(
  bucket: string,
  objectPath: string,
  ownerUserId: string | null
): boolean {
  if (!bucket || !objectPath || objectPath.startsWith('/') || objectPath.includes('..')) {
    return false;
  }
  if (!STORAGE_UUID_PATH_REGEX.test(objectPath)) {
    return false;
  }
  if (ownerUserId && bucket !== 'chat-media') {
    return objectPath.startsWith(`${ownerUserId}/`);
  }
  return true;
}

type QueueRow = {
  id?: string;
  bucket?: string;
  object_path?: string;
  attempt_count?: number;
  owner_user_id?: string | null;
};

type QueueTableLike = {
  select?: (cols: string) => {
    eq?: (c1: string, v1: string) => {
      eq?: (c2: string, v2: string) => {
        limit?: (n: number) => Promise<{ data?: QueueRow[] | null; error?: unknown }>;
      };
      lt?: (c2: string, v2: number) => {
        or?: (expr: string) => {
          limit?: (n: number) => Promise<{ data?: QueueRow[] | null; error?: unknown }>;
        };
        limit?: (n: number) => Promise<{ data?: QueueRow[] | null; error?: unknown }>;
      };
      limit?: (n: number) => Promise<{ data?: QueueRow[] | null; error?: unknown }>;
    };
  };
  update?: (vals: Record<string, unknown>) => {
    in?: (col: string, ids: string[]) => Promise<{ error?: unknown }>;
    eq?: (col: string, id: string) => Promise<{ error?: unknown }>;
  };
};

async function markQueueRowsFailed(
  queueClientFactory: () => QueueTableLike | undefined,
  failedEntries: Array<{ id: string; attempts: number; errorMsg: string }>,
  nowMs: number
): Promise<void> {
  for (const failed of failedEntries) {
    const isRejectedPath = failed.errorMsg === 'rejected_unsafe_storage_path';
    const hasAttemptsLeft = !isRejectedPath && failed.attempts < STORAGE_CLEANUP_MAX_ATTEMPTS;
    const payload: Record<string, unknown> = {
      status: 'failed',
      attempt_count: failed.attempts,
      last_error: failed.errorMsg,
      next_retry_at: hasAttemptsLeft ? computeStorageRetryIso(failed.attempts, nowMs) : null,
    };

    const updater = queueClientFactory()?.update?.(payload);
    let res: { error?: unknown } = { error: null };
    if (typeof updater?.eq === 'function') {
      res = await updater.eq('id', failed.id);
    } else if (typeof updater?.in === 'function') {
      res = await updater.in('id', [failed.id]);
    }
    if (res?.error) {
      console.warn('[accountCleanup] Failed to update storage_cleanup_queue failure state:', res.error);
    }
  }
}

async function processQueueBatchRows(
  queueClientFactory: () => QueueTableLike | undefined,
  storageApi: StorageApiLike,
  rows: QueueRow[],
  ownerFilterVal: string | null,
  nowMs: number
): Promise<{ deletedCount: number; failedCount: number }> {
  const byBucket = new Map<string, Array<{ id: string; path: string; attempts: number }>>();
  const rejectedEntries: Array<{ id: string; attempts: number; errorMsg: string }> = [];

  for (const row of rows) {
    const id = typeof row.id === 'string' ? row.id : '';
    const bucket = typeof row.bucket === 'string' ? row.bucket.trim() : '';
    const path = typeof row.object_path === 'string' ? row.object_path.trim() : '';
    const attempts =
      typeof row.attempt_count === 'number' && Number.isFinite(row.attempt_count) && row.attempt_count >= 0
        ? row.attempt_count
        : 0;

    const effectiveOwnerId = ownerFilterVal ?? row.owner_user_id ?? null;

    if (!isSafeCleanupQueuePath(bucket, path, effectiveOwnerId)) {
      if (id) {
        rejectedEntries.push({
          id,
          attempts: attempts + 1,
          errorMsg: 'rejected_unsafe_storage_path',
        });
      }
      continue;
    }

    const list = byBucket.get(bucket) || [];
    list.push({ id, path, attempts });
    byBucket.set(bucket, list);
  }

  const removedIds: string[] = [];
  const failedEntries: Array<{ id: string; attempts: number; errorMsg: string }> = [
    ...rejectedEntries,
  ];

  for (const [bucket, entries] of byBucket) {
    const bucketClient = storageApi.from?.(bucket);
    if (!bucketClient || typeof bucketClient.remove !== 'function') {
      for (const e of entries) {
        if (e.id) {
          failedEntries.push({
            id: e.id,
            attempts: e.attempts + 1,
            errorMsg: `storage_bucket_unavailable:${bucket}`,
          });
        }
      }
      continue;
    }

    for (let i = 0; i < entries.length; i += STORAGE_REMOVE_BATCH_SIZE) {
      const chunk = entries.slice(i, i + STORAGE_REMOVE_BATCH_SIZE);
      const paths = Array.from(new Set(chunk.map((e) => e.path)));
      try {
        const { error: remErr } = await bucketClient.remove(paths);
        if (!remErr) {
          for (const e of chunk) {
            if (e.id) removedIds.push(e.id);
          }
        } else {
          const errMsg = sanitizeShortError(
            (remErr as { message?: unknown })?.message ?? remErr ?? 'storage_remove_failed'
          );
          for (const e of chunk) {
            if (e.id) {
              failedEntries.push({
                id: e.id,
                attempts: e.attempts + 1,
                errorMsg: errMsg || 'storage_remove_failed',
              });
            }
          }
        }
      } catch (remThrow) {
        const errMsg = sanitizeShortError(
          remThrow instanceof Error ? remThrow.message : remThrow || 'storage_remove_error'
        );
        for (const e of chunk) {
          if (e.id) {
            failedEntries.push({
              id: e.id,
              attempts: e.attempts + 1,
              errorMsg: errMsg || 'storage_remove_error',
            });
          }
        }
      }
    }
  }

  const deletedIso = new Date(nowMs).toISOString();

  if (removedIds.length > 0) {
    for (let i = 0; i < removedIds.length; i += STORAGE_REMOVE_BATCH_SIZE) {
      const idChunk = removedIds.slice(i, i + STORAGE_REMOVE_BATCH_SIZE);
      const updater = queueClientFactory()?.update?.({
        status: 'deleted',
        deleted_at: deletedIso,
        last_error: null,
        next_retry_at: null,
      });
      const res =
        typeof updater?.in === 'function' ? await updater.in('id', idChunk) : { error: null };
      if (res?.error) {
        console.warn('[accountCleanup] Failed to mark storage_cleanup_queue rows deleted:', res.error);
      }
    }
  }

  if (failedEntries.length > 0) {
    await markQueueRowsFailed(queueClientFactory, failedEntries, nowMs);
  }

  return { deletedCount: removedIds.length, failedCount: failedEntries.length };
}

export async function drainStorageCleanupQueue(
  adminClient: unknown,
  storageApi: StorageApiLike,
  ownerUserId: string,
  nowMs = Date.now(),
  options?: { bucketFilter?: string; pathContains?: string }
): Promise<{ deletedCount: number; failedCount: number }> {
  let deletedCount = 0;
  let failedCount = 0;
  try {
    const queueClientFactory = () =>
      (adminClient as { from?: (table: string) => QueueTableLike }).from?.('storage_cleanup_queue');

    const seenRowKeys = new Set<string>();

    for (let page = 0; page < STORAGE_QUEUE_MAX_PAGES; page += 1) {
      const queueClient = queueClientFactory();
      const queryStep1 = queueClient?.select?.('id, bucket, object_path, attempt_count, owner_user_id');
      const queryStep2 = queryStep1?.eq?.('owner_user_id', ownerUserId);
      const queryStep3 = queryStep2?.eq?.('status', 'pending');
      if (typeof queryStep3?.limit !== 'function') break;

      const { data: rows, error } = await queryStep3.limit(STORAGE_QUEUE_PAGE_SIZE);
      if (error || !Array.isArray(rows) || rows.length === 0) break;

      const freshRows = rows.filter((row, idx) => {
        if (options?.bucketFilter && row.bucket !== options.bucketFilter) return false;
        if (
          options?.pathContains &&
          !(typeof row.object_path === 'string' && row.object_path.includes(options.pathContains))
        ) {
          return false;
        }
        const key =
          typeof row.id === 'string' && row.id
            ? row.id
            : `${String(row.bucket || '')}:${String(row.object_path || '')}:${page}:${idx}`;
        if (seenRowKeys.has(key)) return false;
        seenRowKeys.add(key);
        return true;
      });
      if (freshRows.length === 0) break;

      const res = await processQueueBatchRows(
        queueClientFactory,
        storageApi,
        freshRows,
        ownerUserId,
        nowMs
      );
      deletedCount += res.deletedCount;
      failedCount += res.failedCount;

      if (rows.length < STORAGE_QUEUE_PAGE_SIZE) {
        break;
      }
    }
  } catch {
    // Non-fatal during transient storage queue lookup errors
  }
  return { deletedCount, failedCount };
}

/**
 * Atomically claims due 'pending', retryable 'failed', or stale 'processing' rows via
 * public.claim_pending_storage_cleanup RPC (FOR UPDATE SKIP LOCKED, defined in
 * supabase/foundation/005_p4_ops_storage_outbox.sql) to prevent concurrent workers
 * from double-deleting the same objects.
 */
export async function drainPendingStorageCleanupGlobal(
  adminClient: unknown,
  storageApi: StorageApiLike,
  limit = 200,
  nowMs = Date.now()
): Promise<{ deletedCount: number; failedCount: number }> {
  const safeLimit = Math.max(1, Math.min(limit, 500));
  const queueClientFactory = () =>
    (adminClient as { from?: (table: string) => QueueTableLike }).from?.('storage_cleanup_queue');

  const rpcFn = (
    adminClient as {
      rpc?: (
        fn: string,
        args: Record<string, unknown>
      ) => Promise<{ data?: unknown; error?: { code?: string; message?: string } | null }>;
    }
  ).rpc;

  if (typeof rpcFn !== 'function') {
    return { deletedCount: 0, failedCount: 0 };
  }

  const claimRes = await rpcFn('claim_pending_storage_cleanup', {
    p_limit: safeLimit,
    p_stale_seconds: 300,
  });
  if (claimRes?.error || !Array.isArray(claimRes?.data) || claimRes.data.length === 0) {
    return { deletedCount: 0, failedCount: 0 };
  }

  const rows = claimRes.data as QueueRow[];
  return await processQueueBatchRows(queueClientFactory, storageApi, rows, null, nowMs);
}

export async function cleanupPetPhotoObjects(
  adminClient: unknown,
  ownerId: string,
  petId: string
): Promise<void> {
  const storageApi = (adminClient as { storage?: StorageApiLike }).storage;
  if (!storageApi || typeof storageApi.from !== 'function' || !ownerId || !petId) return;
  try {
    // Strictly drain unreferenced pet-photos queued by DB RPC; never blind-delete prefix.
    await drainStorageCleanupQueue(adminClient, storageApi, ownerId, Date.now(), {
      bucketFilter: 'pet-photos',
      pathContains: `/${petId}/`,
    });
  } catch {
    // Best-effort cleanup only
  }
}

export async function cleanupUserStorageObjects(
  adminClient: unknown,
  userId: string
): Promise<void> {
  const storageApi = (adminClient as { storage?: StorageApiLike }).storage;
  if (!storageApi || typeof storageApi.from !== 'function') return;

  // 1. Drain DB-verified cleanup queue (includes unreferenced pet-photos + mutual-deleted chat-media)
  await drainStorageCleanupQueue(adminClient, storageApi, userId);

  // 2. Clean user-owned non-shared buckets only; NEVER blind-delete 'pet-photos' or 'chat-media'.
  for (const bucketName of DIRECT_USER_STORAGE_BUCKETS) {
    try {
      const bucketClient = storageApi.from(bucketName);
      await removeStoragePrefixRecursively(bucketClient, userId);
    } catch {
      // Best-effort cleanup only
    }
  }
}

export async function deleteAuthUserWithRetry(
  adminClient: unknown,
  userId: string
): Promise<{ ok: boolean; errorMessage?: string; bannedFallbackApplied?: boolean }> {
  const authAdmin = (
    adminClient as {
      auth?: {
        admin?: {
          deleteUser?: (uid: string) => Promise<{ error?: { message?: string } | null }>;
          updateUserById?: (
            uid: string,
            attrs: Record<string, unknown>
          ) => Promise<{ error?: { message?: string } | null }>;
        };
      };
    }
  ).auth?.admin;

  if (!authAdmin || typeof authAdmin.deleteUser !== 'function') {
    return { ok: false, errorMessage: 'Auth admin client unavailable' };
  }

  let lastErr = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { error } = await authAdmin.deleteUser(userId);
      if (!error) return { ok: true };
      const msg = String(error.message || '');
      if (msg.toLowerCase().includes('not found')) {
        return { ok: true };
      }
      lastErr = msg;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err || 'deleteUser failed');
    }
  }

  let bannedFallbackApplied = false;
  if (typeof authAdmin.updateUserById === 'function') {
    try {
      const { error: banErr } = await authAdmin.updateUserById(userId, {
        ban_duration: '876000h',
      });
      if (!banErr) bannedFallbackApplied = true;
    } catch {
      // Ignore secondary fallback error
    }
  }

  return {
    ok: false,
    errorMessage: lastErr || 'Auth deletion failed',
    bannedFallbackApplied,
  };
}
