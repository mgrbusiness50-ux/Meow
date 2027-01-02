import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
} from './notificationService.ts';
import {
  NativePushNotificationsPlugin,
  PushPermissionState,
  resolveNativePushPlugin,
} from './pushNotificationService.ts';

export type ManagedPermissionId = 'notifications' | 'microphone';

export type MeowPermissionStatus =
  | 'prompt'
  | 'prompt-with-rationale'
  | 'granted'
  | 'permanently-denied';

export type PermissionModalKind = 'notifications' | 'microphone';
export type PermissionModalPhase = 'permanently-denied';

export interface NativeMeowPermissionSingleResult {
  permission: ManagedPermissionId;
  state: MeowPermissionStatus | 'denied';
  granted: boolean;
  canRequestAgain: boolean;
  permanentlyDenied: boolean;
  androidApiLevel?: number;
}

export interface NativeMeowPermissionsStatusResult {
  microphone: MeowPermissionStatus | 'denied';
  notifications: MeowPermissionStatus | 'denied';
  askedMicrophone?: boolean;
  askedNotifications?: boolean;
  androidApiLevel?: number;
}

export interface NativeMeowPermissionsPlugin {
  checkPermissions: () => Promise<NativeMeowPermissionsStatusResult>;
  requestMicrophonePermission: () => Promise<NativeMeowPermissionSingleResult>;
  requestNotificationsPermission: () => Promise<NativeMeowPermissionSingleResult>;
  recheckAfterSettings?: (options: {
    permission: ManagedPermissionId;
  }) => Promise<NativeMeowPermissionSingleResult>;
  openAppSettings: (options?: {
    permission?: ManagedPermissionId;
  }) => Promise<{ opened?: boolean; screen?: string }>;
}

export interface PermissionEnvironmentAdapter {
  isAndroidNative?: () => boolean;
  getNativePermissionsPlugin?: () => NativeMeowPermissionsPlugin | null;
  getPushPlugin?: () => NativePushNotificationsPlugin | null;
  getBrowserNotificationPermission?: () => NotificationPermission | 'unsupported';
  requestBrowserNotificationPermission?: () => Promise<NotificationPermission | 'unsupported'>;
  queryBrowserMicrophonePermission?: () => Promise<'prompt' | 'granted' | 'denied' | 'unsupported'>;
  probeMicrophoneAccess?: () => Promise<{
    granted: boolean;
    errorName?: string;
    elapsedMs?: number;
  }>;
  openNativeAppSettings?: () => Promise<boolean>;
  now?: () => number;
  storage?: Storage | null;
}

interface StoredPermissionRecord {
  status: MeowPermissionStatus;
  softDenialCount: number;
  hasAskedOnce: boolean;
  lastPromptAt: number;
}

export interface StoredPermissionPolicyState {
  version: 2;
  startupSequenceCompleted: boolean;
  startupSequenceCompletedAt: number;
  notifications: StoredPermissionRecord;
  microphone: StoredPermissionRecord;
}

export interface PermissionRequestOutcome {
  permission: ManagedPermissionId;
  status: MeowPermissionStatus;
  granted: boolean;
  canRetry: boolean;
  permanentlyDenied: boolean;
  shouldOpenSettingsGuide: boolean;
}

export interface OpenSettingsResult {
  openedNative: boolean;
  instructionsAr: string;
}

export const PERMISSION_POLICY_STORAGE_KEY = 'meow_permission_policy_v2';
export const ANDROID_SETTINGS_INSTRUCTIONS_AR =
  'افتح إعدادات الهاتف ← التطبيقات ← Meow ← الأذونات، وفعّل الإذن المطلوب ثم ارجع للتطبيق.';
const INSTANT_OS_SUPPRESSED_THRESHOLD_MS = 220;

let cachedNativePermissionsPlugin: NativeMeowPermissionsPlugin | null = null;
let activeEnvAdapter: PermissionEnvironmentAdapter | null = null;

function createDefaultRecord(): StoredPermissionRecord {
  return {
    status: 'prompt',
    softDenialCount: 0,
    hasAskedOnce: false,
    lastPromptAt: 0,
  };
}

function createDefaultPolicyState(): StoredPermissionPolicyState {
  return {
    version: 2,
    startupSequenceCompleted: false,
    startupSequenceCompletedAt: 0,
    notifications: createDefaultRecord(),
    microphone: createDefaultRecord(),
  };
}

let inMemoryPolicyState: StoredPermissionPolicyState = createDefaultPolicyState();

function nowMs(): number {
  return activeEnvAdapter?.now ? activeEnvAdapter.now() : Date.now();
}

function getStorage(): Storage | null {
  if (activeEnvAdapter && 'storage' in activeEnvAdapter) {
    return activeEnvAdapter.storage ?? null;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted WebView/storage errors
  }
  return null;
}

export function isAndroidNativePermissionEnv(): boolean {
  if (activeEnvAdapter?.isAndroidNative) {
    return activeEnvAdapter.isAndroidNative();
  }
  try {
    return (
      typeof Capacitor !== 'undefined' &&
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === 'android'
    );
  } catch {
    return false;
  }
}

function normalizeNativeOsStatus(
  rawState: string | undefined,
  prev?: StoredPermissionRecord
): MeowPermissionStatus {
  if (rawState === 'granted') return 'granted';
  if (rawState === 'permanently-denied' || rawState === 'denied') return 'permanently-denied';
  if (rawState === 'prompt-with-rationale') return 'prompt-with-rationale';
  if (rawState === 'prompt') {
    return prev && prev.status === 'permanently-denied' ? 'permanently-denied' : 'prompt';
  }
  return prev?.status ?? 'prompt';
}

function sanitizeRecord(raw: unknown): StoredPermissionRecord {
  const def = createDefaultRecord();
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Partial<StoredPermissionRecord>;
  const validStatus: MeowPermissionStatus =
    r.status === 'granted' ||
    r.status === 'prompt-with-rationale' ||
    r.status === 'permanently-denied' ||
    r.status === 'prompt'
      ? r.status
      : 'prompt';
  return {
    status: validStatus,
    softDenialCount:
      typeof r.softDenialCount === 'number' && Number.isFinite(r.softDenialCount) && r.softDenialCount >= 0
        ? Math.floor(r.softDenialCount)
        : 0,
    hasAskedOnce: Boolean(r.hasAskedOnce),
    lastPromptAt: typeof r.lastPromptAt === 'number' && Number.isFinite(r.lastPromptAt) ? r.lastPromptAt : 0,
  };
}

export function loadPermissionPolicyState(): StoredPermissionPolicyState {
  const storage = getStorage();
  if (!storage) {
    return {
      ...inMemoryPolicyState,
      notifications: { ...inMemoryPolicyState.notifications },
      microphone: { ...inMemoryPolicyState.microphone },
    };
  }
  try {
    const raw = storage.getItem(PERMISSION_POLICY_STORAGE_KEY);
    if (!raw) {
      return createDefaultPolicyState();
    }
    const parsed = JSON.parse(raw) as Partial<StoredPermissionPolicyState>;
    const normalized: StoredPermissionPolicyState = {
      version: 2,
      startupSequenceCompleted: Boolean(parsed.startupSequenceCompleted),
      startupSequenceCompletedAt:
        typeof parsed.startupSequenceCompletedAt === 'number' &&
        Number.isFinite(parsed.startupSequenceCompletedAt)
          ? parsed.startupSequenceCompletedAt
          : 0,
      notifications: sanitizeRecord(parsed.notifications),
      microphone: sanitizeRecord(parsed.microphone),
    };
    inMemoryPolicyState = normalized;
    return {
      ...normalized,
      notifications: { ...normalized.notifications },
      microphone: { ...normalized.microphone },
    };
  } catch {
    return createDefaultPolicyState();
  }
}

export function savePermissionPolicyState(next: StoredPermissionPolicyState): void {
  inMemoryPolicyState = {
    ...next,
    notifications: { ...next.notifications },
    microphone: { ...next.microphone },
  };
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(PERMISSION_POLICY_STORAGE_KEY, JSON.stringify(inMemoryPolicyState));
  } catch {
    // Non-fatal
  }
}

export function setPermissionEnvironmentAdapterForTests(
  adapter: PermissionEnvironmentAdapter | null
): void {
  activeEnvAdapter = adapter;
  cachedNativePermissionsPlugin = null;
}

export function resetPermissionPolicyStateForTests(): void {
  inMemoryPolicyState = createDefaultPolicyState();
  const storage = getStorage();
  try {
    storage?.removeItem(PERMISSION_POLICY_STORAGE_KEY);
    storage?.removeItem('meow_permission_policy_v1');
  } catch {
    // Ignore
  }
}

export function hasCompletedStartupPermissionsSequence(): boolean {
  return loadPermissionPolicyState().startupSequenceCompleted;
}

export function getStoredPermissionRecord(permission: ManagedPermissionId): StoredPermissionRecord {
  return loadPermissionPolicyState()[permission];
}

export function getNativePermissionsPlugin(): NativeMeowPermissionsPlugin | null {
  if (activeEnvAdapter?.getNativePermissionsPlugin) {
    return activeEnvAdapter.getNativePermissionsPlugin();
  }
  if (!isAndroidNativePermissionEnv()) return null;
  if (cachedNativePermissionsPlugin) return cachedNativePermissionsPlugin;
  try {
    const capPlugins = (
      Capacitor as unknown as {
        Plugins?: { MeowPermissions?: NativeMeowPermissionsPlugin };
      }
    ).Plugins;
    if (capPlugins?.MeowPermissions) {
      cachedNativePermissionsPlugin = capPlugins.MeowPermissions;
      return cachedNativePermissionsPlugin;
    }
    const globalPlugin =
      typeof globalThis !== 'undefined'
        ? (
            globalThis as unknown as {
              Capacitor?: { Plugins?: { MeowPermissions?: NativeMeowPermissionsPlugin } };
            }
          ).Capacitor?.Plugins?.MeowPermissions
        : undefined;
    if (globalPlugin) {
      cachedNativePermissionsPlugin = globalPlugin;
      return cachedNativePermissionsPlugin;
    }
    cachedNativePermissionsPlugin = registerPlugin<NativeMeowPermissionsPlugin>('MeowPermissions');
    return cachedNativePermissionsPlugin;
  } catch {
    return null;
  }
}

function getPushPlugin(): NativePushNotificationsPlugin | null {
  if (activeEnvAdapter?.getPushPlugin) {
    return activeEnvAdapter.getPushPlugin();
  }
  return resolveNativePushPlugin();
}

async function queryBrowserMicState(): Promise<'prompt' | 'granted' | 'denied' | 'unsupported'> {
  if (activeEnvAdapter?.queryBrowserMicrophonePermission) {
    return activeEnvAdapter.queryBrowserMicrophonePermission();
  }
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.permissions &&
      typeof navigator.permissions.query === 'function'
    ) {
      const result = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      });
      if (result?.state === 'granted' || result?.state === 'denied' || result?.state === 'prompt') {
        return result.state;
      }
    }
  } catch {
    // Some WebViews disallow permissions.query for microphone
  }
  return 'unsupported';
}

function resolveBrowserNotifPerm(): NotificationPermission | 'unsupported' {
  if (activeEnvAdapter?.getBrowserNotificationPermission) {
    return activeEnvAdapter.getBrowserNotificationPermission();
  }
  return getBrowserNotificationPermission();
}

async function askBrowserNotifPerm(): Promise<NotificationPermission | 'unsupported'> {
  if (activeEnvAdapter?.requestBrowserNotificationPermission) {
    return activeEnvAdapter.requestBrowserNotificationPermission();
  }
  return requestBrowserNotificationPermission();
}

function mapLegacyPushStateToPolicy(
  nativeState: PushPermissionState,
  prev: StoredPermissionRecord
): MeowPermissionStatus {
  if (nativeState === 'granted') return 'granted';
  if (nativeState === 'denied') return 'permanently-denied';
  if (nativeState === 'prompt-with-rationale') return 'prompt-with-rationale';
  return prev.softDenialCount > 0 ? 'prompt-with-rationale' : 'prompt';
}

/**
 * Checks the ACTUAL Android / Browser OS permission state without assuming grant.
 */
export async function syncPermissionStatusFromOs(
  permission: ManagedPermissionId
): Promise<MeowPermissionStatus> {
  const nativePerms = getNativePermissionsPlugin();
  if (nativePerms && typeof nativePerms.checkPermissions === 'function') {
    try {
      const osStatus = await nativePerms.checkPermissions();
      const latest = loadPermissionPolicyState();
      const rawValue = permission === 'microphone' ? osStatus.microphone : osStatus.notifications;
      const mapped = normalizeNativeOsStatus(rawValue);
      latest[permission] = {
        ...latest[permission],
        status: mapped,
        softDenialCount: mapped === 'granted' ? 0 : latest[permission].softDenialCount,
        hasAskedOnce: mapped !== 'prompt' ? true : latest[permission].hasAskedOnce,
      };
      savePermissionPolicyState(latest);
      return mapped;
    } catch {
      // Fall through to legacy / browser checks if bridge method throws
    }
  }

  const current = loadPermissionPolicyState();
  const prev = current[permission];

  if (permission === 'notifications') {
    const pushPlugin = getPushPlugin();
    if (pushPlugin && typeof pushPlugin.checkPermissions === 'function') {
      try {
        const res = await pushPlugin.checkPermissions();
        const latest = loadPermissionPolicyState();
        const latestPrev = latest.notifications;
        const mapped = mapLegacyPushStateToPolicy(res.receive, latestPrev);
        latest.notifications = {
          ...latestPrev,
          status: mapped,
          softDenialCount: mapped === 'granted' ? 0 : latestPrev.softDenialCount,
          hasAskedOnce: mapped === 'granted' || mapped === 'permanently-denied' ? true : latestPrev.hasAskedOnce,
        };
        savePermissionPolicyState(latest);
        return mapped;
      } catch {
        return prev.status;
      }
    }

    const browserPerm = resolveBrowserNotifPerm();
    const latest = loadPermissionPolicyState();
    const latestPrev = latest.notifications;
    if (browserPerm === 'granted') {
      latest.notifications = {
        ...latestPrev,
        status: 'granted',
        softDenialCount: 0,
        hasAskedOnce: true,
      };
    } else if (browserPerm === 'denied') {
      latest.notifications = {
        ...latestPrev,
        status: 'permanently-denied',
        hasAskedOnce: true,
      };
    } else if (browserPerm === 'default') {
      latest.notifications = {
        ...latestPrev,
        status: latestPrev.softDenialCount > 0 ? 'prompt-with-rationale' : 'prompt',
      };
    }
    savePermissionPolicyState(latest);
    return latest.notifications.status;
  }

  // Microphone fallback when native MeowPermissionsPlugin is not present (Web/Desktop)
  const micQuery = await queryBrowserMicState();
  const latestMicState = loadPermissionPolicyState();
  const latestMicPrev = latestMicState.microphone;
  if (micQuery === 'granted') {
    latestMicState.microphone = {
      ...latestMicPrev,
      status: 'granted',
      softDenialCount: 0,
      hasAskedOnce: true,
    };
    savePermissionPolicyState(latestMicState);
    return 'granted';
  }

  if (micQuery === 'prompt') {
    if (latestMicPrev.status === 'permanently-denied') {
      return 'permanently-denied';
    }
    latestMicState.microphone = {
      ...latestMicPrev,
      status: latestMicPrev.softDenialCount > 0 ? 'prompt-with-rationale' : 'prompt',
    };
    savePermissionPolicyState(latestMicState);
    return latestMicState.microphone.status;
  }

  if (micQuery === 'denied') {
    const isNative = isAndroidNativePermissionEnv();
    const resolved: MeowPermissionStatus =
      isNative &&
      latestMicPrev.softDenialCount === 1 &&
      latestMicPrev.status === 'prompt-with-rationale'
        ? 'prompt-with-rationale'
        : 'permanently-denied';
    latestMicState.microphone = {
      ...latestMicPrev,
      status: resolved,
      hasAskedOnce: true,
    };
    savePermissionPolicyState(latestMicState);
    return resolved;
  }

  return latestMicPrev.status;
}

export async function refreshAllPermissionsFromOs(): Promise<{
  notifications: MeowPermissionStatus;
  microphone: MeowPermissionStatus;
}> {
  const microphone = await syncPermissionStatusFromOs('microphone');
  const notifications = await syncPermissionStatusFromOs('notifications');
  return { microphone, notifications };
}

function buildOutcome(
  permission: ManagedPermissionId,
  status: MeowPermissionStatus
): PermissionRequestOutcome {
  return {
    permission,
    status,
    granted: status === 'granted',
    canRetry: status === 'prompt' || status === 'prompt-with-rationale',
    permanentlyDenied: status === 'permanently-denied',
    shouldOpenSettingsGuide: status === 'permanently-denied',
  };
}

/**
 * Triggers Android's official RECORD_AUDIO Runtime Permission Dialog (or verifies real status).
 * Never treats microphone as granted unless verified by Android / getUserMedia.
 */
export async function requestMicrophonePermissionWithPolicy(): Promise<PermissionRequestOutcome> {
  const currentStatus = await syncPermissionStatusFromOs('microphone');
  if (currentStatus === 'granted') {
    return buildOutcome('microphone', 'granted');
  }
  if (currentStatus === 'permanently-denied') {
    return buildOutcome('microphone', 'permanently-denied');
  }

  const nativePerms = getNativePermissionsPlugin();
  if (nativePerms && typeof nativePerms.requestMicrophonePermission === 'function') {
    try {
      const res = await nativePerms.requestMicrophonePermission();
      const verified = await syncPermissionStatusFromOs('microphone');
      const resolved =
        verified === 'granted' || res.granted
          ? verified === 'granted'
            ? 'granted'
            : normalizeNativeOsStatus(res.state)
          : normalizeNativeOsStatus(res.state);

      const state = loadPermissionPolicyState();
      state.microphone = {
        status: resolved,
        softDenialCount:
          resolved === 'granted'
            ? 0
            : resolved === 'prompt-with-rationale'
              ? state.microphone.softDenialCount + 1
              : Math.max(2, state.microphone.softDenialCount + 1),
        hasAskedOnce: true,
        lastPromptAt: nowMs(),
      };
      savePermissionPolicyState(state);
      return buildOutcome('microphone', resolved);
    } catch {
      return buildOutcome('microphone', loadPermissionPolicyState().microphone.status);
    }
  }

  // Web / non-native fallback: caller triggers getUserMedia on user gesture
  return buildOutcome('microphone', currentStatus);
}

/**
 * Triggers Android's official POST_NOTIFICATIONS Runtime Permission Dialog (on Android 13+)
 * or Browser Notification.requestPermission fallback on Web.
 */
export async function requestNotificationPermissionWithPolicy(): Promise<PermissionRequestOutcome> {
  const currentStatus = await syncPermissionStatusFromOs('notifications');
  if (currentStatus === 'granted') {
    return buildOutcome('notifications', 'granted');
  }
  if (currentStatus === 'permanently-denied') {
    return buildOutcome('notifications', 'permanently-denied');
  }

  const nativePerms = getNativePermissionsPlugin();
  if (nativePerms && typeof nativePerms.requestNotificationsPermission === 'function') {
    try {
      const res = await nativePerms.requestNotificationsPermission();
      const verified = await syncPermissionStatusFromOs('notifications');
      const resolved =
        verified === 'granted' || res.granted
          ? verified === 'granted'
            ? 'granted'
            : normalizeNativeOsStatus(res.state)
          : normalizeNativeOsStatus(res.state);

      const state = loadPermissionPolicyState();
      state.notifications = {
        status: resolved,
        softDenialCount:
          resolved === 'granted'
            ? 0
            : resolved === 'prompt-with-rationale'
              ? state.notifications.softDenialCount + 1
              : Math.max(2, state.notifications.softDenialCount + 1),
        hasAskedOnce: true,
        lastPromptAt: nowMs(),
      };
      savePermissionPolicyState(state);
      return buildOutcome('notifications', resolved);
    } catch {
      return buildOutcome('notifications', loadPermissionPolicyState().notifications.status);
    }
  }

  const state = loadPermissionPolicyState();
  state.notifications.hasAskedOnce = true;
  state.notifications.lastPromptAt = nowMs();

  const pushPlugin = getPushPlugin();
  if (pushPlugin && typeof pushPlugin.requestPermissions === 'function') {
    try {
      const res = await pushPlugin.requestPermissions();
      const mapped = mapLegacyPushStateToPolicy(res.receive, state.notifications);
      if (mapped === 'granted') {
        state.notifications.status = 'granted';
        state.notifications.softDenialCount = 0;
        savePermissionPolicyState(state);
        return buildOutcome('notifications', 'granted');
      }
      if (mapped === 'prompt-with-rationale' || (mapped === 'prompt' && state.notifications.softDenialCount === 0)) {
        state.notifications.softDenialCount += 1;
        state.notifications.status = 'prompt-with-rationale';
        savePermissionPolicyState(state);
        return buildOutcome('notifications', 'prompt-with-rationale');
      }
      state.notifications.status = 'permanently-denied';
      savePermissionPolicyState(state);
      return buildOutcome('notifications', 'permanently-denied');
    } catch {
      savePermissionPolicyState(state);
      return buildOutcome('notifications', state.notifications.status);
    }
  }

  // Browser Notification API fallback (Web/PWA)
  const browserRes = await askBrowserNotifPerm();
  if (browserRes === 'granted') {
    state.notifications.status = 'granted';
    state.notifications.softDenialCount = 0;
    savePermissionPolicyState(state);
    return buildOutcome('notifications', 'granted');
  }
  if (browserRes === 'denied') {
    state.notifications.status = 'permanently-denied';
    state.notifications.softDenialCount += 1;
    savePermissionPolicyState(state);
    return buildOutcome('notifications', 'permanently-denied');
  }

  state.notifications.softDenialCount += 1;
  state.notifications.status = 'prompt-with-rationale';
  savePermissionPolicyState(state);
  return buildOutcome('notifications', 'prompt-with-rationale');
}

/**
 * First-run startup permission check:
 * - Only requests POST_NOTIFICATIONS automatically on Android 13+ (when never asked).
 * - Keeps RECORD_AUDIO strictly contextual (requested only when the user taps record
 *   in Chat) to respect privacy and reduce startup prompt fatigue on all Android tiers.
 */
export async function runStartupPermissionsSequenceIfNeeded(): Promise<{
  ran: boolean;
  microphone?: PermissionRequestOutcome;
  notifications?: PermissionRequestOutcome;
}> {
  const current = loadPermissionPolicyState();
  if (current.startupSequenceCompleted) {
    return { ran: false };
  }
  if (!isAndroidNativePermissionEnv()) {
    return { ran: false };
  }

  // Passive sync for microphone status — never prompt RECORD_AUDIO on app launch
  const micInitial = await syncPermissionStatusFromOs('microphone');
  const micOutcome = buildOutcome('microphone', micInitial);

  // Only prompt POST_NOTIFICATIONS automatically on Android 13+ if never asked before ('prompt')
  const notifInitial = await syncPermissionStatusFromOs('notifications');
  const notifOutcome =
    notifInitial === 'prompt'
      ? await requestNotificationPermissionWithPolicy()
      : buildOutcome('notifications', notifInitial);

  const updated = loadPermissionPolicyState();
  updated.startupSequenceCompleted = true;
  updated.startupSequenceCompletedAt = nowMs();
  savePermissionPolicyState(updated);

  return {
    ran: notifInitial === 'prompt',
    microphone: micOutcome,
    notifications: notifOutcome,
  };
}

export async function recheckPermissionAfterSettingsWithPolicy(
  permission: ManagedPermissionId
): Promise<PermissionRequestOutcome> {
  const nativePerms = getNativePermissionsPlugin();
  if (nativePerms && typeof nativePerms.recheckAfterSettings === 'function') {
    try {
      const res = await nativePerms.recheckAfterSettings({ permission });
      const resolved = normalizeNativeOsStatus(res.state);
      const state = loadPermissionPolicyState();
      state[permission] = {
        ...state[permission],
        status: resolved,
        softDenialCount: resolved === 'granted' ? 0 : state[permission].softDenialCount,
        hasAskedOnce: resolved !== 'prompt' ? true : state[permission].hasAskedOnce,
        lastPromptAt: nowMs(),
      };
      savePermissionPolicyState(state);
      return buildOutcome(permission, resolved);
    } catch {
      // Fall through to standard OS check
    }
  }

  if (permission === 'microphone') {
    return verifyMicrophoneAfterSettings();
  }
  const synced = await syncPermissionStatusFromOs('notifications');
  return buildOutcome('notifications', synced);
}

export async function recordMicrophonePermissionSuccess(): Promise<void> {
  // Always verify actual native OS status if native plugin is present
  const nativePerms = getNativePermissionsPlugin();
  if (nativePerms && typeof nativePerms.checkPermissions === 'function') {
    await syncPermissionStatusFromOs('microphone');
    return;
  }
  const state = loadPermissionPolicyState();
  state.microphone = {
    status: 'granted',
    softDenialCount: 0,
    hasAskedOnce: true,
    lastPromptAt: nowMs(),
  };
  savePermissionPolicyState(state);
}

export async function handleMicrophonePermissionDenied(options?: {
  elapsedMs?: number;
}): Promise<PermissionRequestOutcome> {
  const nativePerms = getNativePermissionsPlugin();
  if (nativePerms && typeof nativePerms.checkPermissions === 'function') {
    const synced = await syncPermissionStatusFromOs('microphone');
    return buildOutcome('microphone', synced);
  }

  const state = loadPermissionPolicyState();
  const prev = state.microphone;
  const micQuery = await queryBrowserMicState();
  const nextDenialCount = prev.softDenialCount + 1;
  const isNative = isAndroidNativePermissionEnv();
  const elapsedMs = typeof options?.elapsedMs === 'number' ? options.elapsedMs : undefined;
  const osSuppressedImmediately =
    prev.hasAskedOnce &&
    typeof elapsedMs === 'number' &&
    elapsedMs < INSTANT_OS_SUPPRESSED_THRESHOLD_MS;

  let nextStatus: MeowPermissionStatus;
  if (osSuppressedImmediately) {
    nextStatus = 'permanently-denied';
  } else if (isNative) {
    nextStatus = nextDenialCount >= 2 ? 'permanently-denied' : 'prompt-with-rationale';
  } else {
    nextStatus =
      micQuery === 'denied' || nextDenialCount >= 2 ? 'permanently-denied' : 'prompt-with-rationale';
  }

  state.microphone = {
    status: nextStatus,
    softDenialCount: nextDenialCount,
    hasAskedOnce: true,
    lastPromptAt: nowMs(),
  };
  savePermissionPolicyState(state);

  return buildOutcome('microphone', nextStatus);
}

export async function verifyMicrophoneAfterSettings(): Promise<PermissionRequestOutcome> {
  const synced = await syncPermissionStatusFromOs('microphone');
  if (synced === 'granted') {
    return buildOutcome('microphone', 'granted');
  }
  if (synced === 'prompt' || synced === 'prompt-with-rationale') {
    return buildOutcome('microphone', synced);
  }

  // On WebView without MeowPermissionsPlugin, optional getUserMedia probe verifies whether Settings changed
  if (!getNativePermissionsPlugin()) {
    if (activeEnvAdapter?.probeMicrophoneAccess) {
      const start = nowMs();
      const probe = await activeEnvAdapter.probeMicrophoneAccess();
      if (probe.granted) {
        await recordMicrophonePermissionSuccess();
        return buildOutcome('microphone', 'granted');
      }
      return handleMicrophonePermissionDenied({
        elapsedMs: probe.elapsedMs ?? Math.max(0, nowMs() - start),
      });
    }

    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    ) {
      const start = nowMs();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        try {
          stream.getTracks().forEach((track) => track.stop());
        } catch {
          // Ignore track cleanup error
        }
        await recordMicrophonePermissionSuccess();
        return buildOutcome('microphone', 'granted');
      } catch {
        return handleMicrophonePermissionDenied({ elapsedMs: Math.max(0, nowMs() - start) });
      }
    }
  }

  return buildOutcome('microphone', synced);
}

export async function openAppPermissionsSettings(
  permission?: ManagedPermissionId
): Promise<OpenSettingsResult> {
  if (activeEnvAdapter?.openNativeAppSettings) {
    try {
      const opened = await activeEnvAdapter.openNativeAppSettings();
      return {
        openedNative: Boolean(opened),
        instructionsAr: ANDROID_SETTINGS_INSTRUCTIONS_AR,
      };
    } catch {
      return {
        openedNative: false,
        instructionsAr: ANDROID_SETTINGS_INSTRUCTIONS_AR,
      };
    }
  }

  const plugin = getNativePermissionsPlugin();
  if (plugin && typeof plugin.openAppSettings === 'function') {
    try {
      const res = await plugin.openAppSettings(permission ? { permission } : undefined);
      if (res?.opened !== false) {
        return {
          openedNative: true,
          instructionsAr: ANDROID_SETTINGS_INSTRUCTIONS_AR,
        };
      }
    } catch {
      // Fall back to instructions
    }
  }

  return {
    openedNative: false,
    instructionsAr: ANDROID_SETTINGS_INSTRUCTIONS_AR,
  };
}
