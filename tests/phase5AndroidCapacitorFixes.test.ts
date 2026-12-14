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
    expect(manifest).not.toContain('android.permission.CAMERA');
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
      buildMessageConversationFilterKey: vi.fn((ids?: string[] | null) => ids && ids.filter((id) => typeof id === 'string').sort().join(',')),
      syncBlockInSupabase: vi.fn(),
      toggleSavedPetInSupabase: vi.fn(),
      updateRealtimeAuthToken: vi.fn(),
      upsertPetInSupabase: vi.fn(),
      withdrawContactRequestInSupabase: vi.fn(),
    }));
    vi.doMock('../src/services/supabaseChatService.ts', () => ({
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
});
