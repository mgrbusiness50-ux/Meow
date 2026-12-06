import { MAIN_TAB_ORDER, OnboardingStep, state } from '../state.ts';
import { MainTab } from '../types.ts';
import { renderHeader, attachHeaderEvents } from './components/Header.ts';
import {
  renderTabBar,
  attachTabBarEvents,
  shouldHideTabBar,
  syncTabBarActiveIndicator,
} from './components/TabBar.ts';
import { renderMatingView, attachMatingEvents } from './views/MatingView.ts';
import { renderAdoptionView, attachAdoptionEvents } from './views/AdoptionView.ts';
import {
  renderChatView,
  attachChatEvents,
  patchActiveChatRoomInPlace,
  renderDeleteConversationConfirmModal,
  attachDeleteConversationModalEvents,
} from './views/ChatView.ts';
import { renderClinicView, attachClinicEvents } from './views/ClinicView.ts';
import { renderStoreView, attachStoreEvents } from './views/StoreView.ts';
import {
  renderProfileView,
  attachProfileEvents,
  renderProfileDrawerHtml,
  renderProfileSubModalsHtml,
  attachProfileDrawerEvents,
  attachProfileSubModalEvents,
  syncProfileDrawerContentInPlace,
  setProfileDrawerScrollLock,
} from './views/ProfileView.ts';
import { attachHorizontalTabSwipe, showMobileToast } from '../utils/touchGestures.ts';
import {
  renderPetDetailModal,
  attachPetDetailModalEvents,
  syncPetDetailModalInPlace,
} from './modals/PetDetailModal.ts';
import { renderContactRequestModal, attachContactRequestModalEvents } from './modals/ContactRequestModal.ts';
import {
  renderAddPetModal,
  attachAddPetModalEvents,
  restoreAddPetModalDraftOnStartup,
} from './modals/AddPetModal.ts';
import {
  renderOnboardingView,
  renderSplashLoadingIndicatorHtml,
  attachOnboardingEvents,
  renderOwnerEditView,
  attachOwnerEditEvents,
} from './views/OnboardingView.ts';
import { renderFilterModal, attachFilterModalEvents } from './modals/FilterModal.ts';
import { renderContactView, attachContactEvents } from './views/ContactView.ts';
import { renderSavedPetsView, attachSavedPetsEvents } from './views/SavedPetsView.ts';
import { renderGroupAdoptionModal, attachGroupAdoptionModalEvents } from './modals/GroupAdoptionModal.ts';
import {
  renderNotificationsModal,
  attachNotificationsModalEvents,
  syncNotificationsModalInPlace,
} from './modals/NotificationsModal.ts';
import {
  renderPermissionModal,
  attachPermissionModalEvents,
} from './modals/PermissionModal.ts';
import {
  renderBlockConfirmModal,
  attachBlockConfirmModalEvents,
  renderReportModal,
  attachReportModalEvents,
  renderReportSubmittedToast,
  attachReportToastEvents,
  attachThreeDotsMenuEvents,
  closeAllThreeDotsDropdowns,
} from './components/BlockMenu.ts';
import { escapeAttr, escapeHtml, sanitizeUrl } from '../utils/sanitize.ts';
import { APP_VERSION_INFO } from '../config/appVersion.ts';
import { runSplashLogoFlipTransition } from '../utils/splashTransition.ts';

type SharedModalSlotKey =
  | 'contact-request'
  | 'add-pet'
  | 'edit-owner'
  | 'filter'
  | 'saved-pets'
  | 'pet-detail'
  | 'contact-view'
  | 'group-adoption'
  | 'block-confirm'
  | 'delete-conv'
  | 'report-modal'
  | 'notifications'
  | 'permission'
  | 'report-toast'
  | 'ota-notice'
  | 'apk-update';

const SHARED_MODAL_SLOT_KEYS: SharedModalSlotKey[] = [
  'contact-request',
  'add-pet',
  'edit-owner',
  'filter',
  'saved-pets',
  'pet-detail',
  'contact-view',
  'group-adoption',
  'block-confirm',
  'delete-conv',
  'report-modal',
  'notifications',
  'permission',
  'report-toast',
  'ota-notice',
  'apk-update',
];

export class MeowApp {
  private container: HTMLElement;
  private lastScrollY = 0;
  private isHeaderHidden = false;
  private scrollTicking = false;
  private currentRenderedStep: OnboardingStep | null = null;
  private lastRenderedTab: MainTab | null = null;
  private lastRenderedInsideChatRoom = false;
  private lastRenderedChatConvId: string | null = null;
  private tabScrollPositions = new Map<MainTab, number>();
  private activeTabSwipeCleanup: (() => void) | null = null;
  private hasRestoredAddPetDraft = false;
  private lastPreviewBannerHtml = '';
  private lastHeaderHtml = '';
  private lastOfflineBannerHtml = '';
  private lastMainTabHtml = '';
  private lastTabBarHtml = '';
  private lastProfileSubModalsHtml = '';
  private lastSharedModalSlotHtml = new Map<SharedModalSlotKey, string>();

  constructor(container: HTMLElement) {
    this.container = container;
    if (typeof document !== 'undefined') {
      document.addEventListener('click', (e) => {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          !target.closest('.meow-more-menu-container') &&
          !target.closest('.meow-more-dropdown')
        ) {
          closeAllThreeDotsDropdowns();
        }
      });

      document.addEventListener('focusin', (e) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        const tag = target.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return;
        if (typeof window !== 'undefined' && window.innerWidth <= 900) {
          window.setTimeout(() => {
            if (typeof target.scrollIntoView === 'function') {
              target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
          }, 180);
        }
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener(
        'scroll',
        () => {
          if (this.scrollTicking) return;
          this.scrollTicking = true;
          window.requestAnimationFrame(() => {
            this.handleSmartScroll();
            this.scrollTicking = false;
          });
        },
        { passive: true }
      );
    }

    state.subscribe(() => {
      this.render();
    });
  }

  private handleSmartScroll(): void {
    const header = document.getElementById('main-header');
    if (!header || state.getOnboardingStep() !== 'completed') return;
    if (
      state.isSettingsOpen() ||
      state.getIsFilterModalOpen() ||
      state.isNotificationsOpen() ||
      Boolean(state.getSelectedPetForDetail()) ||
      Boolean(state.getSelectedPetForRequest()) ||
      state.isAddPetModalVisible() ||
      state.isEditOwnerModalVisible() ||
      state.isSavedPetsVisible() ||
      state.isContactOpen()
    ) {
      return;
    }

    const currentY = Math.max(0, window.scrollY || window.pageYOffset || 0);
    const delta = currentY - this.lastScrollY;

    if (currentY <= 24) {
      this.setHeaderHidden(false, header);
    } else if (delta > 8 && currentY > 56) {
      this.setHeaderHidden(true, header);
    } else if (delta < -6) {
      this.setHeaderHidden(false, header);
    }

    this.lastScrollY = currentY;
  }

  private setHeaderHidden(hidden: boolean, headerEl?: HTMLElement | null): void {
    this.isHeaderHidden = hidden;
    const header = headerEl ?? document.getElementById('main-header');
    if (!header) return;
    header.classList.toggle('-translate-y-full', hidden);
    header.classList.toggle('pointer-events-none', hidden);
  }

  private captureSplashLogoRect(): DOMRect | null {
    if (typeof document === 'undefined') return null;
    const splashImg = this.container.querySelector('#splash-logo-img') as HTMLImageElement | null;
    if (!splashImg || typeof splashImg.getBoundingClientRect !== 'function') {
      return null;
    }
    return splashImg.getBoundingClientRect();
  }

  private triggerSplashExitFade(): void {
    if (typeof document === 'undefined' || !document.body) return;
    const splashEl = this.container.querySelector('#splash-screen-container') as HTMLElement | null;
    if (!splashEl) return;
    const clone = splashEl.cloneNode(true) as HTMLElement;
    clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    clone.className = 'fixed inset-0 z-[120] bg-[#FFF9E9] meow-splash-exit flex flex-col justify-center';
    document.body.appendChild(clone);
    window.setTimeout(() => {
      clone.remove();
    }, 260);
  }

  private renderDevPreviewBanner(): string {
    const isReviewEnv =
      import.meta.env.DEV ||
      (typeof __MEOW_REVIEW_MODE__ !== 'undefined' && __MEOW_REVIEW_MODE__);
    if (!isReviewEnv || !state.isReviewOrPreviewMode()) return '';

    const isInternalReview = state.isInternalReviewMode();
    const bannerLabel = isInternalReview
      ? 'وضع المراجعة الداخلي • بيانات تجريبية محلية دون إرسال أو حفظ في Supabase'
      : 'وضع المعاينة التجريبي (DEV) • بيانات محلية دون اتصال أو حفظ';
    const exitLabel = isInternalReview ? 'إيقاف المراجعة' : 'خروج من المعاينة';

    return `
      <div
        id="dev-preview-mode-banner"
        role="status"
        aria-live="polite"
        dir="rtl"
        class="w-full bg-amber-100/95 dark:bg-amber-950/90 border-b border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100 px-3 py-1.5 font-baloo shrink-0"
      >
        <div class="w-full max-w-md mx-auto flex items-center justify-between gap-2 text-[11px] font-bold">
          <div class="flex items-center gap-1.5 min-w-0">
            <i class="fa-solid fa-flask text-amber-700 dark:text-amber-300 shrink-0"></i>
            <span class="truncate">${bannerLabel}</span>
          </div>
          <button
            id="exit-dev-preview-btn"
            type="button"
            class="px-2.5 py-1 rounded-full bg-amber-900 hover:bg-amber-950 dark:bg-amber-200 dark:hover:bg-white text-white dark:text-amber-950 text-[10px] font-black shrink-0 transition active:scale-95 cursor-pointer"
          >
            ${exitLabel}
          </button>
        </div>
      </div>
    `;
  }

  private attachDevPreviewBannerEvents(): void {
    const isReviewEnv =
      import.meta.env.DEV ||
      (typeof __MEOW_REVIEW_MODE__ !== 'undefined' && __MEOW_REVIEW_MODE__);
    if (!isReviewEnv || !state.isReviewOrPreviewMode()) return;
    const exitBtn = document.getElementById('exit-dev-preview-btn');
    if (exitBtn) {
      exitBtn.addEventListener('click', () => {
        state.exitAppPreviewMode();
      });
    }
  }

  private renderOfflineStatusBanner(): string {
    const {
      isOffline,
      isSyncing,
      syncBannerKind,
      syncBannerMessage,
    } = state.getOfflineStatus();
    if (!isOffline && !isSyncing && !syncBannerKind) return '';
    if (!isOffline && syncBannerKind === 'error') return '';

    let toneClass =
      'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300/80 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200';
    let iconClass = 'fa-solid fa-circle-check text-emerald-600';
    let label = 'تم الاتصال بالإنترنت';

    if (isOffline) {
      toneClass =
        'bg-amber-50 dark:bg-amber-950/50 border-amber-300/80 dark:border-amber-800 text-amber-900 dark:text-amber-200';
      iconClass = 'fa-solid fa-wifi text-amber-600';
      label = 'لا يوجد اتصال بالإنترنت';
    } else if (syncBannerKind === 'success') {
      toneClass =
        'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300/80 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200';
      iconClass = 'fa-solid fa-circle-check text-emerald-600';
      label = syncBannerMessage || 'تم الاتصال بالإنترنت';
    } else if (isSyncing || syncBannerKind === 'syncing') {
      toneClass =
        'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300/80 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200';
      iconClass = 'fa-solid fa-circle-check text-emerald-600';
      label = syncBannerMessage || 'تم الاتصال بالإنترنت';
    }

    return `
      <div
        id="app-offline-status-banner"
        role="status"
        aria-live="polite"
        dir="rtl"
        class="w-full max-w-md mx-auto px-3.5 pt-1.5"
      >
        <div class="rounded-2xl px-3.5 py-2 border ${toneClass} flex items-center justify-center gap-2 text-[11px] font-bold shadow-xs font-baloo">
          <i class="${iconClass} text-xs shrink-0"></i>
          <span class="truncate">${escapeHtml(label)}</span>
        </div>
      </div>
    `;
  }

  private isMainSwipeBlocked(): boolean {
    if (state.getOnboardingStep() !== 'completed') return true;
    const currentTab = state.getCurrentTab();
    if (currentTab === 'chat' && Boolean(state.getActiveConversation())) return true;
    if (
      state.isSettingsOpen() ||
      state.getIsFilterModalOpen() ||
      state.isNotificationsOpen() ||
      Boolean(state.getSelectedPetForDetail()) ||
      Boolean(state.getSelectedPetForRequest()) ||
      state.isAddPetModalVisible() ||
      state.isEditOwnerModalVisible() ||
      state.isSavedPetsVisible() ||
      state.isContactOpen() ||
      state.getIsGroupAdoptionEditorOpen() ||
      Boolean(state.getPendingGroupChoicePet()) ||
      Boolean(state.getPendingBlockTarget()) ||
      Boolean(state.getPendingReportTarget()) ||
      Boolean(state.getPendingDeleteConversation()) ||
      Boolean(state.getPendingDeletePet()) ||
      Boolean(state.getPendingStatusChange()) ||
      Boolean(state.getPendingAdoptionActionConfirm()) ||
      state.getUpdateState().isApkModalOpen
    ) {
      return true;
    }
    if (typeof document !== 'undefined') {
      if (document.querySelector('.ss-panel:not(.hidden), .meow-more-dropdown:not(.hidden)')) {
        return true;
      }
    }
    return false;
  }

  private ensureTabSwipeAttached(mainSlot: HTMLElement | null): void {
    this.activeTabSwipeCleanup?.();
    this.activeTabSwipeCleanup = null;
    if (!mainSlot) return;

    this.activeTabSwipeCleanup = attachHorizontalTabSwipe(mainSlot, {
      isBlocked: () => this.isMainSwipeBlocked(),
      canSwipeNext: () => {
        const idx = MAIN_TAB_ORDER.indexOf(state.getCurrentTab());
        return idx >= 0 && idx < MAIN_TAB_ORDER.length - 1;
      },
      canSwipePrev: () => {
        const idx = MAIN_TAB_ORDER.indexOf(state.getCurrentTab());
        return idx > 0;
      },
      onSwipeNext: () => {
        const idx = MAIN_TAB_ORDER.indexOf(state.getCurrentTab());
        if (idx >= 0 && idx < MAIN_TAB_ORDER.length - 1) {
          state.setCurrentTab(MAIN_TAB_ORDER[idx + 1]);
        }
      },
      onSwipePrev: () => {
        const idx = MAIN_TAB_ORDER.indexOf(state.getCurrentTab());
        if (idx > 0) {
          state.setCurrentTab(MAIN_TAB_ORDER[idx - 1]);
        }
      },
      onSwipeProgress: (normalizedOffset) => {
        syncTabBarActiveIndicator(normalizedOffset);
      },
      onSwipeCancel: () => {
        syncTabBarActiveIndicator(0);
      },
    });
  }

  public init(): void {
    this.render();
  }

  public render(): void {
    const onboardingStep = state.getOnboardingStep();

    // 1. If user is in the onboarding / registration flow, show the exact sequential registration screens
    if (onboardingStep !== 'completed') {
      setProfileDrawerScrollLock(false);
      this.activeTabSwipeCleanup?.();
      this.activeTabSwipeCleanup = null;
      this.lastRenderedTab = null;
      this.lastRenderedInsideChatRoom = false;
      this.lastRenderedChatConvId = null;
      this.lastPreviewBannerHtml = '';
      this.lastHeaderHtml = '';
      this.lastOfflineBannerHtml = '';
      this.lastMainTabHtml = '';
      this.lastTabBarHtml = '';
      this.lastProfileSubModalsHtml = '';
      this.lastSharedModalSlotHtml.clear();

      let splashFromRect: DOMRect | null = null;
      const isLeavingSplash = this.currentRenderedStep === 'splash';

      if (onboardingStep === 'splash') {
        state.markSplashViewMounted();
        this.currentRenderedStep = 'splash';
        const existingSplash = this.container.querySelector('#splash-screen-container');
        const existingLoadingSlot = this.container.querySelector('#splash-loading-slot');
        if (existingSplash && existingLoadingSlot) {
          const nextLoadingHtml = renderSplashLoadingIndicatorHtml(
            state.isSplashLoadingDelayed()
          );
          if (existingLoadingSlot.innerHTML !== nextLoadingHtml) {
            existingLoadingSlot.innerHTML = nextLoadingHtml;
          }
          attachOnboardingEvents();
          return;
        }
      } else if (isLeavingSplash) {
        if (onboardingStep === 'welcome') {
          splashFromRect = this.captureSplashLogoRect();
        } else {
          this.triggerSplashExitFade();
        }
      }

      this.currentRenderedStep = onboardingStep;
      this.container.innerHTML = `
        <div class="min-h-[100dvh] flex flex-col justify-center bg-[#FFF9E9] text-[#3E2723]">
          ${renderOnboardingView()}
        </div>
      `;
      attachOnboardingEvents();
      if (onboardingStep === 'welcome') {
        state.scheduleStartupPermissionsIfEligible();
      }
      if (isLeavingSplash && onboardingStep === 'welcome') {
        runSplashLogoFlipTransition({
          fromRect: splashFromRect,
          toMode: 'welcome',
          rootEl: this.container,
        });
      }
      return;
    }

    const isEnteringMainFromSplash = this.currentRenderedStep === 'splash';
    const splashFromRectForMain = isEnteringMainFromSplash
      ? this.captureSplashLogoRect()
      : null;
    this.currentRenderedStep = 'completed';
    state.scheduleStartupPermissionsIfEligible();

    if (!this.hasRestoredAddPetDraft) {
      this.hasRestoredAddPetDraft = true;
      if (state.canPersistLocalStorage()) {
        restoreAddPetModalDraftOnStartup();
        if (state.isAddPetModalVisible() && this.container.querySelector('#app-shell-root')) {
          return;
        }
      }
    }

    // 2. Main App Shell (Persistent slots to prevent whole-screen flashing)
    const currentTab = state.getCurrentTab();
    const activeConversation = state.getActiveConversation();
    const isInsideChatRoom = currentTab === 'chat' && Boolean(activeConversation);
    const hideBottomBar = shouldHideTabBar();
    const selectedPetDetail = state.getSelectedPetForDetail();
    const selectedPetRequest = state.getSelectedPetForRequest();
    const isAddPetOpen = state.isAddPetModalVisible();
    const editingPet = state.getEditingPet();

    const tabChanged = this.lastRenderedTab !== null && this.lastRenderedTab !== currentTab;
    const insideChatRoomChanged = this.lastRenderedInsideChatRoom !== isInsideChatRoom;

    if (tabChanged && this.lastRenderedTab && !this.lastRenderedInsideChatRoom && typeof window !== 'undefined') {
      this.tabScrollPositions.set(this.lastRenderedTab, Math.max(0, window.scrollY || window.pageYOffset || 0));
    }

    const shellAlreadyMounted = Boolean(this.container.querySelector('#app-shell-root'));
    const wasAlreadyInsideSameChat =
      shellAlreadyMounted &&
      currentTab === 'chat' &&
      isInsideChatRoom &&
      this.lastRenderedTab === 'chat' &&
      this.lastRenderedInsideChatRoom &&
      Boolean(activeConversation?.id) &&
      activeConversation!.id === this.lastRenderedChatConvId;

    let tabHtml = '';
    if (!wasAlreadyInsideSameChat) {
      switch (currentTab) {
        case 'mating':
          tabHtml = renderMatingView();
          break;
        case 'adoption':
          tabHtml = renderAdoptionView();
          break;
        case 'chat':
          tabHtml = renderChatView();
          break;
        case 'clinic':
          tabHtml = renderClinicView();
          break;
        case 'store':
          tabHtml = renderStoreView();
          break;
        case 'profile':
          tabHtml = renderProfileView();
          break;
        default:
          tabHtml = renderMatingView();
      }
    }

    if (!shellAlreadyMounted) {
      this.lastPreviewBannerHtml = '';
      this.lastHeaderHtml = '';
      this.lastOfflineBannerHtml = '';
      this.lastMainTabHtml = '';
      this.lastTabBarHtml = '';
      this.lastProfileSubModalsHtml = '';
      this.lastSharedModalSlotHtml.clear();
      const sharedSlotContainers = SHARED_MODAL_SLOT_KEYS.map(
        (key) => `<div id="app-modal-slot-${key}"></div>`
      ).join('');
      this.container.innerHTML = `
        <div id="app-shell-root" class="min-h-full flex flex-col justify-between bg-warm-bg dark:bg-warm-darkBg text-warm-text dark:text-white transition-colors duration-200">
          <div id="app-preview-banner-slot"></div>
          <div id="app-header-slot"></div>
          <div id="app-offline-banner-slot"></div>
          <main id="app-main-slot" class="flex-1 flex flex-col"></main>
          <div id="app-tabbar-slot"></div>
          <div id="app-overlays-slot">
            <div id="app-profile-drawer-slot"></div>
            <div id="app-profile-submodals-slot"></div>
            <div id="app-shared-modals-slot">${sharedSlotContainers}</div>
          </div>
        </div>
      `;
    }

    const previewBannerSlot = this.container.querySelector<HTMLElement>('#app-preview-banner-slot');
    const headerSlot = this.container.querySelector<HTMLElement>('#app-header-slot');
    const offlineBannerSlot = this.container.querySelector<HTMLElement>('#app-offline-banner-slot');
    const mainSlot = this.container.querySelector<HTMLElement>('#app-main-slot');
    const tabbarSlot = this.container.querySelector<HTMLElement>('#app-tabbar-slot');
    const drawerSlot = this.container.querySelector<HTMLElement>('#app-profile-drawer-slot');
    const profileSubModalsSlot = this.container.querySelector<HTMLElement>('#app-profile-submodals-slot');
    const sharedModalsSlot = this.container.querySelector<HTMLElement>('#app-shared-modals-slot');

    if (previewBannerSlot) {
      const nextPreviewBannerHtml = this.renderDevPreviewBanner();
      if (nextPreviewBannerHtml !== this.lastPreviewBannerHtml) {
        previewBannerSlot.innerHTML = nextPreviewBannerHtml;
        this.lastPreviewBannerHtml = nextPreviewBannerHtml;
        if (nextPreviewBannerHtml) {
          this.attachDevPreviewBannerEvents();
        }
      }
    }

    if (headerSlot) {
      const nextHeaderHtml = isInsideChatRoom ? '' : renderHeader();
      if (nextHeaderHtml !== this.lastHeaderHtml) {
        headerSlot.innerHTML = nextHeaderHtml;
        this.lastHeaderHtml = nextHeaderHtml;
        if (nextHeaderHtml) {
          attachHeaderEvents();
        }
      }
    }

    if (offlineBannerSlot) {
      const nextOfflineHtml = isInsideChatRoom ? '' : this.renderOfflineStatusBanner();
      if (nextOfflineHtml !== this.lastOfflineBannerHtml) {
        offlineBannerSlot.innerHTML = nextOfflineHtml;
        this.lastOfflineBannerHtml = nextOfflineHtml;
      }
    }

    let chatPatchedInPlace = false;
    let mainSlotUpdated = false;
    if (mainSlot) {
      mainSlot.className = `flex-1 flex flex-col ${isInsideChatRoom ? 'p-0 m-0 pb-0' : ''}`;
      mainSlot.style.paddingBottom = isInsideChatRoom
        ? ''
        : 'calc(6rem + env(safe-area-inset-bottom))';

      if (tabChanged) {
        const direction = state.consumeTabTransitionDirection();
        mainSlot.classList.remove('meow-tab-enter-next', 'meow-tab-enter-prev', 'meow-view-enter');
        if (direction === 'next' || direction === 'prev') {
          void mainSlot.offsetWidth;
          mainSlot.classList.add(
            direction === 'next' ? 'meow-tab-enter-next' : 'meow-tab-enter-prev'
          );
        }
      } else {
        state.consumeTabTransitionDirection();
        mainSlot.classList.remove('meow-tab-enter-next', 'meow-tab-enter-prev', 'meow-view-enter');
      }

      if (wasAlreadyInsideSameChat) {
        chatPatchedInPlace = patchActiveChatRoomInPlace();
        if (!chatPatchedInPlace) {
          const nextChatHtml = renderChatView();
          if (nextChatHtml !== this.lastMainTabHtml) {
            mainSlot.innerHTML = nextChatHtml;
            this.lastMainTabHtml = nextChatHtml;
            mainSlotUpdated = true;
          }
        } else {
          this.lastMainTabHtml = '';
        }
      } else if (tabChanged || insideChatRoomChanged || tabHtml !== this.lastMainTabHtml) {
        closeAllThreeDotsDropdowns();
        const prevWindowScrollY =
          !tabChanged && !insideChatRoomChanged && typeof window !== 'undefined'
            ? Math.max(0, window.scrollY || window.pageYOffset || 0)
            : null;
        mainSlot.innerHTML = tabHtml;
        this.lastMainTabHtml = tabHtml;
        mainSlotUpdated = true;
        if (prevWindowScrollY !== null && typeof window !== 'undefined') {
          window.scrollTo({ top: prevWindowScrollY, behavior: 'auto' });
        }
      }
    }

    if (tabbarSlot) {
      const nextTabBarHtml = hideBottomBar ? '' : renderTabBar();
      if (nextTabBarHtml !== this.lastTabBarHtml) {
        tabbarSlot.innerHTML = nextTabBarHtml;
        this.lastTabBarHtml = nextTabBarHtml;
        if (nextTabBarHtml) {
          attachTabBarEvents();
        }
      } else if (nextTabBarHtml) {
        syncTabBarActiveIndicator(0);
      }
    }

    if (drawerSlot) {
      if (state.isSettingsOpen()) {
        setProfileDrawerScrollLock(true);
        const existingDrawer = drawerSlot.querySelector('#profile-drawer-panel');
        if (!existingDrawer) {
          drawerSlot.innerHTML = renderProfileDrawerHtml(true);
          attachProfileDrawerEvents();
        } else {
          syncProfileDrawerContentInPlace();
        }
      } else {
        setProfileDrawerScrollLock(false);
        if (drawerSlot.innerHTML !== '') {
          drawerSlot.innerHTML = '';
        }
      }
    }

    let profileSubModalsUpdated = false;
    if (profileSubModalsSlot) {
      const nextSubModalsHtml = renderProfileSubModalsHtml();
      if (nextSubModalsHtml !== this.lastProfileSubModalsHtml) {
        profileSubModalsSlot.innerHTML = nextSubModalsHtml;
        this.lastProfileSubModalsHtml = nextSubModalsHtml;
        profileSubModalsUpdated = true;
      }
    }

    const updatedSharedSlots = new Set<SharedModalSlotKey>();
    if (sharedModalsSlot) {
      const slotRenders: Array<[SharedModalSlotKey, string]> = [
        ['contact-request', renderContactRequestModal(selectedPetRequest)],
        ['add-pet', isAddPetOpen ? renderAddPetModal(editingPet) : ''],
        ['edit-owner', state.isEditOwnerModalVisible() ? renderOwnerEditView() : ''],
        ['filter', renderFilterModal()],
        ['saved-pets', state.isSavedPetsVisible() ? renderSavedPetsView() : ''],
        ['pet-detail', renderPetDetailModal(selectedPetDetail)],
        ['contact-view', state.isContactOpen() ? renderContactView() : ''],
        ['group-adoption', renderGroupAdoptionModal()],
        ['block-confirm', renderBlockConfirmModal()],
        ['delete-conv', renderDeleteConversationConfirmModal()],
        ['report-modal', renderReportModal()],
        ['notifications', renderNotificationsModal()],
        ['permission', renderPermissionModal()],
        ['report-toast', renderReportSubmittedToast()],
        ['ota-notice', this.renderOtaUpdateNotice()],
        ['apk-update', this.renderApkUpdateModal()],
      ];

      for (const [slotKey, nextSlotHtml] of slotRenders) {
        const prevSlotHtml = this.lastSharedModalSlotHtml.get(slotKey) ?? '';
        if (nextSlotHtml === prevSlotHtml) continue;

        if (
          slotKey === 'notifications' &&
          state.isNotificationsOpen() &&
          document.getElementById('notifications-modal-backdrop') &&
          syncNotificationsModalInPlace()
        ) {
          this.lastSharedModalSlotHtml.set(slotKey, nextSlotHtml);
          continue;
        }

        if (
          slotKey === 'pet-detail' &&
          selectedPetDetail &&
          document.getElementById('pet-detail-modal-backdrop') &&
          syncPetDetailModalInPlace(selectedPetDetail)
        ) {
          this.lastSharedModalSlotHtml.set(slotKey, nextSlotHtml);
          continue;
        }

        const slotEl = sharedModalsSlot.querySelector<HTMLElement>(`#app-modal-slot-${slotKey}`);
        if (slotEl) {
          slotEl.innerHTML = nextSlotHtml;
        }
        this.lastSharedModalSlotHtml.set(slotKey, nextSlotHtml);
        updatedSharedSlots.add(slotKey);
      }
    }

    if (tabChanged || insideChatRoomChanged) {
      this.isHeaderHidden = false;
      this.setHeaderHidden(false);
      if (typeof window !== 'undefined' && !isInsideChatRoom) {
        const savedScroll = this.tabScrollPositions.get(currentTab) ?? 0;
        window.scrollTo({ top: savedScroll, behavior: 'auto' });
        this.lastScrollY = savedScroll;
      }
    }

    this.lastRenderedTab = currentTab;
    this.lastRenderedInsideChatRoom = isInsideChatRoom;
    this.lastRenderedChatConvId = isInsideChatRoom ? activeConversation?.id ?? null : null;

    if (mainSlotUpdated && !chatPatchedInPlace) {
      switch (currentTab) {
        case 'mating':
          attachMatingEvents();
          break;
        case 'adoption':
          attachAdoptionEvents();
          break;
        case 'chat':
          attachChatEvents();
          break;
        case 'clinic':
          attachClinicEvents();
          break;
        case 'store':
          attachStoreEvents();
          break;
        case 'profile':
          attachProfileEvents();
          break;
      }
      this.ensureTabSwipeAttached(mainSlot);
      attachThreeDotsMenuEvents(mainSlot ?? document);
    }

    // Overlay & Modal events (only rebind the specific modal slot that mounted/changed)
    if (profileSubModalsUpdated) {
      attachProfileSubModalEvents();
    }
    if (updatedSharedSlots.size > 0) {
      if (updatedSharedSlots.has('pet-detail') && selectedPetDetail) {
        attachPetDetailModalEvents(selectedPetDetail);
        attachThreeDotsMenuEvents(document.getElementById('app-modal-slot-pet-detail') ?? document);
      }
      if (updatedSharedSlots.has('contact-request') && selectedPetRequest) {
        attachContactRequestModalEvents(selectedPetRequest);
      }
      if (updatedSharedSlots.has('add-pet') && isAddPetOpen) {
        attachAddPetModalEvents(editingPet);
      }
      if (updatedSharedSlots.has('edit-owner') && state.isEditOwnerModalVisible()) {
        attachOwnerEditEvents();
      }
      if (updatedSharedSlots.has('filter') && state.getIsFilterModalOpen()) {
        attachFilterModalEvents(() => this.render());
      }
      if (updatedSharedSlots.has('saved-pets') && state.isSavedPetsVisible()) {
        attachSavedPetsEvents();
      }
      if (updatedSharedSlots.has('contact-view') && state.isContactOpen()) {
        attachContactEvents();
      }
      if (updatedSharedSlots.has('group-adoption')) {
        attachGroupAdoptionModalEvents();
      }
      if (updatedSharedSlots.has('block-confirm') && state.getPendingBlockTarget()) {
        attachBlockConfirmModalEvents();
      }
      if (updatedSharedSlots.has('delete-conv') && state.getPendingDeleteConversation()) {
        attachDeleteConversationModalEvents();
      }
      if (updatedSharedSlots.has('report-modal') && state.getPendingReportTarget()) {
        attachReportModalEvents();
      }
      if (updatedSharedSlots.has('notifications') && state.isNotificationsOpen()) {
        attachNotificationsModalEvents();
      }
      if (updatedSharedSlots.has('permission') && state.getPermissionModalState()) {
        attachPermissionModalEvents();
      }
      if (updatedSharedSlots.has('report-toast') && state.getLastSubmittedReportNotice()) {
        attachReportToastEvents();
      }
      if (updatedSharedSlots.has('ota-notice')) {
        this.attachOtaUpdateNoticeEvents();
      }
      if (updatedSharedSlots.has('apk-update')) {
        this.attachApkUpdateModalEvents();
      }
    }

    const actionToast = state.getActionFeedbackToast();
    if (actionToast) {
      showMobileToast(
        actionToast.message,
        actionToast.kind === 'error'
          ? 'danger'
          : actionToast.kind === 'success'
            ? 'success'
            : 'default',
        2400
      );
      state.clearActionFeedbackToast();
    }

    if (isEnteringMainFromSplash) {
      runSplashLogoFlipTransition({
        fromRect: splashFromRectForMain,
        toMode: 'main',
        rootEl: this.container,
      });
    }
  }

  private renderApkUpdateModal(): string {
    const updateState = state.getUpdateState();
    const apk = updateState.result.apkUpdate;
    if (!updateState.isApkModalOpen || !apk) return '';

    const safeDownloadUrl = sanitizeUrl(apk.apkUrl);
    const notes = (apk.releaseNotes || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 4);

    return `
      <div
        id="apk-update-modal-backdrop"
        class="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in font-baloo"
        dir="rtl"
      >
        <div
          id="apk-update-modal-card"
          class="bg-[#FFF9E9] w-full max-w-sm rounded-t-[32px] rounded-b-none sm:rounded-[34px] px-5 sm:px-6 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:py-6 shadow-2xl border-2 border-b-0 sm:border-b-2 border-[#f2d0a9] text-right space-y-4 max-h-[90dvh] overflow-y-auto"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-[#e67e22]/15 border border-[#e67e22]/30 text-[#e67e22] flex items-center justify-center text-xl shrink-0">
                <i class="fa-brands fa-android"></i>
              </div>
              <div>
                <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black ${
                  apk.isMandatory
                    ? 'bg-rose-100 text-rose-700 border border-rose-200'
                    : 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                }">
                  ${apk.isMandatory ? 'تحديث إجباري للتطبيق' : 'تحديث جديد متاح (APK)'}
                </span>
                <h3 class="text-lg font-black text-[#1a1612] m-0 mt-1">
                  إصدار Meow ${escapeHtml(apk.latestVersion)}
                </h3>
              </div>
            </div>
            ${
              apk.isMandatory
                ? ''
                : `
                  <button
                    id="apk-update-dismiss-x-btn"
                    type="button"
                    aria-label="اقفل نافذة التحديث"
                    class="w-10 h-10 rounded-full bg-white border-2 border-[#f2d0a9] text-[#5D4037] flex items-center justify-center hover:border-[#e67e22] hover:text-[#e67e22] transition cursor-pointer active:scale-90 shrink-0"
                  >
                    <i class="fa-solid fa-xmark"></i>
                  </button>
                `
            }
          </div>

          <div class="p-3.5 rounded-2xl bg-white border border-[#f2d0a9]/80 text-xs font-bold text-[#5D4037] space-y-1.5">
            <p class="m-0">
              الإصدار الحالي المثبّت: <span dir="ltr" class="font-mono text-[#1a1612]">v${escapeHtml(APP_VERSION_INFO.appVersion)} (${APP_VERSION_INFO.buildNumber})</span>
            </p>
            <p class="m-0">
              الإصدار الجديد: <span dir="ltr" class="font-mono text-[#e67e22]">v${escapeHtml(apk.latestVersion)} (${apk.latestBuildNumber})</span>
            </p>
          </div>

          ${
            notes.length > 0
              ? `
                <div class="space-y-1.5">
                  <p class="text-xs font-black text-[#1a1612] m-0">أبرز ما في التحديث:</p>
                  <ul class="list-disc pr-5 m-0 space-y-1 text-xs font-bold text-[#5D4037]">
                    ${notes.map((n: string) => `<li>${escapeHtml(n)}</li>`).join('')}
                  </ul>
                </div>
              `
              : ''
          }

          <div class="p-3.5 rounded-2xl bg-[#fff5ea] border border-[#f2d0a9] text-[11px] font-bold text-[#786555] space-y-1 leading-relaxed">
            <p class="font-black text-[#1a1612] m-0">خطوات التحديث الآمن من غير ما تخسر بياناتك:</p>
            <p class="m-0">1. دوس «نزّل التحديث دلوقتي» عشان تحمّل ملف Meow الرسمي.</p>
            <p class="m-0">2. افتح الملف من إشعارات الموبايل ودوس «تحديث / Update».</p>
            <p class="m-0">3. متمسحش التطبيق الحالي عشان تفضل جلستك وبياناتك محفوظة.</p>
          </div>

          <div class="flex flex-col gap-2 pt-1">
            ${
              safeDownloadUrl
                ? `
                  <a
                    id="apk-update-download-link"
                    href="${escapeAttr(safeDownloadUrl)}"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="w-full h-12 rounded-2xl bg-[#e67e22] hover:bg-[#d35400] text-white text-sm font-black flex items-center justify-center gap-2 shadow-soft transition active:scale-95 no-underline"
                  >
                    <i class="fa-solid fa-download"></i>
                    <span>نزّل التحديث دلوقتي (APK)</span>
                  </a>
                `
                : `
                  <div class="w-full py-3 px-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold text-center">
                    لينك التحميل مش متاح دلوقتي، جرب تاني بعد شوية.
                  </div>
                `
            }
            ${
              apk.isMandatory
                ? ''
                : `
                  <button
                    id="apk-update-dismiss-btn"
                    type="button"
                    class="w-full h-11 rounded-2xl bg-white border-2 border-[#f2d0a9] text-[#5D4037] hover:bg-[#fff5ea] text-xs font-black transition cursor-pointer active:scale-95"
                  >
                    فكّرني بعدين
                  </button>
                `
            }
          </div>
        </div>
      </div>
    `;
  }

  private attachApkUpdateModalEvents(): void {
    const backdrop = document.getElementById('apk-update-modal-backdrop');
    const dismissBtn = document.getElementById('apk-update-dismiss-btn');
    const dismissXBtn = document.getElementById('apk-update-dismiss-x-btn');
    const apk = state.getUpdateState().result.apkUpdate;

    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => state.dismissApkUpdateModal());
    }
    if (dismissXBtn) {
      dismissXBtn.addEventListener('click', () => state.dismissApkUpdateModal());
    }
      if (backdrop && !apk?.isMandatory) {
        backdrop.addEventListener('click', (e) => {
          if (e.target === backdrop) {
            state.dismissApkUpdateModal();
          }
        });
      }
    }

  private renderOtaUpdateNotice(): string {
    const updateState = state.getUpdateState();
    const ota = updateState.result.otaUpdate;
    if (
      updateState.isApkModalOpen ||
      !updateState.isOtaNoticeVisible ||
      !updateState.isOtaStagedForRestart ||
      !state.isSafeToActivateStagedOta()
    ) {
      return '';
    }

    const versionLabel = updateState.stagedOtaVersion || ota?.version || '';
    const notesFirstLine = (ota?.releaseNotes || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    const hasError = updateState.feedback?.kind === 'error';
    const isStaged = updateState.isOtaStagedForRestart;
    const currentTab = state.getCurrentTab();
    const isInsideChatRoom = currentTab === 'chat' && Boolean(state.getActiveConversation());
    const bottomClass =
      isInsideChatRoom || state.isSettingsOpen()
        ? 'bottom-[max(1rem,env(safe-area-inset-bottom))]'
        : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))]';

    return `
      <aside
        id="ota-update-notice-banner"
        aria-live="polite"
        dir="rtl"
        class="fixed ${bottomClass} left-3 right-3 z-40 max-w-md mx-auto pointer-events-auto animate-slide-up font-baloo"
      >
        <div class="bg-[#FFF9E9]/98 dark:bg-[#27201B]/98 backdrop-blur-md border-2 border-[#e67e22]/45 rounded-[26px] p-3.5 sm:p-4 shadow-2xl space-y-2.5 text-right">
          <div class="flex items-start justify-between gap-2.5">
            <div class="flex items-start gap-2.5 min-w-0">
              <div class="w-10 h-10 rounded-2xl ${
                isStaged
                  ? 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                  : 'bg-[#e67e22]/15 text-[#e67e22] border border-[#e67e22]/30'
              } flex items-center justify-center shrink-0 text-base">
                <i class="fa-solid ${isStaged ? 'fa-circle-check' : 'fa-bolt'}"></i>
              </div>
              <div class="min-w-0 space-y-0.5">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black ${
                    isStaged
                      ? 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                      : 'bg-[#e67e22]/15 text-[#e67e22] border border-[#e67e22]/30'
                  }">
                    ${isStaged ? 'التحديث جاهز للتفعيل' : 'تحديث فوري متوافق'}
                  </span>
                  <span dir="ltr" class="font-mono text-[11px] font-black text-[#1a1612] dark:text-white">
                    v${escapeHtml(versionLabel)}
                  </span>
                </div>
                <p class="text-xs font-black text-[#1a1612] dark:text-white m-0 leading-snug">
                  ${
                    isStaged
                      ? `تم تنزيل وتجهيز التحديث (v${escapeHtml(versionLabel)}). هيتفعّل أول ما تفتح التطبيق تاني أو تسيبه في الخلفية.`
                      : `في تحديث متوافق (v${escapeHtml(versionLabel)}) تقدر تطبّقه على طول من غير ما تنزّل APK جديد.`
                  }
                </p>
                ${
                  !isStaged && notesFirstLine
                    ? `<p class="text-[11px] font-bold text-[#786555] dark:text-[#D1C7BD] m-0 line-clamp-2">${escapeHtml(notesFirstLine)}</p>`
                    : ''
                }
              </div>
            </div>
            <button
              id="ota-notice-dismiss-x-btn"
              type="button"
              aria-label="اقفل إشعار التحديث"
              class="w-8 h-8 rounded-full bg-white border border-[#f2d0a9] text-[#5D4037] flex items-center justify-center hover:border-[#e67e22] hover:text-[#e67e22] transition cursor-pointer active:scale-90 shrink-0"
            >
              <i class="fa-solid fa-xmark text-xs"></i>
            </button>
          </div>

          ${
            hasError && updateState.feedback
              ? `
                <div
                  id="ota-notice-error-box"
                  class="rounded-2xl px-3 py-2 bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold leading-snug"
                >
                  ${escapeHtml(updateState.feedback.message)}
                </div>
              `
              : ''
          }

          <div class="flex items-center gap-2">
            ${
              isStaged
                ? `
                  <button
                    id="ota-notice-restart-btn"
                    type="button"
                    class="flex-1 h-10 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-soft transition cursor-pointer active:scale-95"
                  >
                    <i class="fa-solid fa-rotate"></i>
                    <span>أعد التشغيل دلوقتي</span>
                  </button>
                `
                : `
                  <button
                    id="ota-notice-apply-btn"
                    type="button"
                    ${updateState.isApplyingOta ? 'disabled' : ''}
                    class="flex-1 h-10 px-4 rounded-2xl bg-[#e67e22] hover:bg-[#d35400] text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-soft transition active:scale-95 ${
                      updateState.isApplyingOta ? 'opacity-75 cursor-wait' : 'cursor-pointer'
                    }"
                  >
                    <i class="fa-solid ${updateState.isApplyingOta ? 'fa-spinner fa-spin' : 'fa-download'}"></i>
                    <span>${
                      updateState.isApplyingOta
                        ? 'بننزّل التحديث...'
                        : hasError
                        ? 'جرب تاني'
                        : 'نزّل وجهّز التحديث'
                    }</span>
                  </button>
                `
            }
            <button
              id="ota-notice-dismiss-btn"
              type="button"
              class="h-10 px-3.5 rounded-2xl bg-white border border-[#f2d0a9] text-[#5D4037] hover:bg-[#fff5ea] text-xs font-black transition cursor-pointer active:scale-95 shrink-0"
            >
              ${isStaged ? 'بعدين' : 'تجاهل'}
            </button>
          </div>
        </div>
      </aside>
    `;
  }

  private attachOtaUpdateNoticeEvents(): void {
    const applyBtn = document.getElementById('ota-notice-apply-btn');
    const restartBtn = document.getElementById('ota-notice-restart-btn');
    const dismissBtn = document.getElementById('ota-notice-dismiss-btn');
    const dismissXBtn = document.getElementById('ota-notice-dismiss-x-btn');

    if (applyBtn) {
      applyBtn.addEventListener('click', () => {
        void state.applyOtaUpdateNow();
      });
    }
    if (restartBtn) {
      restartBtn.addEventListener('click', () => {
        void state.restartForStagedOtaUpdate();
      });
    }
    if (dismissBtn) {
      dismissBtn.addEventListener('click', () => {
        state.dismissOtaNotice();
      });
    }
    if (dismissXBtn) {
      dismissXBtn.addEventListener('click', () => {
        state.dismissOtaNotice();
      });
    }
  }
}

