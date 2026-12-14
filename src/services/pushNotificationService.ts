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

let cachedPushToken: string | null = null;
let cachedPluginInstance: NativePushNotificationsPlugin | null = null;
let activeListenersCleanup: (() => void) | null = null;

export function getCachedAndroidPushToken(): string | null {
  return cachedPushToken;
}

export function setCachedAndroidPushTokenForTests(token: string | null): void {
  cachedPushToken = token;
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

    const globalPlugins = (
      globalThis as unknown as {
        Capacitor?: { Plugins?: { PushNotifications?: NativePushNotificationsPlugin } };
      }
    ).Capacitor?.Plugins?.PushNotifications;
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
  if (activeListenersCleanup) {
    activeListenersCleanup();
    activeListenersCleanup = null;
  }

  const plugin = resolveNativePushPlugin(options.pluginOverride);
  if (!plugin || typeof plugin.addListener !== 'function') {
    return () => {};
  }

  const handles: NativePluginListenerHandle[] = [];
  let disposed = false;

  try {
    const regHandle = await plugin.addListener('registration', (ev) => {
      if (disposed) return;
      const tokenValue =
        typeof (ev as NativePushTokenEvent | null)?.value === 'string'
          ? (ev as NativePushTokenEvent).value.trim()
          : '';
      if (!tokenValue) return;
      cachedPushToken = tokenValue;
      void Promise.resolve(options.onTokenReceived(tokenValue)).catch(() => {
        // Non-fatal: next registration or reconnect retries upsert
      });
    });
    if (regHandle) handles.push(regHandle);

    const errHandle = await plugin.addListener('registrationError', () => {
      if (disposed) return;
      console.warn('[Meow Push] Native FCM registration failed on device.');
    });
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
    if (fgHandle) handles.push(fgHandle);

    const actionHandle = await plugin.addListener('pushNotificationActionPerformed', (ev) => {
      if (disposed) return;
      const action = ev as NativePushActionPerformed | undefined;
      const payload = parsePushTapPayload(action?.notification?.data);
      if (payload) {
        options.onNotificationTap(payload);
      }
    });
    if (actionHandle) handles.push(actionHandle);
  } catch (err) {
    console.warn(
      '[Meow Push] Listener attachment skipped:',
      err instanceof Error ? err.message : ''
    );
  }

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
  };

  activeListenersCleanup = cleanup;
  return cleanup;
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

export async function ensureAndroidPushRegistered(options: {
  userId: string;
  notificationsEnabled: boolean;
  promptIfNeeded?: boolean;
  pluginOverride?: NativePushNotificationsPlugin | null;
}): Promise<{
  registered: boolean;
  reason?: string;
  permissionState?: PushPermissionState;
  token?: string;
}> {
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

  try {
    let perm = await plugin.checkPermissions();

    if (
      options.promptIfNeeded !== false &&
      (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale')
    ) {
      perm = await plugin.requestPermissions();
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
      // Non-fatal
    }

    if (typeof plugin.isConfigured === 'function') {
      const cfg = await plugin.isConfigured();
      if (!cfg?.configured) {
        return {
          registered: false,
          reason: 'fcm_unconfigured',
          permissionState: perm.receive,
        };
      }
    }

    await plugin.register();

    if (cachedPushToken) {
      await upsertPushTokenInSupabase({
        userId: options.userId,
        token: cachedPushToken,
        platform: 'android',
      });
    }

    return {
      registered: true,
      permissionState: 'granted',
      token: cachedPushToken || undefined,
    };
  } catch (error) {
    console.error('[Meow Push] Registration error:', error);
    return {
      registered: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
export async function unregisterAndroidPushNotifications(params: {
  userId?: string | null;
  token?: string | null;
  pluginOverride?: NativePushNotificationsPlugin | null;
}): Promise<void> {
  if (params.userId) {
    await deactivatePushTokenInSupabase({
      userId: params.userId,
      token: params.token,
    });
  }

  const plugin = resolveNativePushPlugin(params.pluginOverride);
  if (!plugin) return;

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
}

export async function upsertPushTokenInSupabase(params: {
  userId: string;
  token: string;
  platform?: 'android' | 'ios' | 'web';
}): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  const client = getSupabaseClient();
  const cleanToken = (params.token || '').trim();
  if (!client || !isValidUuid(params.userId) || cleanToken.length < 16) {
    return false;
  }

  try {
    const nowIso = new Date().toISOString();
    const { error } = await client.from('user_push_tokens').upsert(
      {
        user_id: params.userId,
        token: cleanToken,
        platform: params.platform || 'android',
        app_version: APP_VERSION_INFO.appVersion,
        is_active: true,
        last_seen_at: nowIso,
      },
      { onConflict: 'user_id,token' }
    );
    if (error) {
      return false;
    }
    return true;
  } catch {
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
