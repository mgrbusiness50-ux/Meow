import type { Conversation, Pet, UserProfile } from '../types.ts';
import type { SupabaseUserAccountBundle } from './supabaseAuthService.ts';

export const OFFLINE_CACHE_KEY_PREFIX = 'meow_offline_cache_v1:';
export const OFFLINE_LAST_USER_ID_KEY = 'meow_last_user_id_v1';
export const OFFLINE_CACHE_INDEX_KEY = 'meow_offline_cache_index_v1';
export const MEDIA_CACHE_NAME = 'meow-media-cache-v1';

export const DEFAULT_OFFLINE_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days (cleared on sign-out/auth invalidation)
export const MAX_CACHED_USERS = 2;
export const MAX_SNAPSHOT_BYTES = 2_400_000; // ~2.4 MB safe localStorage budget
export const MAX_MEDIA_CACHE_ENTRIES = 60;
export const MAX_PRELOAD_IMAGES_PER_PASS = 12;

export interface OfflineCacheIndexEntry {
  userId: string;
  savedAt: number;
  lastAccessedAt: number;
  expiresAt: number;
  approxBytes: number;
}

export interface CacheableOfflineSnapshot {
  version: 1;
  savedAt: number;
  expiresAt?: number;
  lastAccessedAt?: number;
  userId: string;
  bundle: SupabaseUserAccountBundle;
  user: UserProfile;
  /** True once owner details are confirmed saved on server (even before onboardingDone). */
  ownerDetailsCompleted?: boolean;
  userPets: Pet[];
  userGroupAdoptionListing: Pet | null;
  matingPets: Pet[];
  adoptionPets: Pet[];
  savedPetIds: string[];
  contactRequests: unknown[];
  conversations: Conversation[];
  notifications: unknown[];
  healthRecords: unknown[];
  blockedUsers: unknown[];
  reports?: unknown[];
  customStickers: unknown[];
}

const sessionPreloadedUrls: string[] = [];
const sessionPreloadedUrlSet = new Set<string>();
let activePreloadTimer: ReturnType<typeof setTimeout> | null = null;
let activePreloadIdleId: number | null = null;
let isPreloadRunning = false;

function getSafeApproxByteLength(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length * 2;
}

export function sanitizeConversationForCache(conv: Conversation): Conversation {
  // Never store private chat transcripts or message text previews in localStorage
  return {
    ...conv,
    lastMessage: '',
    messages: [],
  };
}

export function sanitizeBundleForCache(
  bundle: SupabaseUserAccountBundle
): SupabaseUserAccountBundle {
  return {
    ...bundle,
    profile: bundle.profile
      ? {
          ...bundle.profile,
          email: '',
          phone: '',
        }
      : null,
    rawProfile: null,
    rawPrivateDetails: null,
  };
}

export function sanitizeUserProfileForCache(user: UserProfile): UserProfile {
  return {
    ...user,
    email: '',
    phone: '',
  };
}

export function sanitizeSnapshotForStorage<T extends CacheableOfflineSnapshot>(
  snapshot: T,
  now = Date.now(),
  ttlMs = DEFAULT_OFFLINE_CACHE_TTL_MS
): T {
  const safeExpiresAt = snapshot.expiresAt ?? now + ttlMs;
  return {
    ...snapshot,
    savedAt: snapshot.savedAt || now,
    lastAccessedAt: now,
    expiresAt: safeExpiresAt,
    bundle: sanitizeBundleForCache(snapshot.bundle),
    user: sanitizeUserProfileForCache(snapshot.user),
    conversations: Array.isArray(snapshot.conversations)
      ? snapshot.conversations.map(sanitizeConversationForCache)
      : [],
    // Keep public discovery lists bounded so mobile storage remains fast and compact
    matingPets: Array.isArray(snapshot.matingPets) ? snapshot.matingPets.slice(0, 80) : [],
    adoptionPets: Array.isArray(snapshot.adoptionPets) ? snapshot.adoptionPets.slice(0, 80) : [],
    notifications: Array.isArray(snapshot.notifications) ? snapshot.notifications.slice(0, 40) : [],
    // Never cache abuse reports locally unless needed; clear potentially sensitive report text
    reports: [],
  };
}

function readCacheIndex(storage: Storage): OfflineCacheIndexEntry[] {
  try {
    const raw = storage.getItem(OFFLINE_CACHE_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is OfflineCacheIndexEntry =>
        Boolean(entry && typeof entry.userId === 'string' && typeof entry.savedAt === 'number')
    );
  } catch {
    return [];
  }
}

function writeCacheIndex(storage: Storage, entries: OfflineCacheIndexEntry[]): void {
  try {
    storage.setItem(OFFLINE_CACHE_INDEX_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage index errors
  }
}

export function isSnapshotExpired(
  snapshot: Pick<CacheableOfflineSnapshot, 'savedAt' | 'expiresAt'>,
  now = Date.now(),
  fallbackTtlMs = DEFAULT_OFFLINE_CACHE_TTL_MS
): boolean {
  if (typeof snapshot.expiresAt === 'number' && Number.isFinite(snapshot.expiresAt)) {
    return now > snapshot.expiresAt;
  }
  return now - (snapshot.savedAt || 0) > fallbackTtlMs;
}

export function clearUserOfflineCache(
  userId?: string | null,
  storage: Storage | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined
): void {
  if (!storage) return;
  try {
    if (userId) {
      storage.removeItem(`${OFFLINE_CACHE_KEY_PREFIX}${userId}`);
      const nextIndex = readCacheIndex(storage).filter((entry) => entry.userId !== userId);
      writeCacheIndex(storage, nextIndex);
      if (storage.getItem(OFFLINE_LAST_USER_ID_KEY) === userId) {
        storage.removeItem(OFFLINE_LAST_USER_ID_KEY);
      }
    } else {
      const existingIndex = readCacheIndex(storage);
      existingIndex.forEach((entry) => {
        storage.removeItem(`${OFFLINE_CACHE_KEY_PREFIX}${entry.userId}`);
      });
      storage.removeItem(OFFLINE_CACHE_INDEX_KEY);
      storage.removeItem(OFFLINE_LAST_USER_ID_KEY);
    }
  } catch {
    // Ignore storage cleanup errors
  }
}

export function clearMediaCacheOnSignOut(): void {
  cancelScheduledDiscoveryPreload();
  sessionPreloadedUrls.length = 0;
  sessionPreloadedUrlSet.clear();
  isPreloadRunning = false;
  if (typeof caches !== 'undefined' && typeof caches.delete === 'function') {
    void caches.delete(MEDIA_CACHE_NAME).catch(() => {
      // Ignore cache deletion errors on restricted WebViews
    });
  }
}

export function saveUserOfflineSnapshot<T extends CacheableOfflineSnapshot>(
  snapshot: T,
  options?: {
    storage?: Storage;
    ttlMs?: number;
    maxBytes?: number;
    maxUsers?: number;
    now?: number;
  }
): { saved: boolean; bytes: number } {
  const storage =
    options?.storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!storage || !snapshot.userId) {
    return { saved: false, bytes: 0 };
  }

  const now = options?.now ?? Date.now();
  const ttlMs = options?.ttlMs ?? DEFAULT_OFFLINE_CACHE_TTL_MS;
  const maxBytes = options?.maxBytes ?? MAX_SNAPSHOT_BYTES;
  const maxUsers = options?.maxUsers ?? MAX_CACHED_USERS;

  let cleanSnapshot = sanitizeSnapshotForStorage(snapshot, now, ttlMs);
  let serialized = JSON.stringify(cleanSnapshot);
  let bytes = getSafeApproxByteLength(serialized);

  // If payload still exceeds budget, trim discovery feed cache cleanly
  if (bytes > maxBytes) {
    cleanSnapshot = {
      ...cleanSnapshot,
      matingPets: cleanSnapshot.matingPets.slice(0, 25),
      adoptionPets: cleanSnapshot.adoptionPets.slice(0, 25),
      notifications: cleanSnapshot.notifications.slice(0, 15),
    };
    serialized = JSON.stringify(cleanSnapshot);
    bytes = getSafeApproxByteLength(serialized);
  }

  if (bytes > maxBytes) {
    return { saved: false, bytes };
  }

  const key = `${OFFLINE_CACHE_KEY_PREFIX}${snapshot.userId}`;
  const currentIndex = readCacheIndex(storage).filter(
    (entry) => entry.userId !== snapshot.userId && !isSnapshotExpired(entry, now, ttlMs)
  );

  // Evict least-recently-accessed user caches beyond maxUsers - 1
  const sortedByLru = [...currentIndex].sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
  while (sortedByLru.length >= maxUsers) {
    const victim = sortedByLru.shift();
    if (victim) {
      try {
        storage.removeItem(`${OFFLINE_CACHE_KEY_PREFIX}${victim.userId}`);
      } catch {
        // Ignore
      }
    }
  }

  const writePayload = (): boolean => {
    try {
      storage.setItem(key, serialized);
      storage.setItem(OFFLINE_LAST_USER_ID_KEY, snapshot.userId);
      writeCacheIndex(storage, [
        ...sortedByLru,
        {
          userId: snapshot.userId,
          savedAt: cleanSnapshot.savedAt,
          lastAccessedAt: now,
          expiresAt: cleanSnapshot.expiresAt || now + ttlMs,
          approxBytes: bytes,
        },
      ]);
      return true;
    } catch {
      return false;
    }
  };

  if (writePayload()) {
    return { saved: true, bytes };
  }

  // QuotaExceeded fallback: evict older user caches and retry once
  while (sortedByLru.length > 0) {
    const oldest = sortedByLru.shift();
    if (oldest) {
      try {
        storage.removeItem(`${OFFLINE_CACHE_KEY_PREFIX}${oldest.userId}`);
      } catch {
        // Ignore
      }
    }
  }

  // Trim discovery arrays before final retry
  cleanSnapshot = {
    ...cleanSnapshot,
    matingPets: cleanSnapshot.matingPets.slice(0, 12),
    adoptionPets: cleanSnapshot.adoptionPets.slice(0, 12),
    notifications: cleanSnapshot.notifications.slice(0, 10),
  };
  serialized = JSON.stringify(cleanSnapshot);
  bytes = getSafeApproxByteLength(serialized);

  return { saved: writePayload(), bytes };
}

export function readUserOfflineSnapshot<T extends CacheableOfflineSnapshot>(
  userId: string,
  options?: {
    storage?: Storage;
    ttlMs?: number;
    now?: number;
  }
): T | null {
  const storage =
    options?.storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!storage || !userId) return null;

  const now = options?.now ?? Date.now();
  const ttlMs = options?.ttlMs ?? DEFAULT_OFFLINE_CACHE_TTL_MS;
  const key = `${OFFLINE_CACHE_KEY_PREFIX}${userId}`;

  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T;
    if (!parsed || parsed.version !== 1 || parsed.userId !== userId || !parsed.user?.id) {
      return null;
    }
    const hasRestorableState =
      Boolean(parsed.bundle?.onboardingDone) ||
      Boolean(
        parsed.ownerDetailsCompleted &&
          parsed.user?.name?.trim() &&
          parsed.user?.city?.trim()
      );
    if (!hasRestorableState) {
      return null;
    }

    if (isSnapshotExpired(parsed, now, ttlMs)) {
      clearUserOfflineCache(userId, storage);
      return null;
    }

    // Touch LRU access timestamp in index
    const index = readCacheIndex(storage);
    const updatedIndex = index.map((entry) =>
      entry.userId === userId ? { ...entry, lastAccessedAt: now } : entry
    );
    if (updatedIndex.some((entry) => entry.userId === userId)) {
      writeCacheIndex(storage, updatedIndex);
    }

    // Enforce stripped messages on read as well (defense in depth)
    return {
      ...parsed,
      conversations: Array.isArray(parsed.conversations)
        ? parsed.conversations.map(sanitizeConversationForCache)
        : [],
    };
  } catch {
    return null;
  }
}

export function shouldAvoidBackgroundPreload(): boolean {
  if (typeof navigator === 'undefined') return true;
  if (navigator.onLine === false) return true;
  const navWithPerf = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
    deviceMemory?: number;
  };
  const conn = navWithPerf.connection;
  if (conn?.saveData) return true;
  if (conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') return true;
  // Conserve RAM & battery on budget Android devices (<= 2 GB RAM)
  if (typeof navWithPerf.deviceMemory === 'number' && navWithPerf.deviceMemory <= 2) {
    return true;
  }
  return false;
}

export function collectPreloadablePetImageUrls(
  pets: Pet[],
  limit = MAX_PRELOAD_IMAGES_PER_PASS
): string[] {
  const urls: string[] = [];
  for (const pet of pets) {
    if (!pet) continue;
    const candidates = [pet.photos?.[0], ...(pet.sharedGroupPhotos || []).slice(0, 1)];
    for (const raw of candidates) {
      const clean = typeof raw === 'string' ? raw.trim() : '';
      if (!clean) continue;
      if (clean.startsWith('data:') || clean.startsWith('blob:')) continue;
      if (!clean.startsWith('https://') && !clean.startsWith('http://') && !clean.startsWith('/')) {
        continue;
      }
      if (sessionPreloadedUrlSet.has(clean)) continue;
      urls.push(clean);
      if (urls.length >= limit) return urls;
    }
  }
  return urls;
}

function recordSessionPreloadedUrl(url: string): void {
  if (sessionPreloadedUrlSet.has(url)) return;
  sessionPreloadedUrlSet.add(url);
  sessionPreloadedUrls.push(url);
  if (sessionPreloadedUrls.length > 120) {
    const oldest = sessionPreloadedUrls.shift();
    if (oldest) sessionPreloadedUrlSet.delete(oldest);
  }
}

async function cacheImageUrlBounded(url: string): Promise<void> {
  if (typeof fetch !== 'function') return;
  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(MEDIA_CACHE_NAME);
      const existing = await cache.match(url);
      if (!existing) {
        const res = await fetch(url, { mode: 'no-cors' } as RequestInit);
        if (res && (res.ok || res.type === 'opaque')) {
          await cache.put(url, res.clone());
          const keys = await cache.keys();
          let excessCount = keys.length - MAX_MEDIA_CACHE_ENTRIES;
          for (let idx = 0; idx < excessCount; idx += 1) {
            await cache.delete(keys[idx]);
          }
        }
      }
      recordSessionPreloadedUrl(url);
      return;
    }
    await fetch(url, { mode: 'no-cors' } as RequestInit);
    recordSessionPreloadedUrl(url);
  } catch {
    // Non-critical background cache error; ignore silently
  }
}

export function cancelScheduledDiscoveryPreload(): void {
  if (activePreloadTimer !== null) {
    clearTimeout(activePreloadTimer);
    activePreloadTimer = null;
  }
  if (
    activePreloadIdleId !== null &&
    typeof window !== 'undefined' &&
    typeof (window as unknown as { cancelIdleCallback?: (id: number) => void })
      .cancelIdleCallback === 'function'
  ) {
    (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(
      activePreloadIdleId
    );
    activePreloadIdleId = null;
  }
}

export function scheduleDiscoveryAssetPreload(pets: Pet[]): void {
  if (isPreloadRunning || shouldAvoidBackgroundPreload()) return;
  const urls = collectPreloadablePetImageUrls(pets);
  if (urls.length === 0) return;

  cancelScheduledDiscoveryPreload();

  const runBatches = async () => {
    if (isPreloadRunning || shouldAvoidBackgroundPreload()) return;
    isPreloadRunning = true;
    try {
      const batchSize = 2;
      for (let i = 0; i < urls.length; i += batchSize) {
        if (shouldAvoidBackgroundPreload()) break;
        const batch = urls.slice(i, i + batchSize);
        await Promise.all(batch.map((url) => cacheImageUrlBounded(url)));
        if (i + batchSize < urls.length) {
          await new Promise((resolve) => setTimeout(resolve, 140));
        }
      }
    } finally {
      isPreloadRunning = false;
    }
  };

  const win =
    typeof window !== 'undefined'
      ? (window as unknown as {
          requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
        })
      : undefined;

  if (win && typeof win.requestIdleCallback === 'function') {
    activePreloadIdleId = win.requestIdleCallback(
      () => {
        activePreloadIdleId = null;
        void runBatches();
      },
      { timeout: 1500 }
    );
  } else {
    activePreloadTimer = setTimeout(() => {
      activePreloadTimer = null;
      void runBatches();
    }, 450);
  }
}

export function resetPreloadSessionStateForTests(): void {
  cancelScheduledDiscoveryPreload();
  sessionPreloadedUrls.length = 0;
  sessionPreloadedUrlSet.clear();
  isPreloadRunning = false;
}
