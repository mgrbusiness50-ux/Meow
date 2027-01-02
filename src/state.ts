import {
  AdminEmailDeliveryStatus,
  Pet,
  UserProfile,
  HealthRecordItem,
  ContactRequest,
  Conversation,
  ChatMessage,
  ChatMessageReply,
  PetRelationshipState,
  FilterState,
  MainTab,
  PrivacySetting,
  PetStatus,
  AdoptionPublishMode,
  BlockedUser,
  PendingBlockTarget,
  GroupAdoptionMember,
  GroupPhotoItem,
  ReportReason,
  ReportRecord,
  PendingReportTarget,
  AppNotification,
  SupportMessageCategory,
  GoogleAuthAccount,
} from './types.ts';
import type { PreviewWorkspaceFixtures } from './dev/previewFixtures.ts';
import {
  type ConversationMessageCursor,
  addCustomStickerInSupabase,
  addHealthRecordInSupabase,
  createContactRequestInSupabase,
  createReportInSupabase,
  deleteCustomStickerInSupabase,
  dismissNotificationInSupabase,
  fetchConversationMessagesInSupabase,
  hideConversationInSupabase,
  hydrateSupabaseWorkspace,
  markContactRequestCelebratedInSupabase,
  markConversationReadInSupabase,
  markConversationWelcomeCelebratedInSupabase,
  markNotificationsReadInSupabase,
  removeGroupAdoptionInSupabase,
  respondContactRequestInSupabase,
  retryAdminEmailNotificationInSupabase,
  saveGroupAdoptionInSupabase,
  sendMessageInSupabase,
  setConversationPinnedInSupabase,
  softDeletePetInSupabase,
  submitSupportMessageToSupabase,
  subscribeToSupabaseWorkspaceRealtime,
  syncBlockInSupabase,
  toggleSavedPetInSupabase,
  updateRealtimeAuthToken,
  upsertPetInSupabase,
  withdrawContactRequestInSupabase,
} from './services/supabaseDataService.ts';
import {
  clearChatSignedUrlCache,
  deleteChatMediaObjects,
  deleteMessageReactionInSupabase,
  editMessageInSupabase,
  fetchMessageAttachmentsMap,
  fetchMessageReactionsMap,
  markMessagesDeliveredInSupabase,
  resolveChatMediaSignedUrl,
  sendExtendedChatMessageInSupabase,
  setConversationMutedInSupabase,
  softDeleteMessageInSupabase,
  uploadChatMediaInSupabase,
  upsertMessageReactionInSupabase,
} from './services/supabaseChatService.ts';
import {
  AVATARS_BUCKET,
  CUSTOM_STICKERS_BUCKET,
  dataUrlToBlob,
  isDataUrl,
  isInlineOrBlobUrl,
  REPORT_ATTACHMENTS_BUCKET,
  SUPPORT_ATTACHMENTS_BUCKET,
  uploadImageOrPassThrough,
  uploadPetPhotosToStorage,
  uploadReportAttachmentInSupabase,
  uploadSupportAttachmentInSupabase,
} from './services/supabaseStorageService.ts';
import {
  type CustomStickerModel,
  type DbConversationUserStateRow,
  type DbMessageRow,
  type ProfileRole,
  formatDbMessagePreview,
  mapDbMessageToModel,
} from './services/supabaseMappers.ts';
import {
  type AccountDeletionConfirmResult,
  type AccountDeletionOtpRequestResult,
  type AdminModerationActionResult,
  type AdminModerationOverviewResult,
  adminDeletePetInSupabase,
  adminDeleteUserInSupabase,
  confirmAccountDeletionOtpInSupabase,
  fetchAdminModerationOverviewInSupabase,
  requestAccountDeletionOtpInSupabase,
} from './services/accountManagementService.ts';
import { processImageFileForUpload } from './utils/imageUpload.ts';
import {
  formatFileSize,
  validateChatAttachmentContent,
} from './services/mediaFileService.ts';
import {
  AUDIO_BUCKET_ALLOWED_MIMES,
  resolveTrustedUploadMime,
  validateUploadedFile,
} from './utils/sanitize.ts';
import { generateUuid, isValidUuid } from './utils/uuid.ts';
import {
  getAgeRangeMonthBounds,
  getPetTotalMonths,
  hasAgeRangeCriteria,
  MAX_FILTER_AGE_YEARS,
  MIN_FILTER_AGE_YEARS,
  petMatchesAgeRange,
  sanitizeIncomingAgeRangeFilters,
} from './utils/ageRange.ts';
import {
  normalizeArabic,
  findGovernorateByCity,
  resolveLocationLineage,
  resolveLocationCoordinates,
  calculateDistanceKm,
  getGeoNodeById,
  CAT_BREEDS,
  DOG_BREEDS,
} from './data/egyptLocations.ts';
import {
  initNotificationService,
  showSystemNotification,
} from './services/notificationService.ts';
import {
  deactivatePushTokenInSupabase,
  ensureAndroidPushRegistered,
  getCachedAndroidPushToken,
  getCurrentPushSessionGeneration,
  initAndroidPushNotifications,
  invalidatePendingAndroidPushRegistrations,
  isAndroidPushRegistrationListenerReady,
  isLastAndroidPushTokenSavedForUser,
  type PushNotificationTapPayload,
  syncAndroidPushForegroundContext,
  unregisterAndroidPushNotifications,
  upsertPushTokenInSupabase,
} from './services/pushNotificationService.ts';
import {
  getNativePermissionsPlugin,
  getStoredPermissionRecord,
  handleMicrophonePermissionDenied,
  hasCompletedStartupPermissionsSequence,
  type ManagedPermissionId,
  type MeowPermissionStatus,
  type PermissionModalKind,
  type PermissionModalPhase,
  type PermissionRequestOutcome,
  recheckPermissionAfterSettingsWithPolicy,
  recordMicrophonePermissionSuccess,
  refreshAllPermissionsFromOs,
  requestMicrophonePermissionWithPolicy,
  requestNotificationPermissionWithPolicy,
  runStartupPermissionsSequenceIfNeeded,
  syncPermissionStatusFromOs,
  verifyMicrophoneAfterSettings,
} from './services/permissionPolicyService.ts';
import type { Session } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { isSupabaseConfigured } from './services/supabaseClient.ts';
import { isSafeDeepLink } from './utils/sanitize.ts';
import { APP_VERSION_INFO } from './config/appVersion.ts';
import {
  OtaManifest,
  applyOtaUpdate,
  checkForUpdates,
  reloadAppToApplyStagedUpdate,
  UpdateCheckResult,
} from './services/updateService.ts';
import {
  SupabaseAccountBundleResult,
  SupabaseBasicResult,
  SupabaseUserAccountBundle,
  clearSupabasePasswordRecoveryState,
  closeExternalAuthBrowserIfOpen,
  fetchSupabaseUserAccountBundle,
  getCurrentSupabaseSession,
  handleSupabaseAuthCallbackUrl,
  isSupabaseAuthCallbackUrl,
  isSupabasePasswordRecoveryActive,
  saveSupabaseUserAccountBundle,
  signOutFromSupabase,
  subscribeToSupabaseAuthChanges,
  updateSupabaseAccountPreferences,
} from './services/supabaseAuthService.ts';
import {
  extractGoogleRealName,
  isExplicitAuthInvalidError,
  isNetworkOrOfflineError,
  sanitizeOAuthDisplayName,
} from './utils/authHelpers.ts';
import {
  clearMediaCacheOnSignOut,
  clearUserOfflineCache,
  OFFLINE_LAST_USER_ID_KEY,
  readUserOfflineSnapshot,
  saveUserOfflineSnapshot,
  scheduleDiscoveryAssetPreload,
} from './services/localCacheService.ts';

import {
  CELEBRATED_APPROVALS_STORAGE_KEY,
  CHAT_DRAFTS_STORAGE_KEY,
  CLINIC_NOTIFY_STORAGE_KEY,
  DISMISSED_NOTIFICATION_IDS_STORAGE_KEY,
  FAVORITE_STICKERS_STORAGE_KEY,
  OTA_AUTO_CHECK_COOLDOWN_MS,
  READ_NOTIFICATION_IDS_STORAGE_KEY,
  RECENT_STICKERS_STORAGE_KEY,
  REQUEST_STATUSES_STORAGE_KEY,
  SENT_MATING_GREETINGS_STORAGE_KEY,
  SPLASH_MAX_WAIT_MS,
  SPLASH_MIN_DURATION_MS,
  STORE_NOTIFY_STORAGE_KEY,
  readStoredBooleanFlag,
  readStoredChatDrafts,
  readStoredDismissedOtaVersion,
  readStoredRecord,
  readStoredStringArray,
  readStoredStringSet,
  writeStoredBooleanFlag,
  writeStoredChatDrafts,
  writeStoredDismissedOtaVersion,
} from './store/storageHelpers.ts';
import {
  DEFAULT_USER_AVATAR_FALLBACK,
  type OnboardingStep,
  createUnauthenticatedUserProfile,
  detectDevAppPreviewSession,
  detectDevOnboardingPreviewSession,
  detectInternalReviewSession,
} from './store/sessionDetection.ts';

export type { OnboardingStep };
export const AUTO_MATING_GREETING_TEXT = 'داااوووووود';
export const MAIN_TAB_ORDER: MainTab[] = [
  'mating',
  'adoption',
  'chat',
  'clinic',
  'store',
  'profile',
];

interface OfflineAccountCacheSnapshot {
  version: 1;
  savedAt: number;
  expiresAt?: number;
  lastAccessedAt?: number;
  userId: string;
  bundle: SupabaseUserAccountBundle;
  user: UserProfile;
  ownerDetailsCompleted?: boolean;
  userPets: Pet[];
  userGroupAdoptionListing: Pet | null;
  matingPets: Pet[];
  adoptionPets: Pet[];
  savedPetIds: string[];
  contactRequests: ContactRequest[];
  conversations: Conversation[];
  notifications: AppNotification[];
  healthRecords: HealthRecordItem[];
  blockedUsers: BlockedUser[];
  reports?: ReportRecord[];
  customStickers: CustomStickerModel[];
}

type Listener = () => void;

class AppStateManager {
  // Must remain first fields so subsequent initializers & constructor respect preview/review isolation
  private readonly isAppPreviewSession: boolean = detectDevAppPreviewSession();
  private readonly isInternalReviewSession: boolean = detectInternalReviewSession();
  private readonly isOnboardingPreviewSession: boolean = detectDevOnboardingPreviewSession();
  private previewFixturesPromise: Promise<void> | null = null;
  private previewFixturesLoaded: boolean = false;

  private user: UserProfile = createUnauthenticatedUserProfile(true);
  private userPets: Pet[] = [];
  private userGroupAdoptionListing: Pet | null = null;
  private pendingGroupChoicePetId: string | null = null;
  private isGroupAdoptionEditorOpen: boolean = false;
  private groupEditorPreselectIds: string[] = [];
  private groupEditorPublishMode: 'group_only' | 'both' = 'group_only';
  private pendingDeletePetId: string | null = null;
  private pendingStatusChange: { petId: string; targetStatus: PetStatus } | null = null;
  private pendingAdoptionActionConfirm: {
    kind: 'stop_group' | 'dissolve_group' | 'stop_individual' | 'enable_individual';
    petId?: string;
  } | null = null;
  private matingPets: Pet[] = [];
  private adoptionPets: Pet[] = [];
  private contactRequests: ContactRequest[] = [];
  private conversations: Conversation[] = [];
  private healthRecords: HealthRecordItem[] = [];
  private customStickers: CustomStickerModel[] = [];

  private currentTab: MainTab = 'mating';
  private lastTabTransitionDirection: 'next' | 'prev' | 'none' = 'none';
  private chatSubTab: 'chats' | 'requests' = 'chats';
  private clinicNotifyRequested: boolean = this.canPersistLocalStorage()
    ? readStoredBooleanFlag(CLINIC_NOTIFY_STORAGE_KEY)
    : false;
  private storeNotifyRequested: boolean = this.canPersistLocalStorage()
    ? readStoredBooleanFlag(STORE_NOTIFY_STORAGE_KEY)
    : false;
  private isOfflineState: boolean =
    typeof navigator !== 'undefined' &&
    !this.isAppPreviewSession &&
    !this.isInternalReviewSession
      ? navigator.onLine === false
      : false;
  private isUsingOfflineCacheState: boolean = false;
  private offlineCacheSavedAt: number | null = null;
  private isSyncingReconnectState: boolean = false;
  private reconnectSyncBannerKind: 'syncing' | 'success' | 'error' | null = null;
  private reconnectSyncBannerMessage: string | null = null;
  private reconnectBannerTimer: ReturnType<typeof setTimeout> | null = null;
  private activeReconnectSyncPromise: Promise<void> | null = null;
  private activeChatOutboxFlushPromise: Promise<number> | null = null;
  private reactionsTableMissing: boolean = false;
  private activeChatRoomBackHandler: (() => boolean) | null = null;
  private selectedPetForDetail: Pet | null = null;
  private selectedGroupMemberFocusId: string | null = null;
  private selectedPetForRequest: Pet | null = null;
  private activeConversationId: string | null = null;
  private pendingExternalPushTap: PushNotificationTapPayload | null = null;
  private lastSyncedPushContextKey: string = '';
  private isAddPetModalOpen: boolean = false;
  private editingPet: Pet | null = null;
  private isFilterModalOpen: boolean = false;
  private isAdviceDismissed: boolean =
    this.canPersistLocalStorage() && typeof window !== 'undefined' && typeof localStorage !== 'undefined'
      ? localStorage.getItem('meow_advice_dismissed') === 'true'
      : false;

  // 2. SETTINGS DRAWER / SIDEBAR & OWNER EDIT STATE
  private isSettingsDrawerOpen: boolean = false;
  private isEditOwnerModalOpen: boolean = false;

  // 2.1 NOTIFICATIONS & ONE-TIME MATING CELEBRATION STATE
  private notificationsEnabled: boolean =
    this.canPersistLocalStorage() && typeof window !== 'undefined' && typeof localStorage !== 'undefined'
      ? localStorage.getItem('meow_notifications_enabled') !== 'false'
      : true;
  private isNotificationsModalOpen: boolean = false;
  private notifications: AppNotification[] = [];
  private readNotificationIds: Set<string> = this.canPersistLocalStorage()
    ? readStoredStringSet(READ_NOTIFICATION_IDS_STORAGE_KEY)
    : new Set();
  private dismissedNotificationIds: Set<string> = this.canPersistLocalStorage()
    ? readStoredStringSet(DISMISSED_NOTIFICATION_IDS_STORAGE_KEY)
    : new Set();
  private processedRequestStatuses: Record<string, 'accepted' | 'rejected'> =
    this.canPersistLocalStorage()
      ? readStoredRecord<Record<string, 'accepted' | 'rejected'>>(REQUEST_STATUSES_STORAGE_KEY)
      : {};
  private celebratedApprovals: Set<string> = this.canPersistLocalStorage()
    ? readStoredStringSet(CELEBRATED_APPROVALS_STORAGE_KEY)
    : new Set();
  private sentMatingGreetingRequestIds: Set<string> = this.canPersistLocalStorage()
    ? readStoredStringSet(SENT_MATING_GREETINGS_STORAGE_KEY)
    : new Set();
  private recentStickerIds: string[] = this.canPersistLocalStorage()
    ? readStoredStringArray(RECENT_STICKERS_STORAGE_KEY)
    : [];
  private favoriteStickerIds: string[] = this.canPersistLocalStorage()
    ? readStoredStringArray(FAVORITE_STICKERS_STORAGE_KEY)
    : [];
  private chatDraftsByConvId: Map<string, string> = this.canPersistLocalStorage()
    ? readStoredChatDrafts()
    : new Map();
  private actionFeedbackToast: {
    id: number;
    kind: 'success' | 'error' | 'info';
    message: string;
  } | null = null;
  private activeConfettiBurstKey: string | null = null;
  private workspaceRealtimeUnsub: (() => void) | null = null;
  private workspaceRealtimeUserId: string | null = null;
  private workspaceRealtimeConversationKey: string = '';
  private activeConvRefreshInFlightId: string | null = null;
  private conversationHasMoreById: Map<string, boolean> = new Map();
  private conversationOldestCursorById: Map<string, ConversationMessageCursor> = new Map();
  private loadingOlderConvIds: Set<string> = new Set();
  private androidPushUnsub: (() => void) | null = null;
  private androidPushInitPromise: Promise<(() => void) | null> | null = null;
  private lastPushRetryAtMs: number = 0;
  private permissionModalState: {
    kind: PermissionModalKind;
    phase: PermissionModalPhase;
    feedbackMessage?: string;
  } | null = null;
  private startupPermissionsTimer: ReturnType<typeof setTimeout> | null = null;
  private startupPermissionsInFlight: boolean = false;
  private isWorkspaceHydrating: boolean = false;
  private hasCompletedInitialWorkspaceLoad: boolean =
    !isSupabaseConfigured() || this.isAppPreviewSession || this.isInternalReviewSession;
  private workspaceLoadError: string | null = null;
  private activeWorkspaceHydratePromise: Promise<boolean> | null = null;

  // 3. SAVED PETS STATE (Heart Save Button)
  private savedPetIds: Set<string> = new Set();
  private isSavedPetsOpen: boolean = false;
  private savedPetsSubTab: 'mating' | 'adoption' | 'clinics' | 'store' = 'mating';

  // 3.1 CONTACT VIEW STATE
  private isContactViewOpen: boolean = false;
  private lastSupportSubmittedAt: number = 0;
  private lastSupportSubmissionKey: string = '';

  // 3.2 BLOCKED USERS & REPORT STATE
  private blockedUsers: BlockedUser[] = [];
  private pendingBlockTarget: PendingBlockTarget | null = null;
  private pendingDeleteConversationId: string | null = null;
  private reports: ReportRecord[] = [];
  private pendingReportTarget: PendingReportTarget | null = null;
  private pendingAdminEmailRetries: Array<{ kind: 'report' | 'support'; recordId: string }> = [];
  private lastSubmittedReportNotice: {
    reportId?: string;
    targetUserName: string;
    reasonLabel: string;
    emailSent?: boolean;
    emailStatus?: AdminEmailDeliveryStatus;
    warningMessage?: string;
    isRetrying?: boolean;
  } | null = null;

  // 4. ONBOARDING SEQUENCE STATE ("وخطوات التسجيل انت تجاهلتها انار رافعلك الصفحات بالترتيب")
  private onboardingStep: OnboardingStep = (() => {
    if (this.isAppPreviewSession) {
      return 'completed';
    }
    if (this.isInternalReviewSession) {
      return 'splash';
    }
    if (typeof window !== 'undefined') {
      if (this.isOnboardingPreviewSession) {
        const params = new URLSearchParams(window.location.search);
        const step = params.get('step') as OnboardingStep | null;
        const validSteps: OnboardingStep[] = [
          'splash',
          'welcome',
          'auth_method',
          'owner_details',
          'has_pet',
          'pet_details',
          'completed',
        ];
        if (step && validSteps.includes(step)) {
          return step;
        }
        if (params.get('preview') === 'onboarding') {
          return 'splash';
        }
      }
      if (
        this.canPersistLocalStorage() &&
        !isSupabaseConfigured() &&
        typeof localStorage !== 'undefined' &&
        localStorage.getItem('meow_onboarding_done') === 'true'
      ) {
        return 'completed';
      }
    }
    return 'splash';
  })();

  private authenticatedGoogleAccount: GoogleAuthAccount | null = null;
  private termsAcceptedInOnboarding: boolean = false;
  private ownerDetailsCompleted: boolean = false;

  // 4.1 SUPABASE AUTH & ACCOUNT SESSION STATE
  private supabaseSession: Session | null = null;
  private supabaseAuthUserId: string | null = null;
  private isSupabaseAuthReady: boolean = !isSupabaseConfigured();
  private isSupabaseProfileLoading: boolean = false;
  private supabaseAccountBundle: SupabaseUserAccountBundle | null = null;
  private supabaseAuthError: string | null = null;
  private isSupabasePasswordRecoveryState: boolean = false;
  private rawSupabaseAvatarUrl: string = '';
  private supabaseAuthUnsub: (() => void) | null = null;
  private activeSupabaseAuthVersion: number = 0;
  private inFlightSupabaseProfileFetch: {
    userId: string;
    version: number;
    promise: Promise<SupabaseAccountBundleResult>;
  } | null = null;
  private loadedSupabaseUserId: string | null = null;
  private pendingSplashAdvance: boolean = false;
  private splashStartedAt: number = Date.now();
  private splashViewMounted: boolean = false;
  private splashTransitionLocked: boolean = false;
  private splashLoadingDelayed: boolean = false;
  private splashAnimationPending: boolean = false;
  private deferredSplashTargetStep: OnboardingStep | null = null;
  private splashMinTimer: ReturnType<typeof setTimeout> | null = null;
  private splashMaxTimer: ReturnType<typeof setTimeout> | null = null;
  private isSigningOutSupabase: boolean = false;
  private supabaseAccountWriteQueue: Promise<unknown> = Promise.resolve();
  private pendingWorkspaceRehydrate: boolean = false;
  private approvingRequestIds: Set<string> = new Set();
  private activeDeepLinkAuthPromise: Promise<boolean> | null = null;
  private activeDeepLinkUrl: string | null = null;
  private deepLinkInitChecked: boolean = false;
  private handledDeepLinkUrls: Set<string> = new Set();

  // 4.2 OTA & RELEASE APK UPDATE STATE
  private updateCheckResult: UpdateCheckResult = {
    configured: false,
    status: 'up_to_date',
    currentNativeVersion: APP_VERSION_INFO.appVersion,
    currentBuildNumber: APP_VERSION_INFO.buildNumber,
    currentBundleVersion: APP_VERSION_INFO.bundleVersion,
    otaUpdate: null,
    apkUpdate: null,
  };
  private isCheckingUpdates: boolean = false;
  private isApplyingOtaUpdate: boolean = false;
  private isApkUpdateModalOpen: boolean = false;
  private apkUpdateDismissedVersion: string | null = null;
  private isOtaNoticeVisible: boolean = false;
  private otaUpdateDismissedVersion: string | null = this.canPersistLocalStorage()
    ? readStoredDismissedOtaVersion()
    : null;
  private isOtaStagedForRestart: boolean = false;
  private stagedOtaVersion: string | null = null;
  private lastOtaCheckAtMs: number = 0;
  private autoStagedAttemptedVersions: Set<string> = new Set();
  private isAppInBackground: boolean = false;
  private updateActionFeedback: {
    kind: 'success' | 'error' | 'info';
    message: string;
  } | null = null;

  // Calm filtering/search loading state
  private isFilteringLoading: boolean = false;
  private filteringLoadingLabel: string = '';
  private filteringLoadingTimer: ReturnType<typeof setTimeout> | null = null;

  // Filters (Confirmed owner rule: default unfiltered listing sort is oldest-first)
  private matingFilters: FilterState = {
    species: 'all',
    gender: 'all',
    breed: '',
    hybridBreed: '',
    minAgeYears: undefined,
    maxAgeYears: undefined,
    ageYears: undefined,
    ageMonths: undefined,
    color: '',
    vaccinationStatus: 'all',
    healthStatus: '',
    governorate: '',
    markaz: '',
    city: '',
    village: '',
    governorateId: '',
    markazId: '',
    cityId: '',
    villageId: '',
    locationId: '',
    smartMatchingEnabled: true,
    recommendedMatchEnabled: false,
    recommendedForPetId: undefined,
    sortBy: 'oldest',
  };

  private adoptionFilters: FilterState = {
    species: 'all',
    gender: 'all',
    breed: '',
    hybridBreed: '',
    minAgeYears: undefined,
    maxAgeYears: undefined,
    ageYears: undefined,
    ageMonths: undefined,
    color: '',
    vaccinationStatus: 'all',
    healthStatus: '',
    governorate: '',
    markaz: '',
    city: '',
    village: '',
    governorateId: '',
    markazId: '',
    cityId: '',
    villageId: '',
    locationId: '',
    adoptionType: 'all',
    smartMatchingEnabled: true,
    sortBy: 'oldest',
  };

  private listeners: Set<Listener> = new Set();

  constructor() {
    if (
      (import.meta.env.DEV ||
        (typeof __MEOW_REVIEW_MODE__ !== 'undefined' && __MEOW_REVIEW_MODE__)) &&
      (this.isAppPreviewSession || this.isInternalReviewSession)
    ) {
      this.isSupabaseAuthReady = true;
      this.isSupabaseProfileLoading = false;
      this.supabaseSession = null;
      this.supabaseAuthUserId = null;
      this.ownerDetailsCompleted = true;
      this.termsAcceptedInOnboarding = true;
      this.onboardingStep = this.isAppPreviewSession ? 'completed' : 'splash';
      this.splashTransitionLocked = this.isAppPreviewSession;
      this.user = {
        id: 'preview-user-local-001',
        name: 'حساب مراجعة (تجريبي)',
        avatar: '/assets/meow-logo.png',
        email: 'preview@meow.local',
        phone: '01099887766',
        gender: 'male',
        city: 'المعادي',
        governorate: 'القاهرة',
        privacyMode: 'public',
        showPhoneOnlyAfterApproval: true,
        showPhoneInProfile: true,
        notificationsEnabled: true,
      };
      this.previewFixturesPromise = import('./dev/previewFixtures.ts')
        .then(({ createPreviewWorkspaceFixtures }) => {
          this.applyPreviewWorkspaceFixtures(createPreviewWorkspaceFixtures());
        })
        .catch((err) => {
          console.warn('Preview fixtures failed to load:', err);
        })
        .finally(() => {
          this.previewFixturesLoaded = true;
          this.tryFinalizeSplashTransition();
        });
      if (this.onboardingStep === 'splash') {
        this.scheduleSplashAutoTransition();
      }
      return;
    }

    const useSupabaseAuthSession = isSupabaseConfigured() && !this.isOnboardingPreviewSession;
    if (this.isOnboardingPreviewSession) {
      this.isSupabaseAuthReady = true;
    }

    if (useSupabaseAuthSession) {
      this.user = createUnauthenticatedUserProfile(this.notificationsEnabled);
      this.onboardingStep = 'splash';
      this.isSupabaseAuthReady = false;
    }

    if (
      this.canPersistLocalStorage() &&
      typeof window !== 'undefined' &&
      typeof localStorage !== 'undefined'
    ) {
      if (!useSupabaseAuthSession) {
        this.loadPersistedOwnerProfile();
        const storedShowPhone = localStorage.getItem('meow_show_phone_in_profile') === 'true';
        this.user.showPhoneInProfile = storedShowPhone;
        this.user.privacyMode = storedShowPhone ? 'public' : 'private';
        this.user.showPhoneOnlyAfterApproval = storedShowPhone;
        this.user.notificationsEnabled = this.notificationsEnabled;
        try {
          const savedRaw = JSON.parse(localStorage.getItem('meow_saved_pets') || '[]');
          if (Array.isArray(savedRaw)) this.savedPetIds = new Set(savedRaw);
        } catch {
          // ignore
        }
        try {
          const blockedRaw = JSON.parse(localStorage.getItem('meow_blocked_users') || '[]');
          if (Array.isArray(blockedRaw)) this.blockedUsers = blockedRaw;
        } catch {
          // ignore
        }
        try {
          const reportsRaw = JSON.parse(localStorage.getItem('meow_reports_v1') || '[]');
          if (Array.isArray(reportsRaw)) this.reports = reportsRaw;
        } catch {
          // ignore
        }
        try {
          const stickersRaw = JSON.parse(localStorage.getItem('meow_custom_stickers_v1') || '[]');
          if (Array.isArray(stickersRaw)) {
            this.customStickers = stickersRaw
              .filter((s) => s && typeof s.imageUrl === 'string')
              .map((s) => ({
                id: String(s.id || generateUuid()),
                imageUrl: String(s.imageUrl),
                title: String(s.title || 'ملصق مخصص'),
                createdAt: String(s.createdAt || new Date().toISOString()),
              }));
          }
        } catch {
          // ignore
        }
        this.userPets.forEach((p) => {
          p.ownerShowPhone = storedShowPhone;
          p.ownerPrivacy = this.user.privacyMode;
        });
        this.restoreProcessedRequestStatuses();
        this.loadPersistedNotifications();
        this.reconcileNotificationsWithState(true);
      }
    }
    this.recalculateAllCompatibilities();
    if (typeof document !== 'undefined') {
      document.documentElement.classList.remove('dark');
      if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
        localStorage.removeItem('meow_dark_mode');
      }
    }
    if (typeof window !== 'undefined' && this.canSyncRemotely()) {
      window.addEventListener('offline', () => {
        this.isOfflineState = true;
        this.isSyncingReconnectState = false;
        this.clearReconnectBannerTimer();
        this.reconnectSyncBannerKind = null;
        this.reconnectSyncBannerMessage = null;
        this.notify();
      });
      window.addEventListener('online', () => {
        void this.syncAfterNetworkReconnect();
        void this.flushPendingChatOutbox();
        void this.flushPendingAdminEmailRetries();
      });
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            this.resumeFromBackground();
          } else if (document.visibilityState === 'hidden') {
            this.handleAppBackgrounded();
          }
        });
      }
    }
    if (this.canSyncRemotely()) {
      this.initRealtimeSync();
    }
    if (this.onboardingStep === 'splash' && this.canSyncRemotely()) {
      this.scheduleSplashAutoTransition();
    }
  }

  public isAppPreviewMode(): boolean {
    if (!import.meta.env.DEV) return false;
    return this.isAppPreviewSession;
  }

  public isInternalReviewMode(): boolean {
    if (
      !(
        import.meta.env.DEV ||
        (typeof __MEOW_REVIEW_MODE__ !== 'undefined' && __MEOW_REVIEW_MODE__)
      )
    ) {
      return false;
    }
    return this.isInternalReviewSession;
  }

  public isReviewOrPreviewMode(): boolean {
    return this.isAppPreviewMode() || this.isInternalReviewMode();
  }

  public canSyncRemotely(): boolean {
    return (
      !this.isAppPreviewSession &&
      !this.isInternalReviewSession &&
      !this.isOnboardingPreviewSession
    );
  }

  public canPersistLocalStorage(): boolean {
    return (
      !this.isAppPreviewSession &&
      !this.isInternalReviewSession &&
      !this.isOnboardingPreviewSession
    );
  }

  private canRunSplashTransition(): boolean {
    return this.canSyncRemotely() || this.isInternalReviewMode();
  }

  private isNetworkCurrentlyOffline(): boolean {
    if (this.isReviewOrPreviewMode() || !this.canSyncRemotely()) return false;
    if (this.isOfflineState) return true;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    return false;
  }

  private isRemoteSupabaseSessionActive(): boolean {
    return (
      this.canSyncRemotely() &&
      isSupabaseConfigured() &&
      (this.isSupabaseAuthenticated() ||
        (this.isUsingOfflineCacheState && Boolean(this.supabaseAuthUserId)))
    );
  }

  private blockIfSupabaseOffline(message?: string): boolean {
    if (!this.isRemoteSupabaseSessionActive()) return false;
    if (!this.isNetworkCurrentlyOffline()) return false;
    this.isOfflineState = true;
    this.pushActionFeedback(message || 'لا يوجد اتصال بالإنترنت', 'error');
    this.notify();
    return true;
  }

  public ensureOnlineForRemoteMutation(message?: string): boolean {
    return !this.blockIfSupabaseOffline(message);
  }

  private canSyncToSupabase(): boolean {
    return this.isRemoteSupabaseSessionActive();
  }

  public async waitForPreviewFixtures(): Promise<void> {
    if (this.previewFixturesPromise) {
      await this.previewFixturesPromise;
    }
  }

  private applyPreviewWorkspaceFixtures(fixtures: PreviewWorkspaceFixtures): void {
    if (!this.isReviewOrPreviewMode()) return;
    this.user = { ...fixtures.user };
    this.userPets = fixtures.userPets.map((p) => ({ ...p }));
    this.userGroupAdoptionListing = fixtures.userGroupAdoptionListing
      ? { ...fixtures.userGroupAdoptionListing }
      : null;
    this.matingPets = fixtures.matingPets.map((p) => ({ ...p }));
    this.adoptionPets = fixtures.adoptionPets.map((p) => ({ ...p }));
    this.savedPetIds = new Set(fixtures.savedPetIds);
    this.contactRequests = fixtures.contactRequests.map((r) => ({ ...r }));
    this.conversations = fixtures.conversations.map((c) => ({
      ...c,
      messages: c.messages.map((m) => ({ ...m })),
    }));
    this.notifications = fixtures.notifications.map((n) => ({ ...n }));
    this.healthRecords = fixtures.healthRecords.map((h) => ({ ...h }));
    this.blockedUsers = fixtures.blockedUsers.map((b) => ({ ...b }));
    this.reports = fixtures.reports.map((r) => ({ ...r }));
    this.syncOwnedPetsMetadataWithUser(this.user.id);
    this.recalculateAllCompatibilities();
    this.reconcileNotificationsWithState(true);
    this.notify();
  }

  public getExitPreviewUrl(): string {
    if (typeof window === 'undefined') return '/';
    const url = new URL(window.location.href);
    url.searchParams.delete('preview');
    url.searchParams.delete('review');
    url.searchParams.delete('step');
    const requiresExplicitDisable =
      (typeof __MEOW_REVIEW_MODE__ !== 'undefined' && __MEOW_REVIEW_MODE__) ||
      (import.meta.env.DEV && import.meta.env.VITE_INTERNAL_REVIEW === 'true');
    if (requiresExplicitDisable) {
      url.searchParams.set('review', '0');
    }
    return `${url.pathname}${url.search}${url.hash}`;
  }

  public exitAppPreviewMode(): void {
    if (typeof window === 'undefined') return;
    window.location.assign(this.getExitPreviewUrl());
  }

  private loadPersistedOwnerProfile(): void {
    if (!this.canPersistLocalStorage() || typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem('meow_owner_profile_v1');
      if (!raw) return;
      const saved = JSON.parse(raw) as Partial<UserProfile>;
      if (!saved || typeof saved !== 'object') return;
      const lineage = resolveLocationLineage({
        governorateId: saved.governorateId,
        markazId: saved.markazId,
        cityId: saved.cityId,
        villageId: saved.villageId,
        governorate: saved.governorate,
        markaz: saved.markaz,
        city: saved.city,
        village: saved.village,
      });
      if (saved.name) this.user.name = saved.name;
      if (saved.phone) this.user.phone = saved.phone;
      if (saved.gender === 'male' || saved.gender === 'female') this.user.gender = saved.gender;
      if (lineage.governorate || saved.governorate) {
        this.user.governorate = lineage.governorate?.name || saved.governorate;
        this.user.governorateId = lineage.governorate?.id || saved.governorateId;
      }
      if (lineage.markaz || saved.markaz) {
        this.user.markaz = lineage.markaz?.name || saved.markaz;
        this.user.markazId = lineage.markaz?.id || saved.markazId;
      } else if (saved.governorateId) {
        this.user.markaz = undefined;
        this.user.markazId = undefined;
      }
      if (lineage.city || saved.city) {
        this.user.city = lineage.city?.name || saved.city || this.user.city;
        this.user.cityId = lineage.city?.id || saved.cityId;
      }
      if (lineage.village || saved.village) {
        this.user.village = lineage.village?.name || saved.village;
        this.user.villageId = lineage.village?.id || saved.villageId;
      } else if (saved.cityId) {
        this.user.village = undefined;
        this.user.villageId = undefined;
      }
      this.user.locationId = lineage.deepest?.id || saved.locationId || this.user.locationId;
      const coords = lineage.deepest
        ? { lat: lineage.deepest.lat, lng: lineage.deepest.lng }
        : saved.lat && saved.lng
        ? { lat: saved.lat, lng: saved.lng }
        : resolveLocationCoordinates({ governorate: this.user.governorate, city: this.user.city });
      if (coords) {
        this.user.lat = coords.lat;
        this.user.lng = coords.lng;
      }

      this.userPets.forEach((p) => {
        p.ownerName = this.user.name;
        p.ownerPhone = this.user.phone;
      });
      if (this.userGroupAdoptionListing) {
        this.userGroupAdoptionListing.ownerName = this.user.name;
        this.userGroupAdoptionListing.ownerPhone = this.user.phone;
      }
    } catch {
      // Ignore owner profile restore error
    }
  }

  private persistOwnerProfileToLocalStorage(): void {
    if (!this.canPersistLocalStorage() || typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    try {
      const profileSnapshot: Partial<UserProfile> = {
        name: this.user.name,
        phone: this.user.phone,
        gender: this.user.gender,
        city: this.user.city,
        governorate: this.user.governorate,
        markaz: this.user.markaz,
        village: this.user.village,
        governorateId: this.user.governorateId,
        markazId: this.user.markazId,
        cityId: this.user.cityId,
        villageId: this.user.villageId,
        locationId: this.user.locationId,
        lat: this.user.lat,
        lng: this.user.lng,
        showPhoneInProfile: Boolean(this.user.showPhoneInProfile),
        email: this.authenticatedGoogleAccount?.email || this.user.email,
      };
      localStorage.setItem('meow_owner_profile_v1', JSON.stringify(profileSnapshot));

      const raw = localStorage.getItem('meow_accounts_v1');
      const accounts = raw ? (JSON.parse(raw) as Record<string, Partial<UserProfile>>) : {};
      if (this.supabaseAuthUserId) {
        accounts[this.supabaseAuthUserId] = profileSnapshot;
      }
      if (this.authenticatedGoogleAccount?.uid) {
        accounts[this.authenticatedGoogleAccount.uid] = profileSnapshot;
      }
      if (this.user.email) {
        accounts[this.user.email] = profileSnapshot;
      }
      localStorage.setItem('meow_accounts_v1', JSON.stringify(accounts));
    } catch {
      // Ignore storage write error
    }
  }

  private restoreProcessedRequestStatuses(): void {
    this.contactRequests.forEach((req) => {
      const savedStatus = this.processedRequestStatuses[req.id];
      if (savedStatus === 'accepted' || savedStatus === 'rejected') {
        req.status = savedStatus;
      }
    });
  }

  private persistProcessedRequestStatuses(): void {
    if (!this.canPersistLocalStorage() || typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(
        'meow_request_statuses_v1',
        JSON.stringify(this.processedRequestStatuses)
      );
    } catch {
      // Ignore storage write error
    }
  }

  private persistReadNotificationIds(): void {
    if (!this.canPersistLocalStorage() || typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(
        'meow_read_notification_ids_v1',
        JSON.stringify(Array.from(this.readNotificationIds).slice(-200))
      );
    } catch {
      // Ignore storage write error
    }
  }

  private persistDismissedNotificationIds(): void {
    if (!this.canPersistLocalStorage() || typeof window === 'undefined' || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(
        'meow_dismissed_notification_ids_v1',
        JSON.stringify(Array.from(this.dismissedNotificationIds).slice(-300))
      );
    } catch {
      // Ignore storage write error
    }
  }

  private isRequestAlreadyHandled(requestId?: string): boolean {
    if (!requestId) return false;
    const saved = this.processedRequestStatuses[requestId];
    if (saved === 'accepted' || saved === 'rejected') return true;
    const req = this.contactRequests.find((r) => r.id === requestId);
    return Boolean(req && req.status !== 'pending');
  }

  private isNotificationResolvedRead(notif: AppNotification): boolean {
    if (notif.read || this.readNotificationIds.has(notif.id)) return true;
    if (notif.targetRequestId && this.isRequestAlreadyHandled(notif.targetRequestId)) {
      return true;
    }
    if (
      notif.targetConversationId &&
      this.activeConversationId === notif.targetConversationId &&
      this.currentTab === 'chat'
    ) {
      return true;
    }
    return false;
  }

  private reconcileNotificationsWithState(silent = false): boolean {
    let changed = false;
    let readIdsChanged = false;
    this.notifications.forEach((n) => {
      const shouldBeRead = this.isNotificationResolvedRead(n);
      if (shouldBeRead) {
        if (!this.readNotificationIds.has(n.id)) {
          this.readNotificationIds.add(n.id);
          readIdsChanged = true;
        }
        if (!n.read) {
          n.read = true;
          changed = true;
        }
      }
    });
    if (readIdsChanged) {
      this.persistReadNotificationIds();
    }
    if (changed) {
      this.persistNotifications();
      if (!silent) this.notify();
    }
    return changed;
  }

  private loadPersistedNotifications(): void {
    if (!this.canPersistLocalStorage() || typeof localStorage === 'undefined') {
      this.notifications = [];
      return;
    }
    try {
      const raw = localStorage.getItem('meow_notifications_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as AppNotification[];
        if (Array.isArray(parsed)) {
          this.notifications = parsed
            .filter((n) => n && n.id && !this.dismissedNotificationIds.has(n.id))
            .map((n) => {
              const read = Boolean(
                n.read || this.readNotificationIds.has(n.id) || this.isRequestAlreadyHandled(n.targetRequestId)
              );
              if (read) this.readNotificationIds.add(n.id);
              return { ...n, read };
            });
          this.persistReadNotificationIds();
          return;
        }
      }
    } catch {
      // Ignore parse error
    }
    this.notifications = [];
  }

  private persistNotifications(): void {
    if (this.canPersistLocalStorage() && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('meow_notifications_v1', JSON.stringify(this.notifications.slice(0, 60)));
      } catch {
        // Ignore storage write error
      }
    }
  }

  private initRealtimeSync(): void {
    if (!this.canSyncRemotely() || typeof window === 'undefined') return;

    void initNotificationService((payload) => {
      if (payload.notificationId) {
        this.openNotification(payload.notificationId);
      } else if (payload.targetTab === 'chat') {
        this.currentTab = 'chat';
        if (payload.targetConversationId) {
          this.setActiveConversationId(payload.targetConversationId);
        } else {
          this.chatSubTab = 'requests';
          this.notify();
        }
      }
    });

    void this.ensureAndroidPushListenersInitialized();

    window.addEventListener('meow:open-notification', ((event: CustomEvent<{ notificationId?: string }>) => {
      if (event.detail?.notificationId) {
        this.openNotification(event.detail.notificationId);
      }
    }) as EventListener);

    if (isSupabaseConfigured()) {
      this.initSupabaseAuthSync();
    }
  }

  private ensureAndroidPushListenersInitialized(): Promise<(() => void) | null> {
    if (!this.canSyncRemotely() || typeof window === 'undefined') {
      return Promise.resolve(null);
    }
    if (this.androidPushInitPromise) {
      return this.androidPushInitPromise;
    }

    let initPromise: Promise<(() => void) | null> | null = null;
    initPromise = initAndroidPushNotifications({
      getContext: () => ({
        activeConversationId: this.activeConversationId,
        currentTab: this.currentTab,
        notificationsEnabled: this.notificationsEnabled,
      }),
      onTokenReceived: async (token) => {
        const expectedGeneration = getCurrentPushSessionGeneration();
        const targetUserId = this.supabaseAuthUserId;
        if (
          targetUserId &&
          !this.isSigningOutSupabase &&
          this.notificationsEnabled &&
          this.canSyncToSupabase()
        ) {
          await upsertPushTokenInSupabase({
            userId: targetUserId,
            token,
            platform: 'android',
            expectedGeneration,
          });
        }
      },
      onForegroundNotification: () => {
        if (this.supabaseAuthUserId && !this.isSigningOutSupabase && this.canSyncToSupabase()) {
          void this.hydrateSupabaseWorkspaceForUser(this.supabaseAuthUserId);
        }
      },
      onNotificationTap: (payload) => {
        this.handleExternalPushTap(payload);
      },
    })
      .then((unsub) => {
        let isAndroidNative = false;
        try {
          isAndroidNative =
            typeof Capacitor !== 'undefined' &&
            Capacitor.isNativePlatform() &&
            Capacitor.getPlatform() === 'android';
        } catch {
          isAndroidNative = false;
        }

        if (isAndroidNative && !isAndroidPushRegistrationListenerReady()) {
          if (this.androidPushInitPromise === initPromise) {
            this.androidPushInitPromise = null;
          }
          this.androidPushUnsub = null;
          return null;
        }

        this.androidPushUnsub = unsub;
        return unsub;
      })
      .catch(() => {
        if (this.androidPushInitPromise === initPromise) {
          this.androidPushInitPromise = null;
        }
        this.androidPushUnsub = null;
        return null;
      });

    this.androidPushInitPromise = initPromise;
    return initPromise;
  }

  private async registerAndroidPushForUser(options: {
    userId: string;
    notificationsEnabled: boolean;
    promptIfNeeded?: boolean;
  }) {
    if (
      this.isSigningOutSupabase ||
      !this.supabaseAuthUserId ||
      this.supabaseAuthUserId !== options.userId
    ) {
      return { registered: false, reason: 'registration_superseded' };
    }
    await this.ensureAndroidPushListenersInitialized();
    if (
      this.isSigningOutSupabase ||
      !this.supabaseAuthUserId ||
      this.supabaseAuthUserId !== options.userId
    ) {
      return { registered: false, reason: 'registration_superseded' };
    }
    let result = await ensureAndroidPushRegistered(options);
    if (result?.reason === 'registration_listener_not_ready') {
      this.androidPushInitPromise = null;
      await this.ensureAndroidPushListenersInitialized();
      if (
        this.isSigningOutSupabase ||
        !this.supabaseAuthUserId ||
        this.supabaseAuthUserId !== options.userId
      ) {
        return { registered: false, reason: 'registration_superseded' };
      }
      result = await ensureAndroidPushRegistered(options);
    }
    if (result && !result.registered && result.reason && result.reason !== 'registration_superseded') {
      console.warn(
        '[Meow Push] Registration did not complete:',
        result.reason,
        result.permissionState ? `(permission=${result.permissionState})` : ''
      );
    }
    return result;
  }

  private retryAndroidPushIfNeeded(userId: string): void {
    if (
      !userId ||
      !isValidUuid(userId) ||
      this.isSigningOutSupabase ||
      !this.notificationsEnabled ||
      this.onboardingStep !== 'completed' ||
      !this.canSyncToSupabase() ||
      this.isNetworkCurrentlyOffline()
    ) {
      return;
    }
    if (isLastAndroidPushTokenSavedForUser(userId)) {
      return;
    }
    const now = Date.now();
    if (now - this.lastPushRetryAtMs < 15_000) {
      return;
    }
    this.lastPushRetryAtMs = now;
    void this.registerAndroidPushForUser({
      userId,
      notificationsEnabled: true,
      promptIfNeeded: false,
    });
  }

  private initSupabaseAuthSync(): void {
    if (!this.canSyncRemotely()) return;
    if (this.supabaseAuthUnsub) {
      this.supabaseAuthUnsub();
      this.supabaseAuthUnsub = null;
    }

    this.supabaseAuthUnsub = subscribeToSupabaseAuthChanges((payload) => {
      void this.handleSupabaseAuthUpdate({
        event: payload.event,
        session: payload.session,
        isPasswordRecovery: payload.isPasswordRecovery,
        source: 'auth_change',
      });
    });

    void this.verifyInitialSupabaseSession();
  }

  private async verifyInitialSupabaseSession(): Promise<void> {
    if (!this.canSyncRemotely()) return;
    if (!this.deepLinkInitChecked) {
      let launchUrl: string | undefined;
      try {
        if (Capacitor.isNativePlatform()) {
          const launch = await CapApp.getLaunchUrl();
          launchUrl = launch?.url;
        }
      } catch (err) {
        console.warn('Capacitor getLaunchUrl auth check skipped:', err);
      } finally {
        this.deepLinkInitChecked = true;
      }

      if (launchUrl && isSupabaseAuthCallbackUrl(launchUrl)) {
        const handled = await this.handleAuthDeepLinkUrl(launchUrl);
        if (handled || this.supabaseAuthError) {
          return;
        }
      }
    }

    if (this.activeDeepLinkAuthPromise) {
      const handled = await this.activeDeepLinkAuthPromise.catch(() => false);
      if (handled || this.supabaseAuthError) {
        return;
      }
    }

    if (
      isSupabaseConfigured() &&
      typeof navigator !== 'undefined' &&
      navigator.onLine === false &&
      this.tryRestoreLastCompletedOfflineSession()
    ) {
      this.isOfflineState = true;
      this.tryFinalizeSplashTransition();
      this.notify();
      return;
    }

    const result = await getCurrentSupabaseSession();
    if (!result.configured) {
      this.isSupabaseAuthReady = true;
      this.isSupabaseProfileLoading = false;
      this.tryFinalizeSplashTransition();
      this.notify();
      return;
    }

    if (this.activeDeepLinkAuthPromise) {
      const handled = await this.activeDeepLinkAuthPromise.catch(() => false);
      if (handled || this.supabaseAuthError) {
        return;
      }
    }

    if (result.errorMessage && !result.session) {
      const offlineLike =
        isNetworkOrOfflineError(result.errorMessage) ||
        (!isExplicitAuthInvalidError(result.errorMessage) &&
          typeof navigator !== 'undefined' &&
          navigator.onLine === false);
      if (offlineLike && this.tryRestoreLastCompletedOfflineSession()) {
        this.isOfflineState = true;
        this.tryFinalizeSplashTransition();
        this.notify();
        return;
      }
      if (!isExplicitAuthInvalidError(result.errorMessage) && this.tryRestoreLastCompletedOfflineSession()) {
        this.isOfflineState = isNetworkOrOfflineError(result.errorMessage);
        this.tryFinalizeSplashTransition();
        this.notify();
        return;
      }
      this.activeSupabaseAuthVersion += 1;
      this.clearLocalSupabaseSessionState({
        errorMessage: result.errorMessage,
        markReady: true,
        preserveOnboardingSubstep: true,
      });
      this.tryFinalizeSplashTransition();
      this.notify();
      return;
    }

    if (!result.session && isNetworkOrOfflineError() && this.tryRestoreLastCompletedOfflineSession()) {
      this.isOfflineState = true;
      this.tryFinalizeSplashTransition();
      this.notify();
      return;
    }

    await this.handleSupabaseAuthUpdate({
      event: result.session ? 'INITIAL_SESSION' : 'SIGNED_OUT',
      session: result.session,
      isPasswordRecovery: result.isPasswordRecovery,
      source: 'initial_check',
    });
  }

  private async handleSupabaseAuthUpdate(params: {
    event: string;
    session: Session | null;
    isPasswordRecovery: boolean;
    source: 'initial_check' | 'auth_change';
  }): Promise<void> {
    const { event, session, isPasswordRecovery } = params;

    if (!session || !session.user?.id) {
      // Avoid flashing signed-out or marking ready while native cold-start deep link / active callback is running
      if (
        this.activeDeepLinkAuthPromise ||
        (params.source === 'auth_change' &&
          event === 'INITIAL_SESSION' &&
          !this.deepLinkInitChecked &&
          Capacitor.isNativePlatform())
      ) {
        return;
      }
      const isOfflineNow =
        isNetworkOrOfflineError() ||
        this.isOfflineState ||
        (typeof navigator !== 'undefined' && navigator.onLine === false);
      if (
        event !== 'SIGNED_OUT' &&
        !this.isSigningOutSupabase &&
        isOfflineNow &&
        ((this.loadedSupabaseUserId && this.supabaseAccountBundle?.onboardingDone) ||
          this.tryRestoreLastCompletedOfflineSession())
      ) {
        this.isOfflineState = true;
        this.isUsingOfflineCacheState = true;
        this.isSupabaseAuthReady = true;
        this.isSupabaseProfileLoading = false;
        this.tryFinalizeSplashTransition();
        this.notify();
        return;
      }
      this.activeSupabaseAuthVersion += 1;
      this.inFlightSupabaseProfileFetch = null;
      if (event === 'SIGNED_OUT' || this.supabaseAuthUserId || this.loadedSupabaseUserId) {
        invalidatePendingAndroidPushRegistrations();
        this.lastPushRetryAtMs = 0;
      }
      this.clearLocalSupabaseSessionState({
        errorMessage: null,
        markReady: true,
        preserveOnboardingSubstep: event !== 'SIGNED_OUT' && !this.isSigningOutSupabase,
      });
      if (!this.isOnboardingPreviewSession && this.isSigningOutSupabase) {
        this.clearSplashTimers();
        this.splashTransitionLocked = true;
        this.onboardingStep = 'auth_method';
      } else if (!this.isOnboardingPreviewSession && this.onboardingStep === 'splash') {
        this.deferredSplashTargetStep = 'welcome';
        this.pendingSplashAdvance = false;
        this.tryFinalizeSplashTransition();
      }
      this.notify();
      return;
    }

    const userId = session.user.id;
    const prevUserId = this.supabaseAuthUserId || this.loadedSupabaseUserId;
    if (prevUserId && prevUserId !== userId) {
      invalidatePendingAndroidPushRegistrations();
      this.lastPushRetryAtMs = 0;
      clearChatSignedUrlCache();
      this.activeSupabaseAuthVersion += 1;
      this.inFlightSupabaseProfileFetch = null;
      this.handledDeepLinkUrls.clear();
      this.clearLocalSupabaseSessionState({
        errorMessage: null,
        markReady: false,
        preserveOnboardingSubstep: false,
      });
    }
    this.supabaseSession = session;
    this.supabaseAuthUserId = userId;
    this.isSupabasePasswordRecoveryState = Boolean(isPasswordRecovery || isSupabasePasswordRecoveryActive());
    this.syncRealtimeAuthToken(session.access_token);

    if (
      event === 'TOKEN_REFRESHED' &&
      this.loadedSupabaseUserId === userId &&
      this.supabaseAccountBundle !== null
    ) {
      this.isSupabaseAuthReady = true;
      this.isSupabaseProfileLoading = false;
      if (!this.workspaceRealtimeUnsub && this.onboardingStep === 'completed') {
        this.ensureWorkspaceRealtime(userId);
      }
      this.retryAndroidPushIfNeeded(userId);
      this.tryFinalizeSplashTransition();
      this.notify();
      return;
    }

    if (
      (event === 'INITIAL_SESSION' || params.source === 'initial_check') &&
      this.loadedSupabaseUserId === userId &&
      this.supabaseAccountBundle?.exists &&
      !this.supabaseAuthError
    ) {
      this.isSupabaseAuthReady = true;
      this.isSupabaseProfileLoading = false;
      this.tryFinalizeSplashTransition();
      this.notify();
      return;
    }

    await this.loadSupabaseAccountForUser(userId, {
      session,
      isPasswordRecovery: this.isSupabasePasswordRecoveryState,
      forceReload: event === 'USER_UPDATED' || event === 'SIGNED_IN',
    });
  }

  private async loadSupabaseAccountForUser(
    userId: string,
    opts?: {
      session?: Session | null;
      isPasswordRecovery?: boolean;
      forceReload?: boolean;
      skipWorkspaceHydrate?: boolean;
    }
  ): Promise<SupabaseAccountBundleResult> {
    if (!this.canSyncRemotely()) {
      return { success: false, bundle: null, errorMessage: 'Preview mode active.' };
    }
    if (
      !opts?.forceReload &&
      this.inFlightSupabaseProfileFetch &&
      this.inFlightSupabaseProfileFetch.userId === userId
    ) {
      return this.inFlightSupabaseProfileFetch.promise;
    }

    if (
      !opts?.forceReload &&
      typeof navigator !== 'undefined' &&
      navigator.onLine === false
    ) {
      const hasInMemoryRestorable =
        this.loadedSupabaseUserId === userId &&
        Boolean(
          this.supabaseAccountBundle?.onboardingDone ||
            (this.ownerDetailsCompleted && this.supabaseAccountBundle)
        );
      if (hasInMemoryRestorable || this.tryRestoreOfflineSnapshotForUser(userId)) {
        this.isOfflineState = true;
        this.isUsingOfflineCacheState = true;
        this.isSupabaseAuthReady = true;
        this.isSupabaseProfileLoading = false;
        this.supabaseAuthError = null;
        this.deferOrSetOnboardingStep(
          this.supabaseAccountBundle?.onboardingDone ? 'completed' : 'has_pet'
        );
        this.tryFinalizeSplashTransition();
        this.notify();
        return { success: true, bundle: this.supabaseAccountBundle };
      }
    }

    if (!opts?.forceReload && this.loadedSupabaseUserId !== userId) {
      const warmCache = this.readOfflineSnapshot(userId);
      if (warmCache && warmCache.matingPets.length + warmCache.adoptionPets.length + warmCache.userPets.length > 0) {
        if (this.matingPets.length === 0) this.matingPets = warmCache.matingPets;
        if (this.adoptionPets.length === 0) this.adoptionPets = warmCache.adoptionPets;
        if (this.userPets.length === 0) this.userPets = warmCache.userPets;
        if (!this.userGroupAdoptionListing && warmCache.userGroupAdoptionListing) {
          this.userGroupAdoptionListing = warmCache.userGroupAdoptionListing;
        }
        this.offlineCacheSavedAt = warmCache.savedAt || null;
      }
    }

    const version = ++this.activeSupabaseAuthVersion;
    this.isSupabaseProfileLoading = true;
    this.supabaseAuthError = null;
    this.notify();

    const fetchPromise = (async (): Promise<SupabaseAccountBundleResult> => {
      const res = await fetchSupabaseUserAccountBundle(userId);
      if (version !== this.activeSupabaseAuthVersion) {
        return res;
      }

      this.isSupabaseProfileLoading = false;
      this.isSupabaseAuthReady = true;

      if (!res.success || !res.bundle) {
        const shouldUseOfflineFallback =
          !isExplicitAuthInvalidError(res.errorMessage) &&
          (isNetworkOrOfflineError(res.errorMessage) ||
            this.isOfflineState ||
            (typeof navigator !== 'undefined' && navigator.onLine === false));
        if (shouldUseOfflineFallback) {
          const hasInMemoryRestorable =
            this.loadedSupabaseUserId === userId &&
            Boolean(
              this.supabaseAccountBundle?.onboardingDone ||
                (this.ownerDetailsCompleted && this.supabaseAccountBundle)
            );
          if (hasInMemoryRestorable) {
            this.isOfflineState =
              this.isOfflineState ||
              isNetworkOrOfflineError(res.errorMessage) ||
              (typeof navigator !== 'undefined' && navigator.onLine === false);
            this.isUsingOfflineCacheState = true;
            this.supabaseAuthError = null;
            this.deferOrSetOnboardingStep(
              this.supabaseAccountBundle?.onboardingDone ? 'completed' : 'has_pet'
            );
            this.tryFinalizeSplashTransition();
            this.notify();
            return { success: true, bundle: this.supabaseAccountBundle };
          }
          if (this.tryRestoreOfflineSnapshotForUser(userId)) {
            this.isOfflineState =
              this.isOfflineState ||
              isNetworkOrOfflineError(res.errorMessage) ||
              (typeof navigator !== 'undefined' && navigator.onLine === false);
            this.tryFinalizeSplashTransition();
            this.notify();
            return { success: true, bundle: this.supabaseAccountBundle };
          }
        }
        if (
          !isExplicitAuthInvalidError(res.errorMessage) &&
          this.loadedSupabaseUserId === userId &&
          this.supabaseAccountBundle?.onboardingDone &&
          this.onboardingStep === 'completed'
        ) {
          this.isUsingOfflineCacheState = true;
          this.supabaseAuthError = null;
          this.tryFinalizeSplashTransition();
          this.notify();
          return res;
        }
        this.loadedSupabaseUserId = null;
        this.supabaseAccountBundle = res.bundle ?? null;
        this.supabaseAuthError =
          res.errorMessage || 'ماقدرناش نحمّل بيانات الحساب من قاعدة البيانات.';
        const sessionUser = opts?.session?.user ?? this.supabaseSession?.user ?? null;
        const resolvedName = extractGoogleRealName(sessionUser);
        this.user = {
          ...createUnauthenticatedUserProfile(this.notificationsEnabled),
          id: userId,
          email: sessionUser?.email || '',
          name: resolvedName,
        };
        const inRecovery = Boolean(opts?.isPasswordRecovery || this.isSupabasePasswordRecoveryState);
        if (!this.isOnboardingPreviewSession) {
          if (inRecovery || this.onboardingStep === 'splash') {
            this.deferOrSetOnboardingStep('auth_method');
          } else {
            this.tryFinalizeSplashTransition();
          }
        }
        this.notify();
        return res;
      }

      if (res.bundle.isDeleted) {
        this.activeSupabaseAuthVersion += 1;
        this.inFlightSupabaseProfileFetch = null;
        invalidatePendingAndroidPushRegistrations();
        this.isSigningOutSupabase = true;
        try {
          try {
            await unregisterAndroidPushNotifications({
              userId: null,
              token: getCachedAndroidPushToken(),
            });
          } catch {
            // Non-fatal cleanup for deleted account
          }
          try {
            await signOutFromSupabase();
          } catch {
            // Non-fatal if auth user already purged
          }
          this.clearStoredOfflineCache(userId);
          this.clearLocalSupabaseSessionState({
            errorMessage: 'تم حذف هذا الحساب نهائيًا ولم يعد متاحًا للاستخدام.',
            markReady: true,
            preserveOnboardingSubstep: false,
          });
          if (!this.isOnboardingPreviewSession) {
            this.clearSplashTimers();
            this.splashTransitionLocked = true;
            this.onboardingStep = 'auth_method';
          }
        } finally {
          this.isSigningOutSupabase = false;
        }
        this.cleanupWebAuthCallbackParams();
        this.notify();
        return res;
      }

      if (!res.bundle.exists || !res.bundle.profile) {
        // Brand-new Auth user whose profiles row hasn't been created yet: let them complete owner_details (upsert creates the row)
        const sessionUser = opts?.session?.user ?? this.supabaseSession?.user ?? null;
        const metaAvatar = this.extractGoogleAvatarFromSessionUser(sessionUser);
        const resolvedName = extractGoogleRealName(sessionUser);
        this.rawSupabaseAvatarUrl = metaAvatar;
        this.loadedSupabaseUserId = userId;
        this.supabaseAccountBundle = res.bundle;
        this.supabaseAuthError = null;
        this.isUsingOfflineCacheState = false;
        this.termsAcceptedInOnboarding = true;
        this.ownerDetailsCompleted = false;
        this.user = {
          ...createUnauthenticatedUserProfile(this.notificationsEnabled),
          id: userId,
          email: sessionUser?.email || '',
          name: resolvedName,
          avatar: metaAvatar || DEFAULT_USER_AVATAR_FALLBACK,
        };
        const inRecovery = Boolean(opts?.isPasswordRecovery || this.isSupabasePasswordRecoveryState);
        if (!this.isOnboardingPreviewSession) {
          this.pendingSplashAdvance = false;
          if (inRecovery) {
            this.deferOrSetOnboardingStep('auth_method');
          } else if (
            this.onboardingStep === 'splash' ||
            this.onboardingStep === 'welcome' ||
            this.onboardingStep === 'auth_method' ||
            this.onboardingStep === 'completed'
          ) {
            this.deferOrSetOnboardingStep('owner_details');
          }
        }
        if (!opts?.skipWorkspaceHydrate) {
          void this.hydrateSupabaseWorkspaceForUser(userId);
        }
        this.ensureWorkspaceRealtime(userId);
        this.notify();
        return res;
      }

      this.loadedSupabaseUserId = userId;
      this.supabaseAccountBundle = res.bundle;
      this.supabaseAuthError = null;
      this.isUsingOfflineCacheState = false;
      this.applySupabaseAccountBundle(res.bundle, {
        isPasswordRecovery: Boolean(opts?.isPasswordRecovery),
        sessionUser: opts?.session?.user ?? this.supabaseSession?.user ?? null,
      });
      this.persistOfflineSnapshotForCurrentUser();
      if (!opts?.skipWorkspaceHydrate) {
        void this.hydrateSupabaseWorkspaceForUser(userId);
      }
      this.ensureWorkspaceRealtime(userId);
      if (res.bundle.onboardingDone) {
        void this.registerAndroidPushForUser({
          userId,
          notificationsEnabled: this.notificationsEnabled,
          promptIfNeeded: false,
        });
        this.scheduleStartupPermissionsIfEligible();
      }
      this.cleanupWebAuthCallbackParams();
      this.notify();
      return res;
    })();

    this.inFlightSupabaseProfileFetch = { userId, version, promise: fetchPromise };
    try {
      return await fetchPromise;
    } finally {
      if (this.inFlightSupabaseProfileFetch?.version === version) {
        this.inFlightSupabaseProfileFetch = null;
      }
    }
  }

  private extractGoogleAvatarFromSessionUser(sessionUser?: Session['user'] | null): string {
    if (!sessionUser) return '';
    const meta = (sessionUser.user_metadata || {}) as Record<string, unknown>;
    const candidates: unknown[] = [
      meta.avatar_url,
      meta.picture,
      meta.avatar,
      meta.photo_url,
      meta.profilePictureUri,
    ];
    if (Array.isArray(sessionUser.identities)) {
      for (const identity of sessionUser.identities) {
        const idData = (identity?.identity_data || {}) as Record<string, unknown>;
        candidates.push(idData.avatar_url, idData.picture, idData.avatar, idData.photo_url);
      }
    }
    for (const cand of candidates) {
      if (typeof cand === 'string') {
        const trimmed = cand.trim();
        if (trimmed && /^https?:\/\//i.test(trimmed)) {
          return trimmed;
        }
      }
    }
    return '';
  }

  private applySupabaseAccountBundle(
    bundle: SupabaseUserAccountBundle,
    opts?: { isPasswordRecovery?: boolean; sessionUser?: Session['user'] | null }
  ): void {
    const profile = bundle.profile;
    if (!profile) return;

    const sessionUser = opts?.sessionUser ?? this.supabaseSession?.user ?? null;
    const existingRawAvatar = (bundle.rawProfile?.avatar_url || profile.avatar || '').trim();
    const sessionGoogleAvatar = this.extractGoogleAvatarFromSessionUser(sessionUser);
    const resolvedRawAvatar = existingRawAvatar || sessionGoogleAvatar;
    this.rawSupabaseAvatarUrl = resolvedRawAvatar;
    const runtimeAvatar = resolvedRawAvatar || DEFAULT_USER_AVATAR_FALLBACK;
    const showPhone = Boolean(profile.showPhoneInProfile);
    const notifEnabled = profile.notificationsEnabled !== false;
    const resolvedProfileName = bundle.onboardingDone
      ? (profile.name || '').trim()
      : sanitizeOAuthDisplayName(profile.name, profile.email || sessionUser?.email, sessionUser);

    let restoredVillage: Partial<UserProfile> | null = null;
    if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
      try {
        const rawAccounts = localStorage.getItem('meow_accounts_v1');
        if (rawAccounts) {
          const accounts = JSON.parse(rawAccounts) as Record<string, Partial<UserProfile>>;
          const cachedForUser = accounts[profile.id];
          if (
            cachedForUser &&
            cachedForUser.city &&
            cachedForUser.city === profile.city &&
            (!cachedForUser.governorate ||
              !profile.governorate ||
              cachedForUser.governorate === profile.governorate)
          ) {
            restoredVillage = cachedForUser;
          }
        }
      } catch {
        // Ignore cache read error
      }
    }

    this.user = {
      ...profile,
      name: resolvedProfileName,
      avatar: runtimeAvatar,
      governorate: profile.governorate || restoredVillage?.governorate,
      markaz: profile.markaz || restoredVillage?.markaz,
      village: profile.village || restoredVillage?.village,
      governorateId: profile.governorateId || restoredVillage?.governorateId,
      markazId: profile.markazId || restoredVillage?.markazId,
      cityId: profile.cityId || restoredVillage?.cityId,
      villageId: profile.villageId || restoredVillage?.villageId,
      locationId: profile.locationId || restoredVillage?.locationId,
      showPhoneInProfile: showPhone,
      privacyMode: showPhone ? 'public' : 'private',
      showPhoneOnlyAfterApproval: showPhone,
      notificationsEnabled: notifEnabled,
    };

    if (!existingRawAvatar && sessionGoogleAvatar && this.canSyncRemotely()) {
      void this.persistSupabaseAccountBundle({
        adviceDismissed: Boolean(bundle.adviceDismissed),
        onboardingDone: Boolean(bundle.onboardingDone),
      });
    }

    this.notificationsEnabled = notifEnabled;
    this.isAdviceDismissed = Boolean(bundle.adviceDismissed);
    this.termsAcceptedInOnboarding = true;

    if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
      localStorage.setItem('meow_show_phone_in_profile', showPhone ? 'true' : 'false');
      localStorage.setItem('meow_notifications_enabled', notifEnabled ? 'true' : 'false');
      if (this.isAdviceDismissed) {
        localStorage.setItem('meow_advice_dismissed', 'true');
      } else {
        localStorage.removeItem('meow_advice_dismissed');
      }
    }

    this.syncOwnedPetsMetadataWithUser(this.user.id);

    const hasCompletedOwnerFields = Boolean(
      (this.user.name || '').trim() &&
        (this.user.city || '').trim() &&
        (this.user.phone || '').trim() &&
        (this.user.gender === 'male' || this.user.gender === 'female')
    );

    if (this.canSyncRemotely()) {
      this.pendingSplashAdvance = false;
      const inRecovery = Boolean(opts?.isPasswordRecovery || this.isSupabasePasswordRecoveryState);
      if (inRecovery) {
        this.ownerDetailsCompleted = Boolean(bundle.onboardingDone || hasCompletedOwnerFields);
        this.deferOrSetOnboardingStep('auth_method');
      } else if (bundle.onboardingDone) {
        this.ownerDetailsCompleted = true;
        this.deferOrSetOnboardingStep('completed');
        if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
          localStorage.setItem('meow_onboarding_done', 'true');
        }
      } else {
        this.ownerDetailsCompleted = hasCompletedOwnerFields;
        if (
          this.onboardingStep === 'splash' ||
          this.onboardingStep === 'welcome' ||
          this.onboardingStep === 'auth_method' ||
          this.onboardingStep === 'completed'
        ) {
          this.deferOrSetOnboardingStep(hasCompletedOwnerFields ? 'has_pet' : 'owner_details');
        }
        if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
          localStorage.removeItem('meow_onboarding_done');
        }
      }
    }

    this.recalculateAllCompatibilities();
  }

  private syncOwnedPetsMetadataWithUser(ownerId: string): void {
    const resolvedOwnerId = ownerId || 'user_me';
    const showPhone = Boolean(this.user.showPhoneInProfile);
    const privacyMode: PrivacySetting = showPhone ? 'public' : 'private';
    const resolvedAvatar = this.user.avatar || DEFAULT_USER_AVATAR_FALLBACK;

    this.userPets = this.userPets.map((pet) => ({
      ...pet,
      ownerId: resolvedOwnerId,
      ownerName: this.user.name || pet.ownerName,
      ownerAvatar: resolvedAvatar,
      ownerPhone: this.user.phone,
      ownerPrivacy: privacyMode,
      ownerShowPhone: showPhone,
    }));

    const updateOwnedPet = (pet: Pet): Pet =>
      pet.ownerId === resolvedOwnerId
        ? {
            ...pet,
            ownerName: this.user.name || pet.ownerName,
            ownerAvatar: resolvedAvatar,
          }
        : pet;

    this.matingPets = this.matingPets.map(updateOwnedPet);
    this.adoptionPets = this.adoptionPets.map(updateOwnedPet);

    if (this.userGroupAdoptionListing) {
      this.userGroupAdoptionListing = {
        ...this.userGroupAdoptionListing,
        ownerId: resolvedOwnerId,
        ownerName: this.user.name || this.userGroupAdoptionListing.ownerName,
        ownerAvatar: resolvedAvatar,
        ownerPhone: this.user.phone,
        ownerPrivacy: privacyMode,
        ownerShowPhone: showPhone,
      };
    }

    if (
      this.selectedPetForDetail &&
      (this.userPets.some((p) => p.id === this.selectedPetForDetail?.id) ||
        this.selectedPetForDetail.ownerId === resolvedOwnerId)
    ) {
      this.selectedPetForDetail = {
        ...this.selectedPetForDetail,
        ownerId: resolvedOwnerId,
        ownerName: this.user.name || this.selectedPetForDetail.ownerName,
        ownerAvatar: resolvedAvatar,
        ownerPhone: this.user.phone,
        ownerPrivacy: privacyMode,
        ownerShowPhone: showPhone,
      };
    }
  }

  private syncSelectedPetForDetailAfterSync(): void {
    if (!this.selectedPetForDetail) return;
    const currentId = this.selectedPetForDetail.id;
    const updated = this.getAllPets().find((p) => p.id === currentId);
    if (updated) {
      this.selectedPetForDetail = updated;
    }
  }

  private getMonotonicMessageStatus(
    prevStatus: ChatMessage['status'] | undefined,
    nextStatus: ChatMessage['status'] | undefined
  ): ChatMessage['status'] {
    const rank: Record<'sent' | 'delivered' | 'read', number> = {
      sent: 1,
      delivered: 2,
      read: 3,
    };
    const prevRank = prevStatus ? rank[prevStatus] ?? 1 : 0;
    const nextRank = nextStatus ? rank[nextStatus] ?? 1 : 1;
    if (prevRank > nextRank && prevStatus) {
      return prevStatus;
    }
    return nextStatus || prevStatus || 'sent';
  }

  private async hydrateSupabaseWorkspaceForUser(userId: string): Promise<boolean> {
    if (
      !this.canSyncRemotely() ||
      !isSupabaseConfigured() ||
      !isValidUuid(userId) ||
      this.supabaseAuthUserId !== userId
    ) {
      return false;
    }
    if (this.activeWorkspaceHydratePromise) {
      this.pendingWorkspaceRehydrate = true;
      return this.activeWorkspaceHydratePromise;
    }
    this.isWorkspaceHydrating = true;
    this.workspaceLoadError = null;
    this.notify();
    let run: Promise<boolean> | null = null;
    run = (async () => {
      try {
        const res = await hydrateSupabaseWorkspace(userId);
        if (!res.success || !res.data || this.supabaseAuthUserId !== userId) {
          if (this.supabaseAuthUserId === userId) {
            this.workspaceLoadError =
              res.errorMessage || 'ماقدرناش نحمّل البيانات من السيرفر دلوقتي.';
            this.hasCompletedInitialWorkspaceLoad = true;
            this.notify();
          }
          return false;
        }
        const w = res.data;

        // Preserve any unconfirmed local optimistic messages ('sending' / 'pending_offline' / 'failed'), reactions, and celebration flags across rehydration
        const existingConvById = new Map<string, Conversation>();
        const pendingByConvId = new Map<string, ChatMessage[]>();
        const reactionsByConvId = new Map<string, Map<string, ChatMessage['reactions']>>();
        for (const existingConv of this.conversations) {
          existingConvById.set(existingConv.id, existingConv);
          const pendingMsgs = existingConv.messages.filter(
            (m) =>
              m.localStatus === 'sending' ||
              m.localStatus === 'pending_offline' ||
              m.localStatus === 'failed'
          );
          if (pendingMsgs.length > 0) {
            pendingByConvId.set(existingConv.id, pendingMsgs);
          }
          const rxMap = new Map<string, ChatMessage['reactions']>();
          for (const m of existingConv.messages) {
            if (Array.isArray(m.reactions) && m.reactions.length > 0) {
              rxMap.set(m.id, m.reactions.map((r) => ({ ...r })));
            }
          }
          if (rxMap.size > 0) {
            reactionsByConvId.set(existingConv.id, rxMap);
          }
        }

        const mergedConversations = w.conversations.map((hydratedConv) => {
          const existingConv = existingConvById.get(hydratedConv.id);
          const celebKey = this.getCelebrationKeyForConversation(hydratedConv);
          const welcomeCelebrated = Boolean(
            hydratedConv.welcomeCelebrated ||
              existingConv?.welcomeCelebrated ||
              this.hasCelebratedApproval(celebKey)
          );
          if (welcomeCelebrated) {
            this.recordLocalCelebrationKey(celebKey);
          }

          const existingReactions = reactionsByConvId.get(hydratedConv.id);
          const clonedMessages = hydratedConv.messages.map((m) => {
            const localRx = existingReactions?.get(m.id);
            if ((!m.reactions || m.reactions.length === 0) && localRx) {
              return { ...m, reactions: localRx };
            }
            return { ...m };
          });
          const pending = pendingByConvId.get(hydratedConv.id);
          if (pending && pending.length > 0) {
            const existingIds = new Set(clonedMessages.map((m) => m.id));
            for (const pMsg of pending) {
              if (!existingIds.has(pMsg.id)) {
                clonedMessages.push({ ...pMsg });
              }
            }
            clonedMessages.sort((a, b) => this.compareMessagesChronological(a, b));
          }

          const isViewingThisConv =
            this.currentTab === 'chat' && this.activeConversationId === hydratedConv.id;
          let unreadCount = hydratedConv.unreadCount;
          if (isViewingThisConv) {
            let markedAnyRead = unreadCount > 0;
            unreadCount = 0;
            for (const m of clonedMessages) {
              if (!m.isFromUser && m.senderId !== 'system' && m.status !== 'read') {
                m.status = 'read';
                markedAnyRead = true;
              }
            }
            if (markedAnyRead && !this.isNetworkCurrentlyOffline()) {
              void markConversationReadInSupabase(hydratedConv.id);
            }
          }

          const latest = clonedMessages[clonedMessages.length - 1];
          const updatedAt = Math.max(
            hydratedConv.updatedAt ?? 0,
            latest?.createdAtMs ?? 0
          );
          const lastMessage =
            latest &&
            (latest.localStatus === 'sending' ||
              latest.localStatus === 'pending_offline' ||
              latest.localStatus === 'failed')
              ? latest.type === 'sticker'
                ? `🎭 ملصق: ${latest.stickerTitle || latest.stickerEmoji || 'مياو'}`
                : latest.type === 'image'
                ? '📷 صورة'
                : latest.type === 'video'
                ? '🎬 فيديو'
                : latest.type === 'audio'
                ? '🎤 رسالة صوتية'
                : latest.type === 'file'
                ? `📎 ${latest.fileName || 'ملف مرفق'}`
                : latest.text || hydratedConv.lastMessage
              : hydratedConv.lastMessage;

          return {
            ...hydratedConv,
            welcomeCelebrated,
            messages: clonedMessages,
            unreadCount,
            updatedAt,
            lastMessage,
          };
        });

        this.userPets = w.userPets;
        this.userGroupAdoptionListing = w.userGroupAdoptionListing;
        this.matingPets = w.matingPets;
        this.adoptionPets = w.adoptionPets;
        this.savedPetIds = new Set(w.savedPetIds);
        this.contactRequests = w.contactRequests;
        this.conversations = mergedConversations;
        this.notifications = w.notifications;
        this.healthRecords = w.healthRecords;
        this.blockedUsers = w.blockedUsers;
        this.reports = w.reports;
        this.customStickers = w.customStickers;
        this.workspaceLoadError = null;
        this.hasCompletedInitialWorkspaceLoad = true;
        this.syncOwnedPetsMetadataWithUser(userId);
        this.recalculateAllCompatibilities();
        this.reconcilePendingExternalPushTap();
        this.reconcileNotificationsWithState(true);
        this.syncSelectedPetForDetailAfterSync();
        this.isUsingOfflineCacheState = false;
        this.persistOfflineSnapshotForCurrentUser();
        const nextConvKey = mergedConversations
          .map((c) => c.id)
          .filter((id) => isValidUuid(id))
          .sort()
          .join(',');
        if (
          this.workspaceRealtimeUnsub &&
          this.workspaceRealtimeUserId === userId &&
          nextConvKey !== this.workspaceRealtimeConversationKey
        ) {
          this.ensureWorkspaceRealtime(userId, true);
        }
        scheduleDiscoveryAssetPreload([
          ...this.userPets,
          ...this.matingPets,
          ...this.adoptionPets,
        ]);
        this.notify();
        return true;
      } catch (err) {
        console.warn('Workspace hydration skipped:', err);
        this.workspaceLoadError = 'ماقدرناش نحمّل البيانات من السيرفر دلوقتي.';
        this.hasCompletedInitialWorkspaceLoad = true;
        this.notify();
        return false;
      } finally {
        this.isWorkspaceHydrating = false;
        if (this.activeWorkspaceHydratePromise === run) {
          this.activeWorkspaceHydratePromise = null;
        }
        if (this.pendingWorkspaceRehydrate && this.supabaseAuthUserId === userId) {
          this.pendingWorkspaceRehydrate = false;
          void this.hydrateSupabaseWorkspaceForUser(userId);
        } else {
          this.pendingWorkspaceRehydrate = false;
        }
      }
    })();
    this.activeWorkspaceHydratePromise = run;
    return run;
  }

  private async handleRealtimeMessageEvent(
    userId: string,
    eventType: 'INSERT' | 'UPDATE',
    row: DbMessageRow
  ): Promise<void> {
    if (this.supabaseAuthUserId !== userId || !row?.id || !row?.conversation_id) return;

    const conv = this.conversations.find((c) => c.id === row.conversation_id);
    if (!conv) {
      // Conversation may have just been created on approval — hydrate to pick up full context
      void this.hydrateSupabaseWorkspaceForUser(userId);
      return;
    }

    const isMediaRow = !row.deleted_at && row.type !== 'text';
    const attachments = isMediaRow
      ? (await fetchMessageAttachmentsMap([row.id])).get(row.id)
      : undefined;

    const mapped = mapDbMessageToModel(row, userId, attachments);
    mapped.senderName =
      mapped.senderId === 'system'
        ? 'Meow'
        : mapped.isFromUser
        ? this.user.name || 'أنت'
        : conv.otherUserName;

    if (mapped.storagePath && !mapped.deletedAt) {
      const signed = await resolveChatMediaSignedUrl(mapped.storagePath);
      if (signed) {
        mapped.fileUrl = signed;
      }
    }

    const isViewingThisConv =
      this.currentTab === 'chat' && this.activeConversationId === conv.id;

    if (eventType === 'INSERT' && !mapped.isFromUser && !row.is_system && isViewingThisConv) {
      mapped.status = 'read';
    }

    const existingIdx = conv.messages.findIndex(
      (m) =>
        m.id === mapped.id ||
        Boolean(mapped.legacyId && m.legacyId === mapped.legacyId)
    );
    if (existingIdx !== -1) {
      const existing = conv.messages[existingIdx];
      const isDeletedRow = Boolean(mapped.deletedAt);
      conv.messages[existingIdx] = {
        ...existing,
        ...mapped,
        status: this.getMonotonicMessageStatus(existing.status, mapped.status),
        localStatus: 'sent',
        localError: undefined,
        editedAt: isDeletedRow ? undefined : mapped.editedAt || existing.editedAt,
        fileUrl: isDeletedRow ? undefined : mapped.fileUrl || existing.fileUrl,
        storagePath: isDeletedRow ? undefined : mapped.storagePath || existing.storagePath,
        fileName: isDeletedRow ? undefined : mapped.fileName || existing.fileName,
        fileSize: isDeletedRow ? undefined : mapped.fileSize || existing.fileSize,
        audioDuration: isDeletedRow ? undefined : mapped.audioDuration ?? existing.audioDuration,
        stickerUrl: isDeletedRow ? undefined : mapped.stickerUrl || existing.stickerUrl,
        replyTo: isDeletedRow ? undefined : mapped.replyTo || existing.replyTo,
      };
    } else {
      conv.messages.push(mapped);
    }

    conv.messages.sort((a, b) => this.compareMessagesChronological(a, b));

    const latestMsg = conv.messages[conv.messages.length - 1];
    if (latestMsg && latestMsg.id === mapped.id) {
      conv.lastMessage = formatDbMessagePreview(row, attachments);
      if (eventType === 'INSERT') {
        conv.lastMessageTime = 'الآن';
      }
      conv.updatedAt = Math.max(conv.updatedAt ?? 0, mapped.createdAtMs || Date.now());
    }

    if (eventType === 'INSERT' && !mapped.isFromUser && !row.is_system) {
      if (isViewingThisConv) {
        conv.unreadCount = 0;
        conv.messages.forEach((m) => {
          if (!m.isFromUser && m.senderId !== 'system' && m.status !== 'read') {
            m.status = 'read';
          }
        });
        void markConversationReadInSupabase(conv.id);
      } else {
        conv.unreadCount = (conv.unreadCount || 0) + 1;
        void markMessagesDeliveredInSupabase(conv.id);
      }
    }

    this.persistOfflineSnapshotForCurrentUser();
    this.notify();
  }

  private handleRealtimeConversationUserStateEvent(row: DbConversationUserStateRow): void {
    if (!row?.conversation_id) return;
    if (row.is_hidden) {
      this.conversations = this.conversations.filter((c) => c.id !== row.conversation_id);
      if (this.activeConversationId === row.conversation_id) {
        this.activeConversationId = null;
      }
      this.notify();
      return;
    }

    const conv = this.conversations.find((c) => c.id === row.conversation_id);
    if (!conv) return;

    const isViewingThisConv =
      this.currentTab === 'chat' && this.activeConversationId === conv.id;

    conv.isPinned = Boolean(row.is_pinned);
    conv.pinnedAt = row.pinned_at ? Date.parse(row.pinned_at) : undefined;
    if (typeof row.is_muted === 'boolean') {
      conv.isMuted = row.is_muted;
    }
    conv.unreadCount = isViewingThisConv ? 0 : row.unread_count ?? conv.unreadCount;
    this.notify();
  }

  private compareMessagesChronological(a: ChatMessage, b: ChatMessage): number {
    const timeDiff = (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0);
    if (timeDiff !== 0) return timeDiff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }

  private isMessageOlderThanCursor(
    msg: ChatMessage,
    cursor: ConversationMessageCursor | null
  ): boolean {
    if (!cursor) return false;
    const cursorMs = Date.parse(cursor.createdAt);
    if (Number.isNaN(cursorMs)) return false;
    const msgMs = msg.createdAtMs ?? 0;
    if (msgMs < cursorMs) return true;
    if (msgMs > cursorMs) return false;
    if (msg.createdAtIso && msg.createdAtIso !== cursor.createdAt) {
      return msg.createdAtIso < cursor.createdAt;
    }
    return msg.id < cursor.id;
  }

  private ensureWorkspaceRealtime(userId: string, force = false): void {
    if (!this.canSyncRemotely() || !isSupabaseConfigured() || !isValidUuid(userId)) {
      return;
    }
    const conversationIds = Array.from(
      new Set(this.conversations.map((c) => c.id).filter((id) => isValidUuid(id)))
    ).sort();
    const nextConvKey = conversationIds.join(',');
    if (
      !force &&
      this.workspaceRealtimeUnsub &&
      this.workspaceRealtimeUserId === userId &&
      this.workspaceRealtimeConversationKey === nextConvKey
    ) {
      return;
    }
    if (this.workspaceRealtimeUnsub) {
      this.workspaceRealtimeUnsub();
      this.workspaceRealtimeUnsub = null;
      this.workspaceRealtimeUserId = null;
    }
    try {
      this.workspaceRealtimeUserId = userId;
      this.workspaceRealtimeConversationKey = nextConvKey;
      this.workspaceRealtimeUnsub = subscribeToSupabaseWorkspaceRealtime(
        userId,
        () => {
          if (this.supabaseAuthUserId === userId) {
            void this.hydrateSupabaseWorkspaceForUser(userId);
          }
        },
        {
          conversationIds,
          onMessageEvent: (eventType, row) => {
            void this.handleRealtimeMessageEvent(userId, eventType, row);
          },
          onMessageReactionEvent: (messageId) => {
            if (this.supabaseAuthUserId !== userId) return;
            const activeId = this.activeConversationId;
            if (!activeId) return;
            const active = this.conversations.find((c) => c.id === activeId);
            if (active?.messages.some((message) => message.id === messageId)) {
              void this.refreshActiveConversationMessagesInSupabase(activeId);
            }
          },
          onConversationUserStateEvent: (row) => {
            this.handleRealtimeConversationUserStateEvent(row);
          },
          onConversationEvent: () => {
            if (this.supabaseAuthUserId === userId) {
              void this.hydrateSupabaseWorkspaceForUser(userId);
            }
          },
          onContactRequestEvent: () => {
            if (this.supabaseAuthUserId === userId) {
              void this.hydrateSupabaseWorkspaceForUser(userId);
            }
          },
          onNotificationEvent: () => {
            if (this.supabaseAuthUserId === userId) {
              void this.hydrateSupabaseWorkspaceForUser(userId);
            }
          },
          onReconnectCatchup: () => {
            if (this.supabaseAuthUserId === userId) {
              void this.hydrateSupabaseWorkspaceForUser(userId);
            }
          },
        }
      );
    } catch {
      this.workspaceRealtimeUnsub = null;
      this.workspaceRealtimeUserId = null;
    }
  }

  private clearLocalSupabaseSessionState(opts?: {
    errorMessage?: string | null;
    markReady?: boolean;
    preserveOnboardingSubstep?: boolean;
  }): void {
    if (this.workspaceRealtimeUnsub) {
      this.workspaceRealtimeUnsub();
      this.workspaceRealtimeUnsub = null;
    }
    this.workspaceRealtimeUserId = null;
    this.workspaceRealtimeConversationKey = '';
    this.activeConvRefreshInFlightId = null;
    this.conversationHasMoreById.clear();
    this.conversationOldestCursorById.clear();
    this.loadingOlderConvIds.clear();
    clearChatSignedUrlCache();
    this.activeWorkspaceHydratePromise = null;
    this.isWorkspaceHydrating = false;
    this.hasCompletedInitialWorkspaceLoad =
      !isSupabaseConfigured() || this.isAppPreviewSession || this.isInternalReviewSession;
    this.workspaceLoadError = null;

    this.supabaseSession = null;
    this.supabaseAuthUserId = null;
    this.supabaseAccountBundle = null;
    this.loadedSupabaseUserId = null;
    this.isSupabaseProfileLoading = false;
    this.isSupabasePasswordRecoveryState = false;
    this.rawSupabaseAvatarUrl = '';
    this.supabaseAuthError = opts?.errorMessage ?? null;
    if (opts?.markReady) {
      this.isSupabaseAuthReady = true;
    }

    this.authenticatedGoogleAccount = null;
    this.ownerDetailsCompleted = false;
    this.termsAcceptedInOnboarding = false;

    if (this.canSyncRemotely()) {
      this.user = createUnauthenticatedUserProfile(this.notificationsEnabled);
      this.userPets = [];
      this.userGroupAdoptionListing = null;
      this.matingPets = [];
      this.adoptionPets = [];
      this.contactRequests = [];
      this.conversations = [];
      this.notifications = [];
      this.healthRecords = [];
      this.blockedUsers = [];
      this.reports = [];
      this.savedPetIds = new Set();
      this.customStickers = [];
      this.chatDraftsByConvId.clear();
      this.activeConversationId = null;
      this.pendingExternalPushTap = null;
      this.selectedPetForDetail = null;
      this.selectedPetForRequest = null;
      this.isUsingOfflineCacheState = false;
      this.offlineCacheSavedAt = null;
      this.isSyncingReconnectState = false;
      this.clearReconnectBannerTimer();
      this.reconnectSyncBannerKind = null;
      this.reconnectSyncBannerMessage = null;
      this.readNotificationIds.clear();
      this.dismissedNotificationIds.clear();
      this.processedRequestStatuses = {};
      this.celebratedApprovals.clear();
      this.sentMatingGreetingRequestIds.clear();
      this.approvingRequestIds.clear();
      this.pendingAdminEmailRetries = [];
      this.lastSubmittedReportNotice = null;
      this.isAdviceDismissed = false;
      this.pendingDeleteConversationId = null;
      this.pendingDeletePetId = null;
      this.pendingStatusChange = null;
      this.pendingAdoptionActionConfirm = null;
      this.pendingGroupChoicePetId = null;
      this.pendingBlockTarget = null;
      this.pendingReportTarget = null;
      this.activeConfettiBurstKey = null;
      this.isNotificationsModalOpen = false;
      this.isSavedPetsOpen = false;
      this.isContactViewOpen = false;
      this.isAddPetModalOpen = false;
      this.editingPet = null;
      this.isGroupAdoptionEditorOpen = false;
      this.syncOwnedPetsMetadataWithUser('');

      if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
        localStorage.removeItem('meow_onboarding_done');
        localStorage.removeItem('meow_owner_profile_v1');
        localStorage.removeItem(CHAT_DRAFTS_STORAGE_KEY);
        localStorage.removeItem('meow_request_statuses_v1');
        localStorage.removeItem('meow_read_notification_ids_v1');
        localStorage.removeItem('meow_dismissed_notification_ids_v1');
        localStorage.removeItem('meow_notifications_v1');
        localStorage.removeItem('meow_celebrated_approvals_v1');
        localStorage.removeItem(SENT_MATING_GREETINGS_STORAGE_KEY);
        localStorage.removeItem('meow_saved_pets');
        localStorage.removeItem('meow_blocked_users');
        localStorage.removeItem('meow_reports_v1');
        localStorage.removeItem('meow_custom_stickers_v1');
        localStorage.removeItem('meow_advice_dismissed');
        localStorage.removeItem('meow_show_phone_in_profile');
      }
      if (this.canPersistLocalStorage() && typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('meow_onboarding_owner_draft_v1');
        sessionStorage.removeItem('meow_onboarding_pet_draft_v1');
      }

      const preAuthSteps: OnboardingStep[] = ['splash', 'welcome', 'auth_method'];
      if (!opts?.preserveOnboardingSubstep || !preAuthSteps.includes(this.onboardingStep)) {
        this.onboardingStep = 'splash';
      }
    }
  }

  private clearStoredOfflineCache(userId?: string | null): void {
    clearMediaCacheOnSignOut();
    if (!this.canPersistLocalStorage() || typeof localStorage === 'undefined') return;
    clearUserOfflineCache(userId, localStorage);
  }

  private persistOfflineSnapshotForCurrentUser(): void {
    const canCacheOwnerProgress =
      Boolean(this.supabaseAccountBundle?.onboardingDone) ||
      Boolean(
        this.ownerDetailsCompleted &&
          this.supabaseAccountBundle &&
          (this.user.name || '').trim() &&
          (this.user.city || '').trim()
      );
    if (
      !this.canPersistLocalStorage() ||
      !this.canSyncRemotely() ||
      typeof localStorage === 'undefined' ||
      !this.supabaseAuthUserId ||
      !this.supabaseAccountBundle ||
      !canCacheOwnerProgress
    ) {
      return;
    }
    const userId = this.supabaseAuthUserId;
    const savedAt = Date.now();
    const snapshot: OfflineAccountCacheSnapshot = {
      version: 1,
      savedAt,
      userId,
      bundle: this.supabaseAccountBundle,
      user: this.user,
      ownerDetailsCompleted: Boolean(
        this.ownerDetailsCompleted || this.supabaseAccountBundle.onboardingDone
      ),
      userPets: this.userPets,
      userGroupAdoptionListing: this.userGroupAdoptionListing,
      matingPets: this.matingPets,
      adoptionPets: this.adoptionPets,
      savedPetIds: Array.from(this.savedPetIds),
      contactRequests: this.contactRequests,
      conversations: this.conversations,
      notifications: this.notifications,
      healthRecords: this.healthRecords,
      blockedUsers: this.blockedUsers,
      reports: [],
      customStickers: this.customStickers,
    };
    const res = saveUserOfflineSnapshot(snapshot, {
      storage: localStorage,
      now: savedAt,
    });
    if (res.saved) {
      this.offlineCacheSavedAt = savedAt;
    }
  }

  private readOfflineSnapshot(userId: string): OfflineAccountCacheSnapshot | null {
    if (!this.canPersistLocalStorage() || !userId || typeof localStorage === 'undefined') return null;
    return readUserOfflineSnapshot<OfflineAccountCacheSnapshot>(userId, {
      storage: localStorage,
    });
  }

  private tryRestoreOfflineSnapshotForUser(userId: string): boolean {
    const snapshot = this.readOfflineSnapshot(userId);
    if (!snapshot) return false;
    this.loadedSupabaseUserId = userId;
    this.supabaseAuthUserId = userId;
    this.supabaseAccountBundle = snapshot.bundle;
    this.user = { ...snapshot.user };
    this.userPets = Array.isArray(snapshot.userPets) ? snapshot.userPets : [];
    this.userGroupAdoptionListing = snapshot.userGroupAdoptionListing ?? null;
    this.matingPets = Array.isArray(snapshot.matingPets) ? snapshot.matingPets : [];
    this.adoptionPets = Array.isArray(snapshot.adoptionPets) ? snapshot.adoptionPets : [];
    this.savedPetIds = new Set(Array.isArray(snapshot.savedPetIds) ? snapshot.savedPetIds : []);
    this.contactRequests = Array.isArray(snapshot.contactRequests) ? snapshot.contactRequests : [];
    this.conversations = Array.isArray(snapshot.conversations) ? snapshot.conversations : [];
    this.notifications = Array.isArray(snapshot.notifications) ? snapshot.notifications : [];
    this.healthRecords = Array.isArray(snapshot.healthRecords) ? snapshot.healthRecords : [];
    this.blockedUsers = Array.isArray(snapshot.blockedUsers) ? snapshot.blockedUsers : [];
    this.reports = [];
    this.customStickers = Array.isArray(snapshot.customStickers) ? snapshot.customStickers : [];
    const isCompleted = Boolean(snapshot.bundle?.onboardingDone);
    this.ownerDetailsCompleted = true;
    this.termsAcceptedInOnboarding = true;
    this.isSupabaseAuthReady = true;
    this.isSupabaseProfileLoading = false;
    this.supabaseAuthError = null;
    this.isUsingOfflineCacheState = true;
    this.hasCompletedInitialWorkspaceLoad = isCompleted;
    this.workspaceLoadError = null;
    this.offlineCacheSavedAt = snapshot.savedAt || null;
    this.recalculateAllCompatibilities();
    this.reconcileNotificationsWithState(true);
    this.deferOrSetOnboardingStep(isCompleted ? 'completed' : 'has_pet');
    return true;
  }

  private tryRestoreLastCompletedOfflineSession(): boolean {
    if (!this.canPersistLocalStorage() || typeof localStorage === 'undefined') return false;
    try {
      const lastUserId = localStorage.getItem(OFFLINE_LAST_USER_ID_KEY);
      if (!lastUserId) return false;
      return this.tryRestoreOfflineSnapshotForUser(lastUserId);
    } catch {
      return false;
    }
  }

  public getOfflineStatus(): {
    isOffline: boolean;
    isUsingCache: boolean;
    lastSyncedAt: number | null;
    isSyncing: boolean;
    syncBannerKind: 'syncing' | 'success' | 'error' | null;
    syncBannerMessage: string | null;
  } {
    return {
      isOffline: this.isOfflineState,
      isUsingCache: this.isUsingOfflineCacheState,
      lastSyncedAt: this.offlineCacheSavedAt,
      isSyncing: this.isSyncingReconnectState,
      syncBannerKind: this.reconnectSyncBannerKind,
      syncBannerMessage: this.reconnectSyncBannerMessage,
    };
  }

  private clearReconnectBannerTimer(): void {
    if (this.reconnectBannerTimer !== null) {
      clearTimeout(this.reconnectBannerTimer);
      this.reconnectBannerTimer = null;
    }
  }

  public async syncAfterNetworkReconnect(): Promise<void> {
    if (!this.canSyncRemotely()) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.isOfflineState = true;
      this.isSyncingReconnectState = false;
      this.clearReconnectBannerTimer();
      this.reconnectSyncBannerKind = null;
      this.reconnectSyncBannerMessage = null;
      this.notify();
      return;
    }

    if (this.activeReconnectSyncPromise) {
      return this.activeReconnectSyncPromise;
    }

    const hadOfflineOrCacheState =
      this.isOfflineState || this.isUsingOfflineCacheState;
    this.isOfflineState = false;

    if (!isSupabaseConfigured()) {
      this.notify();
      return;
    }

    const run = (async () => {
      this.clearReconnectBannerTimer();
      this.isSyncingReconnectState = true;
      if (hadOfflineOrCacheState) {
        this.reconnectSyncBannerKind = 'syncing';
        this.reconnectSyncBannerMessage = 'تم الاتصال بالإنترنت';
      }
      this.notify();

      let syncSucceeded = false;
      let offlineAgain = false;

      try {
        if (!this.supabaseSession) {
          const sessionRes = await getCurrentSupabaseSession();
          if (sessionRes.session && sessionRes.user?.id) {
            this.supabaseSession = sessionRes.session;
            this.supabaseAuthUserId = sessionRes.user.id;
            this.isSupabasePasswordRecoveryState = Boolean(
              sessionRes.isPasswordRecovery || isSupabasePasswordRecoveryActive()
            );
          } else if (isExplicitAuthInvalidError(sessionRes.errorMessage)) {
            this.activeSupabaseAuthVersion += 1;
            this.clearLocalSupabaseSessionState({
              errorMessage:
                sessionRes.errorMessage ?? 'الجلسة خلصت، سجّل دخولك تاني.',
              markReady: true,
              preserveOnboardingSubstep: false,
            });
            this.onboardingStep = 'auth_method';
            this.isSyncingReconnectState = false;
            this.reconnectSyncBannerKind = null;
            this.reconnectSyncBannerMessage = null;
            this.notify();
            return;
          }
        }

        const targetUserId = this.supabaseAuthUserId || this.loadedSupabaseUserId;
        this.syncRealtimeAuthToken(this.supabaseSession?.access_token);
        if (targetUserId && isValidUuid(targetUserId)) {
          const [bundleRes, workspaceOk] = await Promise.all([
            this.loadSupabaseAccountForUser(targetUserId, {
              session: this.supabaseSession,
              isPasswordRecovery: this.isSupabasePasswordRecoveryState,
              forceReload: true,
              skipWorkspaceHydrate: true,
            }),
            this.hydrateSupabaseWorkspaceForUser(targetUserId),
          ]);
          syncSucceeded = Boolean(bundleRes.success && workspaceOk);
          if (bundleRes.success && !workspaceOk && hadOfflineOrCacheState) {
            this.isUsingOfflineCacheState = true;
          }
          if (syncSucceeded) {
            this.syncRealtimeAuthToken(this.supabaseSession?.access_token);
            this.ensureWorkspaceRealtime(targetUserId);
            void this.flushPendingChatOutbox();
            this.persistOfflineSnapshotForCurrentUser();
            this.retryAndroidPushIfNeeded(targetUserId);
          }
        } else if (this.onboardingStep === 'completed' || this.onboardingStep === 'auth_method') {
          syncSucceeded = await this.retrySupabaseAccountLoad();
        } else {
          syncSucceeded = true;
        }
      } catch (err) {
        if (isNetworkOrOfflineError(err)) {
          offlineAgain = true;
        }
        syncSucceeded = false;
      } finally {
        this.isSyncingReconnectState = false;
        if (
          offlineAgain ||
          (typeof navigator !== 'undefined' && navigator.onLine === false)
        ) {
          this.isOfflineState = true;
          this.reconnectSyncBannerKind = null;
          this.reconnectSyncBannerMessage = null;
        } else if (syncSucceeded) {
          this.isOfflineState = false;
          this.isUsingOfflineCacheState = false;
          if (hadOfflineOrCacheState || this.onboardingStep === 'completed') {
            this.reconnectSyncBannerKind = 'success';
            this.reconnectSyncBannerMessage = 'تم الاتصال بالإنترنت';
            this.reconnectBannerTimer = setTimeout(() => {
              this.reconnectBannerTimer = null;
              if (this.reconnectSyncBannerKind === 'success') {
                this.reconnectSyncBannerKind = null;
                this.reconnectSyncBannerMessage = null;
                this.notify();
              }
            }, 3500);
          } else {
            this.reconnectSyncBannerKind = null;
            this.reconnectSyncBannerMessage = null;
          }
        } else {
          this.reconnectSyncBannerKind = null;
          this.reconnectSyncBannerMessage = null;
        }
        this.notify();
      }
    })();

    this.activeReconnectSyncPromise = run;
    try {
      await run;
    } finally {
      if (this.activeReconnectSyncPromise === run) {
        this.activeReconnectSyncPromise = null;
      }
    }
  }

  public handleAppBackgrounded(): void {
    this.isAppInBackground = true;
    this.dispatchChatMediaCleanup();
  }

  private dispatchChatMediaCleanup(): void {
    if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return;
    try {
      window.dispatchEvent(new CustomEvent('meow:chat-media-cleanup'));
    } catch {
      // Ignore event dispatch failures
    }
  }

  public isSafeToActivateStagedOta(): boolean {
    if (this.onboardingStep !== 'completed') return false;
    if (this.currentTab === 'chat' && Boolean(this.activeConversationId)) return false;
    if (
      this.isAddPetModalOpen ||
      this.isEditOwnerModalOpen ||
      Boolean(this.selectedPetForRequest) ||
      this.isGroupAdoptionEditorOpen ||
      this.isContactViewOpen ||
      this.isFilterModalOpen
    ) {
      return false;
    }
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      const tag = document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement.isContentEditable) {
        return false;
      }
    }
    return true;
  }

  private syncRealtimeAuthToken(accessToken?: string | null): void {
    try {
      updateRealtimeAuthToken(accessToken);
    } catch {
      // Ignore if realtime client or partial mock omits token helper
    }
  }

  public resumeFromBackground(): void {
    if (!this.canSyncRemotely()) return;
    const wasInBackground = this.isAppInBackground;
    this.isAppInBackground = false;

    const offlineNow = typeof navigator !== 'undefined' ? navigator.onLine === false : false;
    const prevOffline = this.isOfflineState;
    this.isOfflineState = offlineNow;
    if (!offlineNow && (prevOffline || this.isUsingOfflineCacheState)) {
      void this.syncAfterNetworkReconnect();
    } else if (!offlineNow && this.onboardingStep === 'completed' && this.supabaseAuthUserId) {
      this.syncRealtimeAuthToken(this.supabaseSession?.access_token);
      if (wasInBackground || !this.workspaceRealtimeUnsub) {
        this.ensureWorkspaceRealtime(this.supabaseAuthUserId);
      }
      void this.hydrateSupabaseWorkspaceForUser(this.supabaseAuthUserId);
    } else if (prevOffline !== offlineNow) {
      this.notify();
    }

    // Safe-point activation: when returning to app on a non-interruptive screen, apply staged OTA bundle
    if (
      wasInBackground &&
      this.isOtaStagedForRestart &&
      Capacitor.isNativePlatform() &&
      this.isSafeToActivateStagedOta()
    ) {
      void this.restartForStagedOtaUpdate();
      return;
    }

    // Refresh Android/Browser OS permissions in case user enabled them in Settings
    void this.syncPermissionsOnAppResume();

    // Throttled automatic background check on resume
    if (
      !offlineNow &&
      Date.now() - this.lastOtaCheckAtMs >= OTA_AUTO_CHECK_COOLDOWN_MS
    ) {
      void this.checkForAppUpdates(false);
    }
  }

  private getPersistableSupabaseUserProfile(): UserProfile {
    return {
      ...this.user,
      id: this.supabaseAuthUserId || this.user.id,
      avatar:
        this.user.avatar === DEFAULT_USER_AVATAR_FALLBACK
          ? this.rawSupabaseAvatarUrl || ''
          : this.user.avatar || this.rawSupabaseAvatarUrl || '',
    };
  }

  private enqueueSupabaseAccountWrite(
    task: (expectedVersion: number) => Promise<SupabaseAccountBundleResult | null>
  ): Promise<SupabaseAccountBundleResult | null> {
    const versionAtSchedule = this.activeSupabaseAuthVersion;
    const run = async (): Promise<SupabaseAccountBundleResult | null> => {
      if (
        versionAtSchedule !== this.activeSupabaseAuthVersion ||
        !isSupabaseConfigured() ||
        !this.canSyncToSupabase()
      ) {
        return null;
      }
      return task(versionAtSchedule);
    };
    const next = this.supabaseAccountWriteQueue.then(run, run);
    this.supabaseAccountWriteQueue = next.catch(() => null);
    return next;
  }

  private async persistSupabaseAccountBundle(extra?: {
    adviceDismissed?: boolean;
    onboardingDone?: boolean;
  }): Promise<SupabaseAccountBundleResult | null> {
    if (!isSupabaseConfigured() || !this.canSyncToSupabase()) {
      return null;
    }
    const profileSnapshot = this.getPersistableSupabaseUserProfile();
    return this.enqueueSupabaseAccountWrite(async (expectedVersion) => {
      const res = await saveSupabaseUserAccountBundle(profileSnapshot, extra);
      if (expectedVersion !== this.activeSupabaseAuthVersion) return res;
      if (res.success && res.bundle) {
        this.supabaseAccountBundle = res.bundle;
        this.supabaseAuthError = null;
      } else if (!res.success && res.errorMessage) {
        this.supabaseAuthError = res.errorMessage;
        this.notify();
      }
      return res;
    });
  }

  private async persistSupabasePreferences(prefs: {
    showPhoneInProfile?: boolean;
    notificationsEnabled?: boolean;
    adviceDismissed?: boolean;
    onboardingDone?: boolean;
  }): Promise<SupabaseAccountBundleResult | null> {
    if (!isSupabaseConfigured() || !this.canSyncToSupabase()) {
      return null;
    }
    return this.enqueueSupabaseAccountWrite(async (expectedVersion) => {
      const res = await updateSupabaseAccountPreferences(prefs);
      if (expectedVersion !== this.activeSupabaseAuthVersion) return res;
      if (res.success && res.bundle) {
        this.supabaseAccountBundle = res.bundle;
        this.supabaseAuthError = null;
      } else if (!res.success && res.errorMessage) {
        this.supabaseAuthError = res.errorMessage;
        this.notify();
      }
      return res;
    });
  }

  // Public Supabase Auth & Account State Getters & Actions
  public getSupabaseSession(): Session | null {
    return this.supabaseSession;
  }

  public getSupabaseUserId(): string | null {
    return this.supabaseAuthUserId;
  }

  public getIsSupabaseAuthReady(): boolean {
    return this.isSupabaseAuthReady;
  }

  public getIsSupabaseProfileLoading(): boolean {
    return this.isSupabaseProfileLoading;
  }

  public getSupabaseAccountBundle(): SupabaseUserAccountBundle | null {
    return this.supabaseAccountBundle;
  }

  public getSupabaseAuthError(): string | null {
    return this.supabaseAuthError;
  }

  public isSupabasePasswordRecovery(): boolean {
    return this.isSupabasePasswordRecoveryState;
  }

  public isSupabaseAuthenticated(): boolean {
    return Boolean(this.supabaseSession && this.supabaseAuthUserId);
  }

  public async retrySupabaseAccountLoad(): Promise<boolean> {
    if (!this.canSyncRemotely() || !isSupabaseConfigured()) return false;
    const sessionRes = await getCurrentSupabaseSession();
    if (!sessionRes.session || !sessionRes.user?.id) {
      const offlineRetry =
        !isExplicitAuthInvalidError(sessionRes.errorMessage) &&
        (isNetworkOrOfflineError(sessionRes.errorMessage) ||
          this.isOfflineState ||
          (typeof navigator !== 'undefined' && navigator.onLine === false));
      if (offlineRetry && this.tryRestoreLastCompletedOfflineSession()) {
        this.isOfflineState = true;
        this.notify();
        return true;
      }
      if (this.onboardingStep === 'completed' && this.loadedSupabaseUserId && this.supabaseAccountBundle?.onboardingDone) {
        this.isOfflineState = true;
        this.isUsingOfflineCacheState = true;
        this.notify();
        return true;
      }
      this.clearLocalSupabaseSessionState({
        errorMessage: sessionRes.errorMessage ?? null,
        markReady: true,
        preserveOnboardingSubstep: true,
      });
      this.notify();
      return false;
    }
    this.supabaseSession = sessionRes.session;
    this.supabaseAuthUserId = sessionRes.user.id;
    this.isSupabasePasswordRecoveryState = Boolean(
      sessionRes.isPasswordRecovery || isSupabasePasswordRecoveryActive()
    );
    const bundleRes = await this.loadSupabaseAccountForUser(sessionRes.user.id, {
      session: sessionRes.session,
      isPasswordRecovery: this.isSupabasePasswordRecoveryState,
      forceReload: true,
    });
    return Boolean(bundleRes.success && bundleRes.bundle);
  }

  public async refreshSupabaseAccount(): Promise<SupabaseAccountBundleResult> {
    if (!this.supabaseAuthUserId) {
      return {
        success: false,
        bundle: null,
        errorMessage: 'مفيش جلسة دخول شغالة دلوقتي.',
      };
    }
    return this.loadSupabaseAccountForUser(this.supabaseAuthUserId, {
      session: this.supabaseSession,
      isPasswordRecovery: this.isSupabasePasswordRecoveryState,
      forceReload: true,
    });
  }

  public async handleDirectSupabaseAuthSuccess(
    session: Session,
    opts?: { isPasswordRecovery?: boolean }
  ): Promise<SupabaseAccountBundleResult> {
    if (!this.canSyncRemotely()) {
      return {
        success: false,
        bundle: null,
        errorMessage: 'Preview mode active.',
      };
    }
    if (!session?.user?.id) {
      return {
        success: false,
        bundle: null,
        errorMessage: 'ما استلمناش جلسة مستخدم صالحة من Supabase.',
      };
    }

    const userId = session.user.id;
    const recovery =
      opts?.isPasswordRecovery !== undefined
        ? Boolean(opts.isPasswordRecovery)
        : isSupabasePasswordRecoveryActive();
    if (!recovery) {
      clearSupabasePasswordRecoveryState();
    }

    this.supabaseSession = session;
    this.supabaseAuthUserId = userId;
    this.isSupabasePasswordRecoveryState = recovery;
    this.isSupabaseAuthReady = true;
    this.supabaseAuthError = null;
    this.termsAcceptedInOnboarding = true;

    if (
      this.loadedSupabaseUserId === userId &&
      this.supabaseAccountBundle &&
      !this.supabaseAuthError
    ) {
      if (this.supabaseAccountBundle.exists && this.supabaseAccountBundle.profile) {
        this.applySupabaseAccountBundle(this.supabaseAccountBundle, {
          isPasswordRecovery: recovery,
        });
      } else if (!this.isOnboardingPreviewSession) {
        this.deferOrSetOnboardingStep(recovery ? 'auth_method' : 'owner_details');
      }
      this.notify();
      return {
        success: true,
        bundle: this.supabaseAccountBundle,
      };
    }

    const res = await this.loadSupabaseAccountForUser(userId, {
      session,
      isPasswordRecovery: recovery,
    });
    if (
      res.success &&
      res.bundle &&
      !recovery &&
      !this.isOnboardingPreviewSession &&
      this.onboardingStep === 'auth_method'
    ) {
      const targetStep: OnboardingStep = res.bundle.onboardingDone
        ? 'completed'
        : this.ownerDetailsCompleted
        ? 'has_pet'
        : 'owner_details';
      this.clearSplashTimers();
      this.splashTransitionLocked = true;
      this.splashLoadingDelayed = false;
      this.splashAnimationPending = false;
      this.pendingSplashAdvance = false;
      this.onboardingStep = targetStep;
      if (targetStep === 'completed' && this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
        localStorage.setItem('meow_onboarding_done', 'true');
      }
      this.notify();
    }
    return res;
  }

  public async continueAuthenticatedFromAuthMethod(): Promise<{
    success: boolean;
    errorMessage?: string;
  }> {
    if (!this.canSyncRemotely()) {
      return { success: false, errorMessage: 'Preview mode active.' };
    }
    if (this.isSupabasePasswordRecoveryState || isSupabasePasswordRecoveryActive()) {
      return {
        success: false,
        errorMessage: 'كمّل تعيين كلمة المرور الجديدة الأول عشان تقدر تتابع.',
      };
    }

    let session = this.supabaseSession;
    let userId = this.supabaseAuthUserId;
    if (!session || !userId) {
      const sessionRes = await getCurrentSupabaseSession();
      if (!sessionRes.session || !sessionRes.user?.id) {
        return {
          success: false,
          errorMessage:
            sessionRes.errorMessage || 'سجّل دخولك بحساب متأكد الأول عشان تتابع.',
        };
      }
      session = sessionRes.session;
      userId = sessionRes.user.id;
      this.supabaseSession = session;
      this.supabaseAuthUserId = userId;
    }

    this.termsAcceptedInOnboarding = true;
    this.supabaseAuthError = null;

    if (!this.supabaseAccountBundle || this.loadedSupabaseUserId !== userId) {
      const loadRes = await this.loadSupabaseAccountForUser(userId, {
        session,
        isPasswordRecovery: false,
        forceReload: true,
      });
      if (!loadRes.success || !loadRes.bundle) {
        return {
          success: false,
          errorMessage:
            loadRes.errorMessage ||
            this.supabaseAuthError ||
            'ماقدرناش نحمّل بيانات الحساب من قاعدة البيانات. جرب تاني.',
        };
      }
    }

    const targetStep: OnboardingStep = this.supabaseAccountBundle?.onboardingDone
      ? 'completed'
      : this.ownerDetailsCompleted
      ? 'has_pet'
      : 'owner_details';

    if (!this.isOnboardingPreviewSession) {
      this.clearSplashTimers();
      this.splashTransitionLocked = true;
      this.splashLoadingDelayed = false;
      this.splashAnimationPending = false;
      this.pendingSplashAdvance = false;
    }
    this.onboardingStep = targetStep;
    if (
      targetStep === 'completed' &&
      this.canPersistLocalStorage() &&
      typeof localStorage !== 'undefined'
    ) {
      localStorage.setItem('meow_onboarding_done', 'true');
    }
    this.notify();
    return { success: true };
  }

  public isProcessingAuthDeepLink(): boolean {
    return Boolean(this.activeDeepLinkAuthPromise);
  }

  private cleanupWebAuthCallbackParams(): void {
    if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return;
    try {
      const url = new URL(window.location.href);
      const authParams = ['code', 'state', 'type', 'token_hash', 'error', 'error_code', 'error_description'];
      let modified = false;
      for (const key of authParams) {
        if (url.searchParams.has(key)) {
          url.searchParams.delete(key);
          modified = true;
        }
      }
      if (url.hash && (url.hash.includes('access_token=') || url.hash.includes('error='))) {
        url.hash = '';
        modified = true;
      }
      if (modified) {
        window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // ignore URL cleanup errors
    }
  }

  public async handleAuthDeepLinkUrl(url: string): Promise<boolean> {
    const trimmedUrl = (url || '').trim();
    if (
      !trimmedUrl ||
      !this.canSyncRemotely() ||
      !isSupabaseConfigured() ||
      !isSafeDeepLink(trimmedUrl) ||
      !isSupabaseAuthCallbackUrl(trimmedUrl)
    ) {
      return false;
    }

    // Close external Chrome Custom Tab smoothly as soon as callback deep link opens the app
    void closeExternalAuthBrowserIfOpen();

    if (this.activeDeepLinkAuthPromise) {
      if (this.activeDeepLinkUrl === trimmedUrl) {
        return this.activeDeepLinkAuthPromise;
      }
      await this.activeDeepLinkAuthPromise.catch(() => false);
    }

    if (this.handledDeepLinkUrls.has(trimmedUrl)) {
      return true;
    }

    const runPromise = (async (): Promise<boolean> => {
      const cbRes = await handleSupabaseAuthCallbackUrl(trimmedUrl);
      if (!cbRes.handled) {
        return false;
      }

      if (!cbRes.success || !cbRes.session) {
        this.isSupabaseAuthReady = true;
        this.isSupabaseProfileLoading = false;
        this.pendingSplashAdvance = false;
        this.supabaseAuthError =
          cbRes.errorMessage || 'ماقدرناش نتأكد من رابط الدخول. اطلب رابط جديد.';
        if (!this.isOnboardingPreviewSession && !this.isSupabaseAuthenticated()) {
          this.clearSplashTimers();
          this.splashTransitionLocked = true;
          this.splashLoadingDelayed = false;
          this.splashAnimationPending = false;
          this.onboardingStep = 'auth_method';
        }
        this.notify();
        return false;
      }

      this.handledDeepLinkUrls.add(trimmedUrl);
      this.supabaseAuthError = null;
      const accountRes = await this.handleDirectSupabaseAuthSuccess(cbRes.session, {
        isPasswordRecovery: cbRes.isPasswordRecovery,
      });
      return Boolean(accountRes.success);
    })();

    this.activeDeepLinkUrl = trimmedUrl;
    this.activeDeepLinkAuthPromise = runPromise;
    try {
      return await runPromise;
    } finally {
      if (this.activeDeepLinkAuthPromise === runPromise) {
        this.activeDeepLinkAuthPromise = null;
        this.activeDeepLinkUrl = null;
      }
    }
  }

  public async completePasswordRecoveryFlow(sessionOverride?: Session | null): Promise<void> {
    this.activeSupabaseAuthVersion += 1;
    this.inFlightSupabaseProfileFetch = null;
    this.isSupabasePasswordRecoveryState = false;
    clearSupabasePasswordRecoveryState();

    if (sessionOverride?.user?.id) {
      this.supabaseSession = sessionOverride;
      this.supabaseAuthUserId = sessionOverride.user.id;
    } else if (!this.supabaseSession || !this.supabaseAuthUserId) {
      const sessionRes = await getCurrentSupabaseSession();
      if (sessionRes.session?.user?.id) {
        this.supabaseSession = sessionRes.session;
        this.supabaseAuthUserId = sessionRes.session.user.id;
      }
    }

    if (!this.supabaseAuthUserId) {
      this.onboardingStep = 'auth_method';
      this.notify();
      return;
    }

    if (this.supabaseAccountBundle?.exists && this.supabaseAccountBundle.profile) {
      this.applySupabaseAccountBundle(this.supabaseAccountBundle, {
        isPasswordRecovery: false,
      });
      this.notify();
      return;
    }

    await this.loadSupabaseAccountForUser(this.supabaseAuthUserId, {
      session: this.supabaseSession,
      isPasswordRecovery: false,
      forceReload: true,
    });
  }

  public async signOutSupabaseAccount(): Promise<SupabaseBasicResult> {
    if (this.isReviewOrPreviewMode()) {
      this.isSettingsDrawerOpen = false;
      this.isEditOwnerModalOpen = false;
      this.exitAppPreviewMode();
      return {
        success: true,
        message: 'تم الخروج من وضع المعاينة.',
      };
    }

    if (this.isOnboardingPreviewSession) {
      this.isSettingsDrawerOpen = false;
      this.isEditOwnerModalOpen = false;
      this.onboardingStep = 'auth_method';
      this.notify();
      return {
        success: true,
        message: 'تم تسجيل الخروج من وضع المعاينة.',
      };
    }

    if (!isSupabaseConfigured()) {
      this.clearLocalSupabaseSessionState({
        errorMessage: null,
        markReady: true,
        preserveOnboardingSubstep: false,
      });
      this.onboardingStep = 'auth_method';
      this.isSettingsDrawerOpen = false;
      this.isEditOwnerModalOpen = false;
      this.notify();
      return {
        success: true,
        message: 'تم تسجيل الخروج بنجاح.',
      };
    }

    this.isSigningOutSupabase = true;
    try {
      const signedOutUserId = this.supabaseAuthUserId || this.loadedSupabaseUserId;
      if (signedOutUserId) {
        await unregisterAndroidPushNotifications({
          userId: signedOutUserId,
          token: getCachedAndroidPushToken(),
        });
      }
      const result = await signOutFromSupabase();
      if (!result.success) {
        this.supabaseAuthError = result.errorMessage ?? 'ماقدرناش نسجّل خروجك دلوقتي.';
        this.notify();
        return result;
      }

      this.activeSupabaseAuthVersion += 1;
      this.inFlightSupabaseProfileFetch = null;
      this.handledDeepLinkUrls.clear();
      this.clearStoredOfflineCache(signedOutUserId);
      this.clearLocalSupabaseSessionState({
        errorMessage: null,
        markReady: true,
        preserveOnboardingSubstep: false,
      });
      this.onboardingStep = 'auth_method';
      this.isSettingsDrawerOpen = false;
      this.isEditOwnerModalOpen = false;
      this.notify();
      return result;
    } finally {
      this.isSigningOutSupabase = false;
    }
  }

  public getCurrentUserRole(): ProfileRole {
    if (this.isReviewOrPreviewMode() || !this.supabaseAuthUserId) {
      return 'user';
    }
    return this.supabaseAccountBundle?.role ?? 'user';
  }

  public isCurrentUserAdmin(): boolean {
    if (this.isReviewOrPreviewMode() || !this.supabaseAuthUserId) {
      return false;
    }
    const role = this.getCurrentUserRole();
    return role === 'admin' || role === 'moderator';
  }

  public async requestAccountDeletionOtp(): Promise<AccountDeletionOtpRequestResult> {
    if (this.isReviewOrPreviewMode() || this.isOnboardingPreviewSession) {
      return {
        success: false,
        errorMessage: 'حذف الحساب غير متاح في وضع المعاينة.',
      };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        success: false,
        errorMessage: 'يجب الاتصال بالإنترنت لإرسال رمز تأكيد الحذف.',
      };
    }
    if (!this.supabaseAuthUserId) {
      return {
        success: false,
        errorMessage: 'يجب تسجيل الدخول أولًا لإتمام حذف الحساب.',
      };
    }
    return requestAccountDeletionOtpInSupabase();
  }

  public async confirmAccountDeletionWithOtp(
    otp: string,
    acknowledged: boolean
  ): Promise<AccountDeletionConfirmResult> {
    if (this.isReviewOrPreviewMode() || this.isOnboardingPreviewSession) {
      return {
        success: false,
        errorMessage: 'حذف الحساب غير متاح في وضع المعاينة.',
      };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        success: false,
        errorMessage: 'يجب الاتصال بالإنترنت لإتمام حذف الحساب.',
      };
    }
    const deletingUserId = this.supabaseAuthUserId || this.loadedSupabaseUserId;
    if (!deletingUserId) {
      return {
        success: false,
        errorMessage: 'يجب تسجيل الدخول أولًا لإتمام حذف الحساب.',
      };
    }

    const res = await confirmAccountDeletionOtpInSupabase({ otp, acknowledged });
    if (!res.success) {
      return res;
    }

    this.isSigningOutSupabase = true;
    try {
      try {
        await unregisterAndroidPushNotifications({
          userId: deletingUserId,
          token: getCachedAndroidPushToken(),
        });
      } catch {
        // Server already cleared user_push_tokens
      }
      try {
        await signOutFromSupabase();
      } catch {
        // Auth record already deleted on server; clean local session below
      }

      this.activeSupabaseAuthVersion += 1;
      this.inFlightSupabaseProfileFetch = null;
      this.handledDeepLinkUrls.clear();
      this.clearStoredOfflineCache(deletingUserId);
      this.clearLocalSupabaseSessionState({
        errorMessage: null,
        markReady: true,
        preserveOnboardingSubstep: false,
      });
    } finally {
      this.isSigningOutSupabase = false;
    }
    this.onboardingStep = 'auth_method';
    this.isSettingsDrawerOpen = false;
    this.isEditOwnerModalOpen = false;
    this.pushActionFeedback('تم حذف حسابك وجميع بياناتك نهائيًا.', 'info');
    this.notify();
    return { success: true };
  }

  public async loadAdminModerationOverview(
    query = ''
  ): Promise<AdminModerationOverviewResult> {
    if (!this.isCurrentUserAdmin()) {
      return {
        success: false,
        users: [],
        pets: [],
        errorMessage: 'غير مصرح لك بالوصول إلى أدوات الإدارة.',
      };
    }
    return fetchAdminModerationOverviewInSupabase(query);
  }

  public async adminDeletePetListing(
    petId: string,
    reason = ''
  ): Promise<AdminModerationActionResult> {
    if (!this.isCurrentUserAdmin()) {
      return { success: false, errorMessage: 'غير مصرح لك بتنفيذ هذا الإجراء.' };
    }
    const res = await adminDeletePetInSupabase({ petId, reason });
    if (!res.success) {
      return res;
    }

    this.userPets = this.userPets.filter((p) => p.id !== petId);
    this.matingPets = this.matingPets.filter((p) => p.id !== petId);
    this.adoptionPets = this.adoptionPets.filter((p) => p.id !== petId);
    this.savedPetIds.delete(petId);
    if (this.selectedPetForDetail?.id === petId) {
      this.selectedPetForDetail = null;
    }
    this.persistOfflineSnapshotForCurrentUser();
    this.pushActionFeedback('تم حذف ملف الحيوان إداريًا بنجاح.', 'success');
    this.notify();
    if (this.supabaseAuthUserId && this.canSyncToSupabase()) {
      void this.hydrateSupabaseWorkspaceForUser(this.supabaseAuthUserId);
    }
    return { success: true };
  }

  public async adminDeleteUserAccount(
    targetUserId: string,
    reason = ''
  ): Promise<AdminModerationActionResult> {
    if (!this.isCurrentUserAdmin()) {
      return { success: false, errorMessage: 'غير مصرح لك بتنفيذ هذا الإجراء.' };
    }
    if (targetUserId === this.supabaseAuthUserId) {
      return {
        success: false,
        errorMessage: 'لا يمكن حذف حسابك من لوحة الإدارة. استخدم خيار حذف الحساب الشخصي.',
      };
    }
    const res = await adminDeleteUserInSupabase({ targetUserId, reason });
    if (!res.success) {
      return res;
    }

    const removedPetIds = new Set(
      [...this.matingPets, ...this.adoptionPets]
        .filter((p) => p.ownerId === targetUserId)
        .map((p) => p.id)
    );
    this.matingPets = this.matingPets.filter((p) => p.ownerId !== targetUserId);
    this.adoptionPets = this.adoptionPets.filter((p) => p.ownerId !== targetUserId);
    removedPetIds.forEach((pid) => this.savedPetIds.delete(pid));
    if (this.selectedPetForDetail?.ownerId === targetUserId) {
      this.selectedPetForDetail = null;
    }
    this.persistOfflineSnapshotForCurrentUser();
    this.pushActionFeedback('تم حذف حساب المستخدم وجميع بياناته إداريًا بنجاح.', 'success');
    this.notify();
    if (this.supabaseAuthUserId && this.canSyncToSupabase()) {
      void this.hydrateSupabaseWorkspaceForUser(this.supabaseAuthUserId);
    }
    return { success: true };
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private syncNativePushContextIfChanged(): void {
    const activeConv =
      this.currentTab === 'chat' && this.activeConversationId
        ? this.activeConversationId
        : null;
    const key = `${this.notificationsEnabled ? '1' : '0'}:${activeConv || ''}`;
    if (key === this.lastSyncedPushContextKey) return;
    this.lastSyncedPushContextKey = key;
    void syncAndroidPushForegroundContext({
      activeConversationId: activeConv,
      notificationsEnabled: this.notificationsEnabled,
    });
  }

  private notify(): void {
    this.syncNativePushContextIfChanged();
    this.listeners.forEach((listener) => listener());
  }

  // Settings Drawer / Sidebar & Edit Owner View Visibility
  public isSettingsOpen(): boolean {
    return this.isSettingsDrawerOpen;
  }

  public setSettingsOpen(open: boolean): void {
    this.isSettingsDrawerOpen = open;
    this.notify();
  }

  public isEditOwnerModalVisible(): boolean {
    return this.isEditOwnerModalOpen;
  }

  public setEditOwnerModalVisible(open: boolean): void {
    this.isEditOwnerModalOpen = open;
    this.notify();
  }

  // Notifications Center & Preferences
  public isNotificationsOpen(): boolean {
    return this.isNotificationsModalOpen;
  }

  public setNotificationsOpen(open: boolean): void {
    this.isNotificationsModalOpen = open;
    this.notify();
  }

  public getNotificationsEnabled(): boolean {
    return this.notificationsEnabled;
  }

  public getPermissionModalState(): {
    kind: PermissionModalKind;
    phase: PermissionModalPhase;
    feedbackMessage?: string;
  } | null {
    return this.permissionModalState ? { ...this.permissionModalState } : null;
  }

  public getManagedPermissionStatus(permission: ManagedPermissionId): MeowPermissionStatus {
    return getStoredPermissionRecord(permission).status;
  }

  public canRunNativeMicPreflight(): boolean {
    return Boolean(getNativePermissionsPlugin());
  }

  public scheduleStartupPermissionsIfEligible(): void {
    if (
      this.isReviewOrPreviewMode() ||
      !this.canPersistLocalStorage() ||
      this.startupPermissionsInFlight ||
      this.startupPermissionsTimer !== null ||
      hasCompletedStartupPermissionsSequence() ||
      (this.onboardingStep !== 'welcome' && this.onboardingStep !== 'completed')
    ) {
      return;
    }

    this.startupPermissionsTimer = setTimeout(() => {
      this.startupPermissionsTimer = null;
      void this.runStartupPermissionsSequenceNow();
    }, 350);
  }

  public async runStartupPermissionsSequenceNow(): Promise<{
    ran: boolean;
    microphone?: PermissionRequestOutcome;
    notifications?: PermissionRequestOutcome;
  }> {
    if (
      this.isReviewOrPreviewMode() ||
      !this.canPersistLocalStorage() ||
      this.startupPermissionsInFlight ||
      hasCompletedStartupPermissionsSequence()
    ) {
      return { ran: false };
    }

    this.startupPermissionsInFlight = true;
    try {
      const result = await runStartupPermissionsSequenceIfNeeded();
      if (result.ran && result.notifications?.granted && this.notificationsEnabled) {
        const activeUid = this.supabaseAuthUserId || this.user.id;
        if (activeUid && this.canSyncToSupabase()) {
          void this.registerAndroidPushForUser({
            userId: activeUid,
            notificationsEnabled: true,
            promptIfNeeded: false,
          });
        }
      }
      if (result.ran) {
        this.notify();
      }
      return result;
    } finally {
      this.startupPermissionsInFlight = false;
    }
  }

  public async triggerNotificationPermissionFlow(): Promise<{
    granted: boolean;
    status: MeowPermissionStatus;
    permanentlyDenied: boolean;
  }> {
    const status = await syncPermissionStatusFromOs('notifications');
    if (status === 'granted') {
      const activeUid = this.supabaseAuthUserId || this.user.id;
      if (activeUid && this.canSyncToSupabase()) {
        void this.registerAndroidPushForUser({
          userId: activeUid,
          notificationsEnabled: true,
          promptIfNeeded: false,
        });
      }
      if (this.permissionModalState?.kind === 'notifications') {
        this.permissionModalState = null;
        this.notify();
      }
      return { granted: true, status: 'granted', permanentlyDenied: false };
    }

    if (status === 'permanently-denied') {
      this.permissionModalState = { kind: 'notifications', phase: 'permanently-denied' };
      this.notify();
      return { granted: false, status: 'permanently-denied', permanentlyDenied: true };
    }

    // Request directly from Android / Browser OS (never via an internal substitute button)
    const outcome = await requestNotificationPermissionWithPolicy();
    if (outcome.granted) {
      const activeUid = this.supabaseAuthUserId || this.user.id;
      if (activeUid && this.canSyncToSupabase()) {
        void this.registerAndroidPushForUser({
          userId: activeUid,
          notificationsEnabled: true,
          promptIfNeeded: false,
        });
      }
      if (this.permissionModalState?.kind === 'notifications') {
        this.permissionModalState = null;
      }
      this.pushActionFeedback('تم تفعيل الإشعارات بنجاح 🔔', 'success');
      this.notify();
      return { granted: true, status: 'granted', permanentlyDenied: false };
    }

    if (outcome.permanentlyDenied) {
      this.permissionModalState = {
        kind: 'notifications',
        phase: 'permanently-denied',
      };
      this.notify();
    } else {
      this.pushActionFeedback(
        'تم رفض إذن الإشعارات. تقدر تعيد المحاولة من أيقونة الإشعارات في أي وقت.',
        'info'
      );
      this.notify();
    }
    return {
      granted: false,
      status: outcome.status,
      permanentlyDenied: outcome.permanentlyDenied,
    };
  }

  public async requestMicrophonePermissionBeforeRecord(): Promise<{
    granted: boolean;
    status: MeowPermissionStatus;
    permanentlyDenied: boolean;
    requiresBrowserGetUserMedia: boolean;
  }> {
    const status = await syncPermissionStatusFromOs('microphone');
    if (status === 'permanently-denied') {
      this.permissionModalState = {
        kind: 'microphone',
        phase: 'permanently-denied',
      };
      this.notify();
      return {
        granted: false,
        status: 'permanently-denied',
        permanentlyDenied: true,
        requiresBrowserGetUserMedia: false,
      };
    }

    if (status === 'granted') {
      return {
        granted: true,
        status: 'granted',
        permanentlyDenied: false,
        requiresBrowserGetUserMedia: true,
      };
    }

    const nativePerms = getNativePermissionsPlugin();
    if (nativePerms) {
      const outcome = await requestMicrophonePermissionWithPolicy();
      if (outcome.granted) {
        if (this.permissionModalState?.kind === 'microphone') {
          this.permissionModalState = null;
        }
        this.notify();
        return {
          granted: true,
          status: 'granted',
          permanentlyDenied: false,
          requiresBrowserGetUserMedia: true,
        };
      }
      if (outcome.permanentlyDenied) {
        this.permissionModalState = {
          kind: 'microphone',
          phase: 'permanently-denied',
        };
      }
      this.notify();
      return {
        granted: false,
        status: outcome.status,
        permanentlyDenied: outcome.permanentlyDenied,
        requiresBrowserGetUserMedia: false,
      };
    }

    // Non-native Web browser: caller requests getUserMedia directly on click
    return {
      granted: false,
      status,
      permanentlyDenied: false,
      requiresBrowserGetUserMedia: true,
    };
  }

  public async recordMicrophoneGranted(): Promise<void> {
    await recordMicrophonePermissionSuccess();
    if (this.permissionModalState?.kind === 'microphone') {
      this.permissionModalState = null;
      this.notify();
    }
  }

  public async handleMicrophoneDenied(options?: {
    elapsedMs?: number;
  }): Promise<PermissionRequestOutcome> {
    const outcome = await handleMicrophonePermissionDenied({
      elapsedMs: options?.elapsedMs,
    });
    if (outcome.permanentlyDenied) {
      this.permissionModalState = {
        kind: 'microphone',
        phase: 'permanently-denied',
      };
      this.notify();
    } else if (this.permissionModalState?.kind === 'microphone') {
      this.permissionModalState = null;
      this.notify();
    }
    return outcome;
  }

  public async verifyPermissionModalAfterSettings(): Promise<void> {
    if (!this.permissionModalState) return;
    const { kind } = this.permissionModalState;

    if (kind === 'notifications') {
      const hasNativeRecheck = Boolean(getNativePermissionsPlugin()?.recheckAfterSettings);
      const outcome = await recheckPermissionAfterSettingsWithPolicy('notifications');
      if (outcome.granted) {
        this.permissionModalState = null;
        const activeUid = this.supabaseAuthUserId || this.user.id;
        if (activeUid && this.canSyncToSupabase()) {
          void this.registerAndroidPushForUser({
            userId: activeUid,
            notificationsEnabled: true,
            promptIfNeeded: false,
          });
        }
        this.pushActionFeedback('تم تفعيل الإشعارات بنجاح 🔔', 'success');
        this.notify();
        return;
      }
      if (outcome.canRetry) {
        this.permissionModalState = null;
        if (hasNativeRecheck) {
          this.pushActionFeedback(
            'تمت إتاحة طلب إذن الإشعارات مرة أخرى. تقدر تفعّله من أيقونة الإشعارات.',
            'info'
          );
          this.notify();
        } else {
          this.notify();
          await this.triggerNotificationPermissionFlow();
        }
        return;
      }
      this.permissionModalState = {
        kind: 'notifications',
        phase: 'permanently-denied',
        feedbackMessage:
          'لسه الإشعارات مقفولة من إعدادات الهاتف. فعّلها من الإعدادات ← التطبيقات ← Meow ← الإشعارات ثم جرب تاني.',
      };
      this.notify();
      return;
    }

    if (kind === 'microphone') {
      const nativePlugin = getNativePermissionsPlugin();
      const hasNativeRecheck = Boolean(nativePlugin?.recheckAfterSettings);
      const outcome = nativePlugin
        ? await recheckPermissionAfterSettingsWithPolicy('microphone')
        : await verifyMicrophoneAfterSettings();
      if (outcome.granted) {
        this.permissionModalState = null;
        this.pushActionFeedback('تم تفعيل الميكروفون! تقدر تسجّل رسالتك الصوتية دلوقتي 🎙️', 'success');
        this.notify();
        return;
      }
      if (outcome.canRetry && nativePlugin) {
        this.permissionModalState = null;
        if (hasNativeRecheck) {
          this.pushActionFeedback(
            'تمت إتاحة طلب الميكروفون. اضغط على زر الميكروفون عند الرغبة في التسجيل.',
            'info'
          );
          this.notify();
        } else {
          this.notify();
          await this.requestMicrophonePermissionBeforeRecord();
        }
        return;
      }
      this.permissionModalState = {
        kind: 'microphone',
        phase: 'permanently-denied',
        feedbackMessage:
          'لسه إذن الميكروفون مقفول في إعدادات الهاتف. فعّله من الإعدادات ← التطبيقات ← Meow ← الأذونات ثم اضغط «تحققتُ بعد التفعيل».',
      };
      this.notify();
    }
  }

  public dismissPermissionModal(): void {
    if (!this.permissionModalState) return;
    this.permissionModalState = null;
    this.notify();
  }

  public async syncPermissionsOnAppResume(): Promise<void> {
    const synced = await refreshAllPermissionsFromOs();
    let updated = false;

    if (
      synced.notifications === 'granted' &&
      this.notificationsEnabled &&
      this.supabaseAuthUserId &&
      this.canSyncToSupabase()
    ) {
      void this.registerAndroidPushForUser({
        userId: this.supabaseAuthUserId,
        notificationsEnabled: true,
        promptIfNeeded: false,
      });
    }

    if (this.permissionModalState?.kind === 'notifications' && synced.notifications === 'granted') {
      this.permissionModalState = null;
      this.pushActionFeedback('تم تفعيل الإشعارات بنجاح 🔔', 'success');
      updated = true;
    } else if (this.permissionModalState?.kind === 'microphone' && synced.microphone === 'granted') {
      this.permissionModalState = null;
      this.pushActionFeedback('تم تفعيل الميكروفون! تقدر تسجّل رسالتك الصوتية دلوقتي 🎙️', 'success');
      updated = true;
    }

    if (updated) {
      this.notify();
    }
  }

  public async requestDeviceNotificationPermission(): Promise<{
    granted: boolean;
    denied: boolean;
    canRetry?: boolean;
    isNativeAndroid: boolean;
  }> {
    let isNative = false;
    try {
      isNative = Capacitor.isNativePlatform();
    } catch {
      isNative = false;
    }

    const res = await this.triggerNotificationPermissionFlow();
    if (res.granted && isNative) {
      const activeUid = this.supabaseAuthUserId || this.user.id;
      await this.registerAndroidPushForUser({
        userId: activeUid,
        notificationsEnabled: this.notificationsEnabled,
        promptIfNeeded: false,
      });
    }
    return {
      granted: res.granted,
      denied: res.permanentlyDenied,
      canRetry: res.status === 'prompt-with-rationale' || res.status === 'prompt',
      isNativeAndroid: isNative,
    };
  }

  public setNotificationsEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    this.notificationsEnabled = next;
    this.user.notificationsEnabled = next;
    if (this.canPersistLocalStorage() && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      localStorage.setItem('meow_notifications_enabled', next ? 'true' : 'false');
    }
    if (next && this.canSyncRemotely()) {
      void this.triggerNotificationPermissionFlow();
    } else if (!next && this.canSyncToSupabase()) {
      const activeUid = this.supabaseAuthUserId || this.user.id;
      if (activeUid) {
        void deactivatePushTokenInSupabase({
          userId: activeUid,
          token: getCachedAndroidPushToken(),
        });
      }
    }
    if (this.canSyncToSupabase()) {
      void this.persistSupabasePreferences({ notificationsEnabled: next });
    }
    this.notify();
  }

  public getNotifications(): AppNotification[] {
    return [...this.notifications];
  }

  public getUnreadNotificationsCount(): number {
    return this.notifications.filter((n) => !n.read).length;
  }

  public addNotification(
    input: Omit<AppNotification, 'id' | 'createdAt' | 'timestampLabel' | 'read'> & {
      id?: string;
      read?: boolean;
      timestampLabel?: string;
    }
  ): AppNotification {
    const notifId = input.id || `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const isRead = Boolean(
      input.read ||
        this.readNotificationIds.has(notifId) ||
        (input.targetRequestId && this.isRequestAlreadyHandled(input.targetRequestId) && input.type === 'contact_request')
    );
    if (isRead) {
      this.readNotificationIds.add(notifId);
      this.persistReadNotificationIds();
    }
    const notif: AppNotification = {
      id: notifId,
      type: input.type,
      title: input.title,
      body: input.body,
      read: isRead,
      celebrated: input.celebrated,
      targetTab: input.targetTab,
      targetSubTab: input.targetSubTab,
      targetRequestId: input.targetRequestId,
      targetConversationId: input.targetConversationId,
      targetPetId: input.targetPetId,
      createdAt: new Date().toISOString(),
      timestampLabel: input.timestampLabel || 'الآن',
    };
    this.notifications = [notif, ...this.notifications.filter((n) => n.id !== notif.id)].slice(0, 60);
    this.persistNotifications();
    if (this.notificationsEnabled && !notif.read && this.canSyncRemotely()) {
      void showSystemNotification(notif);
    }
    this.notify();
    return notif;
  }

  private markNotificationsReadWhere(
    predicate: (n: AppNotification) => boolean,
    silent = false
  ): boolean {
    let changed = false;
    let readIdsAdded = false;
    const supabaseMarkedIds: string[] = [];
    this.notifications.forEach((n) => {
      if (!predicate(n)) return;
      if (!this.readNotificationIds.has(n.id)) {
        this.readNotificationIds.add(n.id);
        readIdsAdded = true;
      }
      if (!n.read) {
        n.read = true;
        changed = true;
        supabaseMarkedIds.push(n.id);
      }
    });
    if (readIdsAdded) {
      this.persistReadNotificationIds();
    }
    if (supabaseMarkedIds.length > 0 && this.canSyncToSupabase()) {
      const actorId = this.supabaseAuthUserId || this.user.id;
      void markNotificationsReadInSupabase(actorId, supabaseMarkedIds);
    }
    if (changed) {
      this.persistNotifications();
      if (this.canSyncToSupabase()) {
        this.persistOfflineSnapshotForCurrentUser();
      }
      if (!silent) {
        this.notify();
      }
    }
    return changed;
  }

  public markRequestNotificationsRead(requestId: string): void {
    if (!requestId) return;
    this.markNotificationsReadWhere((n) => n.targetRequestId === requestId);
  }

  public markNotificationRead(notificationId: string): void {
    this.markNotificationsReadWhere((n) => n.id === notificationId);
  }

  public markAllNotificationsRead(opts?: { silent?: boolean }): boolean {
    if (this.blockIfSupabaseOffline()) return false;
    this.markNotificationsReadWhere(() => true, Boolean(opts?.silent));
    return true;
  }

  public dismissNotification(notificationId: string, opts?: { silent?: boolean }): boolean {
    if (!notificationId) return false;
    if (this.blockIfSupabaseOffline()) return false;
    this.dismissedNotificationIds.add(notificationId);
    this.persistDismissedNotificationIds();
    this.readNotificationIds.add(notificationId);
    this.persistReadNotificationIds();
    this.notifications = this.notifications.filter((n) => n.id !== notificationId);
    this.persistNotifications();
    if (this.canSyncToSupabase()) {
      void dismissNotificationInSupabase(this.user.id, notificationId);
      this.persistOfflineSnapshotForCurrentUser();
    }
    if (!opts?.silent) {
      this.notify();
    }
    return true;
  }

  public async refreshFeed(sourceTab?: 'mating' | 'adoption' | 'chat'): Promise<void> {
    if (this.canSyncToSupabase() && this.supabaseAuthUserId) {
      await this.hydrateSupabaseWorkspaceForUser(this.supabaseAuthUserId);
    }
    if (sourceTab === 'mating' || sourceTab === 'adoption' || !sourceTab) {
      this.recalculateAllCompatibilities();
    }
    this.reconcileNotificationsWithState(true);
    this.notify();
  }

  public openNotification(notificationId: string): void {
    const notif = this.notifications.find((n) => n.id === notificationId);
    if (!notif) return;
    this.markNotificationsReadWhere(
      (n) =>
        n.id === notificationId ||
        Boolean(notif.targetRequestId && n.targetRequestId === notif.targetRequestId) ||
        Boolean(notif.targetConversationId && n.targetConversationId === notif.targetConversationId),
      true
    );
    this.isNotificationsModalOpen = false;
    this.isSettingsDrawerOpen = false;
    this.currentTab = notif.targetTab || 'chat';

    if (notif.targetTab === 'chat') {
      if (notif.targetConversationId) {
        const conv = this.conversations.find((c) => c.id === notif.targetConversationId);
        if (conv) {
          this.chatSubTab = 'chats';
          this.setActiveConversationId(conv.id);
          return;
        }
      }
      if (notif.targetRequestId) {
        const matchedConv = this.conversations.find((c) => c.requestId === notif.targetRequestId);
        if (matchedConv && notif.type !== 'contact_request') {
          this.chatSubTab = 'chats';
          this.setActiveConversationId(matchedConv.id);
          return;
        }
        this.chatSubTab = notif.targetSubTab || 'requests';
        this.activeConversationId = null;
      } else if (notif.targetSubTab) {
        this.chatSubTab = notif.targetSubTab;
        this.activeConversationId = null;
      }
    }
    this.notify();
  }

  private reconcilePendingExternalPushTap(): void {
    const pending = this.pendingExternalPushTap;
    if (!pending) return;
    this.pendingExternalPushTap = null;

    if (pending.notificationId) {
      this.markNotificationsReadWhere(
        (n) =>
          n.id === pending.notificationId ||
          Boolean(pending.targetRequestId && n.targetRequestId === pending.targetRequestId) ||
          Boolean(pending.targetConversationId && n.targetConversationId === pending.targetConversationId),
        true
      );
    }

    if (pending.targetConversationId) {
      this.currentTab = 'chat';
      this.chatSubTab = 'chats';
      const existing = this.conversations.find((c) => c.id === pending.targetConversationId);
      if (existing) {
        existing.unreadCount = 0;
        existing.messages.forEach((m) => {
          if (!m.isFromUser && m.senderId !== 'system' && m.status !== 'read') {
            m.status = 'read';
          }
        });
        this.markNotificationsReadWhere(
          (n) =>
            n.targetConversationId === existing.id ||
            Boolean(existing.requestId && n.targetRequestId === existing.requestId),
          true
        );
        this.activeConversationId = existing.id;
        this.triggerMatingCelebrationIfNeeded(existing);
        if (this.canSyncToSupabase() && !this.isNetworkCurrentlyOffline()) {
          void markConversationReadInSupabase(existing.id);
        }
      }
    } else if (pending.targetRequestId) {
      this.markNotificationsReadWhere(
        (n) => n.targetRequestId === pending.targetRequestId,
        true
      );
      this.currentTab = 'chat';
      this.chatSubTab = 'requests';
      this.activeConversationId = null;
    }
  }

  public handleExternalPushTap(payload: PushNotificationTapPayload): void {
    this.isNotificationsModalOpen = false;
    this.isSettingsDrawerOpen = false;
    this.isContactViewOpen = false;

    if (payload.notificationId && this.notifications.some((n) => n.id === payload.notificationId)) {
      this.pendingExternalPushTap = null;
      this.openNotification(payload.notificationId);
      return;
    }

    if (payload.targetConversationId) {
      this.currentTab = 'chat';
      this.chatSubTab = 'chats';
      const existing = this.conversations.find((c) => c.id === payload.targetConversationId);
      if (existing && !payload.notificationId) {
        this.pendingExternalPushTap = null;
        this.setActiveConversationId(existing.id);
        return;
      }
      if (existing && payload.notificationId) {
        // Conversation is present locally, keep notificationId queued until hydrated notifications list arrives
        this.pendingExternalPushTap = payload;
        this.setActiveConversationId(existing.id);
      } else {
        this.pendingExternalPushTap = payload;
        this.activeConversationId = payload.targetConversationId;
        this.notify();
      }
      if (this.supabaseAuthUserId && this.canSyncToSupabase()) {
        void this.hydrateSupabaseWorkspaceForUser(this.supabaseAuthUserId);
      }
      return;
    }

    if (payload.targetRequestId || payload.targetSubTab === 'requests') {
      if (payload.notificationId || payload.targetRequestId) {
        this.pendingExternalPushTap = payload;
      }
      this.currentTab = 'chat';
      this.chatSubTab = 'requests';
      this.activeConversationId = null;
      if (this.supabaseAuthUserId && this.canSyncToSupabase()) {
        void this.hydrateSupabaseWorkspaceForUser(this.supabaseAuthUserId);
      }
      this.notify();
      return;
    }

    if (payload.targetTab === 'chat') {
      if (payload.notificationId) {
        this.pendingExternalPushTap = payload;
      }
      this.currentTab = 'chat';
      this.chatSubTab = payload.targetSubTab || 'chats';
      this.notify();
    }
  }

  public getChatSubTab(): 'chats' | 'requests' {
    return this.chatSubTab;
  }

  public setChatSubTab(subTab: 'chats' | 'requests', opts?: { silent?: boolean }): void {
    this.chatSubTab = subTab;
    if (subTab === 'requests') {
      this.markNotificationsReadWhere(
        (n) => n.type === 'contact_request' || n.targetSubTab === 'requests',
        true
      );
    }
    if (!opts?.silent) {
      this.notify();
    }
  }

  public getUnreadChatMessagesCount(): number {
    return this.getConversations().reduce((sum, c) => sum + (c.unreadCount || 0), 0);
  }

  // Dark Mode removed - safe no-ops
  public isDark(): boolean {
    return false;
  }

  public toggleDarkMode(): void {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.remove('dark');
    }
  }

  // Onboarding
  public isPreviewOnboardingMode(): boolean {
    return this.isOnboardingPreviewSession;
  }

  public getNewTabPreviewUrl(step: OnboardingStep = 'splash'): string {
    if (typeof window === 'undefined') return '/?preview=onboarding';
    const url = new URL(window.location.href);
    url.search = step === 'splash' ? '?preview=onboarding' : `?preview=onboarding&step=${step}`;
    url.hash = '';
    return url.toString();
  }

  public getOnboardingStep(): OnboardingStep {
    return this.onboardingStep;
  }

  public isTermsAccepted(): boolean {
    return this.termsAcceptedInOnboarding;
  }

  public setTermsAccepted(accepted: boolean, silent = false): void {
    this.termsAcceptedInOnboarding = Boolean(accepted);
    if (!silent) {
      this.notify();
    }
  }

  public getAuthenticatedGoogleAccount(): GoogleAuthAccount | null {
    return this.authenticatedGoogleAccount;
  }

  public isOwnerDetailsCompleted(): boolean {
    return this.ownerDetailsCompleted;
  }

  public completeGoogleAuthentication(
    account: GoogleAuthAccount,
    mode: 'signup' | 'login'
  ): boolean {
    if (!this.termsAcceptedInOnboarding || !account?.uid) {
      return false;
    }

    this.authenticatedGoogleAccount = account;
    if (account.email) {
      this.user.email = account.email;
    }
    if (account.photoURL) {
      this.user.avatar = account.photoURL;
    }

    if (mode === 'login') {
      if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
        try {
          const raw = localStorage.getItem('meow_accounts_v1');
          const accounts = raw ? (JSON.parse(raw) as Record<string, Partial<UserProfile>>) : {};
          const existing = accounts[account.uid] || (account.email ? accounts[account.email] : undefined);
          if (existing) {
            if (existing.name) this.user.name = existing.name;
            if (existing.city) this.user.city = existing.city;
            if (existing.governorate) this.user.governorate = existing.governorate;
            if (existing.markaz) this.user.markaz = existing.markaz;
            if (existing.village) this.user.village = existing.village;
            if (existing.governorateId) this.user.governorateId = existing.governorateId;
            if (existing.markazId) this.user.markazId = existing.markazId;
            if (existing.cityId) this.user.cityId = existing.cityId;
            if (existing.villageId) this.user.villageId = existing.villageId;
            if (existing.locationId) this.user.locationId = existing.locationId;
            if (existing.phone) this.user.phone = existing.phone;
            if (existing.gender === 'male' || existing.gender === 'female') {
              this.user.gender = existing.gender;
            }
            const restoredShowPhone = Boolean(existing.showPhoneInProfile);
            this.user.showPhoneInProfile = restoredShowPhone;
            this.user.privacyMode = restoredShowPhone ? 'public' : 'private';
            this.user.showPhoneOnlyAfterApproval = restoredShowPhone;
            localStorage.setItem('meow_show_phone_in_profile', restoredShowPhone ? 'true' : 'false');
          }
        } catch {
          // Ignore storage parse error
        }
      }
      this.persistOwnerProfileToLocalStorage();
      this.ownerDetailsCompleted = true;
      this.onboardingStep = 'completed';
      if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
        localStorage.setItem('meow_onboarding_done', 'true');
      }
      this.notify();
      return true;
    }

    this.onboardingStep = 'owner_details';
    this.notify();
    return true;
  }

  private buildResolvedOwnerSnapshot(
    baseProfile: UserProfile,
    name: string,
    cityOrLoc: string,
    phone: string,
    gender?: 'male' | 'female',
    governorate?: string,
    extraLoc?: {
      governorateId?: string;
      markazId?: string;
      cityId?: string;
      villageId?: string;
      markaz?: string;
      village?: string;
    }
  ): {
    profile: UserProfile;
    resolvedGov: string;
    resolvedMarkaz: string;
    resolvedCity: string;
    resolvedVillage: string;
  } {
    const lineage = resolveLocationLineage({
      governorateId: extraLoc?.governorateId,
      markazId: extraLoc?.markazId,
      cityId: extraLoc?.cityId,
      villageId: extraLoc?.villageId,
      governorate: governorate ?? baseProfile.governorate,
      markaz: extraLoc?.markaz,
      city: cityOrLoc,
      village: extraLoc?.village,
    });
    const resolvedGov = lineage.governorate?.name || governorate || baseProfile.governorate || '';
    const resolvedMarkaz = lineage.markaz?.name || extraLoc?.markaz || '';
    const resolvedCity = lineage.city?.name || cityOrLoc;
    const resolvedVillage = lineage.village?.name || extraLoc?.village || '';
    const resolvedCoords = lineage.deepest
      ? { lat: lineage.deepest.lat, lng: lineage.deepest.lng }
      : resolveLocationCoordinates({ governorate: resolvedGov, city: resolvedCity });

    const nextProfile: UserProfile = {
      ...baseProfile,
      name,
      city: resolvedCity,
      ...(resolvedGov ? { governorate: resolvedGov } : {}),
      markaz: resolvedMarkaz || undefined,
      village: resolvedVillage || undefined,
      governorateId: lineage.governorate?.id || extraLoc?.governorateId || baseProfile.governorateId,
      markazId: lineage.markaz?.id || extraLoc?.markazId,
      cityId: lineage.city?.id || extraLoc?.cityId,
      villageId: lineage.village?.id || extraLoc?.villageId,
      locationId: lineage.deepest?.id || baseProfile.locationId,
      lat: resolvedCoords ? resolvedCoords.lat : baseProfile.lat,
      lng: resolvedCoords ? resolvedCoords.lng : baseProfile.lng,
      phone,
      ...(gender === 'male' || gender === 'female' ? { gender } : {}),
    };

    return {
      profile: nextProfile,
      resolvedGov,
      resolvedMarkaz,
      resolvedCity,
      resolvedVillage,
    };
  }

  public setOwnerDetailsCompleted(
    name: string,
    cityOrLoc: string,
    phone: string,
    gender: 'male' | 'female',
    governorate: string,
    extraLoc?: {
      governorateId?: string;
      markazId?: string;
      cityId?: string;
      villageId?: string;
      markaz?: string;
      village?: string;
    }
  ): void {
    const resolved = this.buildResolvedOwnerSnapshot(
      this.user,
      name,
      cityOrLoc,
      phone,
      gender,
      governorate,
      extraLoc
    );
    this.user = resolved.profile;
    this.ownerDetailsCompleted = true;
    this.persistOwnerProfileToLocalStorage();

    // Update user's existing owned pets contact & geo metadata
    this.userPets.forEach((p) => {
      p.ownerName = name;
      p.ownerPhone = phone;
      if (gender) {
        p.area = resolved.resolvedVillage || resolved.resolvedCity;
        p.city = resolved.resolvedCity;
        p.governorate = resolved.resolvedGov;
        p.markaz = resolved.resolvedMarkaz || undefined;
        p.village = resolved.resolvedVillage || undefined;
        p.governorateId = this.user.governorateId;
        p.markazId = this.user.markazId;
        p.cityId = this.user.cityId;
        p.villageId = this.user.villageId;
        p.locationId = this.user.locationId;
        p.lat = this.user.lat;
        p.lng = this.user.lng;
      }
    });

    this.recalculateAllCompatibilities();
    this.onboardingStep = 'has_pet';
    if (this.canSyncToSupabase()) {
      void this.persistSupabaseAccountBundle({
        adviceDismissed: this.isAdviceDismissed,
        onboardingDone: false,
      });
    }
    this.notify();
  }

  public async saveOwnerDetailsAndAdvance(
    name: string,
    cityOrLoc: string,
    phone: string,
    gender: 'male' | 'female',
    governorate: string,
    extraLoc?: {
      governorateId?: string;
      markazId?: string;
      cityId?: string;
      villageId?: string;
      markaz?: string;
      village?: string;
    }
  ): Promise<{ success: boolean; errorMessage?: string }> {
    if (!this.canSyncRemotely() || !isSupabaseConfigured()) {
      this.setOwnerDetailsCompleted(name, cityOrLoc, phone, gender, governorate, extraLoc);
      return { success: true };
    }

    if (!this.isSupabaseAuthenticated() || !this.supabaseAuthUserId) {
      return {
        success: false,
        errorMessage: 'سجّل دخولك بحساب متأكد الأول قبل ما تحفظ بيانات المالك.',
      };
    }

    if (this.isOfflineState || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      return {
        success: false,
        errorMessage: 'لا يوجد اتصال بالإنترنت',
      };
    }

    const baseSnapshot = this.getPersistableSupabaseUserProfile();
    const resolved = this.buildResolvedOwnerSnapshot(
      baseSnapshot,
      name,
      cityOrLoc,
      phone,
      gender,
      governorate,
      extraLoc
    );

    const writeRes = await this.enqueueSupabaseAccountWrite(async (expectedVersion) => {
      const res = await saveSupabaseUserAccountBundle(resolved.profile, {
        adviceDismissed: this.isAdviceDismissed,
        onboardingDone: false,
      });
      if (expectedVersion !== this.activeSupabaseAuthVersion) return res;
      if (res.success && res.bundle) {
        this.supabaseAccountBundle = res.bundle;
        this.supabaseAuthError = null;
      } else if (!res.success && res.errorMessage && !isNetworkOrOfflineError(res.errorMessage)) {
        this.supabaseAuthError = res.errorMessage;
      }
      return res;
    });

    if (!writeRes || !writeRes.success) {
      const isOfflineErr = isNetworkOrOfflineError(writeRes?.errorMessage);
      const wasOffline = this.isOfflineState;
      if (isOfflineErr) {
        this.isOfflineState = true;
      }
      if (isOfflineErr && !wasOffline) {
        this.notify();
      }
      return {
        success: false,
        errorMessage: isOfflineErr
          ? 'مفيش اتصال بالإنترنت. احتفظنا ببياناتك ومش هتضيع، جرب تاني لما النت يرجع.'
          : writeRes?.errorMessage ||
            'ماقدرناش نحفظ بيانات المالك في قاعدة البيانات. جرب تاني.',
      };
    }

    const hydratedProfile = writeRes.bundle?.profile;
    this.user = {
      ...(hydratedProfile || resolved.profile),
      governorate: hydratedProfile?.governorate || resolved.profile.governorate,
      markaz: hydratedProfile?.markaz || resolved.profile.markaz,
      village: hydratedProfile?.village || resolved.profile.village,
      governorateId: hydratedProfile?.governorateId || resolved.profile.governorateId,
      markazId: hydratedProfile?.markazId || resolved.profile.markazId,
      cityId: hydratedProfile?.cityId || resolved.profile.cityId,
      villageId: hydratedProfile?.villageId || resolved.profile.villageId,
      locationId: hydratedProfile?.locationId || resolved.profile.locationId,
      lat: hydratedProfile?.lat ?? resolved.profile.lat,
      lng: hydratedProfile?.lng ?? resolved.profile.lng,
      avatar:
        this.rawSupabaseAvatarUrl ||
        hydratedProfile?.avatar ||
        this.user.avatar ||
        DEFAULT_USER_AVATAR_FALLBACK,
    };
    this.ownerDetailsCompleted = true;
    this.persistOwnerProfileToLocalStorage();
    this.syncOwnedPetsMetadataWithUser(this.user.id);
    this.userPets.forEach((p) => {
      p.area = resolved.resolvedVillage || resolved.resolvedCity;
      p.city = resolved.resolvedCity;
      p.governorate = resolved.resolvedGov;
      p.markaz = resolved.resolvedMarkaz || undefined;
      p.village = resolved.resolvedVillage || undefined;
      p.governorateId = this.user.governorateId;
      p.markazId = this.user.markazId;
      p.cityId = this.user.cityId;
      p.villageId = this.user.villageId;
      p.locationId = this.user.locationId;
      p.lat = this.user.lat;
      p.lng = this.user.lng;
    });
    this.recalculateAllCompatibilities();
    this.onboardingStep = 'has_pet';
    this.persistOfflineSnapshotForCurrentUser();
    this.notify();
    return { success: true };
  }

  public async completeOnboardingWithSupabase(): Promise<{
    success: boolean;
    errorMessage?: string;
  }> {
    if (!this.canSyncRemotely() || !isSupabaseConfigured()) {
      this.setOnboardingStep('completed');
      return { success: true };
    }

    if (!this.isSupabaseAuthenticated() || !this.supabaseAuthUserId) {
      return {
        success: false,
        errorMessage: 'سجّل دخولك الأول قبل ما تكمل التسجيل.',
      };
    }

    if (!this.ownerDetailsCompleted) {
      return {
        success: false,
        errorMessage: 'كمّل واحفظ بيانات المالك الأول قبل ما تكمل.',
      };
    }

    const res = await this.persistSupabasePreferences({ onboardingDone: true });
    if (!res || !res.success) {
      return {
        success: false,
        errorMessage:
          res?.errorMessage ||
          'ماقدرناش نأكد إتمام التسجيل في قاعدة البيانات. جرب تاني.',
      };
    }

    this.onboardingStep = 'completed';
    if (this.supabaseAccountBundle) {
      this.supabaseAccountBundle = {
        ...this.supabaseAccountBundle,
        onboardingDone: true,
      };
    }
    if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
      localStorage.setItem('meow_onboarding_done', 'true');
    }
    this.persistOfflineSnapshotForCurrentUser();
    if (this.supabaseAuthUserId) {
      void this.hydrateSupabaseWorkspaceForUser(this.supabaseAuthUserId);
      this.ensureWorkspaceRealtime(this.supabaseAuthUserId);
      if (this.notificationsEnabled && this.canSyncToSupabase()) {
        void this.registerAndroidPushForUser({
          userId: this.supabaseAuthUserId,
          notificationsEnabled: true,
          promptIfNeeded: false,
        });
      }
    }
    this.scheduleStartupPermissionsIfEligible();
    this.notify();
    return { success: true };
  }

  private clearSplashTimers(): void {
    if (this.splashMinTimer) {
      clearTimeout(this.splashMinTimer);
      this.splashMinTimer = null;
    }
    if (this.splashMaxTimer) {
      clearTimeout(this.splashMaxTimer);
      this.splashMaxTimer = null;
    }
  }

  public resetSplashState(): void {
    this.clearSplashTimers();
    this.onboardingStep = 'splash';
    this.splashStartedAt = Date.now();
    this.splashViewMounted = false;
    this.splashTransitionLocked = false;
    this.splashLoadingDelayed = false;
    this.splashAnimationPending = false;
    this.deferredSplashTargetStep = null;
    if (!this.isOnboardingPreviewSession) {
      this.scheduleSplashAutoTransition();
    }
  }

  public markSplashViewMounted(): void {
    if (
      this.splashViewMounted ||
      this.isOnboardingPreviewSession ||
      this.onboardingStep !== 'splash' ||
      this.splashTransitionLocked
    ) {
      return;
    }
    this.splashViewMounted = true;
    this.splashStartedAt = Date.now();
    this.clearSplashTimers();
    this.scheduleSplashAutoTransition();
  }

  private computeDefaultSplashTarget(): OnboardingStep {
    if (this.isInternalReviewMode()) return 'completed';
    if (this.isSupabasePasswordRecoveryState) return 'auth_method';
    if (this.deferredSplashTargetStep && this.deferredSplashTargetStep !== 'splash') {
      return this.deferredSplashTargetStep;
    }
    if (this.isRemoteSupabaseSessionActive()) {
      return this.ownerDetailsCompleted ? 'completed' : 'owner_details';
    }
    if (
      this.canPersistLocalStorage() &&
      !isSupabaseConfigured() &&
      typeof localStorage !== 'undefined' &&
      localStorage.getItem('meow_onboarding_done') === 'true'
    ) {
      return 'completed';
    }
    return 'welcome';
  }

  private deferOrSetOnboardingStep(target: OnboardingStep): void {
    if (this.onboardingStep === 'splash' && this.canRunSplashTransition()) {
      this.deferredSplashTargetStep = target;
      this.tryFinalizeSplashTransition();
      return;
    }
    this.onboardingStep = target;
  }

  private completeSplashTransition(): void {
    if (
      this.splashTransitionLocked ||
      this.onboardingStep !== 'splash' ||
      !this.canRunSplashTransition()
    ) {
      return;
    }
    this.splashTransitionLocked = true;
    this.clearSplashTimers();
    this.splashLoadingDelayed = false;
    this.splashAnimationPending = false;
    this.pendingSplashAdvance = false;
    this.onboardingStep = this.computeDefaultSplashTarget();
    this.notify();
  }

  public setSplashAnimationPending(pending: boolean): void {
    if (this.splashAnimationPending === pending) return;
    this.splashAnimationPending = pending;
    if (!pending) {
      this.tryFinalizeSplashTransition();
    }
  }

  public isSplashAnimationPending(): boolean {
    return this.splashAnimationPending && this.onboardingStep === 'splash';
  }

  private tryFinalizeSplashTransition(): void {
    if (
      this.splashTransitionLocked ||
      this.onboardingStep !== 'splash' ||
      !this.canRunSplashTransition()
    ) {
      return;
    }
    const elapsed = Date.now() - this.splashStartedAt;
    const authReady = this.isSupabaseAuthReady && !this.isSupabaseProfileLoading;
    const fixturesReady = !this.isInternalReviewMode() || this.previewFixturesLoaded;
    if (
      elapsed >= SPLASH_MIN_DURATION_MS &&
      authReady &&
      fixturesReady &&
      !this.splashAnimationPending
    ) {
      this.completeSplashTransition();
    }
  }

  public isSplashLoadingDelayed(): boolean {
    return this.splashLoadingDelayed && this.onboardingStep === 'splash';
  }

  public getSplashMinDurationMs(): number {
    return SPLASH_MIN_DURATION_MS;
  }

  public scheduleSplashAutoTransition(): void {
    if (
      !this.canRunSplashTransition() ||
      this.onboardingStep !== 'splash' ||
      this.splashTransitionLocked ||
      this.splashMinTimer !== null
    ) {
      return;
    }

    const elapsed = Date.now() - this.splashStartedAt;
    const minRemaining = Math.max(0, SPLASH_MIN_DURATION_MS - elapsed);
    const maxRemaining = Math.max(minRemaining + 500, SPLASH_MAX_WAIT_MS - elapsed);

    this.splashMinTimer = setTimeout(() => {
      this.splashMinTimer = null;
      if (
        this.splashTransitionLocked ||
        this.onboardingStep !== 'splash' ||
        !this.canRunSplashTransition()
      ) {
        return;
      }
      const fixturesReady = !this.isInternalReviewMode() || this.previewFixturesLoaded;
      if (
        this.isSupabaseAuthReady &&
        !this.isSupabaseProfileLoading &&
        fixturesReady &&
        !this.splashAnimationPending
      ) {
        this.completeSplashTransition();
      } else if (!this.isSupabaseAuthReady || this.isSupabaseProfileLoading) {
        this.splashLoadingDelayed = true;
        this.notify();
      }
    }, minRemaining);

    this.splashMaxTimer = setTimeout(() => {
      this.splashMaxTimer = null;
      if (
        this.splashTransitionLocked ||
        this.onboardingStep !== 'splash' ||
        !this.canRunSplashTransition()
      ) {
        return;
      }
      this.splashAnimationPending = false;
      this.previewFixturesLoaded = true;
      this.isSupabaseAuthReady = true;
      this.isSupabaseProfileLoading = false;
      this.completeSplashTransition();
    }, maxRemaining);
  }

  public setOnboardingStep(step: OnboardingStep): void {
    if (this.isReviewOrPreviewMode()) {
      return;
    }
    if (
      step !== 'splash' &&
      this.onboardingStep === 'splash' &&
      !this.isOnboardingPreviewSession
    ) {
      const elapsed = Date.now() - this.splashStartedAt;
      if (
        elapsed < SPLASH_MIN_DURATION_MS ||
        this.splashAnimationPending ||
        (isSupabaseConfigured() && (!this.isSupabaseAuthReady || this.isSupabaseProfileLoading))
      ) {
        this.deferredSplashTargetStep = step;
        this.pendingSplashAdvance = true;
        this.scheduleSplashAutoTransition();
        return;
      }
    }

    if (
      this.isSupabasePasswordRecoveryState &&
      !this.isOnboardingPreviewSession &&
      step !== 'auth_method' &&
      step !== 'welcome' &&
      step !== 'splash'
    ) {
      return;
    }

    const order: OnboardingStep[] = [
      'splash',
      'welcome',
      'auth_method',
      'owner_details',
      'has_pet',
      'pet_details',
      'completed',
    ];
    const currentIdx = order.indexOf(this.onboardingStep);
    const targetIdx = order.indexOf(step);
    const hasAuthIdentity = Boolean(
      this.authenticatedGoogleAccount || this.supabaseAuthUserId
    );

    // Enforce forward prerequisites so required onboarding steps cannot be skipped
    if (targetIdx > currentIdx) {
      if (step === 'owner_details') {
        if (!this.termsAcceptedInOnboarding || !hasAuthIdentity) {
          return;
        }
      } else if (step === 'has_pet' || step === 'pet_details') {
        if (!this.ownerDetailsCompleted) {
          return;
        }
      } else if (step === 'completed') {
        const hasValidAuth = Boolean(this.termsAcceptedInOnboarding && hasAuthIdentity);
        if (!hasValidAuth || !this.ownerDetailsCompleted) {
          return;
        }
      }
    }

    if ((step === 'splash' || step === 'auth_method') && this.onboardingStep !== step) {
      this.termsAcceptedInOnboarding = false;
    }
    this.onboardingStep = step;
    if (step !== 'splash') {
      this.clearSplashTimers();
      this.splashTransitionLocked = true;
      this.splashLoadingDelayed = false;
      this.splashAnimationPending = false;
    }
    if (step === 'completed' && this.canPersistLocalStorage()) {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('meow_onboarding_done', 'true');
      }
      if (this.canSyncToSupabase()) {
        void this.persistSupabasePreferences({ onboardingDone: true });
      }
    }
    if (step === 'welcome' || step === 'completed') {
      this.scheduleStartupPermissionsIfEligible();
    }
    this.notify();
  }

  public restartOnboarding(): void {
    if (this.isReviewOrPreviewMode()) {
      this.exitAppPreviewMode();
      return;
    }
    if (this.canSyncToSupabase()) {
      void this.signOutSupabaseAccount();
      return;
    }
    this.authenticatedGoogleAccount = null;
    this.termsAcceptedInOnboarding = false;
    this.ownerDetailsCompleted = false;
    if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
      localStorage.removeItem('meow_onboarding_done');
    }
    this.resetSplashState();
    this.notify();
  }

  // OTA & APK Release Update Actions
  public getUpdateState(): {
    result: UpdateCheckResult;
    isChecking: boolean;
    isApplyingOta: boolean;
    isApkModalOpen: boolean;
    isOtaNoticeVisible: boolean;
    isOtaStagedForRestart: boolean;
    stagedOtaVersion: string | null;
    feedback: { kind: 'success' | 'error' | 'info'; message: string } | null;
  } {
    return {
      result: this.updateCheckResult,
      isChecking: this.isCheckingUpdates,
      isApplyingOta: this.isApplyingOtaUpdate,
      isApkModalOpen: this.isApkUpdateModalOpen,
      isOtaNoticeVisible: this.isOtaNoticeVisible,
      isOtaStagedForRestart: this.isOtaStagedForRestart,
      stagedOtaVersion: this.stagedOtaVersion,
      feedback: this.updateActionFeedback,
    };
  }

  private buildOtaDismissKey(ota: OtaManifest): string {
    const channel = ota.channel || APP_VERSION_INFO.channel;
    return `${channel}:${ota.version}`;
  }

  public clearUpdateFeedback(): void {
    this.updateActionFeedback = null;
    this.notify();
  }

  public dismissApkUpdateModal(): void {
    const apk = this.updateCheckResult.apkUpdate;
    if (apk?.isMandatory) return;
    if (apk?.latestVersion) {
      this.apkUpdateDismissedVersion = apk.latestVersion;
    }
    this.isApkUpdateModalOpen = false;
    this.notify();
  }

  public dismissOtaNotice(): void {
    const ota = this.updateCheckResult.otaUpdate;
    if (ota && !ota.mandatory) {
      const key = this.buildOtaDismissKey(ota);
      this.otaUpdateDismissedVersion = key;
      if (this.canPersistLocalStorage()) {
        writeStoredDismissedOtaVersion(key);
      }
    }
    this.isOtaNoticeVisible = false;
    this.notify();
  }

  public async checkForAppUpdates(interactive = false): Promise<UpdateCheckResult> {
    if (this.isReviewOrPreviewMode()) {
      return this.updateCheckResult;
    }
    if (this.isCheckingUpdates) return this.updateCheckResult;
    this.isCheckingUpdates = true;
    this.lastOtaCheckAtMs = Date.now();
    if (interactive) {
      this.updateActionFeedback = null;
      this.notify();
    }

    try {
      const result = await checkForUpdates();
      this.updateCheckResult = result;
      this.otaUpdateDismissedVersion = this.canPersistLocalStorage()
        ? readStoredDismissedOtaVersion()
        : null;

      if (
        result.apkUpdate &&
        (interactive ||
          result.apkUpdate.isMandatory ||
          this.apkUpdateDismissedVersion !== result.apkUpdate.latestVersion)
      ) {
        this.isApkUpdateModalOpen = true;
        this.isOtaNoticeVisible = false;
      } else if (result.otaUpdate && !this.isApkUpdateModalOpen) {
        const dismissKey = this.buildOtaDismissKey(result.otaUpdate);
        const alreadyDismissed = this.otaUpdateDismissedVersion === dismissKey;
        const alreadyStaged =
          this.isOtaStagedForRestart && this.stagedOtaVersion === result.otaUpdate.version;

        if (!alreadyStaged) {
          const stagedOk = await this.stageOtaUpdateInBackground(result.otaUpdate, {
            interactive,
          });
          if (stagedOk) {
            this.isOtaNoticeVisible =
              !alreadyDismissed && !this.isSettingsOpen() && this.isSafeToActivateStagedOta();
          } else {
            this.isOtaNoticeVisible = false;
          }
        } else {
          this.isOtaNoticeVisible =
            !alreadyDismissed && !this.isSettingsOpen() && this.isSafeToActivateStagedOta();
        }
      } else if (!this.isOtaStagedForRestart) {
        this.isOtaNoticeVisible = false;
      }

      if (interactive) {
        if (!result.configured || result.status === 'up_to_date') {
          this.updateActionFeedback = {
            kind: !result.configured ? 'info' : 'success',
            message: 'مفيش تحديثات جديدة حاليًا',
          };
        } else if (result.status === 'ota_available' && result.otaUpdate) {
          if (this.isOtaStagedForRestart && this.stagedOtaVersion === result.otaUpdate.version) {
            this.updateActionFeedback = {
              kind: 'success',
              message: `التحديث (${this.stagedOtaVersion}) نزل وجهز تلقائيًا. هيتفعل لما تقفل التطبيق وتفتحه، أو تقدر تفعله دلوقتي.`,
            };
          } else if (!this.updateActionFeedback) {
            this.updateActionFeedback = {
              kind: 'info',
              message: `في تحديث جديد متاح (${result.otaUpdate.version}) يتنزّل على طول من غير ما تحمل APK.`,
            };
          }
        } else if (result.status === 'apk_required' && result.apkUpdate) {
          this.updateActionFeedback = {
            kind: 'info',
            message: `في نسخة APK جديدة متاحة (${result.apkUpdate.latestVersion}).`,
          };
        } else if (result.status === 'error') {
          this.updateActionFeedback = {
            kind: 'error',
            message: result.errorMessage || 'ماقدرناش نطمن على التحديثات دلوقتي.',
          };
        }
      }
      return result;
    } finally {
      this.isCheckingUpdates = false;
      this.notify();
    }
  }

  private async stageOtaUpdateInBackground(
    ota: OtaManifest,
    opts?: { interactive?: boolean }
  ): Promise<boolean> {
    if (this.isReviewOrPreviewMode() || !ota || this.isApplyingOtaUpdate) {
      return false;
    }
    const attemptKey = this.buildOtaDismissKey(ota);

    if (this.isOtaStagedForRestart && this.stagedOtaVersion === ota.version) {
      return true;
    }
    if (!opts?.interactive && this.autoStagedAttemptedVersions.has(attemptKey)) {
      return false;
    }

    this.isApplyingOtaUpdate = true;
    if (opts?.interactive) {
      this.updateActionFeedback = null;
      this.notify();
    }

    try {
      const res = await applyOtaUpdate(ota);
      if (res.success) {
        const targetVer = res.version || ota.version;
        this.isOtaStagedForRestart = true;
        this.stagedOtaVersion = targetVer;
        this.autoStagedAttemptedVersions.delete(attemptKey);
        this.updateActionFeedback = {
          kind: 'success',
          message: `التحديث (${targetVer}) نزل وجهز بنجاح. هيتفعل تلقائيًا لما تقفل التطبيق وترجع تفتحه، أو تقدر تعيد التشغيل دلوقتي.`,
        };
        return true;
      }

      if (!opts?.interactive) {
        this.autoStagedAttemptedVersions.add(attemptKey);
      } else {
        this.updateActionFeedback = {
          kind: 'error',
          message: res.errorMessage || 'ماقدرناش نحمّل التحديث الهوائي. اتأكد من النت وجرب بعدين.',
        };
      }
      return false;
    } catch (err) {
      if (!opts?.interactive) {
        this.autoStagedAttemptedVersions.add(attemptKey);
      } else {
        this.updateActionFeedback = {
          kind: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'ماقدرناش نحمّل التحديث الهوائي. اتأكد من النت وجرب بعدين.',
        };
      }
      return false;
    } finally {
      this.isApplyingOtaUpdate = false;
      this.notify();
    }
  }

  public async applyOtaUpdateNow(): Promise<void> {
    if (this.isReviewOrPreviewMode()) return;
    const ota = this.updateCheckResult.otaUpdate;
    if (!ota) return;
    await this.stageOtaUpdateInBackground(ota, { interactive: true });
  }

  public async restartForStagedOtaUpdate(): Promise<void> {
    if (this.isReviewOrPreviewMode() || !this.isOtaStagedForRestart) return;
    const res = await reloadAppToApplyStagedUpdate();
    if (!res.success) {
      this.updateActionFeedback = {
        kind: 'error',
        message: res.errorMessage || 'ماقدرناش نعيد تشغيل التطبيق لتفعيل التحديث.',
      };
      this.notify();
    }
  }

  // Meow Advice Dismissal
  public getIsAdviceDismissed(): boolean {
    return this.isAdviceDismissed;
  }

  public dismissAdvice(): void {
    this.isAdviceDismissed = true;
    if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
      localStorage.setItem('meow_advice_dismissed', 'true');
    }
    if (this.canSyncToSupabase()) {
      void this.persistSupabasePreferences({ adviceDismissed: true });
    }
    this.notify();
  }

  // Modern Filter Modal
  public getIsFilterModalOpen(): boolean {
    return this.isFilterModalOpen;
  }

  public setFilterModalOpen(open: boolean): void {
    this.isFilterModalOpen = open;
    this.notify();
  }

  // Getters
  public getCurrentTab(): MainTab {
    return this.currentTab;
  }

  public getLastTabTransitionDirection(): 'next' | 'prev' | 'none' {
    return this.lastTabTransitionDirection;
  }

  public consumeTabTransitionDirection(): 'next' | 'prev' | 'none' {
    const dir = this.lastTabTransitionDirection;
    this.lastTabTransitionDirection = 'none';
    return dir;
  }

  public isClinicNotifyRequested(): boolean {
    return this.clinicNotifyRequested;
  }

  public requestClinicNotify(): void {
    this.clinicNotifyRequested = true;
    if (this.canPersistLocalStorage()) {
      writeStoredBooleanFlag(CLINIC_NOTIFY_STORAGE_KEY, true);
    }
  }

  public isStoreNotifyRequested(): boolean {
    return this.storeNotifyRequested;
  }

  public requestStoreNotify(): void {
    this.storeNotifyRequested = true;
    if (this.canPersistLocalStorage()) {
      writeStoredBooleanFlag(STORE_NOTIFY_STORAGE_KEY, true);
    }
  }

  public setCurrentTab(tab: MainTab): void {
    const prevIdx = MAIN_TAB_ORDER.indexOf(this.currentTab);
    const nextIdx = MAIN_TAB_ORDER.indexOf(tab);
    if (prevIdx !== -1 && nextIdx !== -1 && prevIdx !== nextIdx) {
      this.lastTabTransitionDirection = nextIdx > prevIdx ? 'next' : 'prev';
    } else {
      this.lastTabTransitionDirection = 'none';
    }
    this.currentTab = tab;
    if (tab === 'chat' && this.chatSubTab === 'requests') {
      this.markNotificationsReadWhere(
        (n) => n.type === 'contact_request' || n.targetSubTab === 'requests',
        true
      );
    }
    this.notify();
  }

  public getUser(): UserProfile {
    return this.user;
  }

  public getSupabaseAuthUserId(): string | null {
    return this.supabaseAuthUserId;
  }

  public getUserPets(): Pet[] {
    return this.userPets;
  }

  public getUserMatingPets(): Pet[] {
    return this.userPets.filter((p) => p.status === 'mating');
  }

  public getPrimaryUserMatingPet(): Pet | undefined {
    return this.userPets.find((p) => p.status === 'mating');
  }

  public getWorkspaceLoadState(): {
    isLoading: boolean;
    hasLoaded: boolean;
    error: string | null;
  } {
    const waitingInitialSupabaseLoad =
      this.canSyncToSupabase() && !this.hasCompletedInitialWorkspaceLoad;
    return {
      isLoading: Boolean(this.isWorkspaceHydrating || waitingInitialSupabaseLoad),
      hasLoaded: this.hasCompletedInitialWorkspaceLoad,
      error: this.workspaceLoadError,
    };
  }

  public async retryWorkspaceHydration(): Promise<boolean> {
    if (!this.canSyncToSupabase() || !this.supabaseAuthUserId) {
      return false;
    }
    return this.hydrateSupabaseWorkspaceForUser(this.supabaseAuthUserId);
  }

  public getFilteringLoadingState(): { active: boolean; label: string } {
    return {
      active: this.isFilteringLoading,
      label: this.filteringLoadingLabel,
    };
  }

  public runWithFilteringLoading(label: string, applyFn: () => void, durationMs = 240): void {
    if (this.filteringLoadingTimer) {
      clearTimeout(this.filteringLoadingTimer);
      this.filteringLoadingTimer = null;
    }
    this.isFilteringLoading = true;
    this.filteringLoadingLabel = label;
    applyFn();
    this.notify();

    this.filteringLoadingTimer = setTimeout(() => {
      this.isFilteringLoading = false;
      this.filteringLoadingLabel = '';
      this.filteringLoadingTimer = null;
      this.notify();
    }, durationMs);
  }

  public getRecommendedReferencePet(): Pet | undefined {
    const requestedId = this.matingFilters.recommendedForPetId;
    if (requestedId) {
      const found = this.userPets.find((p) => p.id === requestedId);
      if (found) return found;
    }
    return this.getPrimaryUserMatingPet() || this.userPets[0];
  }

  /**
   * Computes suggested filter controls for a user's pet WITHOUT mutating active filters.
   * Used inside FilterModal when user taps «الترشيح المناسب» so fields populate cleanly
   * and remain editable until «تطبيق الفلترة» is pressed.
   */
  public getRecommendedFilterPreset(petId?: string): {
    refPet?: Pet;
    species: 'all' | 'cat' | 'dog';
    gender: 'all' | 'male' | 'female';
    breed: string;
    hybridBreed: string;
    color: string;
    minAgeYears?: number;
    maxAgeYears?: number;
    ageYears?: number;
    ageMonths?: number;
    vaccinationStatus: 'all' | 'fully_vaccinated' | 'not_vaccinated';
    governorateId: string;
    governorate: string;
    markazId: string;
    markaz: string;
    cityId: string;
    city: string;
    villageId: string;
    village: string;
    locationId: string;
  } | null {
    const refPet = petId
      ? this.userPets.find((p) => p.id === petId)
      : this.getRecommendedReferencePet();
    if (!refPet) return null;

    const petHasAnyLoc = Boolean(
      refPet.governorateId ||
        refPet.markazId ||
        refPet.cityId ||
        refPet.villageId ||
        refPet.locationId ||
        refPet.governorate ||
        refPet.markaz ||
        refPet.city ||
        refPet.village ||
        refPet.area
    );
    const lineage = resolveLocationLineage(petHasAnyLoc ? refPet : this.user);
    const species: 'cat' | 'dog' = refPet.species === 'dog' ? 'dog' : 'cat';
    const oppositeGender: 'male' | 'female' = refPet.gender === 'male' ? 'female' : 'male';
    const breedPool = species === 'dog' ? DOG_BREEDS : CAT_BREEDS;

    const matchBreedPool = (rawValue?: string): string => {
      const cleaned = (rawValue || '').trim();
      if (!cleaned) return '';
      const normVal = normalizeArabic(cleaned);
      const matched = breedPool.find((opt) => {
        const cleanOpt = normalizeArabic(opt.replace(/\([^)]*\)/g, ''));
        return (
          cleanOpt &&
          (normVal.includes(cleanOpt) ||
            cleanOpt.includes(normVal) ||
            normVal.split(/\s+/).some((tok) => tok.length >= 3 && cleanOpt.includes(tok)))
        );
      });
      return matched || cleaned;
    };

    const matchedBreed = matchBreedPool(refPet.breed);
    const rawHybrid = (refPet.hybridBreed || '').trim();
    const matchedHybrid =
      !rawHybrid || rawHybrid === 'بدون هجين' ? 'none' : matchBreedPool(rawHybrid);

    const govId = lineage.governorate?.id || (petHasAnyLoc ? refPet.governorateId : this.user.governorateId) || '';
    const govName = lineage.governorate?.name || (petHasAnyLoc ? refPet.governorate : this.user.governorate) || '';
    const markazId = govId
      ? lineage.markaz?.id || (petHasAnyLoc ? refPet.markazId : this.user.markazId) || ''
      : '';
    const markazName = govId
      ? lineage.markaz?.name || (petHasAnyLoc ? refPet.markaz : this.user.markaz) || ''
      : '';
    const cityId = markazId
      ? lineage.city?.id || (petHasAnyLoc ? refPet.cityId : this.user.cityId) || ''
      : '';
    const cityName = markazId
      ? lineage.city?.name || (petHasAnyLoc ? refPet.city : this.user.city) || ''
      : '';
    const villageId = cityId
      ? lineage.village?.id || (petHasAnyLoc ? refPet.villageId : this.user.villageId) || ''
      : '';
    const villageName = cityId
      ? lineage.village?.name || (petHasAnyLoc ? refPet.village : this.user.village) || ''
      : '';

    const hasRefAge =
      (typeof refPet.ageYears === 'number' && !Number.isNaN(refPet.ageYears)) ||
      (typeof refPet.ageMonths === 'number' && !Number.isNaN(refPet.ageMonths));
    const refBaseYears =
      typeof refPet.ageYears === 'number' && !Number.isNaN(refPet.ageYears)
        ? Math.max(MIN_FILTER_AGE_YEARS, Math.min(MAX_FILTER_AGE_YEARS, Math.floor(refPet.ageYears)))
        : 0;
    const presetMinAgeYears = hasRefAge
      ? Math.max(MIN_FILTER_AGE_YEARS, refBaseYears === 0 ? 0 : refBaseYears - 1)
      : undefined;
    const presetMaxAgeYears = hasRefAge
      ? Math.min(MAX_FILTER_AGE_YEARS, refBaseYears + 1)
      : undefined;

    return {
      refPet,
      species,
      gender: oppositeGender,
      breed: matchedBreed,
      hybridBreed: matchedHybrid,
      color: (refPet.color || '').trim(),
      minAgeYears: presetMinAgeYears,
      maxAgeYears: presetMaxAgeYears,
      ageYears: undefined,
      ageMonths: undefined,
      vaccinationStatus:
        refPet.vaccinationStatus === 'fully_vaccinated' ||
        refPet.vaccinationStatus === 'partially_vaccinated'
          ? 'fully_vaccinated'
          : 'all',
      governorateId: govId,
      governorate: govName,
      markazId,
      markaz: markazName,
      cityId,
      city: cityName,
      villageId,
      village: villageName,
      locationId: villageId || cityId || markazId || govId || '',
    };
  }

  public setMatingRecommendedMode(enabled: boolean, petId?: string): void {
    if (!enabled) {
      this.matingFilters = {
        ...this.matingFilters,
        species: 'all',
        gender: 'all',
        breed: '',
        hybridBreed: '',
        minAgeYears: undefined,
        maxAgeYears: undefined,
        ageYears: undefined,
        ageMonths: undefined,
        color: '',
        vaccinationStatus: 'all',
        governorate: '',
        markaz: '',
        city: '',
        village: '',
        governorateId: '',
        markazId: '',
        cityId: '',
        villageId: '',
        locationId: '',
        recommendedMatchEnabled: false,
        recommendedForPetId: undefined,
        sortBy: 'oldest',
      };
      this.recalculateAllCompatibilities();
      this.notify();
      return;
    }

    const preset = this.getRecommendedFilterPreset(petId);
    const refPet = preset?.refPet;

    this.matingFilters = {
      ...this.matingFilters,
      species: preset?.species ?? 'all',
      gender: preset?.gender ?? 'all',
      breed: preset?.breed ?? '',
      hybridBreed: preset?.hybridBreed ?? '',
      color: preset?.color ?? '',
      minAgeYears: preset?.minAgeYears,
      maxAgeYears: preset?.maxAgeYears,
      ageYears: undefined,
      ageMonths: undefined,
      vaccinationStatus: preset?.vaccinationStatus ?? 'all',
      governorateId: preset?.governorateId ?? '',
      governorate: preset?.governorate ?? '',
      markazId: preset?.markazId ?? '',
      markaz: preset?.markaz ?? '',
      cityId: preset?.cityId ?? '',
      city: preset?.city ?? '',
      villageId: preset?.villageId ?? '',
      village: preset?.village ?? '',
      locationId: preset?.locationId ?? '',
      recommendedMatchEnabled: true,
      recommendedForPetId: refPet?.id ?? petId,
      sortBy: 'recommended',
    };
    this.recalculateAllCompatibilities();
    this.notify();
  }

  public getMatingFilters(): FilterState {
    return this.matingFilters;
  }

  public setMatingFilters(filters: Partial<FilterState>): void {
    const sanitized = sanitizeIncomingAgeRangeFilters(this.matingFilters, filters);
    this.matingFilters = { ...this.matingFilters, ...sanitized };
    if (sanitized.recommendedMatchEnabled !== undefined) {
      this.recalculateAllCompatibilities();
    }
    this.notify();
  }

  public applyMatingFiltersWithLoading(filters: Partial<FilterState>, label?: string): void {
    const sanitized = sanitizeIncomingAgeRangeFilters(this.matingFilters, filters);
    const msg =
      label ||
      (sanitized.recommendedMatchEnabled
        ? 'بنحلل التوافق وبنرتب أنسب الأليفات...'
        : 'بنطبّق الفلتر وبندوّر...');
    this.runWithFilteringLoading(msg, () => {
      this.matingFilters = { ...this.matingFilters, ...sanitized };
      if (sanitized.recommendedMatchEnabled !== undefined) {
        this.recalculateAllCompatibilities();
      }
    });
  }

  public getAdoptionFilters(): FilterState {
    return this.adoptionFilters;
  }

  public setAdoptionFilters(filters: Partial<FilterState>): void {
    const sanitized = sanitizeIncomingAgeRangeFilters(this.adoptionFilters, filters);
    this.adoptionFilters = { ...this.adoptionFilters, ...sanitized };
    this.notify();
  }

  public applyAdoptionFiltersWithLoading(filters: Partial<FilterState>, label?: string): void {
    const sanitized = sanitizeIncomingAgeRangeFilters(this.adoptionFilters, filters);
    const msg = label || 'بندوّر وبنرتب حالات التبني...';
    this.runWithFilteringLoading(msg, () => {
      this.adoptionFilters = { ...this.adoptionFilters, ...sanitized };
    });
  }

  public resetMatingFilters(): void {
    this.matingFilters = {
      species: 'all',
      gender: 'all',
      breed: '',
      hybridBreed: '',
      minAgeYears: undefined,
      maxAgeYears: undefined,
      ageYears: undefined,
      ageMonths: undefined,
      color: '',
      vaccinationStatus: 'all',
      healthStatus: '',
      governorate: '',
      markaz: '',
      city: '',
      village: '',
      governorateId: '',
      markazId: '',
      cityId: '',
      villageId: '',
      locationId: '',
      smartMatchingEnabled: true,
      recommendedMatchEnabled: false,
      recommendedForPetId: undefined,
      sortBy: 'oldest',
    };
    this.recalculateAllCompatibilities();
    this.notify();
  }

  public resetAdoptionFilters(): void {
    this.adoptionFilters = {
      species: 'all',
      gender: 'all',
      breed: '',
      hybridBreed: '',
      minAgeYears: undefined,
      maxAgeYears: undefined,
      ageYears: undefined,
      ageMonths: undefined,
      color: '',
      vaccinationStatus: 'all',
      healthStatus: '',
      governorate: '',
      markaz: '',
      city: '',
      village: '',
      governorateId: '',
      markazId: '',
      cityId: '',
      villageId: '',
      locationId: '',
      adoptionType: 'all',
      smartMatchingEnabled: true,
      sortBy: 'oldest',
    };
    this.notify();
  }

  public getSelectedPetForDetail(): Pet | null {
    return this.selectedPetForDetail;
  }

  public getSelectedGroupMemberFocusId(): string | null {
    return this.selectedGroupMemberFocusId;
  }

  public setSelectedGroupMemberFocusId(memberPetId: string | null): void {
    this.selectedGroupMemberFocusId = memberPetId;
  }

  public setSelectedPetForDetail(pet: Pet | null, focusMemberId: string | null = null): void {
    this.selectedPetForDetail = pet;
    this.selectedGroupMemberFocusId = pet ? focusMemberId : null;
    this.notify();
  }

  public getSelectedPetForRequest(): Pet | null {
    return this.selectedPetForRequest;
  }

  public setSelectedPetForRequest(pet: Pet | null): void {
    this.selectedPetForRequest = pet;
    this.notify();
  }

  public getContactRequests(): ContactRequest[] {
    return this.contactRequests.filter(
      (r) =>
        !this.isUserBlocked(r.senderId) &&
        !(r.receiverOwnerId && this.isUserBlocked(r.receiverOwnerId)) &&
        !(r.receiverPet?.ownerId && this.isUserBlocked(r.receiverPet.ownerId))
    );
  }

  public getActionFeedbackToast(): {
    id: number;
    kind: 'success' | 'error' | 'info';
    message: string;
  } | null {
    return this.actionFeedbackToast;
  }

  public clearActionFeedbackToast(): void {
    this.actionFeedbackToast = null;
  }

  private pushActionFeedback(
    message: string,
    kind: 'success' | 'error' | 'info' = 'info'
  ): void {
    this.actionFeedbackToast = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      kind,
      message,
    };
  }

  public getIncomingContactRequests(): ContactRequest[] {
    return this.getContactRequests().filter(
      (r) =>
        r.senderId !== this.user.id &&
        (!r.receiverOwnerId || r.receiverOwnerId === this.user.id) &&
        r.status !== 'accepted'
    );
  }

  public getOutgoingContactRequests(): ContactRequest[] {
    return this.getContactRequests().filter(
      (r) => r.senderId === this.user.id && r.status !== 'accepted'
    );
  }

  public getPendingRequestsCount(): number {
    return this.getIncomingContactRequests().filter(
      (r) => !r.isWithdrawn && r.status === 'pending'
    ).length;
  }

  public getConversationForPet(pet: Pet): Conversation | null {
    if (!pet?.id) return null;
    const direct = this.conversations.find(
      (c) => c.petId === pet.id && !this.isUserBlocked(c.otherUserId)
    );
    if (direct) return direct;

    const acceptedReq = this.contactRequests.find(
      (r) =>
        r.status === 'accepted' &&
        (r.receiverPetId === pet.id || r.senderPetId === pet.id)
    );
    if (acceptedReq) {
      return (
        this.conversations.find(
          (c) =>
            (c.requestId === acceptedReq.id || c.otherUserId === acceptedReq.senderId || c.otherUserId === acceptedReq.receiverOwnerId) &&
            !this.isUserBlocked(c.otherUserId)
        ) || null
      );
    }
    return null;
  }

  public getPendingRequestForPet(
    pet: Pet,
    direction?: 'incoming' | 'outgoing'
  ): ContactRequest | null {
    if (!pet?.id) return null;
    const requests = this.getContactRequests();
    if (direction !== 'outgoing') {
      const incoming = requests.find(
        (r) =>
          r.senderId !== this.user.id &&
          (!r.receiverOwnerId || r.receiverOwnerId === this.user.id) &&
          r.status === 'pending' &&
          !r.isWithdrawn &&
          (r.receiverPetId === pet.id || r.senderPetId === pet.id)
      );
      if (incoming || direction === 'incoming') return incoming || null;
    }

    const outgoing = requests.find(
      (r) =>
        r.senderId === this.user.id &&
        r.status === 'pending' &&
        !r.isWithdrawn &&
        r.receiverPetId === pet.id
    );
    return outgoing || null;
  }

  public getPetRelationshipState(pet: Pet): PetRelationshipState {
    if (pet.ownerId === this.user.id) {
      return 'owner';
    }
    if (this.getConversationForPet(pet)) {
      return 'accepted';
    }
    const acceptedReq = this.getContactRequests().find(
      (r) =>
        r.status === 'accepted' &&
        (r.receiverPetId === pet.id || r.senderPetId === pet.id)
    );
    if (acceptedReq) {
      return 'accepted';
    }
    if (this.getPendingRequestForPet(pet, 'incoming')) {
      return 'incoming_pending';
    }
    if (this.getPendingRequestForPet(pet, 'outgoing')) {
      return 'outgoing_pending';
    }
    return 'none';
  }

  public getConversations(): Conversation[] {
    return this.conversations
      .filter((c) => !this.isUserBlocked(c.otherUserId))
      .slice()
      .sort((a, b) => {
        const aPinned = Boolean(a.isPinned);
        const bPinned = Boolean(b.isPinned);
        if (aPinned !== bPinned) {
          return aPinned ? -1 : 1;
        }
        if (aPinned && bPinned) {
          const pinDiff = (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0);
          if (pinDiff !== 0) return pinDiff;
        }
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
      });
  }

  public getActiveConversation(): Conversation | null {
    if (!this.activeConversationId) return null;
    const conv = this.conversations.find((c) => c.id === this.activeConversationId) || null;
    if (conv && this.isUserBlocked(conv.otherUserId)) return null;
    return conv;
  }

  public getCelebrationKeyForConversation(conv: Conversation): string {
    return conv.requestId || conv.id;
  }

  public isMatingConversationApproved(conv: Conversation): boolean {
    if (conv.petType !== 'mating') return false;
    if (conv.requestId) {
      const req = this.contactRequests.find((r) => r.id === conv.requestId);
      if (req) return req.status === 'accepted';
    }
    return true;
  }

  public isAdoptionConversationApproved(conv: Conversation): boolean {
    if (conv.petType !== 'adoption') return false;
    if (conv.requestId) {
      const req = this.contactRequests.find((r) => r.id === conv.requestId);
      if (req) return req.status === 'accepted';
    }
    return true;
  }

  public isConversationApprovedForCelebration(conv: Conversation): boolean {
    return (
      this.isMatingConversationApproved(conv) ||
      this.isAdoptionConversationApproved(conv)
    );
  }

  private getScopedCelebrationKey(key: string): string {
    const uid = (this.supabaseAuthUserId || this.user.id || '').trim();
    return uid ? `${uid}:${key}` : key;
  }

  private recordLocalCelebrationKey(key: string): void {
    const scopedKey = this.getScopedCelebrationKey(key);
    if (!this.celebratedApprovals.has(scopedKey)) {
      this.celebratedApprovals.add(scopedKey);
      this.persistCelebratedApprovals();
    }
  }

  public hasCelebratedApproval(key: string): boolean {
    const scopedKey = this.getScopedCelebrationKey(key);
    return (
      this.celebratedApprovals.has(scopedKey) ||
      (!this.supabaseAuthUserId && this.celebratedApprovals.has(key))
    );
  }

  public getActiveConfettiBurstKey(): string | null {
    return this.activeConfettiBurstKey;
  }

  public consumeActiveConfettiBurstKey(): void {
    this.activeConfettiBurstKey = null;
  }

  private persistCelebratedApprovals(): void {
    if (this.canPersistLocalStorage() && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(
          'meow_celebrated_approvals_v1',
          JSON.stringify(Array.from(this.celebratedApprovals))
        );
      } catch {
        // Ignore storage write error
      }
    }
  }

  public triggerMatingCelebrationIfNeeded(conv: Conversation): boolean {
    if (!this.isConversationApprovedForCelebration(conv)) return false;
    const key = this.getCelebrationKeyForConversation(conv);
    const alreadyCelebrated =
      conv.welcomeCelebrated ||
      this.hasCelebratedApproval(key) ||
      (conv.id !== key && this.hasCelebratedApproval(conv.id));
    if (alreadyCelebrated) {
      conv.welcomeCelebrated = true;
      this.recordLocalCelebrationKey(key);
      if (conv.id !== key) {
        this.recordLocalCelebrationKey(conv.id);
      }
      if (this.activeConfettiBurstKey === key || this.activeConfettiBurstKey === conv.id) {
        this.activeConfettiBurstKey = null;
      }
      return false;
    }
    conv.welcomeCelebrated = true;
    this.recordLocalCelebrationKey(key);
    if (conv.id !== key) {
      this.recordLocalCelebrationKey(conv.id);
    }
    this.activeConfettiBurstKey = key;
    this.persistOfflineSnapshotForCurrentUser();
    const remoteUid = this.supabaseAuthUserId || this.user.id;
    if (this.canSyncToSupabase()) {
      void markConversationWelcomeCelebratedInSupabase(conv.id, remoteUid);
      if (conv.requestId) {
        void markContactRequestCelebratedInSupabase(conv.requestId, remoteUid);
      }
    }
    return true;
  }

  public triggerApprovalCelebrationIfNeeded(conv: Conversation): boolean {
    return this.triggerMatingCelebrationIfNeeded(conv);
  }

  public getRequestsPrivacySummary(requests: ContactRequest[]): {
    hasHiddenPhoneRequests: boolean;
    hasPublicPhoneRequests: boolean;
  } {
    if (requests.length === 0) {
      return {
        hasHiddenPhoneRequests: !this.user.showPhoneInProfile,
        hasPublicPhoneRequests: Boolean(this.user.showPhoneInProfile),
      };
    }

    const allPets = this.getAllPets();
    let hasHidden = false;
    let hasPublic = false;

    for (const req of requests) {
      const senderPet =
        req.senderPet || (req.senderPetId ? allPets.find((p) => p.id === req.senderPetId) : undefined);
      const receiverPet =
        req.receiverPet || (req.receiverPetId ? allPets.find((p) => p.id === req.receiverPetId) : undefined);
      const isOutgoing = req.senderId === this.user.id;

      const userPublic = Boolean(this.user.showPhoneInProfile);
      const otherPublic = isOutgoing
        ? Boolean(receiverPet?.ownerShowPhone === true && receiverPet?.ownerPrivacy === 'public')
        : Boolean(
            req.senderShowPhone === true ||
              (senderPet?.ownerShowPhone === true && senderPet?.ownerPrivacy === 'public')
          );

      if (otherPublic || userPublic) {
        hasPublic = true;
      }
      if (!otherPublic || !userPublic) {
        hasHidden = true;
      }
    }

    return {
      hasHiddenPhoneRequests: hasHidden,
      hasPublicPhoneRequests: hasPublic,
    };
  }

  private async refreshActiveConversationMessagesInSupabase(conversationId: string): Promise<void> {
    if (
      !this.canSyncToSupabase() ||
      this.isNetworkCurrentlyOffline() ||
      !isValidUuid(conversationId) ||
      this.activeConvRefreshInFlightId === conversationId
    ) {
      return;
    }
    const actorId = this.supabaseAuthUserId || this.user.id;
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv || !isValidUuid(actorId)) return;

    this.activeConvRefreshInFlightId = conversationId;
    try {
      const res = await fetchConversationMessagesInSupabase(conversationId, actorId, {
        otherUserName: conv.otherUserName,
        currentUserName: this.user.name || 'أنت',
        limit: 100,
      });
      if (!res.success || !res.data || this.supabaseAuthUserId !== actorId) return;

      const targetConv = this.conversations.find((c) => c.id === conversationId);
      if (!targetConv) return;

      if (typeof res.hasMore === 'boolean' && !this.conversationHasMoreById.has(conversationId)) {
        this.conversationHasMoreById.set(conversationId, res.hasMore);
      }
      const nextOldestCursor: ConversationMessageCursor | null =
        res.oldestCursor ??
        (res.oldestCreatedAt && res.data[0]?.id
          ? { createdAt: res.oldestCreatedAt, id: res.data[0].id }
          : null);
      if (nextOldestCursor && !this.conversationOldestCursorById.has(conversationId)) {
        this.conversationOldestCursorById.set(conversationId, nextOldestCursor);
      }

      const pendingLocal = targetConv.messages.filter(
        (m) =>
          m.localStatus === 'sending' ||
          m.localStatus === 'pending_offline' ||
          m.localStatus === 'failed'
      );
      const existingById = new Map<string, ChatMessage>(
        targetConv.messages.map((m) => [m.id, m])
      );
      const serverIds = res.data.map((m) => m.id);
      let reactionsMap = new Map<string, NonNullable<ChatMessage['reactions']>>();
      if (!this.reactionsTableMissing && serverIds.length > 0 && !this.isNetworkCurrentlyOffline()) {
        const reactRes = await fetchMessageReactionsMap(serverIds);
        if (!reactRes.available) {
          this.reactionsTableMissing = true;
        } else {
          reactionsMap = reactRes.map;
        }
      }
      const merged = res.data.map((srvMsg) => {
        const local = existingById.get(srvMsg.id);
        const srvReactions = reactionsMap.get(srvMsg.id);
        const resolvedReactions =
          srvReactions && srvReactions.length > 0
            ? srvReactions
            : local?.reactions;
        return local
          ? {
              ...srvMsg,
              status: this.getMonotonicMessageStatus(local.status, srvMsg.status),
              fileUrl: srvMsg.fileUrl || local.fileUrl,
              reactions: resolvedReactions,
            }
          : resolvedReactions
            ? { ...srvMsg, reactions: resolvedReactions }
            : srvMsg;
      });
      const mergedIds = new Set(merged.map((m) => m.id));
      const sortedFetched = [...merged].sort((a, b) => this.compareMessagesChronological(a, b));
      const oldestFetchedMsg = sortedFetched[0] ?? null;
      const oldestFetchedCursor: ConversationMessageCursor | null =
        res.oldestCursor ??
        (oldestFetchedMsg
          ? {
              createdAt:
                oldestFetchedMsg.createdAtIso ||
                new Date(oldestFetchedMsg.createdAtMs ?? 0).toISOString(),
              id: oldestFetchedMsg.id,
            }
          : null);
      for (const existingMsg of targetConv.messages) {
        if (
          !mergedIds.has(existingMsg.id) &&
          this.isMessageOlderThanCursor(existingMsg, oldestFetchedCursor) &&
          existingMsg.localStatus !== 'sending' &&
          existingMsg.localStatus !== 'pending_offline' &&
          existingMsg.localStatus !== 'failed'
        ) {
          merged.push(existingMsg);
          mergedIds.add(existingMsg.id);
        }
      }
      for (const pendingMsg of pendingLocal) {
        if (!mergedIds.has(pendingMsg.id)) {
          merged.push(pendingMsg);
        }
      }
      merged.sort((a, b) => this.compareMessagesChronological(a, b));
      targetConv.messages = merged;
      if (this.activeConversationId === conversationId && this.currentTab === 'chat') {
        targetConv.unreadCount = 0;
      }
      this.persistOfflineSnapshotForCurrentUser();
      this.notify();
    } finally {
      if (this.activeConvRefreshInFlightId === conversationId) {
        this.activeConvRefreshInFlightId = null;
      }
    }
  }

  public hasOlderConversationMessages(conversationId: string): boolean {
    return this.conversationHasMoreById.get(conversationId) === true;
  }

  public async loadOlderMessagesForConversationAsync(conversationId: string): Promise<boolean> {
    if (
      !this.canSyncToSupabase() ||
      this.isNetworkCurrentlyOffline() ||
      !isValidUuid(conversationId) ||
      this.loadingOlderConvIds.has(conversationId)
    ) {
      return false;
    }
    const actorId = this.supabaseAuthUserId || this.user.id;
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv || !isValidUuid(actorId)) return false;

    const oldestSyncedMsg = conv.messages.find(
      (m) =>
        m.localStatus !== 'sending' &&
        m.localStatus !== 'pending_offline' &&
        m.localStatus !== 'failed'
    );
    const fallbackCursor: ConversationMessageCursor | undefined =
      oldestSyncedMsg && (oldestSyncedMsg.createdAtIso || oldestSyncedMsg.createdAtMs)
        ? {
            createdAt:
              oldestSyncedMsg.createdAtIso ||
              new Date(oldestSyncedMsg.createdAtMs!).toISOString(),
            id: oldestSyncedMsg.id,
          }
        : undefined;
    const cursor = this.conversationOldestCursorById.get(conversationId) || fallbackCursor;
    if (!cursor) {
      this.conversationHasMoreById.set(conversationId, false);
      return false;
    }

    this.loadingOlderConvIds.add(conversationId);
    try {
      const res = await fetchConversationMessagesInSupabase(conversationId, actorId, {
        otherUserName: conv.otherUserName,
        currentUserName: this.user.name || 'أنت',
        limit: 100,
        beforeCursor: cursor,
      });
      if (!res.success || !res.data || this.supabaseAuthUserId !== actorId) {
        return false;
      }
      const targetConv = this.conversations.find((c) => c.id === conversationId);
      if (!targetConv) return false;

      const existingIds = new Set(targetConv.messages.map((m) => m.id));
      const olderToPrepend = res.data.filter((m) => !existingIds.has(m.id));
      if (olderToPrepend.length > 0) {
        targetConv.messages = [...olderToPrepend, ...targetConv.messages].sort((a, b) =>
          this.compareMessagesChronological(a, b)
        );
      }
      this.conversationHasMoreById.set(conversationId, Boolean(res.hasMore));
      const nextCursor: ConversationMessageCursor | null =
        res.oldestCursor ??
        (res.oldestCreatedAt && res.data[0]?.id
          ? { createdAt: res.oldestCreatedAt, id: res.data[0].id }
          : null);
      if (nextCursor) {
        this.conversationOldestCursorById.set(conversationId, nextCursor);
      }
      this.persistOfflineSnapshotForCurrentUser();
      this.notify();
      return true;
    } finally {
      this.loadingOlderConvIds.delete(conversationId);
    }
  }

  public setActiveConversationId(id: string | null): void {
    this.activeConversationId = id;
    if (!id) {
      this.activeConfettiBurstKey = null;
      this.dispatchChatMediaCleanup();
    } else {
      const conv = this.conversations.find((c) => c.id === id);
      if (conv) {
        conv.unreadCount = 0;
        conv.messages.forEach((m) => {
          if (!m.isFromUser && m.senderId !== 'system' && m.status !== 'read') {
            m.status = 'read';
          }
        });
        this.markNotificationsReadWhere(
          (n) =>
            n.targetConversationId === conv.id ||
            Boolean(conv.requestId && n.targetRequestId === conv.requestId),
          true
        );
        this.triggerMatingCelebrationIfNeeded(conv);
        if (this.canSyncToSupabase() && !this.isNetworkCurrentlyOffline()) {
          void markConversationReadInSupabase(conv.id);
          void this.refreshActiveConversationMessagesInSupabase(conv.id);
        }
      }
    }
    this.notify();
  }

  public toggleMuteConversation(id: string): boolean {
    const conv = this.conversations.find((c) => c.id === id);
    if (!conv) return false;
    if (this.blockIfSupabaseOffline()) return Boolean(conv.isMuted);
    const nextMuted = !conv.isMuted;
    conv.isMuted = nextMuted;
    if (this.canSyncToSupabase()) {
      void setConversationMutedInSupabase(id, this.user.id, nextMuted);
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
    return nextMuted;
  }

  public getChatDraft(convId: string): string {
    return this.chatDraftsByConvId.get(convId) ?? '';
  }

  public setChatDraft(convId: string, text: string): void {
    if (!convId) return;
    if (!text) {
      this.chatDraftsByConvId.delete(convId);
    } else {
      this.chatDraftsByConvId.set(convId, text);
    }
    if (this.canPersistLocalStorage()) {
      writeStoredChatDrafts(this.chatDraftsByConvId);
    }
  }

  public pinConversation(id: string): void {
    const conv = this.conversations.find((c) => c.id === id);
    if (!conv) return;
    if (this.blockIfSupabaseOffline()) return;
    conv.isPinned = true;
    conv.pinnedAt = Date.now();
    if (this.canSyncToSupabase()) {
      void setConversationPinnedInSupabase(id, this.user.id, true);
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
  }

  public unpinConversation(id: string): void {
    const conv = this.conversations.find((c) => c.id === id);
    if (!conv) return;
    if (this.blockIfSupabaseOffline()) return;
    conv.isPinned = false;
    conv.pinnedAt = undefined;
    if (this.canSyncToSupabase()) {
      void setConversationPinnedInSupabase(id, this.user.id, false);
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
  }

  public togglePinConversation(id: string): void {
    const conv = this.conversations.find((c) => c.id === id);
    if (!conv) return;
    if (conv.isPinned) {
      this.unpinConversation(id);
    } else {
      this.pinConversation(id);
    }
  }

  public getPendingDeleteConversation(): Conversation | null {
    if (!this.pendingDeleteConversationId) return null;
    return this.conversations.find((c) => c.id === this.pendingDeleteConversationId) || null;
  }

  public setPendingDeleteConversationId(id: string | null): void {
    this.pendingDeleteConversationId = id;
    this.notify();
  }

  public confirmDeleteConversation(): void {
    if (!this.pendingDeleteConversationId) return;
    const id = this.pendingDeleteConversationId;
    this.pendingDeleteConversationId = null;
    this.deleteConversation(id);
  }

  public deleteConversation(id: string): void {
    if (this.blockIfSupabaseOffline()) {
      this.pendingDeleteConversationId = null;
      this.notify();
      return;
    }
    this.conversations = this.conversations.filter((c) => c.id !== id);
    if (this.activeConversationId === id) {
      this.activeConversationId = null;
    }
    if (this.pendingDeleteConversationId === id) {
      this.pendingDeleteConversationId = null;
    }
    if (this.canSyncToSupabase()) {
      void hideConversationInSupabase(id);
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
  }

  public getPetForRequestPreview(req: ContactRequest): Pet | null {
    const allPets = this.getAllPets();
    const senderPet =
      req.senderPet || (req.senderPetId ? allPets.find((p) => p.id === req.senderPetId) : undefined);
    const receiverPet =
      req.receiverPet || (req.receiverPetId ? allPets.find((p) => p.id === req.receiverPetId) : undefined);

    if (req.senderId !== this.user.id) {
      return senderPet || receiverPet || null;
    }
    return receiverPet || senderPet || null;
  }

  public getPetForConversation(conv: Conversation): Pet | null {
    const found = this.getAllPets().find((p) => p.id === conv.petId);
    if (found) return found;

    const orderedEntries: GroupPhotoItem[] = [];
    if (conv.photoEntries && conv.photoEntries.length > 0) {
      orderedEntries.push(
        ...conv.photoEntries.filter((e) => e.kind === 'individual'),
        ...conv.photoEntries.filter((e) => e.kind === 'collective')
      );
    } else if (conv.groupMembers && conv.groupMembers.length > 0) {
      conv.groupMembers.forEach((m) => {
        if (m.individualPhotos[0]) {
          orderedEntries.push({
            url: m.individualPhotos[0],
            kind: 'individual',
            petId: m.petId,
            petName: m.name,
            label: `صورة منفصلة: ${m.name}`,
          });
        }
      });
      conv.groupMembers.forEach((m) => {
        m.individualPhotos.slice(1).forEach((url) => {
          orderedEntries.push({
            url,
            kind: 'individual',
            petId: m.petId,
            petName: m.name,
            label: `صورة منفصلة: ${m.name}`,
          });
        });
      });
      (conv.sharedGroupPhotos || []).forEach((url) => {
        orderedEntries.push({
          url,
          kind: 'collective',
          label: 'صورة جماعية للمجموعة',
        });
      });
    }

    const photoUrls =
      orderedEntries.length > 0
        ? orderedEntries.map((e) => e.url)
        : conv.sharedGroupPhotos && conv.sharedGroupPhotos.length > 0
        ? [conv.petPhoto, ...conv.sharedGroupPhotos]
        : [conv.petPhoto];

    return {
      id: conv.petId,
      name: conv.petName,
      species: conv.groupMembers?.[0]?.species || 'cat',
      breed: conv.groupMembers?.[0]?.breed || 'قط منزلي',
      ageYears: conv.groupMembers?.[0]?.ageYears ?? 1,
      ageMonths: conv.groupMembers?.[0]?.ageMonths ?? 0,
      color: conv.groupMembers?.map((m) => m.color).filter(Boolean).join(' / ') || '',
      gender: conv.groupMembers?.[0]?.gender || 'female',
      photos: photoUrls,
      area: conv.petLocation || 'القاهرة',
      city: conv.petLocation || 'القاهرة',
      distanceKm: 0,
      healthStatus: 'ممتازة',
      vaccinationStatus: conv.groupMembers?.[0]?.vaccinationStatus || 'fully_vaccinated',
      personality: [],
      healthNotes: '',
      status: conv.petType,
      adoptionType: conv.adoptionType,
      groupCount: conv.groupCount,
      mustAdoptTogether: conv.mustAdoptTogether,
      adoptionReason: conv.adoptionReason,
      groupMembers: conv.groupMembers,
      sharedGroupPhotos: conv.sharedGroupPhotos,
      photoEntries: orderedEntries.length > 0 ? orderedEntries : conv.photoEntries,
      ownerId: conv.otherUserId,
      ownerName: conv.otherUserName,
      ownerAvatar: conv.otherUserAvatar,
      ownerPhone: conv.otherUserPhone,
      ownerPrivacy: conv.ownerPrivacy,
      ownerShowPhone: Boolean(conv.otherUserShowPhone),
      createdAt: new Date().toISOString().split('T')[0],
    };
  }

  public getHealthRecords(petId?: string): HealthRecordItem[] {
    if (!petId) return this.healthRecords;
    return this.healthRecords.filter((r) => r.petId === petId);
  }

  public isAddPetModalVisible(): boolean {
    return this.isAddPetModalOpen;
  }

  public setAddPetModalVisible(open: boolean, petToEdit: Pet | null = null): void {
    this.isAddPetModalOpen = open;
    this.editingPet = petToEdit;
    this.notify();
  }

  public getEditingPet(): Pet | null {
    return this.editingPet;
  }

  private getColorFamilies(colorText: string): string[] {
    const norm = normalizeArabic(colorText || '');
    if (!norm) return [];
    const families: { key: string; keywords: string[] }[] = [
      { key: 'white', keywords: ['ابيض', 'ناصع', 'كريمي', 'بيج', 'سيلفر', 'اوف', 'white', 'cream'] },
      { key: 'grey', keywords: ['رمادي', 'رصاصي', 'دخاني', 'فضي', 'بلو', 'ازرق', 'grey', 'gray', 'blue', 'silver'] },
      { key: 'orange', keywords: ['مشمشي', 'برتقالي', 'ذهبي', 'اصفر', 'احمر', 'كاليكو', 'توربي', 'orange', 'golden', 'ginger'] },
      { key: 'brown', keywords: ['بني', 'شيكولاته', 'كاكاو', 'قهوه', 'سيل', 'عسلي', 'تايغر', 'brown', 'chocolate', 'seal'] },
      { key: 'black', keywords: ['اسود', 'غامق', 'فحمي', 'توكسيدو', 'black'] },
      { key: 'pattern', keywords: ['مخطط', 'تابي', 'ملون', 'ثلاثي', 'بوينت', 'point', 'tabby'] },
    ];
    const matched = families.filter((fam) => fam.keywords.some((kw) => norm.includes(kw))).map((f) => f.key);
    return matched;
  }

  private computeColorAffinity(colorA: string, colorB: string): { points: number; reason?: string } {
    const aNorm = normalizeArabic(colorA || '');
    const bNorm = normalizeArabic(colorB || '');
    if (!aNorm || !bNorm) return { points: 2 };

    const wordsA = aNorm.split(/[\s،,()]+/).filter((w) => w.length >= 2);
    const wordsB = bNorm.split(/[\s،,()]+/).filter((w) => w.length >= 2);
    if (wordsA.some((w) => wordsB.includes(w))) {
      return { points: 12, reason: 'لون متطابق ومتقارب' };
    }

    const famA = this.getColorFamilies(aNorm);
    const famB = this.getColorFamilies(bNorm);
    if (famA.some((f) => famB.includes(f))) {
      return { points: 10, reason: 'ألوان متقاربة ومناسبة وراثياً' };
    }

    const harmoniousPairs = new Set(['white:grey', 'grey:white', 'white:brown', 'brown:white', 'white:orange', 'orange:white']);
    for (const f1 of famA) {
      for (const f2 of famB) {
        if (harmoniousPairs.has(`${f1}:${f2}`)) {
          return { points: 6, reason: 'تناسق لوني جيد' };
        }
      }
    }

    return { points: 2 };
  }

  public getEffectiveDistanceKm(targetPet: Pet, refPet?: Pet): number | null {
    const targetCoords = resolveLocationCoordinates(targetPet);
    const refCoords = resolveLocationCoordinates(refPet || this.user);
    if (targetCoords && refCoords) {
      return calculateDistanceKm(refCoords, targetCoords);
    }
    return null;
  }

  private computeLocationAffinity(targetPet: Pet, userPet: Pet): { points: number; reason?: string } {
    const linA = resolveLocationLineage(userPet);
    const linB = resolveLocationLineage(targetPet);
    const distKm = this.getEffectiveDistanceKm(targetPet, userPet);

    if (linA.village && linB.village && linA.village.id === linB.village.id) {
      return {
        points: 35,
        reason: `نفس النطاق السكني (${linB.village.name})`,
      };
    }

    if (linA.city && linB.city && linA.city.id === linB.city.id) {
      return {
        points: 32,
        reason: `نفس المدينة / الحي (${linB.city.name})`,
      };
    }

    if (linA.markaz && linB.markaz && linA.markaz.id === linB.markaz.id) {
      return {
        points: 29,
        reason: `نفس المركز / القسم (${linB.markaz.name})`,
      };
    }

    if (linA.governorate && linB.governorate && linA.governorate.id === linB.governorate.id) {
      const pts =
        distKm === null ? 22 : distKm <= 8 ? 28 : distKm <= 20 ? 25 : distKm <= 45 ? 22 : 19;
      return {
        points: pts,
        reason:
          distKm !== null
            ? `نفس المحافظة (${linB.governorate.name} • ${distKm} كم)`
            : `نفس المحافظة (${linB.governorate.name})`,
      };
    }

    if (distKm !== null) {
      if (distKm <= 6) {
        return { points: 30, reason: `قريب جداً (${distKm} كم)` };
      }
      if (distKm <= 15) {
        return { points: 25, reason: `مسافة قريبة (${distKm} كم)` };
      }
      if (distKm <= 30) {
        return { points: 19, reason: `مسافة مناسبة (${distKm} كم)` };
      }
      if (distKm <= 80) {
        return { points: 11, reason: `يبعد حوالي ${distKm} كم` };
      }
      if (distKm <= 160) {
        return { points: 6 };
      }
    }
    return { points: 2 };
  }

  private computeBreedAffinity(targetPet: Pet, userPet: Pet): { points: number; reason?: string } {
    if (targetPet.species !== userPet.species) {
      return { points: -45 };
    }

    const b1 = normalizeArabic(userPet.breed || '');
    const b2 = normalizeArabic(targetPet.breed || '');
    const h1 = normalizeArabic(userPet.hybridBreed || '');
    const h2 = normalizeArabic(targetPet.hybridBreed || '');

    const coreGroups = [
      ['شيرازي', 'فارسي', 'مون فيس', 'بيكي'],
      ['بريطاني', 'british', 'سكوتش'],
      ['هيمالايا', 'شيرازي', 'بلو بوينت'],
      ['سيامي', 'تونكينيز', 'شرقي'],
      ['راغدول', 'بيرمان'],
      ['بلدي', 'ماو'],
      ['غولدن', 'لابرادور'],
      ['جيرمن', 'مالينوا'],
      ['هاسكي', 'سامويد'],
    ];

    if (b1 && b2 && (b1 === b2 || b1.includes(b2) || b2.includes(b1))) {
      return { points: 22, reason: `تطابق السلالة (${targetPet.breed})` };
    }

    for (const group of coreGroups) {
      const m1 = group.some((token) => b1.includes(token) || (h1 && h1.includes(token)));
      const m2 = group.some((token) => b2.includes(token) || (h2 && h2.includes(token)));
      if (m1 && m2) {
        return { points: 17, reason: `توافق عالٍ بين السلالات (${targetPet.breed})` };
      }
    }

    if ((h1 && b2.includes(h1)) || (h2 && b1.includes(h2))) {
      return { points: 15, reason: 'توافق عبر السلالة الهجينة' };
    }

    return { points: 9, reason: `نفس النوع (${targetPet.species === 'cat' ? 'قطط' : 'كلاب'})` };
  }

  // Real 6-Factor Smart Compatibility Algorithm (Gender, Location, Color, Species/Breed, Age, Health)
  public calculateCompatibility(targetPet: Pet, userPet?: Pet): { score: number; reasons: string[] } {
    if (!userPet) {
      return { score: 70, reasons: ['تقييم عام بناءً على الحالة الصحية والموقع الجغرافي'] };
    }

    let score = 0;
    const reasons: string[] = [];

    // 1. Gender (Fundamental)
    if (targetPet.status === 'mating') {
      if (targetPet.gender !== userPet.gender) {
        score += 4;
        reasons.push(`جنس مناسب (${targetPet.gender === 'female' ? 'أنثى' : 'ذكر'} مقابل ${userPet.gender === 'male' ? 'ذكر' : 'أنثى'})`);
      } else {
        score -= 40;
      }
    } else {
      score += 4;
    }

    // 2. Geographic Proximity (0 - 35)
    const loc = this.computeLocationAffinity(targetPet, userPet);
    score += loc.points;
    if (loc.reason) reasons.push(loc.reason);

    // 3. Species & Breed (8 - 22, or -45 cross-species)
    const breedMatch = this.computeBreedAffinity(targetPet, userPet);
    score += breedMatch.points;
    if (breedMatch.reason) reasons.push(breedMatch.reason);

    // 4. Color Proximity (2 - 12)
    const colorMatch = this.computeColorAffinity(userPet.color, targetPet.color);
    score += colorMatch.points;
    if (colorMatch.reason) reasons.push(colorMatch.reason);

    // 5. Age Compatibility (0 - 12, maturity penalty if too young)
    const months1 = (userPet.ageYears || 0) * 12 + (userPet.ageMonths || 0);
    const months2 = (targetPet.ageYears || 0) * 12 + (targetPet.ageMonths || 0);
    const diffMonths = Math.abs(months1 - months2);
    if (months2 > 0 && months2 < 8) {
      score -= 10;
    } else if (diffMonths <= 8) {
      score += 12;
      reasons.push('تقارب ممتاز في العمر');
    } else if (diffMonths <= 18) {
      score += 9;
      reasons.push('عمر مناسب ومتقارب');
    } else if (diffMonths <= 30) {
      score += 5;
    } else {
      score += 1;
    }

    // 6. Health & Vaccination Status (0 - 15)
    if (targetPet.vaccinationStatus === 'fully_vaccinated' && userPet.vaccinationStatus === 'fully_vaccinated') {
      score += 10;
      reasons.push('كلاهما مُطعّم بالكامل وبحالة صحية متوافقة');
    } else if (targetPet.vaccinationStatus === 'fully_vaccinated') {
      score += 7;
      reasons.push('مُطعّم بالكامل');
    } else if (targetPet.vaccinationStatus === 'partially_vaccinated') {
      score += 4;
    }

    if (targetPet.healthStatus === 'ممتازة') {
      score += 5;
    } else if (targetPet.healthStatus === 'جيدة جدًا') {
      score += 3;
    }

    score = Math.max(10, Math.min(99, score));
    return { score, reasons };
  }

  private recalculateAllCompatibilities(): void {
    const primaryPet = this.getRecommendedReferencePet() || this.getPrimaryUserMatingPet() || this.userPets[0];

    this.matingPets.forEach((pet) => {
      const { score, reasons } = this.calculateCompatibility(pet, primaryPet);
      pet.compatibilityScore = score;
      pet.compatibilityReasons = reasons;
    });

    this.adoptionPets.forEach((pet) => {
      const { score, reasons } = this.calculateCompatibility(pet, primaryPet);
      pet.compatibilityScore = score;
      pet.compatibilityReasons = reasons;
    });
  }

  private hasAnyActiveCriteria(f: FilterState): boolean {
    return Boolean(
      (f.species && f.species !== 'all') ||
        (f.gender && f.gender !== 'all') ||
        (f.breed && f.breed.trim() !== '') ||
        (f.hybridBreed && f.hybridBreed.trim() !== '' && f.hybridBreed !== 'all') ||
        (f.color && f.color.trim() !== '') ||
        hasAgeRangeCriteria(f) ||
        (f.ageYears !== undefined && !Number.isNaN(f.ageYears)) ||
        (f.ageMonths !== undefined && !Number.isNaN(f.ageMonths)) ||
        (f.vaccinationStatus && f.vaccinationStatus !== 'all') ||
        (f.governorateId && f.governorateId.trim() !== '') ||
        (f.governorate && f.governorate.trim() !== '') ||
        (f.markazId && f.markazId.trim() !== '') ||
        (f.markaz && f.markaz.trim() !== '') ||
        (f.cityId && f.cityId.trim() !== '') ||
        (f.city && f.city.trim() !== '') ||
        (f.villageId && f.villageId.trim() !== '') ||
        (f.village && f.village.trim() !== '')
    );
  }

  private areBreedsRelated(breedA: string, breedB: string): boolean {
    const b1 = normalizeArabic(breedA || '');
    const b2 = normalizeArabic(breedB || '');
    if (!b1 || !b2) return false;
    const coreGroups = [
      ['شيرازي', 'فارسي', 'مون فيس', 'بيكي', 'هيمالايا'],
      ['بريطاني', 'british', 'سكوتش'],
      ['سيامي', 'تونكينيز', 'شرقي'],
      ['راغدول', 'بيرمان'],
      ['بلدي', 'ماو'],
      ['غولدن', 'لابرادور'],
      ['جيرمن', 'مالينوا'],
      ['هاسكي', 'سامويد'],
    ];
    return coreGroups.some(
      (group) => group.some((tok) => b1.includes(tok)) && group.some((tok) => b2.includes(tok))
    );
  }

  private evaluatePetAgainstFilters(
    pet: Pet,
    f: FilterState,
    mode: 'mating' | 'adoption'
  ): {
    score: number;
    matchedCount: number;
    activeCount: number;
    isExactMatch: boolean;
    realDistanceKm: number | null;
  } {
    let score = 0;
    let matchedCount = 0;
    let activeCount = 0;
    let exactMatch = true;

    const members =
      pet.adoptionType === 'group' && pet.groupMembers && pet.groupMembers.length > 0
        ? pet.groupMembers
        : null;

    // 1. Species
    if (f.species && f.species !== 'all') {
      activeCount++;
      const matchesSpecies =
        pet.species === f.species ||
        Boolean(members && members.some((m) => m.species === f.species));
      if (matchesSpecies) {
        score += 40;
        matchedCount++;
      } else {
        score -= mode === 'adoption' ? 35 : 50;
        exactMatch = false;
      }
    }

    // 2. Gender
    if (f.gender && f.gender !== 'all') {
      activeCount++;
      const matchesGender =
        pet.gender === f.gender ||
        Boolean(members && members.some((m) => m.gender === f.gender));
      if (matchesGender) {
        score += 24;
        matchedCount++;
      } else {
        exactMatch = false;
      }
    }

    // 3. Breed & Text Search (includes group members & real location names)
    if (f.breed && f.breed.trim() !== '') {
      activeCount++;
      const rawBreed = f.breed.trim();
      const qFull = normalizeArabic(rawBreed);
      const qStripped = normalizeArabic(rawBreed.replace(/\([^)]*\)/g, ''));

      const breedCandidates = [
        pet.breed || '',
        pet.hybridBreed || '',
        ...(members ? members.map((m) => `${m.breed || ''} ${m.hybridBreed || ''}`) : []),
      ];
      const petLineageForText = resolveLocationLineage(pet);
      const extraTextCandidates = [
        pet.name || '',
        pet.color || '',
        petLineageForText.governorate?.name || pet.governorate || '',
        petLineageForText.markaz?.name || pet.markaz || '',
        petLineageForText.city?.name || pet.city || '',
        petLineageForText.village?.name || pet.village || '',
        pet.area || '',
        ...(members ? members.map((m) => `${m.name || ''} ${m.color || ''}`) : []),
      ];

      const exactOrSubBreed = breedCandidates.some((cand) => {
        const bNorm = normalizeArabic(cand);
        return (
          bNorm &&
          (bNorm.includes(qFull) ||
            (qStripped.length >= 2 && bNorm.includes(qStripped)) ||
            (bNorm.length >= 2 && qFull.includes(bNorm)))
        );
      });

      const exactTextFallback = extraTextCandidates.some((cand) => {
        const cNorm = normalizeArabic(cand);
        return cNorm && (cNorm.includes(qFull) || (qStripped.length >= 2 && cNorm.includes(qStripped)));
      });

      const relatedBreed =
        !exactOrSubBreed &&
        breedCandidates.some((cand) => this.areBreedsRelated(rawBreed, cand));

      if (exactOrSubBreed) {
        score += 32;
        matchedCount++;
      } else if (exactTextFallback) {
        score += 26;
        matchedCount++;
      } else if (relatedBreed) {
        score += 18;
        exactMatch = false;
      } else {
        exactMatch = false;
      }
    }

    // 4. Hybrid Breed
    if (f.hybridBreed && f.hybridBreed.trim() !== '' && f.hybridBreed !== 'all') {
      activeCount++;
      if (f.hybridBreed === 'none') {
        const isNonHybrid =
          (!pet.hybridBreed || pet.hybridBreed.trim() === '' || pet.hybridBreed === 'بدون هجين') &&
          !pet.breed.includes('هجين');
        if (isNonHybrid) {
          score += 12;
          matchedCount++;
        } else {
          exactMatch = false;
        }
      } else {
        const qHyb = normalizeArabic(f.hybridBreed.replace(/\([^)]*\)/g, ''));
        const hybridTexts = [
          pet.hybridBreed || '',
          pet.breed || '',
          ...(members ? members.map((m) => `${m.hybridBreed || ''} ${m.breed || ''}`) : []),
        ];
        if (hybridTexts.some((t) => normalizeArabic(t).includes(qHyb))) {
          score += 16;
          matchedCount++;
        } else if (hybridTexts.some((t) => this.areBreedsRelated(f.hybridBreed!, t))) {
          score += 8;
          exactMatch = false;
        } else {
          exactMatch = false;
        }
      }
    }

    // 5. Color
    if (f.color && f.color.trim() !== '') {
      activeCount++;
      const colorCandidates = [
        pet.color || '',
        ...(members ? members.map((m) => m.color || '') : []),
      ].filter(Boolean);

      let bestColorPoints = 0;
      for (const c of colorCandidates) {
        const res = this.computeColorAffinity(f.color, c);
        if (res.points > bestColorPoints) bestColorPoints = res.points;
      }

      if (bestColorPoints >= 12) {
        score += 20;
        matchedCount++;
      } else if (bestColorPoints >= 10) {
        score += 14;
        exactMatch = false;
      } else if (bestColorPoints >= 6) {
        score += 7;
        exactMatch = false;
      } else {
        exactMatch = false;
      }
    }

    // 6. Age Range (من - إلى) + fallback support
    const rangeBounds = getAgeRangeMonthBounds(f.minAgeYears, f.maxAgeYears);
    const hasYearsFilter = f.ageYears !== undefined && !Number.isNaN(f.ageYears);
    const hasMonthsFilter = f.ageMonths !== undefined && !Number.isNaN(f.ageMonths);
    if (rangeBounds) {
      activeCount++;
      const agePool = members
        ? members.map((m) => getPetTotalMonths(m.ageYears, m.ageMonths))
        : [getPetTotalMonths(pet.ageYears, pet.ageMonths)];
      const withinRange = agePool.some(
        (m) => m >= rangeBounds.minMonths && m <= rangeBounds.maxMonths
      );
      if (withinRange) {
        score += 18;
        matchedCount++;
      } else {
        const minDist = Math.min(
          ...agePool.map((m) =>
            m < rangeBounds.minMonths ? rangeBounds.minMonths - m : m - rangeBounds.maxMonths
          )
        );
        if (minDist <= 6) score += 12;
        else if (minDist <= 12) score += 8;
        else if (minDist <= 24) score += 4;
        exactMatch = false;
      }
    } else if (hasYearsFilter || hasMonthsFilter) {
      activeCount++;
      const targetMonths = (hasYearsFilter ? f.ageYears! : 0) * 12 + (hasMonthsFilter ? f.ageMonths! : 0);
      const agePool = members
        ? members.map((m) => getPetTotalMonths(m.ageYears, m.ageMonths))
        : [getPetTotalMonths(pet.ageYears, pet.ageMonths)];
      const minDiff = Math.min(...agePool.map((m) => Math.abs(m - targetMonths)));

      if (minDiff === 0) {
        score += 18;
        matchedCount++;
      } else if (minDiff <= 6) {
        score += 14;
        exactMatch = false;
      } else if (minDiff <= 12) {
        score += 10;
        exactMatch = false;
      } else if (minDiff <= 24) {
        score += 5;
        exactMatch = false;
      } else {
        exactMatch = false;
      }
    }

    // 7. Vaccination Status
    if (f.vaccinationStatus && f.vaccinationStatus !== 'all') {
      activeCount++;
      const vaxPool = members ? members.map((m) => m.vaccinationStatus) : [pet.vaccinationStatus];
      if (vaxPool.some((v) => v === f.vaccinationStatus)) {
        score += 16;
        matchedCount++;
      } else if (
        f.vaccinationStatus === 'fully_vaccinated' &&
        vaxPool.some((v) => v === 'partially_vaccinated')
      ) {
        score += 8;
        exactMatch = false;
      } else {
        exactMatch = false;
      }
    }

    // 8. Real Geographic Location Hierarchy & Genuine Coordinates Distance
    const hasLocFilter = Boolean(
      (f.governorateId && f.governorateId.trim() !== '') ||
        (f.governorate && f.governorate.trim() !== '') ||
        (f.markazId && f.markazId.trim() !== '') ||
        (f.markaz && f.markaz.trim() !== '') ||
        (f.cityId && f.cityId.trim() !== '') ||
        (f.city && f.city.trim() !== '') ||
        (f.villageId && f.villageId.trim() !== '') ||
        (f.village && f.village.trim() !== '')
    );

    const petLineage = resolveLocationLineage(pet);
    const petCoords = resolveLocationCoordinates(pet);
    const filterLocInput = {
      governorateId: f.governorateId,
      markazId: f.markazId,
      cityId: f.cityId,
      villageId: f.villageId,
      locationId: f.locationId,
      governorate: f.governorate,
      markaz: f.markaz,
      city: f.city,
      village: f.village,
    };
    const filterLineage = hasLocFilter ? resolveLocationLineage(filterLocInput) : null;
    const refCoords = hasLocFilter
      ? resolveLocationCoordinates(filterLocInput)
      : resolveLocationCoordinates(this.user);

    const realDistanceKm =
      petCoords && refCoords ? calculateDistanceKm(refCoords, petCoords) : null;

    if (hasLocFilter) {
      activeCount++;
      const targetGovId = f.governorateId?.trim() || filterLineage?.governorate?.id || '';
      const targetGovName = normalizeArabic(
        (targetGovId ? getGeoNodeById(targetGovId)?.name : undefined) || f.governorate || ''
      );
      const petGovId = petLineage.governorate?.id || pet.governorateId || '';
      const petGovName = normalizeArabic(
        petLineage.governorate?.name ||
          pet.governorate ||
          findGovernorateByCity(pet.city || '') ||
          findGovernorateByCity(pet.area || '') ||
          ''
      );
      const govMatched =
        (Boolean(targetGovId) && petGovId === targetGovId) ||
        (Boolean(targetGovName) && petGovName === targetGovName);

      const hasMarkazFilter = Boolean((f.markazId && f.markazId.trim() !== '') || (f.markaz && f.markaz.trim() !== ''));
      const targetMkzId = f.markazId?.trim() || filterLineage?.markaz?.id || '';
      const targetMkzName = normalizeArabic(
        (targetMkzId ? getGeoNodeById(targetMkzId)?.name : undefined) || f.markaz || ''
      );
      const petMkzId = petLineage.markaz?.id || pet.markazId || '';
      const petMkzName = normalizeArabic(petLineage.markaz?.name || pet.markaz || '');
      const markazMatched =
        hasMarkazFilter &&
        ((Boolean(targetMkzId) && petMkzId === targetMkzId) ||
          (Boolean(targetMkzName) && petMkzName === targetMkzName));

      const hasCityFilter = Boolean((f.cityId && f.cityId.trim() !== '') || (f.city && f.city.trim() !== ''));
      const targetCityId = f.cityId?.trim() || filterLineage?.city?.id || '';
      const targetCityName = normalizeArabic(
        (targetCityId ? getGeoNodeById(targetCityId)?.name : undefined) || f.city || ''
      );
      const petCityId = petLineage.city?.id || pet.cityId || '';
      const petCityName = normalizeArabic(petLineage.city?.name || pet.city || '');
      const petAreaName = normalizeArabic(pet.area || '');
      const cityMatched =
        hasCityFilter &&
        ((Boolean(targetCityId) && petCityId === targetCityId) ||
          (Boolean(targetCityName) &&
            (petCityName.includes(targetCityName) || petAreaName.includes(targetCityName))));

      const hasVillageFilter = Boolean((f.villageId && f.villageId.trim() !== '') || (f.village && f.village.trim() !== ''));
      const targetVilId = f.villageId?.trim() || filterLineage?.village?.id || '';
      const targetVilName = normalizeArabic(
        (targetVilId ? getGeoNodeById(targetVilId)?.name : undefined) || f.village || ''
      );
      const petVilId = petLineage.village?.id || pet.villageId || '';
      const petVilName = normalizeArabic(petLineage.village?.name || pet.village || '');
      const villageMatched =
        hasVillageFilter &&
        ((Boolean(targetVilId) && petVilId === targetVilId) ||
          (Boolean(targetVilName) &&
            (petVilName.includes(targetVilName) || petAreaName.includes(targetVilName))));

      const deepestMatched = hasVillageFilter
        ? villageMatched
        : hasCityFilter
        ? cityMatched
        : hasMarkazFilter
        ? markazMatched
        : govMatched;

      if (villageMatched) {
        score += 48;
      } else if (cityMatched) {
        score += 40;
      } else if (markazMatched) {
        score += 34;
      } else if (govMatched) {
        score += 26;
      }

      if (deepestMatched) {
        matchedCount++;
      } else {
        exactMatch = false;
      }
    }

    // Real geographic distance bonus when genuine coordinates exist on both target & reference
    if (realDistanceKm !== null) {
      if (realDistanceKm <= 5) score += 18;
      else if (realDistanceKm <= 12) score += 14;
      else if (realDistanceKm <= 25) score += 10;
      else if (realDistanceKm <= 50) score += 6;
      else if (realDistanceKm <= 100) score += 3;
    }

    return {
      score,
      matchedCount,
      activeCount,
      isExactMatch: activeCount > 0 ? exactMatch : true,
      realDistanceKm,
    };
  }

  private getOwnedPetIdSet(): Set<string> {
    const ids = new Set<string>(this.userPets.map((p) => p.id));
    if (this.userGroupAdoptionListing) {
      ids.add(this.userGroupAdoptionListing.id);
    }
    return ids;
  }

  public getMatingMatchSummary(): {
    hasFilters: boolean;
    hasExactMatch: boolean;
    exactCount: number;
    totalCount: number;
  } {
    const pets = this.getFilteredMatingPets();
    const f = this.matingFilters;
    const hasFilters = this.hasAnyActiveCriteria(f) || Boolean(f.recommendedMatchEnabled);
    if (!hasFilters) {
      return {
        hasFilters: false,
        hasExactMatch: true,
        exactCount: pets.length,
        totalCount: pets.length,
      };
    }
    const exactCount = pets.filter((p) => this.evaluatePetAgainstFilters(p, f, 'mating').isExactMatch).length;
    return {
      hasFilters: true,
      hasExactMatch: exactCount > 0,
      exactCount,
      totalCount: pets.length,
    };
  }

  public getAdoptionMatchSummary(): {
    hasFilters: boolean;
    hasExactMatch: boolean;
    exactCount: number;
    totalCount: number;
  } {
    const pets = this.getFilteredAdoptionPets();
    const f = this.adoptionFilters;
    const hasFilters = this.hasAnyActiveCriteria(f);
    if (!hasFilters) {
      return {
        hasFilters: false,
        hasExactMatch: true,
        exactCount: pets.length,
        totalCount: pets.length,
      };
    }
    const exactCount = pets.filter((p) => this.evaluatePetAgainstFilters(p, f, 'adoption').isExactMatch).length;
    return {
      hasFilters: true,
      hasExactMatch: exactCount > 0,
      exactCount,
      totalCount: pets.length,
    };
  }

  // Filtered Lists — Ranked from highest compatibility/match to lowest without dropping valid candidates
  public getFilteredMatingPets(): Pet[] {
    const f = this.matingFilters;
    const isRecommended = Boolean(f.recommendedMatchEnabled);
    const refPet = isRecommended ? this.getRecommendedReferencePet() : undefined;

    const dedupedMap = new Map<string, Pet>();
    this.matingPets.forEach((pet) => {
      if (pet.status !== 'mating') return;
      if (this.isUserBlocked(pet.ownerId)) return;
      dedupedMap.set(pet.id, pet);
    });
    this.userPets.forEach((pet) => {
      if (pet.status !== 'mating') return;
      dedupedMap.set(pet.id, pet);
    });

    // Hard exclusions ONLY for invalid / impossible mating candidates:
    // - Not listed for mating / blocked user
    // - Cross-species mismatch (biological impossibility when species or reference pet is fixed)
    // - Same-gender mismatch (biological impossibility when target gender or reference pet is fixed)
    const hasExplicitAgeRange = hasAgeRangeCriteria(f);
    const eligible = Array.from(dedupedMap.values()).filter((pet) => {
      if (pet.status !== 'mating') return false;
      if (this.isUserBlocked(pet.ownerId)) return false;

      if (f.species && f.species !== 'all' && pet.species !== f.species) return false;
      if (f.gender && f.gender !== 'all' && pet.gender !== f.gender) return false;

      if (isRecommended && refPet) {
        if (pet.id === refPet.id) return false;
        if (pet.species !== refPet.species) return false;
        if (pet.gender === refPet.gender) return false;
      } else if (hasExplicitAgeRange && !petMatchesAgeRange(pet, f.minAgeYears, f.maxAgeYears)) {
        return false;
      }

      return true;
    });

    const hasFilters = this.hasAnyActiveCriteria(f);

    const ranked = eligible.map((pet) => {
      const filterEval = this.evaluatePetAgainstFilters(pet, f, 'mating');
      let compatScore = pet.compatibilityScore ?? 70;
      if (isRecommended && refPet) {
        const compat = this.calculateCompatibility(pet, refPet);
        compatScore = compat.score;
        pet.compatibilityScore = compat.score;
        pet.compatibilityReasons = compat.reasons;
      }
      const refDistKm =
        isRecommended && refPet
          ? this.getEffectiveDistanceKm(pet, refPet)
          : filterEval.realDistanceKm;

      return {
        pet,
        filterEval,
        compatScore,
        refDistKm,
      };
    });

    if (isRecommended && refPet) {
      ranked.sort((a, b) => {
        const combinedA = a.filterEval.score * 1.2 + a.compatScore;
        const combinedB = b.filterEval.score * 1.2 + b.compatScore;
        if (Math.abs(combinedB - combinedA) > 0.01) return combinedB - combinedA;

        const distA = a.refDistKm ?? Number.POSITIVE_INFINITY;
        const distB = b.refDistKm ?? Number.POSITIVE_INFINITY;
        if (distA !== distB) return distA - distB;

        return new Date(b.pet.createdAt).getTime() - new Date(a.pet.createdAt).getTime();
      });
    } else if (hasFilters) {
      ranked.sort((a, b) => {
        if (b.filterEval.matchedCount !== a.filterEval.matchedCount) {
          return b.filterEval.matchedCount - a.filterEval.matchedCount;
        }
        if (b.filterEval.score !== a.filterEval.score) {
          return b.filterEval.score - a.filterEval.score;
        }
        const distA = a.filterEval.realDistanceKm ?? Number.POSITIVE_INFINITY;
        const distB = b.filterEval.realDistanceKm ?? Number.POSITIVE_INFINITY;
        if (distA !== distB) return distA - distB;
        return new Date(b.pet.createdAt).getTime() - new Date(a.pet.createdAt).getTime();
      });
    } else if (f.sortBy === 'distance') {
      ranked.sort((a, b) => {
        const distA = a.filterEval.realDistanceKm ?? Number.POSITIVE_INFINITY;
        const distB = b.filterEval.realDistanceKm ?? Number.POSITIVE_INFINITY;
        if (distA !== distB) return distA - distB;
        return new Date(b.pet.createdAt).getTime() - new Date(a.pet.createdAt).getTime();
      });
    } else if (f.sortBy === 'newest') {
      ranked.sort(
        (a, b) => new Date(b.pet.createdAt).getTime() - new Date(a.pet.createdAt).getTime()
      );
    } else {
      // Confirmed owner rule: unfiltered default sort is oldest-first (created_at ASC, id ASC)
      ranked.sort((a, b) => {
        const diff = new Date(a.pet.createdAt).getTime() - new Date(b.pet.createdAt).getTime();
        if (diff !== 0) return diff;
        return a.pet.id < b.pet.id ? -1 : a.pet.id > b.pet.id ? 1 : 0;
      });
    }

    return ranked.map((r) => r.pet);
  }

  public getFilteredAdoptionPets(): Pet[] {
    const dedupedMap = new Map<string, Pet>();

    // 1. Discovery adoption listings (other users & any remote user listings, deduplicated below)
    this.adoptionPets.forEach((pet) => {
      if (pet.status !== 'adoption') return;
      if (this.isUserBlocked(pet.ownerId)) return;
      dedupedMap.set(pet.id, pet);
    });

    // 2. Current user's active group adoption listing (once, never duplicated)
    if (this.userGroupAdoptionListing && this.userGroupAdoptionListing.status === 'adoption') {
      dedupedMap.set(this.userGroupAdoptionListing.id, {
        ...this.userGroupAdoptionListing,
        adoptionType: 'group',
      });
    }

    // 3. Current user's independent individual adoption listings (including pets in "الاثنان معاً" mode)
    const activeGroupIdSet = new Set(this.userGroupAdoptionListing?.groupPetIds || []);
    this.userPets.forEach((pet) => {
      if (pet.status !== 'adoption') return;
      const isMemberOfActiveGroup =
        pet.adoptionType === 'group' && activeGroupIdSet.has(pet.id);
      const shouldShowIndividual = !isMemberOfActiveGroup || Boolean(pet.alsoListedIndividually);
      if (!shouldShowIndividual) return;

      // Always emit as an independent 'individual' listing keyed by pet.id (never duplicates the group ad)
      dedupedMap.set(pet.id, {
        ...pet,
        adoptionType: 'individual',
        alsoListedIndividually: undefined,
        groupCount: undefined,
        mustAdoptTogether: undefined,
        groupPetIds: undefined,
        groupMembers: undefined,
        sharedGroupPhotos: undefined,
        photoEntries: undefined,
      });
    });

    const f = this.adoptionFilters;
    const hasExplicitAgeRange = hasAgeRangeCriteria(f);
    // Hard exclusions for Adoption: status (already filtered above), blocked owners (filtered above),
    // explicit adoptionType tab separation (individual vs group) when selected, and explicit age range (من - إلى).
    const eligible = Array.from(dedupedMap.values()).filter((pet) => {
      if (f.adoptionType && f.adoptionType !== 'all') {
        if (pet.adoptionType !== f.adoptionType) return false;
      }
      if (hasExplicitAgeRange && !petMatchesAgeRange(pet, f.minAgeYears, f.maxAgeYears)) {
        return false;
      }
      return true;
    });

    const hasFilters = this.hasAnyActiveCriteria(f);
    const ranked = eligible.map((pet) => ({
      pet,
      filterEval: this.evaluatePetAgainstFilters(pet, f, 'adoption'),
    }));

    if (hasFilters) {
      ranked.sort((a, b) => {
        if (b.filterEval.matchedCount !== a.filterEval.matchedCount) {
          return b.filterEval.matchedCount - a.filterEval.matchedCount;
        }
        if (b.filterEval.score !== a.filterEval.score) {
          return b.filterEval.score - a.filterEval.score;
        }
        const distA = a.filterEval.realDistanceKm ?? Number.POSITIVE_INFINITY;
        const distB = b.filterEval.realDistanceKm ?? Number.POSITIVE_INFINITY;
        if (distA !== distB) return distA - distB;
        return new Date(b.pet.createdAt).getTime() - new Date(a.pet.createdAt).getTime();
      });
    } else if (f.sortBy === 'distance') {
      ranked.sort((a, b) => {
        const distA = a.filterEval.realDistanceKm ?? Number.POSITIVE_INFINITY;
        const distB = b.filterEval.realDistanceKm ?? Number.POSITIVE_INFINITY;
        if (distA !== distB) return distA - distB;
        return new Date(b.pet.createdAt).getTime() - new Date(a.pet.createdAt).getTime();
      });
    } else if (f.sortBy === 'newest') {
      ranked.sort(
        (a, b) => new Date(b.pet.createdAt).getTime() - new Date(a.pet.createdAt).getTime()
      );
    } else {
      // Confirmed owner rule: unfiltered default sort is oldest-first (created_at ASC, id ASC)
      ranked.sort((a, b) => {
        const diff = new Date(a.pet.createdAt).getTime() - new Date(b.pet.createdAt).getTime();
        if (diff !== 0) return diff;
        return a.pet.id < b.pet.id ? -1 : a.pet.id > b.pet.id ? 1 : 0;
      });
    }

    return ranked.map((r) => r.pet);
  }

  // Group Adoption State & Management (Strictly scoped to Adoption, never mixed with Mating)
  public getUserAdoptionPets(): Pet[] {
    return this.userPets.filter((p) => p.status === 'adoption');
  }

  public getUserGroupAdoptionListing(): Pet | null {
    return this.userGroupAdoptionListing;
  }

  public getGroupEditorPublishMode(): 'group_only' | 'both' {
    return this.groupEditorPublishMode;
  }

  public setGroupEditorPublishMode(mode: 'group_only' | 'both'): void {
    this.groupEditorPublishMode = mode;
    this.notify();
  }

  public getPendingGroupChoicePet(): Pet | null {
    if (!this.pendingGroupChoicePetId) return null;
    return this.userPets.find((p) => p.id === this.pendingGroupChoicePetId) || null;
  }

  public cancelPendingGroupChoice(): void {
    this.pendingGroupChoicePetId = null;
    this.notify();
  }

  public getIsGroupAdoptionEditorOpen(): boolean {
    return this.isGroupAdoptionEditorOpen;
  }

  public getGroupEditorPreselectIds(): string[] {
    return [...this.groupEditorPreselectIds];
  }

  public openGroupAdoptionEditor(
    preselectIds?: string[],
    publishMode?: 'group_only' | 'both'
  ): void {
    if (preselectIds && preselectIds.length > 0) {
      this.groupEditorPreselectIds = [...preselectIds];
    } else if (this.userGroupAdoptionListing?.groupPetIds?.length) {
      this.groupEditorPreselectIds = [...this.userGroupAdoptionListing.groupPetIds];
    } else {
      this.groupEditorPreselectIds = this.getUserAdoptionPets().map((p) => p.id);
    }

    if (publishMode) {
      this.groupEditorPublishMode = publishMode;
    } else if (
      this.userGroupAdoptionListing?.groupPetIds?.some((id) => {
        const p = this.userPets.find((pet) => pet.id === id);
        return Boolean(p?.alsoListedIndividually);
      })
    ) {
      this.groupEditorPublishMode = 'both';
    } else {
      this.groupEditorPublishMode = 'group_only';
    }

    this.isGroupAdoptionEditorOpen = true;
    this.notify();
  }

  public closeGroupAdoptionEditor(): void {
    this.isGroupAdoptionEditorOpen = false;
    this.groupEditorPreselectIds = [];
    this.notify();
  }

  public handleProfileAdoptionToggle(petId: string): void {
    const targetPet = this.userPets.find((p) => p.id === petId);
    if (!targetPet) return;
    if (targetPet.status === 'adoption') return;
    if (this.blockIfSupabaseOffline()) return;

    const otherAdoptionPets = this.userPets.filter((p) => p.status === 'adoption' && p.id !== petId);
    if (otherAdoptionPets.length === 0 && !this.userGroupAdoptionListing) {
      const prevStatus = targetPet.status;
      const prevAdoptionType = targetPet.adoptionType;
      const prevAlso = targetPet.alsoListedIndividually;
      targetPet.status = 'adoption';
      targetPet.adoptionType = 'individual';
      targetPet.alsoListedIndividually = false;
      this.recalculateAllCompatibilities();
      if (this.canSyncToSupabase()) {
        void upsertPetInSupabase(targetPet, this.user.id).then((res) => {
          if (!res.success) {
            targetPet.status = prevStatus;
            targetPet.adoptionType = prevAdoptionType;
            targetPet.alsoListedIndividually = prevAlso;
            this.recalculateAllCompatibilities();
            this.pushActionFeedback(
              res.errorMessage || 'ماقدرناش نحدّث حالة الأليف، جرب تاني.',
              'error'
            );
            this.notify();
          } else {
            this.persistOfflineSnapshotForCurrentUser();
          }
        });
      }
      this.notify();
      return;
    }

    // User already has another pet listed for adoption -> Ask Group vs Separate vs Both
    this.pendingGroupChoicePetId = petId;
    this.notify();
  }

  public promptGroupChoiceIfNeeded(petId: string): void {
    const otherAdoptionPets = this.userPets.filter((p) => p.status === 'adoption' && p.id !== petId);
    if (otherAdoptionPets.length > 0 || this.userGroupAdoptionListing) {
      this.pendingGroupChoicePetId = petId;
      this.notify();
    } else {
      const pet = this.userPets.find((p) => p.id === petId);
      if (pet && pet.status === 'adoption') {
        pet.adoptionType = 'individual';
        pet.alsoListedIndividually = false;
        if (this.canSyncToSupabase()) {
          void upsertPetInSupabase(pet, this.user.id);
          this.persistOfflineSnapshotForCurrentUser();
        }
        this.notify();
      }
    }
  }

  public applyAdoptionChoiceMode(petId: string, mode: AdoptionPublishMode): void {
    if (mode === 'separate') {
      this.chooseIndependentAdoption(petId);
    } else if (mode === 'both') {
      this.chooseBothAdoption(petId);
    } else {
      this.chooseGroupAdoption(petId);
    }
  }

  public chooseIndependentAdoption(petId: string): void {
    if (this.blockIfSupabaseOffline()) return;
    const targetPet = this.userPets.find((p) => p.id === petId);
    if (targetPet) {
      targetPet.status = 'adoption';
      targetPet.adoptionType = 'individual';
      targetPet.alsoListedIndividually = false;
    }
    const previousGroupId = this.userGroupAdoptionListing?.id;
    // Separate mode: dissolve any group listing so every adoption pet is displayed independently
    if (this.userGroupAdoptionListing) {
      const groupId = this.userGroupAdoptionListing.id;
      (this.userGroupAdoptionListing.groupPetIds || []).forEach((id) => {
        const p = this.userPets.find((up) => up.id === id);
        if (p && p.status === 'adoption') {
          p.adoptionType = 'individual';
          p.alsoListedIndividually = false;
        }
      });
      if (this.selectedPetForDetail?.id === groupId) {
        this.selectedPetForDetail = null;
      }
      this.userGroupAdoptionListing = null;
    }
    this.userPets.forEach((p) => {
      if (p.status === 'adoption') {
        p.adoptionType = 'individual';
        p.alsoListedIndividually = false;
      }
    });
    this.pendingGroupChoicePetId = null;
    this.recalculateAllCompatibilities();
    if (this.canSyncToSupabase()) {
      if (previousGroupId) {
        void removeGroupAdoptionInSupabase({
          groupPetId: previousGroupId,
          ownerId: this.user.id,
          updatedPets: this.userPets.filter((p) => p.status === 'adoption'),
        });
      } else if (targetPet) {
        void upsertPetInSupabase(targetPet, this.user.id);
      }
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
  }

  public chooseGroupAdoption(petId: string): void {
    const existingIds = this.userGroupAdoptionListing?.groupPetIds?.length
      ? [...this.userGroupAdoptionListing.groupPetIds]
      : this.userPets.filter((p) => p.status === 'adoption').map((p) => p.id);

    const merged = Array.from(new Set([...existingIds, petId]));
    this.pendingGroupChoicePetId = null;
    this.groupEditorPublishMode = 'group_only';
    this.groupEditorPreselectIds = merged;
    this.isGroupAdoptionEditorOpen = true;
    this.notify();
  }

  public chooseBothAdoption(petId: string): void {
    const existingIds = this.userGroupAdoptionListing?.groupPetIds?.length
      ? [...this.userGroupAdoptionListing.groupPetIds]
      : this.userPets.filter((p) => p.status === 'adoption').map((p) => p.id);

    const merged = Array.from(new Set([...existingIds, petId]));
    this.pendingGroupChoicePetId = null;
    this.groupEditorPublishMode = 'both';
    this.groupEditorPreselectIds = merged;
    this.isGroupAdoptionEditorOpen = true;
    this.notify();
  }

  public saveGroupAdoptionListing(config: {
    orderedPetIds: string[];
    memberPhotosByPetId: Record<string, string[]>;
    sharedGroupPhotos: string[];
    mustAdoptTogether: boolean;
    adoptionReason: string;
    publishMode?: 'group_only' | 'both';
  }): boolean {
    if (this.blockIfSupabaseOffline()) return false;
    const publishMode = config.publishMode ?? this.groupEditorPublishMode;
    const uniqueOrderedIds = Array.from(new Set(config.orderedPetIds));
    const selectedPets = uniqueOrderedIds
      .map((id) => this.userPets.find((p) => p.id === id))
      .filter((p): p is Pet => Boolean(p));

    if (selectedPets.length < 2) return false;

    const members: GroupAdoptionMember[] = selectedPets.map((p) => {
      const rawIndividual = (config.memberPhotosByPetId[p.id] || p.photos || []).filter(Boolean);
      return {
        petId: p.id,
        name: p.name,
        species: p.species,
        breed: p.breed,
        hybridBreed: p.hybridBreed,
        ageYears: p.ageYears,
        ageMonths: p.ageMonths,
        color: p.color,
        gender: p.gender,
        vaccinationStatus: p.vaccinationStatus,
        personality: [...(p.personality || [])],
        healthNotes: p.healthNotes || '',
        individualPhotos: rawIndividual,
      };
    });

    const sharedPhotos = config.sharedGroupPhotos.filter(Boolean);
    const totalCount =
      members.reduce((acc, m) => acc + m.individualPhotos.length, 0) + sharedPhotos.length;

    if (totalCount < 1 || totalCount > 10) {
      return false;
    }

    // Build ordered photo entries:
    // Pass 1: Primary photo of each pet first so every pet's identity is immediately clear
    // Pass 2: Remaining separate photos of each pet
    // Pass 3: Optional shared collective photos at the end
    const photoEntries: GroupPhotoItem[] = [];
    members.forEach((m) => {
      if (m.individualPhotos[0] && photoEntries.length < 10) {
        photoEntries.push({
          url: m.individualPhotos[0],
          kind: 'individual',
          petId: m.petId,
          petName: m.name,
          label: `صورة منفصلة: ${m.name}`,
        });
      }
    });
    members.forEach((m) => {
      m.individualPhotos.slice(1).forEach((url) => {
        if (photoEntries.length < 10) {
          photoEntries.push({
            url,
            kind: 'individual',
            petId: m.petId,
            petName: m.name,
            label: `صورة منفصلة: ${m.name}`,
          });
        }
      });
    });
    sharedPhotos.forEach((url) => {
      if (photoEntries.length < 10) {
        photoEntries.push({
          url,
          kind: 'collective',
          label: 'صورة جماعية مشتركة',
        });
      }
    });

    const revertedPets: Pet[] = [];
    const selectedSet = new Set(selectedPets.map((p) => p.id));
    // Any pet previously in group that was unselected reverts to individual adoption if still adoption
    if (this.userGroupAdoptionListing?.groupPetIds) {
      this.userGroupAdoptionListing.groupPetIds.forEach((prevId) => {
        if (!selectedSet.has(prevId)) {
          const prevPet = this.userPets.find((p) => p.id === prevId);
          if (prevPet && prevPet.status === 'adoption') {
            prevPet.adoptionType = 'individual';
            prevPet.alsoListedIndividually = false;
            revertedPets.push(prevPet);
          }
        }
      });
    }

    selectedPets.forEach((p, idx) => {
      p.status = 'adoption';
      p.adoptionType = 'group';
      p.alsoListedIndividually = publishMode === 'both';
      if (members[idx].individualPhotos.length > 0) {
        p.photos = members[idx].individualPhotos.slice(0, 3);
      }
    });
    this.groupEditorPublishMode = publishMode;

    const primary = selectedPets[0];
    const uniqueBreeds = Array.from(new Set(members.map((m) => m.breed).filter(Boolean)));
    const uniqueColors = Array.from(new Set(members.map((m) => m.color).filter(Boolean)));
    const combinedPersonality = Array.from(
      new Set(members.flatMap((m) => m.personality).filter(Boolean))
    );

    const existingId = this.userGroupAdoptionListing?.id;
    const groupId = existingId && isValidUuid(existingId) ? existingId : generateUuid();
    this.userGroupAdoptionListing = {
      id: groupId,
      name: members.map((m) => m.name).join(' و '),
      species: primary.species,
      breed: uniqueBreeds.join(' • '),
      ageYears: primary.ageYears,
      ageMonths: primary.ageMonths,
      color: uniqueColors.join(' / '),
      gender: primary.gender,
      photos: photoEntries.map((e) => e.url),
      area: primary.area || this.user.city || 'القاهرة',
      city: primary.city || this.user.governorate || 'القاهرة',
      governorate: primary.governorate || this.user.governorate || 'القاهرة',
      markaz: primary.markaz || this.user.markaz,
      village: primary.village || this.user.village,
      governorateId: primary.governorateId || this.user.governorateId,
      markazId: primary.markazId || this.user.markazId,
      cityId: primary.cityId || this.user.cityId,
      villageId: primary.villageId || this.user.villageId,
      locationId: primary.locationId || this.user.locationId,
      lat: primary.lat ?? this.user.lat,
      lng: primary.lng ?? this.user.lng,
      distanceKm: 0,
      healthStatus: primary.healthStatus,
      vaccinationStatus: members.every((m) => m.vaccinationStatus === 'fully_vaccinated')
        ? 'fully_vaccinated'
        : members.some((m) => m.vaccinationStatus !== 'not_vaccinated')
        ? 'partially_vaccinated'
        : 'not_vaccinated',
      personality: combinedPersonality,
      healthNotes: members
        .map((m) => (m.healthNotes ? `${m.name}: ${m.healthNotes}` : ''))
        .filter(Boolean)
        .join(' | '),
      status: 'adoption',
      adoptionType: 'group',
      groupCount: members.length,
      mustAdoptTogether: config.mustAdoptTogether,
      adoptionReason: config.adoptionReason.trim() || undefined,
      groupPetIds: members.map((m) => m.petId),
      groupMembers: members,
      sharedGroupPhotos: sharedPhotos,
      photoEntries,
      ownerId: this.user.id,
      ownerName: this.user.name,
      ownerAvatar: this.user.avatar,
      ownerPhone: this.user.phone,
      ownerPrivacy: this.user.showPhoneInProfile ? 'public' : 'private',
      ownerShowPhone: Boolean(this.user.showPhoneInProfile),
      createdAt: new Date().toISOString().split('T')[0],
    };

    if (this.canSyncToSupabase()) {
      void this.syncGroupAdoptionWithStorage({
        groupPet: this.userGroupAdoptionListing,
        members,
        updatedMemberPets: selectedPets,
        revertedMemberPets: revertedPets,
        ownerId: this.user.id,
      });
      this.persistOfflineSnapshotForCurrentUser();
    }

    this.isGroupAdoptionEditorOpen = false;
    this.groupEditorPreselectIds = [];
    this.recalculateAllCompatibilities();
    this.notify();
    return true;
  }

  private async syncGroupAdoptionWithStorage(params: {
    groupPet: Pet;
    members: GroupAdoptionMember[];
    updatedMemberPets: Pet[];
    revertedMemberPets: Pet[];
    ownerId: string;
  }): Promise<void> {
    const ownerId = this.supabaseAuthUserId || params.ownerId;
    const urlMap = new Map<string, string>();
    let uploadFailureMessage: string | null = null;

    const convertList = async (list: string[], petId?: string): Promise<string[] | null> => {
      const next: string[] = [];
      for (const raw of list) {
        const clean = (raw || '').trim();
        if (!clean) continue;
        if (!isInlineOrBlobUrl(clean)) {
          next.push(clean);
          continue;
        }
        const cached = urlMap.get(clean);
        if (cached) {
          next.push(cached);
          continue;
        }
        const uploaded = await uploadPetPhotosToStorage([clean], ownerId, petId);
        const resolved = uploaded.urls[0];
        if (uploaded.errorMessage || !resolved || isInlineOrBlobUrl(resolved)) {
          uploadFailureMessage =
            uploaded.errorMessage || 'تعذر رفع إحدى صور التبني الجماعي إلى مخزن الملفات.';
          return null;
        }
        urlMap.set(clean, resolved);
        next.push(resolved);
      }
      return next;
    };

    for (const member of params.members) {
      const converted = await convertList(member.individualPhotos, member.petId);
      if (!converted) {
        this.pushActionFeedback(
          uploadFailureMessage || 'تعذر رفع صور التبني الجماعي إلى مخزن الملفات.',
          'error'
        );
        this.notify();
        return;
      }
      member.individualPhotos = converted;
    }

    const convertedShared = await convertList(
      params.groupPet.sharedGroupPhotos || [],
      params.groupPet.id
    );
    if (!convertedShared) {
      this.pushActionFeedback(
        uploadFailureMessage || 'تعذر رفع صور التبني الجماعي إلى مخزن الملفات.',
        'error'
      );
      this.notify();
      return;
    }
    params.groupPet.sharedGroupPhotos = convertedShared;

    if (params.groupPet.photoEntries) {
      params.groupPet.photoEntries = params.groupPet.photoEntries.map((entry) => ({
        ...entry,
        url: urlMap.get(entry.url) || entry.url,
      }));
    }

    const convertedPhotos = await convertList(params.groupPet.photos || [], params.groupPet.id);
    if (!convertedPhotos) {
      this.pushActionFeedback(
        uploadFailureMessage || 'تعذر رفع صور التبني الجماعي إلى مخزن الملفات.',
        'error'
      );
      this.notify();
      return;
    }
    params.groupPet.photos = convertedPhotos;

    for (const memberPet of params.updatedMemberPets) {
      memberPet.photos = memberPet.photos.map((p) => urlMap.get(p) || p);
    }

    const res = await saveGroupAdoptionInSupabase({
      ...params,
      ownerId,
    });
    if (res.success) {
      this.persistOfflineSnapshotForCurrentUser();
      this.notify();
    } else if (res.errorMessage) {
      this.pushActionFeedback(res.errorMessage, 'error');
      this.notify();
    }
  }

  public dissolveGroupAdoptionToIndependent(): void {
    if (!this.userGroupAdoptionListing) return;
    if (this.blockIfSupabaseOffline()) return;
    const groupIds = this.userGroupAdoptionListing.groupPetIds || [];
    const groupId = this.userGroupAdoptionListing.id;
    const updatedPets: Pet[] = [];

    groupIds.forEach((id) => {
      const pet = this.userPets.find((p) => p.id === id);
      if (pet) {
        pet.status = 'adoption';
        pet.adoptionType = 'individual';
        pet.alsoListedIndividually = false;
        updatedPets.push(pet);
      }
    });

    if (this.savedPetIds.has(groupId)) {
      this.savedPetIds.delete(groupId);
      if (this.canPersistLocalStorage() && typeof window !== 'undefined' && !this.isRemoteSupabaseSessionActive()) {
        localStorage.setItem('meow_saved_pets', JSON.stringify(Array.from(this.savedPetIds)));
      }
    }
    if (this.selectedPetForDetail?.id === groupId) {
      this.selectedPetForDetail = null;
    }

    this.userGroupAdoptionListing = null;
    this.isGroupAdoptionEditorOpen = false;
    this.groupEditorPreselectIds = [];
    this.groupEditorPublishMode = 'group_only';
    this.recalculateAllCompatibilities();
    if (this.canSyncToSupabase()) {
      void removeGroupAdoptionInSupabase({
        groupPetId: groupId,
        ownerId: this.user.id,
        updatedPets,
      });
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
  }

  public stopGroupListingOnly(): void {
    if (!this.userGroupAdoptionListing) return;
    if (this.blockIfSupabaseOffline()) return;
    const groupIds = this.userGroupAdoptionListing.groupPetIds || [];
    const groupId = this.userGroupAdoptionListing.id;
    const updatedPets: Pet[] = [];

    groupIds.forEach((id) => {
      const pet = this.userPets.find((p) => p.id === id);
      if (!pet) return;
      if (pet.alsoListedIndividually && pet.status === 'adoption') {
        pet.adoptionType = 'individual';
        pet.alsoListedIndividually = false;
      } else {
        pet.status = 'not_available';
        pet.adoptionType = undefined;
        pet.alsoListedIndividually = false;
      }
      updatedPets.push(pet);
    });

    if (this.savedPetIds.has(groupId)) {
      this.savedPetIds.delete(groupId);
      if (this.canPersistLocalStorage() && typeof window !== 'undefined' && !this.isRemoteSupabaseSessionActive()) {
        localStorage.setItem('meow_saved_pets', JSON.stringify(Array.from(this.savedPetIds)));
      }
    }
    if (this.selectedPetForDetail?.id === groupId) {
      this.selectedPetForDetail = null;
    }

    this.userGroupAdoptionListing = null;
    this.isGroupAdoptionEditorOpen = false;
    this.groupEditorPreselectIds = [];
    this.groupEditorPublishMode = 'group_only';
    this.recalculateAllCompatibilities();
    if (this.canSyncToSupabase()) {
      void removeGroupAdoptionInSupabase({
        groupPetId: groupId,
        ownerId: this.user.id,
        updatedPets,
      });
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
  }

  public setPetIndividualDualListing(petId: string, enabled: boolean): void {
    const pet = this.userPets.find((p) => p.id === petId);
    if (!pet) return;
    if (this.blockIfSupabaseOffline()) return;
    const isInGroup = Boolean(
      this.userGroupAdoptionListing?.groupPetIds?.includes(petId) && pet.status === 'adoption'
    );
    if (isInGroup) {
      pet.alsoListedIndividually = enabled;
    } else if (!enabled) {
      pet.status = 'not_available';
      pet.adoptionType = undefined;
      pet.alsoListedIndividually = false;
    } else {
      pet.status = 'adoption';
      pet.adoptionType = 'individual';
      pet.alsoListedIndividually = false;
    }
    this.recalculateAllCompatibilities();
    if (this.canSyncToSupabase()) {
      void upsertPetInSupabase(pet, this.user.id);
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
  }

  private removePetFromGroupListing(petId: string): void {
    if (!this.userGroupAdoptionListing?.groupPetIds?.includes(petId)) return;
    const oldGroupId = this.userGroupAdoptionListing.id;
    const hadDual = this.userGroupAdoptionListing.groupPetIds.some((id) => {
      const p = this.userPets.find((pet) => pet.id === id);
      return Boolean(p?.alsoListedIndividually);
    });
    const remainingIds = this.userGroupAdoptionListing.groupPetIds.filter((id) => id !== petId);
    const remainingPets = remainingIds
      .map((id) => this.userPets.find((p) => p.id === id))
      .filter((p): p is Pet => Boolean(p && p.status === 'adoption'));

    if (remainingPets.length < 2) {
      // Dissolve group when < 2 members remain
      remainingPets.forEach((p) => {
        p.adoptionType = 'individual';
        p.alsoListedIndividually = false;
      });
      this.userGroupAdoptionListing = null;
      if (this.canSyncToSupabase()) {
        void removeGroupAdoptionInSupabase({
          groupPetId: oldGroupId,
          ownerId: this.user.id,
          updatedPets: remainingPets,
        });
      }
      return;
    }

    const remainingMembers = (this.userGroupAdoptionListing.groupMembers || []).filter(
      (m) => m.petId !== petId && remainingPets.some((p) => p.id === m.petId)
    );
    const sharedPhotos = this.userGroupAdoptionListing.sharedGroupPhotos || [];
    const memberPhotosMap: Record<string, string[]> = {};
    remainingMembers.forEach((m) => {
      memberPhotosMap[m.petId] = m.individualPhotos;
    });

    // Rebuild if total stays >= 1, otherwise dissolve cleanly
    const total =
      remainingMembers.reduce((sum, m) => sum + m.individualPhotos.length, 0) + sharedPhotos.length;
    if (total < 1) {
      remainingPets.forEach((p) => {
        p.adoptionType = 'individual';
        p.alsoListedIndividually = false;
      });
      this.userGroupAdoptionListing = null;
      if (this.canSyncToSupabase()) {
        void removeGroupAdoptionInSupabase({
          groupPetId: oldGroupId,
          ownerId: this.user.id,
          updatedPets: remainingPets,
        });
      }
    } else {
      this.saveGroupAdoptionListing({
        orderedPetIds: remainingMembers.map((m) => m.petId),
        memberPhotosByPetId: memberPhotosMap,
        sharedGroupPhotos: sharedPhotos,
        mustAdoptTogether: Boolean(this.userGroupAdoptionListing.mustAdoptTogether),
        adoptionReason: this.userGroupAdoptionListing.adoptionReason || '',
        publishMode: hadDual ? 'both' : 'group_only',
      });
    }
  }

  // Actions
  private buildPetCandidate(petData: Partial<Pet>): {
    candidate: Pet;
    isEdit: boolean;
  } {
    const existing = this.editingPet
      ? this.userPets.find((p) => p.id === this.editingPet!.id) || this.editingPet
      : null;

    const geoInput = {
      governorateId: petData.governorateId ?? existing?.governorateId ?? this.user.governorateId,
      markazId: petData.markazId ?? existing?.markazId ?? this.user.markazId,
      cityId: petData.cityId ?? existing?.cityId ?? this.user.cityId,
      villageId: petData.villageId ?? existing?.villageId ?? this.user.villageId,
      locationId: petData.locationId ?? existing?.locationId,
      governorate: petData.governorate ?? existing?.governorate ?? this.user.governorate,
      markaz: petData.markaz ?? existing?.markaz ?? this.user.markaz,
      city: petData.city ?? existing?.city ?? this.user.city,
      village: petData.village ?? existing?.village ?? this.user.village,
      area: petData.area ?? existing?.area,
    };

    const resolvedLineage = resolveLocationLineage(geoInput);
    const coords = resolvedLineage.deepest
      ? { lat: resolvedLineage.deepest.lat, lng: resolvedLineage.deepest.lng }
      : resolveLocationCoordinates(geoInput);

    const enrichedGeo: Partial<Pet> = {
      governorateId: geoInput.governorateId || resolvedLineage.governorate?.id,
      markazId: geoInput.markazId || resolvedLineage.markaz?.id,
      cityId: geoInput.cityId || resolvedLineage.city?.id,
      villageId: geoInput.villageId || resolvedLineage.village?.id,
      locationId: geoInput.locationId || resolvedLineage.deepest?.id,
      governorate:
        geoInput.governorate || resolvedLineage.governorate?.name || this.user.governorate || 'القاهرة',
      markaz: geoInput.markaz || resolvedLineage.markaz?.name,
      city: geoInput.city || resolvedLineage.city?.name || this.user.city || 'القاهرة',
      village: geoInput.village || resolvedLineage.village?.name,
      area:
        geoInput.area ||
        geoInput.village ||
        resolvedLineage.village?.name ||
        resolvedLineage.city?.name ||
        this.user.city ||
        'القاهرة',
      lat: petData.lat ?? existing?.lat ?? coords?.lat,
      lng: petData.lng ?? existing?.lng ?? coords?.lng,
    };

    if (this.editingPet && existing) {
      const preservedPhotos =
        petData.photos && petData.photos.length > 0 ? [...petData.photos] : [...(existing.photos || [])];
      const preservedStatus = petData.status ?? existing.status;

      const updatedPet: Pet = {
        ...existing,
        ...petData,
        ...enrichedGeo,
        id: existing.id,
        photos: preservedPhotos,
        status: preservedStatus,
        healthStatus: petData.healthStatus ?? existing.healthStatus,
        personality: petData.personality ? [...petData.personality] : [...(existing.personality || [])],
        adoptionType:
          preservedStatus === 'adoption'
            ? petData.adoptionType ?? existing.adoptionType ?? 'individual'
            : undefined,
        alsoListedIndividually:
          preservedStatus === 'adoption'
            ? petData.alsoListedIndividually ?? existing.alsoListedIndividually
            : false,
      };
      return { candidate: updatedPet, isEdit: true };
    }

    const newPet: Pet = {
      id: generateUuid(),
      name: petData.name ?? '',
      species: petData.species ?? 'cat',
      breed: petData.breed ?? '',
      hybridBreed: petData.hybridBreed?.trim() || undefined,
      ageYears: petData.ageYears ?? 0,
      ageMonths: petData.ageMonths ?? 0,
      color: petData.color ?? '',
      gender: petData.gender ?? 'male',
      photos: petData.photos && petData.photos.length > 0 ? [...petData.photos] : [],
      area: enrichedGeo.area || 'القاهرة',
      city: enrichedGeo.city || 'القاهرة',
      governorate: enrichedGeo.governorate || 'القاهرة',
      markaz: enrichedGeo.markaz,
      village: enrichedGeo.village,
      governorateId: enrichedGeo.governorateId,
      markazId: enrichedGeo.markazId,
      cityId: enrichedGeo.cityId,
      villageId: enrichedGeo.villageId,
      locationId: enrichedGeo.locationId,
      lat: enrichedGeo.lat,
      lng: enrichedGeo.lng,
      distanceKm: 0,
      healthStatus: petData.healthStatus ?? 'ممتازة',
      vaccinationStatus: petData.vaccinationStatus ?? 'not_vaccinated',
      personality: petData.personality ? [...petData.personality] : [],
      healthNotes: petData.healthNotes?.trim() ?? '',
      status: petData.status ?? 'mating',
      adoptionType: petData.status === 'adoption' ? 'individual' : undefined,
      alsoListedIndividually: false,
      ownerId: this.user.id,
      ownerName: this.user.name,
      ownerAvatar: this.user.avatar,
      ownerPhone: this.user.phone,
      ownerPrivacy: this.user.showPhoneInProfile ? 'public' : 'private',
      ownerShowPhone: Boolean(this.user.showPhoneInProfile),
      createdAt: new Date().toISOString().split('T')[0],
    };
    return { candidate: newPet, isEdit: false };
  }

  private commitPetLocally(pet: Pet, isEdit: boolean): Pet {
    if (isEdit) {
      const index = this.userPets.findIndex((p) => p.id === pet.id);
      if (index !== -1) {
        this.userPets[index] = pet;
      } else {
        this.userPets.push(pet);
      }
      this.editingPet = null;

      if (pet.status !== 'adoption') {
        this.removePetFromGroupListing(pet.id);
      } else if (
        this.userGroupAdoptionListing &&
        this.userGroupAdoptionListing.groupPetIds?.includes(pet.id)
      ) {
        const memberPhotosMap: Record<string, string[]> = {};
        (this.userGroupAdoptionListing.groupMembers || []).forEach((m) => {
          memberPhotosMap[m.petId] =
            m.petId === pet.id ? pet.photos.slice(0, 3) : m.individualPhotos;
        });
        const hadDual = this.userGroupAdoptionListing.groupPetIds.some((id) => {
          const p = this.userPets.find((up) => up.id === id);
          return Boolean(p?.alsoListedIndividually);
        });
        this.saveGroupAdoptionListing({
          orderedPetIds: [...(this.userGroupAdoptionListing.groupPetIds || [])],
          memberPhotosByPetId: memberPhotosMap,
          sharedGroupPhotos: this.userGroupAdoptionListing.sharedGroupPhotos || [],
          mustAdoptTogether: Boolean(this.userGroupAdoptionListing.mustAdoptTogether),
          adoptionReason: this.userGroupAdoptionListing.adoptionReason || '',
          publishMode: hadDual ? 'both' : 'group_only',
        });
      }
    } else {
      this.userPets.push(pet);
    }

    this.recalculateAllCompatibilities();
    this.isAddPetModalOpen = false;
    return pet;
  }

  public savePet(petData: Partial<Pet>): Pet {
    const { candidate, isEdit } = this.buildPetCandidate(petData);
    this.commitPetLocally(candidate, isEdit);

    if (this.canSyncToSupabase()) {
      const ownerId = this.supabaseAuthUserId || this.user.id;
      void uploadPetPhotosToStorage(candidate.photos, ownerId, candidate.id).then(
        async (photoRes) => {
          if (photoRes.errorMessage || photoRes.urls.some((u) => isInlineOrBlobUrl(u))) {
            this.pushActionFeedback(
              photoRes.errorMessage || 'تعذر رفع صور الأليف إلى السيرفر، احتفظنا بنسختك المحلية.',
              'error'
            );
            this.notify();
            return;
          }
          if (photoRes.urls.length > 0) {
            candidate.photos = photoRes.urls;
          }
          const saveRes = await upsertPetInSupabase(candidate, ownerId);
          if (!saveRes.success && saveRes.errorMessage) {
            this.pushActionFeedback(saveRes.errorMessage, 'error');
            this.notify();
          }
        }
      );
    }

    this.notify();
    return candidate;
  }

  public async savePetAsync(
    petData: Partial<Pet>
  ): Promise<{ success: boolean; pet?: Pet; errorMessage?: string }> {
    const { candidate, isEdit } = this.buildPetCandidate(petData);

    if (this.canSyncToSupabase()) {
      if (this.isOfflineState || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        this.isOfflineState = true;
        this.notify();
        return {
          success: false,
          errorMessage: 'لا يوجد اتصال بالإنترنت',
        };
      }
      const ownerId = this.supabaseAuthUserId || this.user.id;
      const photoUpload = await uploadPetPhotosToStorage(
        candidate.photos,
        ownerId,
        candidate.id
      );
      if (photoUpload.errorMessage) {
        return {
          success: false,
          errorMessage: photoUpload.errorMessage,
        };
      }
      if (photoUpload.urls.length > 0) {
        candidate.photos = photoUpload.urls;
      }

      const res = await upsertPetInSupabase(candidate, ownerId);
      if (!res.success) {
        if (isNetworkOrOfflineError(res.errorMessage)) {
          this.isOfflineState = true;
          this.notify();
          return {
            success: false,
            errorMessage: 'لا يوجد اتصال بالإنترنت',
          };
        }
        // Keep AddPetModal open & draft untouched so user never loses entered fields/photos
        return {
          success: false,
          errorMessage: res.errorMessage || 'ماقدرناش نحفظ بيانات الأليف في قاعدة البيانات.',
        };
      }
      const finalPet = res.data ? { ...candidate, ...res.data } : candidate;
      this.commitPetLocally(finalPet, isEdit);
      this.persistOfflineSnapshotForCurrentUser();
      this.notify();
      return { success: true, pet: finalPet };
    }

    this.commitPetLocally(candidate, isEdit);
    this.notify();
    return { success: true, pet: candidate };
  }

  public getPendingDeletePet(): Pet | null {
    if (!this.pendingDeletePetId) return null;
    return this.userPets.find((p) => p.id === this.pendingDeletePetId) || null;
  }

  public requestDeletePet(petId: string): void {
    const pet = this.userPets.find((p) => p.id === petId);
    if (!pet) return;
    this.pendingDeletePetId = petId;
    this.notify();
  }

  public cancelDeletePet(): void {
    this.pendingDeletePetId = null;
    this.notify();
  }

  public confirmDeletePet(): void {
    if (!this.pendingDeletePetId) return;
    const id = this.pendingDeletePetId;
    this.pendingDeletePetId = null;
    this.deletePet(id);
  }

  public deletePet(petId: string): void {
    if (this.blockIfSupabaseOffline()) return;
    const prevUserPets = [...this.userPets];
    const prevGroupListing = this.userGroupAdoptionListing
      ? {
          ...this.userGroupAdoptionListing,
          groupPetIds: this.userGroupAdoptionListing.groupPetIds
            ? [...this.userGroupAdoptionListing.groupPetIds]
            : undefined,
          groupMembers: this.userGroupAdoptionListing.groupMembers
            ? this.userGroupAdoptionListing.groupMembers.map((m) => ({ ...m }))
            : undefined,
        }
      : null;

    this.userPets = this.userPets.filter((p) => p.id !== petId);
    if (this.pendingDeletePetId === petId) this.pendingDeletePetId = null;
    if (this.pendingStatusChange?.petId === petId) this.pendingStatusChange = null;
    this.removePetFromGroupListing(petId);
    this.recalculateAllCompatibilities();
    if (this.canSyncToSupabase()) {
      const actorId = this.supabaseAuthUserId || this.user.id;
      void softDeletePetInSupabase(petId, actorId).then((res) => {
        if (!res.success) {
          this.userPets = prevUserPets;
          this.userGroupAdoptionListing = prevGroupListing;
          this.recalculateAllCompatibilities();
          this.persistOfflineSnapshotForCurrentUser();
          this.pushActionFeedback(
            res.errorMessage || 'ماقدرناش نمسح الأليف من قاعدة البيانات، جرب تاني.',
            'error'
          );
          this.notify();
          return;
        }
        this.persistOfflineSnapshotForCurrentUser();
      });
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
  }

  public getPendingStatusChange(): { pet: Pet; targetStatus: PetStatus } | null {
    if (!this.pendingStatusChange) return null;
    const pet = this.userPets.find((p) => p.id === this.pendingStatusChange!.petId);
    if (!pet) return null;
    return { pet, targetStatus: this.pendingStatusChange.targetStatus };
  }

  public requestPetStatusChange(petId: string, targetStatus: PetStatus): void {
    const pet = this.userPets.find((p) => p.id === petId);
    if (!pet || pet.status === targetStatus) return;
    this.pendingStatusChange = { petId, targetStatus };
    this.notify();
  }

  public cancelPetStatusChange(): void {
    this.pendingStatusChange = null;
    this.notify();
  }

  public confirmPetStatusChange(): void {
    if (!this.pendingStatusChange) return;
    const { petId, targetStatus } = this.pendingStatusChange;
    this.pendingStatusChange = null;
    if (targetStatus === 'adoption') {
      this.handleProfileAdoptionToggle(petId);
    } else {
      this.setPetStatus(petId, targetStatus);
    }
  }

  public getPendingAdoptionActionConfirm(): {
    kind: 'stop_group' | 'dissolve_group' | 'stop_individual' | 'enable_individual';
    pet?: Pet;
  } | null {
    if (!this.pendingAdoptionActionConfirm) return null;
    const pet = this.pendingAdoptionActionConfirm.petId
      ? this.userPets.find((p) => p.id === this.pendingAdoptionActionConfirm!.petId)
      : undefined;
    return { kind: this.pendingAdoptionActionConfirm.kind, pet };
  }

  public requestAdoptionActionConfirm(
    kind: 'stop_group' | 'dissolve_group' | 'stop_individual' | 'enable_individual',
    petId?: string
  ): void {
    this.pendingAdoptionActionConfirm = { kind, petId };
    this.notify();
  }

  public cancelAdoptionActionConfirm(): void {
    this.pendingAdoptionActionConfirm = null;
    this.notify();
  }

  public confirmAdoptionAction(): void {
    const action = this.pendingAdoptionActionConfirm;
    if (!action) return;
    this.pendingAdoptionActionConfirm = null;
    if (action.kind === 'stop_group') {
      this.stopGroupListingOnly();
    } else if (action.kind === 'dissolve_group') {
      this.dissolveGroupAdoptionToIndependent();
    } else if (action.kind === 'stop_individual' && action.petId) {
      this.setPetIndividualDualListing(action.petId, false);
    } else if (action.kind === 'enable_individual' && action.petId) {
      this.setPetIndividualDualListing(action.petId, true);
    }
  }

  public setPetStatus(petId: string, status: PetStatus): void {
    const pet = this.userPets.find((p) => p.id === petId);
    if (!pet) return;
    if (this.blockIfSupabaseOffline()) return;

    const prevStatus = pet.status;
    const prevAdoptionType = pet.adoptionType;
    const prevAlso = pet.alsoListedIndividually;
    const hadGroupListing = Boolean(this.userGroupAdoptionListing?.groupPetIds?.includes(petId));

    pet.status = status;
    if (status !== 'adoption') {
      pet.adoptionType = undefined;
      pet.alsoListedIndividually = false;
      if (hadGroupListing) {
        this.removePetFromGroupListing(petId);
      }
    } else if (!pet.adoptionType) {
      pet.adoptionType = 'individual';
      pet.alsoListedIndividually = false;
    }
    this.recalculateAllCompatibilities();
    if (this.canSyncToSupabase()) {
      void upsertPetInSupabase(pet, this.user.id).then((res) => {
        if (!res.success) {
          pet.status = prevStatus;
          pet.adoptionType = prevAdoptionType;
          pet.alsoListedIndividually = prevAlso;
          this.recalculateAllCompatibilities();
          this.pushActionFeedback(
            res.errorMessage || 'ماقدرناش نحدّث حالة الأليف، جرب تاني.',
            'error'
          );
          this.notify();
        } else {
          this.persistOfflineSnapshotForCurrentUser();
        }
      });
    }
    this.notify();
  }

  public getShowPhoneInProfile(): boolean {
    return Boolean(this.user.showPhoneInProfile);
  }

  public setShowPhoneInProfile(show: boolean): void {
    if (this.blockIfSupabaseOffline()) return;
    const next = Boolean(show);
    this.user.showPhoneInProfile = next;
    this.user.privacyMode = next ? 'public' : 'private';
    this.user.showPhoneOnlyAfterApproval = next;

    this.userPets.forEach((p) => {
      p.ownerPrivacy = this.user.privacyMode;
      p.ownerShowPhone = next;
    });
    if (this.userGroupAdoptionListing) {
      this.userGroupAdoptionListing.ownerPrivacy = this.user.privacyMode;
      this.userGroupAdoptionListing.ownerShowPhone = next;
    }
    if (this.selectedPetForDetail && this.selectedPetForDetail.ownerId === this.user.id) {
      this.selectedPetForDetail = {
        ...this.selectedPetForDetail,
        ownerPrivacy: this.user.privacyMode,
        ownerShowPhone: next,
      };
    }

    if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
      localStorage.setItem('meow_show_phone_in_profile', next ? 'true' : 'false');
      if (this.authenticatedGoogleAccount?.uid) {
        try {
          const raw = localStorage.getItem('meow_accounts_v1');
          const accounts = raw ? (JSON.parse(raw) as Record<string, Partial<UserProfile>>) : {};
          if (accounts[this.authenticatedGoogleAccount.uid]) {
            accounts[this.authenticatedGoogleAccount.uid].showPhoneInProfile = next;
            localStorage.setItem('meow_accounts_v1', JSON.stringify(accounts));
          }
        } catch {
          // Ignore storage error
        }
      }
    }

    if (this.canSyncToSupabase()) {
      void this.persistSupabasePreferences({ showPhoneInProfile: next });
      this.persistOfflineSnapshotForCurrentUser();
    }

    this.notify();
  }

  public canRevealPetPhone(pet: Pet): boolean {
    if (!pet.ownerPhone || !pet.ownerPhone.trim()) return false;
    if (pet.ownerId === this.user.id) {
      return Boolean(this.user.showPhoneInProfile);
    }
    return Boolean(pet.ownerShowPhone === true && pet.ownerPrivacy === 'public');
  }

  public canRevealConversationPhone(conv: Conversation): boolean {
    if (!conv.otherUserPhone || !conv.otherUserPhone.trim()) return false;
    return Boolean(conv.otherUserShowPhone === true && conv.ownerPrivacy === 'public');
  }

  public updatePrivacyMode(mode: PrivacySetting): void {
    if (this.blockIfSupabaseOffline()) return;
    this.user.privacyMode = mode;
    const show = mode === 'public';
    this.user.showPhoneInProfile = show;
    this.user.showPhoneOnlyAfterApproval = show;
    this.userPets.forEach((p) => {
      p.ownerPrivacy = mode;
      p.ownerShowPhone = show;
    });
    if (this.userGroupAdoptionListing) {
      this.userGroupAdoptionListing.ownerPrivacy = mode;
      this.userGroupAdoptionListing.ownerShowPhone = show;
    }
    if (this.canPersistLocalStorage() && typeof localStorage !== 'undefined') {
      localStorage.setItem('meow_show_phone_in_profile', show ? 'true' : 'false');
    }
    if (this.canSyncToSupabase()) {
      void this.persistSupabasePreferences({ showPhoneInProfile: show });
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
  }

  public updateUserInfo(
    name: string,
    city: string,
    phone: string,
    gender?: 'male' | 'female',
    governorate?: string,
    extraLoc?: {
      governorateId?: string;
      markazId?: string;
      cityId?: string;
      villageId?: string;
      markaz?: string;
      village?: string;
    }
  ): void {
    const lineage = resolveLocationLineage({
      governorateId: extraLoc?.governorateId,
      markazId: extraLoc?.markazId,
      cityId: extraLoc?.cityId,
      villageId: extraLoc?.villageId,
      governorate: governorate ?? this.user.governorate,
      markaz: extraLoc?.markaz,
      city,
      village: extraLoc?.village,
    });
    const resolvedGov = lineage.governorate?.name || governorate || this.user.governorate || '';
    const resolvedMarkaz = lineage.markaz?.name || extraLoc?.markaz || '';
    const resolvedCity = lineage.city?.name || city;
    const resolvedVillage = lineage.village?.name || extraLoc?.village || '';
    const resolvedCoords = lineage.deepest
      ? { lat: lineage.deepest.lat, lng: lineage.deepest.lng }
      : resolveLocationCoordinates({ governorate: resolvedGov, city: resolvedCity });

    this.user.name = name;
    this.user.city = resolvedCity;
    if (resolvedGov) {
      this.user.governorate = resolvedGov;
    }
    this.user.markaz = resolvedMarkaz || undefined;
    this.user.village = resolvedVillage || undefined;
    this.user.governorateId = lineage.governorate?.id || extraLoc?.governorateId || this.user.governorateId;
    this.user.markazId = lineage.markaz?.id || extraLoc?.markazId;
    this.user.cityId = lineage.city?.id || extraLoc?.cityId;
    this.user.villageId = lineage.village?.id || extraLoc?.villageId;
    this.user.locationId = lineage.deepest?.id || this.user.locationId;
    if (resolvedCoords) {
      this.user.lat = resolvedCoords.lat;
      this.user.lng = resolvedCoords.lng;
    }
    this.user.phone = phone;
    if (gender === 'male' || gender === 'female') {
      this.user.gender = gender;
    }

    this.userPets.forEach((p) => {
      p.ownerName = name;
      p.ownerPhone = phone;
      if (extraLoc) {
        p.area = resolvedVillage || resolvedCity;
        p.city = resolvedCity;
        p.governorate = resolvedGov || p.governorate;
        p.markaz = resolvedMarkaz || undefined;
        p.village = resolvedVillage || undefined;
        p.governorateId = this.user.governorateId;
        p.markazId = this.user.markazId;
        p.cityId = this.user.cityId;
        p.villageId = this.user.villageId;
        p.locationId = this.user.locationId;
        p.lat = this.user.lat;
        p.lng = this.user.lng;
      }
    });
    if (this.userGroupAdoptionListing) {
      this.userGroupAdoptionListing.ownerName = name;
      this.userGroupAdoptionListing.ownerPhone = phone;
      if (extraLoc) {
        this.userGroupAdoptionListing.area = resolvedVillage || resolvedCity;
        this.userGroupAdoptionListing.city = resolvedCity;
        this.userGroupAdoptionListing.governorate = resolvedGov || this.userGroupAdoptionListing.governorate;
        this.userGroupAdoptionListing.markaz = resolvedMarkaz || undefined;
        this.userGroupAdoptionListing.village = resolvedVillage || undefined;
        this.userGroupAdoptionListing.governorateId = this.user.governorateId;
        this.userGroupAdoptionListing.markazId = this.user.markazId;
        this.userGroupAdoptionListing.cityId = this.user.cityId;
        this.userGroupAdoptionListing.villageId = this.user.villageId;
        this.userGroupAdoptionListing.locationId = this.user.locationId;
        this.userGroupAdoptionListing.lat = this.user.lat;
        this.userGroupAdoptionListing.lng = this.user.lng;
      }
    }

    this.persistOwnerProfileToLocalStorage();
    this.recalculateAllCompatibilities();
    if (this.canSyncToSupabase()) {
      void this.persistSupabaseAccountBundle({
        adviceDismissed: this.isAdviceDismissed,
        onboardingDone: this.onboardingStep === 'completed',
      });
    }
    this.notify();
  }

  public async saveOwnerEditWithSupabase(
    name: string,
    city: string,
    phone: string,
    gender?: 'male' | 'female',
    governorate?: string,
    extraLoc?: {
      governorateId?: string;
      markazId?: string;
      cityId?: string;
      villageId?: string;
      markaz?: string;
      village?: string;
    }
  ): Promise<{ success: boolean; errorMessage?: string }> {
    if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
      return {
        success: false,
        errorMessage: 'لا يوجد اتصال بالإنترنت',
      };
    }
    if (!this.canSyncRemotely() || !isSupabaseConfigured() || !this.canSyncToSupabase()) {
      this.updateUserInfo(name, city, phone, gender, governorate, extraLoc);
      return { success: true };
    }

    const baseSnapshot = this.getPersistableSupabaseUserProfile();
    const resolved = this.buildResolvedOwnerSnapshot(
      baseSnapshot,
      name,
      city,
      phone,
      gender,
      governorate,
      extraLoc
    );

    const writeRes = await this.enqueueSupabaseAccountWrite(async (expectedVersion) => {
      const res = await saveSupabaseUserAccountBundle(resolved.profile, {
        adviceDismissed: this.isAdviceDismissed,
        onboardingDone: this.onboardingStep === 'completed',
      });
      if (expectedVersion !== this.activeSupabaseAuthVersion) return res;
      if (res.success && res.bundle) {
        this.supabaseAccountBundle = res.bundle;
        this.supabaseAuthError = null;
      } else if (!res.success && res.errorMessage) {
        this.supabaseAuthError = res.errorMessage;
      }
      return res;
    });

    if (!writeRes || !writeRes.success) {
      return {
        success: false,
        errorMessage:
          writeRes?.errorMessage ||
          'ماقدرناش نحفظ تعديلات بيانات المالك في قاعدة البيانات. جرب تاني.',
      };
    }

    const hydratedProfile = writeRes.bundle?.profile;
    this.user = {
      ...(hydratedProfile || resolved.profile),
      governorate: hydratedProfile?.governorate || resolved.profile.governorate,
      markaz: hydratedProfile?.markaz || resolved.profile.markaz,
      village: hydratedProfile?.village || resolved.profile.village,
      governorateId: hydratedProfile?.governorateId || resolved.profile.governorateId,
      markazId: hydratedProfile?.markazId || resolved.profile.markazId,
      cityId: hydratedProfile?.cityId || resolved.profile.cityId,
      villageId: hydratedProfile?.villageId || resolved.profile.villageId,
      locationId: hydratedProfile?.locationId || resolved.profile.locationId,
      lat: hydratedProfile?.lat ?? resolved.profile.lat,
      lng: hydratedProfile?.lng ?? resolved.profile.lng,
      avatar:
        this.rawSupabaseAvatarUrl ||
        hydratedProfile?.avatar ||
        this.user.avatar ||
        DEFAULT_USER_AVATAR_FALLBACK,
    };

    this.userPets.forEach((p) => {
      p.ownerName = name;
      p.ownerPhone = phone;
      if (extraLoc) {
        p.area = resolved.resolvedVillage || resolved.resolvedCity;
        p.city = resolved.resolvedCity;
        p.governorate = resolved.resolvedGov || p.governorate;
        p.markaz = resolved.resolvedMarkaz || undefined;
        p.village = resolved.resolvedVillage || undefined;
        p.governorateId = this.user.governorateId;
        p.markazId = this.user.markazId;
        p.cityId = this.user.cityId;
        p.villageId = this.user.villageId;
        p.locationId = this.user.locationId;
        p.lat = this.user.lat;
        p.lng = this.user.lng;
      }
    });
    if (this.userGroupAdoptionListing) {
      this.userGroupAdoptionListing.ownerName = name;
      this.userGroupAdoptionListing.ownerPhone = phone;
      if (extraLoc) {
        this.userGroupAdoptionListing.area = resolved.resolvedVillage || resolved.resolvedCity;
        this.userGroupAdoptionListing.city = resolved.resolvedCity;
        this.userGroupAdoptionListing.governorate =
          resolved.resolvedGov || this.userGroupAdoptionListing.governorate;
        this.userGroupAdoptionListing.markaz = resolved.resolvedMarkaz || undefined;
        this.userGroupAdoptionListing.village = resolved.resolvedVillage || undefined;
        this.userGroupAdoptionListing.governorateId = this.user.governorateId;
        this.userGroupAdoptionListing.markazId = this.user.markazId;
        this.userGroupAdoptionListing.cityId = this.user.cityId;
        this.userGroupAdoptionListing.villageId = this.user.villageId;
        this.userGroupAdoptionListing.locationId = this.user.locationId;
        this.userGroupAdoptionListing.lat = this.user.lat;
        this.userGroupAdoptionListing.lng = this.user.lng;
      }
    }

    this.syncOwnedPetsMetadataWithUser(this.user.id);
    this.persistOwnerProfileToLocalStorage();
    this.recalculateAllCompatibilities();
    this.persistOfflineSnapshotForCurrentUser();
    this.notify();
    return { success: true };
  }

  public getGoogleAccountAvatarUrl(): string {
    return (
      this.extractGoogleAvatarFromSessionUser(this.supabaseSession?.user ?? null) ||
      (this.authenticatedGoogleAccount?.photoURL || '').trim() ||
      ''
    );
  }

  public hasCustomProfileAvatar(): boolean {
    const current = (this.user.avatar || '').trim();
    const googleAvatar = this.getGoogleAccountAvatarUrl();
    if (!current || current === DEFAULT_USER_AVATAR_FALLBACK) return false;
    return current !== googleAvatar;
  }

  public async updateUserProfileAvatar(
    nextAvatarUrl: string
  ): Promise<{ success: boolean; errorMessage?: string }> {
    const trimmed = (nextAvatarUrl || '').trim();
    const googleAvatar = this.getGoogleAccountAvatarUrl();

    if (this.canSyncToSupabase()) {
      if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت، ماقدرناش نحفظ الصورة الجديدة.')) {
        return {
          success: false,
          errorMessage: 'لا يوجد اتصال بالإنترنت، ماقدرناش نحفظ الصورة الجديدة.',
        };
      }

      let avatarToSave = trimmed;
      if (trimmed && isInlineOrBlobUrl(trimmed)) {
        const actorId = this.supabaseAuthUserId || this.user.id;
        const uploaded = await uploadImageOrPassThrough({
          bucket: AVATARS_BUCKET,
          userId: actorId,
          source: trimmed,
        });
        if (!uploaded.uploaded || !uploaded.url || isInlineOrBlobUrl(uploaded.url)) {
          const errMsg = uploaded.errorMessage || 'ماقدرناش نرفع صورة البروفايل للسيرفر.';
          this.pushActionFeedback(errMsg, 'error');
          this.notify();
          return { success: false, errorMessage: errMsg };
        }
        avatarToSave = uploaded.url;
      }

      const payloadProfile: UserProfile = {
        ...this.getPersistableSupabaseUserProfile(),
        avatar: avatarToSave,
      };
      const res = await saveSupabaseUserAccountBundle(payloadProfile, {
        onboardingDone: this.onboardingStep === 'completed',
        allowEmptyAvatar: avatarToSave === '',
      });
      if (!res.success || !res.bundle) {
        const errMsg =
          res.errorMessage || 'ماقدرناش نحفظ صورة البروفايل، وخلّينا صورتك الحالية زي ما هي.';
        this.pushActionFeedback(errMsg, 'error');
        this.notify();
        return { success: false, errorMessage: errMsg };
      }

      this.supabaseAccountBundle = res.bundle;
      const savedAvatar =
        (res.bundle.rawProfile?.avatar_url || res.bundle.profile?.avatar || trimmed).trim();
      this.rawSupabaseAvatarUrl = savedAvatar;
      this.user = {
        ...this.user,
        avatar: savedAvatar || DEFAULT_USER_AVATAR_FALLBACK,
      };
    } else {
      this.rawSupabaseAvatarUrl = trimmed;
      this.user = {
        ...this.user,
        avatar: trimmed || googleAvatar || DEFAULT_USER_AVATAR_FALLBACK,
      };
    }

    this.syncOwnedPetsMetadataWithUser(this.user.id);
    this.persistOwnerProfileToLocalStorage();
    this.persistOfflineSnapshotForCurrentUser();
    this.pushActionFeedback('تم تحديث صورة الملف الشخصي بنجاح', 'success');
    this.notify();
    return { success: true };
  }

  public async restoreGoogleProfileAvatar(): Promise<{
    success: boolean;
    errorMessage?: string;
  }> {
    const googleAvatar = this.getGoogleAccountAvatarUrl();
    if (!googleAvatar) {
      const msg = 'مفيش صورة مرتبطة بحساب Google عشان نرجّعها.';
      this.pushActionFeedback(msg, 'error');
      this.notify();
      return { success: false, errorMessage: msg };
    }
    return this.updateUserProfileAvatar(googleAvatar);
  }

  // Communication & Requests
  public sendContactRequest(targetPet: Pet, message: string, selectedUserPetId?: string): ContactRequest {
    const isMating = targetPet.status !== 'adoption';
    const userPet = isMating
      ? this.userPets.find((p) => p.id === selectedUserPetId && p.status === 'mating') ||
        this.getPrimaryUserMatingPet()
      : this.userPets.find((p) => p.id === selectedUserPetId) || this.userPets[0];

    const newRequest: ContactRequest = {
      id: generateUuid(),
      senderId: this.user.id,
      senderName: this.user.name,
      senderAvatar: this.user.avatar,
      senderPetId: userPet?.id,
      senderPetName: userPet?.name,
      senderPet: userPet,
      senderPhone: this.user.showPhoneInProfile ? this.user.phone : undefined,
      senderShowPhone: Boolean(this.user.showPhoneInProfile),
      receiverOwnerId: targetPet.ownerId,
      receiverPetId: targetPet.id,
      receiverPetName: targetPet.name,
      receiverPet: targetPet,
      message,
      type: targetPet.status === 'adoption' ? 'adoption' : 'mating',
      status: 'pending',
      isWithdrawn: false,
      timestamp: 'الآن',
    };

    if (this.isUserBlocked(targetPet.ownerId)) {
      return newRequest;
    }

    if (this.blockIfSupabaseOffline()) {
      return newRequest;
    }

    if (this.canSyncToSupabase()) {
      if (isMating && !userPet?.id) {
        return newRequest;
      }
      this.contactRequests.unshift(newRequest);
      this.selectedPetForRequest = null;
      void createContactRequestInSupabase({
        id: newRequest.id,
        senderId: this.user.id,
        receiverId: targetPet.ownerId,
        senderPetId: userPet?.id || null,
        receiverPetId: targetPet.id,
        type: newRequest.type,
        message,
      }).then((res) => {
        if (!res.success) {
          this.contactRequests = this.contactRequests.filter((r) => r.id !== newRequest.id);
          this.notify();
        } else {
          this.persistOfflineSnapshotForCurrentUser();
        }
      });
      this.notify();
      return newRequest;
    }

    this.contactRequests.unshift(newRequest);
    this.selectedPetForRequest = null;
    this.notify();
    return newRequest;
  }

  public async sendContactRequestAsync(
    targetPet: Pet,
    message: string,
    selectedUserPetId?: string
  ): Promise<{ success: boolean; request?: ContactRequest; errorMessage?: string }> {
    if (this.isUserBlocked(targetPet.ownerId)) {
      return { success: false, errorMessage: 'ماينفعش تبعت الطلب عشان الحساب ده محظور.' };
    }
    const isMating = targetPet.status !== 'adoption';
    const userPet = isMating
      ? this.userPets.find((p) => p.id === selectedUserPetId && p.status === 'mating') ||
        this.getPrimaryUserMatingPet()
      : this.userPets.find((p) => p.id === selectedUserPetId) || this.userPets[0];

    if (isMating && !userPet) {
      return {
        success: false,
        errorMessage: 'لازم تضيف أو تشغّل أليف «للتزاوج» الأول قبل ما تبعت طلب تزاوج.',
      };
    }

    const reqId = generateUuid();
    const newRequest: ContactRequest = {
      id: reqId,
      senderId: this.user.id,
      senderName: this.user.name,
      senderAvatar: this.user.avatar,
      senderPetId: userPet?.id,
      senderPetName: userPet?.name,
      senderPet: userPet,
      senderPhone: this.user.showPhoneInProfile ? this.user.phone : undefined,
      senderShowPhone: Boolean(this.user.showPhoneInProfile),
      receiverOwnerId: targetPet.ownerId,
      receiverPetId: targetPet.id,
      receiverPetName: targetPet.name,
      receiverPet: targetPet,
      message,
      type: isMating ? 'mating' : 'adoption',
      status: 'pending',
      isWithdrawn: false,
      timestamp: 'الآن',
    };

    if (this.canSyncToSupabase()) {
      if (this.isOfflineState || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        this.isOfflineState = true;
        this.notify();
        return {
          success: false,
          errorMessage: 'لا يوجد اتصال بالإنترنت',
        };
      }
      const res = await createContactRequestInSupabase({
        id: reqId,
        senderId: this.user.id,
        receiverId: targetPet.ownerId,
        senderPetId: userPet?.id || null,
        receiverPetId: targetPet.id,
        type: newRequest.type,
        message,
      });
      if (!res.success) {
        if (isNetworkOrOfflineError(res.errorMessage)) {
          this.isOfflineState = true;
          this.notify();
        }
        return {
          success: false,
          errorMessage: isNetworkOrOfflineError(res.errorMessage)
            ? 'لا يوجد اتصال بالإنترنت'
            : res.errorMessage || 'ماقدرناش نبعت طلب التواصل. جرب تاني.',
        };
      }
      this.contactRequests.unshift(newRequest);
      this.selectedPetForRequest = null;
      this.persistOfflineSnapshotForCurrentUser();
      this.notify();
      return { success: true, request: newRequest };
    }

    this.contactRequests.unshift(newRequest);
    this.selectedPetForRequest = null;
    this.notify();
    return { success: true, request: newRequest };
  }

  private markMatingGreetingSent(requestId: string): void {
    if (!requestId) return;
    this.sentMatingGreetingRequestIds.add(requestId);
    if (this.canPersistLocalStorage() && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(
          SENT_MATING_GREETINGS_STORAGE_KEY,
          JSON.stringify(Array.from(this.sentMatingGreetingRequestIds))
        );
      } catch {
        // Ignore storage errors
      }
    }
  }

  private async sendAutoMatingGreetingOnce(
    req: ContactRequest,
    conv: Conversation
  ): Promise<void> {
    // Strictly mating conversations only, and strictly sent by the approving user (receiver)
    if (req.type !== 'mating' || conv.petType !== 'mating') return;
    const actorUid = this.supabaseAuthUserId || this.user.id;
    if (req.senderId && req.senderId === actorUid) return;
    if (req.receiverOwnerId && req.receiverOwnerId !== actorUid && req.receiverOwnerId !== this.user.id) {
      return;
    }
    if (this.sentMatingGreetingRequestIds.has(req.id)) return;

    const deterministicLegacyId = `auto_mating_greeting:${req.id}`;
    if (
      conv.messages.some(
        (m) =>
          !m.deletedAt &&
          (m.legacyId === deterministicLegacyId ||
            (m.text || '').trim() === AUTO_MATING_GREETING_TEXT)
      )
    ) {
      this.markMatingGreetingSent(req.id);
      return;
    }

    // Mark sent before dispatching to prevent duplicate auto-greetings across concurrent opens/calls
    this.markMatingGreetingSent(req.id);

    const nowMs = Date.now();
    const greetingMsg: ChatMessage = {
      id: generateUuid(),
      legacyId: deterministicLegacyId,
      conversationId: conv.id,
      senderId: actorUid || conv.otherUserId,
      senderName: this.user.name || 'Meow',
      text: AUTO_MATING_GREETING_TEXT,
      type: 'text',
      timestamp: new Date(nowMs).toLocaleTimeString('ar-EG', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      createdAtMs: nowMs,
      isFromUser: true,
      status: 'sent',
      localStatus: 'sent',
    };

    conv.messages.push(greetingMsg);
    conv.lastMessage = AUTO_MATING_GREETING_TEXT;
    conv.lastMessageTime = 'الآن';
    conv.updatedAt = nowMs;
    this.notify();

    if (this.canSyncToSupabase()) {
      const sendRes = await sendExtendedChatMessageInSupabase({
        id: greetingMsg.id,
        conversationId: conv.id,
        senderId: actorUid,
        message: greetingMsg,
      });
      if (sendRes.success && sendRes.data) {
        const target = conv.messages.find((m) => m.id === greetingMsg.id);
        if (target) {
          target.id = sendRes.data.id || target.id;
          target.legacyId = sendRes.data.legacyId || deterministicLegacyId;
          target.timestamp = sendRes.data.timestamp || target.timestamp;
          target.createdAtMs = sendRes.data.createdAtMs || target.createdAtMs;
          target.status = sendRes.data.status || 'sent';
          target.localStatus = 'sent';
          this.notify();
        }
      }
    }
  }

  public approveContactRequest(requestId: string): boolean {
    if (this.approvingRequestIds.has(requestId)) return false;
    const req = this.contactRequests.find((r) => r.id === requestId);
    if (!req) return false;
    if (req.senderId === this.user.id) return false;
    if (req.receiverOwnerId && req.receiverOwnerId !== this.user.id) return false;
    if (req.status !== 'pending' || req.isWithdrawn) return false;

    const allPets = this.getAllPets();
    const receiverPet =
      req.receiverPet || allPets.find((p) => p.id === req.receiverPetId);
    const senderPet =
      req.senderPet || (req.senderPetId ? allPets.find((p) => p.id === req.senderPetId) : undefined);

    const otherUserId = req.senderId;
    if (this.isUserBlocked(otherUserId)) return false;
    if (this.blockIfSupabaseOffline()) return false;

    this.approvingRequestIds.add(requestId);

    const otherUserName = req.senderName;
    const otherUserAvatar = req.senderAvatar;
    const otherUserPhone = req.senderPhone || senderPet?.ownerPhone;
    const otherUserShowPhone = Boolean(
      req.senderShowPhone === true ||
        (senderPet?.ownerShowPhone === true && senderPet?.ownerPrivacy === 'public')
    );

    const subjectPet = receiverPet || senderPet;
    const petPhoto =
      subjectPet?.groupMembers?.[0]?.individualPhotos?.[0] ||
      subjectPet?.photos?.[0] ||
      'https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?auto=format&fit=crop&w=800&q=80';
    const petLocationParts = Array.from(
      new Set(
        [subjectPet?.area, subjectPet?.city, subjectPet?.governorate]
          .map((s) => (s || '').trim())
          .filter(Boolean)
      )
    );
    const petLocation = petLocationParts.join('، ');
    const isGroupSubject =
      subjectPet?.status === 'adoption' && subjectPet?.adoptionType === 'group';
    const groupNamesSummary = isGroupSubject
      ? (subjectPet.groupMembers || []).map((m) => m.name).filter(Boolean).join('، ')
      : '';
    const groupRuleText = isGroupSubject
      ? subjectPet.mustAdoptTogether
        ? 'لازم تبني المجموعة كلها مع بعض'
        : 'متاح التبني مع بعض أو كل واحد لوحده'
      : '';

    const previousStatus = req.status;
    req.status = 'accepted';
    this.processedRequestStatuses[req.id] = 'accepted';
    this.persistProcessedRequestStatuses();

    if (this.canSyncToSupabase()) {
      this.markNotificationsReadWhere((n) => n.targetRequestId === req.id, true);
      void respondContactRequestInSupabase(req.id, this.user.id, 'accepted')
        .then(async (res) => {
          if (!res.success) {
            req.status = previousStatus;
            delete this.processedRequestStatuses[req.id];
            this.persistProcessedRequestStatuses();
            this.pushActionFeedback(
              res.errorMessage || 'ماقدرناش نأكد الموافقة على الطلب، جرب تاني.',
              'error'
            );
            this.notify();
            return;
          }
          await this.hydrateSupabaseWorkspaceForUser(this.user.id);
          const conv =
            (res.data?.conversationId
              ? this.conversations.find((c) => c.id === res.data?.conversationId)
              : undefined) ||
            this.conversations.find((c) => c.requestId === req.id) ||
            this.conversations.find(
              (c) =>
                c.otherUserId === otherUserId &&
                c.petId === (subjectPet?.id || req.receiverPetId)
            );
          if (conv) {
            this.selectedPetForDetail = null;
            this.currentTab = 'chat';
            this.chatSubTab = 'chats';
            this.setActiveConversationId(conv.id);
            await this.sendAutoMatingGreetingOnce(req, conv);
          } else {
            this.notify();
          }
        })
        .finally(() => {
          this.approvingRequestIds.delete(requestId);
        });
      this.persistOfflineSnapshotForCurrentUser();
      this.notify();
      return true;
    }

    const targetPetId = subjectPet?.id || req.receiverPetId;
    let conv = this.conversations.find(
      (c) =>
        c.requestId === requestId ||
        (c.otherUserId === otherUserId && c.petId === targetPetId)
    );
    if (!conv) {
      const now = Date.now();
      const convId = generateUuid();
      const sysText = isGroupSubject
        ? `تمت الموافقة على طلب التواصل بخصوص التبني الجماعي «${subjectPet?.name || req.receiverPetName}» (${subjectPet?.groupCount || subjectPet?.groupMembers?.length || 2} حيوانات: ${groupNamesSummary}) • ${groupRuleText}. تقدر تراجع تفاصيل كل حيوان من فوق.`
        : 'اتوافق على طلب التواصل 🐾. تقدروا تتكلموا هنا مباشرة بأمان، ورقم التليفون مش بيظهر غير لو فعلته من الخصوصية.';
      conv = {
        id: convId,
        requestId: req.id,
        otherUserId,
        otherUserName,
        otherUserAvatar,
        otherUserPhone,
        otherUserShowPhone,
        petId: subjectPet?.id || req.receiverPetId,
        petName: subjectPet?.name || req.receiverPetName,
        petPhoto,
        petType: req.type,
        lastMessage: 'اتوافق على طلب التواصل! تقدروا تتكلموا دلوقتي.',
        lastMessageTime: 'الآن',
        unreadCount: 0,
        ownerPrivacy: otherUserShowPhone ? 'public' : 'private',
        isPinned: false,
        updatedAt: now,
        adoptionType: subjectPet?.adoptionType,
        groupCount: subjectPet?.groupCount,
        mustAdoptTogether: subjectPet?.mustAdoptTogether,
        adoptionReason: subjectPet?.adoptionReason,
        petLocation: petLocation || undefined,
        groupMembers: subjectPet?.groupMembers
          ? subjectPet.groupMembers.map((m) => ({
              ...m,
              individualPhotos: [...m.individualPhotos],
              personality: [...m.personality],
            }))
          : undefined,
        sharedGroupPhotos: subjectPet?.sharedGroupPhotos ? [...subjectPet.sharedGroupPhotos] : undefined,
        photoEntries: subjectPet?.photoEntries
          ? subjectPet.photoEntries.map((e) => ({ ...e }))
          : undefined,
        messages: [
          {
            id: generateUuid(),
            conversationId: convId,
            senderId: 'system',
            senderName: 'Meow',
            text: sysText,
            timestamp: 'الآن',
            createdAtMs: now - 2,
            isFromUser: false,
          },
          {
            id: generateUuid(),
            conversationId: convId,
            senderId: req.senderId,
            senderName: req.senderName,
            text: req.message,
            timestamp: req.timestamp,
            createdAtMs: now - 1,
            isFromUser: false,
          },
        ],
      };
      this.conversations.unshift(conv);
    }

    this.selectedPetForDetail = null;
    this.currentTab = 'chat';
    this.chatSubTab = 'chats';
    this.activeConversationId = conv.id;
    conv.unreadCount = 0;
    this.markNotificationsReadWhere(
      (n) =>
        n.targetRequestId === req.id ||
        n.targetConversationId === conv!.id,
      true
    );
    const celebrated = this.triggerMatingCelebrationIfNeeded(conv);
    void this.sendAutoMatingGreetingOnce(req, conv);

    this.addNotification({
      id: `notif_approve_${req.id}`,
      type: req.type === 'mating' ? 'mating_approved' : 'adoption_approved',
      title:
        req.type === 'mating'
          ? 'تمت الموافقة على التزاوج 🎉'
          : 'تمت الموافقة على طلب التبني 🏠',
      body:
        req.type === 'mating'
          ? `مبروك! اتوافق على طلب التزاوج مع ${otherUserName} بخصوص «${conv.petName}».`
          : `اتوافق على طلب التبني مع ${otherUserName} بخصوص «${conv.petName}».`,
      read: true,
      celebrated,
      targetTab: 'chat',
      targetSubTab: 'chats',
      targetRequestId: req.id,
      targetConversationId: conv.id,
      targetPetId: conv.petId,
    });
    this.approvingRequestIds.delete(requestId);
    return true;
  }

  public rejectContactRequest(requestId: string): boolean {
    const req = this.contactRequests.find((r) => r.id === requestId);
    if (!req || req.senderId === this.user.id) return false;
    if (req.receiverOwnerId && req.receiverOwnerId !== this.user.id) return false;
    if (req.status !== 'pending' || req.isWithdrawn) return false;
    if (this.blockIfSupabaseOffline()) return false;

    const prevStatus = req.status;
    req.status = 'rejected';
    this.processedRequestStatuses[req.id] = 'rejected';
    this.persistProcessedRequestStatuses();
    this.markNotificationsReadWhere((n) => n.targetRequestId === req.id, true);
    if (this.canSyncToSupabase()) {
      void respondContactRequestInSupabase(req.id, this.user.id, 'rejected').then((res) => {
        if (!res.success) {
          req.status = prevStatus;
          delete this.processedRequestStatuses[req.id];
          this.persistProcessedRequestStatuses();
          this.pushActionFeedback(
            res.errorMessage || 'ماقدرناش نرفض الطلب دلوقتي، جرب تاني.',
            'error'
          );
          this.notify();
        } else {
          this.persistOfflineSnapshotForCurrentUser();
        }
      });
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
    return true;
  }

  public withdrawContactRequest(requestId: string): boolean {
    const req = this.contactRequests.find((r) => r.id === requestId);
    if (!req || req.senderId !== this.user.id || req.status !== 'pending' || req.isWithdrawn) {
      return false;
    }
    if (this.blockIfSupabaseOffline()) return false;
    req.isWithdrawn = true;
    req.status = 'rejected';
    if (this.canSyncToSupabase()) {
      void withdrawContactRequestInSupabase(req.id, this.user.id).then((res) => {
        if (!res.success) {
          req.isWithdrawn = false;
          req.status = 'pending';
          this.pushActionFeedback(
            res.errorMessage || 'ماقدرناش نلغي الطلب دلوقتي، جرب تاني.',
            'error'
          );
          this.notify();
        } else {
          this.persistOfflineSnapshotForCurrentUser();
        }
      });
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
    return true;
  }

  // SAVED PETS METHODS (Heart save button)
  public isPetSaved(petId: string): boolean {
    return this.savedPetIds.has(petId);
  }

  public getSavedCount(): number {
    return this.savedPetIds.size;
  }

  public toggleSavePet(
    petId: string,
    opts?: { silent?: boolean; onErrorRollback?: (savedNow: boolean) => void }
  ): boolean {
    const wasSaved = this.savedPetIds.has(petId);
    if (this.blockIfSupabaseOffline()) {
      return wasSaved;
    }
    const shouldSave = !wasSaved;
    if (wasSaved) {
      this.savedPetIds.delete(petId);
    } else {
      this.savedPetIds.add(petId);
    }
    if (this.canSyncToSupabase()) {
      void toggleSavedPetInSupabase(this.user.id, petId, shouldSave).then((res) => {
        if (!res.success) {
          if (wasSaved) {
            this.savedPetIds.add(petId);
          } else {
            this.savedPetIds.delete(petId);
          }
          this.pushActionFeedback(
            res.errorMessage || 'ماقدرناش نحدّث المحفوظات دلوقتي، جرب تاني.',
            'error'
          );
          if (opts?.onErrorRollback) {
            opts.onErrorRollback(wasSaved);
          } else {
            this.notify();
          }
        } else {
          this.persistOfflineSnapshotForCurrentUser();
        }
      });
      this.persistOfflineSnapshotForCurrentUser();
    } else if (this.canPersistLocalStorage() && typeof window !== 'undefined') {
      localStorage.setItem('meow_saved_pets', JSON.stringify(Array.from(this.savedPetIds)));
    }
    if (!opts?.silent) {
      this.notify();
    }
    return shouldSave;
  }

  public getSavedPetIds(): string[] {
    return Array.from(this.savedPetIds);
  }

  public getAllPets(): Pet[] {
    return [
      ...this.matingPets,
      ...this.adoptionPets,
      ...this.userPets,
      ...(this.userGroupAdoptionListing ? [this.userGroupAdoptionListing] : []),
    ];
  }

  public getSavedPets(): Pet[] {
    return this.getAllPets()
      .filter((p) => this.savedPetIds.has(p.id) && !this.isUserBlocked(p.ownerId))
      .map((p) => {
        if (
          p.ownerId === this.user.id &&
          p.status === 'adoption' &&
          p.alsoListedIndividually &&
          p.id !== this.userGroupAdoptionListing?.id
        ) {
          return {
            ...p,
            adoptionType: 'individual' as const,
            alsoListedIndividually: undefined,
            groupCount: undefined,
            mustAdoptTogether: undefined,
            groupPetIds: undefined,
            groupMembers: undefined,
            sharedGroupPhotos: undefined,
            photoEntries: undefined,
          };
        }
        return p;
      });
  }

  public getSavedPetsByStatus(status: 'mating' | 'adoption'): Pet[] {
    return this.getSavedPets().filter((p) => p.status === status);
  }

  public isSavedPetsVisible(): boolean {
    return this.isSavedPetsOpen;
  }

  public openSavedPetsView(subTab?: 'mating' | 'adoption' | 'clinics' | 'store'): void {
    this.isSavedPetsOpen = true;
    if (subTab) this.savedPetsSubTab = subTab;
    this.notify();
  }

  public closeSavedPetsView(): void {
    this.isSavedPetsOpen = false;
    this.notify();
  }

  public getSavedPetsSubTab(): 'mating' | 'adoption' | 'clinics' | 'store' {
    return this.savedPetsSubTab;
  }

  public setSavedPetsSubTab(
    tab: 'mating' | 'adoption' | 'clinics' | 'store',
    opts?: { silent?: boolean }
  ): void {
    this.savedPetsSubTab = tab;
    if (!opts?.silent) {
      this.notify();
    }
  }

  // Contact View
  public isContactOpen(): boolean {
    return this.isContactViewOpen;
  }

  public openContactView(): void {
    this.isContactViewOpen = true;
    this.notify();
  }

  public closeContactView(): void {
    this.isContactViewOpen = false;
    this.notify();
  }

  public sendMessage(
    payload: string | Partial<ChatMessage>,
    replyTo?: ChatMessageReply
  ): void {
    if (!this.activeConversationId) return;
    const conv = this.conversations.find((c) => c.id === this.activeConversationId);
    if (!conv || conv.isFrozen || this.isUserBlocked(conv.otherUserId)) return;

    const actorId = this.canSyncToSupabase()
      ? this.supabaseAuthUserId || this.user.id
      : this.user.id;
    const msgId = generateUuid();
    const nowMs = Date.now();
    const resolvedReply =
      typeof payload === 'string' ? replyTo : payload.replyTo ?? replyTo;
    let newMsg: ChatMessage;

    if (typeof payload === 'string') {
      if (!payload.trim()) return;
      newMsg = {
        id: msgId,
        conversationId: conv.id,
        senderId: actorId,
        senderName: this.user.name,
        text: payload.trim(),
        type: 'text',
        replyTo: resolvedReply,
        timestamp: new Date(nowMs).toLocaleTimeString('ar-EG', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        createdAtMs: nowMs,
        isFromUser: true,
        status: 'sent',
        localStatus: this.canSyncToSupabase() ? 'sending' : 'sent',
      };
    } else {
      newMsg = {
        id: msgId,
        conversationId: conv.id,
        senderId: actorId,
        senderName: this.user.name,
        text: payload.text || '',
        type: payload.type || 'text',
        fileUrl: payload.fileUrl,
        storagePath: payload.storagePath,
        fileName: payload.fileName,
        fileSize: payload.fileSize,
        audioDuration: payload.audioDuration,
        audioBlobUrl: payload.audioBlobUrl,
        stickerUrl: payload.stickerUrl,
        stickerEmoji: payload.stickerEmoji,
        stickerTitle: payload.stickerTitle,
        replyTo: resolvedReply,
        timestamp: new Date(nowMs).toLocaleTimeString('ar-EG', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        createdAtMs: nowMs,
        isFromUser: true,
        status: 'sent',
        localStatus: this.canSyncToSupabase() ? 'sending' : 'sent',
      };
    }

    conv.messages.push(newMsg);
    conv.lastMessage =
      newMsg.type === 'sticker'
        ? `🎭 ملصق: ${newMsg.stickerTitle || newMsg.stickerEmoji || 'مياو'}`
        : newMsg.type === 'image'
        ? '📷 صورة'
        : newMsg.type === 'video'
        ? '🎬 فيديو'
        : newMsg.type === 'audio'
        ? '🎤 رسالة صوتية'
        : newMsg.type === 'file'
        ? `📎 ${newMsg.fileName || 'ملف مرفق'}`
        : newMsg.text || '';
    conv.lastMessageTime = 'الآن';
    conv.updatedAt = nowMs;

    if (this.canSyncToSupabase()) {
      if (this.isNetworkCurrentlyOffline()) {
        this.isOfflineState = true;
        newMsg.localStatus = 'pending_offline';
        newMsg.localError = 'بانتظار الاتصال بالإنترنت';
        this.persistOfflineSnapshotForCurrentUser();
      } else {
        void sendExtendedChatMessageInSupabase({
          id: newMsg.id,
          conversationId: conv.id,
          senderId: actorId,
          message: newMsg,
        }).then((res) => {
          const targetMsg = conv.messages.find((m) => m.id === newMsg.id);
          if (!targetMsg) return;
          if (res.success && res.data) {
            targetMsg.status = this.getMonotonicMessageStatus(
              targetMsg.status,
              res.data.status || 'sent'
            );
            targetMsg.localStatus = 'sent';
            targetMsg.localError = undefined;
            targetMsg.timestamp = res.data.timestamp || targetMsg.timestamp;
            targetMsg.createdAtMs = res.data.createdAtMs || targetMsg.createdAtMs;
            conv.messages.sort((a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0));
            if (res.data.fileUrl) targetMsg.fileUrl = res.data.fileUrl;
            this.persistOfflineSnapshotForCurrentUser();
          } else {
            if (isNetworkOrOfflineError(res.errorMessage)) {
              this.isOfflineState = true;
              targetMsg.localStatus = 'pending_offline';
              targetMsg.localError = 'بانتظار الاتصال بالإنترنت';
              this.persistOfflineSnapshotForCurrentUser();
            } else {
              targetMsg.localStatus = 'failed';
              targetMsg.localError =
                res.errorMessage || 'ما اتبعتتش الرسالة، دوس عشان تجرب تاني.';
            }
          }
          this.notify();
        });
      }
    }
    this.notify();

    // Auto reply simulation strictly limited to local unauthenticated DEV/review sandbox mode
    if (
      (import.meta.env.DEV ||
        (typeof __MEOW_REVIEW_MODE__ !== 'undefined' && __MEOW_REVIEW_MODE__)) &&
      !this.isRemoteSupabaseSessionActive()
    ) {
      setTimeout(() => {
        if (
          !this.isUserBlocked(conv.otherUserId) &&
          this.conversations.some((c) => c.id === conv.id)
        ) {
          const replyText =
            newMsg.type === 'sticker'
              ? 'ملصق لطيف وجميل أوي 😻!'
              : newMsg.type === 'audio'
              ? 'سمعت رسالتك الصوتية، صوتك واضح 🐾.'
              : newMsg.type === 'image'
              ? 'ما شاء الله! الصورة حلوة جدًا 💛.'
              : 'أهلاً بيك! أنا موجود لو حابب نرتب معاد أو تستفسر عن أي حاجة.';

          const replyMs = Date.now();
          const replyMsg: ChatMessage = {
            id: generateUuid(),
            conversationId: conv.id,
            senderId: conv.otherUserId,
            senderName: conv.otherUserName,
            text: replyText,
            type: 'text',
            timestamp: new Date(replyMs).toLocaleTimeString('ar-EG', {
              hour: '2-digit',
              minute: '2-digit',
            }),
            createdAtMs: replyMs,
            isFromUser: false,
            status: 'read',
            localStatus: 'sent',
          };
          conv.messages.push(replyMsg);
          conv.lastMessage = replyMsg.text || '';
          conv.lastMessageTime = 'الآن';
          conv.updatedAt = replyMs;
          const isViewingConv =
            this.currentTab === 'chat' && this.activeConversationId === conv.id;
          if (!isViewingConv) {
            conv.unreadCount = (conv.unreadCount || 0) + 1;
          }
          this.addNotification({
            id: `notif_msg_${replyMsg.id}`,
            type: 'new_message',
            title: `رسالة جديدة من ${conv.otherUserName}`,
            body: replyText,
            read: isViewingConv,
            targetTab: 'chat',
            targetSubTab: 'chats',
            targetConversationId: conv.id,
            targetPetId: conv.petId,
          });
        }
      }, 1200);
    }
  }

  public async sendChatImageAttachmentAsync(params: {
    conversationId: string;
    file: File;
    caption?: string;
    replyTo?: ChatMessageReply;
    onProgress?: (percent: number) => void;
    signal?: AbortSignal;
  }): Promise<{ success: boolean; errorMessage?: string }> {
    const conv = this.conversations.find((c) => c.id === params.conversationId);
    if (!conv || this.isUserBlocked(conv.otherUserId)) {
      return { success: false, errorMessage: 'المحادثة مش متاحة دلوقتي.' };
    }
    if (conv.isFrozen) {
      return { success: false, errorMessage: 'تم إيقاف هذه المحادثة للقراءة فقط.' };
    }
    if (params.signal?.aborted) {
      return { success: false, errorMessage: 'تم إلغاء رفع الصورة.' };
    }
    if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
      return {
        success: false,
        errorMessage: 'لا يوجد اتصال بالإنترنت',
      };
    }

    const contentCheck = await validateChatAttachmentContent(
      params.file,
      params.file.type || 'image/jpeg',
      'image'
    );
    if (!contentCheck.valid) {
      return {
        success: false,
        errorMessage: contentCheck.errorMessage || 'محتوى الصورة غير صالح أو غير آمن.',
      };
    }

    params.onProgress?.(6);
    const compressed = await processImageFileForUpload(params.file, {
      maxDimension: 1280,
      quality: 0.82,
      bucket: 'chat-media',
    });
    if (!compressed.success) {
      return {
        success: false,
        errorMessage: compressed.errorMessage || 'ماقدرناش نجهز الصورة، جرب صورة تانية.',
      };
    }
    if (params.signal?.aborted) {
      return { success: false, errorMessage: 'تم إلغاء رفع الصورة.' };
    }

    const dataUrlMatch = compressed.dataUrl.match(/^data:([^;,]+);base64,(.*)$/);
    const mimeType = dataUrlMatch?.[1] || 'image/jpeg';
    let blob: Blob = params.file;
    if (dataUrlMatch?.[2]) {
      try {
        const binary = atob(dataUrlMatch[2]);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        blob = new Blob([bytes], { type: mimeType });
      } catch {
        blob = params.file;
      }
    }

    const fileSizeLabel = formatFileSize(blob.size);
    params.onProgress?.(18);

    if (this.canSyncToSupabase()) {
      const uploadRes = await uploadChatMediaInSupabase({
        conversationId: conv.id,
        senderId: this.supabaseAuthUserId || this.user.id,
        blob,
        mimeType,
        fileName: params.file.name || 'image.jpg',
        signal: params.signal,
        onProgress: (pct) => {
          params.onProgress?.(Math.min(100, Math.max(18, Math.round(18 + pct * 0.82))));
        },
      });
      if (!uploadRes.success || !uploadRes.storagePath) {
        return {
          success: false,
          errorMessage: uploadRes.errorMessage || 'ماقدرناش نرفع الصورة، جرب تاني.',
        };
      }

      this.sendMessage(
        {
          type: 'image',
          text: (params.caption || '').trim(),
          fileUrl: uploadRes.signedUrl || compressed.dataUrl,
          storagePath: uploadRes.storagePath,
          fileName: params.file.name || 'image.jpg',
          fileSize: fileSizeLabel,
        },
        params.replyTo
      );
      params.onProgress?.(100);
      return { success: true };
    }

    this.sendMessage(
      {
        type: 'image',
        text: (params.caption || '').trim(),
        fileUrl: compressed.dataUrl,
        fileName: params.file.name || 'image.jpg',
        fileSize: fileSizeLabel,
      },
      params.replyTo
    );
    params.onProgress?.(100);
    return { success: true };
  }

  public async sendChatFileAttachmentAsync(params: {
    conversationId: string;
    file: File;
    kind: 'video' | 'audio' | 'file';
    caption?: string;
    replyTo?: ChatMessageReply;
    onProgress?: (percent: number) => void;
    signal?: AbortSignal;
  }): Promise<{ success: boolean; errorMessage?: string }> {
    const conv = this.conversations.find((c) => c.id === params.conversationId);
    if (!conv || this.isUserBlocked(conv.otherUserId)) {
      return { success: false, errorMessage: 'المحادثة مش متاحة دلوقتي.' };
    }
    if (conv.isFrozen) {
      return { success: false, errorMessage: 'تم إيقاف هذه المحادثة للقراءة فقط.' };
    }
    if (params.signal?.aborted) {
      return { success: false, errorMessage: 'تم إلغاء رفع الملف.' };
    }
    if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
      return {
        success: false,
        errorMessage: 'لا يوجد اتصال بالإنترنت',
      };
    }

    const validationKind =
      params.kind === 'video' ? 'video' : params.kind === 'audio' ? 'audio' : 'document';
    const check = validateUploadedFile(params.file, validationKind, { bucket: 'chat-media' });
    if (!check.valid) {
      return {
        success: false,
        errorMessage: check.errorMessage || 'الملف ده مش مدعوم.',
      };
    }

    const contentCheck = await validateChatAttachmentContent(
      params.file,
      check.resolvedMime || params.file.type,
      params.kind
    );
    if (!contentCheck.valid) {
      return {
        success: false,
        errorMessage: contentCheck.errorMessage || 'محتوى الملف غير صالح أو غير آمن.',
      };
    }

    const fileSizeLabel = formatFileSize(params.file.size);
    params.onProgress?.(5);

    if (this.canSyncToSupabase()) {
      const uploadRes = await uploadChatMediaInSupabase({
        conversationId: conv.id,
        senderId: this.supabaseAuthUserId || this.user.id,
        blob: params.file,
        mimeType: check.resolvedMime || params.file.type,
        fileName: params.file.name,
        signal: params.signal,
        onProgress: params.onProgress,
      });
      if (!uploadRes.success || !uploadRes.storagePath) {
        return {
          success: false,
          errorMessage: uploadRes.errorMessage || 'ماقدرناش نرفع الملف، جرب تاني.',
        };
      }

      const resolvedFileUrl =
        uploadRes.signedUrl ||
        (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(params.file)
          : '');

      this.sendMessage(
        {
          type: params.kind,
          text: (params.caption || '').trim(),
          fileUrl: resolvedFileUrl || undefined,
          audioBlobUrl: params.kind === 'audio' ? resolvedFileUrl || undefined : undefined,
          storagePath: uploadRes.storagePath,
          fileName: params.file.name,
          fileSize: fileSizeLabel,
        },
        params.replyTo
      );
      params.onProgress?.(100);
      return { success: true };
    }

    const fallbackLocalUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(params.file)
        : '';

    this.sendMessage(
      {
        type: params.kind,
        text: (params.caption || '').trim(),
        fileUrl: fallbackLocalUrl || undefined,
        audioBlobUrl: params.kind === 'audio' ? fallbackLocalUrl || undefined : undefined,
        fileName: params.file.name,
        fileSize: fileSizeLabel,
      },
      params.replyTo
    );
    params.onProgress?.(100);
    return { success: true };
  }

  public async sendChatAudioAttachmentAsync(params: {
    conversationId: string;
    audioBlob: Blob;
    mimeType: string;
    duration: number;
    localPreviewUrl?: string;
    replyTo?: ChatMessageReply;
  }): Promise<{ success: boolean; errorMessage?: string }> {
    const conv = this.conversations.find((c) => c.id === params.conversationId);
    if (!conv || this.isUserBlocked(conv.otherUserId)) {
      return { success: false, errorMessage: 'المحادثة مش متاحة دلوقتي.' };
    }
    if (!params.audioBlob || params.audioBlob.size <= 0) {
      return { success: false, errorMessage: 'ما اتسجلش مقطع صوتي صالح للإرسال.' };
    }
    if (params.audioBlob.size > 10 * 1024 * 1024) {
      return { success: false, errorMessage: 'حجم الرسالة الصوتية أكبر من المسموح (10 ميجابايت).' };
    }
    const resolvedAudioMime = resolveTrustedUploadMime({
      rawMime: params.mimeType || params.audioBlob.type,
      allowedMimes: AUDIO_BUCKET_ALLOWED_MIMES,
    });
    if (!resolvedAudioMime) {
      return {
        success: false,
        errorMessage:
          'صيغة الرسالة الصوتية مش مدعومة. الصيغ المسموحة: WEBM / OGG / MP4 / M4A / MP3 / WAV / AAC / 3GP / AMR.',
      };
    }

    if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
      return {
        success: false,
        errorMessage: 'لا يوجد اتصال بالإنترنت',
      };
    }

    const duration = Math.max(1, Math.round(params.duration || 1));

    if (this.canSyncToSupabase()) {
      const uploadRes = await uploadChatMediaInSupabase({
        conversationId: conv.id,
        senderId: this.supabaseAuthUserId || this.user.id,
        blob: params.audioBlob,
        mimeType: resolvedAudioMime,
      });
      if (!uploadRes.success || !uploadRes.storagePath) {
        const errMsg = uploadRes.errorMessage || 'ماقدرناش نرفع الرسالة الصوتية، جرب تاني.';
        this.pushActionFeedback(errMsg, 'error');
        this.notify();
        return { success: false, errorMessage: errMsg };
      }

      const resolvedAudioUrl = uploadRes.signedUrl || params.localPreviewUrl || '';
      if (
        uploadRes.signedUrl &&
        params.localPreviewUrl?.startsWith('blob:') &&
        typeof URL !== 'undefined' &&
        typeof URL.revokeObjectURL === 'function'
      ) {
        try {
          URL.revokeObjectURL(params.localPreviewUrl);
        } catch {
          // Ignore object URL cleanup errors
        }
      }

      this.sendMessage(
        {
          type: 'audio',
          audioDuration: duration,
          audioBlobUrl: resolvedAudioUrl,
          fileUrl: uploadRes.signedUrl || undefined,
          storagePath: uploadRes.storagePath,
        },
        params.replyTo
      );
      return { success: true };
    }

    this.sendMessage(
      {
        type: 'audio',
        audioDuration: duration,
        audioBlobUrl: params.localPreviewUrl || '',
      },
      params.replyTo
    );
    return { success: true };
  }

  public async retryFailedMessage(
    conversationId: string,
    messageId: string
  ): Promise<void> {
    const conv = this.conversations.find((c) => c.id === conversationId);
    const targetMsg = conv?.messages.find((m) => m.id === messageId);
    if (
      !conv ||
      conv.isFrozen ||
      !targetMsg ||
      (targetMsg.localStatus !== 'failed' && targetMsg.localStatus !== 'pending_offline')
    ) {
      return;
    }
    if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
      return;
    }

    targetMsg.localStatus = 'sending';
    targetMsg.localError = undefined;
    this.notify();

    if (this.canSyncToSupabase()) {
      const actorId = this.supabaseAuthUserId || this.user.id;
      targetMsg.senderId = actorId;
      const res = await sendExtendedChatMessageInSupabase({
        id: targetMsg.id,
        conversationId: conv.id,
        senderId: actorId,
        message: targetMsg,
      });
      if (res.success && res.data) {
        targetMsg.status = this.getMonotonicMessageStatus(
          targetMsg.status,
          res.data.status || 'sent'
        );
        targetMsg.localStatus = 'sent';
        targetMsg.localError = undefined;
        targetMsg.timestamp = res.data.timestamp || targetMsg.timestamp;
        targetMsg.createdAtMs = res.data.createdAtMs || targetMsg.createdAtMs;
        conv.messages.sort((a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0));
        const latest = conv.messages[conv.messages.length - 1];
        if (latest && latest.id === targetMsg.id) {
          conv.lastMessageTime = 'الآن';
          conv.updatedAt = Math.max(conv.updatedAt ?? 0, targetMsg.createdAtMs || Date.now());
        }
        if (res.data.fileUrl) targetMsg.fileUrl = res.data.fileUrl;
        this.persistOfflineSnapshotForCurrentUser();
      } else {
        targetMsg.localStatus = 'failed';
        targetMsg.localError = res.errorMessage || 'ما اتبعتتش الرسالة، جرب تاني.';
      }
      this.notify();
      return;
    }

    targetMsg.localStatus = 'sent';
    this.notify();
  }

  public async editMessage(
    conversationId: string,
    messageId: string,
    nextText: string
  ): Promise<{ success: boolean; errorMessage?: string }> {
    const conv = this.conversations.find((c) => c.id === conversationId);
    const msg = conv?.messages.find((m) => m.id === messageId);
    if (conv?.isFrozen) {
      return { success: false, errorMessage: 'المحادثة للقراءة فقط ولا يمكن تعديل الرسائل.' };
    }
    if (
      !conv ||
      !msg ||
      !msg.isFromUser ||
      msg.senderId === 'system' ||
      msg.deletedAt ||
      (msg.type && msg.type !== 'text')
    ) {
      return { success: false, errorMessage: 'تقدر تعدّل رسائلك النصية اللي مش ممسوحة بس.' };
    }

    if (msg.localStatus === 'sending') {
      const sendingErr = 'استنى لحظة لحد ما الرسالة تتبعت وبعدين عدّلها.';
      this.pushActionFeedback(sendingErr, 'error');
      this.notify();
      return { success: false, errorMessage: sendingErr };
    }

    const trimmed = (nextText || '').trim();
    if (!trimmed) {
      return { success: false, errorMessage: 'ماينفعش تحفظ رسالة فاضية.' };
    }
    if (trimmed.length > 4000) {
      return { success: false, errorMessage: 'نص الرسالة طويل أوي (أقصى حد 4000 حرف).' };
    }

    if ((msg.text || '').trim() === trimmed) {
      return { success: true };
    }

    let confirmedText = trimmed;
    let confirmedEditedAt = new Date().toISOString();

    if (this.canSyncToSupabase() && msg.localStatus !== 'failed') {
      if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
        return {
          success: false,
          errorMessage: 'لا يوجد اتصال بالإنترنت',
        };
      }
      const actorId = this.supabaseAuthUserId || this.user.id;
      const res = await editMessageInSupabase(msg.id, actorId, trimmed);
      if (!res.success) {
        this.pushActionFeedback(
          res.errorMessage || 'ماقدرناش نعدّل الرسالة على السيرفر.',
          'error'
        );
        this.notify();
        return res;
      }
      if (res.text) confirmedText = res.text;
      if (res.editedAt) confirmedEditedAt = res.editedAt;
    }

    msg.text = confirmedText;
    msg.editedAt = confirmedEditedAt;

    const last = conv.messages[conv.messages.length - 1];
    if (last && last.id === msg.id) {
      conv.lastMessage = confirmedText;
    }
    if (this.canSyncToSupabase()) {
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
    return { success: true };
  }

  public async softDeleteMessage(
    conversationId: string,
    messageId: string
  ): Promise<{ success: boolean; errorMessage?: string }> {
    const conv = this.conversations.find((c) => c.id === conversationId);
    const msg = conv?.messages.find((m) => m.id === messageId);
    if (!conv || !msg || !msg.isFromUser || msg.senderId === 'system' || msg.deletedAt) {
      return { success: false, errorMessage: 'مش متاح مسح الرسالة دي.' };
    }

    if (msg.localStatus === 'sending') {
      const sendingErr = 'استنى لحظة لحد ما الرسالة تتبعت وبعدين امسحها.';
      this.pushActionFeedback(sendingErr, 'error');
      this.notify();
      return { success: false, errorMessage: sendingErr };
    }

    const prevStoragePath = msg.storagePath;
    let confirmedDeletedAt = new Date().toISOString();
    if (this.canSyncToSupabase() && msg.localStatus !== 'failed') {
      if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
        return {
          success: false,
          errorMessage: 'لا يوجد اتصال بالإنترنت',
        };
      }
      const actorId = this.supabaseAuthUserId || this.user.id;
      const res = await softDeleteMessageInSupabase(msg.id, actorId);
      if (!res.success) {
        this.pushActionFeedback(
          res.errorMessage || 'ماقدرناش نمسح الرسالة من السيرفر.',
          'error'
        );
        this.notify();
        return res;
      }
      if (res.deletedAt) {
        confirmedDeletedAt = res.deletedAt;
      }
    }

    if (prevStoragePath && this.canSyncToSupabase()) {
      void deleteChatMediaObjects([prevStoragePath]);
    }

    msg.deletedAt = confirmedDeletedAt;
    msg.editedAt = undefined;
    msg.text = 'اتمسحت الرسالة دي';
    msg.type = 'text';
    msg.fileUrl = undefined;
    msg.storagePath = undefined;
    msg.fileName = undefined;
    msg.audioBlobUrl = undefined;
    msg.stickerUrl = undefined;
    msg.replyTo = undefined;

    const last = conv.messages[conv.messages.length - 1];
    if (last && last.id === msg.id) {
      conv.lastMessage = 'تم مسح الرسالة';
    }
    if (this.canSyncToSupabase()) {
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
    return { success: true };
  }


  public async ensureMessageMediaUrl(
    conversationId: string,
    messageId: string
  ): Promise<string | null> {
    const conv = this.conversations.find((c) => c.id === conversationId);
    const msg = conv?.messages.find((m) => m.id === messageId);
    if (!msg?.storagePath) return msg?.fileUrl || null;
    if (!this.canSyncToSupabase()) return msg.fileUrl || null;
    const signed = await resolveChatMediaSignedUrl(msg.storagePath);
    if (signed) {
      msg.fileUrl = signed;
      this.notify();
      return signed;
    }
    return null;
  }

  public getRecentStickerIds(): string[] {
    return [...this.recentStickerIds];
  }

  public getFavoriteStickerIds(): string[] {
    return [...this.favoriteStickerIds];
  }

  public isStickerFavorite(stickerId: string): boolean {
    return this.favoriteStickerIds.includes(stickerId);
  }

  public recordRecentSticker(stickerId: string): void {
    if (!stickerId) return;
    this.recentStickerIds = [
      stickerId,
      ...this.recentStickerIds.filter((id) => id !== stickerId),
    ].slice(0, 18);
    if (this.canPersistLocalStorage() && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(
          RECENT_STICKERS_STORAGE_KEY,
          JSON.stringify(this.recentStickerIds)
        );
      } catch {
        // Ignore storage write error
      }
    }
  }

  public toggleFavoriteSticker(stickerId: string): boolean {
    if (!stickerId) return false;
    const exists = this.favoriteStickerIds.includes(stickerId);
    if (exists) {
      this.favoriteStickerIds = this.favoriteStickerIds.filter((id) => id !== stickerId);
    } else {
      this.favoriteStickerIds = [stickerId, ...this.favoriteStickerIds];
    }
    if (this.canPersistLocalStorage() && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(
          FAVORITE_STICKERS_STORAGE_KEY,
          JSON.stringify(this.favoriteStickerIds)
        );
      } catch {
        // Ignore storage write error
      }
    }
    return !exists;
  }

  public addHealthRecord(record: Omit<HealthRecordItem, 'id'>): void {
    if (this.blockIfSupabaseOffline()) return;
    const newRecord: HealthRecordItem = {
      ...record,
      id: generateUuid(),
    };
    this.healthRecords.unshift(newRecord);
    if (this.canSyncToSupabase()) {
      const actorId = this.supabaseAuthUserId || this.user.id;
      void addHealthRecordInSupabase(record, actorId).then((res) => {
        if (res.success && res.data) {
          const idx = this.healthRecords.findIndex((r) => r.id === newRecord.id);
          if (idx !== -1) {
            this.healthRecords[idx] = res.data;
            this.persistOfflineSnapshotForCurrentUser();
            this.notify();
          }
          return;
        }
        if (!res.success) {
          this.healthRecords = this.healthRecords.filter((r) => r.id !== newRecord.id);
          this.persistOfflineSnapshotForCurrentUser();
          this.pushActionFeedback(
            res.errorMessage || 'ماقدرناش نحفظ السجل الصحي، جرب تاني.',
            'error'
          );
          this.notify();
        }
      });
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.notify();
  }

  // CUSTOM STICKERS METHODS
  public getCustomStickers(): CustomStickerModel[] {
    return [...this.customStickers];
  }

  public async addCustomSticker(
    imageUrl: string,
    title?: string
  ): Promise<{ success: boolean; sticker?: CustomStickerModel; errorMessage?: string }> {
    const cleanUrl = (imageUrl || '').trim();
    if (!cleanUrl) {
      return { success: false, errorMessage: 'صورة الملصق مش صالحة.' };
    }
    if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
      return {
        success: false,
        errorMessage: 'لا يوجد اتصال بالإنترنت',
      };
    }
    const cleanTitle = (title || 'ملصق مخصص').trim() || 'ملصق مخصص';

    if (this.canSyncToSupabase()) {
      let stickerUrlToSave = cleanUrl;
      if (isInlineOrBlobUrl(cleanUrl)) {
        const actorId = this.supabaseAuthUserId || this.user.id;
        const uploaded = await uploadImageOrPassThrough({
          bucket: CUSTOM_STICKERS_BUCKET,
          userId: actorId,
          source: cleanUrl,
        });
        if (!uploaded.uploaded || !uploaded.url || isInlineOrBlobUrl(uploaded.url)) {
          return {
            success: false,
            errorMessage: uploaded.errorMessage || 'ماقدرناش نرفع صورة الملصق للسيرفر.',
          };
        }
        stickerUrlToSave = uploaded.url;
      }

      const res = await addCustomStickerInSupabase({
        userId: this.user.id,
        imageUrl: stickerUrlToSave,
        title: cleanTitle,
      });
      if (!res.success || !res.data) {
        return {
          success: false,
          errorMessage: res.errorMessage || 'ماقدرناش نحفظ الملصق المخصص.',
        };
      }
      this.customStickers = [res.data, ...this.customStickers.filter((s) => s.id !== res.data!.id)];
      this.persistOfflineSnapshotForCurrentUser();
      this.notify();
      return { success: true, sticker: res.data };
    }

    const localSticker: CustomStickerModel = {
      id: generateUuid(),
      imageUrl: cleanUrl,
      title: cleanTitle,
      createdAt: new Date().toISOString(),
    };
    this.customStickers = [localSticker, ...this.customStickers];
    if (this.canPersistLocalStorage() && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('meow_custom_stickers_v1', JSON.stringify(this.customStickers));
      } catch {
        // Ignore storage error
      }
    }
    this.notify();
    return { success: true, sticker: localSticker };
  }

  public async removeCustomSticker(stickerId: string): Promise<void> {
    if (this.blockIfSupabaseOffline()) return;
    this.customStickers = this.customStickers.filter((s) => s.id !== stickerId);
    if (this.canSyncToSupabase()) {
      await deleteCustomStickerInSupabase(this.user.id, stickerId);
      this.persistOfflineSnapshotForCurrentUser();
    } else if (this.canPersistLocalStorage() && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('meow_custom_stickers_v1', JSON.stringify(this.customStickers));
      } catch {
        // Ignore storage error
      }
    }
    this.notify();
  }

  // SUPPORT MESSAGES (Contact Us -> Supabase + Optional Attachment + Email)
  public async submitSupportMessage(
    subject: string,
    message: string,
    options?: {
      category?: SupportMessageCategory;
      attachmentFile?: File | null;
    }
  ): Promise<{
    success: boolean;
    supportMessageId?: string;
    emailSent?: boolean;
    emailStatus?: AdminEmailDeliveryStatus;
    warningMessage?: string;
    errorMessage?: string;
  }> {
    const cleanSubject = (subject || '').trim();
    const cleanMessage = (message || '').trim();
    if (!cleanSubject || !cleanMessage) {
      return { success: false, errorMessage: 'اكتب الموضوع وتفاصيل الرسالة الأول.' };
    }

    const now = Date.now();
    const category = options?.category || 'general';
    const submissionKey = `${category}::${cleanSubject.toLowerCase()}::${cleanMessage.toLowerCase()}`;

    if (this.lastSupportSubmittedAt > 0) {
      const elapsed = now - this.lastSupportSubmittedAt;
      if (this.lastSupportSubmissionKey === submissionKey && elapsed < 120_000) {
        return {
          success: false,
          errorMessage: 'انت بعت نفس الرسالة بالفعل من لحظات.',
        };
      }
      if (elapsed < 30_000) {
        const waitSec = Math.ceil((30_000 - elapsed) / 1000);
        return {
          success: false,
          errorMessage: `استنى شوية — لازم الانتظار ${waitSec} ثانية قبل ما تبعت رسالة دعم تانية.`,
        };
      }
    }

    let supportAttachmentMime: string | undefined;
    if (options?.attachmentFile) {
      const check = validateUploadedFile(options.attachmentFile, 'image', {
        bucket: SUPPORT_ATTACHMENTS_BUCKET,
      });
      if (!check.valid) {
        return {
          success: false,
          errorMessage: check.errorMessage || 'صيغة الصورة المرفقة مش مدعومة.',
        };
      }
      supportAttachmentMime = check.resolvedMime;
    }

    if (this.isReviewOrPreviewMode()) {
      this.lastSupportSubmittedAt = now;
      this.lastSupportSubmissionKey = submissionKey;
      return { success: true, emailSent: false };
    }

    if (isSupabaseConfigured() && this.canSyncRemotely()) {
      if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
        return {
          success: false,
          errorMessage: 'لا يوجد اتصال بالإنترنت',
        };
      }
      if (!this.isSupabaseAuthenticated() || !this.supabaseAuthUserId) {
        return {
          success: false,
          errorMessage: 'سجّل دخولك الأول عشان تبعت رسالة لفريق الدعم.',
        };
      }

      let attachmentPath: string | null = null;
      if (options?.attachmentFile) {
        const compressed = await processImageFileForUpload(options.attachmentFile, {
          maxDimension: 1280,
          quality: 0.82,
          bucket: SUPPORT_ATTACHMENTS_BUCKET,
        });
        if (!compressed.success) {
          return {
            success: false,
            errorMessage: compressed.errorMessage || 'ماقدرناش نجهز الصورة المرفقة.',
          };
        }
        const converted = dataUrlToBlob(compressed.dataUrl);
        const blob = converted?.blob || options.attachmentFile;
        const mimeType =
          converted?.mimeType || supportAttachmentMime || options.attachmentFile.type;
        const uploadRes = await uploadSupportAttachmentInSupabase({
          userId: this.supabaseAuthUserId,
          blob,
          mimeType,
          fileName: options.attachmentFile.name,
        });
        if (!uploadRes.success || !uploadRes.path) {
          return {
            success: false,
            errorMessage: uploadRes.errorMessage || 'ماقدرناش نرفع صورة المرفق، جرب تاني.',
          };
        }
        attachmentPath = uploadRes.path;
      }

      const resolvedEmail = (
        this.user.email ||
        this.supabaseSession?.user?.email ||
        this.authenticatedGoogleAccount?.email ||
        ''
      ).trim();
      const resolvedName = (
        this.user.name ||
        this.authenticatedGoogleAccount?.displayName ||
        'مستخدم Meow'
      ).trim();

      const res = await submitSupportMessageToSupabase({
        userId: this.supabaseAuthUserId,
        senderName: resolvedName,
        senderEmail: resolvedEmail,
        senderPhone: this.user.phone || '',
        subject: cleanSubject,
        message: cleanMessage,
        category,
        attachmentPath,
      });
      if (!res.success) {
        return {
          success: false,
          errorMessage: res.errorMessage || 'ماقدرناش نبعت رسالتك لفريق الدعم. جرب تاني.',
        };
      }

      this.lastSupportSubmittedAt = Date.now();
      this.lastSupportSubmissionKey = submissionKey;
      if (res.data?.id && res.data.emailSent === false) {
        this.enqueuePendingAdminEmailRetry('support', res.data.id);
      }
      return {
        success: true,
        supportMessageId: res.data?.id,
        emailSent: res.data?.emailSent,
        emailStatus: res.data?.emailStatus,
        warningMessage: res.data?.warningMessage,
      };
    }

    this.lastSupportSubmittedAt = now;
    this.lastSupportSubmissionKey = submissionKey;
    return { success: true };
  }

  // BLOCKED USERS METHODS
  private persistBlockedUsers(): void {
    if (this.canPersistLocalStorage() && typeof window !== 'undefined' && !this.isRemoteSupabaseSessionActive()) {
      localStorage.setItem('meow_blocked_users', JSON.stringify(this.blockedUsers));
    }
  }

  public getBlockedUsers(): BlockedUser[] {
    return [...this.blockedUsers];
  }

  public isUserBlocked(userId: string): boolean {
    if (!userId) return false;
    return this.blockedUsers.some((u) => u.userId === userId);
  }

  public getPendingBlockTarget(): PendingBlockTarget | null {
    return this.pendingBlockTarget;
  }

  public setPendingBlockTarget(target: PendingBlockTarget | null): void {
    this.pendingBlockTarget = target;
    this.notify();
  }

  public blockUser(target: PendingBlockTarget): void {
    if (!target.userId || target.userId === this.user.id) return;
    if (this.blockIfSupabaseOffline()) {
      this.pendingBlockTarget = null;
      this.notify();
      return;
    }
    if (!this.isUserBlocked(target.userId)) {
      const blockedEntry: BlockedUser = {
        userId: target.userId,
        userName: target.userName || 'مستخدم',
        userAvatar: target.userAvatar,
        petName: target.petName,
        blockedAt: new Date().toISOString().split('T')[0],
      };
      this.blockedUsers.unshift(blockedEntry);
      this.persistBlockedUsers();
      if (this.canSyncToSupabase()) {
        const actorId = this.supabaseAuthUserId || this.user.id;
        void syncBlockInSupabase(actorId, blockedEntry, false, (res) => {
          if (!res.success) {
            this.blockedUsers = this.blockedUsers.filter((u) => u.userId !== blockedEntry.userId);
            this.persistBlockedUsers();
            this.persistOfflineSnapshotForCurrentUser();
            this.pushActionFeedback(
              res.errorMessage || 'ماقدرناش ننفذ الحظر على السيرفر، جرب تاني.',
              'error'
            );
            this.notify();
          }
        });
        this.persistOfflineSnapshotForCurrentUser();
      }
    }

    if (this.selectedPetForDetail && this.selectedPetForDetail.ownerId === target.userId) {
      this.selectedPetForDetail = null;
    }
    if (this.selectedPetForRequest && this.selectedPetForRequest.ownerId === target.userId) {
      this.selectedPetForRequest = null;
    }
    if (this.activeConversationId) {
      const activeConv = this.conversations.find((c) => c.id === this.activeConversationId);
      if (activeConv && activeConv.otherUserId === target.userId) {
        this.activeConversationId = null;
      }
    }

    this.pendingBlockTarget = null;
    this.notify();
  }

  public confirmPendingBlock(): void {
    if (!this.pendingBlockTarget) return;
    this.blockUser(this.pendingBlockTarget);
  }

  public unblockUser(userId: string): void {
    if (this.blockIfSupabaseOffline()) return;
    const prevIdx = this.blockedUsers.findIndex((u) => u.userId === userId);
    const existing = prevIdx !== -1 ? this.blockedUsers[prevIdx] : undefined;
    this.blockedUsers = this.blockedUsers.filter((u) => u.userId !== userId);
    this.persistBlockedUsers();
    if (existing) {
      if (this.canSyncToSupabase()) {
        const actorId = this.supabaseAuthUserId || this.user.id;
        void syncBlockInSupabase(actorId, existing, true, (res) => {
          if (!res.success) {
            if (!this.blockedUsers.some((u) => u.userId === existing.userId)) {
              const next = [...this.blockedUsers];
              next.splice(Math.min(Math.max(0, prevIdx), next.length), 0, existing);
              this.blockedUsers = next;
            }
            this.persistBlockedUsers();
            this.persistOfflineSnapshotForCurrentUser();
            this.pushActionFeedback(
              res.errorMessage || 'ماقدرناش نلغي الحظر على السيرفر، جرب تاني.',
              'error'
            );
            this.notify();
          }
        });
        this.persistOfflineSnapshotForCurrentUser();
      }
    }
    this.notify();
  }

  // REPORTS METHODS (Honest storage with pending_review status)
  private persistReports(): void {
    if (this.canPersistLocalStorage() && typeof window !== 'undefined' && !this.isRemoteSupabaseSessionActive()) {
      try {
        localStorage.setItem('meow_reports_v1', JSON.stringify(this.reports));
      } catch {
        // Ignore storage write error
      }
    }
  }

  public getReports(): ReportRecord[] {
    return [...this.reports];
  }

  public getPendingReportTarget(): PendingReportTarget | null {
    return this.pendingReportTarget;
  }

  public setPendingReportTarget(target: PendingReportTarget | null): void {
    this.pendingReportTarget = target;
    this.notify();
  }

  private enqueuePendingAdminEmailRetry(kind: 'report' | 'support', recordId: string): void {
    if (!recordId) return;
    const exists = this.pendingAdminEmailRetries.some(
      (item) => item.kind === kind && item.recordId === recordId
    );
    if (!exists) {
      this.pendingAdminEmailRetries.push({ kind, recordId });
    }
  }

  private removePendingAdminEmailRetry(kind: 'report' | 'support', recordId: string): void {
    this.pendingAdminEmailRetries = this.pendingAdminEmailRetries.filter(
      (item) => !(item.kind === kind && item.recordId === recordId)
    );
  }

  public getPendingAdminEmailRetries(): Array<{ kind: 'report' | 'support'; recordId: string }> {
    return [...this.pendingAdminEmailRetries];
  }

  public async retryPendingAdminNotification(
    kind: 'report' | 'support',
    recordId: string
  ): Promise<{ emailSent: boolean; emailStatus: AdminEmailDeliveryStatus; warningMessage?: string }> {
    if (!recordId || !this.canSyncToSupabase()) {
      return {
        emailSent: false,
        emailStatus: 'failed',
        warningMessage: 'تعذر إعادة إرسال الإشعار حالياً.',
      };
    }
    if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
      return {
        emailSent: false,
        emailStatus: 'failed',
        warningMessage: 'لا يوجد اتصال بالإنترنت.',
      };
    }

    if (
      kind === 'report' &&
      this.lastSubmittedReportNotice &&
      this.lastSubmittedReportNotice.reportId === recordId
    ) {
      this.lastSubmittedReportNotice = {
        ...this.lastSubmittedReportNotice,
        isRetrying: true,
      };
      this.notify();
    }

    const res = await retryAdminEmailNotificationInSupabase(kind, recordId);

    if (res.emailSent) {
      this.removePendingAdminEmailRetry(kind, recordId);
      if (kind === 'report') {
        const match = this.reports.find((r) => r.id === recordId);
        if (match) {
          match.emailNotified = true;
          match.emailStatus = 'sent';
          match.emailLastError = undefined;
          this.persistReports();
        }
        if (
          this.lastSubmittedReportNotice &&
          this.lastSubmittedReportNotice.reportId === recordId
        ) {
          this.lastSubmittedReportNotice = {
            ...this.lastSubmittedReportNotice,
            emailSent: true,
            emailStatus: 'sent',
            warningMessage: undefined,
            isRetrying: false,
          };
        }
      }
    } else if (
      kind === 'report' &&
      this.lastSubmittedReportNotice &&
      this.lastSubmittedReportNotice.reportId === recordId
    ) {
      this.lastSubmittedReportNotice = {
        ...this.lastSubmittedReportNotice,
        emailSent: false,
        emailStatus: res.emailStatus,
        warningMessage: res.warningMessage,
        isRetrying: false,
      };
    }

    this.notify();
    return {
      emailSent: res.emailSent,
      emailStatus: res.emailStatus,
      warningMessage: res.warningMessage,
    };
  }

  public async flushPendingAdminEmailRetries(): Promise<void> {
    if (!this.canSyncToSupabase() || this.pendingAdminEmailRetries.length === 0) return;
    const queue = [...this.pendingAdminEmailRetries];
    for (const item of queue) {
      await this.retryPendingAdminNotification(item.kind, item.recordId);
    }
  }

  public async submitReportAsync(
    reason: ReportReason,
    reasonLabel: string,
    details: string,
    options?: {
      attachmentFile?: File | null;
    }
  ): Promise<{
    success: boolean;
    record?: ReportRecord | null;
    emailSent?: boolean;
    emailStatus?: AdminEmailDeliveryStatus;
    warningMessage?: string;
    errorMessage?: string;
  }> {
    if (!this.pendingReportTarget) {
      return { success: false, errorMessage: 'لم يتم تحديد العنصر المبلّغ عنه.' };
    }
    if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
      return { success: false, errorMessage: 'لا يوجد اتصال بالإنترنت' };
    }

    let reportAttachmentMime: string | undefined;
    if (options?.attachmentFile) {
      const check = validateUploadedFile(options.attachmentFile, 'image', {
        bucket: REPORT_ATTACHMENTS_BUCKET,
      });
      if (!check.valid) {
        return {
          success: false,
          errorMessage: check.errorMessage || 'صيغة الصورة المرفقة مش مدعومة.',
        };
      }
      reportAttachmentMime = check.resolvedMime;
    }

    const target = this.pendingReportTarget;
    let attachmentPath: string | undefined;

    if (this.canSyncToSupabase()) {
      if (options?.attachmentFile) {
        const compressed = await processImageFileForUpload(options.attachmentFile, {
          maxDimension: 1280,
          quality: 0.82,
          bucket: REPORT_ATTACHMENTS_BUCKET,
        });
        if (!compressed.success) {
          return {
            success: false,
            errorMessage: compressed.errorMessage || 'ماقدرناش نجهز لقطة الشاشة المرفقة.',
          };
        }
        const converted = dataUrlToBlob(compressed.dataUrl);
        const blob = converted?.blob || options.attachmentFile;
        const mimeType =
          converted?.mimeType || reportAttachmentMime || options.attachmentFile.type;
        const uploadRes = await uploadReportAttachmentInSupabase({
          userId: this.supabaseAuthUserId || this.user.id,
          blob,
          mimeType,
          fileName: options.attachmentFile.name,
        });
        if (!uploadRes.success || !uploadRes.path) {
          return {
            success: false,
            errorMessage: uploadRes.errorMessage || 'ماقدرناش نرفع لقطة الشاشة، جرب تاني.',
          };
        }
        attachmentPath = uploadRes.path;
      }

      const draftRecord: ReportRecord = {
        id: generateUuid(),
        targetUserId: target.targetUserId,
        targetUserName: target.targetUserName,
        targetType: target.targetType,
        petId: target.petId,
        petName: target.petName,
        conversationId: target.conversationId,
        reportedMessageId: target.reportedMessageId,
        attachmentPath,
        reason,
        reasonLabel,
        details: details.trim(),
        status: 'pending_review',
        createdAt: new Date().toISOString(),
      };

      const res = await createReportInSupabase(this.user.id, draftRecord);
      if (!res.success || !res.data) {
        return {
          success: false,
          errorMessage: res.errorMessage || 'تعذر إرسال البلاغ، حاول مرة أخرى.',
        };
      }

      const saved = res.data;
      this.reports.unshift(saved);
      this.persistReports();
      this.persistOfflineSnapshotForCurrentUser();
      this.pendingReportTarget = null;

      if (!saved.emailSent) {
        this.enqueuePendingAdminEmailRetry('report', saved.id);
      }

      this.lastSubmittedReportNotice = {
        reportId: saved.id,
        targetUserName: target.targetUserName,
        reasonLabel,
        emailSent: saved.emailSent,
        emailStatus: saved.emailStatus,
        warningMessage: saved.warningMessage,
      };
      this.notify();

      return {
        success: true,
        record: saved,
        emailSent: saved.emailSent,
        emailStatus: saved.emailStatus,
        warningMessage: saved.warningMessage,
      };
    }

    const record: ReportRecord = {
      id: generateUuid(),
      targetUserId: target.targetUserId,
      targetUserName: target.targetUserName,
      targetType: target.targetType,
      petId: target.petId,
      petName: target.petName,
      conversationId: target.conversationId,
      reportedMessageId: target.reportedMessageId,
      reason,
      reasonLabel,
      details: details.trim(),
      status: 'pending_review',
      createdAt: new Date().toISOString(),
    };
    this.reports.unshift(record);
    this.persistReports();
    this.pendingReportTarget = null;
    this.lastSubmittedReportNotice = {
      reportId: record.id,
      targetUserName: target.targetUserName,
      reasonLabel,
    };
    this.notify();
    return {
      success: true,
      record,
    };
  }

  public submitReport(
    reason: ReportReason,
    reasonLabel: string,
    details: string
  ): ReportRecord | null {
    if (!this.pendingReportTarget) return null;
    if (this.blockIfSupabaseOffline('لا يوجد اتصال بالإنترنت')) {
      return null;
    }
    const target = this.pendingReportTarget;
    const record: ReportRecord = {
      id: generateUuid(),
      targetUserId: target.targetUserId,
      targetUserName: target.targetUserName,
      targetType: target.targetType,
      petId: target.petId,
      petName: target.petName,
      conversationId: target.conversationId,
      reportedMessageId: target.reportedMessageId,
      reason,
      reasonLabel,
      details: details.trim(),
      status: 'pending_review',
      createdAt: new Date().toISOString(),
    };
    this.reports.unshift(record);
    this.persistReports();
    if (this.canSyncToSupabase()) {
      void createReportInSupabase(this.user.id, record).then((res) => {
        if (res.success && res.data) {
          const idx = this.reports.findIndex((r) => r.id === record.id);
          if (idx !== -1) {
            this.reports[idx] = res.data;
          }
          if (!res.data.emailSent) {
            this.enqueuePendingAdminEmailRetry('report', res.data.id);
          }
          this.lastSubmittedReportNotice = {
            reportId: res.data.id,
            targetUserName: target.targetUserName,
            reasonLabel,
            emailSent: res.data.emailSent,
            emailStatus: res.data.emailStatus,
            warningMessage: res.data.warningMessage,
          };
          this.notify();
        }
      });
      this.persistOfflineSnapshotForCurrentUser();
    }
    this.pendingReportTarget = null;
    this.lastSubmittedReportNotice = {
      reportId: record.id,
      targetUserName: target.targetUserName,
      reasonLabel,
      emailStatus: this.canSyncToSupabase() ? 'pending' : undefined,
    };
    this.notify();
    return record;
  }

  public getLastSubmittedReportNotice(): {
    reportId?: string;
    targetUserName: string;
    reasonLabel: string;
    emailSent?: boolean;
    emailStatus?: AdminEmailDeliveryStatus;
    warningMessage?: string;
    isRetrying?: boolean;
  } | null {
    return this.lastSubmittedReportNotice;
  }

  public dismissReportNotice(): void {
    this.lastSubmittedReportNotice = null;
    this.notify();
  }

  public handleHardwareBack(): boolean {
    if (this.permissionModalState) {
      this.dismissPermissionModal();
      return true;
    }
    if (this.isApkUpdateModalOpen) {
      if (!this.updateCheckResult.apkUpdate?.isMandatory) {
        this.dismissApkUpdateModal();
      }
      return true;
    }
    if (this.isNotificationsModalOpen) {
      this.setNotificationsOpen(false);
      return true;
    }
    if (this.pendingBlockTarget) {
      this.setPendingBlockTarget(null);
      return true;
    }
    if (this.pendingReportTarget) {
      this.setPendingReportTarget(null);
      return true;
    }
    if (this.pendingDeleteConversationId) {
      this.pendingDeleteConversationId = null;
      this.notify();
      return true;
    }
    if (this.pendingDeletePetId) {
      this.cancelDeletePet();
      return true;
    }
    if (this.pendingStatusChange) {
      this.cancelPetStatusChange();
      return true;
    }
    if (this.pendingAdoptionActionConfirm) {
      this.cancelAdoptionActionConfirm();
      return true;
    }
    if (this.pendingGroupChoicePetId) {
      this.pendingGroupChoicePetId = null;
      this.notify();
      return true;
    }
    if (this.isGroupAdoptionEditorOpen) {
      this.isGroupAdoptionEditorOpen = false;
      this.notify();
      return true;
    }
    if (this.selectedPetForRequest) {
      this.setSelectedPetForRequest(null);
      return true;
    }
    if (this.selectedPetForDetail) {
      this.setSelectedPetForDetail(null);
      return true;
    }
    if (this.isAddPetModalOpen) {
      this.setAddPetModalVisible(false);
      return true;
    }
    if (this.isFilterModalOpen) {
      this.setFilterModalOpen(false);
      return true;
    }
    if (this.isSavedPetsOpen) {
      this.closeSavedPetsView();
      return true;
    }
    if (this.isContactViewOpen) {
      this.closeContactView();
      return true;
    }
    if (this.isEditOwnerModalOpen) {
      this.setEditOwnerModalVisible(false);
      return true;
    }
    if (this.isSettingsDrawerOpen) {
      this.setSettingsOpen(false);
      return true;
    }
    if (this.currentTab === 'chat' && this.activeConversationId) {
      if (this.activeChatRoomBackHandler && this.activeChatRoomBackHandler()) {
        return true;
      }
      this.setActiveConversationId(null);
      return true;
    }
    if (this.currentTab !== 'mating') {
      this.setCurrentTab('mating');
      return true;
    }
    return false;
  }

  public registerChatRoomBackHandler(handler: (() => boolean) | null): void {
    this.activeChatRoomBackHandler = handler;
  }

  public getPendingOfflineMessageCount(conversationId?: string): number {
    let count = 0;
    for (const conv of this.conversations) {
      if (conversationId && conv.id !== conversationId) continue;
      for (const msg of conv.messages) {
        if (msg.localStatus === 'pending_offline') count += 1;
      }
    }
    return count;
  }

  public async flushPendingChatOutbox(): Promise<number> {
    if (!this.canSyncToSupabase() || this.isNetworkCurrentlyOffline()) {
      return 0;
    }
    if (this.activeChatOutboxFlushPromise) {
      return this.activeChatOutboxFlushPromise;
    }

    const run = (async (): Promise<number> => {
      const actorId = this.supabaseAuthUserId || this.user.id;
      if (!isValidUuid(actorId)) return 0;

      const queued: Array<{ conv: Conversation; msg: ChatMessage }> = [];
      const seenIds = new Set<string>();
      for (const conv of this.conversations) {
        if (conv.isFrozen) continue;
        for (const msg of conv.messages) {
          if (msg.localStatus !== 'pending_offline' || msg.deletedAt) continue;
          const dedupeKey = (msg.legacyId || msg.id || '').trim();
          if (!dedupeKey || seenIds.has(dedupeKey)) continue;
          seenIds.add(dedupeKey);
          // Skip unuploaded local media blobs safely
          if (
            msg.type &&
            msg.type !== 'text' &&
            !msg.storagePath &&
            /^(?:data|blob):/i.test((msg.fileUrl || '').trim())
          ) {
            continue;
          }
          queued.push({ conv, msg });
        }
      }

      if (queued.length === 0) return 0;
      queued.sort((a, b) => this.compareMessagesChronological(a.msg, b.msg));

      let sentCount = 0;
      for (const item of queued) {
        if (this.isNetworkCurrentlyOffline()) break;
        const { conv, msg } = item;
        msg.localStatus = 'sending';
        msg.localError = undefined;
        msg.senderId = actorId;
        this.notify();

        const res = await sendExtendedChatMessageInSupabase({
          id: msg.id,
          conversationId: conv.id,
          senderId: actorId,
          message: msg,
        });

        const liveMsg = conv.messages.find((m) => m.id === msg.id);
        if (!liveMsg) continue;

        if (res.success && res.data) {
          liveMsg.status = this.getMonotonicMessageStatus(
            liveMsg.status,
            res.data.status || 'sent'
          );
          liveMsg.localStatus = 'sent';
          liveMsg.localError = undefined;
          liveMsg.timestamp = res.data.timestamp || liveMsg.timestamp;
          liveMsg.createdAtMs = res.data.createdAtMs || liveMsg.createdAtMs;
          if (res.data.fileUrl) liveMsg.fileUrl = res.data.fileUrl;
          conv.messages.sort((a, b) => this.compareMessagesChronological(a, b));
          sentCount += 1;
        } else if (isNetworkOrOfflineError(res.errorMessage)) {
          this.isOfflineState = true;
          liveMsg.localStatus = 'pending_offline';
          liveMsg.localError = 'بانتظار الاتصال بالإنترنت';
          break;
        } else {
          liveMsg.localStatus = 'failed';
          liveMsg.localError = res.errorMessage || 'ما اتبعتتش الرسالة، دوس عشان تجرب تاني.';
        }
      }

      this.persistOfflineSnapshotForCurrentUser();
      this.notify();
      return sentCount;
    })();

    this.activeChatOutboxFlushPromise = run;
    try {
      return await run;
    } finally {
      this.activeChatOutboxFlushPromise = null;
    }
  }

  public async toggleMessageReaction(
    conversationId: string,
    messageId: string,
    emoji: string
  ): Promise<{ success: boolean; activeEmoji: string | null; errorMessage?: string }> {
    const cleanEmoji = (emoji || '').trim().slice(0, 16);
    const conv = this.conversations.find((c) => c.id === conversationId);
    const msg = conv?.messages.find((m) => m.id === messageId);
    if (!conv || !msg || !cleanEmoji || msg.deletedAt || msg.senderId === 'system' || conv.isFrozen) {
      return { success: false, activeEmoji: null, errorMessage: 'لا يمكن التفاعل مع هذه الرسالة.' };
    }

    const actorId = this.supabaseAuthUserId || this.user.id;
    const prevReactions = Array.isArray(msg.reactions) ? msg.reactions.map((r) => ({ ...r })) : [];
    const existingMine = prevReactions.find((r) => r.userId === actorId);
    const isRemoving = existingMine?.emoji === cleanEmoji;
    const nextReactions = isRemoving
      ? prevReactions.filter((r) => r.userId !== actorId)
      : [
          ...prevReactions.filter((r) => r.userId !== actorId),
          { emoji: cleanEmoji, userId: actorId, createdAt: new Date().toISOString() },
        ];

    // Optimistic update + persist offline snapshot immediately
    msg.reactions = nextReactions;
    this.persistOfflineSnapshotForCurrentUser();
    this.notify();

    if (
      this.canSyncToSupabase() &&
      !this.reactionsTableMissing &&
      !this.isNetworkCurrentlyOffline() &&
      isValidUuid(messageId) &&
      isValidUuid(actorId) &&
      msg.localStatus !== 'pending_offline'
    ) {
      const res = isRemoving
        ? await deleteMessageReactionInSupabase(messageId, actorId)
        : await upsertMessageReactionInSupabase(messageId, actorId, cleanEmoji);

      if (!res.success) {
        if (res.tableMissing) {
          this.reactionsTableMissing = true;
        } else if (!isNetworkOrOfflineError(res.errorMessage)) {
          // Rollback only on explicit server rejection
          msg.reactions = prevReactions;
          this.persistOfflineSnapshotForCurrentUser();
          this.pushActionFeedback(res.errorMessage || 'تعذر حفظ التفاعل.', 'error');
          this.notify();
          return {
            success: false,
            activeEmoji: existingMine?.emoji ?? null,
            errorMessage: res.errorMessage,
          };
        }
      }
    }

    return {
      success: true,
      activeEmoji: isRemoving ? null : cleanEmoji,
    };
  }
}

export const state = new AppStateManager();
