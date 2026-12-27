import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT_DIR = path.resolve(__dirname, '..');

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('Phase 3: Firestore Decoupling & Independent FCM Push Messaging', () => {
  const originalHref = window.location.href;

  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.doUnmock('@capacitor/core');
    vi.doUnmock('@capacitor/app');
    vi.doUnmock('@capacitor/push-notifications');
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/firestoreService.ts');
    vi.doUnmock('../src/services/authService.ts');
    vi.doUnmock('../src/services/notificationService.ts');
    window.history.replaceState({}, '', originalHref);
  });

  it('1. Active app source graph (state, UI, Supabase & Push services) has zero runtime references to Firestore or Firebase Web SDK', () => {
    const srcFiles = collectTsFiles(path.join(ROOT_DIR, 'src')).filter(
      (filePath) =>
        !filePath.endsWith(path.join('services', 'firestoreService.ts')) &&
        !filePath.endsWith(path.join('services', 'authService.ts'))
    );

    const forbiddenPatterns = [
      /firestoreService/,
      /canSyncToFirestore/,
      /firebase\/firestore/,
      /firebase\/auth/,
      /firebase\/app/,
      /firebase-applet-config\.json/,
      /authService/,
    ];

    for (const filePath of srcFiles) {
      const content = fs.readFileSync(filePath, 'utf8');
      for (const pattern of forbiddenPatterns) {
        expect(content, `${path.relative(ROOT_DIR, filePath)} matched ${pattern}`).not.toMatch(
          pattern
        );
      }
    }

    // Legacy files preserved untouched on disk per safety constraint
    expect(fs.existsSync(path.join(ROOT_DIR, 'src/services/firestoreService.ts'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT_DIR, 'src/services/authService.ts'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT_DIR, 'firebase-applet-config.json'))).toBe(true);
  });

  it('2. Local/offline mode runs core user journeys cleanly via localStorage with zero Firestore calls when Supabase is not configured', async () => {
    const firestoreModuleSpy = vi.fn(() => ({
      testFirestoreConnection: vi.fn(),
      subscribeToAuthSession: vi.fn(),
      subscribeUserNotifications: vi.fn(),
      syncUserProfileToFirestore: vi.fn(),
      loadUserPreferencesFromFirestore: vi.fn(),
      syncPetToFirestore: vi.fn(),
      deletePetFromFirestore: vi.fn(),
      syncNotificationToFirestore: vi.fn(),
      deleteNotificationFromFirestore: vi.fn(),
      syncContactRequestToFirestore: vi.fn(),
      markMatingCelebratedInFirestore: vi.fn(),
      syncConversationToFirestore: vi.fn(),
      syncChatMessageToFirestore: vi.fn(),
      syncBlockedUserToFirestore: vi.fn(),
      syncReportToFirestore: vi.fn(),
    }));

    vi.doMock('../src/services/firestoreService.ts', firestoreModuleSpy);
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
      getSupabaseClient: () => null,
    }));

    const { state } = await import('../src/state.ts');

    state.setTermsAccepted(true);
    expect(
      state.completeGoogleAuthentication(
        {
          uid: 'local-user-1',
          email: 'local@meow.test',
          displayName: 'مستخدم محلي',
          photoURL: '',
          emailVerified: true,
        },
        'signup'
      )
    ).toBe(true);

    state.setOwnerDetailsCompleted('أحمد', 'المعادي', '01012345678', 'male', 'القاهرة');
    state.setOnboardingStep('completed');

    const petRes = await state.savePetAsync({
      name: 'مشمش',
      species: 'cat',
      breed: 'شيرازي (Persian)',
      gender: 'male',
      ageYears: 1,
      ageMonths: 2,
      color: 'برتقالي',
      city: 'المعادي',
      status: 'mating',
      vaccinationStatus: 'fully_vaccinated',
      healthStatus: 'ممتازة' as const,
    });
    expect(petRes.success).toBe(true);

    const targetPet = {
      id: '22222222-2222-4222-8222-222222222222',
      ownerId: 'owner-other-local-1',
      ownerName: 'سارة',
      ownerCity: 'مدينة نصر',
      ownerGovernorate: 'القاهرة',
      name: 'لولي',
      species: 'cat' as const,
      breed: 'شيرازي (Persian)',
      gender: 'female' as const,
      ageYears: 1,
      ageMonths: 6,
      color: 'أبيض',
      city: 'مدينة نصر',
      governorate: 'القاهرة',
      status: 'mating' as const,
      vaccinationStatus: 'fully_vaccinated' as const,
      healthStatus: 'ممتازة' as const,
      photos: ['/assets/meow-logo.png'],
      ownerShowPhone: true,
      ownerPrivacy: 'public' as const,
      compatibilityScore: 92,
      distanceKm: 5,
      area: '',
      personality: [],
      healthNotes: '',
      ownerAvatar: '',
      createdAt: '',
    };

    const reqRes = await state.sendContactRequestAsync(
      targetPet,
      'رسالة طلب تواصل بدون Firestore',
      petRes.pet?.id
    );
    expect(reqRes.success).toBe(true);
    expect(state.getContactRequests().length).toBeGreaterThanOrEqual(1);

    const notif = state.addNotification({
      type: 'system',
      title: 'تنبيه محلي',
      body: 'اختبار بدون Firestore',
      targetTab: 'chat',
    });
    state.markNotificationRead(notif.id);
    expect(state.dismissNotification(notif.id)).toBe(true);

    state.setShowPhoneInProfile(false);
    state.setNotificationsEnabled(false);

    state.blockUser({ userId: 'blocked-local-1', userName: 'حساب تجريبي' });
    expect(state.isUserBlocked('blocked-local-1')).toBe(true);
    state.unblockUser('blocked-local-1');
    expect(state.isUserBlocked('blocked-local-1')).toBe(false);

    state.setPendingReportTarget({
      targetUserId: targetPet.ownerId,
      targetUserName: targetPet.ownerName,
      targetType: 'pet',
      petId: targetPet.id,
      petName: targetPet.name,
    });
    const reportRes = await state.submitReportAsync('spam_or_harassment', 'إزعاج', 'اختبار');
    expect(reportRes.success).toBe(true);

    expect(firestoreModuleSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem('meow_onboarding_done')).toBe('true');
  });

  it('3. Android FCM Push Notifications initialization, registration, foreground suppression, and tap routing remain active without Firestore', async () => {
    const listeners: Record<string, (ev: unknown) => void> = {};
    const createChannelSpy = vi.fn(async () => {});
    const registerSpy = vi.fn(async () => {
      listeners.registration?.({ value: 'fcm_token_phase3_independent_9999999' });
    });

    const mockPushPlugin = {
      isConfigured: vi.fn(async () => ({ configured: true })),
      checkPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      register: registerSpy,
      createChannel: createChannelSpy,
      addListener: vi.fn(async (eventName: string, cb: (ev: unknown) => void) => {
        listeners[eventName] = cb;
        return { remove: vi.fn() };
      }),
    };

    const upsertedTokens: Array<Record<string, unknown>> = [];
    const mockSupabaseClient = {
      auth: {
        getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
        onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      },
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'register_my_push_token') {
          upsertedTokens.push(args);
          return { data: true, error: null };
        }
        return { data: null, error: null };
      }),
      from: vi.fn(() => ({})),
    };

    vi.doMock('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          PushNotifications: mockPushPlugin,
        },
      },
      registerPlugin: () => mockPushPlugin,
    }));
    vi.doMock('@capacitor/app', () => ({
      App: {
        getLaunchUrl: vi.fn(async () => null),
        addListener: vi.fn(async () => ({ remove: vi.fn() })),
      },
    }));
    vi.doMock('@capacitor/push-notifications', () => ({
      PushNotifications: mockPushPlugin,
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockSupabaseClient,
    }));

    const { state } = await import('../src/state.ts');
    const pushSvc = await import('../src/services/pushNotificationService.ts');
    pushSvc.setCachedAndroidPushTokenForTests(null);

    await Promise.resolve();
    await Promise.resolve();

    // Listeners registered cleanly on startup even though Firestore is decoupled
    expect(mockPushPlugin.addListener).toHaveBeenCalledWith('registration', expect.any(Function));
    expect(mockPushPlugin.addListener).toHaveBeenCalledWith(
      'pushNotificationReceived',
      expect.any(Function)
    );
    expect(mockPushPlugin.addListener).toHaveBeenCalledWith(
      'pushNotificationActionPerformed',
      expect.any(Function)
    );

    const USER_UUID = '11111111-1111-4111-8111-111111111111';
    const CONV_UUID = '22222222-2222-4222-8222-222222222222';
    const REQ_UUID = '33333333-3333-4333-8333-333333333333';

    const reg = await pushSvc.ensureAndroidPushRegistered({
      userId: USER_UUID,
      notificationsEnabled: true,
    });
    expect(reg.registered).toBe(true);
    expect(createChannelSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'meow_notifications',
        importance: 4,
      })
    );
    expect(registerSpy).toHaveBeenCalledTimes(1);
    expect(upsertedTokens[0]).toMatchObject({
      p_token: 'fcm_token_phase3_independent_9999999',
      p_platform: 'android',
    });

    // Tapping a background/killed push notification routes to the exact conversation screen
    listeners.pushNotificationActionPerformed?.({
      actionId: 'tap',
      notification: {
        data: {
          type: 'new_message',
          targetTab: 'chat',
          targetSubTab: 'chats',
          targetConversationId: CONV_UUID,
        },
      },
    });
    expect(state.getCurrentTab()).toBe('chat');
    expect(state.getChatSubTab()).toBe('chats');
    expect(
      (state as unknown as { activeConversationId: string | null }).activeConversationId
    ).toBe(CONV_UUID);

    // Foreground push for currently open active chat is suppressed (does not re-hydrate)
    const hydrateSpy = vi.spyOn(
      state as unknown as { hydrateSupabaseWorkspaceForUser: (id: string) => Promise<boolean> },
      'hydrateSupabaseWorkspaceForUser'
    );
    (state as unknown as { supabaseAuthUserId: string | null }).supabaseAuthUserId = USER_UUID;
    listeners.pushNotificationReceived?.({
      data: {
        type: 'new_message',
        targetTab: 'chat',
        targetConversationId: CONV_UUID,
      },
    });
    expect(hydrateSpy).not.toHaveBeenCalled();

    // Tapping a contact request notification opens chat requests tab
    listeners.pushNotificationActionPerformed?.({
      actionId: 'tap',
      notification: {
        data: {
          type: 'contact_request',
          targetTab: 'chat',
          targetSubTab: 'requests',
          targetRequestId: REQ_UUID,
        },
      },
    });
    expect(state.getCurrentTab()).toBe('chat');
    expect(state.getChatSubTab()).toBe('requests');
    expect(
      (state as unknown as { activeConversationId: string | null }).activeConversationId
    ).toBeNull();
  });

  it('4. Android native FCM infrastructure & Supabase Edge dispatcher remain intact', () => {
    const manifest = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    const mainActivity = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/MainActivity.java'),
      'utf8'
    );
    const safePush = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/SafePushNotificationsPlugin.java'),
      'utf8'
    );
    const permissionsPlugin = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/MeowPermissionsPlugin.java'),
      'utf8'
    );
    const appGradle = fs.readFileSync(path.join(ROOT_DIR, 'android/app/build.gradle'), 'utf8');
    const edgeFn = fs.readFileSync(
      path.join(ROOT_DIR, 'supabase/functions/send-push-notification/index.ts'),
      'utf8'
    );

    expect(manifest).toContain('com.google.firebase.messaging.default_notification_channel_id');
    expect(manifest).toContain('meow_notifications');
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS');
    expect(mainActivity).toContain('SafePushNotificationsPlugin.class');
    expect(mainActivity).toContain('MeowPermissionsPlugin.ensureNotificationChannels(this)');
    expect(safePush).toContain('@CapacitorPlugin');
    expect(safePush).toContain('name = "PushNotifications"');
    expect(safePush).toContain('isFirebaseMessagingConfigured');
    expect(permissionsPlugin).toContain('CHANNEL_NOTIFICATIONS_ID = "meow_notifications"');
    expect(appGradle).toContain("apply plugin: 'com.google.gms.google-services'");
    expect(appGradle).toContain('applicationId "com.meow.app"');
    expect(edgeFn).toContain('fcm.googleapis.com/v1/projects/');
    expect(edgeFn).toContain("channel_id: 'meow_notifications'");
  });

  it('5. Preserves SupabaseClient `this` binding on register_my_push_token RPC and blocks cross-user session mismatch', async () => {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    let activeSessionUserId = '11111111-1111-4111-8111-111111111111';

    class FakeSupabaseClient {
      private rest = {
        rpc: async (fn: string, args: Record<string, unknown>) => {
          rpcCalls.push({ fn, args });
          return { data: true, error: null };
        },
      };
      auth = {
        getSession: async () => ({
          data: { session: { user: { id: activeSessionUserId } } },
          error: null,
        }),
      };
      rpc(fn: string, args: Record<string, unknown>) {
        // Mirrors real @supabase/supabase-js: throws TypeError if called unbound!
        return this.rest.rpc(fn, args);
      }
    }

    const clientInstance = new FakeSupabaseClient();
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => clientInstance,
    }));

    const pushSvc = await import('../src/services/pushNotificationService.ts');
    pushSvc.setCachedAndroidPushTokenForTests(null);

    const ok = await pushSvc.upsertPushTokenInSupabase({
      userId: '11111111-1111-4111-8111-111111111111',
      token: 'fcm_bound_this_regression_token_123456',
      platform: 'android',
    });
    expect(ok).toBe(true);
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe('register_my_push_token');

    // Cross-user mismatch must be refused client-side before invoking RPC
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    activeSessionUserId = '99999999-9999-4999-8999-999999999999';
    const blocked = await pushSvc.upsertPushTokenInSupabase({
      userId: '11111111-1111-4111-8111-111111111111',
      token: 'fcm_cross_user_attempt_token_987654321',
      platform: 'android',
    });
    expect(blocked).toBe(false);
    expect(rpcCalls).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('6. Handles FCM token rotation via registration listener and updates cached token', async () => {
    const listeners: Record<string, (ev: unknown) => void> = {};
    const receivedTokens: string[] = [];

    const mockPlugin = {
      isConfigured: vi.fn(async () => ({ configured: true })),
      checkPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      register: vi.fn(async () => {
        listeners.registration?.({ value: 'fcm_initial_token_aaaaaaaaaaaaaaaa' });
      }),
      addListener: vi.fn(async (eventName: string, cb: (ev: unknown) => void) => {
        listeners[eventName] = cb;
        return { remove: vi.fn() };
      }),
    };

    const pushSvc = await import('../src/services/pushNotificationService.ts');
    pushSvc.setCachedAndroidPushTokenForTests(null);

    const cleanup = await pushSvc.initAndroidPushNotifications({
      pluginOverride: mockPlugin,
      getContext: () => ({
        activeConversationId: null,
        currentTab: 'mating',
        notificationsEnabled: true,
      }),
      onTokenReceived: (token) => {
        receivedTokens.push(token);
      },
      onNotificationTap: () => {},
    });

    await pushSvc.ensureAndroidPushRegistered({
      userId: '11111111-1111-4111-8111-111111111111',
      notificationsEnabled: true,
      pluginOverride: mockPlugin,
    });
    expect(pushSvc.getCachedAndroidPushToken()).toBe('fcm_initial_token_aaaaaaaaaaaaaaaa');

    // Simulate Firebase MessagingService.onNewToken() rotation
    listeners.registration?.({ value: 'fcm_rotated_token_bbbbbbbbbbbbbbbb' });
    expect(pushSvc.getCachedAndroidPushToken()).toBe('fcm_rotated_token_bbbbbbbbbbbbbbbb');
    expect(receivedTokens).toEqual([
      'fcm_initial_token_aaaaaaaaaaaaaaaa',
      'fcm_rotated_token_bbbbbbbbbbbbbbbb',
    ]);

    cleanup();
  });

  it('7. Enforces meow-50b34 Firebase validation in Android workflows, pre-Android-13 checks, and least-privilege user_push_tokens RLS', () => {
    const debugWf = fs.readFileSync(
      path.join(ROOT_DIR, '.github/workflows/android-debug-apk.yml'),
      'utf8'
    );
    const releaseWf = fs.readFileSync(
      path.join(ROOT_DIR, '.github/workflows/android-release-apk.yml'),
      'utf8'
    );
    expect(debugWf).toContain('c.project_info.project_id !== "meow-50b34"');
    expect(releaseWf).toContain('c.project_info.project_id !== "meow-50b34"');

    const safePushJava = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/SafePushNotificationsPlugin.java'),
      'utf8'
    );
    expect(safePushJava).toContain('areNotificationsEnabled()');
    expect(safePushJava).toContain('Build.VERSION_CODES.TIRAMISU');
    expect(safePushJava).toContain('public void checkPermissions(PluginCall call)');
    expect(safePushJava).toContain('public void requestPermissions(PluginCall call)');

    const foundation005 = fs.readFileSync(
      path.join(ROOT_DIR, 'supabase/foundation/005_p4_ops_storage_outbox.sql'),
      'utf8'
    );
    expect(foundation005).toContain('ALTER TABLE public.user_push_tokens ENABLE ROW LEVEL SECURITY;');
    expect(foundation005).toContain('GRANT SELECT, UPDATE, DELETE ON TABLE public.user_push_tokens TO authenticated;');
    expect(foundation005).toContain('REVOKE ALL ON FUNCTION public.register_my_push_token(text, text, text) FROM PUBLIC, anon;');
    expect(foundation005).toContain('v_uid uuid := auth.uid();');
    expect(foundation005).toContain('USING (auth.uid() = user_id)');
  });
});

