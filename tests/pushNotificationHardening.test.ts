import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const VALID_FCM_TOKEN =
  'cMockToken1234567890abcdef:APA91bMockFcmPayloadTokenValueForUnitTests1234567890abcdef';

const mockRpc = vi.fn();
const mockGetSession = vi.fn();

vi.mock('../src/services/supabaseClient.ts', () => ({
  isSupabaseConfigured: () => true,
  getSupabaseClient: () => ({
    auth: {
      getSession: mockGetSession,
    },
    rpc: mockRpc,
  }),
}));

import {
  ensureAndroidPushRegistered,
  getLastAndroidPushRegistrationError,
  initAndroidPushNotifications,
  invalidatePendingAndroidPushRegistrations,
  isLastAndroidPushTokenSavedForUser,
  type NativePushNotificationsPlugin,
  sanitizePushLogMessage,
  setCachedAndroidPushTokenForTests,
  upsertPushTokenInSupabase,
} from '../src/services/pushNotificationService.ts';

const ROOT_DIR = process.cwd();

function createMockPushPlugin() {
  const listeners = new Map<string, (ev: unknown) => void>();
  const plugin: NativePushNotificationsPlugin = {
    isConfigured: vi.fn(async () => ({ configured: true })),
    checkPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
    requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
    createChannel: vi.fn(async () => {}),
    register: vi.fn(async () => {}),
    unregister: vi.fn(async () => {}),
    removeAllDeliveredNotifications: vi.fn(async () => {}),
    addListener: vi.fn(async (eventName: string, cb: (ev: unknown) => void) => {
      listeners.set(eventName, cb);
      return {
        remove: vi.fn(async () => {
          if (listeners.get(eventName) === cb) {
            listeners.delete(eventName);
          }
        }),
      };
    }),
  };
  return { plugin, listeners };
}

describe('Push Notification Hardening (Android 10 & 13+)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidatePendingAndroidPushRegistrations();
    setCachedAndroidPushTokenForTests(null);
    mockGetSession.mockResolvedValue({
      data: { session: { user: { id: USER_ID } } },
      error: null,
    });
    mockRpc.mockResolvedValue({ data: true, error: null });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('replaces reflection with direct FirebaseApp.getApps() and keeps Android 10 & 13+ compatibility', () => {
    const safePushJava = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/SafePushNotificationsPlugin.java'),
      'utf8'
    );
    expect(safePushJava).toContain('import com.google.firebase.FirebaseApp;');
    expect(safePushJava).toContain('FirebaseApp.getApps(context.getApplicationContext())');
    expect(safePushJava).not.toContain('Class.forName(');
    expect(safePushJava).not.toContain('getMethod("getApps"');
    expect(safePushJava).toContain('Build.VERSION_CODES.TIRAMISU');
    expect(safePushJava).toContain('areNotificationsEnabled()');
    const mainActivityJava = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/MainActivity.java'),
      'utf8'
    );
    expect(mainActivityJava).toContain('MeowPermissionsPlugin.ensureNotificationChannels(this)');
    expect(safePushJava).toContain('Logger.warn(LOG_TAG,');
  });

  it('logs NotificationChannel creation failures per channel instead of swallowing them silently', () => {
    const permsJava = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/MeowPermissionsPlugin.java'),
      'utf8'
    );
    const channelSection = permsJava.slice(
      permsJava.indexOf('private static void createChannelSafely'),
      permsJava.indexOf('private boolean hasAskedBefore')
    );
    expect(channelSection).not.toContain('catch (Exception ignored)');
    expect(channelSection).toContain('createChannelSafely(manager, generalChannel)');
    expect(channelSection).toContain('createChannelSafely(manager, messagesChannel)');
    expect(channelSection).toContain('createChannelSafely(manager, fcmNotificationsChannel)');
    expect(channelSection).toContain('Failed to create notification channel');
  });

  it('protects FirebaseApp, FirebaseInitProvider, and Firebase Messaging in R8/ProGuard release config', () => {
    const proguard = fs.readFileSync(path.join(ROOT_DIR, 'android/app/proguard-rules.pro'), 'utf8');
    const appGradle = fs.readFileSync(path.join(ROOT_DIR, 'android/app/build.gradle'), 'utf8');
    expect(proguard).toContain('-keep class com.google.firebase.FirebaseApp');
    expect(proguard).toContain('getApps(android.content.Context)');
    expect(proguard).toContain('-keep class com.google.firebase.provider.FirebaseInitProvider');
    expect(proguard).toContain('-keep class com.google.firebase.messaging.**');
    expect(proguard).toContain('-keep class com.google.firebase.components.**');
    expect(appGradle).toContain('minifyEnabled true');
    expect(appGradle).toContain('shrinkResources false');
  });

  it('redacts tokens, JWTs, bearer headers, and API keys from push diagnostic logs', () => {
    const sanitized = sanitizePushLogMessage({
      error: `SERVICE_NOT_AVAILABLE Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456.sig123456 AIzaSy1234567890abcdef1234567890 token=${VALID_FCM_TOKEN}`,
    });
    expect(sanitized).toContain('SERVICE_NOT_AVAILABLE');
    expect(sanitized).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(sanitized).not.toContain('AIzaSy1234567890');
    expect(sanitized).not.toContain(VALID_FCM_TOKEN);
    expect(sanitized).toContain('[REDACTED');
  });

  it('captures and logs sanitized FCM registrationError details', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { plugin, listeners } = createMockPushPlugin();

    const cleanup = await initAndroidPushNotifications({
      getContext: () => ({
        activeConversationId: null,
        currentTab: 'mating',
        notificationsEnabled: true,
      }),
      onTokenReceived: async () => {},
      onNotificationTap: () => {},
      pluginOverride: plugin,
    });

    try {
      const errCb = listeners.get('registrationError');
      expect(errCb).toBeDefined();
      errCb?.({ error: `SERVICE_NOT_AVAILABLE ${VALID_FCM_TOKEN}` });

      expect(getLastAndroidPushRegistrationError()).toContain('SERVICE_NOT_AVAILABLE');
      expect(getLastAndroidPushRegistrationError()).not.toContain(VALID_FCM_TOKEN);
      expect(warnSpy).toHaveBeenCalledWith(
        '[Meow Push] Native FCM registration failed on device:',
        expect.stringContaining('SERVICE_NOT_AVAILABLE')
      );
    } finally {
      cleanup();
    }
  });

  it('detects and logs non-true register_my_push_token results even without RPC error', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockRpc.mockResolvedValueOnce({ data: false, error: null });

    const ok = await upsertPushTokenInSupabase({
      userId: USER_ID,
      token: VALID_FCM_TOKEN,
      platform: 'android',
    });

    expect(ok).toBe(false);
    expect(isLastAndroidPushTokenSavedForUser(USER_ID)).toBe(false);
    expect(warnSpy).toHaveBeenCalledWith(
      '[Meow Push] register_my_push_token returned non-true result without RPC error:',
      'false'
    );

    const saved = await upsertPushTokenInSupabase({
      userId: USER_ID,
      token: VALID_FCM_TOKEN,
      platform: 'android',
    });
    expect(saved).toBe(true);
    expect(isLastAndroidPushTokenSavedForUser(USER_ID)).toBe(true);
  });

  it('returns token_upsert_failed when cached token save fails during ensureAndroidPushRegistered', async () => {
    const { plugin } = createMockPushPlugin();
    mockRpc.mockResolvedValueOnce({ data: false, error: null });
    setCachedAndroidPushTokenForTests(VALID_FCM_TOKEN);

    const result = await ensureAndroidPushRegistered({
      userId: USER_ID,
      notificationsEnabled: true,
      promptIfNeeded: false,
      pluginOverride: plugin,
    });

    expect(result.registered).toBe(false);
    expect(result.reason).toBe('token_upsert_failed');
    expect(result.permissionState).toBe('granted');
  });

  it('wires throttled duplicate-safe push retries on TOKEN_REFRESHED and reconnect in state.ts', () => {
    const stateSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/state.ts'), 'utf8');
    expect(stateSrc).toContain('private retryAndroidPushIfNeeded(userId: string): void');
    expect(stateSrc).toContain('if (isLastAndroidPushTokenSavedForUser(userId))');
    expect(stateSrc).toContain('this.lastPushRetryAtMs < 15_000');
    expect(stateSrc).toContain('this.retryAndroidPushIfNeeded(userId);');
    expect(stateSrc).toContain('this.retryAndroidPushIfNeeded(targetUserId);');
  });

  it('enforces least-privilege RESOURCE_AUDIO_CAPTURE grant and explicit denial in MeowWebChromeClient', () => {
    const webChromeJava = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/MeowWebChromeClient.java'),
      'utf8'
    );
    const onPermStart = webChromeJava.indexOf('public void onPermissionRequest');
    const onPermEnd = webChromeJava.indexOf('public boolean onShowFileChooser');
    expect(onPermStart).toBeGreaterThan(-1);
    expect(onPermEnd).toBeGreaterThan(onPermStart);
    const onPermSection = webChromeJava.slice(onPermStart, onPermEnd);

    expect(onPermSection).toContain(
      'request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });'
    );
    expect(onPermSection).not.toContain('request.grant(resources);');
    expect(onPermSection).toContain('request.deny();');
    expect(onPermSection).toContain('Manifest.permission.RECORD_AUDIO');
  });

  it('syncs foreground push context via notify() and reconciles terminated push taps after hydration', () => {
    const stateSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/state.ts'), 'utf8');
    const setNotifStart = stateSrc.indexOf('public setNotificationsEnabled(enabled: boolean)');
    const setNotifSection = stateSrc.slice(setNotifStart, setNotifStart + 950);
    expect(setNotifSection).toContain('deactivatePushTokenInSupabase');
    expect(setNotifSection).toContain('this.notify();');
    expect(stateSrc).toContain('this.syncNativePushContextIfChanged();');
    expect(stateSrc).toContain('this.reconcilePendingExternalPushTap();');
  });
  it('declares optional camera hardware and requests CAMERA only for WebView video capture', () => {
    const manifest = fs.readFileSync(path.join(ROOT_DIR, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    expect(manifest).toContain('android.permission.CAMERA');
    expect(manifest).toContain('android.hardware.camera" android:required="false"');
    expect(manifest).toContain('android.hardware.camera.autofocus" android:required="false"');
    const webChrome = fs.readFileSync(path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/MeowWebChromeClient.java'), 'utf8');
    expect(webChrome).toContain('new ActivityResultContracts.RequestPermission()');
    expect(webChrome).toContain('cameraPermissionLauncher.launch(Manifest.permission.CAMERA)');
    expect(webChrome).toContain('PermissionRequest.RESOURCE_VIDEO_CAPTURE');
  });

});
