import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT_DIR = path.resolve(__dirname, '..');

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const CONV_ID = '33333333-3333-4333-8333-333333333333';
const NOTIF_ID = '44444444-4444-4444-8444-444444444444';

const flushMicrotasks = async (rounds = 10) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

describe('Phase 5: Android Native, Capacitor, FCM & Media Hardening', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('@capacitor/core');
    vi.doUnmock('@capacitor/app');
    vi.doUnmock('@capacitor/push-notifications');
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseAuthService.ts');
    vi.doUnmock('../src/services/supabaseDataService.ts');
    vi.doUnmock('../src/services/supabaseChatService.ts');
    document.body.innerHTML = '';
  });

  it('1. Android Native Java & Manifest contracts: safe FCM override, foreground suppression, single plugin registration, safe file picker, and minimal permissions', () => {
    const mainActivity = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/MainActivity.java'),
      'utf8'
    );
    const safePush = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/SafePushNotificationsPlugin.java'),
      'utf8'
    );
    const chromeClient = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/java/com/meow/app/MeowWebChromeClient.java'),
      'utf8'
    );
    const manifest = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    const buildGradle = fs.readFileSync(
      path.join(ROOT_DIR, 'android/app/build.gradle'),
      'utf8'
    );

    // MainActivity single safe plugin set via setPlugins() without registering raw PushNotificationsPlugin
    expect(mainActivity).toContain('bridgeBuilder.setPlugins(filteredPlugins)');
    expect(mainActivity).toContain('SafePushNotificationsPlugin.class');
    expect(mainActivity).toContain('MeowPermissionsPlugin.class');
    expect(mainActivity).toContain('GoogleAuthPlugin.class');
    expect(mainActivity).toContain('new MeowWebChromeClient(getBridge())');
    expect(mainActivity).toContain('!PushNotificationsPlugin.class.equals(pluginClass)');
    expect(mainActivity).not.toMatch(/filteredPlugins\.add\(PushNotificationsPlugin\.class\)/);

    // SafePushNotificationsPlugin: Capacitor 8 compatible name + foreground context suppression
    expect(safePush).toContain('public class SafePushNotificationsPlugin extends PushNotificationsPlugin');
    expect(safePush).toContain('name = "PushNotifications"');
    expect(safePush).toContain('public void setForegroundContext(PluginCall call)');
    expect(safePush).toContain('public void fireNotification(RemoteMessage remoteMessage)');
    expect(safePush).toContain('notifyListeners("pushNotificationReceived", remoteMessageData, true)');
    expect(safePush).toContain('if (!fgNotificationsEnabled || sameOpenConversation)');
    expect(safePush).toContain('super.fireNotification(remoteMessage);');
    expect(safePush).toContain('public void isConfigured(PluginCall call)');

    // MeowWebChromeClient: catches general Exception in picker launch & cleans UUID cache dir recursively
    expect(chromeClient).toContain('if (resourceList.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE))');
    expect(chromeClient).toContain('request.deny();');
    expect(chromeClient).toContain('filePickerLauncher.launch(openDocIntent);');
    expect(chromeClient).toContain('filePickerLauncher.launch(getContentIntent);');
    expect(chromeClient).not.toContain('ActivityNotFoundException');
    expect(chromeClient).toContain('deleteRecursively(itemDir);');

    // AndroidManifest & Gradle hygiene
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS');
    expect(manifest).toContain('android.permission.RECORD_AUDIO');
    expect(manifest).toContain('android.permission.MODIFY_AUDIO_SETTINGS');
    expect(manifest).toContain('android.permission.INTERNET');
    expect(manifest).toContain('android.permission.VIBRATE');
    expect(manifest).toContain('com.google.firebase.messaging.default_notification_channel_id');
    expect(manifest).toContain('meow_notifications');
    expect(manifest).toContain('android:launchMode="singleTask"');
    expect(manifest).toContain('android:scheme="@string/custom_url_scheme"');
    expect(manifest).toContain('android:host="auth-callback"');
    expect(manifest).toContain('android.permission.CAMERA');
    expect(manifest).toContain('android.hardware.camera\" android:required=\"false\"');
    expect(manifest).toContain('android.hardware.camera.autofocus\" android:required=\"false\"');
    expect(chromeClient).toContain('cameraPermissionLauncher.launch(Manifest.permission.CAMERA)');
    expect(manifest).not.toContain('READ_EXTERNAL_STORAGE');
    expect(manifest).not.toContain('WRITE_EXTERNAL_STORAGE');
    expect(manifest).not.toContain('READ_MEDIA_IMAGES');
    expect(manifest).not.toContain('READ_MEDIA_VIDEO');
    expect(buildGradle).toContain('applicationId "com.meow.app"');
    expect(buildGradle).toContain("apply plugin: 'com.google.gms.google-services'");
  });

  it('2. pushNotificationService.syncAndroidPushForegroundContext and notificationService.showSystemNotification respect native platform', async () => {
    const setForegroundContextMock = vi.fn(async () => {});
    const notifCtorSpy = vi.fn();

    vi.stubGlobal('Notification', Object.assign(notifCtorSpy, { permission: 'granted' }));

    vi.doMock('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          PushNotifications: {
            checkPermissions: vi.fn(),
            requestPermissions: vi.fn(),
            register: vi.fn(),
            addListener: vi.fn(),
            setForegroundContext: setForegroundContextMock,
          },
        },
      },
      registerPlugin: vi.fn(),
    }));
    vi.doMock('@capacitor/push-notifications', () => ({
      PushNotifications: {
        checkPermissions: vi.fn(),
        requestPermissions: vi.fn(),
        register: vi.fn(),
        addListener: vi.fn(),
        setForegroundContext: setForegroundContextMock,
      },
    }));

    const { syncAndroidPushForegroundContext } = await import(
      '../src/services/pushNotificationService.ts'
    );
    const { showSystemNotification } = await import('../src/services/notificationService.ts');

    await syncAndroidPushForegroundContext({
      activeConversationId: CONV_ID,
      notificationsEnabled: true,
    });
    expect(setForegroundContextMock).toHaveBeenCalledWith({
      activeConversationId: CONV_ID,
      notificationsEnabled: true,
    });

    await showSystemNotification({
      id: NOTIF_ID,
      type: 'new_message',
      title: 'رسالة جديدة',
      body: 'أهلا بك',
      createdAt: 'الآن',
      timestampLabel: 'الآن',
      read: false,
      targetTab: 'chat',
      targetConversationId: CONV_ID,
    });
    expect(notifCtorSpy).not.toHaveBeenCalled();
  });

  it('3. StateManager replays cold-start killed-app FCM tap after workspace hydration, syncs native foreground context, and cleans chat media on background/back', async () => {
    const setForegroundContextMock = vi.fn(async () => {});
    const markNotifsReadMock = vi.fn(async () => {});
    const markConvReadMock = vi.fn(async () => {});

    const hydratedConv = {
      id: CONV_ID,
      otherUserId: OTHER_ID,
      otherUserName: 'سارة',
      otherUserAvatar: '',
      petId: '55555555-5555-4555-8555-555555555555',
      petName: 'لولي',
      petPhoto: '/assets/meow-logo.png',
      petType: 'mating' as const,
      messages: [
        {
          id: '66666666-6666-4666-8666-666666666666',
          senderId: OTHER_ID,
          senderName: 'سارة',
          text: 'رسالة قبل الفتح',
          timestamp: 'الآن',
          createdAtMs: Date.now() - 1000,
          isFromUser: false,
          status: 'delivered' as const,
        },
      ],
      lastMessage: 'رسالة قبل الفتح',
      lastMessageTime: 'الآن',
      unreadCount: 1,
    };

    const hydratedNotif = {
      id: NOTIF_ID,
      type: 'new_message' as const,
      title: 'رسالة من سارة',
      body: 'رسالة قبل الفتح',
      createdAt: 'الآن',
      timestampLabel: 'الآن',
      read: false,
      targetTab: 'chat' as const,
      targetSubTab: 'chats' as const,
      targetConversationId: CONV_ID,
    };

    vi.doMock('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          PushNotifications: {
            isConfigured: vi.fn(async () => ({ configured: true })),
            checkPermissions: vi.fn(async () => ({ receive: 'granted' })),
            requestPermissions: vi.fn(async () => ({ receive: 'granted' })),
            register: vi.fn(async () => {}),
            addListener: vi.fn(async () => ({ remove: vi.fn() })),
            setForegroundContext: setForegroundContextMock,
          },
        },
      },
      registerPlugin: vi.fn(),
    }));
    vi.doMock('@capacitor/app', () => ({
      App: {
        getLaunchUrl: vi.fn(async () => null),
        addListener: vi.fn(async () => ({ remove: vi.fn() })),
      },
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => null,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      clearSupabasePasswordRecoveryState: vi.fn(),
      closeExternalAuthBrowserIfOpen: vi.fn(),
      fetchSupabaseUserAccountBundle: vi.fn(async () => ({
        success: true,
        bundle: {
          exists: true,
          onboardingDone: true,
          role: 'user',
          profile: {
            id: USER_ID,
            name: 'أحمد',
            avatar: '',
            email: 'ahmed@meow.app',
            phone: '01012345678',
            city: 'القاهرة',
            privacyMode: 'private',
            showPhoneOnlyAfterApproval: false,
            showPhoneInProfile: false,
            notificationsEnabled: true,
          },
        },
      })),
      getCurrentSupabaseSession: vi.fn(async () => ({
        session: null,
        user: null,
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(async () => ({ success: true })),
      signOutFromSupabase: vi.fn(async () => ({ success: true, message: 'ok' })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(async () => ({ success: true })),
    }));
    vi.doMock('../src/services/supabaseDataService.ts', () => ({
      addCustomStickerInSupabase: vi.fn(),
      addHealthRecordInSupabase: vi.fn(),
      createContactRequestInSupabase: vi.fn(),
      createReportInSupabase: vi.fn(),
      deleteCustomStickerInSupabase: vi.fn(),
      dismissNotificationInSupabase: vi.fn(),
      fetchConversationMessagesInSupabase: vi.fn(),
      hideConversationInSupabase: vi.fn(),
      hydrateSupabaseWorkspace: vi.fn(async () => ({
        success: true,
        data: {
          matingPets: [],
          adoptionPets: [],
          userPets: [],
          userGroupAdoptionListing: null,
          savedPetIds: [],
          contactRequests: [],
          conversations: [hydratedConv],
          notifications: [hydratedNotif],
          healthRecords: [],
          blockedUsers: [],
          reports: [],
          customStickers: [],
        },
      })),
      markContactRequestCelebratedInSupabase: vi.fn(),
      markConversationReadInSupabase: markConvReadMock,
      markConversationWelcomeCelebratedInSupabase: vi.fn(),
      markNotificationsReadInSupabase: markNotifsReadMock,
      removeGroupAdoptionInSupabase: vi.fn(),
      respondContactRequestInSupabase: vi.fn(),
      retryAdminEmailNotificationInSupabase: vi.fn(),
      saveGroupAdoptionInSupabase: vi.fn(),
      sendMessageInSupabase: vi.fn(),
      setConversationPinnedInSupabase: vi.fn(),
      softDeletePetInSupabase: vi.fn(),
      submitSupportMessageToSupabase: vi.fn(),
      subscribeToSupabaseWorkspaceRealtime: vi.fn(() => () => {}),
      syncBlockInSupabase: vi.fn(),
      toggleSavedPetInSupabase: vi.fn(),
      updateRealtimeAuthToken: vi.fn(),
      upsertPetInSupabase: vi.fn(),
      withdrawContactRequestInSupabase: vi.fn(),
    }));
    vi.doMock('../src/services/supabaseChatService.ts', () => ({
      clearChatSignedUrlCache: vi.fn(),
      deleteChatMediaObjects: vi.fn(),
      editMessageInSupabase: vi.fn(),
      markMessagesDeliveredInSupabase: vi.fn(),
      resolveChatMediaSignedUrl: vi.fn(),
      sendExtendedChatMessageInSupabase: vi.fn(async () => ({
        success: true,
        data: { id: 'audio-msg-1', status: 'sent', timestamp: 'الآن', createdAtMs: Date.now() },
      })),
      setConversationMutedInSupabase: vi.fn(),
      softDeleteMessageInSupabase: vi.fn(),
      uploadChatMediaInSupabase: vi.fn(async () => ({
        success: true,
        storagePath: `${CONV_ID}/${USER_ID}/voice.webm`,
        signedUrl: 'https://cdn.meow.app/signed/voice.webm',
      })),
    }));

    const { state } = await import('../src/state.ts');
    await flushMicrotasks(12);

    const cleanupEvents: number[] = [];
    window.addEventListener('meow:chat-media-cleanup', () => {
      cleanupEvents.push(Date.now());
    });

    // Simulate cold-start FCM tap arriving while signed in BEFORE workspace finishes hydrating target conversation
    (
      state as unknown as {
        supabaseAuthUserId: string | null;
        supabaseSession: { access_token: string; user: { id: string } } | null;
      }
    ).supabaseAuthUserId = USER_ID;
    (
      state as unknown as {
        supabaseSession: { access_token: string; user: { id: string } } | null;
      }
    ).supabaseSession = { access_token: 'tok', user: { id: USER_ID } };

    state.handleExternalPushTap({
      notificationId: NOTIF_ID,
      type: 'new_message',
      targetTab: 'chat',
      targetSubTab: 'chats',
      targetConversationId: CONV_ID,
    });
    await flushMicrotasks(15);

    // After hydration completes, pending tap should mark notification & conversation read and sync native context
    expect(state.getCurrentTab()).toBe('chat');
    expect(state.getActiveConversation()?.id).toBe(CONV_ID);
    expect(state.getNotifications().find((n) => n.id === NOTIF_ID)?.read).toBe(true);
    expect(markNotifsReadMock).toHaveBeenCalled();
    expect(markConvReadMock).toHaveBeenCalledWith(CONV_ID);
    expect(setForegroundContextMock).toHaveBeenLastCalledWith({
      activeConversationId: CONV_ID,
      notificationsEnabled: true,
    });

    // Backgrounding or hardware Back triggers media cleanup and updates foreground context
    state.handleAppBackgrounded();
    expect(cleanupEvents.length).toBe(1);

    expect(state.handleHardwareBack()).toBe(true);
    expect(state.getActiveConversation()).toBeNull();
    expect(cleanupEvents.length).toBe(2);
    expect(setForegroundContextMock).toHaveBeenLastCalledWith({
      activeConversationId: null,
      notificationsEnabled: true,
    });

    // Audio upload revokes local preview blob URL once signedUrl is returned
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const audioRes = await state.sendChatAudioAttachmentAsync({
      conversationId: CONV_ID,
      audioBlob: new Blob(['audio-bytes'], { type: 'audio/webm' }),
      mimeType: 'audio/webm',
      duration: 4,
      localPreviewUrl: 'blob:local-audio-preview',
    });
    expect(audioRes.success).toBe(true);
    expect(revokeSpy).toHaveBeenCalledWith('blob:local-audio-preview');
  });

  it('4. ChatView audio playback error resets button cleanly and disposeChatMediaResources stops playback on cleanup event', async () => {
    const pauseSpy = vi.fn();
    let mode: 'reject' | 'play' = 'reject';
    let lastAudioInstance: {
      pause: () => void;
      onended?: (() => void) | null;
      onerror?: (() => void) | null;
    } | null = null;

    class MockAudio {
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      src: string;
      constructor(src: string) {
        this.src = src;
        lastAudioInstance = this;
      }
      pause = pauseSpy;
      play = vi.fn(() => {
        if (mode === 'reject') {
          return Promise.reject(Object.assign(new Error('NotAllowedError'), { name: 'NotAllowedError' }));
        }
        return Promise.resolve();
      });
    }
    vi.stubGlobal('Audio', MockAudio);

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
      getSupabaseClient: () => null,
    }));

    const { state } = await import('../src/state.ts');
    const chatView = await import('../src/ui/views/ChatView.ts');

    const conv = {
      id: CONV_ID,
      otherUserId: OTHER_ID,
      otherUserName: 'سارة',
      otherUserAvatar: '',
      petId: '55555555-5555-4555-8555-555555555555',
      petName: 'لولي',
      petPhoto: '/assets/meow-logo.png',
      petType: 'mating' as const,
      messages: [
        {
          id: 'msg-audio-1',
          senderId: OTHER_ID,
          senderName: 'سارة',
          text: '',
          type: 'audio' as const,
          audioDuration: 5,
          fileUrl: 'https://cdn.meow.app/audio/voice1.webm',
          timestamp: 'الآن',
          createdAtMs: Date.now(),
          isFromUser: false,
          status: 'read' as const,
        },
      ],
      lastMessage: '🎤 رسالة صوتية',
      lastMessageTime: 'الآن',
      unreadCount: 0,
    };

    (state as unknown as { conversations: Array<typeof conv> }).conversations = [conv];
    state.setCurrentTab('chat');
    state.setActiveConversationId(CONV_ID);

    document.body.innerHTML = chatView.renderChatView();
    chatView.attachChatEvents();

    const playBtn = document.querySelector<HTMLButtonElement>('.play-audio-msg-btn[data-msg-id="msg-audio-1"]');
    expect(playBtn).not.toBeNull();

    // Case A: audio.play() rejects -> button recovers from Pause back to Play
    mode = 'reject';
    playBtn!.click();
    await flushMicrotasks(6);
    expect(playBtn!.innerHTML).toContain('fa-play');

    // Case B: audio.play() succeeds, then 'meow:chat-media-cleanup' stops playback and resets button
    mode = 'play';
    playBtn!.click();
    await flushMicrotasks(4);
    expect(lastAudioInstance).not.toBeNull();
    expect(playBtn!.innerHTML).toContain('fa-pause');

    window.dispatchEvent(new CustomEvent('meow:chat-media-cleanup'));
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(playBtn!.innerHTML).toContain('fa-play');
  });

  it('5. Android FCM registration waits for registration listener completion and prevents duplicate listener init or parallel register()', async () => {
    const events: string[] = [];
    const listeners: Record<string, ((ev: unknown) => void) | undefined> = {};
    let resolveDelayedRegListener!: (handle: { remove: ReturnType<typeof vi.fn> }) => void;

    const addListenerMock = vi.fn((eventName: string, cb: (ev: unknown) => void) => {
      events.push(`addListener:${eventName}`);
      listeners[eventName] = cb;
      if (eventName === 'registration') {
        return new Promise<{ remove: ReturnType<typeof vi.fn> }>((resolve) => {
          resolveDelayedRegListener = resolve;
        });
      }
      return Promise.resolve({ remove: vi.fn() });
    });

    const registerMock = vi.fn(async () => {
      events.push('register');
      listeners.registration?.({ value: 'fcm_ordered_token_1234567890abcdef' });
    });

    const mockPlugin = {
      isConfigured: vi.fn(async () => ({ configured: true })),
      checkPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      createChannel: vi.fn(async () => {}),
      register: registerMock,
      unregister: vi.fn(async () => {}),
      addListener: addListenerMock,
    };

    const upsertedTokens: Array<Record<string, unknown>> = [];
    const mockSupabase = {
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
          PushNotifications: mockPlugin,
        },
      },
      registerPlugin: () => mockPlugin,
    }));
    vi.doMock('@capacitor/push-notifications', () => ({
      PushNotifications: mockPlugin,
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockSupabase,
    }));

    const pushSvc = await import('../src/services/pushNotificationService.ts');
    pushSvc.setCachedAndroidPushTokenForTests(null);

    // 1. Before any initAndroidPushNotifications(), native ensureAndroidPushRegistered refuses to call plugin.register()
    const beforeInitRes = await pushSvc.ensureAndroidPushRegistered({
      userId: USER_ID,
      notificationsEnabled: true,
      promptIfNeeded: false,
    });
    expect(beforeInitRes).toMatchObject({
      registered: false,
      reason: 'registration_listener_not_ready',
    });
    expect(registerMock).not.toHaveBeenCalled();

    // 2. Start initAndroidPushNotifications twice concurrently (delayed registration listener)
    const onTokenReceived = vi.fn(async (token: string) => {
      events.push('onTokenReceived');
      await pushSvc.upsertPushTokenInSupabase({
        userId: USER_ID,
        token,
        platform: 'android',
      });
    });

    const initOpts = {
      getContext: () => ({
        activeConversationId: null,
        currentTab: 'mating',
        notificationsEnabled: true,
      }),
      onTokenReceived,
      onNotificationTap: vi.fn(),
    };

    const initP1 = pushSvc.initAndroidPushNotifications(initOpts);
    const initP2 = pushSvc.initAndroidPushNotifications(initOpts);

    // Trigger two parallel ensureAndroidPushRegistered calls BEFORE registration listener completes
    const regP1 = pushSvc.ensureAndroidPushRegistered({
      userId: USER_ID,
      notificationsEnabled: true,
      promptIfNeeded: false,
    });
    const regP2 = pushSvc.ensureAndroidPushRegistered({
      userId: USER_ID,
      notificationsEnabled: true,
      promptIfNeeded: false,
    });

    await flushMicrotasks(6);
    // plugin.register() must NOT have been called yet while addListener('registration') is pending
    expect(registerMock).not.toHaveBeenCalled();
    expect(pushSvc.isAndroidPushRegistrationListenerReady()).toBe(false);

    // Complete delayed registration listener attachment
    resolveDelayedRegListener({ remove: vi.fn() });
    const [cleanup1, cleanup2, res1, res2] = await Promise.all([initP1, initP2, regP1, regP2]);

    expect(pushSvc.isAndroidPushRegistrationListenerReady()).toBe(true);
    expect(cleanup1).toBe(cleanup2);

    // Sequential re-init while active also returns existing cleanup without re-attaching listeners
    const cleanup3 = await pushSvc.initAndroidPushNotifications(initOpts);
    expect(cleanup3).toBe(cleanup1);
    expect(
      addListenerMock.mock.calls.filter(([name]) => name === 'registration')
    ).toHaveLength(1);

    // Parallel registration deduplicated into a single plugin.register() after listener completion
    expect(registerMock).toHaveBeenCalledTimes(1);
    expect(res1.registered).toBe(true);
    expect(res2.registered).toBe(true);
    expect(events.indexOf('addListener:registration')).toBeLessThan(events.indexOf('register'));
    expect(onTokenReceived).toHaveBeenCalledWith('fcm_ordered_token_1234567890abcdef');
    expect(upsertedTokens.length).toBeGreaterThanOrEqual(1);

    cleanup1();
    expect(pushSvc.isAndroidPushRegistrationListenerReady()).toBe(false);
  });

  it('6. Listener init cleans up partial handles on failure, refuses register() if any required listener failed, and retries via StateManager', async () => {
    const regRemoveMock = vi.fn();
    const errRemoveMock = vi.fn();
    let shouldFailThirdListener = true;
    const listeners: Record<string, ((ev: unknown) => void) | undefined> = {};

    const addListenerMock = vi.fn(async (eventName: string, cb: (ev: unknown) => void) => {
      if (eventName === 'registration') {
        listeners.registration = cb;
        return { remove: regRemoveMock };
      }
      if (eventName === 'registrationError') {
        listeners.registrationError = cb;
        return { remove: errRemoveMock };
      }
      if (eventName === 'pushNotificationReceived' && shouldFailThirdListener) {
        throw new Error('transient listener bridge failure');
      }
      listeners[eventName] = cb;
      return { remove: vi.fn() };
    });

    const registerMock = vi.fn(async () => {
      listeners.registration?.({ value: 'fcm_recovered_token_1234567890abc' });
    });

    const mockPlugin = {
      isConfigured: vi.fn(async () => ({ configured: true })),
      checkPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      createChannel: vi.fn(async () => {}),
      register: registerMock,
      unregister: vi.fn(async () => {}),
      addListener: addListenerMock,
    };

    const upsertedTokens: Array<Record<string, unknown>> = [];
    const mockSupabase = {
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
          PushNotifications: mockPlugin,
        },
      },
      registerPlugin: () => mockPlugin,
    }));
    vi.doMock('@capacitor/app', () => ({
      App: {
        addListener: vi.fn(async () => ({ remove: vi.fn() })),
        getLaunchUrl: vi.fn(async () => null),
      },
    }));
    vi.doMock('@capacitor/push-notifications', () => ({
      PushNotifications: mockPlugin,
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockSupabase,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      closeExternalAuthBrowserIfOpen: vi.fn(),
      fetchSupabaseUserAccountBundle: vi.fn(async () => ({
        success: true,
        bundle: {
          exists: true,
          onboardingDone: true,
          role: 'user',
          profile: {
            id: USER_ID,
            name: 'أحمد',
            avatar: '',
            email: 'ahmed@meow.app',
            phone: '01012345678',
            city: 'القاهرة',
            privacyMode: 'private',
            showPhoneOnlyAfterApproval: false,
            showPhoneInProfile: false,
            notificationsEnabled: true,
          },
        },
      })),
      getCurrentSupabaseSession: vi.fn(async () => ({
        session: null,
        user: null,
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(async () => ({ success: true })),
      signOutFromSupabase: vi.fn(async () => ({ success: true, message: 'ok' })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(async () => ({ success: true })),
    }));
    vi.doMock('../src/services/supabaseDataService.ts', () => ({
      addCustomStickerInSupabase: vi.fn(),
      addHealthRecordInSupabase: vi.fn(),
      createContactRequestInSupabase: vi.fn(),
      createReportInSupabase: vi.fn(),
      deleteCustomStickerInSupabase: vi.fn(),
      dismissNotificationInSupabase: vi.fn(),
      fetchConversationMessagesInSupabase: vi.fn(),
      hideConversationInSupabase: vi.fn(),
      hydrateSupabaseWorkspace: vi.fn(async () => ({
        success: true,
        data: {
          matingPets: [],
          adoptionPets: [],
          userPets: [],
          userGroupAdoptionListing: null,
          savedPetIds: [],
          contactRequests: [],
          conversations: [],
          notifications: [],
          healthRecords: [],
          blockedUsers: [],
          reports: [],
          customStickers: [],
        },
      })),
      markContactRequestCelebratedInSupabase: vi.fn(),
      markConversationReadInSupabase: vi.fn(),
      markConversationWelcomeCelebratedInSupabase: vi.fn(),
      markNotificationsReadInSupabase: vi.fn(),
      removeGroupAdoptionInSupabase: vi.fn(),
      respondContactRequestInSupabase: vi.fn(),
      retryAdminEmailNotificationInSupabase: vi.fn(),
      saveGroupAdoptionInSupabase: vi.fn(),
      sendMessageInSupabase: vi.fn(),
      setConversationPinnedInSupabase: vi.fn(),
      softDeletePetInSupabase: vi.fn(),
      submitSupportMessageToSupabase: vi.fn(),
      subscribeToSupabaseWorkspaceRealtime: vi.fn(() => () => {}),
      syncBlockInSupabase: vi.fn(),
      toggleSavedPetInSupabase: vi.fn(),
      updateRealtimeAuthToken: vi.fn(),
      upsertPetInSupabase: vi.fn(),
      withdrawContactRequestInSupabase: vi.fn(),
    }));
    vi.doMock('../src/services/supabaseChatService.ts', () => ({
      clearChatSignedUrlCache: vi.fn(),
      deleteChatMediaObjects: vi.fn(),
      editMessageInSupabase: vi.fn(),
      markMessagesDeliveredInSupabase: vi.fn(),
      resolveChatMediaSignedUrl: vi.fn(),
      sendExtendedChatMessageInSupabase: vi.fn(),
      setConversationMutedInSupabase: vi.fn(),
      softDeleteMessageInSupabase: vi.fn(),
      uploadChatMediaInSupabase: vi.fn(),
    }));

    const pushSvc = await import('../src/services/pushNotificationService.ts');
    pushSvc.setCachedAndroidPushTokenForTests(null);

    const { state } = await import('../src/state.ts');
    await flushMicrotasks(12);

    // Partial failure on startup cleaned up earlier attached handles and did NOT mark listeners ready
    expect(regRemoveMock).toHaveBeenCalledTimes(1);
    expect(errRemoveMock).toHaveBeenCalledTimes(1);
    expect(pushSvc.isAndroidPushRegistrationListenerReady()).toBe(false);
    expect(
      (state as unknown as { androidPushInitPromise: Promise<unknown> | null }).androidPushInitPromise
    ).toBeNull();

    // Direct registration call also refuses while allListenersAttached is false
    const refused = await pushSvc.ensureAndroidPushRegistered({
      userId: USER_ID,
      notificationsEnabled: true,
      promptIfNeeded: false,
    });
    expect(refused).toMatchObject({
      registered: false,
      reason: 'registration_listener_not_ready',
    });
    expect(registerMock).not.toHaveBeenCalled();

    // Now bridge recovers -> StateManager retry re-attaches all 4 listeners and registers FCM
    shouldFailThirdListener = false;
    (
      state as unknown as {
        supabaseAuthUserId: string | null;
        supabaseSession: { access_token: string; user: { id: string } } | null;
      }
    ).supabaseAuthUserId = USER_ID;
    (
      state as unknown as {
        supabaseSession: { access_token: string; user: { id: string } } | null;
      }
    ).supabaseSession = { access_token: 'tok', user: { id: USER_ID } };

    await (
      state as unknown as {
        loadSupabaseAccountForUser: (uid: string) => Promise<unknown>;
      }
    ).loadSupabaseAccountForUser(USER_ID);
    await flushMicrotasks(12);

    expect(pushSvc.isAndroidPushRegistrationListenerReady()).toBe(true);
    expect(registerMock).toHaveBeenCalledTimes(1);
    expect(upsertedTokens.some((r) => r.p_token === 'fcm_recovered_token_1234567890abc')).toBe(true);
  });

  it('7. New user completeOnboardingWithSupabase registers Android FCM immediately even after unauthenticated startup permissions', async () => {
    const listeners: Record<string, ((ev: unknown) => void) | undefined> = {};
    const registerMock = vi.fn(async () => {
      listeners.registration?.({ value: 'fcm_new_user_onboarding_token_1234' });
    });

    const mockPushPlugin = {
      isConfigured: vi.fn(async () => ({ configured: true })),
      checkPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      createChannel: vi.fn(async () => {}),
      register: registerMock,
      unregister: vi.fn(async () => {}),
      addListener: vi.fn(async (eventName: string, cb: (ev: unknown) => void) => {
        listeners[eventName] = cb;
        return { remove: vi.fn() };
      }),
    };

    const mockPermsPlugin = {
      checkPermissions: vi.fn(async () => ({
        microphone: 'granted' as const,
        notifications: 'granted' as const,
        askedMicrophone: true,
        askedNotifications: true,
        androidApiLevel: 34,
      })),
      requestMicrophonePermission: vi.fn(async () => ({
        permission: 'microphone' as const,
        state: 'granted' as const,
        granted: true,
        canRequestAgain: false,
        permanentlyDenied: false,
      })),
      requestNotificationsPermission: vi.fn(async () => ({
        permission: 'notifications' as const,
        state: 'granted' as const,
        granted: true,
        canRequestAgain: false,
        permanentlyDenied: false,
      })),
    };

    const upsertedTokens: Array<Record<string, unknown>> = [];
    const mockSupabase = {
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
          MeowPermissions: mockPermsPlugin,
        },
      },
      registerPlugin: () => mockPushPlugin,
    }));
    vi.doMock('@capacitor/app', () => ({
      App: {
        addListener: vi.fn(async () => ({ remove: vi.fn() })),
        getLaunchUrl: vi.fn(async () => null),
      },
    }));
    vi.doMock('@capacitor/push-notifications', () => ({
      PushNotifications: mockPushPlugin,
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockSupabase,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      closeExternalAuthBrowserIfOpen: vi.fn(),
      fetchSupabaseUserAccountBundle: vi.fn(),
      getCurrentSupabaseSession: vi.fn(async () => ({
        session: null,
        user: null,
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(async () => ({ success: true })),
      signOutFromSupabase: vi.fn(async () => ({ success: true, message: 'ok' })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(async () => ({ success: true })),
    }));
    vi.doMock('../src/services/supabaseDataService.ts', () => ({
      addCustomStickerInSupabase: vi.fn(),
      addHealthRecordInSupabase: vi.fn(),
      createContactRequestInSupabase: vi.fn(),
      createReportInSupabase: vi.fn(),
      deleteCustomStickerInSupabase: vi.fn(),
      dismissNotificationInSupabase: vi.fn(),
      fetchConversationMessagesInSupabase: vi.fn(),
      hideConversationInSupabase: vi.fn(),
      hydrateSupabaseWorkspace: vi.fn(async () => ({
        success: true,
        data: {
          matingPets: [],
          adoptionPets: [],
          userPets: [],
          userGroupAdoptionListing: null,
          savedPetIds: [],
          contactRequests: [],
          conversations: [],
          notifications: [],
          healthRecords: [],
          blockedUsers: [],
          reports: [],
          customStickers: [],
        },
      })),
      markContactRequestCelebratedInSupabase: vi.fn(),
      markConversationReadInSupabase: vi.fn(),
      markConversationWelcomeCelebratedInSupabase: vi.fn(),
      markNotificationsReadInSupabase: vi.fn(),
      removeGroupAdoptionInSupabase: vi.fn(),
      respondContactRequestInSupabase: vi.fn(),
      retryAdminEmailNotificationInSupabase: vi.fn(),
      saveGroupAdoptionInSupabase: vi.fn(),
      sendMessageInSupabase: vi.fn(),
      setConversationPinnedInSupabase: vi.fn(),
      softDeletePetInSupabase: vi.fn(),
      submitSupportMessageToSupabase: vi.fn(),
      subscribeToSupabaseWorkspaceRealtime: vi.fn(() => () => {}),
      syncBlockInSupabase: vi.fn(),
      toggleSavedPetInSupabase: vi.fn(),
      updateRealtimeAuthToken: vi.fn(),
      upsertPetInSupabase: vi.fn(),
      withdrawContactRequestInSupabase: vi.fn(),
    }));
    vi.doMock('../src/services/supabaseChatService.ts', () => ({
      clearChatSignedUrlCache: vi.fn(),
      deleteChatMediaObjects: vi.fn(),
      editMessageInSupabase: vi.fn(),
      markMessagesDeliveredInSupabase: vi.fn(),
      resolveChatMediaSignedUrl: vi.fn(),
      sendExtendedChatMessageInSupabase: vi.fn(),
      setConversationMutedInSupabase: vi.fn(),
      softDeleteMessageInSupabase: vi.fn(),
      uploadChatMediaInSupabase: vi.fn(),
    }));

    const pushSvc = await import('../src/services/pushNotificationService.ts');
    pushSvc.setCachedAndroidPushTokenForTests(null);
    const { state } = await import('../src/state.ts');
    await flushMicrotasks(12);

    // Run startup permissions sequence while still unauthenticated on welcome screen
    await state.runStartupPermissionsSequenceNow();
    expect(registerMock).not.toHaveBeenCalled();

    // User signs in & finishes onboarding
    (
      state as unknown as {
        supabaseAuthUserId: string | null;
        supabaseSession: { access_token: string; user: { id: string } } | null;
        ownerDetailsCompleted: boolean;
      }
    ).supabaseAuthUserId = USER_ID;
    (
      state as unknown as {
        supabaseSession: { access_token: string; user: { id: string } } | null;
      }
    ).supabaseSession = { access_token: 'tok', user: { id: USER_ID } };
    (
      state as unknown as {
        ownerDetailsCompleted: boolean;
      }
    ).ownerDetailsCompleted = true;

    const completed = await state.completeOnboardingWithSupabase();
    expect(completed.success).toBe(true);
    await flushMicrotasks(12);

    expect(registerMock).toHaveBeenCalledTimes(1);
    expect(
      upsertedTokens.some((r) => r.p_token === 'fcm_new_user_onboarding_token_1234')
    ).toBe(true);
  });

  it('8. Account switch/sign-out aborts stale in-flight FCM upload, serializes unregister before User B, and distinguishes pluginOverride keys', async () => {
    const events: string[] = [];
    let resolvePermCheck!: (val: { receive: 'granted' }) => void;
    let firstCheck = true;
    const listeners: Record<string, ((ev: unknown) => void) | undefined> = {};

    const pluginA = {
      isConfigured: vi.fn(async () => ({ configured: true })),
      checkPermissions: vi.fn(() => {
        if (firstCheck) {
          firstCheck = false;
          return new Promise<{ receive: 'granted' }>((resolve) => {
            resolvePermCheck = resolve;
          });
        }
        return Promise.resolve({ receive: 'granted' as const });
      }),
      requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      createChannel: vi.fn(async () => {}),
      register: vi.fn(async () => {
        events.push('register:pluginA');
        listeners.registration?.({ value: 'fcm_user_b_fresh_token_987654321' });
      }),
      unregister: vi.fn(async () => {
        events.push('unregister:pluginA');
      }),
      addListener: vi.fn(async (eventName: string, cb: (ev: unknown) => void) => {
        listeners[eventName] = cb;
        return { remove: vi.fn() };
      }),
    };

    const pluginB = {
      isConfigured: vi.fn(async () => ({ configured: true })),
      checkPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      createChannel: vi.fn(async () => {}),
      register: vi.fn(async () => {
        events.push('register:pluginB');
      }),
      unregister: vi.fn(async () => {}),
      addListener: vi.fn(async () => ({ remove: vi.fn() })),
    };

    const upsertedRows: Array<Record<string, unknown>> = [];
    const deactivatedUsers: string[] = [];
    const mockSupabase = {
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'register_my_push_token') {
          events.push(`rpc:${String(args.p_token || '')}`);
          upsertedRows.push(args);
          return { data: true, error: null };
        }
        return { data: null, error: null };
      }),
      from: vi.fn(() => ({
        update: vi.fn(() => ({
          eq: vi.fn((col: string, val: string) => {
            if (col === 'user_id') {
              deactivatedUsers.push(val);
              events.push(`deactivate:${val}`);
            }
            return {
              eq: vi.fn(async () => ({ error: null })),
            };
          }),
        })),
      })),
    };

    vi.doMock('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          PushNotifications: pluginA,
        },
      },
      registerPlugin: () => pluginA,
    }));
    vi.doMock('@capacitor/push-notifications', () => ({
      PushNotifications: pluginA,
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockSupabase,
    }));

    const pushSvc = await import('../src/services/pushNotificationService.ts');
    pushSvc.setCachedAndroidPushTokenForTests('fcm_user_a_stale_token_1234567890');

    const cleanup = await pushSvc.initAndroidPushNotifications({
      getContext: () => ({
        activeConversationId: null,
        currentTab: 'mating',
        notificationsEnabled: true,
      }),
      onTokenReceived: async (token) => {
        await pushSvc.upsertPushTokenInSupabase({
          userId: OTHER_ID,
          token,
          platform: 'android',
        });
      },
      onNotificationTap: vi.fn(),
      pluginOverride: pluginA,
    });

    // User A starts registration (blocked inside checkPermissions)
    const regUserAPromise = pushSvc.ensureAndroidPushRegistered({
      userId: USER_ID,
      notificationsEnabled: true,
      promptIfNeeded: false,
      pluginOverride: pluginA,
    });
    await flushMicrotasks(4);

    // User A starts sign-out before User A registration finishes, then User B logs in right away
    const unregAPromise = pushSvc.unregisterAndroidPushNotifications({
      userId: USER_ID,
      token: 'fcm_user_a_stale_token_1234567890',
      pluginOverride: pluginA,
    });
    const regUserBPromise = pushSvc.ensureAndroidPushRegistered({
      userId: OTHER_ID,
      notificationsEnabled: true,
      promptIfNeeded: false,
      pluginOverride: pluginA,
    });

    // Unblock User A checkPermissions -> User A must abort as registration_superseded BEFORE register()/upsert()
    resolvePermCheck({ receive: 'granted' });
    const [resA, , resB] = await Promise.all([regUserAPromise, unregAPromise, regUserBPromise]);

    expect(resA).toMatchObject({ registered: false, reason: 'registration_superseded' });
    expect(resB).toMatchObject({ registered: true, token: 'fcm_user_b_fresh_token_987654321' });
    expect(deactivatedUsers).toContain(USER_ID);
    expect(upsertedRows.some((r) => r.p_token === 'fcm_user_a_stale_token_1234567890')).toBe(false);
    expect(upsertedRows.some((r) => r.p_token === 'fcm_user_b_fresh_token_987654321')).toBe(true);
    expect(events.indexOf(`deactivate:${USER_ID}`)).toBeLessThan(events.indexOf('register:pluginA'));

    // Distinct pluginOverride instances with the same userId must not collide under the same registerKey
    const [overrideResA, overrideResB] = await Promise.all([
      pushSvc.ensureAndroidPushRegistered({
        userId: OTHER_ID,
        notificationsEnabled: true,
        promptIfNeeded: false,
        pluginOverride: pluginA,
      }),
      pushSvc.ensureAndroidPushRegistered({
        userId: OTHER_ID,
        notificationsEnabled: true,
        promptIfNeeded: false,
        pluginOverride: pluginB,
      }),
    ]);
    expect(overrideResA.registered).toBe(true);
    expect(overrideResB.registered).toBe(true);
    expect(pluginB.register).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('9. StateManager startup initAndroidPushNotifications delays loadSupabaseAccountForUser register() until listener attaches', async () => {
    const events: string[] = [];
    const listeners: Record<string, ((ev: unknown) => void) | undefined> = {};
    let resolveDelayedReg!: (h: { remove: ReturnType<typeof vi.fn> }) => void;

    const mockPlugin = {
      isConfigured: vi.fn(async () => ({ configured: true })),
      checkPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      createChannel: vi.fn(async () => {}),
      register: vi.fn(async () => {
        events.push('plugin.register');
        listeners.registration?.({ value: 'fcm_state_manager_ordered_token_123' });
      }),
      unregister: vi.fn(async () => {}),
      addListener: vi.fn((eventName: string, cb: (ev: unknown) => void) => {
        events.push(`addListener:${eventName}`);
        listeners[eventName] = cb;
        if (eventName === 'registration') {
          return new Promise<{ remove: ReturnType<typeof vi.fn> }>((resolve) => {
            resolveDelayedReg = resolve;
          });
        }
        return Promise.resolve({ remove: vi.fn() });
      }),
    };

    const upsertedTokens: Array<Record<string, unknown>> = [];
    const mockSupabase = {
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
          PushNotifications: mockPlugin,
        },
      },
      registerPlugin: () => mockPlugin,
    }));
    vi.doMock('@capacitor/app', () => ({
      App: {
        addListener: vi.fn(async () => ({ remove: vi.fn() })),
        getLaunchUrl: vi.fn(async () => null),
      },
    }));
    vi.doMock('@capacitor/push-notifications', () => ({
      PushNotifications: mockPlugin,
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockSupabase,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      closeExternalAuthBrowserIfOpen: vi.fn(),
      fetchSupabaseUserAccountBundle: vi.fn(async () => ({
        success: true,
        bundle: {
          exists: true,
          onboardingDone: true,
          role: 'user',
          profile: {
            id: USER_ID,
            name: 'أحمد',
            avatar: '',
            email: 'ahmed@meow.app',
            phone: '01012345678',
            city: 'القاهرة',
            privacyMode: 'private',
            showPhoneOnlyAfterApproval: false,
            showPhoneInProfile: false,
            notificationsEnabled: true,
          },
        },
      })),
      getCurrentSupabaseSession: vi.fn(async () => ({
        session: null,
        user: null,
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(async () => ({ success: true })),
      signOutFromSupabase: vi.fn(async () => ({ success: true, message: 'ok' })),
      subscribeToSupabaseAuthChanges: vi.fn(() => () => {}),
      updateSupabaseAccountPreferences: vi.fn(async () => ({ success: true })),
    }));
    vi.doMock('../src/services/supabaseDataService.ts', () => ({
      addCustomStickerInSupabase: vi.fn(),
      addHealthRecordInSupabase: vi.fn(),
      createContactRequestInSupabase: vi.fn(),
      createReportInSupabase: vi.fn(),
      deleteCustomStickerInSupabase: vi.fn(),
      dismissNotificationInSupabase: vi.fn(),
      fetchConversationMessagesInSupabase: vi.fn(),
      hideConversationInSupabase: vi.fn(),
      hydrateSupabaseWorkspace: vi.fn(async () => ({
        success: true,
        data: {
          matingPets: [],
          adoptionPets: [],
          userPets: [],
          userGroupAdoptionListing: null,
          savedPetIds: [],
          contactRequests: [],
          conversations: [],
          notifications: [],
          healthRecords: [],
          blockedUsers: [],
          reports: [],
          customStickers: [],
        },
      })),
      markContactRequestCelebratedInSupabase: vi.fn(),
      markConversationReadInSupabase: vi.fn(),
      markConversationWelcomeCelebratedInSupabase: vi.fn(),
      markNotificationsReadInSupabase: vi.fn(),
      removeGroupAdoptionInSupabase: vi.fn(),
      respondContactRequestInSupabase: vi.fn(),
      retryAdminEmailNotificationInSupabase: vi.fn(),
      saveGroupAdoptionInSupabase: vi.fn(),
      sendMessageInSupabase: vi.fn(),
      setConversationPinnedInSupabase: vi.fn(),
      softDeletePetInSupabase: vi.fn(),
      submitSupportMessageToSupabase: vi.fn(),
      subscribeToSupabaseWorkspaceRealtime: vi.fn(() => () => {}),
      syncBlockInSupabase: vi.fn(),
      toggleSavedPetInSupabase: vi.fn(),
      updateRealtimeAuthToken: vi.fn(),
      upsertPetInSupabase: vi.fn(),
      withdrawContactRequestInSupabase: vi.fn(),
    }));
    vi.doMock('../src/services/supabaseChatService.ts', () => ({
      clearChatSignedUrlCache: vi.fn(),
      deleteChatMediaObjects: vi.fn(),
      editMessageInSupabase: vi.fn(),
      markMessagesDeliveredInSupabase: vi.fn(),
      resolveChatMediaSignedUrl: vi.fn(),
      sendExtendedChatMessageInSupabase: vi.fn(),
      setConversationMutedInSupabase: vi.fn(),
      softDeleteMessageInSupabase: vi.fn(),
      uploadChatMediaInSupabase: vi.fn(),
    }));

    const pushSvc = await import('../src/services/pushNotificationService.ts');
    pushSvc.setCachedAndroidPushTokenForTests(null);

    const { state } = await import('../src/state.ts');
    await flushMicrotasks(6);

    (
      state as unknown as {
        supabaseAuthUserId: string | null;
        supabaseSession: { access_token: string; user: { id: string } } | null;
      }
    ).supabaseAuthUserId = USER_ID;
    (
      state as unknown as {
        supabaseSession: { access_token: string; user: { id: string } } | null;
      }
    ).supabaseSession = { access_token: 'tok', user: { id: USER_ID } };

    // Account finishes loading BEFORE delayed registration listener completes
    await (
      state as unknown as {
        loadSupabaseAccountForUser: (uid: string) => Promise<unknown>;
      }
    ).loadSupabaseAccountForUser(USER_ID);
    await flushMicrotasks(6);

    expect(mockPlugin.register).not.toHaveBeenCalled();

    resolveDelayedReg({ remove: vi.fn() });
    await flushMicrotasks(12);

    expect(mockPlugin.register).toHaveBeenCalledTimes(1);
    expect(events.indexOf('addListener:registration')).toBeLessThan(events.indexOf('plugin.register'));
    expect(
      upsertedTokens.some((r) => r.p_token === 'fcm_state_manager_ordered_token_123')
    ).toBe(true);
  });

  it('10. StateManager handleSupabaseAuthUpdate aborts pending FCM registration on SIGNED_OUT or user switch without interrupting TOKEN_REFRESHED', async () => {
    const listeners: Record<string, ((ev: unknown) => void) | undefined> = {};
    let authCallback:
      | ((payload: {
          event: string;
          session: { access_token: string; user: { id: string } } | null;
          isPasswordRecovery: boolean;
        }) => void)
      | null = null;

    let permGateResolvers: Array<(val: { receive: 'granted' }) => void> = [];
    let permGateActive = true;
    let activeIssuedToken = 'fcm_token_for_user_b_000000000001';

    const mockPlugin = {
      isConfigured: vi.fn(async () => ({ configured: true })),
      checkPermissions: vi.fn(() => {
        if (permGateActive) {
          return new Promise<{ receive: 'granted' }>((resolve) => {
            permGateResolvers.push(resolve);
          });
        }
        return Promise.resolve({ receive: 'granted' as const });
      }),
      requestPermissions: vi.fn(async () => ({ receive: 'granted' as const })),
      createChannel: vi.fn(async () => {}),
      register: vi.fn(async () => {
        listeners.registration?.({ value: activeIssuedToken });
      }),
      unregister: vi.fn(async () => {}),
      addListener: vi.fn(async (eventName: string, cb: (ev: unknown) => void) => {
        listeners[eventName] = cb;
        return { remove: vi.fn() };
      }),
    };

    const upsertedRows: Array<Record<string, unknown>> = [];
    const mockSupabase = {
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'register_my_push_token') {
          upsertedRows.push(args);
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
          PushNotifications: mockPlugin,
        },
      },
      registerPlugin: () => mockPlugin,
    }));
    vi.doMock('@capacitor/app', () => ({
      App: {
        addListener: vi.fn(async () => ({ remove: vi.fn() })),
        getLaunchUrl: vi.fn(async () => null),
      },
    }));
    vi.doMock('@capacitor/push-notifications', () => ({
      PushNotifications: mockPlugin,
    }));
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockSupabase,
    }));
    vi.doMock('../src/services/supabaseAuthService.ts', () => ({
      closeExternalAuthBrowserIfOpen: vi.fn(),
      fetchSupabaseUserAccountBundle: vi.fn(async (uid: string) => ({
        success: true,
        bundle: {
          exists: true,
          onboardingDone: true,
          role: 'user',
          profile: {
            id: uid,
            name: uid === USER_ID ? 'حساب أ' : 'حساب ب',
            avatar: '',
            email: uid === USER_ID ? 'a@meow.app' : 'b@meow.app',
            phone: '01012345678',
            city: 'القاهرة',
            privacyMode: 'private',
            showPhoneOnlyAfterApproval: false,
            showPhoneInProfile: false,
            notificationsEnabled: true,
          },
        },
      })),
      getCurrentSupabaseSession: vi.fn(async () => ({
        session: null,
        user: null,
        isPasswordRecovery: false,
      })),
      handleSupabaseAuthCallbackUrl: vi.fn(),
      isSupabaseAuthCallbackUrl: vi.fn(() => false),
      isSupabasePasswordRecoveryActive: vi.fn(() => false),
      saveSupabaseUserAccountBundle: vi.fn(async () => ({ success: true })),
      signOutFromSupabase: vi.fn(async () => ({ success: true, message: 'ok' })),
      subscribeToSupabaseAuthChanges: vi.fn((cb) => {
        authCallback = cb;
        return () => {};
      }),
      updateSupabaseAccountPreferences: vi.fn(async () => ({ success: true })),
    }));
    vi.doMock('../src/services/supabaseDataService.ts', () => ({
      addCustomStickerInSupabase: vi.fn(),
      addHealthRecordInSupabase: vi.fn(),
      createContactRequestInSupabase: vi.fn(),
      createReportInSupabase: vi.fn(),
      deleteCustomStickerInSupabase: vi.fn(),
      dismissNotificationInSupabase: vi.fn(),
      fetchConversationMessagesInSupabase: vi.fn(),
      hideConversationInSupabase: vi.fn(),
      hydrateSupabaseWorkspace: vi.fn(async () => ({
        success: true,
        data: {
          matingPets: [],
          adoptionPets: [],
          userPets: [],
          userGroupAdoptionListing: null,
          savedPetIds: [],
          contactRequests: [],
          conversations: [],
          notifications: [],
          healthRecords: [],
          blockedUsers: [],
          reports: [],
          customStickers: [],
        },
      })),
      markContactRequestCelebratedInSupabase: vi.fn(),
      markConversationReadInSupabase: vi.fn(),
      markConversationWelcomeCelebratedInSupabase: vi.fn(),
      markNotificationsReadInSupabase: vi.fn(),
      removeGroupAdoptionInSupabase: vi.fn(),
      respondContactRequestInSupabase: vi.fn(),
      retryAdminEmailNotificationInSupabase: vi.fn(),
      saveGroupAdoptionInSupabase: vi.fn(),
      sendMessageInSupabase: vi.fn(),
      setConversationPinnedInSupabase: vi.fn(),
      softDeletePetInSupabase: vi.fn(),
      submitSupportMessageToSupabase: vi.fn(),
      subscribeToSupabaseWorkspaceRealtime: vi.fn(() => () => {}),
      syncBlockInSupabase: vi.fn(),
      toggleSavedPetInSupabase: vi.fn(),
      updateRealtimeAuthToken: vi.fn(),
      upsertPetInSupabase: vi.fn(),
      withdrawContactRequestInSupabase: vi.fn(),
    }));
    vi.doMock('../src/services/supabaseChatService.ts', () => ({
      clearChatSignedUrlCache: vi.fn(),
      deleteChatMediaObjects: vi.fn(),
      editMessageInSupabase: vi.fn(),
      markMessagesDeliveredInSupabase: vi.fn(),
      resolveChatMediaSignedUrl: vi.fn(),
      sendExtendedChatMessageInSupabase: vi.fn(),
      setConversationMutedInSupabase: vi.fn(),
      softDeleteMessageInSupabase: vi.fn(),
      uploadChatMediaInSupabase: vi.fn(),
    }));

    const pushSvc = await import('../src/services/pushNotificationService.ts');
    pushSvc.setCachedAndroidPushTokenForTests(null);

    await import('../src/state.ts');
    await flushMicrotasks(12);
    expect(authCallback).not.toBeNull();

    // 1. Account A signs in; FCM registration pauses inside plugin.checkPermissions()
    authCallback!({
      event: 'SIGNED_IN',
      session: { access_token: 'tok-a', user: { id: USER_ID } },
      isPasswordRecovery: false,
    });
    await flushMicrotasks(12);
    expect(permGateResolvers).toHaveLength(1);
    expect(mockPlugin.register).not.toHaveBeenCalled();

    // 2. External SIGNED_OUT fires BEFORE Account A finishes checkPermissions()
    authCallback!({
      event: 'SIGNED_OUT',
      session: null,
      isPasswordRecovery: false,
    });
    await flushMicrotasks(8);

    // Resolve Account A checkPermissions() -> MUST abort without calling plugin.register() or uploading token
    permGateResolvers.shift()!({ receive: 'granted' });
    await flushMicrotasks(12);
    expect(mockPlugin.register).not.toHaveBeenCalled();
    expect(upsertedRows.some((r) => r.p_token === 'fcm_token_for_user_a_000000000001')).toBe(false);

    // 3. Account B signs in and waits inside checkPermissions(), then TOKEN_REFRESHED arrives for Account B
    activeIssuedToken = 'fcm_token_for_user_b_000000000001';
    authCallback!({
      event: 'SIGNED_IN',
      session: { access_token: 'tok-b-1', user: { id: OTHER_ID } },
      isPasswordRecovery: false,
    });
    await flushMicrotasks(12);
    expect(permGateResolvers).toHaveLength(1);

    // Same-user TOKEN_REFRESHED must NOT supersede or interrupt Account B's in-flight registration
    authCallback!({
      event: 'TOKEN_REFRESHED',
      session: { access_token: 'tok-b-2', user: { id: OTHER_ID } },
      isPasswordRecovery: false,
    });
    await flushMicrotasks(8);

    permGateResolvers.shift()!({ receive: 'granted' });
    await flushMicrotasks(12);
    expect(mockPlugin.register).toHaveBeenCalledTimes(1);
    expect(
      upsertedRows.some((r) => r.p_token === 'fcm_token_for_user_b_000000000001')
    ).toBe(true);

    // 4. Direct account switch (OTHER_ID -> USER_ID without intermediate SIGNED_OUT) while OTHER_ID has pending push registration
    const rowsBeforeDirectSwitch = upsertedRows.length;
    void pushSvc.ensureAndroidPushRegistered({
      userId: OTHER_ID,
      notificationsEnabled: true,
      promptIfNeeded: false,
    });
    await flushMicrotasks(8);
    expect(permGateResolvers).toHaveLength(1);

    permGateActive = false;
    activeIssuedToken = 'fcm_token_for_user_a_after_switch_123';
    authCallback!({
      event: 'SIGNED_IN',
      session: { access_token: 'tok-a-2', user: { id: USER_ID } },
      isPasswordRecovery: false,
    });
    // Resolve stale OTHER_ID checkPermissions -> must be superseded while USER_ID completes immediately
    permGateResolvers.shift()!({ receive: 'granted' });
    await flushMicrotasks(16);

    const newRowsAfterSwitch = upsertedRows.slice(rowsBeforeDirectSwitch);
    expect(newRowsAfterSwitch.some((r) => r.p_token === 'fcm_token_for_user_b_000000000001')).toBe(false);
    expect(
      newRowsAfterSwitch.some((r) => r.p_token === 'fcm_token_for_user_a_after_switch_123')
    ).toBe(true);
  });
});
