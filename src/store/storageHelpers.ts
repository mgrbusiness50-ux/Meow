// ============================================================================
// Meow Store: Safe localStorage / sessionStorage Persistence Helpers
// Extracted from src/state.ts to centralize storage keys and eliminate inline
// parsing IIFEs while keeping runtime behavior 100% identical.
// ============================================================================

export const SPLASH_MIN_DURATION_MS = 2000;
export const SPLASH_MAX_WAIT_MS = 15000;
export const OTA_DISMISSED_VERSION_STORAGE_KEY = 'meow_dismissed_ota_version';
export const OTA_AUTO_CHECK_COOLDOWN_MS = 10 * 60 * 1000;
export const CHAT_DRAFTS_STORAGE_KEY = 'meow_chat_drafts_v1';
export const CLINIC_NOTIFY_STORAGE_KEY = 'meow_clinic_notify_v1';
export const STORE_NOTIFY_STORAGE_KEY = 'meow_store_notify_v1';
export const SENT_MATING_GREETINGS_STORAGE_KEY = 'meow_sent_mating_greetings_v1';
export const RECENT_STICKERS_STORAGE_KEY = 'meow_recent_sticker_ids_v1';
export const FAVORITE_STICKERS_STORAGE_KEY = 'meow_favorite_sticker_ids_v1';
export const READ_NOTIFICATION_IDS_STORAGE_KEY = 'meow_read_notification_ids_v1';
export const DISMISSED_NOTIFICATION_IDS_STORAGE_KEY = 'meow_dismissed_notification_ids_v1';
export const REQUEST_STATUSES_STORAGE_KEY = 'meow_request_statuses_v1';
export const CELEBRATED_APPROVALS_STORAGE_KEY = 'meow_celebrated_approvals_v1';

export function readStoredBooleanFlag(key: string): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

export function writeStoredBooleanFlag(key: string, value: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (value) {
      localStorage.setItem(key, 'true');
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

export function readStoredStringArray(key: string): string[] {
  try {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
    const parsed = JSON.parse(localStorage.getItem(key) || '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function readStoredStringSet(key: string): Set<string> {
  return new Set(readStoredStringArray(key));
}

export function readStoredRecord<T extends Record<string, unknown>>(key: string): T {
  try {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return {} as T;
    const parsed = JSON.parse(localStorage.getItem(key) || '{}') as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as T)
      : ({} as T);
  } catch {
    return {} as T;
  }
}

export function readStoredDismissedOtaVersion(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const val = localStorage.getItem(OTA_DISMISSED_VERSION_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function writeStoredDismissedOtaVersion(key: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (key) {
      localStorage.setItem(OTA_DISMISSED_VERSION_STORAGE_KEY, key);
    } else {
      localStorage.removeItem(OTA_DISMISSED_VERSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function readStoredChatDrafts(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    if (typeof localStorage === 'undefined') return map;
    const raw = localStorage.getItem(CHAT_DRAFTS_STORAGE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof k === 'string' && k && typeof v === 'string' && v) {
          map.set(k, v);
        }
      }
    }
  } catch {
    // Ignore malformed draft storage
  }
  return map;
}

export function writeStoredChatDrafts(drafts: Map<string, string>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (drafts.size === 0) {
      localStorage.removeItem(CHAT_DRAFTS_STORAGE_KEY);
      return;
    }
    const serialized: Record<string, string> = {};
    for (const [k, v] of drafts.entries()) {
      if (k && v) serialized[k] = v;
    }
    localStorage.setItem(CHAT_DRAFTS_STORAGE_KEY, JSON.stringify(serialized));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}
