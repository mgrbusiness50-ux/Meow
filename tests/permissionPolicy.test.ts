import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type {
  MeowPermissionStatus,
  NativeMeowPermissionSingleResult,
  PermissionEnvironmentAdapter,
} from '../src/services/permissionPolicyService.ts';

const flushMicrotasks = async (rounds = 10) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

interface MockAndroidNativeController {
  micState: MeowPermissionStatus;
  notifState: MeowPermissionStatus;
  androidApiLevel: number;
  micNextDecision: 'grant' | 'soft-deny' | 'permanent-deny';
  notifNextDecision: 'grant' | 'soft-deny' | 'permanent-deny';
  callLog: string[];
  micRequestCalls: number;
  notifRequestCalls: number;
  checkCalls: number;
  recheckAfterSettingsCalls: number;
  openSettingsCalls: number;
  deferMicDialog?: boolean;
  deferNotifDialog?: boolean;
  resolveDeferredMic?: () => void;
  resolveDeferredNotif?: () => void;
}

function buildNativeResult(
  permission: 'microphone' | 'notifications',
  state: MeowPermissionStatus,
  androidApiLevel: number
): NativeMeowPermissionSingleResult {
  return {
    permission,
    state,
    granted: state === 'granted',
    canRequestAgain: state === 'prompt' || state === 'prompt-with-rationale',
    permanentlyDenied: state === 'permanently-denied',
    androidApiLevel,
  };
}

function createMockNativeAdapter(
  controller: MockAndroidNativeController
): PermissionEnvironmentAdapter {
  const applyDecision = (
    decision: 'grant' | 'soft-deny' | 'permanent-deny'
  ): MeowPermissionStatus => {
    if (decision === 'grant') return 'granted';
    if (decision === 'soft-deny') return 'prompt-with-rationale';
    return 'permanently-denied';
  };

  return {
    isAndroidNative: () => true,
    getNativePermissionsPlugin: () => ({
      checkPermissions: async () => {
        controller.checkCalls += 1;
        return {
          microphone: controller.micState,
          notifications: controller.notifState,
          androidApiLevel: controller.androidApiLevel,
        };
      },
      requestMicrophonePermission: async () => {
        controller.micRequestCalls += 1;
        controller.callLog.push('request:RECORD_AUDIO');
        if (controller.deferMicDialog) {
          await new Promise<void>((resolve) => {
            controller.resolveDeferredMic = () => {
              controller.micState = applyDecision(controller.micNextDecision);
              resolve();
            };
          });
        } else {
          controller.micState = applyDecision(controller.micNextDecision);
        }
        return buildNativeResult('microphone', controller.micState, controller.androidApiLevel);
      },
      requestNotificationsPermission: async () => {
        controller.notifRequestCalls += 1;
        controller.callLog.push('request:POST_NOTIFICATIONS');
        if (controller.deferNotifDialog) {
          await new Promise<void>((resolve) => {
            controller.resolveDeferredNotif = () => {
              controller.notifState = applyDecision(controller.notifNextDecision);
              resolve();
            };
          });
        } else {
          controller.notifState = applyDecision(controller.notifNextDecision);
        }
        return buildNativeResult('notifications', controller.notifState, controller.androidApiLevel);
      },
      recheckAfterSettings: async ({ permission }) => {
        controller.recheckAfterSettingsCalls += 1;
        controller.callLog.push(`recheckAfterSettings:${permission}`);
        if (permission === 'notifications') {
          if (controller.androidApiLevel < 33 || controller.notifState === 'granted') {
            return buildNativeResult('notifications', controller.notifState, controller.androidApiLevel);
          }
          if (controller.notifState === 'prompt' || controller.notifState === 'prompt-with-rationale') {
            controller.notifState = applyDecision(controller.notifNextDecision);
          }
          return buildNativeResult('notifications', controller.notifState, controller.androidApiLevel);
        }
        if (controller.micState === 'granted') {
          return buildNativeResult('microphone', 'granted', controller.androidApiLevel);
        }
        if (controller.micState === 'prompt' || controller.micState === 'prompt-with-rationale') {
          controller.micState = applyDecision(controller.micNextDecision);
        }
        return buildNativeResult('microphone', controller.micState, controller.androidApiLevel);
      },
      openAppSettings: async (options) => {
        controller.openSettingsCalls += 1;
        controller.callLog.push(
          options?.permission ? `openAppSettings:${options.permission}` : 'openAppSettings'
        );
        return {
          opened: true,
          screen:
            options?.permission === 'notifications' && controller.androidApiLevel >= 26
              ? 'notification_settings'
              : 'app_details',
        };
      },
    }),
    openNativeAppSettings: async () => {
      controller.openSettingsCalls += 1;
      controller.callLog.push('openAppSettings');
      return true;
    },
  };
}

describe('Meow Official Android Runtime Permissions Architecture', () => {
  let os: MockAndroidNativeController;
  let clearAdapter: (() => void) | null = null;

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    localStorage.clear();
    document.body.innerHTML = '<div id="root"></div>';

    os = {
      micState: 'prompt',
      notifState: 'prompt',
      androidApiLevel: 35,
      micNextDecision: 'grant',
      notifNextDecision: 'grant',
      callLog: [],
      micRequestCalls: 0,
      notifRequestCalls: 0,
      checkCalls: 0,
      recheckAfterSettingsCalls: 0,
      openSettingsCalls: 0,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    clearAdapter?.();
    clearAdapter = null;
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseAuthService.ts');
    document.body.innerHTML = '';
  });

  const loadHarness = async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [policy, { state }, modal, { MeowApp }] = await Promise.all([
      import('../src/services/permissionPolicyService.ts'),
      import('../src/state.ts'),
      import('../src/ui/modals/PermissionModal.ts'),
      import('../src/ui/App.ts'),
    ]);

    policy.setPermissionEnvironmentAdapterForTests(createMockNativeAdapter(os));
    policy.resetPermissionPolicyStateForTests();
    clearAdapter = () => {
      policy.setPermissionEnvironmentAdapterForTests(null);
      policy.resetPermissionPolicyStateForTests();
    };

    return { policy, state, modal, MeowApp };
  };

  it('removes the internal multi-permission intro screen & drawer entry, keeps RECORD_AUDIO contextual, and only prompts POST_NOTIFICATIONS on first run', async () => {
    os.deferNotifDialog = true;
    os.notifNextDecision = 'soft-deny';

    const { policy, state, MeowApp } = await loadHarness();
    const { renderProfileView } = await import('../src/ui/views/ProfileView.ts');

    // Internal drawer overview button must not exist
    expect(renderProfileView()).not.toContain('drawer-permissions-policy-btn');

    const root = document.getElementById('root')!;
    const app = new MeowApp(root);
    app.init();

    // Advance past Splash (2000ms) -> lands on Welcome with NO internal intro modal
    await vi.advanceTimersByTimeAsync(2000);
    await flushMicrotasks();
    expect(state.getOnboardingStep()).toBe('welcome');
    expect(state.getPermissionModalState()).toBeNull();
    expect(document.getElementById('permission-modal-backdrop')).toBeNull();
    expect(document.getElementById('permission-modal-intro-continue-btn')).toBeNull();

    // Advance startup sequence timer (350ms): ONLY POST_NOTIFICATIONS opens; RECORD_AUDIO stays contextual!
    await vi.advanceTimersByTimeAsync(400);
    await flushMicrotasks();
    expect(os.micRequestCalls).toBe(0);
    expect(os.notifRequestCalls).toBe(1);
    expect(os.callLog).toEqual(['request:POST_NOTIFICATIONS']);
    expect(state.getManagedPermissionStatus('microphone')).toBe('prompt');

    // User denies POST_NOTIFICATIONS once (soft denial)
    os.resolveDeferredNotif?.();
    await flushMicrotasks();

    expect(state.getManagedPermissionStatus('notifications')).toBe('prompt-with-rationale');
    expect(policy.hasCompletedStartupPermissionsSequence()).toBe(true);
    // Soft denial does NOT show a fake in-app "Allow" modal
    expect(state.getPermissionModalState()).toBeNull();

    // Re-triggering schedule must NOT repeat the startup sequence
    state.scheduleStartupPermissionsIfEligible();
    await vi.advanceTimersByTimeAsync(1000);
    await flushMicrotasks();
    expect(os.micRequestCalls).toBe(0);
    expect(os.notifRequestCalls).toBe(1);
  });

  it('never marks permissions granted without verifying real Android state and uses OS dialogs + Settings redirect for Notifications', async () => {
    const { policy, state } = await loadHarness();
    // Mark startup already done so we test direct post-startup interactive flows cleanly
    policy.savePermissionPolicyState({
      version: 2,
      startupSequenceCompleted: true,
      startupSequenceCompletedAt: 1000,
      notifications: { status: 'prompt', softDenialCount: 0, hasAskedOnce: false, lastPromptAt: 0 },
      microphone: { status: 'prompt', softDenialCount: 0, hasAskedOnce: false, lastPromptAt: 0 },
    });

    // 1) First request denied softly -> opens real OS dialog, saves prompt-with-rationale (no in-app substitute)
    os.notifNextDecision = 'soft-deny';
    const firstTry = await state.triggerNotificationPermissionFlow();
    expect(firstTry.granted).toBe(false);
    expect(firstTry.permanentlyDenied).toBe(false);
    expect(firstTry.status).toBe('prompt-with-rationale');
    expect(os.notifRequestCalls).toBe(1);
    expect(state.getPermissionModalState()).toBeNull();

    // 2) Second attempt when Android still allows re-asking -> calls REAL OS dialog directly again
    os.notifNextDecision = 'permanent-deny';
    const secondTry = await state.triggerNotificationPermissionFlow();
    expect(os.notifRequestCalls).toBe(2);
    expect(secondTry.permanentlyDenied).toBe(true);
    expect(state.getManagedPermissionStatus('notifications')).toBe('permanently-denied');
    expect(state.getPermissionModalState()).toEqual({
      kind: 'notifications',
      phase: 'permanently-denied',
    });

    // 3) Third attempt while permanently denied MUST NOT call OS requestNotificationsPermission(); redirects to Settings
    const thirdTry = await state.triggerNotificationPermissionFlow();
    expect(thirdTry.permanentlyDenied).toBe(true);
    expect(os.notifRequestCalls).toBe(2);

    // 4) Open Settings intent works and verification checks ACTUAL Android state (stays blocked until OS says granted)
    const openRes = await policy.openAppPermissionsSettings();
    expect(openRes.openedNative).toBe(true);
    expect(os.openSettingsCalls).toBe(1);

    await state.verifyPermissionModalAfterSettings();
    expect(state.getManagedPermissionStatus('notifications')).toBe('permanently-denied');
    expect(state.getPermissionModalState()?.phase).toBe('permanently-denied');

    // 5) Enable Notifications in Android Settings and resume -> verifies real OS 'granted' state
    os.notifState = 'granted';
    await state.syncPermissionsOnAppResume();
    expect(state.getManagedPermissionStatus('notifications')).toBe('granted');
    expect(state.getPermissionModalState()).toBeNull();
  });

  it('handles Microphone native runtime dialog retry on soft deny, App Settings redirect on permanent deny, and real OS verification on return', async () => {
    const { policy, state, modal } = await loadHarness();
    policy.savePermissionPolicyState({
      version: 2,
      startupSequenceCompleted: true,
      startupSequenceCompletedAt: 1000,
      notifications: { status: 'granted', softDenialCount: 0, hasAskedOnce: true, lastPromptAt: 1000 },
      microphone: { status: 'prompt', softDenialCount: 0, hasAskedOnce: false, lastPromptAt: 0 },
    });

    // 1) Soft deny via real RECORD_AUDIO dialog -> no substitute modal, saves prompt-with-rationale
    os.micNextDecision = 'soft-deny';
    const attempt1 = await state.requestMicrophonePermissionBeforeRecord();
    expect(attempt1.granted).toBe(false);
    expect(attempt1.status).toBe('prompt-with-rationale');
    expect(attempt1.permanentlyDenied).toBe(false);
    expect(attempt1.requiresBrowserGetUserMedia).toBe(false);
    expect(os.micRequestCalls).toBe(1);
    expect(state.getPermissionModalState()).toBeNull();

    // 2) Retrying mic triggers Android's real RECORD_AUDIO dialog again; if permanently denied, shows App Settings dialog
    os.micNextDecision = 'permanent-deny';
    const attempt2 = await state.requestMicrophonePermissionBeforeRecord();
    expect(attempt2.granted).toBe(false);
    expect(attempt2.permanentlyDenied).toBe(true);
    expect(os.micRequestCalls).toBe(2);
    expect(state.getPermissionModalState()).toEqual({
      kind: 'microphone',
      phase: 'permanently-denied',
    });

    const host = document.createElement('div');
    host.innerHTML = modal.renderPermissionModal();
    document.body.appendChild(host);
    modal.attachPermissionModalEvents();

    expect(host.querySelector('#permission-modal-open-settings-btn')).not.toBeNull();
    expect(host.querySelector('#permission-modal-verify-btn')).not.toBeNull();
    // Never renders in-app "Allow" or multi-permission intro buttons
    expect(host.querySelector('#permission-modal-allow-btn')).toBeNull();
    expect(host.querySelector('#permission-modal-intro-continue-btn')).toBeNull();

    // Tapping mic again while permanently denied MUST NOT re-call OS dialog
    const attempt3 = await state.requestMicrophonePermissionBeforeRecord();
    expect(attempt3.permanentlyDenied).toBe(true);
    expect(os.micRequestCalls).toBe(2);

    // Calling recordMicrophonePermissionSuccess must verify actual Android OS state (cannot spoof 'granted')
    await policy.recordMicrophonePermissionSuccess();
    expect(state.getManagedPermissionStatus('microphone')).toBe('permanently-denied');

    // User clicks "فتح إعدادات التطبيق" -> triggers Android App Settings Intent
    document.getElementById('permission-modal-open-settings-btn')?.click();
    await flushMicrotasks();
    expect(os.openSettingsCalls).toBe(1);

    // User hasn't enabled it yet -> stays permanently denied
    await state.verifyPermissionModalAfterSettings();
    expect(state.getPermissionModalState()?.phase).toBe('permanently-denied');

    // User enables RECORD_AUDIO in Android Settings and verifies -> real OS check confirms 'granted'
    os.micState = 'granted';
    await state.verifyPermissionModalAfterSettings();
    expect(state.getManagedPermissionStatus('microphone')).toBe('granted');
    expect(state.getPermissionModalState()).toBeNull();

    const attempt4 = await state.requestMicrophonePermissionBeforeRecord();
    expect(attempt4.granted).toBe(true);
    expect(attempt4.requiresBrowserGetUserMedia).toBe(true);
  });

  it('enforces AndroidManifest, MeowPermissionsPlugin, MainActivity, and System File Picker compliance', () => {
    const manifestPath = path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml');
    const manifest = fs.readFileSync(manifestPath, 'utf8');

    // Required manifest permissions preserved + POST_NOTIFICATIONS added
    expect(manifest).toContain('android.permission.INTERNET');
    expect(manifest).toContain('android.permission.RECORD_AUDIO');
    expect(manifest).toContain('android.permission.MODIFY_AUDIO_SETTINGS');
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS');
    expect(manifest).toContain('android.permission.VIBRATE');
    expect(manifest).toContain('android.permission.ACCESS_COARSE_LOCATION');
    expect(manifest).toContain('android.permission.ACCESS_FINE_LOCATION');
    expect(manifest).toContain('android.hardware.location" android:required="false"');
    expect(manifest).toContain('android.hardware.location.gps" android:required="false"');
    expect(manifest).toContain('android.hardware.location.network" android:required="false"');
    expect(manifest).toContain('android.hardware.microphone');
    expect(manifest).toContain('com.google.firebase.messaging.default_notification_channel_id');
    expect(manifest).toContain('meow_notifications');

    // Camera is optional hardware and is requested only when WebView needs video capture.
    expect(manifest).toContain('android.permission.CAMERA');
    expect(manifest).toContain('android.hardware.camera\" android:required=\"false\"');
    expect(manifest).toContain('android.hardware.camera.autofocus\" android:required=\"false\"');
    const webChrome = fs.readFileSync(path.resolve(process.cwd(), 'android/app/src/main/java/com/meow/app/MeowWebChromeClient.java'), 'utf8');
    expect(webChrome).toContain('new ActivityResultContracts.RequestPermission()');
    expect(webChrome).toContain('cameraPermissionLauncher.launch(Manifest.permission.CAMERA)');
    expect(webChrome).toContain('PermissionRequest.RESOURCE_VIDEO_CAPTURE');
    expect(manifest).not.toContain('READ_MEDIA_IMAGES');
    expect(manifest).not.toContain('READ_MEDIA_VIDEO');
    expect(manifest).not.toContain('READ_EXTERNAL_STORAGE');
    expect(manifest).not.toContain('WRITE_EXTERNAL_STORAGE');

    // MainActivity registers MeowPermissionsPlugin, creates NotificationChannels, and attaches MeowWebChromeClient
    const mainActivity = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/meow/app/MainActivity.java'),
      'utf8'
    );
    expect(mainActivity).toContain('filteredPlugins.add(MeowPermissionsPlugin.class)');
    expect(mainActivity).toContain('MeowPermissionsPlugin.ensureNotificationChannels(this)');
    expect(mainActivity).toContain('new MeowWebChromeClient(getBridge())');
    expect(mainActivity).toContain('setWebChromeClient(meowWebChromeClient)');
    expect(mainActivity).not.toContain('ensureMicrophonePermission');

    // Native MeowPermissionsPlugin handles official RECORD_AUDIO, POST_NOTIFICATIONS (Android 13+), NotificationChannels (API 26+), Settings Intents, and recheckAfterSettings
    const pluginJava = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/meow/app/MeowPermissionsPlugin.java'),
      'utf8'
    );
    expect(pluginJava).toContain('@CapacitorPlugin');
    expect(pluginJava).toContain('Manifest.permission.RECORD_AUDIO');
    expect(pluginJava).toContain('Manifest.permission.POST_NOTIFICATIONS');
    expect(pluginJava).toContain('Build.VERSION_CODES.TIRAMISU');
    expect(pluginJava).toContain('Build.VERSION_CODES.O');
    expect(pluginJava).toContain('NotificationChannel');
    expect(pluginJava).toContain('ensureNotificationChannels');
    expect(pluginJava).toContain('meow_notifications');
    expect(pluginJava).toContain('NotificationManagerCompat');
    expect(pluginJava).toContain('areNotificationsEnabled');
    expect(pluginJava).toContain('clearAsked');
    expect(pluginJava).toContain('askedMicrophone');
    expect(pluginJava).toContain('askedNotifications');
    expect(pluginJava).toContain('asked_location_coarse');
    expect(pluginJava).toContain('asked_location_fine');
    expect(pluginJava).toContain('markAsked(context, KEY_ASKED_LOCATION_COARSE)');
    expect(pluginJava).toContain('markAsked(context, KEY_ASKED_LOCATION_FINE)');
    expect(pluginJava).toContain('recheckAfterSettings');
    expect(pluginJava).toContain('ACTION_APP_NOTIFICATION_SETTINGS');
    expect(pluginJava).toContain('ACTION_APPLICATION_DETAILS_SETTINGS');
    expect(pluginJava).not.toContain('CAMERA');

    const sendPushFn = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/functions/send-push-notification/index.ts'),
      'utf8'
    );
    expect(sendPushFn).toContain("channel_id: 'meow_notifications'");
    expect(sendPushFn).toContain("priority: 'high'");
    expect(sendPushFn).toContain("priority: 'PRIORITY_HIGH'");
    expect(sendPushFn).toContain("notification: {");
    expect(sendPushFn).toContain("title: job.title");
    expect(sendPushFn).toContain("body: job.body");

    // MeowWebChromeClient enforces official Photo Picker + SAF fallback + URI permission retention + AUDIO_CAPTURE guard
    const webChromeJava = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/meow/app/MeowWebChromeClient.java'),
      'utf8'
    );
    expect(webChromeJava).toContain('extends BridgeWebChromeClient');
    expect(webChromeJava).toContain('PickVisualMedia.isPhotoPickerAvailable');
    expect(webChromeJava).toContain('Intent.ACTION_OPEN_DOCUMENT');
    expect(webChromeJava).toContain('Intent.ACTION_GET_CONTENT');
    expect(webChromeJava).toContain('takePersistableUriPermission');
    expect(webChromeJava).toContain('meow_picker_cache');
    expect(webChromeJava).toContain('FileProvider.getUriForFile');
    expect(webChromeJava).toContain('RESOURCE_AUDIO_CAPTURE');
    expect(webChromeJava).toContain('RESOURCE_VIDEO_CAPTURE');
    expect(webChromeJava).toContain('Manifest.permission.CAMERA');
    expect(webChromeJava).toContain('ContextCompat.checkSelfPermission(meowBridge.getContext(), Manifest.permission.CAMERA)');
    expect(webChromeJava).toContain('cameraPermissionLauncher.launch(Manifest.permission.CAMERA)');
    expect(webChromeJava).toContain('onGeolocationPermissionsShowPrompt');
    expect(webChromeJava).toContain('"https://localhost".equals(origin)');
    expect(webChromeJava).toContain('new ActivityResultContracts.RequestMultiplePermissions()');
    expect(webChromeJava).toContain('Manifest.permission.ACCESS_COARSE_LOCATION');
    expect(webChromeJava).toContain('callback.invoke(origin, true, false)');
    expect(webChromeJava).not.toContain('ACTION_IMAGE_CAPTURE');
    expect(webChromeJava).not.toContain('READ_EXTERNAL_STORAGE');
    expect(webChromeJava).not.toContain('READ_MEDIA_IMAGES');

    // Verify all <input type="file"> across src/ use system picker without capture= or geolocation
    const srcRoot = path.resolve(process.cwd(), 'src');
    const walk = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...walk(full));
        } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
          files.push(full);
        }
      }
      return files;
    };

    for (const file of walk(srcRoot)) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toContain('navigator.geolocation');
      expect(content).not.toMatch(/<input[^>]*type=["']file["'][^>]*capture=/i);
    }
  });

  it('never auto-repeats startup prompts for previously denied OS permissions even if localStorage was cleared', async () => {
    os.micState = 'prompt-with-rationale';
    os.notifState = 'permanently-denied';

    const { policy, state } = await loadHarness();
    // Simulate cleared localStorage (startupSequenceCompleted === false) while OS remembers prior denials
    const res = await state.runStartupPermissionsSequenceNow();

    expect(res.ran).toBe(false);
    expect(os.micRequestCalls).toBe(0);
    expect(os.notifRequestCalls).toBe(0);
    expect(os.callLog).toEqual([]);
    expect(policy.hasCompletedStartupPermissionsSequence()).toBe(true);
    expect(state.getManagedPermissionStatus('microphone')).toBe('prompt-with-rationale');
    expect(state.getManagedPermissionStatus('notifications')).toBe('permanently-denied');
  });

  it('recovers via recheckAfterSettings when Settings changes to Ask-Every-Time without double-prompting, and respects Android < 13 notifications', async () => {
    // 1) Android < 13 (API 31): notifications default granted via NotificationManagerCompat; RECORD_AUDIO stays contextual (0 startup prompts)
    os.androidApiLevel = 31;
    os.micState = 'prompt';
    os.notifState = 'granted';
    os.micNextDecision = 'grant';

    const { policy, state } = await loadHarness();
    const startupRes = await state.runStartupPermissionsSequenceNow();

    expect(startupRes.ran).toBe(false);
    expect(os.micRequestCalls).toBe(0);
    expect(os.notifRequestCalls).toBe(0);
    expect(state.getManagedPermissionStatus('notifications')).toBe('granted');

    // If notifications were turned off in Android 12 system settings, flow redirects to Settings without calling TIRAMISU dialog
    os.notifState = 'permanently-denied';
    const notifBlocked = await state.triggerNotificationPermissionFlow();
    expect(notifBlocked.permanentlyDenied).toBe(true);
    expect(os.notifRequestCalls).toBe(0);
    expect(state.getPermissionModalState()).toEqual({
      kind: 'notifications',
      phase: 'permanently-denied',
    });

    // 2) Android 13+: verify Settings recovery when user switches Microphone from "Don't allow" -> "Ask every time"
    os.androidApiLevel = 35;
    os.micState = 'permanently-denied';
    await policy.syncPermissionStatusFromOs('microphone');
    const micBlocked = await state.requestMicrophonePermissionBeforeRecord();
    expect(micBlocked.permanentlyDenied).toBe(true);
    expect(state.getPermissionModalState()?.kind).toBe('microphone');

    // User hasn't changed Settings yet -> stays permanently denied
    await state.verifyPermissionModalAfterSettings();
    expect(os.recheckAfterSettingsCalls).toBe(1);
    expect(state.getPermissionModalState()?.phase).toBe('permanently-denied');

    // User switches Android Settings to "Ask every time" (prompt), then taps "تحققتُ بعد التفعيل" and denies once in the OS dialog
    const prevMicRequestCalls = os.micRequestCalls;
    os.micState = 'prompt';
    os.micNextDecision = 'soft-deny';
    await state.verifyPermissionModalAfterSettings();
    expect(os.recheckAfterSettingsCalls).toBe(2);
    expect(os.micRequestCalls).toBe(prevMicRequestCalls); // Does NOT fire a second dialog immediately
    expect(state.getPermissionModalState()).toBeNull();
    expect(state.getManagedPermissionStatus('microphone')).toBe('prompt-with-rationale');
  });

  it('supports Android 7.0+ media/audio codecs, file reader error recovery, and targeted notification settings intent', async () => {
    const { policy } = await loadHarness();
    const { validateUploadedFile } = await import('../src/utils/sanitize.ts');

    // Legacy & modern audio/video/document MIME formats accepted across Android 7.0–16
    expect(
      validateUploadedFile({ name: 'voice.3gp', type: 'audio/3gpp', size: 12000 }, 'audio').valid
    ).toBe(true);
    expect(
      validateUploadedFile({ name: 'voice.m4a', type: 'audio/x-m4a', size: 12000 }, 'audio').valid
    ).toBe(true);
    expect(
      validateUploadedFile({ name: 'clip.3gp', type: 'video/3gpp', size: 250000 }, 'video').valid
    ).toBe(true);
    expect(
      validateUploadedFile({ name: 'report.pdf', type: 'application/pdf', size: 42000 }, 'document').valid
    ).toBe(true);
    expect(
      validateUploadedFile(
        { name: 'notes.docx', type: '', size: 18000 },
        'document'
      ).valid
    ).toBe(true);

    // ChatView handles FileReader error recovery cleanly and Gradle minSdkVersion matches Android 7.0 (API 24)
    const chatViewSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/ui/views/ChatView.ts'),
      'utf8'
    );
    expect(chatViewSrc).toContain('reader.onerror');
    expect(chatViewSrc).toContain('video/3gpp');
    expect(chatViewSrc).toContain('audio/3gpp');

    const gradleVars = fs.readFileSync(
      path.resolve(process.cwd(), 'android/variables.gradle'),
      'utf8'
    );
    expect(gradleVars).toContain('minSdkVersion = 24');
    expect(gradleVars).toContain('targetSdkVersion = 36');

    const manifest = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    expect(manifest).toContain('android.permission.ACCESS_NETWORK_STATE');

    const settingsRes = await policy.openAppPermissionsSettings('notifications');
    expect(settingsRes.openedNative).toBe(true);
  });
});
