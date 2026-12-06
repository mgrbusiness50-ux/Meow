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
      openAppSettings: async () => {
        controller.openSettingsCalls += 1;
        controller.callLog.push('openAppSettings');
        return { opened: true };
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

  it('removes the internal multi-permission intro screen & drawer entry and sequentially awaits RECORD_AUDIO then POST_NOTIFICATIONS on first run', async () => {
    os.deferMicDialog = true;
    os.deferNotifDialog = true;
    os.micNextDecision = 'grant';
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

    // Advance startup sequence timer (350ms): Step 1 (RECORD_AUDIO) opens FIRST; Step 2 waits!
    await vi.advanceTimersByTimeAsync(400);
    await flushMicrotasks();
    expect(os.micRequestCalls).toBe(1);
    expect(os.notifRequestCalls).toBe(0);
    expect(os.callLog).toEqual(['request:RECORD_AUDIO']);

    // User makes a choice in Android's official RECORD_AUDIO dialog
    os.resolveDeferredMic?.();
    await flushMicrotasks();

    // ONLY AFTER RECORD_AUDIO settles does Step 2 (POST_NOTIFICATIONS) open!
    expect(os.notifRequestCalls).toBe(1);
    expect(os.callLog).toEqual(['request:RECORD_AUDIO', 'request:POST_NOTIFICATIONS']);
    expect(state.getManagedPermissionStatus('microphone')).toBe('granted');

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
    expect(os.micRequestCalls).toBe(1);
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
    expect(manifest).toContain('android.hardware.microphone');

    // Forbidden permissions remain absent (no CAMERA, no broad storage)
    expect(manifest).not.toContain('android.permission.CAMERA');
    expect(manifest).not.toContain('READ_MEDIA_IMAGES');
    expect(manifest).not.toContain('READ_MEDIA_VIDEO');
    expect(manifest).not.toContain('READ_EXTERNAL_STORAGE');
    expect(manifest).not.toContain('WRITE_EXTERNAL_STORAGE');

    // MainActivity registers MeowPermissionsPlugin and no longer triggers unsequenced ensureMicrophonePermission
    const mainActivity = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/meow/app/MainActivity.java'),
      'utf8'
    );
    expect(mainActivity).toContain('registerPlugin(MeowPermissionsPlugin.class)');
    expect(mainActivity).not.toContain('ensureMicrophonePermission');

    // Native MeowPermissionsPlugin handles official RECORD_AUDIO, POST_NOTIFICATIONS (Android 13+), and Settings Intent
    const pluginJava = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/meow/app/MeowPermissionsPlugin.java'),
      'utf8'
    );
    expect(pluginJava).toContain('@CapacitorPlugin');
    expect(pluginJava).toContain('Manifest.permission.RECORD_AUDIO');
    expect(pluginJava).toContain('Manifest.permission.POST_NOTIFICATIONS');
    expect(pluginJava).toContain('Build.VERSION_CODES.TIRAMISU');
    expect(pluginJava).toContain('ACTION_APPLICATION_DETAILS_SETTINGS');
    expect(pluginJava).not.toContain('CAMERA');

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
});
