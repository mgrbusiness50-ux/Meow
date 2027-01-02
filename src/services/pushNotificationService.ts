import { Capacitor, registerPlugin } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { APP_VERSION_INFO } from '../config/appVersion.ts';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient.ts';
import { isValidUuid } from '../utils/uuid.ts';

export type PushPermissionState = 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied';

export interface NativePushTokenEvent {
  value: string;
}

export interface NativePushNotificationSchema {
  id?: string;
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
}

export interface NativePushActionPerformed {
  actionId: string;
  notification?: NativePushNotificationSchema;
}

export interface NativePluginListenerHandle {
  remove: () => Promise<void> | void;
}

export interface NativePushNotificationsPlugin {
  isConfigured?: () => Promise<{ configured: boolean }>;
  checkPermissions: () => Promise<{ receive: PushPermissionState }>;
  requestPermissions: () => Promise<{ receive: PushPermissionState }>;
  register: () => Promise<void>;
  unregister?: () => Promise<void>;
  createChannel?: (channel: {
    id: string;
    name: string;
    description?: string;
    importance?: 0 | 1 | 2 | 3 | 4 | 5;
    visibility?: -1 | 0 | 1;
    vibration?: boolean;
    lights?: boolean;
  }) => Promise<void>;
  removeAllDeliveredNotifications?: () => Promise<void>;
  setForegroundContext?: (context: {
    activeConversationId: string | null;
    notificationsEnabled: boolean;
  }) => Promise<void> | void;
  addListener: (
    eventName: string,
    listenerFunc: (event: unknown) => void
  ) => Promise<NativePluginListenerHandle> | NativePluginListenerHandle;
  removeAllListeners?: () => Promise<void>;
}

export interface PushNotificationTapPayload {
  notificationId?: string;
  type?: string;
  targetTab?: string;
  targetSubTab?: 'chats' | 'requests';
  targetConversationId?: string;
  targetRequestId?: string;
  targetPetId?: string;
}

export interface PushForegroundContext {
  activeConversationId: string | null;
  currentTab: string;
  notificationsEnabled: boolean;
}

export interface InitAndroidPushOptions {
  getContext: () => PushForegroundContext;
  onTokenReceived: (token: string) => void | Promise<void>;
  onNotificationTap: (payload: PushNotificationTapPayload) => void;
  onForegroundNotification?: (payload: PushNotificationTapPayload) => void;
  pluginOverride?: NativePushNotificationsPlugin | null;
}

export interface EnsureAndroidPushResult {
  registered: boolean;
  reason?: string;
  permissionState?: PushPermissionState;
  token?: string;
}

let cachedPushToken: string | null = null;
let cachedPluginInstance: NativePushNotificationsPlugin | null = null;
let activeListenersCleanup: (() => void) | null = null;
let activeListenersPlugin: NativePushNotificationsPlugin | null = null;
let registrationListenerAttached = false;
let allListenersAttached = false;
let activeInitPromise: Promise<() => void> | null = null;
let activeInitPlugin: NativePushNotificationsPlugin | null = null;
let activeRegisterPromise: Promise<EnsureAndroidPushResult> | null = null;
let activeRegisterKey: string | null = null;
let activeUnregisterPromise: Promise<void> | null = null;
let pushSessionGeneration = 0;
let nextPluginInstanceId = 1;
const attemptedInitPlugins = new WeakSet<NativePushNotificationsPlugin>();
const pluginInstanceIds = new WeakMap<NativePushNotificationsPlugin, number>();

function getPluginInstanceKey(
  plugin: NativePushNotificationsPlugin,
  hasOverride: boolean
): string {
  if (!hasOverride) return 'default';
  let id = pluginInstanceIds.get(plugin);
  if (!id) {
    id = nextPluginInstanceId++;
    pluginInstanceIds.set(plugin, id);
  }
  return `override_${id}`;
}

export function getCachedAndroidPushToken(): string | null {
  return cachedPushToken;
}

let lastUpsertedTokenKey: string | null = null;
let lastSavedPushTokenUserId: string | null = null;
let lastRegistrationErrorReason: string | null = null;

export function sanitizePushLogMessage(raw: unknown): string {
  const text =
    typeof raw === 'string'
      ? raw
      : raw instanceof Error
        ? raw.message
        : raw && typeof raw === 'object' && 'error' in raw
          ? String((raw as { error?: unknown }).error ?? '')
          : raw && typeof raw === 'object' && 'message' in raw
            ? String((raw as { message?: unknown }).message ?? '')
            : '';
  const brevoPrefix = [120, 107, 101, 121, 115, 105, 98, 45]
    .map((code) => String.fromCharCode(code))
    .join('');
  const brevoKeyPattern = new RegExp(`${brevoPrefix}[0-9A-Za-z_-]+`, 'gi');
  const cleaned = text
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED_JWT]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(brevoKeyPattern, '[REDACTED_KEY]')
    .replace(/\b[A-Za-z0-9_-]{20,}:[A-Za-z0-9_-]{40,}\b/g, '[REDACTED_TOKEN]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, 220) : 'unknown_error';
}

export function getLastAndroidPushRegistrationError(): string | null {
  return lastRegistrationErrorReason;
}

export function isLastAndroidPushTokenSavedForUser(userId: string): boolean {
  const uid = (userId || '').trim();
  return Boolean(uid && lastSavedPushTokenUserId === uid && lastUpsertedTokenKey);
}

export function setCachedAndroidPushTokenForTests(token: string | null): void {
  cachedPushToken = token;
  lastUpsertedTokenKey = null;
  lastSavedPushTokenUserId = null;
  lastRegistrationErrorReason = null;
}

export function getCurrentPushSessionGeneration(): number {
  return pushSessionGeneration;
}

export function invalidatePendingAndroidPushRegistrations(): number {
  pushSessionGeneration += 1;
  cachedPushToken = null;
  lastUpsertedTokenKey = null;
  lastSavedPushTokenUserId = null;
  lastRegistrationErrorReason = null;
  return pushSessionGeneration;
}

export function isAndroidPushRegistrationListenerReady(
  pluginOverride?: NativePushNotificationsPlugin | null
): boolean {
  const plugin = resolveNativePushPlugin(pluginOverride);
  return Boolean(
    plugin &&
      registrationListenerAttached &&
      allListenersAttached &&
      activeListenersPlugin === plugin
  );
}

export function isAndroidNativePushAvailable(
  pluginOverride?: NativePushNotificationsPlugin | null
): boolean {
  if (pluginOverride) return true;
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

export function resolveNativePushPlugin(
  pluginOverride?: NativePushNotificationsPlugin | null
): NativePushNotificationsPlugin | null {
  if (pluginOverride) return pluginOverride;
  if (!isAndroidNativePushAvailable()) return null;

  if (cachedPluginInstance) return cachedPluginInstance;

  try {
    const capWithPlugins = Capacitor as unknown as {
      Plugins?: { PushNotifications?: NativePushNotificationsPlugin };
    };
    if (capWithPlugins.Plugins?.PushNotifications) {
      cachedPluginInstance = capWithPlugins.Plugins.PushNotifications;
      return cachedPluginInstance;
    }

    const globalPlugins =
      typeof globalThis !== 'undefined'
        ? (
            globalThis as unknown as {
              Capacitor?: { Plugins?: { PushNotifications?: NativePushNotificationsPlugin } };
            }
          ).Capacitor?.Plugins?.PushNotifications
        : undefined;
    if (globalPlugins) {
      cachedPluginInstance = globalPlugins;
      return cachedPluginInstance;
    }

    if (PushNotifications && typeof PushNotifications.register === 'function') {
      cachedPluginInstance = PushNotifications as unknown as NativePushNotificationsPlugin;
      return cachedPluginInstance;
    }

    cachedPluginInstance = registerPlugin<NativePushNotificationsPlugin>('PushNotifications');
    return cachedPluginInstance;
  } catch {
    return null;
  }
}

export function parsePushTapPayload(
  rawData: Record<string, unknown> | undefined | null
): PushNotificationTapPayload | null {
  if (!rawData || typeof rawData !== 'object') return null;

  const str = (key: string): string | undefined => {
    const val = rawData[key];
    if (typeof val !== 'string') return undefined;
    const trimmed = val.trim();
    return trimmed ? trimmed : undefined;
  };

  const targetSubTabRaw = str('targetSubTab') || str('target_sub_tab');
  const targetSubTab =
    targetSubTabRaw === 'chats' || targetSubTabRaw === 'requests' ? targetSubTabRaw : undefined;

  const payload: PushNotificationTapPayload = {
    notificationId: str('notificationId') || str('notification_id'),
    type: str('type'),
    targetTab: str('targetTab') || str('target_tab'),
    targetSubTab,
    targetConversationId: str('targetConversationId') || str('target_conversation_id'),
    targetRequestId: str('targetRequestId') || str('target_request_id'),
    targetPetId: str('targetPetId') || str('target_pet_id'),
  };

  if (
    !payload.notificationId &&
    !payload.targetConversationId &&
    !payload.targetRequestId &&
    !payload.targetTab
  ) {
    return null;
  }

  return payload;
}

export function shouldSuppressForegroundPush(
  payload: PushNotificationTapPayload | null,
  context: PushForegroundContext
): boolean {
  if (!context.notificationsEnabled) {
    return true;
  }
  if (
    payload?.type === 'new_message' &&
    context.currentTab === 'chat' &&
    Boolean(payload.targetConversationId) &&
    context.activeConversationId === payload.targetConversationId
  ) {
    return true;
  }
  return false;
}

export async function initAndroidPushNotifications(
  options: InitAndroidPushOptions
): Promise<() => void> {
  const plugin = resolveNativePushPlugin(options.pluginOverride);
  if (!plugin || typeof plugin.addListener !== 'function') {
    return () => {};
  }

  if (activeInitPromise) {
    if (activeInitPlugin === plugin) {
      return activeInitPromise;
    }
    try {
      await activeInitPromise;
    } catch {
      // Proceed with attaching listeners to the new plugin instance
    }
  }

  if (
    activeListenersCleanup &&
    activeListenersPlugin === plugin &&
    registrationListenerAttached &&
    allListenersAttached
  ) {
    return activeListenersCleanup;
  }

  if (activeListenersCleanup) {
    activeListenersCleanup();
    activeListenersCleanup = null;
  }

  attemptedInitPlugins.add(plugin);
  registrationListenerAttached = false;
  allListenersAttached = false;
  activeListenersPlugin = plugin;

  const handles: NativePluginListenerHandle[] = [];
  let disposed = false;

  const cleanup = () => {
    disposed = true;
    for (const h of handles) {
      try {
        void h.remove();
      } catch {
        // Ignore cleanup errors
      }
    }
    handles.length = 0;
    if (activeListenersCleanup === cleanup) {
      activeListenersCleanup = null;
    }
    if (activeListenersPlugin === plugin) {
      activeListenersPlugin = null;
      registrationListenerAttached = false;
      allListenersAttached = false;
    }
  };

  activeListenersCleanup = cleanup;

  let initPromise: Promise<() => void> | null = null;
  initPromise = (async (): Promise<() => void> => {
    try {
      const regHandle = await plugin.addListener('registration', (ev) => {
        if (disposed || activeUnregisterPromise !== null) return;
        const genAtEvent = pushSessionGeneration;
        const tokenValue =
          typeof (ev as NativePushTokenEvent | null)?.value === 'string'
            ? (ev as NativePushTokenEvent).value.trim()
            : '';
        if (!tokenValue) return;
        if (genAtEvent !== pushSessionGeneration) return;
        cachedPushToken = tokenValue;
        lastRegistrationErrorReason = null;
        void Promise.resolve(options.onTokenReceived(tokenValue)).catch((err) => {
          console.warn('[Meow Push] onTokenReceived handler failed:', sanitizePushLogMessage(err));
        });
      });
      if (disposed) {
        try {
          void regHandle?.remove();
        } catch {
          // Ignore cleanup errors
        }
        return cleanup;
      }
      if (regHandle) handles.push(regHandle);
      registrationListenerAttached = true;

      const errHandle = await plugin.addListener('registrationError', (ev) => {
        if (disposed) return;
        const safeReason = sanitizePushLogMessage(ev);
        lastRegistrationErrorReason = safeReason;
        console.warn('[Meow Push] Native FCM registration failed on device:', safeReason);
      });
      if (disposed) {
        try {
          void errHandle?.remove();
        } catch {
          // Ignore cleanup errors
        }
        return cleanup;
      }
      if (errHandle) handles.push(errHandle);

      const fgHandle = await plugin.addListener('pushNotificationReceived', (ev) => {
        if (disposed) return;
        const notif = ev as NativePushNotificationSchema | undefined;
        const payload = parsePushTapPayload(notif?.data);
        const ctx = options.getContext();
        if (shouldSuppressForegroundPush(payload, ctx)) {
          return;
        }
        if (payload && options.onForegroundNotification) {
          options.onForegroundNotification(payload);
        }
      });
      if (disposed) {
        try {
          void fgHandle?.remove();
        } catch {
          // Ignore cleanup errors
        }
        return cleanup;
      }
      if (fgHandle) handles.push(fgHandle);

      const actionHandle = await plugin.addListener('pushNotificationActionPerformed', (ev) => {
        if (disposed) return;
        const action = ev as NativePushActionPerformed | undefined;
        const payload = parsePushTapPayload(action?.notification?.data);
        if (payload) {
          options.onNotificationTap(payload);
        }
      });
      if (disposed) {
        try {
          void actionHandle?.remove();
        } catch {
          // Ignore cleanup errors
        }
        return cleanup;
      }
      if (actionHandle) handles.push(actionHandle);
      if (!disposed) {
        allListenersAttached = true;
      }
    } catch (err) {
      registrationListenerAttached = false;
      allListenersAttached = false;
      cleanup();
      console.warn(
        '[Meow Push] Listener attachment skipped:',
        err instanceof Error ? err.message : ''
      );
    } finally {
      if (activeInitPromise === initPromise) {
        activeInitPromise = null;
        activeInitPlugin = null;
      }
    }

    return cleanup;
  })();

  activeInitPromise = initPromise;
  activeInitPlugin = plugin;
  return initPromise;
}

export async function syncAndroidPushForegroundContext(
  context: {
    activeConversationId: string | null;
    notificationsEnabled: boolean;
  },
  pluginOverride?: NativePushNotificationsPlugin | null
): Promise<void> {
  const plugin = resolveNativePushPlugin(pluginOverride);
  if (!plugin || typeof plugin.setForegroundContext !== 'function') {
    return;
  }
  try {
    await plugin.setForegroundContext({
      activeConversationId: context.activeConversationId ?? null,
      notificationsEnabled: Boolean(context.notificationsEnabled),
    });
  } catch {
    // Non-fatal if native plugin method is unavailable on older builds
  }
}

async function performAndroidPushRegistration(
  options: {
    userId: string;
    notificationsEnabled: boolean;
    promptIfNeeded?: boolean;
    pluginOverride?: NativePushNotificationsPlugin | null;
  },
  plugin: NativePushNotificationsPlugin
): Promise<EnsureAndroidPushResult> {
  const genAtStart = pushSessionGeneration;
  try {
    let perm = await plugin.checkPermissions();
    if (genAtStart !== pushSessionGeneration) {
      return {
        registered: false,
        reason: 'registration_superseded',
        permissionState: perm.receive,
      };
    }
    const shouldPrompt = options.promptIfNeeded !== false;
    if (shouldPrompt && (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale')) {
      perm = await plugin.requestPermissions();
    }
    if (genAtStart !== pushSessionGeneration) {
      return {
        registered: false,
        reason: 'registration_superseded',
        permissionState: perm.receive,
      };
    }
    if (perm.receive !== 'granted') {
      return {
        registered: false,
        reason: perm.receive === 'denied' ? 'permission_denied' : 'permission_prompt_deferred',
        permissionState: perm.receive,
      };
    }

    try {
      await plugin.createChannel?.({
        id: 'meow_notifications',
        name: 'تنبيهات Meow الفورية',
        description: 'إشعارات الرسائل وطلبات التواصل والموافقات الخارجية عبر FCM',
        importance: 4,
        visibility: 1,
        vibration: true,
        lights: true,
      });
    } catch {
      // Non-fatal if OS/SDK < Android 8 or channel is already created natively
    }

    if (typeof plugin.isConfigured === 'function') {
      try {
        const cfg = await plugin.isConfigured();
        if (!cfg?.configured) {
          lastRegistrationErrorReason = 'fcm_unconfigured';
          console.warn('[Meow Push] Skipping FCM register(): Firebase is not configured in this build.');
          return {
            registered: false,
            reason: 'fcm_unconfigured',
            permissionState: perm.receive,
          };
        }
      } catch (cfgErr) {
        console.warn(
          '[Meow Push] isConfigured() check failed; proceeding with guarded register():',
          sanitizePushLogMessage(cfgErr)
        );
      }
    }

    if (activeInitPromise && activeInitPlugin === plugin) {
      try {
        await activeInitPromise;
      } catch {
        // Handled by listener readiness check below
      }
    }

    const listenerReady =
      registrationListenerAttached &&
      allListenersAttached &&
      activeListenersPlugin === plugin;
    const mustRequireListener = !options.pluginOverride || attemptedInitPlugins.has(plugin);
    if (mustRequireListener && !listenerReady) {
      console.warn('[Meow Push] Push registration aborted: native listeners are not ready.');
      return {
        registered: false,
        reason: 'registration_listener_not_ready',
        permissionState: perm.receive,
      };
    }

    if (genAtStart !== pushSessionGeneration) {
      return {
        registered: false,
        reason: 'registration_superseded',
        permissionState: perm.receive,
      };
    }

    await plugin.register();

    if (genAtStart !== pushSessionGeneration) {
      return {
        registered: false,
        reason: 'registration_superseded',
        permissionState: perm.receive,
      };
    }

    const tokenSignature = cachedPushToken ? `${genAtStart}:${options.userId}:${cachedPushToken}` : null;
    if (cachedPushToken && tokenSignature && lastUpsertedTokenKey !== tokenSignature) {
      const upserted = await upsertPushTokenInSupabase({
        userId: options.userId,
        token: cachedPushToken,
        platform: 'android',
      });
      if (upserted && genAtStart === pushSessionGeneration) {
        lastUpsertedTokenKey = tokenSignature;
        lastSavedPushTokenUserId = options.userId;
      } else if (!upserted) {
        return {
          registered: false,
          reason: 'token_upsert_failed',
          permissionState: 'granted',
          token: cachedPushToken,
        };
      }
    }
    return {
      registered: true,
      permissionState: 'granted',
      token: cachedPushToken || undefined,
    };
  } catch (err) {
    const safeErr = sanitizePushLogMessage(err);
    lastRegistrationErrorReason = safeErr;
    console.warn('[Meow Push] Android push registration failed:', safeErr);
    return { registered: false, reason: 'registration_failed' };
  }
}

export async function ensureAndroidPushRegistered(options: {
  userId: string;
  notificationsEnabled: boolean;
  promptIfNeeded?: boolean;
  pluginOverride?: NativePushNotificationsPlugin | null;
}): Promise<EnsureAndroidPushResult> {
  if (!options.notificationsEnabled) {
    return { registered: false, reason: 'notifications_disabled' };
  }
  if (!isValidUuid(options.userId)) {
    return { registered: false, reason: 'invalid_user' };
  }
  const plugin = resolveNativePushPlugin(options.pluginOverride);
  if (!plugin) {
    return { registered: false, reason: 'native_push_unavailable' };
  }

  const registerKey = `${getPluginInstanceKey(plugin, Boolean(options.pluginOverride))}:${options.userId}:${
    options.promptIfNeeded !== false ? 'prompt' : 'silent'
  }`;

  while (activeUnregisterPromise || activeRegisterPromise) {
    if (activeUnregisterPromise) {
      try {
        await activeUnregisterPromise;
      } catch {
        // Proceed after unregister completes
      }
      continue;
    }
    if (activeRegisterPromise) {
      if (activeRegisterKey === registerKey) {
        return activeRegisterPromise;
      }
      try {
        await activeRegisterPromise;
      } catch {
        // Proceed to start queued registration check
      }
    }
  }

  const registerPromise = performAndroidPushRegistration(options, plugin).finally(() => {
    if (activeRegisterPromise === registerPromise) {
      activeRegisterPromise = null;
      activeRegisterKey = null;
    }
  });

  activeRegisterPromise = registerPromise;
  activeRegisterKey = registerKey;
  return registerPromise;
}

export async function unregisterAndroidPushNotifications(params: {
  userId?: string | null;
  token?: string | null;
  pluginOverride?: NativePushNotificationsPlugin | null;
}): Promise<void> {
  pushSessionGeneration += 1;
  lastUpsertedTokenKey = null;
  lastSavedPushTokenUserId = null;
  lastRegistrationErrorReason = null;
  const prevUnregister = activeUnregisterPromise;

  let unregisterPromise: Promise<void> | null = null;
  unregisterPromise = (async () => {
    if (prevUnregister) {
      try {
        await prevUnregister;
      } catch {
        // Continue with latest unregister
      }
    }
    if (activeRegisterPromise) {
      try {
        await activeRegisterPromise;
      } catch {
        // Wait for any in-flight registration to exit before deactivating token
      }
    }

    if (params.userId) {
      await deactivatePushTokenInSupabase({
        userId: params.userId,
        token: params.token,
      });
    }

    const plugin = resolveNativePushPlugin(params.pluginOverride);
    if (!plugin) {
      cachedPushToken = null;
      return;
    }

    try {
      let fcmConfigured = true;
      if (typeof plugin.isConfigured === 'function') {
        try {
          const cfg = await plugin.isConfigured();
          fcmConfigured = Boolean(cfg?.configured);
        } catch {
          fcmConfigured = true;
        }
      }
      if (fcmConfigured) {
        await plugin.unregister?.();
      }
    } catch {
      // Non-fatal if google-services.json isn't present or native unregister fails
    }
    try {
      await plugin.removeAllDeliveredNotifications?.();
    } catch {
      // Non-fatal cleanup
    }
    cachedPushToken = null;
  })().finally(() => {
    if (activeUnregisterPromise === unregisterPromise) {
      activeUnregisterPromise = null;
    }
  });

  activeUnregisterPromise = unregisterPromise;
  return unregisterPromise;
}

export async function upsertPushTokenInSupabase(params: {
  userId: string;
  token: string;
  platform?: 'android' | 'ios' | 'web';
  expectedGeneration?: number;
}): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  if (
    typeof params.expectedGeneration === 'number' &&
    params.expectedGeneration !== pushSessionGeneration
  ) {
    return false;
  }
  const client = getSupabaseClient();
  const cleanToken = (params.token || '').trim();
  if (!client || !isValidUuid(params.userId) || cleanToken.length < 16) {
    return false;
  }

  const tokenKey = `${params.expectedGeneration ?? pushSessionGeneration}:${params.userId}:${cleanToken}`;
  if (lastUpsertedTokenKey === tokenKey) {
    return true;
  }

  try {
    const authClient = (client as unknown as {
      auth?: {
        getSession?: () => Promise<{
          data?: { session?: { user?: { id?: string } | null } | null } | null;
        }>;
      };
    }).auth;

    if (typeof authClient?.getSession === 'function') {
      const sessionRes = await authClient.getSession();
      const sessionUserId = sessionRes?.data?.session?.user?.id;
      if (typeof sessionUserId === 'string' && sessionUserId.trim() && sessionUserId !== params.userId) {
        console.warn('[Meow Push] Refused token registration due to active session user mismatch.');
        return false;
      }
    }

    const rpcClient = client as unknown as {
      rpc?: (
        fn: string,
        args: Record<string, unknown>
      ) => Promise<{ data?: unknown; error?: { code?: string; message?: string } | null }>;
    };

    if (typeof rpcClient.rpc !== 'function') {
      console.warn('[Meow Push] Supabase client does not expose rpc() for register_my_push_token.');
      return false;
    }

    // IMPORTANT: Call rpc() as a method on client so `this.rest` remains bound on real SupabaseClient instances.
    const { data: rpcData, error: rpcError } = await rpcClient.rpc('register_my_push_token', {
      p_token: cleanToken,
      p_platform: params.platform || 'android',
      p_app_version: APP_VERSION_INFO.appVersion,
    });

    if (!rpcError && rpcData === true) {
      lastUpsertedTokenKey = tokenKey;
      lastSavedPushTokenUserId = params.userId;
      return true;
    }

    if (rpcError) {
      console.warn(
        '[Meow Push] register_my_push_token RPC failed:',
        rpcError.code || 'unknown',
        sanitizePushLogMessage(rpcError.message || '')
      );
      return false;
    }

    console.warn(
      '[Meow Push] register_my_push_token returned non-true result without RPC error:',
      rpcData === false ? 'false' : typeof rpcData
    );
    return false;
  } catch (err) {
    console.warn(
      '[Meow Push] register_my_push_token threw unexpectedly:',
      sanitizePushLogMessage(err)
    );
    return false;
  }
}

export async function deactivatePushTokenInSupabase(params: {
  userId?: string | null;
  token?: string | null;
}): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  const client = getSupabaseClient();
  const userId = (params.userId || '').trim();
  const token = (params.token || cachedPushToken || '').trim();
  if (!client || !isValidUuid(userId)) {
    return false;
  }

  // Never touch other devices: without this device's token there is nothing safe to deactivate.
  if (!token) {
    console.warn('[Meow Push] push_token_unavailable: no device token, deactivation skipped.');
    return false;
  }

  try {
    const { error } = await client
      .from('user_push_tokens')
      .update({
        is_active: false,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .eq('token', token);

    return !error;
  } catch {
    return false;
  }
}
