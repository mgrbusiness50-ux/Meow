import { state } from '../../state.ts';
import type { ChatMessage, ChatMessageReply, Conversation } from '../../types.ts';
import { attachThreeDotsMenuEvents, renderThreeDotsMenu } from '../components/BlockMenu.ts';
import {
  formatPetAgeFull,
  formatPetSpeciesShort,
  formatVaccinationStatus,
} from '../../utils/petFormatters.ts';
import {
  IMAGE_BUCKET_ALLOWED_MIMES,
  SAFE_FALLBACK_AVATAR_SVG,
  SAFE_FALLBACK_PET_SVG,
  VIDEO_BUCKET_ALLOWED_MIMES,
  escapeAttr,
  escapeHtml,
  resolveTrustedUploadMime,
  sanitizeAudioSrc,
  sanitizeImageSrc,
  sanitizeTelUrl,
  sanitizeUrl,
  sanitizeVideoSrc,
  validateUploadedFile,
} from '../../utils/sanitize.ts';
import {
  MAX_CHAT_BATCH_FILES,
  LOW_MEMORY_IMAGE_PREVIEW_THRESHOLD_BYTES,
  classifyChatAttachment,
  downloadChatAttachmentWithProgress,
  formatFileSize,
  openChatAttachmentSafely,
  saveChatImageToDevice,
  shareChatAttachmentSafely,
  validateChatAttachmentContent,
} from '../../services/mediaFileService.ts';
import {
  attachLongPress,
  attachPullToRefresh,
  attachSheetDragToDismiss,
  attachContextMenu,
  showMobileToast,
} from '../../utils/touchGestures.ts';
import {
  applyMenuTransformOrigin,
  attachHoldToConfirm,
  attachMagneticButton,
  getActiveMotionTier,
  triggerLiquidHeart,
  triggerToggleSquash,
  updateSlidingPillTransform,
} from '../../utils/motion.ts';

interface PendingMediaQueueItem {
  id: string;
  type: 'image' | 'video' | 'audio' | 'file';
  fileUrl: string;
  fileName: string;
  fileSize: string;
  categoryLabel: string;
  extensionLabel: string;
  iconClass: string;
  iconBgClass: string;
  badgeClass: string;
  pendingFile?: File;
  caption?: string;
  status: 'pending' | 'uploading' | 'sent' | 'failed';
  progress: number;
  errorMessage?: string;
}

interface DownloadTransferState {
  status: 'downloading' | 'error';
  percent: number;
  controller?: AbortController;
  errorMessage?: string;
}

let chatCategoryFilter: 'all' | 'mating' | 'adoption' | 'clinics' = 'all';
let requestsDirectionFilter: 'incoming' | 'outgoing' = 'incoming';
let isStickersOpen = false;
let isMediaPickerSheetOpen = false;
let isGroupDetailsExpanded = false;
let lastRenderedChatRoomId: string | null = null;
let previewChatImageUrl: string | null = null;
let previewChatImageMsgId: string | null = null;
let pendingAttachmentQueue: PendingMediaQueueItem[] = [];
let activePendingAttachmentIndex = 0;
let isQueueSending = false;
let activeUploadAbortController: AbortController | null = null;
const downloadTransferByMsgId = new Map<string, DownloadTransferState>();
let isStickerSearchOpen = false;
let stickerSearchQuery = '';
let activeStickerTab: 'all' | 'recent' | 'favorites' | 'custom' = 'all';
let activeReplyTarget: ChatMessageReply | null = null;
let editingMessageState: {
  msgId: string;
  text: string;
  isSaving?: boolean;
  errorMessage?: string;
} | null = null;
let inRoomSearchOpen = false;
let inRoomSearchQuery = '';
let firstUnreadMsgId: string | null = null;
let userIsNearBottom = true;
let justSentMessageFlag = false;
let contextMenuState: {
  msgId: string;
  canReply: boolean;
  canEdit: boolean;
  canCopy: boolean;
  canDelete: boolean;
  canReport: boolean;
  confirmDelete: boolean;
  x: number;
  y: number;
} | null = null;
let activeContextMenuKeyHandler: ((e: KeyboardEvent) => void) | null = null;
const QUICK_REACTION_EMOJIS = ['😂', '🧡', '😹', '😿', '🙀'] as const;
const RECENT_REACTIONS_STORAGE_KEY = 'meow_recent_reaction_emojis_v1';
const REACTION_EMOJI_CATEGORIES: Record<'faces' | 'cats' | 'hands', readonly string[]> = {
  faces: ['😀','😄','😂','🤣','😊','😍','🥰','😘','😭','😢','😱','😡','🤔','😎','🥳','😴','🙏','🥺','😅','🤗','😉','😋','🤩','😤'],
  cats: ['😹','😻','😿','🙀','😾','😺','😸','😽','🐱','🐈','🐾','🧡','❤️','💛','💚','💙','💜','🤍','💔','✨','🔥','⭐','🎉','💫'],
  hands: ['👍','👎','👏','🙌','🤝','✌️','🤞','🫶','💪','👋','🫡','💯','✅','❌','⚠️','❓','❗','📌'],
};
let selectedMessageIds = new Set<string>();
let selectionModeActive = false;
let reactionBarAnchor: { msgId: string; x: number; y: number } | null = null;
let isReactionEmojiPickerOpen = false;
let reactionEmojiCategory: 'recent' | 'faces' | 'cats' | 'hands' = 'faces';
let selectionDeleteConfirmArmed = false;
let activeDeleteHoldCleanup: (() => void) | null = null;
let activeMagneticCleanup: (() => void) | null = null;
let chatListSearchOpen = false;
let chatListSearchQuery = '';
let activeSelectionKeyHandler: ((e: KeyboardEvent) => void) | null = null;
const knownConvMsgCountMap = new Map<string, number>();
let loadingOlderConvId: string | null = null;
const olderMessagesErrorByConvId = new Map<string, string>();
const reachedConversationStartIds = new Set<string>();
let pendingOlderScrollAnchor: {
  convId: string;
  prevScrollHeight: number;
  prevScrollTop: number;
  prevOldestMsgId: string | null;
} | null = null;

export const CHAT_WALLPAPER_IMAGE_URL = '/assets/chat-wallpaper.jpg';
const CHAT_PAW_BACKDROP_STYLE = `background-color: #FAF4ED; background-image: url('${CHAT_WALLPAPER_IMAGE_URL}'); background-size: cover; background-position: center; background-repeat: no-repeat;`;

// Audio recording & playback state
let mediaRecorder: MediaRecorder | null = null;
let audioChunks: Blob[] = [];
let activeRecorderMimeType = 'audio/webm';
let isRecordingAudio = false;
let recordingSeconds = 0;
let recordingTimer: ReturnType<typeof setInterval> | null = null;
let currentlyPlayingAudio: HTMLAudioElement | null = null;
let currentPlayingMsgId: string | null = null;
let chatMediaCleanupListenerBound = false;

function stopActiveRecordingResources(): void {
  if (recordingTimer) {
    clearInterval(recordingTimer);
    recordingTimer = null;
  }
  isRecordingAudio = false;
  audioChunks = [];

  const recorder = mediaRecorder;
  mediaRecorder = null;
  if (recorder) {
    try {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    } catch {
      // Ignore MediaRecorder stop errors on disposed stream
    }
    try {
      recorder.stream?.getTracks?.().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore individual track stop failures
        }
      });
    } catch {
      // Ignore stream cleanup failures
    }
  }

  if (typeof document !== 'undefined') {
    const recordingUiBar = document.getElementById('recording-ui-bar');
    if (recordingUiBar) {
      recordingUiBar.classList.remove('flex');
      recordingUiBar.classList.add('hidden');
    }
  }
}

export function disposeChatMediaResources(): void {
  stopActiveRecordingResources();
  if (currentlyPlayingAudio) {
    const prevId = currentPlayingMsgId;
    try {
      currentlyPlayingAudio.pause();
    } catch {
      // Ignore audio pause errors
    }
    currentlyPlayingAudio = null;
    currentPlayingMsgId = null;
    if (prevId && typeof document !== 'undefined') {
      const prevBtn = document.querySelector<HTMLButtonElement>(
        `.play-audio-msg-btn[data-msg-id="${prevId}"]`
      );
      if (prevBtn) {
        prevBtn.innerHTML = '<i class="fa-solid fa-play text-sm ml-0.5"></i>';
      }
    }
  }
  if (activeUploadAbortController) {
    try {
      activeUploadAbortController.abort();
    } catch {
      // Ignore abort errors
    }
    activeUploadAbortController = null;
  }
  downloadTransferByMsgId.forEach((entry) => {
    try {
      entry.controller?.abort();
    } catch {
      // Ignore abort errors
    }
  });
  downloadTransferByMsgId.clear();
}

function clearPendingAttachmentQueue(): void {
  if (activeUploadAbortController) {
    try {
      activeUploadAbortController.abort();
    } catch {
      // Ignore abort errors
    }
    activeUploadAbortController = null;
  }
  for (const item of pendingAttachmentQueue) {
    revokePreviewBlobUrl(item.fileUrl);
  }
  pendingAttachmentQueue = [];
  activePendingAttachmentIndex = 0;
  isQueueSending = false;
}

if (typeof window !== 'undefined' && !chatMediaCleanupListenerBound) {
  chatMediaCleanupListenerBound = true;
  window.addEventListener('meow:chat-media-cleanup', () => {
    disposeChatMediaResources();
  });
}

function getFilteredChatConversations(): ReturnType<typeof state.getConversations> {
  const conversations = state.getConversations();
  const q = chatListSearchQuery.trim().toLowerCase();
  return conversations.filter((c) => {
    if (chatCategoryFilter === 'mating' && c.petType !== 'mating') return false;
    if (chatCategoryFilter === 'adoption' && c.petType !== 'adoption') return false;
    if (q) {
      const hay = `${c.otherUserName || ''} ${c.petName || ''} ${c.lastMessage || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderChatCategoryPillsHtml(conversationsCount: number): string {
  const isClinics = chatCategoryFilter === 'clinics';
  return `
    <div id="chat-category-pills-container" class="flex items-center gap-2 overflow-x-auto no-scrollbar py-1" data-no-ptr="true">
      <!-- 1. الكل -->
      <button
        data-chat-filter="all"
        type="button"
        class="chat-category-btn h-10 px-4 rounded-full text-xs font-black transition-all cursor-pointer whitespace-nowrap font-baloo shadow-sm ${
          chatCategoryFilter === 'all'
            ? 'bg-brand-orange text-white shadow-soft ring-2 ring-brand-orange/30'
            : 'bg-white dark:bg-[#27201B] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-warm-textSec dark:text-[#D1C7BD] hover:bg-brand-peachBorder/20'
        }"
      >
        الكل (<span id="chat-category-all-count">${conversationsCount}</span>)
      </button>

      <!-- 2. التزاوج -->
      <button
        data-chat-filter="mating"
        type="button"
        class="chat-category-btn h-10 px-4 rounded-full text-xs font-black transition-all cursor-pointer whitespace-nowrap font-baloo shadow-sm ${
          chatCategoryFilter === 'mating'
            ? 'bg-brand-orange text-white shadow-soft ring-2 ring-brand-orange/30'
            : 'bg-white dark:bg-[#27201B] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-warm-textSec dark:text-[#D1C7BD] hover:bg-brand-peachBorder/20'
        }"
      >
        التزاوج
      </button>

      <!-- 3. التبني -->
      <button
        data-chat-filter="adoption"
        type="button"
        class="chat-category-btn h-10 px-4 rounded-full text-xs font-black transition-all cursor-pointer whitespace-nowrap font-baloo shadow-sm ${
          chatCategoryFilter === 'adoption'
            ? 'bg-brand-orange text-white shadow-soft ring-2 ring-brand-orange/30'
            : 'bg-white dark:bg-[#27201B] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-warm-textSec dark:text-[#D1C7BD] hover:bg-brand-peachBorder/20'
        }"
      >
        التبني
      </button>

      <!-- 4. العيادات (متاح قريباً) -->
      <div class="relative shrink-0">
        <button
          data-chat-filter="clinics"
          type="button"
          class="chat-category-btn h-10 px-4 rounded-full text-xs font-black transition-all cursor-pointer whitespace-nowrap font-baloo flex items-center gap-1.5 shadow-sm border-2 ${
            isClinics
              ? 'bg-brand-orange text-white shadow-soft ring-2 ring-brand-orange/30 border-brand-orange'
              : 'bg-white dark:bg-[#27201B] border-brand-peachBorder dark:border-warm-darkBorder text-warm-textSec dark:text-[#D1C7BD] opacity-85 hover:opacity-100'
          }"
        >
          <i id="chat-category-clinics-icon" class="fa-solid fa-house-medical text-xs ${isClinics ? 'text-white' : 'text-brand-orange'}"></i>
          <span>العيادات</span>
          <span id="chat-category-clinics-badge" class="text-[10px] font-black px-1.5 py-0.5 rounded-full border ${
            isClinics
              ? 'bg-white/20 text-white border-white/30'
              : 'bg-brand-cream dark:bg-[#342A24] text-brand-orange border-brand-peachBorder/80 dark:border-warm-darkBorder'
          }">
            قريباً
          </span>
        </button>
      </div>
    </div>
  `;
}

function renderChatSubTabSwitcherHtml(
  activeSubTab: 'chats' | 'requests',
  filteredConversationsCount: number,
  incomingPendingCount: number,
  totalRequestsCount: number
): string {
  return `
    <div id="chat-subtab-switcher" class="relative grid grid-cols-2 items-center bg-white/90 dark:bg-[#27201B] border-2 border-brand-peachBorder/80 dark:border-warm-darkBorder rounded-full p-1 shadow-sm">
      <div
        id="chat-subtab-pill"
        aria-hidden="true"
        class="meow-sliding-pill pointer-events-none absolute top-1 bottom-1 w-[calc(50%-0.25rem)] rounded-full bg-brand-orange shadow-soft transition-all duration-200 ease-out"
        style="right: ${activeSubTab === 'chats' ? '0.25rem' : 'calc(50%)'};"
      ></div>

      <button
        id="subtab-chats-btn"
        type="button"
        class="relative z-10 h-10 px-3.5 rounded-full text-xs sm:text-sm font-black transition-colors duration-200 flex items-center justify-center gap-2 cursor-pointer font-baloo ${
          activeSubTab === 'chats'
            ? 'text-white'
            : 'text-brand-dark/70 dark:text-[#D1C7BD] hover:text-brand-orange'
        }"
      >
        <span>المحادثات</span>
        <span id="subtab-chats-badge" class="px-2 py-0.5 rounded-full text-[11px] transition-colors ${
          activeSubTab === 'chats'
            ? 'bg-white text-brand-orange font-black'
            : 'bg-brand-peachBorder/40 dark:bg-[#342A24] text-brand-dark dark:text-white'
        }">${filteredConversationsCount}</span>
      </button>

      <button
        id="subtab-requests-btn"
        type="button"
        class="relative z-10 h-10 px-3.5 rounded-full text-xs sm:text-sm font-black transition-colors duration-200 flex items-center justify-center gap-2 cursor-pointer font-baloo ${
          activeSubTab === 'requests'
            ? 'text-white'
            : 'text-brand-dark/70 dark:text-[#D1C7BD] hover:text-brand-orange'
        }"
      >
        <span>طلبات التواصل</span>
        <span id="subtab-requests-badge" class="px-2 py-0.5 rounded-full text-[11px] transition-colors ${
          incomingPendingCount > 0
            ? 'bg-red-500 text-white font-black animate-pulse'
            : activeSubTab === 'requests'
              ? 'bg-white text-brand-orange font-black'
              : 'bg-brand-peachBorder/40 dark:bg-[#342A24] text-brand-dark dark:text-white'
        }">${incomingPendingCount > 0 ? incomingPendingCount : totalRequestsCount}</span>
      </button>
    </div>
  `;
}

function renderChatListBodyHtml(
  filteredConversations: ReturnType<typeof state.getConversations>,
  incomingRequests: ReturnType<typeof state.getIncomingContactRequests>,
  outgoingRequests: ReturnType<typeof state.getOutgoingContactRequests>,
  activeSubTab: 'chats' | 'requests'
): string {
  if (chatCategoryFilter === 'clinics') {
    return `
      <div class="bg-white/80 dark:bg-[#27201B]/80 border border-brand-peachBorder dark:border-warm-darkBorder rounded-3xl p-6 text-center space-y-3 shadow-card meow-card-enter" dir="rtl">
        <div class="w-16 h-16 rounded-2xl bg-gradient-to-tr from-brand-orange/20 to-brand-peachBorder/40 dark:from-brand-orange/30 dark:to-warm-darkBorder text-brand-orange flex items-center justify-center mx-auto text-2xl border-2 border-brand-peachBorder/80 dark:border-warm-darkBorder shadow-soft relative">
          <i class="fa-solid fa-house-medical text-2xl text-brand-orange drop-shadow-sm"></i>
          <span class="absolute -bottom-1 -right-1 w-6 h-6 bg-white dark:bg-[#342A24] border border-brand-peachBorder dark:border-warm-darkBorder rounded-full flex items-center justify-center text-brand-orange text-[11px] shadow-sm">
            <i class="fa-solid fa-stethoscope"></i>
          </span>
        </div>
        <h3 class="text-lg font-black font-baloo text-warm-text dark:text-white">محادثات العيادات البيطرية</h3>
        <p class="text-xs sm:text-sm font-bold text-warm-textSec dark:text-[#D1C7BD] max-w-xs mx-auto leading-relaxed">
          القسم ده هيبقى متاح قريبًا للتواصل المباشر مع الدكاترة البيطريين وحجز الاستشارات والمواعيد.
        </p>
        <span class="inline-block text-xs font-black px-3.5 py-1 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200/60">
          قريبًا في التحديث الجاي
        </span>
      </div>
    `;
  }

  return activeSubTab === 'chats'
    ? renderConversationsList(filteredConversations)
    : renderRequestsList(incomingRequests, outgoingRequests);
}

export function renderChatView(): string {
  const incomingRequests = state.getIncomingContactRequests();
  const outgoingRequests = state.getOutgoingContactRequests();
  const incomingPendingCount = state.getPendingRequestsCount();
  const totalRequestsCount = incomingRequests.length + outgoingRequests.length;
  const conversations = state.getConversations();
  const activeConversation = state.getActiveConversation();
  const activeSubTab = state.getChatSubTab();

  // If there's an active conversation, show WhatsApp-like chat room
  if (activeConversation) {
    return renderChatRoom(activeConversation);
  }

  const filteredConversations = getFilteredChatConversations();

  return `
    <div id="chat-list-view-root" class="w-full max-w-md mx-auto px-3.5 sm:px-4 pt-3 pb-6 flex-1 min-w-0">

      <!-- Categories & Filters Order (1. الكل, 2. التزاوج, 3. التبني, 4. العيادات) -->
      <div class="mb-3.5 flex flex-col gap-2.5">
        <div class="flex items-center gap-2 min-w-0">
          <div class="flex-1 min-w-0">
            ${renderChatCategoryPillsHtml(conversations.length)}
          </div>
          <button
            id="chat-list-search-toggle-btn"
            type="button"
            aria-label="بحث في المحادثات"
            title="بحث"
            class="w-10 h-10 rounded-full shrink-0 border-2 ${
              chatListSearchOpen
                ? 'bg-brand-orange text-white border-brand-orange'
                : 'bg-white dark:bg-[#27201B] text-brand-dark dark:text-white border-brand-peachBorder dark:border-warm-darkBorder'
            } flex items-center justify-center shadow-sm cursor-pointer transition active:scale-90"
          >
            <i class="fa-solid ${chatListSearchOpen ? 'fa-xmark' : 'fa-magnifying-glass'} text-sm"></i>
          </button>
        </div>

        <div
          id="chat-list-search-panel"
          class="meow-search-expand-panel ${chatListSearchOpen ? 'is-expanded flex' : 'hidden'} items-center gap-2 rounded-full bg-white dark:bg-[#27201B] border-2 border-brand-peachBorder dark:border-warm-darkBorder px-3.5 py-2 shadow-sm"
        >
          <i class="fa-solid fa-magnifying-glass text-brand-orange text-xs shrink-0"></i>
          <input
            id="chat-list-search-input"
            type="search"
            value="${escapeAttr(chatListSearchQuery)}"
            placeholder="ابحث بالاسم أو الأليف أو الرسالة..."
            class="w-full min-w-0 bg-transparent border-0 text-sm font-bold text-brand-dark dark:text-white placeholder-brand-subtleGray focus:outline-none font-baloo"
            autocomplete="off"
          />
        </div>

        <!-- Switcher Between Active Chats & Contact Requests -->
        ${renderChatSubTabSwitcherHtml(
          activeSubTab,
          filteredConversations.length,
          incomingPendingCount,
          totalRequestsCount
        )}
      </div>

      <!-- Content -->
      <div id="chat-tab-content">
        ${renderChatListBodyHtml(filteredConversations, incomingRequests, outgoingRequests, activeSubTab)}
      </div>

    </div>
  `;
}

function renderConversationsList(conversations: ReturnType<typeof state.getConversations>): string {
  if (conversations.length === 0) {
    return `
      <div class="relative flex flex-col items-center justify-center text-center px-4 py-7 overflow-hidden bg-white/75 dark:bg-[#27201B]/80 border border-brand-peachBorder dark:border-warm-darkBorder rounded-3xl shadow-card meow-card-enter" data-purpose="empty-messages-state">
        <div class="relative mb-4">
          <div class="w-20 h-20 rounded-full bg-gradient-to-tr from-brand-orange/20 to-brand-peachBorder/40 dark:to-warm-darkBorder flex items-center justify-center relative">
            <div class="w-14 h-14 rounded-full bg-white dark:bg-[#342A24] flex items-center justify-center shadow-soft border-2 border-brand-peachBorder/60 dark:border-warm-darkBorder">
              <i class="fa-solid fa-comments text-2xl text-brand-orange"></i>
            </div>
            <span class="absolute -bottom-1 -right-1 w-7 h-7 bg-white dark:bg-[#342A24] border-2 border-brand-peachBorder dark:border-warm-darkBorder rounded-full flex items-center justify-center text-brand-orange text-xs shadow-sm">
              <i class="fa-solid fa-paw"></i>
            </span>
          </div>
        </div>

        <h2 class="text-lg sm:text-xl font-black text-brand-dark dark:text-white mb-1.5 tracking-tight font-baloo">مفيش رسايل لسه</h2>
        <p class="text-xs sm:text-sm font-semibold text-brand-subtleGray dark:text-[#A89F91] max-w-xs leading-relaxed mb-5">
          ابدأ الكلام مع أصحاب الحيوانات الأليفة للتبني أو التزاوج وشارك حبك للمياو!
        </p>

        <button
          type="button"
          id="explore-pets-btn"
          class="h-11 px-6 rounded-full bg-brand-orange text-white font-black text-sm shadow-soft hover:bg-brand-orangeHover transition-all flex items-center gap-2 cursor-pointer font-baloo active:scale-95"
        >
          <i class="fa-solid fa-magnifying-glass text-xs"></i>
          <span>استكشف الحيوانات الموجودة</span>
        </button>
      </div>
    `;
  }

  return `
    <div class="space-y-3">
      ${conversations
        .map((conv) => {
          const resolvedPet = state.getPetForConversation(conv);
          const isGroupConv =
            conv.adoptionType === 'group' || resolvedPet?.adoptionType === 'group';
          const groupMembers =
            conv.groupMembers && conv.groupMembers.length > 0
              ? conv.groupMembers
              : resolvedPet?.groupMembers || [];
          const groupCount =
            conv.groupCount || resolvedPet?.groupCount || groupMembers.length || 2;
          const mustAdoptTogether =
            conv.mustAdoptTogether ?? resolvedPet?.mustAdoptTogether;
          const memberNames = groupMembers.map((m) => m.name).filter(Boolean);
          const groupThumbs = groupMembers
            .map((m) => m.individualPhotos?.[0] || '')
            .filter(Boolean)
            .slice(0, 4);
          const groupLocation =
            conv.petLocation ||
            (resolvedPet
              ? resolvedPet.area && resolvedPet.area !== resolvedPet.city
                ? `${resolvedPet.area}، ${resolvedPet.city}`
                : resolvedPet.city || resolvedPet.governorate
              : '');

          return `
            <div
              data-conversation-id="${escapeAttr(conv.id)}"
              class="conversation-item-card meow-card-enter ${
                conv.isPinned
                  ? 'bg-[#FFFDF7] dark:bg-[#2F251E] border-2 border-brand-orange/70 shadow-sm'
                  : 'bg-white/90 dark:bg-[#27201B] border border-brand-peachBorder dark:border-warm-darkBorder shadow-sm'
              } rounded-3xl p-3.5 flex items-center justify-between gap-3.5 cursor-pointer hover:border-brand-orange/80 transition-all duration-200 group active:scale-[0.99]"
            >
              <div class="flex items-center gap-3 flex-1 min-w-0">
                <div class="relative flex-shrink-0">
                  <img
                    src="${escapeAttr(sanitizeImageSrc(conv.otherUserAvatar, SAFE_FALLBACK_AVATAR_SVG))}"
                    alt="${escapeAttr(conv.otherUserName)}"
                    referrerpolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    data-fallback-src="${escapeAttr(SAFE_FALLBACK_AVATAR_SVG)}"
                    class="w-12 h-12 rounded-2xl object-cover border-2 border-brand-peachBorder dark:border-warm-darkBorder group-hover:border-brand-orange transition"
                  />
                  <img
                    src="${escapeAttr(sanitizeImageSrc((isGroupConv && groupThumbs[0]) || conv.petPhoto, SAFE_FALLBACK_PET_SVG))}"
                    alt="${escapeAttr(conv.petName)}"
                    loading="lazy"
                    decoding="async"
                    data-fallback-src="${escapeAttr(SAFE_FALLBACK_PET_SVG)}"
                    class="w-5 h-5 rounded-full object-cover border-2 border-white dark:border-[#27201B] absolute -bottom-1 -right-1 shadow-sm"
                  />
                </div>

                <div class="flex-1 min-w-0 text-right">
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-1.5 min-w-0">
                      ${
                        conv.isPinned
                          ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-brand-orange/15 text-brand-orange text-[10px] font-black shrink-0 font-baloo" title="محادثة مثبتة"><i class="fa-solid fa-thumbtack text-[9px]"></i> مثبتة</span>`
                          : ''
                      }
                      ${
                        conv.isMuted
                          ? `<span class="inline-flex items-center text-brand-subtleGray dark:text-[#A89F91] text-[10px] shrink-0" title="الإشعارات مكتومة"><i class="fa-solid fa-bell-slash"></i></span>`
                          : ''
                      }
                      <h4 class="text-sm font-black text-brand-dark dark:text-white group-hover:text-brand-orange transition truncate font-baloo m-0">${escapeHtml(conv.otherUserName)}</h4>
                    </div>
                    <span class="text-[10px] text-brand-subtleGray dark:text-[#A89F91] font-bold whitespace-nowrap">${escapeHtml(conv.lastMessageTime)}</span>
                  </div>

                  <div class="text-[11px] font-bold text-brand-orange mt-0.5 truncate font-baloo">
                    بخصوص: ${escapeHtml(conv.petName)} (${conv.petType === 'mating' ? 'تزاوج' : isGroupConv ? `تبني جماعي • ${groupCount} حيوانات` : 'تبني'})
                  </div>

                  ${
                    isGroupConv
                      ? `
                      <div class="mt-1 px-3 py-2 rounded-2xl bg-[#fff5ea]/90 border border-brand-orange/30 text-[10px] font-bold text-brand-dark space-y-1">
                        <div class="flex items-center justify-between gap-1.5">
                          <span class="truncate">
                            🐾 ${memberNames.length > 0 ? escapeHtml(memberNames.join('، ')) : `${groupCount} حيوانات`}
                          </span>
                          <span class="shrink-0 font-black ${mustAdoptTogether ? 'text-brand-orange' : 'text-emerald-700'}">
                            ${mustAdoptTogether ? 'مع بعض بس' : 'مع بعض أو لوحده'}
                          </span>
                        </div>
                        ${
                          groupThumbs.length > 0 || groupLocation
                            ? `
                              <div class="flex items-center justify-between gap-1.5">
                                ${
                                  groupThumbs.length > 0
                                    ? `
                                      <div class="flex items-center gap-1">
                                        ${groupThumbs
                                          .map(
                                            (thumb) => `
                                              <img src="${escapeAttr(sanitizeImageSrc(thumb, SAFE_FALLBACK_PET_SVG))}" alt="حيوان في المجموعة" loading="lazy" decoding="async" class="w-4 h-4 rounded-md object-cover border border-brand-peachBorder" />
                                            `
                                          )
                                          .join('')}
                                      </div>
                                    `
                                    : ''
                                }
                                ${
                                  groupLocation
                                    ? `<span class="text-[9px] font-bold text-brand-subtleGray truncate">${escapeHtml(groupLocation)}</span>`
                                    : ''
                                }
                              </div>
                            `
                            : ''
                        }
                      </div>
                      `
                      : ''
                  }

                  <p class="text-xs font-semibold text-brand-subtleGray dark:text-[#A89F91] truncate mt-0.5 mb-0">
                    ${escapeHtml(conv.lastMessage)}
                  </p>
                </div>
              </div>

              <div class="flex items-center gap-1.5 flex-shrink-0">
                ${
                  conv.unreadCount > 0
                    ? `<span class="w-5 h-5 rounded-full bg-brand-orange text-white text-[10px] font-black flex items-center justify-center shadow-soft">${conv.unreadCount}</span>`
                    : ''
                }
                ${renderThreeDotsMenu({
                  userId: conv.otherUserId,
                  userName: conv.otherUserName,
                  userAvatar: conv.otherUserAvatar,
                  petId: conv.petId,
                  petName: conv.petName,
                  conversationId: conv.id,
                  isPinned: Boolean(conv.isPinned),
                  showPinActions: true,
                  showDeleteConversation: true,
                  reportTargetType: 'chat',
                  buttonClass:
                    'w-9 h-9 min-w-[36px] min-h-[36px] bg-transparent border-0 text-brand-subtleGray hover:text-brand-orange dark:hover:text-brand-orange inline-flex items-center justify-center transition cursor-pointer active:scale-90',
                  dropdownAlign: 'left',
                })}
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderRequestsList(
  incomingRequests: ReturnType<typeof state.getIncomingContactRequests>,
  outgoingRequests: ReturnType<typeof state.getOutgoingContactRequests>
): string {
  const incomingPendingCount = incomingRequests.filter(
    (r) => r.status === 'pending' && !r.isWithdrawn
  ).length;
  const activeList =
    requestsDirectionFilter === 'incoming' ? incomingRequests : outgoingRequests;

  const directionSwitcherHtml = `
    <div id="req-direction-switcher" class="relative grid grid-cols-2 items-center bg-white/90 dark:bg-[#27201B] border border-brand-peachBorder/80 dark:border-warm-darkBorder rounded-2xl p-1 shadow-sm">
      <div
        id="req-direction-pill"
        aria-hidden="true"
        class="meow-sliding-pill pointer-events-none absolute top-1 bottom-1 w-[calc(50%-0.25rem)] rounded-xl bg-brand-orange shadow-sm"
        style="right: ${requestsDirectionFilter === 'incoming' ? '0.25rem' : 'calc(50%)'};"
      ></div>
      <button
        type="button"
        data-req-direction="incoming"
        class="req-direction-btn relative z-10 h-9 px-3 rounded-xl text-xs font-black transition-colors duration-200 flex items-center justify-center gap-1.5 cursor-pointer font-baloo ${
          requestsDirectionFilter === 'incoming'
            ? 'text-white'
            : 'text-brand-dark/75 dark:text-[#D1C7BD] hover:text-brand-orange'
        }"
      >
        <span>الواردة</span>
        <span id="req-direction-incoming-badge" class="px-1.5 py-0.5 rounded-full text-[10px] transition-colors ${
          requestsDirectionFilter === 'incoming'
            ? 'bg-white text-brand-orange font-black'
            : incomingPendingCount > 0
              ? 'bg-red-500 text-white font-black'
              : 'bg-brand-peachBorder/40 dark:bg-[#342A24] text-brand-dark dark:text-white'
        }">${incomingRequests.length}</span>
      </button>

      <button
        type="button"
        data-req-direction="outgoing"
        class="req-direction-btn relative z-10 h-9 px-3 rounded-xl text-xs font-black transition-colors duration-200 flex items-center justify-center gap-1.5 cursor-pointer font-baloo ${
          requestsDirectionFilter === 'outgoing'
            ? 'text-white'
            : 'text-brand-dark/75 dark:text-[#D1C7BD] hover:text-brand-orange'
        }"
      >
        <span>الصادرة</span>
        <span id="req-direction-outgoing-badge" class="px-1.5 py-0.5 rounded-full text-[10px] transition-colors ${
          requestsDirectionFilter === 'outgoing'
            ? 'bg-white text-brand-orange font-black'
            : 'bg-brand-peachBorder/40 dark:bg-[#342A24] text-brand-dark dark:text-white'
        }">${outgoingRequests.length}</span>
      </button>
    </div>
  `;

  const renderRequestsInnerHtml = () => {
    if (activeList.length === 0) {
      return `
        <div class="bg-white/75 dark:bg-[#27201B]/80 border border-brand-peachBorder dark:border-warm-darkBorder rounded-3xl p-6 text-center space-y-2.5 shadow-card meow-card-enter">
          <div class="w-14 h-14 rounded-full bg-brand-orange/15 text-brand-orange flex items-center justify-center mx-auto text-xl border-2 border-brand-peachBorder/60 dark:border-warm-darkBorder">
            <i class="fa-solid ${requestsDirectionFilter === 'incoming' ? 'fa-inbox' : 'fa-paper-plane'}"></i>
          </div>
          <h3 class="text-base sm:text-lg font-black text-brand-dark dark:text-white font-baloo m-0">
            ${
              requestsDirectionFilter === 'incoming'
                ? 'مفيش طلبات واردة دلوقتي'
                : 'لم ترسل أي طلبات تواصل بعد'
            }
          </h3>
          <p class="text-xs sm:text-sm font-bold text-brand-subtleGray dark:text-[#A89F91] max-w-xs mx-auto leading-relaxed">
            ${
              requestsDirectionFilter === 'incoming'
                ? 'لما حد من أصحاب الحيوانات يهتم بحيوانك، طلباته هتظهر هنا عشان توافق أو ترفض.'
                : 'الطلبات اللي بتبعتها للتزاوج أو التبني هتظهر هنا عشان تتابع حالتها أو تسحبها قبل الموافقة.'
            }
          </p>
        </div>
      `;
    }

    const privacy = state.getRequestsPrivacySummary(activeList);
    const privacyNoticeText = !privacy.hasPublicPhoneRequests
      ? 'الخصوصية شغالة: أرقام الموبايل مخفية افتراضيًا حسب إعدادات الحسابات، وتقدروا تتكلموا بأمان جوا الشات.'
      : !privacy.hasHiddenPhoneRequests
      ? 'حسب إعدادات الخصوصية دلوقتي: ممكن يظهر رقم الموبايل للي فعّل خيار «إظهار رقم الهاتف في الملف الشخصي» في الإعدادات.'
      : 'احترامًا لإعدادات الخصوصية: رقم الموبايل بيظهر بس للي فعّلوا إظهاره في الإعدادات، وبيفضل مخفي للباقي.';

    return `
      <div class="p-3 rounded-2xl bg-brand-orange/10 border border-brand-peachBorder/80 dark:border-warm-darkBorder text-xs font-bold text-brand-dark dark:text-[#EFE6DD] flex items-center gap-2.5 shadow-sm">
        <i class="fa-solid fa-shield-halved text-brand-orange text-sm shrink-0"></i>
        <span>${privacyNoticeText}</span>
      </div>

      ${activeList
        .map((req) => {
          const isWithdrawn = Boolean(req.isWithdrawn);
          const isPending = req.status === 'pending' && !isWithdrawn;
          const isAccepted = req.status === 'accepted';
          const isRejected = req.status === 'rejected' && !isWithdrawn;
          const previewPet = state.getPetForRequestPreview(req);
          const isGroupPet = previewPet?.adoptionType === 'group';
          const isIncoming = req.senderId !== state.getUser().id;
          const displayUserName = isIncoming
            ? req.senderName
            : previewPet?.ownerName || 'صاحب الأليف';
          const displayUserAvatar = isIncoming
            ? req.senderAvatar
            : previewPet?.ownerAvatar || '';
          const menuTargetUserId = isIncoming ? req.senderId : (previewPet?.ownerId || '');
          const menuTargetUserName = isIncoming ? req.senderName : (previewPet?.ownerName || 'صاحب الأليف');
          const menuTargetUserAvatar = isIncoming ? req.senderAvatar : (previewPet?.ownerAvatar || '');
          const reqGroupMembers = isGroupPet ? previewPet?.groupMembers || [] : [];
          const reqGroupCount = previewPet?.groupCount || reqGroupMembers.length || 2;
          const reqThumb = isGroupPet
            ? reqGroupMembers.find((m) => m.individualPhotos?.[0])?.individualPhotos?.[0] || previewPet?.photos[0] || ''
            : previewPet?.photos[0] || '';
          const reqLocation = previewPet?.city || previewPet?.governorate || '';

          return `
            <div class="request-item-card meow-card-enter bg-white/95 dark:bg-[#27201B] border-2 border-brand-peachBorder dark:border-warm-darkBorder rounded-3xl p-4 shadow-sm space-y-2.5 text-right">
              <div class="flex items-center justify-between gap-2.5">
                <div class="flex items-center gap-2.5 min-w-0">
                  <img
                    src="${escapeAttr(sanitizeImageSrc(displayUserAvatar, SAFE_FALLBACK_AVATAR_SVG))}"
                    alt="${escapeAttr(displayUserName)}"
                    referrerpolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    data-fallback-src="${escapeAttr(SAFE_FALLBACK_AVATAR_SVG)}"
                    class="w-11 h-11 rounded-full object-cover border-2 border-brand-peachBorder dark:border-warm-darkBorder shadow-sm shrink-0"
                  />
                  <div class="min-w-0">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <h4 class="text-sm sm:text-base font-black text-brand-dark dark:text-white truncate font-baloo m-0">${
                        isIncoming ? escapeHtml(displayUserName) : `إلى: ${escapeHtml(displayUserName)}`
                      }</h4>
                      <span class="text-[10px] font-black px-2.5 py-0.5 rounded-full ${
                        req.type === 'mating'
                          ? 'bg-brand-orange/10 text-brand-orange border border-brand-peachBorder dark:border-warm-darkBorder'
                          : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60'
                      }">
                        ${req.type === 'mating' ? 'تزاوج' : 'تبني'}
                      </span>
                    </div>
                    <div class="text-[11px] font-bold text-brand-subtleGray dark:text-[#A89F91] truncate mt-0.5">
                      بخصوص: <strong class="text-brand-dark dark:text-white">${escapeHtml(req.receiverPetName)}</strong> • ${escapeHtml(req.timestamp)}
                    </div>
                  </div>
                </div>

                <div class="flex items-center gap-1.5 shrink-0">
                  ${
                    isWithdrawn
                      ? `<span class="text-[11px] font-black px-2.5 py-1 rounded-full bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300">تم السحب</span>`
                      : isAccepted
                      ? `<span class="text-[11px] font-black px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300">تمت الموافقة</span>`
                      : isRejected
                      ? `<span class="text-[11px] font-black px-2.5 py-1 rounded-full bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300">مرفوض</span>`
                      : `<span class="text-[11px] font-black px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">قيد الانتظار</span>`
                  }
                  ${
                    menuTargetUserId && menuTargetUserId !== state.getUser().id
                      ? renderThreeDotsMenu({
                          userId: menuTargetUserId,
                          userName: menuTargetUserName,
                          userAvatar: menuTargetUserAvatar,
                          petId: previewPet?.id || req.senderPetId || req.receiverPetId,
                          petName: previewPet?.name || req.senderPetName || req.receiverPetName,
                          reportTargetType: 'request',
                          buttonClass:
                            'w-9 h-9 min-w-[36px] min-h-[36px] bg-transparent border-0 text-brand-subtleGray hover:text-brand-orange dark:hover:text-brand-orange inline-flex items-center justify-center transition cursor-pointer active:scale-90',
                          dropdownAlign: 'left',
                        })
                      : ''
                  }
                </div>
              </div>

              ${
                previewPet
                  ? `
                    <div
                      data-preview-request-id="${escapeAttr(req.id)}"
                      class="preview-request-pet-card p-2.5 rounded-2xl bg-[#FFF9E9]/90 dark:bg-[#342A24]/80 border border-brand-peachBorder/80 dark:border-warm-darkBorder flex items-center justify-between gap-2.5 hover:border-brand-orange/70 transition cursor-pointer"
                    >
                      <div class="flex items-center gap-2.5 min-w-0">
                        <img
                          src="${escapeAttr(sanitizeImageSrc(reqThumb, SAFE_FALLBACK_PET_SVG))}"
                          alt="${escapeAttr(previewPet.name)}"
                          loading="lazy"
                          decoding="async"
                          data-fallback-src="${escapeAttr(SAFE_FALLBACK_PET_SVG)}"
                          class="w-10 h-10 rounded-full object-cover border border-brand-peachBorder dark:border-warm-darkBorder shrink-0"
                        />
                        <div class="min-w-0">
                          <div class="flex items-center gap-1.5">
                            <span class="text-xs font-black text-brand-dark dark:text-white font-baloo truncate">${escapeHtml(previewPet.name)}</span>
                            ${
                              isGroupPet
                                ? `<span class="text-[10px] font-black px-2 py-0.5 rounded-full bg-brand-orange text-white shrink-0">جماعي (${reqGroupCount})</span>`
                                : ''
                            }
                          </div>
                          <p class="text-[11px] font-bold text-brand-subtleGray dark:text-[#A89F91] truncate m-0">
                            ${isGroupPet ? (previewPet.mustAdoptTogether ? 'مع بعض بس' : 'مع بعض أو لوحده') : escapeHtml(previewPet.breed)}${reqLocation ? ` • ${escapeHtml(reqLocation)}` : ''}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        data-preview-request-id="${escapeAttr(req.id)}"
                        class="preview-request-pet-btn h-8 px-3 rounded-full bg-white dark:bg-[#27201B] border border-brand-peachBorder dark:border-warm-darkBorder hover:border-brand-orange text-brand-orange text-xs font-black transition cursor-pointer shrink-0 font-baloo active:scale-95"
                      >
                        معاينة
                      </button>
                    </div>
                  `
                  : ''
              }

              <p class="text-xs font-semibold text-brand-dark/90 dark:text-[#EFE6DD] bg-[#FFFDF8] dark:bg-[#1E1713] border border-brand-peachBorder/50 dark:border-warm-darkBorder rounded-2xl px-3.5 py-2.5 m-0 leading-relaxed line-clamp-2">
                "${escapeHtml(req.message)}"
              </p>

              ${
                isIncoming && isPending
                  ? `
                  <div class="flex items-center justify-end gap-2 pt-1">
                    <button
                      data-reject-request-id="${escapeAttr(req.id)}"
                      class="reject-request-btn h-9 px-4 rounded-full bg-white dark:bg-[#342A24] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-brand-dark dark:text-white text-xs font-bold hover:bg-brand-peachBorder/20 transition active:scale-95 cursor-pointer font-baloo"
                      type="button"
                    >
                      رفض
                    </button>
                    <button
                      data-approve-request-id="${escapeAttr(req.id)}"
                      class="approve-request-btn h-9 px-4 rounded-full bg-brand-orange text-white text-xs font-black shadow-soft hover:bg-brand-orangeHover transition active:scale-95 cursor-pointer font-baloo"
                      type="button"
                    >
                      موافقة ومحادثة
                    </button>
                  </div>
                  `
                  : !isIncoming && isPending
                  ? `
                  <div class="flex justify-end pt-1">
                    <button
                      data-withdraw-request-id="${escapeAttr(req.id)}"
                      class="withdraw-request-btn h-9 px-4 rounded-full bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-red-600 dark:text-red-300 text-xs font-black hover:bg-red-100 transition active:scale-95 cursor-pointer font-baloo"
                      type="button"
                    >
                      سحب الطلب
                    </button>
                  </div>
                  `
                  : isAccepted
                  ? `
                  <div class="flex justify-end pt-1">
                    <button
                      data-request-id="${escapeAttr(req.id)}"
                      data-other-user-id="${escapeAttr(menuTargetUserId)}"
                      class="view-conversation-direct-btn h-9 px-4 rounded-full bg-white dark:bg-[#342A24] border-2 border-brand-orange text-brand-orange text-xs font-black hover:bg-brand-orange/10 transition active:scale-95 cursor-pointer font-baloo"
                      type="button"
                    >
                      فتح المحادثة
                    </button>
                  </div>
                  `
                  : ''
              }
            </div>
          `;
        })
        .join('')}
    `;
  };

  return `
    <div class="space-y-3">
      ${directionSwitcherHtml}
      <div id="chat-requests-list-body" class="space-y-3">
        ${renderRequestsInnerHtml()}
      </div>
    </div>
  `;
}

function formatMessageTextWithLinks(text: string, isUser: boolean): string {
  if (!text) return '';
  const urlRegex = /(https?:\/\/[^\s<>"']+)/gi;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = urlRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(text.slice(lastIndex, match.index));
    }
    let rawUrl = match[0];
    let trailing = '';
    while (rawUrl.length > 0 && /[.,!?:;)\]]$/.test(rawUrl)) {
      trailing = rawUrl.slice(-1) + trailing;
      rawUrl = rawUrl.slice(0, -1);
    }
    const safeUrl = sanitizeUrl(rawUrl, '');
    if (safeUrl) {
      result += `<a href="${escapeAttr(safeUrl)}" target="_blank" rel="noopener noreferrer" class="underline decoration-dotted break-all ${
        isUser ? 'text-white font-black' : 'text-brand-orange font-black'
      }">${escapeHtml(rawUrl)}</a>${escapeHtml(trailing)}`;
    } else {
      result += escapeHtml(match[0]);
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    result += escapeHtml(text.slice(lastIndex));
  }
  return result;
}

function canEditChatMessage(msg: ChatMessage | undefined): boolean {
  return Boolean(
    msg &&
      msg.isFromUser &&
      msg.senderId !== 'system' &&
      !msg.deletedAt &&
      (!msg.type || msg.type === 'text') &&
      msg.localStatus !== 'sending'
  );
}

function revokePreviewBlobUrl(url?: string | null): void {
  if (url && url.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore object URL revoke failures
    }
  }
}

function getMessagePreviewSnippet(msg: ChatMessage): string {
  if (msg.deletedAt) return 'اتمسحت الرسالة دي';
  if (msg.type === 'image') return msg.text ? `📷 ${msg.text}` : '📷 صورة';
  if (msg.type === 'video') return msg.text ? `🎬 ${msg.text}` : '🎬 فيديو';
  if (msg.type === 'audio') return '🎤 رسالة صوتية';
  if (msg.type === 'sticker') return `🎭 ${msg.stickerTitle || 'ملصق'}`;
  if (msg.type === 'file') return `📎 ${msg.fileName || 'ملف مرفق'}`;
  return (msg.text || '').trim();
}

function isSameSenderGrouped(a: ChatMessage | undefined, b: ChatMessage): boolean {
  if (!a) return false;
  if (a.senderId === 'system' || b.senderId === 'system') return false;
  if (a.isFromUser !== b.isFromUser || a.senderId !== b.senderId) return false;
  if (typeof a.createdAtMs === 'number' && typeof b.createdAtMs === 'number') {
    return Math.abs(b.createdAtMs - a.createdAtMs) <= 120_000;
  }
  return a.timestamp === b.timestamp;
}

function renderChatHeaderSubtitle(
  conv: Conversation,
  isGroupConv: boolean,
  groupCount: number
): string {
  const petTypeLabel =
    conv.petType === 'mating'
      ? 'تزاوج'
      : isGroupConv
        ? `تبني جماعي • ${groupCount} حيوانات`
        : 'تبني';
  return `${escapeHtml(conv.petName)} (${petTypeLabel}) • ${
    conv.isMuted ? 'مكتومة' : 'متصل الآن'
  }`;
}

function renderInRoomSearchBarHtml(conv: Conversation): string {
  const query = inRoomSearchQuery.trim().toLowerCase();
  const hitsCount = query
    ? conv.messages.filter(
        (m) =>
          m.senderId !== 'system' &&
          !m.deletedAt &&
          ((m.text || '').toLowerCase().includes(query) ||
            (m.fileName || '').toLowerCase().includes(query) ||
            (m.stickerTitle || '').toLowerCase().includes(query))
      ).length
    : 0;

  return `
    <div id="chat-inroom-search-bar" class="${
      inRoomSearchOpen ? 'flex' : 'hidden'
    } shrink-0 bg-[#FFFDF8] dark:bg-[#221B17] border-b border-brand-peachBorder/70 dark:border-warm-darkBorder px-3.5 py-2 items-center gap-2 z-25">
      <div class="flex-1 min-w-0 relative flex items-center">
        <i class="fa-solid fa-magnifying-glass text-xs text-brand-subtleGray absolute right-3 pointer-events-none"></i>
        <input
          id="chat-inroom-search-input"
          type="text"
          value="${escapeAttr(inRoomSearchQuery)}"
          placeholder="ابحث جوه المحادثة..."
          class="w-full h-9 pr-8 pl-3 rounded-full bg-white dark:bg-[#1A1512] border border-brand-peachBorder dark:border-warm-darkBorder text-xs font-bold text-brand-dark dark:text-white placeholder-brand-subtleGray font-baloo"
          autocomplete="off"
        />
      </div>
      ${
        query
          ? `<span id="chat-inroom-search-count" class="text-[11px] font-black text-brand-orange px-2 py-1 rounded-full bg-brand-orange/10 shrink-0">${hitsCount}</span>`
          : '<span id="chat-inroom-search-count" class="hidden"></span>'
      }
      <button
        id="chat-inroom-search-close-btn"
        type="button"
        aria-label="إغلاق البحث"
        class="w-8 h-8 rounded-full bg-black/5 dark:bg-white/10 text-brand-dark dark:text-white hover:text-brand-orange flex items-center justify-center text-xs cursor-pointer shrink-0"
      >
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
  `;
}

function renderReplyPreviewBarHtml(): string {
  if (!activeReplyTarget) {
    return `<div id="chat-reply-preview-bar" class="hidden"></div>`;
  }
  return `
    <div id="chat-reply-preview-bar" class="pointer-events-auto mb-2 flex items-center justify-between gap-2.5 bg-[#FFF9E9]/98 dark:bg-[#27201B]/98 backdrop-blur-md border-2 border-brand-peachBorder dark:border-warm-darkBorder border-r-4 border-r-brand-orange rounded-2xl px-3.5 py-2 shadow-sm animate-fade-in">
      <div class="min-w-0 flex-1 text-right">
        <p class="text-[11px] font-black text-brand-orange m-0 truncate font-baloo">
          الرد على ${escapeHtml(activeReplyTarget.senderName || 'رسالة')}
        </p>
        <p class="text-xs font-bold text-brand-dark/80 dark:text-[#D1C7BD] m-0 truncate">
          ${escapeHtml(activeReplyTarget.text || 'رسالة')}
        </p>
      </div>
      <button
        id="chat-cancel-reply-btn"
        type="button"
        aria-label="إلغاء الرد"
        class="w-7 h-7 rounded-full bg-black/5 dark:bg-white/10 text-brand-dark dark:text-white hover:text-red-500 flex items-center justify-center text-xs cursor-pointer shrink-0"
      >
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
  `;
}

function renderEditMessageBarHtml(): string {
  if (!editingMessageState) {
    return `<div id="chat-edit-bar" class="hidden"></div>`;
  }
  const { text, isSaving, errorMessage } = editingMessageState;
  return `
    <div id="chat-edit-bar" class="pointer-events-auto mb-2 bg-[#FFF9E9]/98 dark:bg-[#27201B]/98 backdrop-blur-md border-2 border-brand-orange/80 dark:border-warm-darkBorder border-r-4 border-r-brand-orange rounded-2xl px-3.5 py-2.5 shadow-sm animate-fade-in space-y-2" dir="rtl">
      <div class="flex items-center justify-between gap-2">
        <span class="inline-flex items-center gap-1.5 text-[11px] font-black text-brand-orange font-baloo">
          <i class="fa-solid fa-pen text-[10px]"></i>
          <span>تعديل الرسالة</span>
        </span>
        <button
          id="chat-cancel-edit-btn"
          type="button"
          aria-label="إلغاء تعديل الرسالة"
          ${isSaving ? 'disabled' : ''}
          class="w-7 h-7 rounded-full bg-black/5 dark:bg-white/10 text-brand-dark dark:text-white hover:text-red-500 flex items-center justify-center text-xs cursor-pointer shrink-0"
        >
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      ${
        errorMessage
          ? `<p id="chat-edit-error-msg" class="text-[11px] font-bold text-red-600 m-0">${escapeHtml(errorMessage)}</p>`
          : '<p id="chat-edit-error-msg" class="hidden"></p>'
      }
      <div class="flex items-center gap-2">
        <input
          id="chat-edit-input"
          type="text"
          value="${escapeAttr(text)}"
          placeholder="اكتب النص المعدّل..."
          maxlength="4000"
          ${isSaving ? 'disabled' : ''}
          class="flex-1 min-w-0 h-10 px-3.5 rounded-full bg-white dark:bg-[#1E1713] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-sm font-bold text-brand-dark dark:text-white placeholder-brand-subtleGray focus:outline-none focus:border-brand-orange font-baloo"
          autocomplete="off"
        />
        <button
          id="chat-confirm-edit-btn"
          type="button"
          ${isSaving ? 'disabled' : ''}
          class="h-10 px-4 rounded-full bg-brand-orange hover:bg-brand-orangeHover text-white text-xs font-black shadow-soft flex items-center justify-center gap-1.5 transition active:scale-95 ${
            isSaving ? 'opacity-75 cursor-wait' : 'cursor-pointer'
          } shrink-0 font-baloo"
        >
          <span>${isSaving ? 'بنحفظ...' : 'حفظ'}</span>
          <i class="fa-solid ${isSaving ? 'fa-spinner fa-spin' : 'fa-check'} text-[11px]"></i>
        </button>
      </div>
    </div>
  `;
}

function getPinnedPrivacySystemMessage(conv: Conversation): ChatMessage | undefined {
  return conv.messages.find(
    (m) =>
      m.senderId === 'system' &&
      !m.deletedAt &&
      ((m.text || '').includes('اتوافق على طلب التواصل') ||
        (m.text || '').includes('طلب التواصل') ||
        (m.text || '').includes('الخصوصية'))
  );
}

function renderPinnedPrivacyNoticeHtml(pinnedMsg: ChatMessage | undefined): string {
  if (!pinnedMsg) return '<div id="chat-pinned-privacy-notice" class="hidden"></div>';
  return `
    <div id="chat-pinned-privacy-notice" class="px-1 pt-0.5 pb-2 flex justify-center select-none">
      <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/95 dark:bg-[#27201B]/95 border border-brand-peachBorder/70 dark:border-warm-darkBorder text-[11px] font-bold text-brand-orange text-center max-w-[96%] shadow-xs leading-snug font-baloo">
        <i class="fa-solid fa-shield-halved text-[10px] shrink-0"></i>
        <span>${escapeHtml(pinnedMsg.text)}</span>
      </span>
    </div>
  `;
}

function renderOlderMessagesSlotHtml(conv: Conversation): string {
  const isLoading = loadingOlderConvId === conv.id;
  const hasMore = state.hasOlderConversationMessages(conv.id);
  const errorMsg = olderMessagesErrorByConvId.get(conv.id);
  const reachedStart = reachedConversationStartIds.has(conv.id);

  if (isLoading) {
    return `
      <div id="chat-older-messages-loading" class="flex justify-center py-1.5 select-none">
        <span class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/95 dark:bg-[#27201B]/95 border border-brand-peachBorder dark:border-warm-darkBorder text-xs font-bold text-brand-orange shadow-xs font-baloo">
          <i class="fa-solid fa-spinner fa-spin text-[11px]"></i>
          <span>جاري تحميل الرسائل الأقدم...</span>
        </span>
      </div>
    `;
  }

  if (errorMsg) {
    return `
      <div id="chat-older-messages-error" class="flex flex-col items-center gap-1.5 py-1.5 text-center">
        <span class="text-[11px] font-bold text-red-600 dark:text-red-400 font-baloo">${escapeHtml(errorMsg)}</span>
        <button
          id="chat-load-older-btn"
          type="button"
          data-conv-id="${escapeAttr(conv.id)}"
          class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/95 dark:bg-[#27201B]/95 border border-red-300 dark:border-red-800 text-xs font-black text-red-600 dark:text-red-400 hover:bg-red-50 transition cursor-pointer active:scale-95 shadow-xs font-baloo"
        >
          <i class="fa-solid fa-rotate-right text-[11px]"></i>
          <span>إعادة المحاولة</span>
        </button>
      </div>
    `;
  }

  if (hasMore) {
    return `
      <div class="flex justify-center py-1.5">
        <button
          id="chat-load-older-btn"
          type="button"
          data-conv-id="${escapeAttr(conv.id)}"
          class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/95 dark:bg-[#27201B]/95 border border-brand-peachBorder dark:border-warm-darkBorder text-xs font-black text-brand-orange hover:bg-brand-orange hover:text-white transition cursor-pointer active:scale-95 shadow-xs font-baloo"
        >
          <i class="fa-solid fa-clock-rotate-left text-[11px]"></i>
          <span>تحميل رسائل أقدم</span>
        </button>
      </div>
    `;
  }

  if (reachedStart && conv.messages.length > 0) {
    return `
      <div id="chat-older-messages-end" class="flex justify-center py-1 select-none">
        <span class="px-3 py-1 rounded-full bg-white/80 dark:bg-[#27201B]/80 border border-brand-peachBorder/50 dark:border-warm-darkBorder text-[11px] font-bold text-brand-subtleGray dark:text-[#A89F91] font-baloo">
          وصلت لبداية المحادثة 🐾
        </span>
      </div>
    `;
  }

  return '';
}

function bindOlderMessagesSlotEvents(convId: string): void {
  const btn = document.getElementById('chat-load-older-btn') as HTMLButtonElement | null;
  if (!btn) return;
  btn.addEventListener('click', () => {
    void triggerLoadOlderMessages(convId, 'click');
  });
}

function updateOlderMessagesSlotInPlace(conv: Conversation, preserveScroll = false): void {
  const slot = document.getElementById('chat-older-messages-slot');
  if (!slot) return;
  const scrollContainer = preserveScroll
    ? document.getElementById('chat-messages-container')
    : null;
  const prevHeight = scrollContainer?.scrollHeight ?? 0;
  const prevTop = scrollContainer?.scrollTop ?? 0;

  slot.innerHTML = renderOlderMessagesSlotHtml(conv);
  bindOlderMessagesSlotEvents(conv.id);

  if (scrollContainer && !userIsNearBottom) {
    const delta = scrollContainer.scrollHeight - prevHeight;
    if (delta !== 0) {
      scrollContainer.scrollTop = Math.max(0, prevTop + delta);
    }
  }
}

async function triggerLoadOlderMessages(
  convId: string,
  source: 'click' | 'scroll'
): Promise<void> {
  const activeConv = state.getActiveConversation();
  if (!activeConv || activeConv.id !== convId) return;
  if (loadingOlderConvId === convId) return;
  if (!state.hasOlderConversationMessages(convId)) return;
  if (source === 'scroll' && olderMessagesErrorByConvId.has(convId)) return;

  const scrollContainer = document.getElementById('chat-messages-container');
  if (scrollContainer) {
    pendingOlderScrollAnchor = {
      convId,
      prevScrollHeight: scrollContainer.scrollHeight,
      prevScrollTop: scrollContainer.scrollTop,
      prevOldestMsgId: activeConv.messages[0]?.id ?? null,
    };
  }
  userIsNearBottom = false;
  loadingOlderConvId = convId;
  olderMessagesErrorByConvId.delete(convId);
  updateOlderMessagesSlotInPlace(activeConv, Boolean(scrollContainer));

  let loaded = false;
  try {
    loaded = await state.loadOlderMessagesForConversationAsync(convId);
    if (loaded && !state.hasOlderConversationMessages(convId)) {
      reachedConversationStartIds.add(convId);
    }
    if (!loaded && state.getActiveConversation()?.id === convId && state.hasOlderConversationMessages(convId)) {
      olderMessagesErrorByConvId.set(convId, 'تعذر تحميل الرسائل الأقدم. حاول مرة أخرى.');
    }
  } catch {
    if (state.getActiveConversation()?.id === convId && state.hasOlderConversationMessages(convId)) {
      olderMessagesErrorByConvId.set(convId, 'تعذر تحميل الرسائل الأقدم. حاول مرة أخرى.');
    }
  } finally {
    if (loadingOlderConvId === convId) {
      loadingOlderConvId = null;
    }
    if (!loaded && pendingOlderScrollAnchor?.convId === convId) {
      pendingOlderScrollAnchor = null;
    }
    const latestConv = state.getActiveConversation();
    if (latestConv && latestConv.id === convId) {
      updateOlderMessagesSlotInPlace(latestConv, !loaded);
    }
  }
}

function renderChatMessagesListHtml(
  conv: Conversation,
  pinnedSystemMsgId?: string
): string {
  const visibleMessages = pinnedSystemMsgId
    ? conv.messages.filter((m) => m.id !== pinnedSystemMsgId)
    : conv.messages;

  if (visibleMessages.length === 0) {
    if (state.getOfflineStatus().isSyncing) {
      return `
        <div id="chat-skeleton-handoff" class="space-y-3 py-2" aria-busy="true" aria-label="جاري تحميل الرسائل">
          <div class="flex justify-start"><div class="meow-skeleton-bar h-10 w-44 rounded-2xl bg-white/80 dark:bg-[#27201B]"></div></div>
          <div class="flex justify-end"><div class="meow-skeleton-bar h-12 w-52 rounded-2xl bg-brand-orange/25"></div></div>
          <div class="flex justify-start"><div class="meow-skeleton-bar h-9 w-36 rounded-2xl bg-white/80 dark:bg-[#27201B]"></div></div>
        </div>
      `;
    }
    return `
      <div class="meow-content-handoff flex justify-center my-4 select-none">
        <span class="px-4 py-2 rounded-2xl bg-white/90 dark:bg-[#27201B]/90 border border-brand-peachBorder/70 dark:border-warm-darkBorder text-xs font-bold text-brand-subtleGray dark:text-[#D1C7BD] text-center shadow-xs font-baloo">
          ابدأ الكلام دلوقتي — كل رسائلكم محفوظة ومؤمّنة 🐾
        </span>
      </div>
    `;
  }

  const normalizedSearch = inRoomSearchOpen ? inRoomSearchQuery.trim().toLowerCase() : '';
  let renderedFirstRetryId = false;

  return visibleMessages
    .map((msg, idx) => {
      const unreadDividerHtml =
        firstUnreadMsgId && msg.id === firstUnreadMsgId
          ? `
            <div id="chat-unread-divider" class="flex items-center justify-center my-3 select-none">
              <span class="px-3.5 py-1 rounded-full bg-brand-orange/15 border border-brand-orange/35 text-[11px] font-black text-brand-orange font-baloo shadow-xs">
                رسائل لسه ما اتقرتش
              </span>
            </div>
          `
          : '';

      if (msg.senderId === 'system') {
        return `
          ${unreadDividerHtml}
          <div class="flex justify-center my-2.5 select-none" data-msg-id="${escapeAttr(msg.id)}">
            <span class="px-3.5 py-1.5 rounded-lg bg-white/95 dark:bg-[#27201B]/95 border border-brand-peachBorder/70 dark:border-warm-darkBorder text-xs sm:text-[13px] font-bold text-brand-orange text-center max-w-[88%] shadow-sm leading-relaxed font-baloo">
              ${escapeHtml(msg.text)}
            </span>
          </div>
        `;
      }

      const isUser = msg.isFromUser;
      const isDeleted = Boolean(msg.deletedAt);
      const canEdit = canEditChatMessage(msg);
      const prevMsg = idx > 0 ? conv.messages[idx - 1] : undefined;
      const isGrouped = isSameSenderGrouped(prevMsg, msg);
      const safeImgUrl = msg.fileUrl ? sanitizeImageSrc(msg.fileUrl, SAFE_FALLBACK_PET_SVG) : '';
      const safeVideoUrl = msg.fileUrl ? sanitizeVideoSrc(msg.fileUrl) : '';
      const safeDownloadUrl = msg.fileUrl ? sanitizeUrl(msg.fileUrl, '') : '';
      const safeAudioUrl = sanitizeAudioSrc(msg.audioBlobUrl || msg.fileUrl || '');
      const safeStickerUrl = msg.stickerUrl ? sanitizeImageSrc(msg.stickerUrl, SAFE_FALLBACK_PET_SVG) : '';
      const isPlayingThisAudio = currentPlayingMsgId === msg.id;

      const isSearchHit = Boolean(
        normalizedSearch &&
          !isDeleted &&
          ((msg.text || '').toLowerCase().includes(normalizedSearch) ||
            (msg.fileName || '').toLowerCase().includes(normalizedSearch) ||
            (msg.stickerTitle || '').toLowerCase().includes(normalizedSearch))
      );

      const bubbleClass = isUser
        ? isGrouped
          ? 'meow-bubble-grouped-out bg-brand-orange text-white rounded-2xl'
          : 'meow-bubble-out bg-brand-orange text-white rounded-2xl'
        : isGrouped
          ? 'meow-bubble-grouped-in bg-white dark:bg-[#261E19] text-brand-dark dark:text-white rounded-2xl border border-brand-peachBorder/70 dark:border-warm-darkBorder'
          : 'meow-bubble-in bg-white dark:bg-[#261E19] text-brand-dark dark:text-white rounded-2xl border border-brand-peachBorder/70 dark:border-warm-darkBorder';

      let retryIdAttr = '';
      if (isUser && msg.localStatus === 'failed' && !renderedFirstRetryId) {
        renderedFirstRetryId = true;
        retryIdAttr = 'id="chat-retry-msg-btn"';
      }

      const statusIndicatorHtml = isUser
        ? msg.localStatus === 'sending'
          ? `<span class="text-white/85 text-[11px]" title="بيتبعِت"><i class="fa-regular fa-clock"></i></span>`
          : msg.localStatus === 'pending_offline'
            ? `<span class="chat-msg-pending-offline inline-flex items-center gap-1 text-amber-100 text-[10px] font-bold" title="بانتظار الاتصال بالإنترنت"><i class="fa-solid fa-cloud-arrow-up text-[10px]"></i><span>بانتظار الاتصال</span></span>`
            : msg.localStatus === 'failed'
              ? `<button ${retryIdAttr} type="button" data-retry-msg-id="${escapeAttr(msg.id)}" class="chat-retry-msg-btn meow-btn-progress inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-black cursor-pointer hover:bg-red-700 transition" title="${escapeAttr(msg.localError || 'ما اتبعتش — دوس عشان تجرب تاني')}">
                   <i class="fa-solid fa-circle-exclamation"></i>
                   <span>إعادة الإرسال</span>
                 </button>`
              : msg.status === 'read'
                ? `<span class="text-sky-200 text-xs" title="تمت القراءة"><i class="fa-solid fa-check-double"></i></span>`
                : msg.status === 'delivered'
                  ? `<span class="text-white/90 text-xs" title="تم التسليم"><i class="fa-solid fa-check-double"></i></span>`
                  : `<span class="text-white/80 text-xs" title="تم الإرسال"><i class="fa-solid fa-check"></i></span>`
        : '';

      const isSelected = !isDeleted && selectedMessageIds.has(msg.id);
      const reactionsChipsHtml = !isDeleted ? renderMessageReactionsChipsHtml(msg, isUser) : '';

      const bubbleInnerHtml = `
        <div
          ${!isDeleted ? `data-msg-bubble-id="${escapeAttr(msg.id)}" tabindex="0" role="group"` : ''}
          class="chat-msg-bubble relative min-w-0 px-4 py-2.5 shadow-sm text-right select-none ${bubbleClass} ${
            isSelected ? 'is-selected' : ''
          } ${
            isSearchHit ? 'meow-chat-search-hit ring-2 ring-amber-300' : ''
          }"
        >
          ${
            !isDeleted && msg.replyTo
              ? `
                <button
                  type="button"
                  data-jump-reply-id="${escapeAttr(msg.replyTo.messageId)}"
                  class="chat-reply-quote-jump w-full text-right mb-2 px-2.5 py-1.5 rounded-xl border-r-4 ${
                    isUser
                      ? 'bg-black/15 border-r-white/90 text-white/95'
                      : 'bg-[#FFF5EA] dark:bg-[#1E1713] border-r-brand-orange text-brand-dark dark:text-[#EFE6DD]'
                  } block cursor-pointer"
                >
                  <p class="text-[10px] font-black m-0 truncate font-baloo">${escapeHtml(msg.replyTo.senderName || 'رسالة')}</p>
                  <p class="text-[11px] font-semibold opacity-90 m-0 truncate">${escapeHtml(msg.replyTo.text || '')}</p>
                </button>
              `
              : ''
          }

          ${
            isDeleted
              ? `
                <p class="text-xs sm:text-sm font-bold italic opacity-75 m-0 flex items-center gap-1.5 font-baloo">
                  <i class="fa-solid fa-ban text-xs"></i>
                  <span>اتمسحت الرسالة دي</span>
                </p>
              `
              : `
                ${
                  msg.type === 'text' || !msg.type
                    ? `
                      <p class="text-[15px] sm:text-base font-bold leading-[1.6] m-0 break-words font-baloo">
                        ${formatMessageTextWithLinks(msg.text || '', isUser)}
                      </p>
                    `
                    : ''
                }

                ${
                  msg.type === 'image' && msg.fileUrl
                    ? `
                      <div class="rounded-xl overflow-hidden mb-1.5 border ${isUser ? 'border-white/25' : 'border-brand-peachBorder/40'}">
                        <img 
                          src="${escapeAttr(safeImgUrl)}" 
                          alt="صورة مرفقة" 
                          loading="lazy"
                          decoding="async"
                          data-chat-image-preview="${escapeAttr(safeImgUrl)}"
                          data-chat-image-msg-id="${escapeAttr(msg.id)}"
                          class="chat-msg-image-preview w-full max-h-60 object-cover cursor-pointer hover:opacity-95 transition" 
                        />
                      </div>
                      ${msg.text ? `<p class="text-sm font-bold mt-1.5 mb-0 leading-relaxed">${formatMessageTextWithLinks(msg.text, isUser)}</p>` : ''}
                    `
                    : ''
                }

                ${
                  msg.type === 'video' && safeVideoUrl
                    ? `
                      <div class="rounded-xl overflow-hidden mb-1.5 border ${isUser ? 'border-white/25' : 'border-brand-peachBorder/40'} bg-black">
                        <video
                          controls
                          playsinline
                          preload="metadata"
                          data-chat-video-msg-id="${escapeAttr(msg.id)}"
                          src="${escapeAttr(safeVideoUrl)}"
                          class="chat-msg-video-player w-full max-h-64 bg-black rounded-xl"
                        ></video>
                      </div>
                      <div class="flex items-center justify-between gap-2 mb-1">
                        <div class="min-w-0 flex items-center gap-1.5 text-[10px] font-bold ${isUser ? 'text-white/85' : 'text-brand-subtleGray dark:text-[#A89F91]'}">
                          <i class="fa-solid fa-video text-[10px]"></i>
                          <span class="truncate max-w-[120px]">${escapeHtml(msg.fileName || 'فيديو')}</span>
                          ${msg.fileSize ? `<span class="shrink-0">• ${escapeHtml(msg.fileSize)}</span>` : ''}
                        </div>
                        <div class="flex items-center gap-1 shrink-0">
                          <button type="button" class="chat-att-action-btn w-7 h-7 rounded-full ${isUser ? 'bg-white/20 text-white hover:bg-white/30' : 'bg-brand-orange/15 text-brand-orange hover:bg-brand-orange hover:text-white'} flex items-center justify-center text-[11px] transition cursor-pointer" data-att-action="download" data-msg-id="${escapeAttr(msg.id)}" title="تنزيل الفيديو" aria-label="تنزيل الفيديو">
                            <i class="fa-solid fa-download"></i>
                          </button>
                          <button type="button" class="chat-att-action-btn w-7 h-7 rounded-full ${isUser ? 'bg-white/20 text-white hover:bg-white/30' : 'bg-brand-orange/15 text-brand-orange hover:bg-brand-orange hover:text-white'} flex items-center justify-center text-[11px] transition cursor-pointer" data-att-action="share" data-msg-id="${escapeAttr(msg.id)}" title="مشاركة الفيديو" aria-label="مشاركة الفيديو">
                            <i class="fa-solid fa-share-nodes"></i>
                          </button>
                        </div>
                      </div>
                      <div class="chat-att-download-status hidden text-[10px] font-bold mb-1" data-att-status-msg-id="${escapeAttr(msg.id)}"></div>
                      ${msg.text ? `<p class="text-sm font-bold mt-1.5 mb-0 leading-relaxed">${formatMessageTextWithLinks(msg.text, isUser)}</p>` : ''}
                    `
                    : ''
                }

                ${
                  msg.type === 'file'
                    ? (() => {
                        const attMeta = classifyChatAttachment({ name: msg.fileName });
                        const dlState = downloadTransferByMsgId.get(msg.id);
                        return `
                      <div class="rounded-xl p-2.5 ${isUser ? 'bg-black/15 border border-white/20' : 'bg-black/5 dark:bg-white/5 border border-brand-peachBorder/40'} mb-1 space-y-2">
                        <div class="flex items-center gap-2.5">
                          <div class="w-10 h-10 rounded-xl ${isUser ? 'bg-white/20 text-white' : attMeta.iconBgClass} flex items-center justify-center shrink-0">
                            <i class="${escapeAttr(attMeta.iconClass)} text-lg"></i>
                          </div>
                          <div class="min-w-0 flex-1 text-right">
                            <p class="text-xs font-black truncate m-0 font-baloo">${escapeHtml(msg.fileName || 'ملف مرفق')}</p>
                            <div class="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              <span class="text-[10px] font-black px-1.5 py-0.5 rounded-md ${isUser ? 'bg-white/20 text-white' : attMeta.badgeClass}">${escapeHtml(attMeta.labelAr)}</span>
                              <span class="text-[10px] ${isUser ? 'text-white/80' : 'text-brand-subtleGray dark:text-[#A89F91]'} font-bold">${escapeHtml(msg.fileSize || 'ملف')}</span>
                            </div>
                          </div>
                        </div>
                        ${
                          dlState?.status === 'downloading'
                            ? `
                          <div class="space-y-1" data-att-status-msg-id="${escapeAttr(msg.id)}">
                            <div class="w-full h-1.5 rounded-full ${isUser ? 'bg-white/25' : 'bg-brand-peachBorder/50'} overflow-hidden">
                              <div class="h-full ${isUser ? 'bg-white' : 'bg-brand-orange'} rounded-full transition-all duration-150" style="width:${dlState.percent}%"></div>
                            </div>
                            <div class="flex items-center justify-between text-[10px] font-bold">
                              <span>جاري التنزيل... ${dlState.percent}%</span>
                              <button type="button" class="chat-att-action-btn underline cursor-pointer" data-att-action="cancel-download" data-msg-id="${escapeAttr(msg.id)}">إلغاء</button>
                            </div>
                          </div>
                        `
                            : dlState?.status === 'error'
                              ? `<div class="text-[10px] font-bold ${isUser ? 'text-amber-100' : 'text-rose-600 dark:text-rose-300'}" data-att-status-msg-id="${escapeAttr(msg.id)}">${escapeHtml(dlState.errorMessage || 'تعذر تنزيل الملف، حاول تاني.')}</div>`
                              : `<div class="chat-att-download-status hidden text-[10px] font-bold" data-att-status-msg-id="${escapeAttr(msg.id)}"></div>`
                        }
                        ${
                          safeDownloadUrl || msg.storagePath
                            ? `
                          <div class="flex items-center gap-1.5 pt-0.5">
                            <button type="button" class="chat-att-action-btn flex-1 h-8 rounded-lg ${isUser ? 'bg-white/20 text-white hover:bg-white/30' : 'bg-white dark:bg-[#2B221D] text-brand-dark dark:text-white border border-brand-peachBorder/60 dark:border-warm-darkBorder'} text-[11px] font-black font-baloo flex items-center justify-center gap-1 active:scale-95 transition cursor-pointer" data-att-action="open" data-msg-id="${escapeAttr(msg.id)}">
                              <i class="fa-solid fa-up-right-from-square text-[10px]"></i>
                              <span>فتح</span>
                            </button>
                            <button type="button" class="chat-att-action-btn flex-1 h-8 rounded-lg ${isUser ? 'bg-white text-brand-orange' : 'bg-brand-orange text-white'} text-[11px] font-black font-baloo flex items-center justify-center gap-1 active:scale-95 transition cursor-pointer" data-att-action="download" data-msg-id="${escapeAttr(msg.id)}">
                              <i class="fa-solid ${dlState?.status === 'error' ? 'fa-rotate-right' : 'fa-download'} text-[10px]"></i>
                              <span>${dlState?.status === 'error' ? 'إعادة' : 'تنزيل'}</span>
                            </button>
                            <button type="button" class="chat-att-action-btn w-8 h-8 rounded-lg ${isUser ? 'bg-white/20 text-white hover:bg-white/30' : 'bg-white dark:bg-[#2B221D] text-brand-dark dark:text-white border border-brand-peachBorder/60 dark:border-warm-darkBorder'} text-[11px] flex items-center justify-center active:scale-95 transition cursor-pointer shrink-0" data-att-action="share" data-msg-id="${escapeAttr(msg.id)}" title="مشاركة" aria-label="مشاركة الملف">
                              <i class="fa-solid fa-share-nodes text-[10px]"></i>
                            </button>
                          </div>
                        `
                            : ''
                        }
                      </div>
                      ${msg.text ? `<p class="text-sm font-bold mt-1.5 mb-0 leading-relaxed">${formatMessageTextWithLinks(msg.text, isUser)}</p>` : ''}
                    `;
                      })()
                    : ''
                }

                ${
                  msg.type === 'audio'
                    ? `
                      ${
                        msg.fileName
                          ? `
                        <div class="flex items-center justify-between gap-2 pb-1 mb-1 border-b ${isUser ? 'border-white/20' : 'border-brand-peachBorder/40'}">
                          <div class="min-w-0 flex items-center gap-1.5 text-[10px] font-bold">
                            <i class="fa-solid fa-music text-[10px] ${isUser ? 'text-white' : 'text-purple-600 dark:text-purple-300'}"></i>
                            <span class="truncate max-w-[130px] font-baloo">${escapeHtml(msg.fileName)}</span>
                            ${msg.fileSize ? `<span class="shrink-0 opacity-80">• ${escapeHtml(msg.fileSize)}</span>` : ''}
                          </div>
                          <div class="flex items-center gap-1 shrink-0">
                            <button type="button" class="chat-att-action-btn w-6 h-6 rounded-full ${isUser ? 'bg-white/20 text-white' : 'bg-purple-500/15 text-purple-600 dark:text-purple-300'} flex items-center justify-center text-[10px] cursor-pointer" data-att-action="download" data-msg-id="${escapeAttr(msg.id)}" title="تنزيل" aria-label="تنزيل الملف الصوتي">
                              <i class="fa-solid fa-download"></i>
                            </button>
                            <button type="button" class="chat-att-action-btn w-6 h-6 rounded-full ${isUser ? 'bg-white/20 text-white' : 'bg-purple-500/15 text-purple-600 dark:text-purple-300'} flex items-center justify-center text-[10px] cursor-pointer" data-att-action="share" data-msg-id="${escapeAttr(msg.id)}" title="مشاركة" aria-label="مشاركة الملف الصوتي">
                              <i class="fa-solid fa-share-nodes"></i>
                            </button>
                          </div>
                        </div>
                      `
                          : ''
                      }
                      <div class="flex items-center gap-3 py-1 min-w-[200px]" data-audio-msg="${escapeAttr(msg.id)}">
                        <button
                          type="button"
                          class="play-audio-msg-btn w-10 h-10 rounded-full ${isUser ? 'bg-white text-brand-orange' : 'bg-brand-orange text-white'} flex items-center justify-center shrink-0 shadow-soft active:scale-90 transition cursor-pointer"
                          data-audio-url="${escapeAttr(safeAudioUrl)}"
                          data-msg-id="${escapeAttr(msg.id)}"
                          aria-label="تشغيل الرسالة الصوتية"
                        >
                          <i class="fa-solid ${isPlayingThisAudio ? 'fa-pause' : 'fa-play ml-0.5'} text-sm"></i>
                        </button>
                        <div class="flex-1 flex flex-col gap-1 min-w-0">
                          <div class="flex items-center gap-0.5 h-6">
                            <span class="w-1 h-3 ${isUser ? 'bg-white' : 'bg-brand-orange'} rounded-full"></span>
                            <span class="w-1 h-5 ${isUser ? 'bg-white' : 'bg-brand-orange'} rounded-full"></span>
                            <span class="w-1 h-2 ${isUser ? 'bg-white/75' : 'bg-brand-orange/70'} rounded-full"></span>
                            <span class="w-1 h-6 ${isUser ? 'bg-white' : 'bg-brand-orange'} rounded-full"></span>
                            <span class="w-1 h-4 ${isUser ? 'bg-white/70' : 'bg-brand-orange/60'} rounded-full"></span>
                            <span class="w-1 h-3 ${isUser ? 'bg-white' : 'bg-brand-orange'} rounded-full"></span>
                            <span class="w-1 h-5 ${isUser ? 'bg-white' : 'bg-brand-orange'} rounded-full"></span>
                            <span class="w-1 h-2 ${isUser ? 'bg-white/80' : 'bg-brand-orange/80'} rounded-full"></span>
                            <span class="w-1 h-4 ${isUser ? 'bg-white' : 'bg-brand-orange'} rounded-full"></span>
                            <span class="w-1 h-5 ${isUser ? 'bg-white/75' : 'bg-brand-orange/70'} rounded-full"></span>
                            <span class="w-1 h-3 ${isUser ? 'bg-white' : 'bg-brand-orange'} rounded-full"></span>
                          </div>
                          <span class="text-[10px] font-mono font-bold ${isUser ? 'text-white/85' : 'text-brand-subtleGray dark:text-[#A89F91]'}">
                            ${msg.audioDuration ? `0:${msg.audioDuration.toString().padStart(2, '0')}` : msg.fileName ? escapeHtml(msg.fileSize || 'صوت') : '0:07'}
                          </span>
                        </div>
                      </div>
                      ${msg.text ? `<p class="text-sm font-bold mt-1.5 mb-0 leading-relaxed">${formatMessageTextWithLinks(msg.text, isUser)}</p>` : ''}
                    `
                    : ''
                }

                ${
                  msg.type === 'sticker'
                    ? `
                      <div class="flex flex-col items-center justify-center py-1.5 px-1.5 select-none">
                        ${
                          msg.stickerUrl
                            ? `<img src="${escapeAttr(safeStickerUrl)}" alt="استيكر" loading="lazy" decoding="async" class="max-w-[145px] max-h-[145px] object-contain drop-shadow-md rounded-2xl hover:scale-105 transition-transform" />`
                            : `<span class="text-6xl sm:text-7xl filter drop-shadow-md inline-block">${escapeHtml(msg.stickerEmoji || '🐾')}</span>`
                        }
                        <span class="mt-1.5 px-3 py-0.5 rounded-full ${isUser ? 'bg-white/20 text-white border border-white/25' : 'bg-brand-orange/15 text-brand-orange border border-brand-orange/20'} text-[10px] font-black font-baloo shadow-sm">
                          ${escapeHtml(msg.stickerTitle || 'ملصق مخصص')}
                        </span>
                      </div>
                    `
                    : ''
                }
              `
          }

          <!-- Timestamp & Status Ticks -->
          <div class="flex items-center justify-end gap-1.5 mt-1 -mb-0.5 text-[11px] ${isUser ? 'text-white/85' : 'text-brand-subtleGray dark:text-[#A89F91]'} font-bold select-none">
            ${
              msg.editedAt && !isDeleted
                ? '<span class="chat-msg-edited-badge text-[10px] opacity-85">تم التعديل •</span>'
                : ''
            }
            <span>${escapeHtml(msg.timestamp)}</span>
            ${statusIndicatorHtml}
          </div>
        </div>
      `;

      return `
        ${unreadDividerHtml}
        <div class="chat-msg-row flex flex-col ${isUser ? 'items-end' : 'items-start'} ${isGrouped ? 'mt-0.5' : 'mt-2.5'} transition-all group px-1 ${isSelected ? 'is-selected' : ''}" data-msg-id="${escapeAttr(msg.id)}">
          <div class="flex items-center gap-1 max-w-[92%] sm:max-w-[84%]">
            ${selectionModeActive ? '<label class="shrink-0 w-6 h-6 flex items-center justify-center cursor-pointer mr-1"><input type="checkbox" data-msg-select-id="' + escapeAttr(msg.id) + '" ' + (selectedMessageIds.has(msg.id) ? 'checked' : '') + ' class="w-5 h-5 rounded border-2 border-brand-orange text-brand-orange focus:ring-brand-orange cursor-pointer" /></label>' : ''}
            ${bubbleInnerHtml}
          </div>
          ${reactionsChipsHtml}
        </div>
      `;
    })
    .join('');
}

function getVisibleStickersForActiveTab() {
  const allStickers = state.getCustomStickers();
  const byId = new Map(allStickers.map((s) => [s.id, s]));
  let baseList = allStickers;

  if (activeStickerTab === 'recent') {
    const recentIds = state.getRecentStickerIds();
    baseList = recentIds.map((id) => byId.get(id)).filter((s): s is NonNullable<typeof s> => Boolean(s));
  } else if (activeStickerTab === 'favorites') {
    const favSet = new Set(state.getFavoriteStickerIds());
    baseList = allStickers.filter((s) => favSet.has(s.id));
  }

  const query = stickerSearchQuery.trim().toLowerCase();
  const filteredStickers = query
    ? baseList.filter((stk) => stk.title.toLowerCase().includes(query))
    : baseList;

  return { allStickers, filteredStickers };
}

function getStickerTabTitle(): { icon: string; label: string } {
  switch (activeStickerTab) {
    case 'recent':
      return { icon: 'fa-regular fa-clock', label: 'الأخيرة' };
    case 'favorites':
      return { icon: 'fa-solid fa-star', label: 'المفضلة' };
    case 'custom':
      return { icon: 'fa-solid fa-note-sticky', label: 'ملصقاتي' };
    default:
      return { icon: 'fa-solid fa-paw', label: 'الكل' };
  }
}

function renderStickersDrawerInnerHtml(): string {
  return `
    <!-- 1. Top Drag Handle & Header -->
    <div id="chat-stickers-drag-handle" class="pt-2.5 pb-2 px-4 flex flex-col items-center border-b border-brand-peachBorder/60 dark:border-warm-darkBorder shrink-0 bg-[#FFF9E9]/95 dark:bg-[#27201B] touch-none cursor-grab">
      <div class="w-11 h-1.5 bg-brand-peachBorder dark:bg-warm-darkBorder rounded-full mb-2"></div>

      <div class="w-full flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <span class="px-3 py-1 rounded-full text-xs font-black bg-white dark:bg-[#2F241C] text-brand-orange border border-brand-peachBorder/60 dark:border-warm-darkBorder shadow-sm flex items-center gap-1.5 font-baloo">
            <i class="fa-solid fa-paw text-xs"></i>
            <span>ملصقات مياو</span>
          </span>
          <span class="px-2.5 py-0.5 rounded-full bg-brand-orange/15 text-brand-orange text-[11px] font-black font-baloo">
            قريبًا
          </span>
        </div>

        <button 
          id="close-stickers-btn" 
          type="button" 
          class="w-9 h-9 rounded-full bg-white dark:bg-[#2F241C] border border-brand-peachBorder dark:border-warm-darkBorder text-warm-textSec hover:text-brand-orange flex items-center justify-center text-sm cursor-pointer transition active:scale-90 shadow-sm shrink-0"
          title="إغلاق لوحة الملصقات"
          aria-label="إغلاق لوحة الملصقات"
        >
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
    </div>

    <!-- 2. Minimal Coming Soon State -->
    <div id="chat-stickers-scroll" class="flex-1 flex flex-col items-center justify-center px-6 py-5 text-center gap-2.5">
      <div class="w-14 h-14 rounded-3xl bg-brand-orange/12 border-2 border-brand-peachBorder/80 dark:border-warm-darkBorder text-brand-orange flex items-center justify-center text-2xl shadow-sm">
        <i class="fa-solid fa-face-smile-wink"></i>
      </div>
      <span class="inline-flex items-center px-3.5 py-1 rounded-full bg-brand-orange text-white text-xs font-black font-baloo shadow-soft">
        قريبًا
      </span>
    </div>
  `;
}

function renderMediaPickerSheetHtml(): string {
  if (!isMediaPickerSheetOpen) return '';
  return `
    <div id="chat-media-picker-sheet" class="fixed inset-0 z-[91] bg-black/50 backdrop-blur-[2px] flex items-end justify-center animate-fade-in" dir="rtl">
      <div class="bg-[#FFFDF8] dark:bg-[#27201B] w-full max-w-md rounded-t-[30px] border-t-2 border-x-2 border-brand-peachBorder dark:border-warm-darkBorder p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl space-y-3 animate-slide-up">
        <div class="w-10 h-1 rounded-full bg-brand-peachBorder/80 dark:bg-warm-darkBorder mx-auto mb-1"></div>
        <div class="flex items-center justify-between gap-2 pb-1">
          <div>
            <h3 class="text-base font-black text-brand-dark dark:text-white font-baloo m-0">الوسائط والملفات</h3>
          </div>
          <button
            id="close-media-picker-sheet-btn"
            type="button"
            aria-label="إغلاق قائمة الوسائط والملفات"
            class="w-9 h-9 rounded-full bg-black/5 dark:bg-white/10 text-brand-dark dark:text-white hover:bg-red-500 hover:text-white flex items-center justify-center transition cursor-pointer"
          >
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div class="grid grid-cols-1 gap-2.5">
          <button
            id="pick-visual-media-btn"
            type="button"
            class="flex flex-col items-center justify-center gap-2 p-4 rounded-2xl bg-white dark:bg-[#1E1713] border-2 border-brand-peachBorder/80 dark:border-warm-darkBorder hover:border-brand-orange active:scale-95 transition cursor-pointer text-center"
          >
            <div class="w-12 h-12 rounded-2xl bg-sky-500/15 text-sky-600 dark:text-sky-300 flex items-center justify-center text-xl">
              <i class="fa-solid fa-photo-film"></i>
            </div>
            <span class="text-xs font-black text-brand-dark dark:text-white font-baloo">صور وفيديوهات</span>
            <span class="text-[10px] font-bold text-brand-subtleGray dark:text-[#A89F91]">JPG • PNG • WEBP • MP4</span>
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderMediaPreviewModalHtml(): string {
  if (pendingAttachmentQueue.length === 0) return '';
  if (activePendingAttachmentIndex >= pendingAttachmentQueue.length) {
    activePendingAttachmentIndex = Math.max(0, pendingAttachmentQueue.length - 1);
  }
  const activeItem = pendingAttachmentQueue[activePendingAttachmentIndex];
  const unsentItems = pendingAttachmentQueue.filter((i) => i.status !== 'sent');
  const failedItems = pendingAttachmentQueue.filter((i) => i.status === 'failed');
  const pendingCount = unsentItems.length;

  return `
    <div id="chat-media-preview-modal" class="fixed inset-0 z-[92] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div class="bg-[#FFFDF8] dark:bg-[#27201B] w-full max-w-md rounded-t-[30px] sm:rounded-[28px] border-2 border-brand-peachBorder dark:border-warm-darkBorder p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl space-y-3 animate-slide-up max-h-[92dvh] overflow-y-auto">
        <div class="flex items-center justify-between gap-2 pb-2 border-b border-brand-peachBorder/60 dark:border-warm-darkBorder">
          <div class="min-w-0">
            <h3 class="text-base font-black text-brand-dark dark:text-white font-baloo m-0">الوسائط والملفات</h3>
            <p class="text-[11px] font-bold text-brand-subtleGray dark:text-[#A89F91] m-0">
              ${pendingAttachmentQueue.length > 1 ? `ملف ${activePendingAttachmentIndex + 1} من ${pendingAttachmentQueue.length}` : 'معاينة قبل الإرسال'}
            </p>
          </div>
          <button
            id="cancel-chat-media-preview-btn"
            type="button"
            aria-label="إلغاء إرسال المرفق"
            ${isQueueSending ? 'disabled' : ''}
            class="w-9 h-9 rounded-full bg-black/5 dark:bg-white/10 text-brand-dark dark:text-white hover:bg-red-500 hover:text-white flex items-center justify-center transition cursor-pointer disabled:opacity-40"
          >
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        ${
          activeItem.type === 'image'
            ? `
              <div class="rounded-2xl overflow-hidden bg-black/5 dark:bg-black/30 border border-brand-peachBorder/60 dark:border-warm-darkBorder flex items-center justify-center max-h-[40dvh]">
                <img src="${escapeAttr(sanitizeImageSrc(activeItem.fileUrl, SAFE_FALLBACK_PET_SVG))}" alt="${escapeAttr(activeItem.fileName)}" class="max-w-full max-h-[40dvh] object-contain" />
              </div>
            `
            : activeItem.type === 'video'
              ? `
                <div class="rounded-2xl overflow-hidden bg-black border border-brand-peachBorder/60 dark:border-warm-darkBorder flex items-center justify-center max-h-[40dvh]">
                  <video controls playsinline preload="metadata" class="max-w-full max-h-[40dvh] bg-black" src="${escapeAttr(sanitizeVideoSrc(activeItem.fileUrl))}"></video>
                </div>
              `
              : activeItem.type === 'audio'
                ? `
                  <div class="p-3.5 rounded-2xl bg-white dark:bg-[#1E1713] border border-brand-peachBorder dark:border-warm-darkBorder space-y-2.5">
                    <div class="flex items-center gap-3">
                      <div class="w-11 h-11 rounded-xl ${escapeAttr(activeItem.iconBgClass)} flex items-center justify-center shrink-0">
                        <i class="${escapeAttr(activeItem.iconClass)} text-xl"></i>
                      </div>
                      <div class="min-w-0 flex-1 text-right">
                        <p class="text-sm font-black text-brand-dark dark:text-white truncate m-0 font-baloo">${escapeHtml(activeItem.fileName)}</p>
                        <div class="flex items-center gap-1.5 mt-0.5">
                          <span class="text-[10px] font-black px-1.5 py-0.5 rounded-md ${escapeAttr(activeItem.badgeClass)}">${escapeHtml(activeItem.categoryLabel)}</span>
                          <span class="text-xs font-bold text-brand-subtleGray dark:text-[#A89F91]">${escapeHtml(activeItem.fileSize)}</span>
                        </div>
                      </div>
                    </div>
                    ${activeItem.fileUrl ? `<audio controls preload="metadata" class="w-full h-10" src="${escapeAttr(sanitizeAudioSrc(activeItem.fileUrl))}"></audio>` : ''}
                  </div>
                `
                : `
                  <div class="flex items-center gap-3 p-3.5 rounded-2xl bg-white dark:bg-[#1E1713] border border-brand-peachBorder dark:border-warm-darkBorder">
                    <div class="w-12 h-12 rounded-xl ${escapeAttr(activeItem.iconBgClass)} flex items-center justify-center shrink-0">
                      <i class="${escapeAttr(activeItem.iconClass)} text-2xl"></i>
                    </div>
                    <div class="min-w-0 flex-1 text-right">
                      <p class="text-sm font-black text-brand-dark dark:text-white truncate m-0 font-baloo">${escapeHtml(activeItem.fileName)}</p>
                      <div class="flex items-center gap-1.5 mt-1 flex-wrap">
                        <span class="text-[10px] font-black px-2 py-0.5 rounded-md ${escapeAttr(activeItem.badgeClass)}">${escapeHtml(activeItem.categoryLabel)}</span>
                        <span class="text-xs font-bold text-brand-subtleGray dark:text-[#A89F91]">${escapeHtml(activeItem.fileSize)}</span>
                      </div>
                    </div>
                  </div>
                `
        }

        ${
          activeItem.type === 'image' || activeItem.type === 'video'
            ? `
              <div class="flex items-center justify-between gap-2 px-1 text-xs font-bold">
                <div class="min-w-0 flex items-center gap-1.5">
                  <span class="text-[10px] font-black px-1.5 py-0.5 rounded-md ${escapeAttr(activeItem.badgeClass)} shrink-0">${escapeHtml(activeItem.categoryLabel)}</span>
                  <span class="truncate font-baloo text-brand-dark dark:text-white">${escapeHtml(activeItem.fileName)}</span>
                </div>
                <span class="shrink-0 text-brand-subtleGray dark:text-[#A89F91]">${escapeHtml(activeItem.fileSize)}</span>
              </div>
            `
            : ''
        }

        ${
          pendingAttachmentQueue.length > 1
            ? `
              <div class="flex items-center gap-2 overflow-x-auto pb-1">
                ${pendingAttachmentQueue
                  .map(
                    (item, idx) => `
                  <div class="relative shrink-0">
                    <button
                      type="button"
                      data-preview-queue-idx="${idx}"
                      class="w-14 h-14 rounded-xl border-2 ${
                        idx === activePendingAttachmentIndex
                          ? 'border-brand-orange ring-2 ring-brand-orange/25'
                          : 'border-brand-peachBorder/70 dark:border-warm-darkBorder'
                      } overflow-hidden bg-white dark:bg-[#1E1713] flex flex-col items-center justify-center cursor-pointer"
                      title="${escapeAttr(item.fileName)}"
                    >
                      ${
                        item.type === 'image' && item.fileUrl
                          ? `<img src="${escapeAttr(sanitizeImageSrc(item.fileUrl, SAFE_FALLBACK_PET_SVG))}" alt="" class="w-full h-full object-cover" />`
                          : `<i class="${escapeAttr(item.iconClass)} text-base ${item.status === 'sent' ? 'text-emerald-500' : item.status === 'failed' ? 'text-rose-500' : 'text-brand-orange'}"></i>
                             <span class="text-[9px] font-black mt-0.5 text-brand-dark dark:text-white">${escapeHtml(item.extensionLabel.slice(0, 5))}</span>`
                      }
                      ${
                        item.status === 'sent'
                          ? '<span class="absolute inset-0 bg-emerald-600/55 text-white flex items-center justify-center text-sm"><i class="fa-solid fa-check"></i></span>'
                          : item.status === 'failed'
                            ? '<span class="absolute inset-0 bg-rose-600/50 text-white flex items-center justify-center text-sm"><i class="fa-solid fa-exclamation"></i></span>'
                            : item.status === 'uploading'
                              ? `<span class="absolute inset-0 bg-black/55 text-white flex items-center justify-center text-[10px] font-black">${item.progress}%</span>`
                              : ''
                      }
                    </button>
                    ${
                      !isQueueSending && item.status !== 'sent'
                        ? `<button type="button" data-remove-queue-idx="${idx}" aria-label="إزالة الملف" class="absolute -top-1.5 -left-1.5 w-5 h-5 rounded-full bg-rose-500 text-white text-[9px] flex items-center justify-center shadow cursor-pointer"><i class="fa-solid fa-xmark"></i></button>`
                        : ''
                    }
                  </div>
                `
                  )
                  .join('')}
              </div>
            `
            : ''
        }

        ${
          activeItem.status === 'uploading' || isQueueSending
            ? `
              <div id="chat-media-upload-progress-wrap" class="space-y-1.5">
                <div class="w-full h-2 rounded-full bg-brand-peachBorder/50 dark:bg-warm-darkBorder overflow-hidden">
                  <div id="chat-media-upload-progress-bar" class="h-full bg-brand-orange rounded-full transition-all duration-150" style="width:${activeItem.progress}%"></div>
                </div>
                <div class="flex items-center justify-between text-[11px] font-bold text-brand-subtleGray dark:text-[#A89F91]">
                  <span id="chat-media-upload-progress-label">جاري رفع ${escapeHtml(activeItem.fileName)}...</span>
                  <span id="chat-media-upload-progress-pct" class="font-black text-brand-orange">${activeItem.progress}%</span>
                </div>
              </div>
            `
            : ''
        }

        <div
          id="chat-media-preview-error"
          class="${
            activeItem.errorMessage ? 'block' : 'hidden'
          } p-2.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs font-bold text-right"
        >
          ${escapeHtml(activeItem.errorMessage || '')}
        </div>

        <input
          id="chat-media-caption-input"
          type="text"
          value="${escapeAttr(activeItem.caption || '')}"
          placeholder="أضف تعليق لو حابب..."
          ${isQueueSending ? 'disabled' : ''}
          class="w-full h-11 px-4 rounded-2xl bg-white dark:bg-[#1E1713] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-sm font-bold text-brand-dark dark:text-white placeholder-brand-subtleGray focus:outline-none focus:border-brand-orange font-baloo disabled:opacity-60"
          autocomplete="off"
        />

        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <button
            id="cancel-chat-media-secondary-btn"
            type="button"
            class="h-11 rounded-full bg-white dark:bg-[#342A24] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-brand-dark dark:text-white font-black text-sm hover:bg-brand-peachBorder/20 transition active:scale-95 cursor-pointer font-baloo"
          >
            ${isQueueSending ? 'إيقاف الرفع' : 'إلغاء'}
          </button>
          <button
            id="confirm-send-chat-media-btn"
            type="button"
            ${isQueueSending || pendingCount === 0 ? 'disabled' : ''}
            class="h-11 rounded-full bg-brand-orange hover:bg-brand-orangeHover text-white font-black text-sm shadow-soft flex items-center justify-center gap-2 transition active:scale-95 ${
              isQueueSending ? 'opacity-75 cursor-wait' : 'cursor-pointer'
            } font-baloo"
          >
            <span>${
              isQueueSending
                ? 'جاري الإرسال...'
                : failedItems.length > 0
                  ? failedItems.length > 1
                    ? `إعادة المحاولة (${failedItems.length})`
                    : 'إعادة المحاولة'
                  : pendingCount > 1
                    ? `إرسال الكل (${pendingCount})`
                    : 'إرسال'
            }</span>
            <i class="fa-solid ${isQueueSending ? 'fa-spinner fa-spin' : failedItems.length > 0 ? 'fa-rotate-right' : 'fa-paper-plane'} text-xs"></i>
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderImageLightboxHtml(): string {
  if (!previewChatImageUrl) return '';
  const safeImg = sanitizeImageSrc(previewChatImageUrl, SAFE_FALLBACK_PET_SVG);
  return `
    <div id="chat-image-lightbox" class="fixed inset-0 z-[95] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in" dir="rtl">
      <div class="absolute top-[max(1rem,env(safe-area-inset-top))] inset-x-4 flex items-center justify-between gap-2 z-10">
        <button
          id="close-chat-image-lightbox-btn"
          type="button"
          aria-label="إغلاق الصورة"
          class="w-11 h-11 rounded-full bg-white/15 hover:bg-brand-orange text-white flex items-center justify-center text-lg cursor-pointer transition active:scale-90"
        >
          <i class="fa-solid fa-xmark"></i>
        </button>
        <button
          id="chat-lightbox-download-btn"
          type="button"
          aria-label="تحميل الصورة"
          class="h-10 px-4 rounded-full bg-white/15 hover:bg-brand-orange text-white text-xs font-black flex items-center gap-2 cursor-pointer transition active:scale-90 font-baloo"
        >
          <i class="fa-solid fa-download"></i>
          <span>حفظ الصورة</span>
        </button>
      </div>
      <img
        id="chat-lightbox-img"
        src="${escapeAttr(safeImg)}"
        alt="معاينة الصورة"
        class="max-w-full max-h-[85dvh] rounded-2xl object-contain shadow-2xl"
      />
    </div>
  `;
}

// WhatsApp-like Chat Room with real audio recorder, attachment handling, and in-place patching
function renderChatRoom(conv: ReturnType<typeof state.getActiveConversation>): string {
  if (!conv) return '';

  if (lastRenderedChatRoomId !== conv.id) {
    lastRenderedChatRoomId = conv.id;
    selectionModeActive = false;
    selectedMessageIds.clear();
    isGroupDetailsExpanded = false;
    previewChatImageUrl = null;
    previewChatImageMsgId = null;
    isMediaPickerSheetOpen = false;
    clearPendingAttachmentQueue();
    activeReplyTarget = null;
    editingMessageState = null;
    inRoomSearchOpen = false;
    inRoomSearchQuery = '';
    firstUnreadMsgId = null;
    userIsNearBottom = true;
    justSentMessageFlag = false;
    contextMenuState = null;
    selectedMessageIds.clear();
    reactionBarAnchor = null;
    isReactionEmojiPickerOpen = false;
    selectionDeleteConfirmArmed = false;
    loadingOlderConvId = null;
    pendingOlderScrollAnchor = null;
    knownConvMsgCountMap.set(conv.id, conv.messages.length);
  }

  const pinnedPrivacyMsg = getPinnedPrivacySystemMessage(conv);
  const resolvedPet = state.getPetForConversation(conv);
  const isGroupConv =
    conv.adoptionType === 'group' || resolvedPet?.adoptionType === 'group';
  const groupMembers =
    conv.groupMembers && conv.groupMembers.length > 0
      ? conv.groupMembers
      : resolvedPet?.groupMembers || [];
  const groupCount =
    conv.groupCount || resolvedPet?.groupCount || groupMembers.length || 2;
  const mustAdoptTogether =
    conv.mustAdoptTogether ?? resolvedPet?.mustAdoptTogether;
  const adoptionReason =
    conv.adoptionReason || resolvedPet?.adoptionReason || '';
  const sharedLocation =
    conv.petLocation ||
    (resolvedPet
      ? resolvedPet.area && resolvedPet.area !== resolvedPet.city
        ? `${resolvedPet.area}، ${resolvedPet.city}`
        : resolvedPet.city || resolvedPet.governorate
      : '');
  const groupMemberThumbs = groupMembers
    .map((m) => ({ name: m.name, photo: m.individualPhotos?.[0] || '' }))
    .filter((t) => Boolean(t.photo))
    .slice(0, 4);

  return `
    <!-- WhatsApp-Style Chat Room (Meow Warm Theme) - Full Screen without Taskbar -->
    <div id="active-chat-room" data-conv-id="${escapeAttr(conv.id)}" class="fixed inset-0 z-50 bg-[#FAF4ED] dark:bg-[#1A1512] flex flex-col w-full max-w-md mx-auto shadow-2xl overflow-hidden" dir="rtl">
      
      <!-- Top WhatsApp Header (Clean & Warm, Larger & Clear) -->
      <header class="shrink-0 bg-[#FFF9E9] dark:bg-[#27201B] border-b-2 border-brand-peachBorder/70 dark:border-warm-darkBorder px-3.5 sm:px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] shadow-sm z-30">
        <!-- Contextual Selection Action Bar (replaces header row when messages are selected) -->
        <div id="chat-header-selection-bar" class="${selectedMessageIds.size > 0 ? 'flex' : 'hidden'} items-center justify-between gap-2 min-h-[44px]">
          <div class="flex items-center gap-2 min-w-0">
            <button
              id="chat-selection-cancel-btn"
              type="button"
              aria-label="إلغاء التحديد"
              title="إلغاء"
              class="w-9 h-9 rounded-full bg-black/5 dark:bg-white/10 hover:bg-brand-orange hover:text-white text-brand-dark dark:text-white flex items-center justify-center transition cursor-pointer active:scale-90 shrink-0"
            >
              <i class="fa-solid fa-xmark text-base"></i>
            </button>
            <span id="chat-selection-count" class="text-sm sm:text-base font-black text-brand-dark dark:text-white font-baloo tabular-nums">
              ${selectedMessageIds.size}
            </span>
          </div>
          <div id="chat-selection-actions" class="flex items-center gap-1 shrink-0">
            <button id="chat-selection-reply-btn" type="button" aria-label="رد" title="رد" class="w-9 h-9 rounded-full hover:bg-brand-orange/15 text-brand-dark dark:text-white hover:text-brand-orange flex items-center justify-center transition cursor-pointer active:scale-90">
              <i class="fa-solid fa-reply text-sm"></i>
            </button>
            <button id="chat-selection-edit-btn" type="button" aria-label="تعديل" title="تعديل" class="w-9 h-9 rounded-full hover:bg-brand-orange/15 text-brand-dark dark:text-white hover:text-brand-orange flex items-center justify-center transition cursor-pointer active:scale-90">
              <i class="fa-solid fa-pen text-sm"></i>
            </button>
            <button id="chat-selection-copy-btn" type="button" aria-label="نسخ" title="نسخ" class="w-9 h-9 rounded-full hover:bg-brand-orange/15 text-brand-dark dark:text-white hover:text-brand-orange flex items-center justify-center transition cursor-pointer active:scale-90">
              <i class="fa-regular fa-copy text-sm"></i>
            </button>
            <button id="chat-selection-delete-btn" type="button" aria-label="حذف" title="حذف" class="w-9 h-9 rounded-full hover:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center transition cursor-pointer active:scale-90">
              <i class="fa-solid fa-trash-can text-sm"></i>
            </button>
            <button id="chat-selection-report-btn" type="button" aria-label="إبلاغ" title="إبلاغ" class="w-9 h-9 rounded-full hover:bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center transition cursor-pointer active:scale-90">
              <i class="fa-solid fa-flag text-sm"></i>
            </button>
          </div>
        </div>

        <!-- Normal Contact Header -->
        <div id="chat-header-normal" class="${selectedMessageIds.size > 0 ? 'hidden' : 'flex'} items-center justify-between">

      <!-- Top WhatsApp Header (Clean & Warm, Larger & Clear) -->
      <header class="shrink-0 bg-[#FFF9E9] dark:bg-[#27201B] border-b-2 border-brand-peachBorder/70 dark:border-warm-darkBorder px-3.5 sm:px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] flex items-center justify-between shadow-sm z-30">
        <div class="flex items-center gap-2 min-w-0 flex-1">
          <!-- Back button -->
          <button 
            id="back-to-chats-btn" 
            class="w-10 h-10 rounded-full bg-black/5 dark:bg-white/10 hover:bg-brand-orange hover:text-white text-brand-dark dark:text-white flex items-center justify-center text-base cursor-pointer transition active:scale-90 shadow-sm shrink-0" 
            type="button"
            aria-label="الرجوع إلى المحادثات"
            title="رجوع"
          >
            <i class="fa-solid fa-arrow-right text-lg"></i>
          </button>

          <!-- Clickable User + Pet Details Shortcut -->
          <button
            id="open-chat-pet-detail-btn"
            type="button"
            class="flex items-center gap-2.5 min-w-0 flex-1 text-right cursor-pointer hover:opacity-90 transition"
            aria-label="عرض تفاصيل الأليف"
          >
            <div class="relative shrink-0">
              <img
                src="${escapeAttr(sanitizeImageSrc(conv.otherUserAvatar, SAFE_FALLBACK_AVATAR_SVG))}"
                alt="${escapeAttr(conv.otherUserName)}"
                referrerpolicy="no-referrer"
                loading="lazy"
                decoding="async"
                data-fallback-src="${escapeAttr(SAFE_FALLBACK_AVATAR_SVG)}"
                class="w-11 h-11 rounded-full object-cover border-2 border-brand-orange shadow-sm"
              />
              <span class="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white dark:border-[#27201B]"></span>
            </div>

            <div class="min-w-0 text-right flex-1">
              <div class="flex items-center gap-1.5">
                <h3 class="text-sm sm:text-base font-black text-brand-dark dark:text-white truncate font-baloo leading-tight m-0">
                  ${escapeHtml(conv.otherUserName)}
                </h3>
                ${
                  conv.isPinned
                    ? `<span class="px-1.5 py-0.5 rounded-full bg-brand-orange/15 text-brand-orange text-[10px] font-black shrink-0"><i class="fa-solid fa-thumbtack text-[9px]"></i></span>`
                    : ''
                }
                <span id="chat-header-muted-badge" class="${conv.isMuted ? 'inline-flex' : 'hidden'} px-1.5 py-0.5 rounded-full bg-black/10 dark:bg-white/10 text-brand-subtleGray text-[10px] shrink-0" title="مكتومة">
                  <i class="fa-solid fa-bell-slash text-[9px]"></i>
                </span>
              </div>
              <p id="chat-header-subtitle" class="text-[11px] sm:text-xs font-bold text-brand-orange truncate m-0 font-baloo mt-0.5">
                ${renderChatHeaderSubtitle(conv, isGroupConv, groupCount)}
              </p>
            </div>
          </button>
        </div>

        <!-- Normal Contact Header -->
        <div id="chat-header-normal" class="${selectedMessageIds.size > 0 ? 'hidden' : 'flex'} items-center justify-between">
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <!-- Back button -->
            <button 
              id="back-to-chats-btn" 
              class="w-10 h-10 rounded-full bg-black/5 dark:bg-white/10 hover:bg-brand-orange hover:text-white text-brand-dark dark:text-white flex items-center justify-center text-base cursor-pointer transition active:scale-90 shadow-sm shrink-0" 
              type="button"
              aria-label="الرجوع إلى المحادثات"
              title="رجوع"
            >
              <i class="fa-solid fa-arrow-right text-lg"></i>
            </button>

            <!-- Clickable User + Pet Details Shortcut -->
            <button
              id="open-chat-pet-detail-btn"
              type="button"
              class="flex items-center gap-2.5 min-w-0 flex-1 text-right cursor-pointer hover:opacity-90 transition"
              aria-label="عرض تفاصيل الأليف"
            >
              <div class="relative shrink-0">
                <img
                  src="${escapeAttr(sanitizeImageSrc(conv.otherUserAvatar, SAFE_FALLBACK_AVATAR_SVG))}"
                  alt="${escapeAttr(conv.otherUserName)}"
                  referrerpolicy="no-referrer"
                  loading="lazy"
                  decoding="async"
                  data-fallback-src="${escapeAttr(SAFE_FALLBACK_AVATAR_SVG)}"
                  class="w-11 h-11 rounded-full object-cover border-2 border-brand-orange shadow-sm"
                />
                <span class="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white dark:border-[#27201B]"></span>
              </div>

              <div class="min-w-0 text-right flex-1">
                <div class="flex items-center gap-1.5">
                  <h3 class="text-sm sm:text-base font-black text-brand-dark dark:text-white truncate font-baloo leading-tight m-0">
                    ${escapeHtml(conv.otherUserName)}
                  </h3>
                  ${
                    conv.isPinned
                      ? `<span class="px-1.5 py-0.5 rounded-full bg-brand-orange/15 text-brand-orange text-[10px] font-black shrink-0"><i class="fa-solid fa-thumbtack text-[9px]"></i></span>`
                      : ''
                  }
                  <span id="chat-header-muted-badge" class="${conv.isMuted ? 'inline-flex' : 'hidden'} px-1.5 py-0.5 rounded-full bg-black/10 dark:bg-white/10 text-brand-subtleGray text-[10px] shrink-0" title="مكتومة">
                    <i class="fa-solid fa-bell-slash text-[9px]"></i>
                  </span>
                </div>
                <p id="chat-header-subtitle" class="text-[11px] sm:text-xs font-bold text-brand-orange truncate m-0 font-baloo mt-0.5">
                  ${renderChatHeaderSubtitle(conv, isGroupConv, groupCount)}
                </p>
              </div>
            </button>
          </div>

          <div class="flex items-center gap-1 shrink-0">
            <button
              id="chat-mute-toggle-btn"
              type="button"
              aria-label="${conv.isMuted ? 'إلغاء كتم المحادثة' : 'كتم المحادثة'}"
              title="${conv.isMuted ? 'إلغاء الكتم' : 'كتم الإشعارات'}"
              class="w-9 h-9 rounded-full ${conv.isMuted ? 'bg-brand-orange/15 text-brand-orange' : 'bg-transparent hover:bg-black/5 dark:hover:bg-white/10 text-brand-dark dark:text-white'} flex items-center justify-center text-sm transition cursor-pointer active:scale-90"
            >
              <i class="fa-solid ${conv.isMuted ? 'fa-bell-slash' : 'fa-bell'}"></i>
            </button>
            ${
              state.canRevealConversationPhone(conv) && conv.otherUserPhone
                ? `
                <a 
                  href="${escapeAttr(sanitizeTelUrl(conv.otherUserPhone))}" 
                  class="w-9 h-9 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center hover:bg-emerald-100 transition shadow-sm"
                  title="اتصال هاتفي"
                  aria-label="اتصال هاتفي"
                >
                  <i class="fa-solid fa-phone text-sm"></i>
                </a>
                `
                : ''
            }
            ${renderThreeDotsMenu({
              userId: conv.otherUserId,
              userName: conv.otherUserName,
              userAvatar: conv.otherUserAvatar,
              petId: conv.petId,
              petName: conv.petName,
              conversationId: conv.id,
              isPinned: Boolean(conv.isPinned),
              showPinActions: true,
              showDeleteConversation: true,
              reportTargetType: 'chat',
              buttonClass:
                'w-9 h-9 min-w-[36px] min-h-[36px] bg-transparent border-0 text-brand-dark dark:text-white hover:text-brand-orange inline-flex items-center justify-center transition cursor-pointer active:scale-90',
              dropdownAlign: 'left',
            })}
          </div>
        </div>
      </header>

      ${
        isGroupConv
          ? `
          <!-- Group Adoption Summary & Full Details Drawer inside Active Chat -->
          <div class="shrink-0 bg-[#FFFDF8] border-b border-brand-peachBorder/70 px-3.5 py-2.5 z-20 text-right">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                ${
                  groupMemberThumbs.length > 0
                    ? `
                      <div class="flex items-center -space-x-1.5 space-x-reverse shrink-0">
                        ${groupMemberThumbs
                          .slice(0, 3)
                          .map(
                            (t) => `
                              <img src="${escapeAttr(sanitizeImageSrc(t.photo, SAFE_FALLBACK_PET_SVG))}" alt="${escapeAttr(t.name)}" loading="lazy" decoding="async" class="w-8 h-8 rounded-xl object-cover border-2 border-white shadow-sm" />
                            `
                          )
                          .join('')}
                      </div>
                    `
                    : `
                      <span class="w-8 h-8 rounded-full bg-brand-orange/15 text-brand-orange flex items-center justify-center text-xs shrink-0">
                        <i class="fa-solid fa-people-roof"></i>
                      </span>
                    `
                }
                <div class="min-w-0">
                  <p class="text-xs font-black text-brand-dark font-baloo truncate m-0">
                    تبني جماعي (${groupCount} حيوانات)${sharedLocation ? ` • ${escapeHtml(sharedLocation)}` : ''}
                  </p>
                  <p class="text-[10px] font-bold ${mustAdoptTogether ? 'text-brand-orange' : 'text-emerald-700'} truncate m-0">
                    ${mustAdoptTogether ? 'لازم يتبنّوا المجموعة كلها مع بعض' : 'ممكن يتبنّوا مع بعض أو لوحدهم'}
                  </p>
                </div>
              </div>

              <div class="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  class="open-chat-group-full-btn px-3 py-1.5 min-h-[34px] rounded-full bg-white border border-brand-peachBorder text-[11px] font-black text-brand-dark hover:border-brand-orange hover:text-brand-orange transition cursor-pointer font-baloo active:scale-95"
                >
                  الملف الكامل
                </button>
                <button
                  id="toggle-chat-group-details-btn"
                  type="button"
                  class="px-3 py-1.5 min-h-[34px] rounded-full bg-brand-orange/15 text-brand-orange text-[11px] font-black hover:bg-brand-orange hover:text-white transition cursor-pointer font-baloo flex items-center gap-1 active:scale-95"
                >
                  <span>${isGroupDetailsExpanded ? 'إخفاء' : 'الحيوانات'}</span>
                  <i class="fa-solid ${isGroupDetailsExpanded ? 'fa-chevron-up' : 'fa-chevron-down'} text-[10px]"></i>
                </button>
              </div>
            </div>

            ${
              isGroupDetailsExpanded
                ? `
                <div id="chat-group-details-panel" class="mt-2.5 pt-2.5 border-t border-brand-peachBorder/50 space-y-2.5 max-h-[42vh] overflow-y-auto pl-1">
                  <div class="p-2.5 rounded-xl bg-[#FFF9E9] border border-brand-peachBorder/60 text-[11px] font-bold text-[#5d4b3d] space-y-1">
                    <div class="flex items-center justify-between gap-2">
                      <span>الموقع المشترك: <strong class="text-brand-dark">${escapeHtml(sharedLocation || 'غير محدد')}</strong></span>
                      <span class="font-black text-emerald-700">${mustAdoptTogether ? 'معاً فقط' : 'منفرداً متاح'}</span>
                    </div>
                    ${
                      adoptionReason
                        ? `<p class="m-0 leading-relaxed">سبب العرض للتبني: ${escapeHtml(adoptionReason)}</p>`
                        : ''
                    }
                  </div>
                  <div class="space-y-2">
                    ${groupMembers
                      .map((m, idx) => {
                        const mAge = formatPetAgeFull(m.ageYears, m.ageMonths);
                        const mTraits = (m.personality || []).filter(Boolean);
                        const mPhotos = (m.individualPhotos || []).filter(Boolean);
                        return `
                          <div class="p-3 rounded-2xl bg-[#FFF9E9]/95 border border-brand-peachBorder/80 space-y-2">
                            <div class="flex items-start gap-2.5">
                              <img
                                src="${escapeAttr(sanitizeImageSrc(mPhotos[0] || conv.petPhoto, SAFE_FALLBACK_PET_SVG))}"
                                alt="${escapeAttr(m.name)}"
                                loading="lazy"
                                decoding="async"
                                class="w-14 h-14 rounded-xl object-cover border-2 border-brand-orange shrink-0"
                              />
                              <div class="min-w-0 flex-1 space-y-0.5">
                                <div class="flex items-center justify-between gap-2">
                                  <span class="text-xs sm:text-sm font-black text-brand-dark font-baloo truncate">
                                    ${idx + 1}. ${escapeHtml(m.name)}
                                  </span>
                                  <span class="text-[10px] font-black px-2 py-0.5 rounded-full bg-white border border-brand-peachBorder ${
                                    m.gender === 'male' ? 'text-blue-600' : 'text-pink-600'
                                  } shrink-0">
                                    ${m.gender === 'male' ? 'ذكر' : 'أنثى'}
                                  </span>
                                </div>
                                <p class="text-[10px] font-bold text-[#786555] m-0">
                                  ${escapeHtml(formatPetSpeciesShort(m.species))} • ${escapeHtml(m.breed)}${
                                    m.hybridBreed ? ` (${escapeHtml(m.hybridBreed)})` : ''
                                  }${mAge ? ` • ${escapeHtml(mAge)}` : ''}${m.color ? ` • ${escapeHtml(m.color)}` : ''}
                                </p>
                                <p class="text-[10px] font-bold text-emerald-700 m-0">
                                  ${escapeHtml(formatVaccinationStatus(m.vaccinationStatus))}
                                </p>
                              </div>
                            </div>
                            ${
                              mTraits.length > 0
                                ? `
                                  <div class="flex items-center gap-1 flex-wrap">
                                    ${mTraits
                                      .map(
                                        (tr) => `<span class="px-2 py-0.5 rounded-full bg-white border border-brand-peachBorder/70 text-[10px] font-bold text-brand-dark">${escapeHtml(tr)}</span>`
                                      )
                                      .join('')}
                                  </div>
                                `
                                : ''
                            }
                            ${
                              m.healthNotes
                                ? `<p class="text-[10px] font-semibold text-brand-dark/80 m-0">${escapeHtml(m.healthNotes)}</p>`
                                : ''
                            }
                            <div class="flex items-center justify-between gap-2 pt-1 border-t border-brand-peachBorder/40">
                              <span class="text-[10px] font-bold text-brand-subtleGray">
                                ${mPhotos.length} ${mPhotos.length === 1 ? 'صورة منفصلة' : 'صور منفصلة'}
                              </span>
                              <button
                                type="button"
                                data-open-member-detail-id="${escapeAttr(m.petId)}"
                                class="open-chat-member-detail-btn px-2.5 py-1 rounded-full bg-brand-orange/15 text-brand-orange hover:bg-brand-orange hover:text-white text-[10px] font-black transition cursor-pointer font-baloo"
                              >
                                عرض ملف ${escapeHtml(m.name)} المستقل
                              </button>
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                </div>
                `
                : ''
            }
          </div>
          `
          : ''
      }

      <!-- Messages Body + Overlays sharing seamless wallpaper right down to the flush composer bar -->
      <div
        id="chat-room-body"
        class="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-[#FAF4ED] dark:bg-[#1A1512]"
        style="${CHAT_PAW_BACKDROP_STYLE}"
      >
        <div class="relative flex-1 min-h-0 flex flex-col">
          <div 
            id="chat-messages-container" 
            class="flex-1 overflow-y-auto px-3.5 pt-2.5 pb-4 space-y-2 overscroll-contain bg-transparent"
          >
            ${renderPinnedPrivacyNoticeHtml(pinnedPrivacyMsg)}
            <div id="chat-older-messages-slot">${renderOlderMessagesSlotHtml(conv)}</div>
            <div id="chat-messages-list" class="space-y-2">
              ${renderChatMessagesListHtml(conv, pinnedPrivacyMsg?.id)}
            </div>
          </div>

          <button
            id="chat-scroll-to-bottom-btn"
            type="button"
            aria-label="النزول لآخر الرسائل"
            class="${
              userIsNearBottom ? 'hidden' : 'flex'
            } absolute bottom-3 left-3 z-20 w-10 h-10 rounded-full bg-white/95 dark:bg-[#27201B]/95 border-2 border-brand-orange text-brand-orange shadow-lg items-center justify-center cursor-pointer transition active:scale-90"
          >
            <i class="fa-solid fa-chevron-down text-sm"></i>
          </button>
        </div>

        <div id="chat-composer-overlays" class="shrink-0 px-2.5 sm:px-3 z-40 pointer-events-none flex flex-col">
          <div id="chat-edit-bar-slot">${renderEditMessageBarHtml()}</div>
          <div id="chat-reply-preview-slot">${renderReplyPreviewBarHtml()}</div>

          <!-- WhatsApp-Inspired Voice Recording Bar -->
          <div 
            id="recording-ui-bar" 
            class="hidden pointer-events-auto mb-2 bg-[#FFF9E9]/98 dark:bg-[#27201B]/98 backdrop-blur-md border-2 border-brand-orange rounded-[26px] px-3.5 py-2.5 items-center justify-between gap-2.5 shadow-sm animate-slide-up"
          >
            <button 
              id="cancel-recording-btn" 
              type="button" 
              class="w-10 h-10 rounded-full bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 text-red-600 flex items-center justify-center text-base hover:bg-red-100 transition cursor-pointer active:scale-90 shrink-0"
              title="إلغاء التسجيل"
              aria-label="إلغاء التسجيل"
            >
              <i class="fa-solid fa-trash-can"></i>
            </button>

            <div class="flex-1 min-w-0 flex items-center justify-center gap-2.5 px-1">
              <span class="relative flex h-2.5 w-2.5 shrink-0">
                <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75"></span>
                <span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-600"></span>
              </span>
              <span id="recording-live-timer" class="font-mono text-sm font-black text-brand-dark dark:text-white shrink-0">00:00</span>
              <div class="flex items-center gap-1 h-6 overflow-hidden" aria-hidden="true">
                <span class="meow-rec-wave-bar w-1 h-4 rounded-full bg-brand-orange" style="animation-delay:0s;"></span>
                <span class="meow-rec-wave-bar w-1 h-5 rounded-full bg-brand-orange/85" style="animation-delay:0.12s;"></span>
                <span class="meow-rec-wave-bar w-1 h-3 rounded-full bg-brand-orange" style="animation-delay:0.24s;"></span>
                <span class="meow-rec-wave-bar w-1 h-6 rounded-full bg-brand-orange/90" style="animation-delay:0.36s;"></span>
                <span class="meow-rec-wave-bar w-1 h-3.5 rounded-full bg-brand-orange" style="animation-delay:0.48s;"></span>
                <span class="meow-rec-wave-bar w-1 h-5 rounded-full bg-brand-orange/80" style="animation-delay:0.6s;"></span>
                <span class="meow-rec-wave-bar w-1 h-4 rounded-full bg-brand-orange" style="animation-delay:0.18s;"></span>
                <span class="meow-rec-wave-bar w-1 h-6 rounded-full bg-brand-orange/90" style="animation-delay:0.32s;"></span>
                <span class="meow-rec-wave-bar w-1 h-3 rounded-full bg-brand-orange/75" style="animation-delay:0.44s;"></span>
              </div>
            </div>

            <button 
              id="send-recording-btn" 
              type="button" 
              class="h-10 px-4 rounded-full bg-brand-orange text-white text-xs font-black flex items-center gap-1.5 shadow-soft hover:bg-brand-orangeHover transition cursor-pointer font-baloo active:scale-90 shrink-0"
              title="إرسال الرسالة الصوتية"
              aria-label="إرسال الرسالة الصوتية"
            >
              <span>إرسال</span>
              <i class="fa-solid fa-check"></i>
            </button>
          </div>

          <!-- Floating Bubble Sticker Drawer -->
          <div 
            id="chat-stickers-drawer" 
            class="${isStickersOpen ? 'flex' : 'hidden'} pointer-events-auto mb-2 flex-col bg-[#FAF4ED]/98 dark:bg-[#221B17]/98 backdrop-blur-md border-2 border-brand-peachBorder dark:border-warm-darkBorder rounded-[26px] h-72 sm:h-80 transition-all overflow-hidden shadow-sm"
          >
            ${renderStickersDrawerInnerHtml()}
          </div>
        </div>

        <!-- Floating Rounded Warm Meow Composer Dock (Sits cleanly over seamless wallpaper with safe-area gap) -->
        <div
          id="chat-composer-dock"
          class="shrink-0 px-2.5 sm:px-3 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))] z-40 pointer-events-none"
        >
          ${
            conv.isFrozen
              ? `
          <div
            id="chat-composer-frozen-banner"
            class="pointer-events-auto rounded-[24px] bg-[#FFF9E9]/95 dark:bg-[#27201B]/95 backdrop-blur-md border-2 border-brand-peachBorder dark:border-warm-darkBorder px-4 py-3 shadow-card text-center"
            role="status"
            aria-live="polite"
          >
            <p class="text-[13px] sm:text-sm font-bold text-warm-textSec dark:text-[#D1C7BD] font-baloo flex items-center justify-center gap-2">
              <i class="fa-solid fa-lock text-brand-orange text-xs" aria-hidden="true"></i>
              <span>${
                conv.frozenReason === 'participant_deleted'
                  ? 'المحادثة للقراءة فقط بعد حذف الطرف الآخر لحسابه'
                  : 'المحادثة للقراءة فقط ولا يمكن إرسال رسائل جديدة'
              }</span>
            </p>
          </div>
          `
              : `
          <div
            id="chat-composer-bar"
            class="pointer-events-auto rounded-[28px] bg-[#FFF9E9]/95 dark:bg-[#27201B]/95 backdrop-blur-md border-2 border-brand-peachBorder dark:border-warm-darkBorder px-2 sm:px-2.5 py-2 shadow-card flex items-center gap-1.5 sm:gap-2"
          >
            <button
              id="chat-attachment-btn"
              type="button"
              class="w-10 h-10 min-[360px]:w-11 min-[360px]:h-11 rounded-full bg-white dark:bg-[#342A24] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-brand-orange hover:bg-brand-orange hover:text-white flex items-center justify-center text-base sm:text-lg transition-all active:scale-90 cursor-pointer shadow-xs shrink-0"
              title="صور وفيديوهات"
              aria-label="صور وفيديوهات"
            >
              <i class="fa-solid fa-image"></i>
            </button>
            <button
              id="chat-file-btn"
              type="button"
              class="w-9 h-9 min-[360px]:w-10 min-[360px]:h-10 rounded-full bg-white dark:bg-[#342A24] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-warm-textSec dark:text-[#D1C7BD] hover:border-brand-orange hover:text-brand-orange flex items-center justify-center text-sm transition-all active:scale-90 cursor-pointer shadow-xs shrink-0"
              title="ملفات ومستندات"
              aria-label="ملفات ومستندات"
            >
              <i class="fa-solid fa-paperclip"></i>
            </button>

            <button
              id="chat-stickers-btn"
              type="button"
              class="relative w-10 h-10 min-[360px]:w-11 min-[360px]:h-11 rounded-full bg-white dark:bg-[#342A24] border-2 ${
                isStickersOpen
                  ? 'border-brand-orange text-brand-orange bg-brand-orange/15 shadow-soft'
                  : 'border-brand-peachBorder dark:border-warm-darkBorder text-warm-textSec dark:text-[#D1C7BD]'
              } hover:border-brand-orange hover:text-brand-orange flex items-center justify-center transition-all active:scale-90 cursor-pointer shadow-xs shrink-0"
              title="ملصقات مياو (قريبًا)"
              aria-label="ملصقات"
            >
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M5 4h11l4 4v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" />
                <path d="M15 4v4h4" />
                <path d="M8.5 11.5 9.5 10l1.5 1.2h2l1.5-1.2 1 1.5c.6.8.9 1.6.9 2.5 0 2.1-1.8 3.5-4.4 3.5S7.6 16.1 7.6 14c0-.9.3-1.7.9-2.5Z" />
              </svg>
            </button>

            <div class="flex-1 min-w-0 min-h-[42px] min-[360px]:min-h-[44px] relative flex items-center bg-white dark:bg-[#1E1713] border-2 border-brand-peachBorder/90 dark:border-warm-darkBorder rounded-full px-3.5 sm:px-4 py-1 shadow-xs focus-within:border-brand-orange transition-colors">
              <input
                type="text"
                id="chat-message-input"
                value="${escapeAttr(state.getChatDraft(conv.id))}"
                placeholder="اكتب رسالة..."
                class="w-full min-w-0 bg-transparent border-none py-1 text-[15px] sm:text-base font-bold text-brand-dark dark:text-white placeholder-brand-subtleGray dark:placeholder-[#A89F91] focus:outline-none font-baloo"
                autocomplete="off"
              />
            </div>

            <button
              id="chat-action-btn"
              class="w-10 h-10 min-[360px]:w-11 min-[360px]:h-11 rounded-full bg-brand-orange text-white flex items-center justify-center hover:bg-brand-orangeHover active:scale-90 transition-all shadow-soft cursor-pointer shrink-0 font-baloo"
              type="button"
              aria-label="تسجيل صوتي أو إرسال"
              title="${state.getChatDraft(conv.id).trim() ? 'إرسال' : 'تسجيل صوتي'}"
            >
              <i id="chat-action-icon" class="fa-solid ${state.getChatDraft(conv.id).trim() ? 'fa-paper-plane' : 'fa-microphone'} text-base sm:text-lg"></i>
            </button>
          </div>
          `
          }
        </div>
      </div>

      <!-- Hidden Official Android Photo Picker Input for Visual Media (Images & Videos) -->
      <input
        type="file"
        id="chat-visual-picker"
        class="hidden"
        accept="image/*,video/mp4,video/webm,video/quicktime,video/3gpp,video/x-m4v"
        multiple
      />

      <!-- Hidden System Document Picker (SAF) for Documents, Audio, Archives & General Files -->
      <input
        type="file"
        id="chat-file-picker"
        class="hidden"
        accept="image/*,video/mp4,video/webm,video/quicktime,video/3gpp,video/x-m4v,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.7z"
        multiple
      />

      <!-- Hidden File Input for Custom Sticker Creation (kept dormant while Coming Soon) -->
      <input
        type="file"
        id="sticker-upload-input"
        class="hidden"
        accept="image/*"
        multiple
      />

      <div id="chat-media-picker-slot">${renderMediaPickerSheetHtml()}</div>
      <div id="chat-media-preview-slot">${renderMediaPreviewModalHtml()}</div>
      <div id="chat-image-lightbox-slot">${renderImageLightboxHtml()}</div>
      <div id="chat-reaction-bar-slot">${renderReactionBarOverlayHtml(conv)}</div>
      <div id="chat-emoji-picker-slot">${renderReactionEmojiPickerHtml()}</div>
      <div id="chat-msg-context-slot">${renderMessageContextMenuHtml()}</div>

    </div>
  `;
}

function bindChatCategoryButtons(): void {
  const pillsContainer = document.getElementById('chat-category-pills-container');
  const chatFilterBtns = document.querySelectorAll<HTMLButtonElement>('.chat-category-btn');
  chatFilterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const filter = btn.getAttribute('data-chat-filter') as
        | 'all'
        | 'mating'
        | 'adoption'
        | 'clinics'
        | null;
      if (!filter || filter === chatCategoryFilter) return;
      triggerToggleSquash(btn);
      chatCategoryFilter = filter;
      refreshChatListInPlace();
      const activeBtn = pillsContainer?.querySelector<HTMLElement>(`[data-chat-filter="${filter}"]`) || null;
      updateSlidingPillTransform(pillsContainer, activeBtn);
    });
  });

  // Search expand toggle & live filtering on chat list
  const searchToggleBtn = document.getElementById('chat-list-search-toggle-btn');
  const searchPanel = document.getElementById('chat-list-search-panel');
  const searchInput = document.getElementById('chat-list-search-input') as HTMLInputElement | null;
  searchToggleBtn?.addEventListener('click', () => {
    chatListSearchOpen = !chatListSearchOpen;
    triggerToggleSquash(searchToggleBtn);
    if (chatListSearchOpen) {
      searchPanel?.classList.remove('hidden');
      searchPanel?.classList.add('flex');
      window.requestAnimationFrame(() => {
        searchPanel?.classList.add('is-expanded');
        searchInput?.focus();
      });
      searchToggleBtn.innerHTML = '<i class="fa-solid fa-xmark text-sm"></i>';
    } else {
      chatListSearchQuery = '';
      if (searchInput) searchInput.value = '';
      searchPanel?.classList.remove('is-expanded');
      window.setTimeout(() => {
        if (!chatListSearchOpen) {
          searchPanel?.classList.add('hidden');
          searchPanel?.classList.remove('flex');
        }
      }, 180);
      searchToggleBtn.innerHTML = '<i class="fa-solid fa-magnifying-glass text-sm"></i>';
      refreshChatListInPlace();
    }
  });
  searchInput?.addEventListener('input', () => {
    chatListSearchQuery = searchInput.value;
    refreshChatListInPlace();
  });
}

function attachChatListBodyEvents(scope: ParentNode = document): void {
  // Explore button in empty state
  const exploreBtn = scope.querySelector('#explore-pets-btn');
  if (exploreBtn) {
    exploreBtn.addEventListener('click', () => {
      state.setCurrentTab('mating');
    });
  }

  // Incoming / Outgoing requests direction tabs
  scope.querySelectorAll<HTMLButtonElement>('.req-direction-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dir = btn.getAttribute('data-req-direction');
      if (dir === 'incoming' || dir === 'outgoing') {
        if (requestsDirectionFilter === dir && state.getChatSubTab() === 'requests') return;
        requestsDirectionFilter = dir;
        state.setChatSubTab('requests', { silent: true });
        refreshChatListInPlace();
      }
    });
  });

  // Conversation card click + Long-press to open quick options menu
  const conversationCards = scope.querySelectorAll<HTMLElement>('.conversation-item-card');
  conversationCards.forEach((card) => {
    card.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.meow-more-menu-container')) {
        return;
      }
      if (card.dataset.longPressConsumed === '1') {
        delete card.dataset.longPressConsumed;
        return;
      }
      const convId = card.getAttribute('data-conversation-id');
      if (convId) {
        state.setActiveConversationId(convId);
      }
    });

    attachLongPress(card, () => {
      const menuBtn = card.querySelector<HTMLButtonElement>('.meow-more-btn');
      if (menuBtn) {
        card.dataset.longPressConsumed = '1';
        window.setTimeout(() => {
          delete card.dataset.longPressConsumed;
        }, 400);
        menuBtn.click();
      }
    });
  });

  // Preview sender's pet profile before accepting or rejecting request (no status change)
  const previewPetTriggers = scope.querySelectorAll<HTMLElement>(
    '.preview-request-pet-btn, .preview-request-pet-card'
  );
  previewPetTriggers.forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const reqId = el.getAttribute('data-preview-request-id');
      if (!reqId) return;
      const req = state.getContactRequests().find((r) => r.id === reqId);
      if (!req) return;
      state.markRequestNotificationsRead(req.id);
      const pet = state.getPetForRequestPreview(req);
      if (pet) {
        state.setSelectedPetForDetail(pet);
      }
    });
  });

  // Approve request (guarded against double clicks)
  const approveBtns = scope.querySelectorAll<HTMLButtonElement>('.approve-request-btn');
  approveBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      const reqId = btn.getAttribute('data-approve-request-id');
      if (!reqId) return;
      btn.disabled = true;
      if (!state.approveContactRequest(reqId)) {
        btn.disabled = false;
      }
    });
  });

  // Reject request
  const rejectBtns = scope.querySelectorAll<HTMLButtonElement>('.reject-request-btn');
  rejectBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const reqId = btn.getAttribute('data-reject-request-id');
      if (reqId) {
        state.rejectContactRequest(reqId);
      }
    });
  });

  // Withdraw outgoing request
  const withdrawBtns = scope.querySelectorAll<HTMLButtonElement>('.withdraw-request-btn');
  withdrawBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const reqId = btn.getAttribute('data-withdraw-request-id');
      if (reqId) {
        state.withdrawContactRequest(reqId);
        showMobileToast('تم سحب الطلب', 'default', 1500);
      }
    });
  });

  // Direct to exact matching conversation for an accepted request
  const directBtns = scope.querySelectorAll<HTMLButtonElement>('.view-conversation-direct-btn');
  directBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const reqId = btn.getAttribute('data-request-id') || '';
      const otherId = btn.getAttribute('data-other-user-id') || '';
      const convs = state.getConversations();
      const matched =
        convs.find((c) => c.requestId === reqId) ||
        (otherId ? convs.find((c) => c.otherUserId === otherId) : undefined) ||
        convs[0];
      state.setChatSubTab('chats', { silent: true });
      state.setActiveConversationId(matched?.id || null);
    });
  });
}

function updateChatCategoryPillsInPlace(conversationsCount: number): void {
  const pillsContainer = document.getElementById('chat-category-pills-container');
  if (!pillsContainer) return;

  const allCountEl = document.getElementById('chat-category-all-count');
  if (allCountEl) {
    allCountEl.textContent = String(conversationsCount);
  }

  const isClinics = chatCategoryFilter === 'clinics';
  pillsContainer.querySelectorAll<HTMLButtonElement>('.chat-category-btn').forEach((btn) => {
    const filter = btn.getAttribute('data-chat-filter');
    const isActive = filter === chatCategoryFilter;
    if (filter === 'clinics') {
      btn.className = `chat-category-btn h-10 px-4 rounded-full text-xs font-black transition-all cursor-pointer whitespace-nowrap font-baloo flex items-center gap-1.5 shadow-sm border-2 ${
        isActive
          ? 'bg-brand-orange text-white shadow-soft ring-2 ring-brand-orange/30 border-brand-orange'
          : 'bg-white dark:bg-[#27201B] border-brand-peachBorder dark:border-warm-darkBorder text-warm-textSec dark:text-[#D1C7BD] opacity-85 hover:opacity-100'
      }`;
    } else {
      btn.className = `chat-category-btn h-10 px-4 rounded-full text-xs font-black transition-all cursor-pointer whitespace-nowrap font-baloo shadow-sm ${
        isActive
          ? 'bg-brand-orange text-white shadow-soft ring-2 ring-brand-orange/30'
          : 'bg-white dark:bg-[#27201B] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-warm-textSec dark:text-[#D1C7BD] hover:bg-brand-peachBorder/20'
      }`;
    }
  });

  const clinicsIcon = document.getElementById('chat-category-clinics-icon');
  if (clinicsIcon) {
    clinicsIcon.className = `fa-solid fa-house-medical text-xs ${
      isClinics ? 'text-white' : 'text-brand-orange'
    }`;
  }
  const clinicsBadge = document.getElementById('chat-category-clinics-badge');
  if (clinicsBadge) {
    clinicsBadge.className = `text-[10px] font-black px-1.5 py-0.5 rounded-full border ${
      isClinics
        ? 'bg-white/20 text-white border-white/30'
        : 'bg-brand-cream dark:bg-[#342A24] text-brand-orange border-brand-peachBorder/80 dark:border-warm-darkBorder'
    }`;
  }
}

function refreshChatListInPlace(): void {
  const activeSubTab = state.getChatSubTab();
  const incomingRequests = state.getIncomingContactRequests();
  const outgoingRequests = state.getOutgoingContactRequests();
  const incomingPendingCount = state.getPendingRequestsCount();
  const totalRequestsCount = incomingRequests.length + outgoingRequests.length;
  const allConversationsCount = state.getConversations().length;
  const filteredConversations = getFilteredChatConversations();

  updateChatCategoryPillsInPlace(allConversationsCount);

  const pillEl = document.getElementById('chat-subtab-pill');
  if (pillEl) {
    pillEl.style.right = activeSubTab === 'chats' ? '0.25rem' : 'calc(50%)';
  }

  const chatsBtn = document.getElementById('subtab-chats-btn');
  const requestsBtn = document.getElementById('subtab-requests-btn');
  const chatsBadge = document.getElementById('subtab-chats-badge');
  const requestsBadge = document.getElementById('subtab-requests-badge');

  if (chatsBtn) {
    chatsBtn.className = `relative z-10 h-10 px-3.5 rounded-full text-xs sm:text-sm font-black transition-colors duration-200 flex items-center justify-center gap-2 cursor-pointer font-baloo ${
      activeSubTab === 'chats'
        ? 'text-white'
        : 'text-brand-dark/70 dark:text-[#D1C7BD] hover:text-brand-orange'
    }`;
  }
  if (requestsBtn) {
    requestsBtn.className = `relative z-10 h-10 px-3.5 rounded-full text-xs sm:text-sm font-black transition-colors duration-200 flex items-center justify-center gap-2 cursor-pointer font-baloo ${
      activeSubTab === 'requests'
        ? 'text-white'
        : 'text-brand-dark/70 dark:text-[#D1C7BD] hover:text-brand-orange'
    }`;
  }
  if (chatsBadge) {
    chatsBadge.textContent = String(filteredConversations.length);
    chatsBadge.className = `px-2 py-0.5 rounded-full text-[11px] transition-colors ${
      activeSubTab === 'chats'
        ? 'bg-white text-brand-orange font-black'
        : 'bg-brand-peachBorder/40 dark:bg-[#342A24] text-brand-dark dark:text-white'
    }`;
  }
  if (requestsBadge) {
    requestsBadge.textContent = String(
      incomingPendingCount > 0 ? incomingPendingCount : totalRequestsCount
    );
    requestsBadge.className = `px-2 py-0.5 rounded-full text-[11px] transition-colors ${
      incomingPendingCount > 0
        ? 'bg-red-500 text-white font-black animate-pulse'
        : activeSubTab === 'requests'
          ? 'bg-white text-brand-orange font-black'
          : 'bg-brand-peachBorder/40 dark:bg-[#342A24] text-brand-dark dark:text-white'
    }`;
  }

  const contentEl = document.getElementById('chat-tab-content');
  if (!contentEl) return;

  const existingReqSwitcher = document.getElementById('req-direction-switcher');
  const existingReqListBody = document.getElementById('chat-requests-list-body');
  if (
    activeSubTab === 'requests' &&
    chatCategoryFilter !== 'clinics' &&
    existingReqSwitcher &&
    existingReqListBody
  ) {
    const reqPill = document.getElementById('req-direction-pill');
    if (reqPill) {
      reqPill.style.right = requestsDirectionFilter === 'incoming' ? '0.25rem' : 'calc(50%)';
    }
    const incomingBtn = existingReqSwitcher.querySelector<HTMLButtonElement>('[data-req-direction="incoming"]');
    const outgoingBtn = existingReqSwitcher.querySelector<HTMLButtonElement>('[data-req-direction="outgoing"]');
    if (incomingBtn) {
      incomingBtn.className = `req-direction-btn relative z-10 h-9 px-3 rounded-xl text-xs font-black transition-colors duration-200 flex items-center justify-center gap-1.5 cursor-pointer font-baloo ${
        requestsDirectionFilter === 'incoming'
          ? 'text-white'
          : 'text-brand-dark/75 dark:text-[#D1C7BD] hover:text-brand-orange'
      }`;
    }
    if (outgoingBtn) {
      outgoingBtn.className = `req-direction-btn relative z-10 h-9 px-3 rounded-xl text-xs font-black transition-colors duration-200 flex items-center justify-center gap-1.5 cursor-pointer font-baloo ${
        requestsDirectionFilter === 'outgoing'
          ? 'text-white'
          : 'text-brand-dark/75 dark:text-[#D1C7BD] hover:text-brand-orange'
      }`;
    }
    const inBadge = document.getElementById('req-direction-incoming-badge');
    if (inBadge) {
      inBadge.textContent = String(incomingRequests.length);
      inBadge.className = `px-1.5 py-0.5 rounded-full text-[10px] transition-colors ${
        requestsDirectionFilter === 'incoming'
          ? 'bg-white text-brand-orange font-black'
          : incomingPendingCount > 0
            ? 'bg-red-500 text-white font-black'
            : 'bg-brand-peachBorder/40 dark:bg-[#342A24] text-brand-dark dark:text-white'
      }`;
    }
    const outBadge = document.getElementById('req-direction-outgoing-badge');
    if (outBadge) {
      outBadge.textContent = String(outgoingRequests.length);
      outBadge.className = `px-1.5 py-0.5 rounded-full text-[10px] transition-colors ${
        requestsDirectionFilter === 'outgoing'
          ? 'bg-white text-brand-orange font-black'
          : 'bg-brand-peachBorder/40 dark:bg-[#342A24] text-brand-dark dark:text-white'
      }`;
    }

    const temp = document.createElement('div');
    temp.innerHTML = renderRequestsList(incomingRequests, outgoingRequests);
    const nextInner = temp.querySelector('#chat-requests-list-body');
    if (nextInner) {
      existingReqListBody.classList.remove('meow-fade-in');
      existingReqListBody.innerHTML = nextInner.innerHTML;
      void existingReqListBody.offsetWidth;
      existingReqListBody.classList.add('meow-fade-in');
      attachChatListBodyEvents(existingReqListBody);
      attachThreeDotsMenuEvents(existingReqListBody);
      return;
    }
  }

  contentEl.classList.remove('meow-fade-in');
  contentEl.innerHTML = renderChatListBodyHtml(
    filteredConversations,
    incomingRequests,
    outgoingRequests,
    activeSubTab
  );
  void contentEl.offsetWidth;
  contentEl.classList.add('meow-fade-in');
  attachChatListBodyEvents(contentEl);
  attachThreeDotsMenuEvents(contentEl);
}

function updateReplyPreviewBarInPlace(): void {
  const slot = document.getElementById('chat-reply-preview-slot');
  if (!slot) return;
  slot.innerHTML = renderReplyPreviewBarHtml();
  const cancelBtn = document.getElementById('chat-cancel-reply-btn');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      activeReplyTarget = null;
      updateReplyPreviewBarInPlace();
    });
  }
}

function updateEditMessageBarInPlace(conv?: Conversation | null): void {
  const slot = document.getElementById('chat-edit-bar-slot');
  if (!slot) return;
  slot.innerHTML = renderEditMessageBarHtml();
  if (!editingMessageState) return;

  const activeConv = conv || state.getActiveConversation();
  const editInput = document.getElementById('chat-edit-input') as HTMLInputElement | null;
  const confirmBtn = document.getElementById('chat-confirm-edit-btn') as HTMLButtonElement | null;
  const cancelBtn = document.getElementById('chat-cancel-edit-btn') as HTMLButtonElement | null;

  const cancelEdit = () => {
    if (editingMessageState?.isSaving) return;
    editingMessageState = null;
    updateEditMessageBarInPlace(activeConv);
  };

  const submitEdit = async () => {
    if (!editingMessageState || editingMessageState.isSaving || !activeConv) return;
    const nextText = (editInput?.value ?? editingMessageState.text).trim();
    if (!nextText) {
      editingMessageState = {
        ...editingMessageState,
        text: editInput?.value ?? editingMessageState.text,
        errorMessage: 'ماينفعش تحفظ رسالة فاضية.',
      };
      updateEditMessageBarInPlace(activeConv);
      document.getElementById('chat-edit-input')?.focus();
      return;
    }

    editingMessageState = {
      ...editingMessageState,
      text: nextText,
      isSaving: true,
      errorMessage: undefined,
    };
    updateEditMessageBarInPlace(activeConv);

    const res = await state.editMessage(activeConv.id, editingMessageState.msgId, nextText);
    if (!res.success) {
      if (editingMessageState) {
        editingMessageState = {
          ...editingMessageState,
          isSaving: false,
          errorMessage: res.errorMessage || 'ماقدرناش نعدل الرسالة، جرب تاني.',
        };
        updateEditMessageBarInPlace(activeConv);
        document.getElementById('chat-edit-input')?.focus();
      }
      return;
    }

    editingMessageState = null;
    updateEditMessageBarInPlace(activeConv);
    showMobileToast('تم تعديل الرسالة', 'success', 1500);
  };

  cancelBtn?.addEventListener('click', cancelEdit);
  confirmBtn?.addEventListener('click', () => {
    void submitEdit();
  });
  editInput?.addEventListener('input', () => {
    if (editingMessageState) {
      editingMessageState.text = editInput.value;
      editingMessageState.errorMessage = undefined;
    }
  });
  editInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void submitEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit();
    }
  });
}

function updateMediaPickerSheetSlotInPlace(): void {
  const slot = document.getElementById('chat-media-picker-slot');
  if (!slot) return;
  slot.innerHTML = renderMediaPickerSheetHtml();
  attachMediaPickerSheetEvents();
}

function updateMediaPreviewSlotInPlace(): void {
  const slot = document.getElementById('chat-media-preview-slot');
  if (!slot) return;
  slot.innerHTML = renderMediaPreviewModalHtml();
  attachMediaPreviewModalEvents();
}

function patchUploadProgressInPlace(item: PendingMediaQueueItem): void {
  const bar = document.getElementById('chat-media-upload-progress-bar');
  const pct = document.getElementById('chat-media-upload-progress-pct');
  const label = document.getElementById('chat-media-upload-progress-label');
  if (bar) bar.style.width = `${item.progress}%`;
  if (pct) pct.textContent = `${item.progress}%`;
  if (label) label.textContent = `جاري رفع ${item.fileName}...`;
}

function updateImageLightboxSlotInPlace(): void {
  const slot = document.getElementById('chat-image-lightbox-slot');
  if (!slot) return;
  slot.innerHTML = renderImageLightboxHtml();
  attachImageLightboxEvents();
}

function refreshStickersDrawerInPlace(): void {
  const drawer = document.getElementById('chat-stickers-drawer');
  if (!drawer) return;
  const searchFocused = document.activeElement?.id === 'sticker-search-input';
  const searchInputPrev = document.getElementById('sticker-search-input') as HTMLInputElement | null;
  const cursorPos = searchInputPrev?.selectionStart ?? stickerSearchQuery.length;

  drawer.innerHTML = renderStickersDrawerInnerHtml();
  attachStickersDrawerInnerEvents();

  if (searchFocused) {
    const newInput = document.getElementById('sticker-search-input') as HTMLInputElement | null;
    if (newInput) {
      newInput.focus();
      try {
        newInput.setSelectionRange(cursorPos, cursorPos);
      } catch {
        // ignore selection error
      }
    }
  }
}

function scrollChatToBottom(smooth = false): void {
  const container = document.getElementById('chat-messages-container');
  if (!container) return;
  if (typeof container.scrollTo === 'function') {
    container.scrollTo({
      top: container.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
  } else {
    container.scrollTop = container.scrollHeight;
  }
  userIsNearBottom = true;
  firstUnreadMsgId = null;
  document.getElementById('chat-scroll-to-bottom-btn')?.classList.add('hidden');
  document.getElementById('chat-scroll-to-bottom-btn')?.classList.remove('flex');
}

function copyTextToClipboard(text: string): void {
  if (!text) return;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(() => showMobileToast('تم نسخ نص الرسالة', 'success'))
      .catch(() => {
        copyTextFallback(text);
        showMobileToast('تم نسخ نص الرسالة', 'success');
      });
  } else {
    copyTextFallback(text);
    showMobileToast('تم نسخ نص الرسالة', 'success');
  }
}

function attachChatMessagesEvents(scope: ParentNode, conv: Conversation): void {
  // Audio playback buttons
  scope.querySelectorAll<HTMLButtonElement>('.play-audio-msg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const msgId = btn.getAttribute('data-msg-id');
      let audioUrl = sanitizeAudioSrc(btn.getAttribute('data-audio-url'));
      if (!audioUrl && msgId) {
        const refreshed = await state.ensureMessageMediaUrl(conv.id, msgId);
        audioUrl = sanitizeAudioSrc(refreshed);
        if (audioUrl) {
          btn.setAttribute('data-audio-url', audioUrl);
        }
      }

      if (currentlyPlayingAudio && currentPlayingMsgId === msgId) {
        currentlyPlayingAudio.pause();
        currentlyPlayingAudio = null;
        currentPlayingMsgId = null;
        btn.innerHTML = '<i class="fa-solid fa-play text-sm ml-0.5"></i>';
        return;
      }

      if (currentlyPlayingAudio) {
        const prevAudio = currentlyPlayingAudio;
        const prevId = currentPlayingMsgId;
        currentlyPlayingAudio = null;
        currentPlayingMsgId = null;
        try {
          prevAudio.pause();
        } catch {
          // Ignore pause errors
        }
        if (prevId) {
          const prevBtn = document.querySelector<HTMLButtonElement>(
            `.play-audio-msg-btn[data-msg-id="${prevId}"]`
          );
          if (prevBtn) prevBtn.innerHTML = '<i class="fa-solid fa-play text-sm ml-0.5"></i>';
        }
      }

      if (!audioUrl) {
        showMobileToast('المقطع الصوتي مش متاح للتشغيل دلوقتي.', 'default');
        return;
      }

      const startAudioPlayback = (srcUrl: string, allowRefreshRetry: boolean) => {
        const audio = new Audio(srcUrl);
        currentlyPlayingAudio = audio;
        currentPlayingMsgId = msgId;
        btn.innerHTML = '<i class="fa-solid fa-pause text-sm"></i>';

        const resetBtnState = () => {
          if (currentlyPlayingAudio === audio) {
            currentlyPlayingAudio = null;
            currentPlayingMsgId = null;
          }
          btn.innerHTML = '<i class="fa-solid fa-play text-sm ml-0.5"></i>';
        };

        audio.onended = resetBtnState;
        audio.onerror = () => {
          if (currentlyPlayingAudio !== audio) return;
          if (allowRefreshRetry && msgId) {
            void state.ensureMessageMediaUrl(conv.id, msgId).then((refreshed) => {
              const nextSafe = sanitizeAudioSrc(refreshed);
              if (nextSafe && nextSafe !== srcUrl && currentlyPlayingAudio === audio) {
                btn.setAttribute('data-audio-url', nextSafe);
                startAudioPlayback(nextSafe, false);
                return;
              }
              resetBtnState();
              showMobileToast('المقطع الصوتي مش متاح للتشغيل دلوقتي.', 'default');
            });
            return;
          }
          resetBtnState();
          showMobileToast('المقطع الصوتي مش متاح للتشغيل دلوقتي.', 'default');
        };

        try {
          const playPromise = audio.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            void playPromise.catch((err: unknown) => {
              const errName = err instanceof Error ? err.name : '';
              if (errName === 'AbortError' && currentlyPlayingAudio !== audio) {
                return;
              }
              if (currentlyPlayingAudio !== audio) return;
              resetBtnState();
              showMobileToast('تعذر تشغيل المقطع الصوتي على الجهاز دلوقتي.', 'default');
            });
          }
        } catch {
          resetBtnState();
          showMobileToast('تعذر تشغيل المقطع الصوتي على الجهاز دلوقتي.', 'default');
        }
      };

      startAudioPlayback(audioUrl, true);
    });
  });

  // Image click -> Lightbox + signed URL fallback on broken image
  scope.querySelectorAll<HTMLImageElement>('.chat-msg-image-preview').forEach((img) => {
    img.addEventListener('click', () => {
      const url = sanitizeImageSrc(img.getAttribute('data-chat-image-preview') || img.src, '');
      const msgId = img.getAttribute('data-chat-image-msg-id');
      if (url) {
        previewChatImageUrl = url;
        previewChatImageMsgId = msgId;
        updateImageLightboxSlotInPlace();
      }
    });
    img.addEventListener('error', () => {
      if (img.dataset.refreshedUrl === '1') return;
      img.dataset.refreshedUrl = '1';
      const msgId = img.getAttribute('data-chat-image-msg-id');
      if (msgId) {
        void state.ensureMessageMediaUrl(conv.id, msgId).then((signed) => {
          if (signed) {
            img.src = sanitizeImageSrc(signed, SAFE_FALLBACK_PET_SVG);
            img.setAttribute('data-chat-image-preview', signed);
          }
        });
      }
    });
  });

  // Video signed URL fallback on broken/expired source
  scope.querySelectorAll<HTMLVideoElement>('.chat-msg-video-player').forEach((videoEl) => {
    videoEl.addEventListener('error', () => {
      if (videoEl.dataset.refreshedUrl === '1') return;
      videoEl.dataset.refreshedUrl = '1';
      const msgId = videoEl.getAttribute('data-chat-video-msg-id');
      if (msgId) {
        void state.ensureMessageMediaUrl(conv.id, msgId).then((signed) => {
          const safe = signed ? sanitizeVideoSrc(signed) : '';
          if (safe) {
            videoEl.src = safe;
          }
        });
      }
    });
  });

  // Reaction pill click -> toggle reaction
  scope.querySelectorAll<HTMLButtonElement>('[data-react-emoji]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const msgId = btn.getAttribute('data-react-msg-id');
      const emoji = btn.getAttribute('data-react-emoji');
      if (msgId && emoji) {
        void state.toggleMessageReaction(conv.id, msgId, emoji);
      }
    });
  });

  // Retry failed message
  scope.querySelectorAll<HTMLButtonElement>('.chat-retry-msg-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const msgId = btn.getAttribute('data-retry-msg-id');
      if (msgId) {
        void state.retryFailedMessage(conv.id, msgId);
      }
    });
  });

  // Jump to quoted message
  scope.querySelectorAll<HTMLButtonElement>('.chat-reply-quote-jump').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetId = btn.getAttribute('data-jump-reply-id');
      if (!targetId) return;
      const targetRow = document.querySelector<HTMLElement>(`#chat-messages-list [data-msg-id="${targetId}"]`);
      if (targetRow) {
        targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetRow.classList.add('meow-chat-search-hit');
        window.setTimeout(() => targetRow.classList.remove('meow-chat-search-hit'), 1400);
      }
    });
  });

  // Helper: activate Reply composer bar for a given message (shared by menu & swipe-to-reply)
  const activateReplyForMessage = (targetMsg: ChatMessage) => {
    if (isRecordingAudio || targetMsg.senderId === 'system' || targetMsg.deletedAt) return;
    activeReplyTarget = {
      messageId: targetMsg.id,
      senderName: targetMsg.isFromUser ? 'أنت' : conv.otherUserName,
      text: getMessagePreviewSnippet(targetMsg),
      type: targetMsg.type || 'text',
    };
    editingMessageState = null;
    updateEditMessageBarInPlace(conv);
    updateReplyPreviewBarInPlace();
    document.getElementById('chat-message-input')?.focus();
  };

  // Helper: open WhatsApp-style Reply / Copy / Edit / Delete / Report options menu for a message
  const triggerMenuForMessageId = (msgId: string, anchorX?: number, anchorY?: number) => {
    if (isRecordingAudio) return;
    const targetMsg = conv.messages.find((m) => m.id === msgId);
    if (!targetMsg || targetMsg.senderId === 'system' || targetMsg.deletedAt) return;
    const canReply = true;
    const canCopy = Boolean(targetMsg.text?.trim());
    const canEdit = canEditChatMessage(targetMsg);
    const canDelete = Boolean(targetMsg.isFromUser);
    const canReport = !targetMsg.isFromUser && targetMsg.senderId !== 'system' && !targetMsg.deletedAt;

    const row = scope.querySelector<HTMLElement>(`#chat-messages-list > [data-msg-id="${msgId}"]`);
    const rect = row?.getBoundingClientRect();
    const x =
      anchorX ??
      (rect
        ? targetMsg.isFromUser
          ? rect.right - 90
          : rect.left + 90
        : 180);
    const y = anchorY ?? (rect ? rect.top + Math.min(rect.height / 2, 36) : 220);

    openMessageContextMenu(conv, {
      msgId: targetMsg.id,
      canReply,
      canEdit,
      canCopy,
      canDelete,
      canReport,
      x,
      y,
    });
  };

  // Long-press, contextmenu, keyboard, and multi-select toggle on each non-deleted message row
  scope.querySelectorAll<HTMLElement>('#chat-messages-list > [data-msg-id]').forEach((row) => {
    const msgId = row.getAttribute('data-msg-id');
    if (!msgId) return;
    const targetMsg = conv.messages.find((m) => m.id === msgId);
    if (!targetMsg || targetMsg.senderId === 'system' || targetMsg.deletedAt) return;
    const bubbleEl = row.querySelector<HTMLElement>('.chat-msg-bubble');

    const enterOrToggleFromAnchor = (anchorEl: HTMLElement, x?: number, y?: number) => {
      if (isRecordingAudio) return;
      const rect = anchorEl.getBoundingClientRect();
      const ax = x ?? rect.left + rect.width / 2;
      const ay = y ?? rect.top;
      if (selectedMessageIds.size > 0) {
        toggleMessageInSelection(conv, msgId, ax, ay);
      } else {
        selectSingleMessageWithReactions(conv, msgId, ax, ay);
      }
    };

    if (bubbleEl) {
      attachLongPress(
        bubbleEl,
        () => {
          bubbleEl.dataset.lpConsumed = '1';
          window.setTimeout(() => {
            delete bubbleEl.dataset.lpConsumed;
          }, 420);
          enterOrToggleFromAnchor(bubbleEl);
        },
        { delayMs: 420, moveTolerance: 10 }
      );

      bubbleEl.addEventListener('click', (e) => {
        if (bubbleEl.dataset.lpConsumed === '1') {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, a, video, audio, input, textarea, .chat-att-action-btn, .play-audio-msg-btn, .chat-reply-quote-jump, .chat-retry-msg-btn, .chat-reaction-chip')) {
          return;
        }
        if (selectedMessageIds.size > 0) {
          e.preventDefault();
          e.stopPropagation();
          toggleMessageInSelection(conv, msgId);
        }
      });

      bubbleEl.addEventListener('contextmenu', (e) => {
        if (isRecordingAudio) return;
        e.preventDefault();
        e.stopPropagation();
        enterOrToggleFromAnchor(bubbleEl, e.clientX, e.clientY);
      });

      bubbleEl.addEventListener('keydown', (e) => {
        if ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu') {
          e.preventDefault();
          enterOrToggleFromAnchor(bubbleEl);
        }
      });
    }
  });

  // Reaction chip clicks directly toggle that reaction
  scope.querySelectorAll<HTMLButtonElement>('.chat-reaction-chip').forEach((chip) => {
    chip.addEventListener('click', (e) => {
      e.stopPropagation();
      const msgId = chip.getAttribute('data-reaction-msg-id');
      const emoji = chip.getAttribute('data-reaction-emoji');
      if (!msgId || !emoji || conv.isFrozen) return;
      if (emoji === '🧡') triggerLiquidHeart(chip);
      else triggerToggleSquash(chip);
      void state.toggleMessageReaction(conv.id, msgId, emoji);
    });
  });

  // Long-press on message rows opens the context menu (WhatsApp-style)
  scope.querySelectorAll<HTMLElement>('#chat-messages-list > [data-msg-id]').forEach((row) => {
    const msgId = row.getAttribute('data-msg-id');
    if (!msgId) return;
    const targetMsg = conv.messages.find((m) => m.id === msgId);
    if (!targetMsg || targetMsg.senderId === 'system' || targetMsg.deletedAt) return;

    attachContextMenu(row, () => {
      const btn = row.querySelector<HTMLButtonElement>('.chat-msg-menu-trigger');
      if (btn) {
        const rect = btn.getBoundingClientRect();
        triggerMenuForMessageId(msgId, rect.left + rect.width / 2, rect.bottom + 4);
      } else {
        triggerMenuForMessageId(msgId);
      }
    });
  });

  // WhatsApp-style RTL Swipe-to-Reply (pull right: dx > 0) for text, image, video, audio, and file messages
  const SWIPE_LOCK_DX = 14;
  const SWIPE_VERTICAL_CANCEL_DY = 12;
  const SWIPE_REPLY_THRESHOLD_PX = 52;
  const SWIPE_MAX_DRAG_PX = 68;
  const SWIPE_INTERACTIVE_SELECTOR =
    'button, a, video, audio, input, textarea, select, .chat-att-action-btn, .play-audio-msg-btn, .chat-reply-quote-jump, .chat-retry-msg-btn, .chat-reaction-chip';

  scope.querySelectorAll<HTMLElement>('#chat-messages-list > [data-msg-id]').forEach((row) => {
    const msgId = row.getAttribute('data-msg-id');
    if (!msgId) return;
    const targetMsg = conv.messages.find((m) => m.id === msgId);
    if (!targetMsg || targetMsg.senderId === 'system' || targetMsg.deletedAt) return;

    const bubbleWrap =
      row.querySelector<HTMLElement>(':scope > div') ||
      row.querySelector<HTMLElement>('.chat-msg-bubble');
    if (!bubbleWrap) return;

    let startX = 0;
    let startY = 0;
    let currentDx = 0;
    let tracking = false;
    let axisLocked: 'none' | 'horizontal' | 'vertical' = 'none';
    let thresholdReached = false;
    let indicatorEl: HTMLElement | null = null;

    const removeIndicator = () => {
      if (indicatorEl) {
        indicatorEl.remove();
        indicatorEl = null;
      }
    };

    const resetSwipeVisual = (animate: boolean) => {
      if (animate) {
        bubbleWrap.style.transition = 'transform 180ms ease-out';
        window.setTimeout(() => {
          if (axisLocked === 'none') {
            bubbleWrap.style.transition = '';
          }
        }, 200);
      } else {
        bubbleWrap.style.transition = '';
      }
      bubbleWrap.style.transform = '';
      removeIndicator();
    };

    const triggerLightHaptic = () => {
      try {
        const cap = (
          globalThis as unknown as {
            Capacitor?: {
              Plugins?: {
                Haptics?: { impact?: (opts: { style: string }) => Promise<void> | void };
              };
            };
          }
        ).Capacitor;
        void cap?.Plugins?.Haptics?.impact?.({ style: 'LIGHT' });
      } catch {
        // Optional haptic feedback; ignore when unavailable
      }
    };

    row.addEventListener(
      'touchstart',
      (e: TouchEvent) => {
        if (isRecordingAudio || conv.isFrozen || e.touches.length !== 1) {
          tracking = false;
          axisLocked = 'none';
          return;
        }
        const target = e.target as HTMLElement | null;
        if (target?.closest(SWIPE_INTERACTIVE_SELECTOR)) {
          tracking = false;
          axisLocked = 'none';
          return;
        }
        const touch = e.touches[0];
        startX = touch.clientX;
        startY = touch.clientY;
        currentDx = 0;
        tracking = true;
        axisLocked = 'none';
        thresholdReached = false;
        bubbleWrap.style.transition = '';
      },
      { passive: true }
    );

    row.addEventListener(
      'touchmove',
      (e: TouchEvent) => {
        if (!tracking || isRecordingAudio || e.touches.length !== 1) {
          if (tracking) {
            tracking = false;
            axisLocked = 'none';
            resetSwipeVisual(true);
          }
          return;
        }
        const touch = e.touches[0];
        const dx = touch.clientX - startX;
        const dy = touch.clientY - startY;

        if (axisLocked === 'none') {
          if (Math.abs(dy) > SWIPE_VERTICAL_CANCEL_DY && Math.abs(dy) >= Math.abs(dx)) {
            axisLocked = 'vertical';
            tracking = false;
            return;
          }
          if (dx < -SWIPE_LOCK_DX) {
            // RTL WhatsApp swipe-to-reply pulls right (dx > 0); ignore left swipes
            axisLocked = 'vertical';
            tracking = false;
            return;
          }
          if (dx > SWIPE_LOCK_DX && dx > Math.abs(dy) * 1.5) {
            axisLocked = 'horizontal';
            row.classList.add('relative');
            if (!indicatorEl) {
              indicatorEl = document.createElement('span');
              indicatorEl.className =
                'chat-swipe-reply-indicator pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 w-7 h-7 rounded-full bg-brand-orange/15 text-brand-orange flex items-center justify-center text-xs transition-opacity';
              indicatorEl.setAttribute('aria-hidden', 'true');
              indicatorEl.innerHTML = '<i class="fa-solid fa-reply"></i>';
              row.appendChild(indicatorEl);
            }
          } else {
            return;
          }
        }

        if (axisLocked !== 'horizontal') return;
        const clamped = Math.max(0, Math.min(SWIPE_MAX_DRAG_PX, dx));
        const velTilt = getActiveMotionTier() === 'full'
          ? Math.max(-2, Math.min(2, ((clamped - currentDx) * 0.25)))
          : 0;
        currentDx = clamped;
        bubbleWrap.classList.add('meow-velocity-tilt');
        bubbleWrap.style.transform = `translate3d(${clamped}px, 0, 0)${velTilt ? ` rotate(${velTilt.toFixed(1)}deg)` : ''}`;
        if (indicatorEl) {
          const progress = Math.min(1, clamped / SWIPE_REPLY_THRESHOLD_PX);
          indicatorEl.style.opacity = String(progress.toFixed(2));
          indicatorEl.style.transform = `translateY(-50%) scale(${(0.75 + 0.25 * progress).toFixed(2)})`;
        }
        if (clamped >= SWIPE_REPLY_THRESHOLD_PX && !thresholdReached) {
          thresholdReached = true;
          triggerLightHaptic();
        } else if (clamped < SWIPE_REPLY_THRESHOLD_PX && thresholdReached) {
          thresholdReached = false;
        }
      },
      { passive: true }
    );

    const finishSwipe = () => {
      if (!tracking && axisLocked !== 'horizontal') return;
      const shouldReply = axisLocked === 'horizontal' && currentDx >= SWIPE_REPLY_THRESHOLD_PX;
      tracking = false;
      axisLocked = 'none';
      currentDx = 0;
      thresholdReached = false;
      resetSwipeVisual(true);
      if (shouldReply && !isRecordingAudio && !conv.isFrozen) {
        dismissMessageContextMenu();
        activateReplyForMessage(targetMsg);
      }
    };

    row.addEventListener('touchend', finishSwipe, { passive: true });
    row.addEventListener('touchcancel', () => {
      tracking = false;
      axisLocked = 'none';
      currentDx = 0;
      thresholdReached = false;
      resetSwipeVisual(true);
    }, { passive: true });
  });
}

function renderMessageReactionsHtml(msg: ChatMessage, isUser: boolean): string {
  if (!msg.reactions || msg.reactions.length === 0) return '';

  // Group reactions by emoji
  const grouped = new Map<string, { count: number; users: string[] }>();
  for (const r of msg.reactions) {
    const existing = grouped.get(r.emoji);
    if (existing) {
      existing.count++;
      existing.users.push(r.userName || 'Meow');
    } else {
      grouped.set(r.emoji, { count: 1, users: [r.userName || 'Meow'] });
    }
  }

  const reactionPills = Array.from(grouped.entries())
    .map(([emoji, data]) => {
      const title = data.users.join('، ');
      const isOwn = msg.reactions?.some(
        (r) => r.emoji === emoji && r.userId === (state.getSupabaseAuthUserId() || state.getUser().id)
      );
      return `
        <button
          type="button"
          class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-xs border transition cursor-pointer ${
            isOwn
              ? 'bg-brand-orange/15 border-brand-orange text-brand-orange'
              : 'bg-white dark:bg-[#1E1713] border-brand-peachBorder dark:border-warm-darkBorder text-brand-dark dark:text-white'
          }"
          data-react-emoji="${escapeAttr(emoji)}"
          data-react-msg-id="${escapeAttr(msg.id)}"
          title="${escapeAttr(title)}"
        >
          <span>${emoji}</span>
          ${data.count > 1 ? `<span class="text-[10px] font-bold">${data.count}</span>` : ''}
        </button>
      `;
    })
    .join('');

  return `
    <div class="flex flex-wrap gap-1 mt-1 ${isUser ? 'justify-end' : 'justify-start'}" data-msg-reactions="${escapeAttr(msg.id)}">
      ${reactionPills}
    </div>
  `;
}

function renderMessageContextMenuHtml(): string {
  if (!contextMenuState) return '';
  const { canReply, canEdit, canCopy, canDelete, canReport, confirmDelete, x, y } = contextMenuState;
  const menuW = 172;
  const actionCount =
    (canReply ? 1 : 0) + (canEdit ? 1 : 0) + (canCopy ? 1 : 0) + (canDelete ? 1 : 0) + (canReport ? 1 : 0);
  const menuH = confirmDelete ? 94 : Math.max(52, actionCount * 42 + 12);
  const vw = typeof window !== 'undefined' ? window.innerWidth || 420 : 420;
  const vh = typeof window !== 'undefined' ? window.innerHeight || 760 : 760;
  const clampedLeft = Math.max(12, Math.min(x - menuW / 2, vw - menuW - 12));
  const clampedTop = Math.max(64, Math.min(y - 12, vh - menuH - 72));

  return `
    <div id="chat-msg-context-backdrop" class="fixed inset-0 z-[85] bg-black/15"></div>
    <div
      id="chat-msg-context-menu"
      role="menu"
      dir="rtl"
      style="left:${Math.round(clampedLeft)}px;top:${Math.round(clampedTop)}px;width:${menuW}px;"
      class="fixed z-[86] rounded-2xl bg-white/98 dark:bg-[#27201B]/98 border border-brand-peachBorder dark:border-warm-darkBorder shadow-xl p-1.5 flex flex-col gap-0.5 animate-fade-in meow-motion-origin-menu"
    >
      ${
        !confirmDelete
          ? `
            <div class="flex items-center justify-center gap-1 px-1 py-1.5 mb-0.5" data-context-reactions>
              <button type="button" data-context-action="react" data-emoji="😂" class="w-8 h-8 rounded-full hover:bg-brand-orange/10 text-lg flex items-center justify-center transition cursor-pointer active:scale-95">😂</button>
              <button type="button" data-context-action="react" data-emoji="🧡" class="w-8 h-8 rounded-full hover:bg-brand-orange/10 text-lg flex items-center justify-center transition cursor-pointer active:scale-95 meow-motion-liquid-heart">🧡</button>
              <button type="button" data-context-action="react" data-emoji="😹" class="w-8 h-8 rounded-full hover:bg-brand-orange/10 text-lg flex items-center justify-center transition cursor-pointer active:scale-95">😹</button>
              <button type="button" data-context-action="react" data-emoji="😿" class="w-8 h-8 rounded-full hover:bg-brand-orange/10 text-lg flex items-center justify-center transition cursor-pointer active:scale-95">😿</button>
              <button type="button" data-context-action="react" data-emoji="🙀" class="w-8 h-8 rounded-full hover:bg-brand-orange/10 text-lg flex items-center justify-center transition cursor-pointer active:scale-95">🙀</button>
              <button type="button" data-context-action="react-more" class="w-8 h-8 rounded-full bg-black/5 dark:bg-white/10 text-brand-dark dark:text-white text-xs flex items-center justify-center transition cursor-pointer active:scale-95 hover:bg-brand-orange/10">
                <i class="fa-solid fa-plus text-brand-orange text-xs"></i>
              </button>
            </div>
            <div class="h-px bg-brand-peachBorder/60 dark:bg-warm-darkBorder mx-2 my-0.5"></div>
          `
          : ''
      }
      ${
        confirmDelete
          ? `
            <p class="text-[11px] font-black text-red-600 dark:text-red-400 px-2.5 pt-1 pb-0.5 m-0 font-baloo text-center">
              تأكيد حذف الرسالة؟
            </p>
            <div class="grid grid-cols-2 gap-1">
              <button
                type="button"
                data-context-action="confirm-delete"
                class="h-9 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-black transition cursor-pointer font-baloo"
              >
                حذف
              </button>
              <button
                type="button"
                data-context-action="cancel-delete"
                class="h-9 rounded-xl bg-black/5 dark:bg-white/10 text-brand-dark dark:text-white text-xs font-black transition cursor-pointer font-baloo"
              >
                إلغاء
              </button>
            </div>
          `
          : `
            ${
              canReply
                ? `
                  <button
                    type="button"
                    data-context-action="reply"
                    class="w-full h-9 px-3 rounded-xl hover:bg-brand-orange/10 text-brand-dark dark:text-white text-xs font-black flex items-center justify-between transition cursor-pointer font-baloo"
                  >
                    <span>رد</span>
                    <i class="fa-solid fa-reply text-brand-orange text-xs"></i>
                  </button>
                `
                : ''
            }
            ${
              canCopy
                ? `
                  <button
                    type="button"
                    data-context-action="copy"
                    class="w-full h-9 px-3 rounded-xl hover:bg-brand-orange/10 text-brand-dark dark:text-white text-xs font-black flex items-center justify-between transition cursor-pointer font-baloo"
                  >
                    <span>نسخ</span>
                    <i class="fa-regular fa-copy text-brand-orange text-xs"></i>
                  </button>
                `
                : ''
            }
            ${
              canEdit
                ? `
                  <button
                    type="button"
                    data-context-action="edit"
                    class="w-full h-9 px-3 rounded-xl hover:bg-brand-orange/10 text-brand-dark dark:text-white text-xs font-black flex items-center justify-between transition cursor-pointer font-baloo"
                  >
                    <span>تعديل</span>
                    <i class="fa-solid fa-pen text-brand-orange text-xs"></i>
                  </button>
                `
                : ''
            }
            ${
              canDelete
                ? `
                  <button
                    type="button"
                    data-context-action="delete"
                    class="w-full h-9 px-3 rounded-xl hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 text-xs font-black flex items-center justify-between transition cursor-pointer font-baloo"
                  >
                    <span>حذف</span>
                    <i class="fa-solid fa-trash-can text-xs"></i>
                  </button>
                `
                : ''
            }
            ${
              canReport
                ? `
                  <button
                    type="button"
                    data-context-action="report"
                    class="w-full h-9 px-3 rounded-xl hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-xs font-black flex items-center justify-between transition cursor-pointer font-baloo"
                  >
                    <span>إبلاغ</span>
                    <i class="fa-solid fa-flag text-xs"></i>
                  </button>
                `
                : ''
            }
          `
      }
    </div>
  `;
}

function enterSelectionMode(firstMsgId: string | undefined) {
  selectionModeActive = true;
  selectedMessageIds.clear();
  if (firstMsgId) selectedMessageIds.add(firstMsgId);
  refreshChatRoomInPlace();
}

function exitSelectionMode() {
  selectionModeActive = false;
  selectedMessageIds.clear();
  refreshChatRoomInPlace();
}

function toggleMessageSelection(msgId: string) {
  if (selectedMessageIds.has(msgId)) {
    selectedMessageIds.delete(msgId);
  } else {
    selectedMessageIds.add(msgId);
  }
  if (selectedMessageIds.size === 0) {
    exitSelectionMode();
  } else {
    refreshChatRoomInPlace();
  }
}

function refreshChatRoomInPlace() {
  const conv = state.getActiveConversation();
  if (!conv) return;
  const listEl = document.getElementById('chat-messages-list');
  if (listEl) {
    const pinnedPrivacyMsg = getPinnedPrivacySystemMessage(conv);
    listEl.innerHTML = renderChatMessagesListHtml(conv, pinnedPrivacyMsg && pinnedPrivacyMsg.id);
    attachChatMessagesEvents(listEl, conv);
  }
  // Update selection count in header
  if (selectionModeActive) {
    const headerCount = document.querySelector<HTMLElement>('#active-chat-room header span');
    if (headerCount) {
      headerCount.textContent = selectedMessageIds.size + ' محدد';
    }
    const actionBarCount = document.querySelector<HTMLElement>('#chat-selection-action-bar span');
    if (actionBarCount) {
      actionBarCount.textContent = selectedMessageIds.size + ' محدد';
    }
  }
}

function dismissMessageContextMenu(): void {
  if (!contextMenuState) return;
  contextMenuState = null;
  if (activeContextMenuKeyHandler && typeof document !== 'undefined') {
    document.removeEventListener('keydown', activeContextMenuKeyHandler);
    activeContextMenuKeyHandler = null;
  }
  const slot = document.getElementById('chat-msg-context-slot');
  if (slot) slot.innerHTML = '';
}

function openEmojiPicker(conv: Conversation, msgId: string): void {
  const emojis = [
    '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃',
    '😉', '😊', '😇', '🥰', '😍', '🤩', '😘', '😗', '😚', '😙',
    '😋', '😛', '😜', '🤪', '😝', '🤑', '🤗', '🤭', '🤫', '🤔',
    '🤐', '🤨', '😐', '😑', '😶', '😏', '😒', '🙄', '😬', '🤥',
    '😌', '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕', '🤢', '🤮',
    '🤧', '🥵', '🥶', '🥴', '😵', '🤯', '🤠', '🥳', '😎', '🤓',
    '🧐', '😕', '😟', '🙁', '☹️', '😮', '😯', '😲', '😳', '🥺',
    '😦', '😧', '😨', '😰', '😥', '😢', '😭', '😱', '😖', '😣',
    '😞', '😓', '😩', '😫', '😤', '😡', '😠', '🤬', '😈', '👿',
    '💀', '☠️', '💩', '🤡', '👹', '👺', '👻', '👽', '👾', '🤖',
    '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔',
    '❣️', '💕', '💞', '💓', '💗', '💖', '💘', '💝', '💟', '☮️',
    '✝️', '☪️', '🕉️', '☸️', '✡️', '🔯', '🕎', '☯️', '☦️', '🛐',
    '⛎', '♈', '♉', '♊', '♋', '♌', '♍', '♎', '♏', '♐',
    '♑', '♒', '♓', '🆔', '⚛️', '🉑', '☢️', '☣️',
  ];

  // Remove duplicates
  const uniqueEmojis = [...new Set(emojis)].slice(0, 100);

  const overlay = document.createElement('div');
  overlay.id = 'chat-emoji-picker-overlay';
  overlay.className = 'fixed inset-0 z-[95] bg-black/40 flex items-end justify-center animate-fade-in';
  overlay.innerHTML = `
    <div class="bg-white dark:bg-[#27201B] w-full max-w-md rounded-t-[30px] border-t-2 border-x-2 border-brand-peachBorder dark:border-warm-darkBorder p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl max-h-[50dvh] overflow-y-auto" dir="rtl">
      <div class="w-10 h-1 rounded-full bg-brand-peachBorder/80 dark:bg-warm-darkBorder mx-auto mb-3"></div>
      <div class="grid grid-cols-8 gap-2 text-2xl">
        ${uniqueEmojis.map((e) => `<button type="button" data-emoji="${escapeAttr(e)}" class="w-9 h-9 rounded-xl hover:bg-brand-orange/10 flex items-center justify-center transition cursor-pointer active:scale-95">${e}</button>`).join('')}
      </div>
    </div>
  `;

  // Close on backdrop click
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      overlay.remove();
    }
  });

  // Handle emoji selection
  overlay.querySelectorAll<HTMLButtonElement>('button[data-emoji]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const emoji = btn.getAttribute('data-emoji');
      if (emoji && msgId) {
        void state.toggleMessageReaction(conv.id, msgId, emoji);
      }
      overlay.remove();
    });
  });

  document.body.appendChild(overlay);
}

function openMessageContextMenu(
  conv: Conversation,
  opts: {
    msgId: string;
    canReply: boolean;
    canEdit: boolean;
    canCopy: boolean;
    canDelete: boolean;
    canReport: boolean;
    x: number;
    y: number;
  }
): void {
  contextMenuState = {
    ...opts,
    confirmDelete: false,
  };
  updateMessageContextMenuInPlace(conv);
}

function updateMessageContextMenuInPlace(conv: Conversation): void {
  const slot = document.getElementById('chat-msg-context-slot');
  if (!slot) return;
  slot.innerHTML = renderMessageContextMenuHtml();

  if (activeContextMenuKeyHandler && typeof document !== 'undefined') {
    document.removeEventListener('keydown', activeContextMenuKeyHandler);
    activeContextMenuKeyHandler = null;
  }

  if (!contextMenuState) return;

  activeContextMenuKeyHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      dismissMessageContextMenu();
    }
  };
  document.addEventListener('keydown', activeContextMenuKeyHandler);

  document.getElementById('chat-msg-context-backdrop')?.addEventListener('click', () => {
    dismissMessageContextMenu();
  });

  const menuEl = document.getElementById('chat-msg-context-menu');
  menuEl?.querySelectorAll<HTMLButtonElement>('[data-context-action]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const action = btn.getAttribute('data-context-action');
      const currentState = contextMenuState;
      if (!currentState) return;
      const targetMsg = conv.messages.find((m) => m.id === currentState.msgId);

      if (action === 'reply') {
        dismissMessageContextMenu();
        if (!targetMsg || targetMsg.senderId === 'system' || targetMsg.deletedAt) return;
        activeReplyTarget = {
          messageId: targetMsg.id,
          senderName: targetMsg.isFromUser ? 'أنت' : conv.otherUserName,
          text: getMessagePreviewSnippet(targetMsg),
          type: targetMsg.type || 'text',
        };
        editingMessageState = null;
        updateEditMessageBarInPlace(conv);
        updateReplyPreviewBarInPlace();
        document.getElementById('chat-message-input')?.focus();
      } else if (action === 'edit') {
        dismissMessageContextMenu();
        if (!canEditChatMessage(targetMsg) || !targetMsg) return;
        editingMessageState = {
          msgId: targetMsg.id,
          text: targetMsg.text || '',
        };
        activeReplyTarget = null;
        updateReplyPreviewBarInPlace();
        updateEditMessageBarInPlace(conv);
        const editInput = document.getElementById('chat-edit-input') as HTMLInputElement | null;
        if (editInput) {
          editInput.focus();
          const len = editInput.value.length;
          try {
            editInput.setSelectionRange(len, len);
          } catch {
            // Ignore selection range errors
          }
        }
      } else if (action === 'copy') {
        const text = targetMsg?.text?.trim() || '';
        if (text) copyTextToClipboard(text);
        dismissMessageContextMenu();
      } else if (action === 'delete') {
        if (!targetMsg || !targetMsg.isFromUser || targetMsg.senderId === 'system' || targetMsg.deletedAt) {
          dismissMessageContextMenu();
          return;
        }
        contextMenuState = { ...currentState, confirmDelete: true };
        updateMessageContextMenuInPlace(conv);
      } else if (action === 'cancel-delete') {
        dismissMessageContextMenu();
      } else if (action === 'confirm-delete') {
        const msgId = currentState.msgId;
        dismissMessageContextMenu();
        if (targetMsg && targetMsg.isFromUser && targetMsg.senderId !== 'system' && !targetMsg.deletedAt) {
          void state.softDeleteMessage(conv.id, msgId);
        }
      } else if (action === 'report') {
        dismissMessageContextMenu();
        if (targetMsg && !targetMsg.isFromUser && targetMsg.senderId !== 'system' && !targetMsg.deletedAt) {
          state.setPendingReportTarget({
            targetUserId: conv.otherUserId,
            targetUserName: conv.otherUserName,
            targetUserAvatar: conv.otherUserAvatar || undefined,
            targetType: 'message',
            petId: conv.petId || undefined,
            petName: conv.petName || undefined,
            conversationId: conv.id,
            reportedMessageId: targetMsg.id,
          });
        }
      } else if (action === 'react') {
        const emoji = btn.getAttribute('data-emoji');
        dismissMessageContextMenu();
        if (emoji && targetMsg && !targetMsg.deletedAt) {
          void state.toggleMessageReaction(conv.id, targetMsg.id, emoji);
        }
      } else if (action === 'react-more') {
        const msgId = currentState.msgId;
        dismissMessageContextMenu();
        // Open a simple emoji picker overlay
        openEmojiPicker(conv, msgId);
      }
    });
  });
}

function attachMediaPickerSheetEvents(): void {
  const sheet = document.getElementById('chat-media-picker-sheet');
  const closeBtn = document.getElementById('close-media-picker-sheet-btn');
  const visualBtn = document.getElementById('pick-visual-media-btn');
  const generalBtn = document.getElementById('pick-general-files-btn');
  const visualPicker = document.getElementById('chat-visual-picker') as HTMLInputElement | null;
  const filePicker = document.getElementById('chat-file-picker') as HTMLInputElement | null;

  const closeSheet = () => {
    isMediaPickerSheetOpen = false;
    updateMediaPickerSheetSlotInPlace();
  };

  closeBtn?.addEventListener('click', closeSheet);
  sheet?.addEventListener('click', (e) => {
    if (e.target === sheet) closeSheet();
  });

  visualBtn?.addEventListener('click', () => {
    isMediaPickerSheetOpen = false;
    updateMediaPickerSheetSlotInPlace();
    visualPicker?.click();
  });

  generalBtn?.addEventListener('click', () => {
    isMediaPickerSheetOpen = false;
    updateMediaPickerSheetSlotInPlace();
    filePicker?.click();
  });
}

function attachMediaPreviewModalEvents(): void {
  const previewModal = document.getElementById('chat-media-preview-modal');
  const cancelMediaBtn = document.getElementById('cancel-chat-media-preview-btn');
  const cancelMediaSecondaryBtn = document.getElementById('cancel-chat-media-secondary-btn');
  const confirmSendMediaBtn = document.getElementById('confirm-send-chat-media-btn');
  const mediaCaptionInput = document.getElementById('chat-media-caption-input') as HTMLInputElement | null;
  const filePicker = document.getElementById('chat-file-picker') as HTMLInputElement | null;
  const visualPicker = document.getElementById('chat-visual-picker') as HTMLInputElement | null;

  const dismissPendingMedia = () => {
    if (isQueueSending) {
      activeUploadAbortController?.abort();
      return;
    }
    clearPendingAttachmentQueue();
    if (filePicker) filePicker.value = '';
    if (visualPicker) visualPicker.value = '';
    updateMediaPreviewSlotInPlace();
  };

  mediaCaptionInput?.addEventListener('input', () => {
    const active = pendingAttachmentQueue[activePendingAttachmentIndex];
    if (active) active.caption = mediaCaptionInput.value;
  });

  previewModal?.querySelectorAll<HTMLButtonElement>('[data-preview-queue-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-preview-queue-idx'));
      if (Number.isInteger(idx) && idx >= 0 && idx < pendingAttachmentQueue.length) {
        activePendingAttachmentIndex = idx;
        updateMediaPreviewSlotInPlace();
      }
    });
  });

  previewModal?.querySelectorAll<HTMLButtonElement>('[data-remove-queue-idx]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isQueueSending) return;
      const idx = Number(btn.getAttribute('data-remove-queue-idx'));
      if (!Number.isInteger(idx) || idx < 0 || idx >= pendingAttachmentQueue.length) return;
      const [removed] = pendingAttachmentQueue.splice(idx, 1);
      revokePreviewBlobUrl(removed?.fileUrl);
      if (activePendingAttachmentIndex >= pendingAttachmentQueue.length) {
        activePendingAttachmentIndex = Math.max(0, pendingAttachmentQueue.length - 1);
      }
      updateMediaPreviewSlotInPlace();
    });
  });

  cancelMediaBtn?.addEventListener('click', dismissPendingMedia);
  cancelMediaSecondaryBtn?.addEventListener('click', dismissPendingMedia);
  previewModal?.addEventListener('click', (e) => {
    if (e.target === previewModal && !isQueueSending) {
      dismissPendingMedia();
    }
  });

  if (confirmSendMediaBtn) {
    const sendPendingQueue = async () => {
      if (pendingAttachmentQueue.length === 0 || isQueueSending) return;
      const conv = state.getActiveConversation();
      if (!conv) return;

      const activeNow = pendingAttachmentQueue[activePendingAttachmentIndex];
      if (activeNow && mediaCaptionInput) {
        activeNow.caption = mediaCaptionInput.value;
      }

      isQueueSending = true;
      let anySucceeded = false;
      let anyFailed = false;

      try {
        for (let i = 0; i < pendingAttachmentQueue.length; i++) {
          const item = pendingAttachmentQueue[i];
          if (item.status === 'sent') continue;

          activePendingAttachmentIndex = i;
          item.status = 'uploading';
          item.progress = 3;
          item.errorMessage = undefined;
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          activeUploadAbortController = controller;
          updateMediaPreviewSlotInPlace();

          const caption = (item.caption || '').trim();
          const onProgress = (pct: number) => {
            item.progress = Math.max(0, Math.min(100, Math.round(pct)));
            patchUploadProgressInPlace(item);
          };

          let res: { success: boolean; errorMessage?: string };
          if (item.type === 'image' && item.pendingFile) {
            res = await state.sendChatImageAttachmentAsync({
              conversationId: conv.id,
              file: item.pendingFile,
              caption,
              replyTo: i === 0 ? (activeReplyTarget ?? undefined) : undefined,
              onProgress,
              signal: controller?.signal,
            });
          } else if (item.pendingFile) {
            res = await state.sendChatFileAttachmentAsync({
              conversationId: conv.id,
              file: item.pendingFile,
              kind: item.type === 'video' ? 'video' : item.type === 'audio' ? 'audio' : 'file',
              caption,
              replyTo: i === 0 ? (activeReplyTarget ?? undefined) : undefined,
              onProgress,
              signal: controller?.signal,
            });
          } else {
            state.sendMessage(
              {
                type: item.type,
                fileUrl: item.fileUrl,
                fileName: item.fileName,
                fileSize: item.fileSize,
                text: caption || undefined,
              },
              i === 0 ? (activeReplyTarget ?? undefined) : undefined
            );
            res = { success: true };
          }

          activeUploadAbortController = null;

          if (!res.success) {
            item.status = 'failed';
            item.errorMessage = res.errorMessage || 'ماقدرناش نرفع ونبعت المرفق، جرب تاني.';
            anyFailed = true;
            if (controller?.signal.aborted) {
              break;
            }
          } else {
            item.status = 'sent';
            item.progress = 100;
            item.errorMessage = undefined;
            anySucceeded = true;
          }
        }
      } finally {
        activeUploadAbortController = null;
        isQueueSending = false;
      }

      if (anySucceeded) {
        activeReplyTarget = null;
        justSentMessageFlag = true;
        updateReplyPreviewBarInPlace();
        setTimeout(() => scrollChatToBottom(), 60);
      }

      const remaining = pendingAttachmentQueue.filter((i) => i.status !== 'sent');
      if (remaining.length === 0 && !anyFailed) {
        clearPendingAttachmentQueue();
        if (filePicker) filePicker.value = '';
        if (visualPicker) visualPicker.value = '';
      } else {
        const firstFailedIdx = pendingAttachmentQueue.findIndex((i) => i.status === 'failed');
        if (firstFailedIdx >= 0) {
          activePendingAttachmentIndex = firstFailedIdx;
        }
      }
      updateMediaPreviewSlotInPlace();
    };

    confirmSendMediaBtn.addEventListener('click', () => {
      void sendPendingQueue();
    });
    mediaCaptionInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void sendPendingQueue();
      }
    });
  }
}

function attachImageLightboxEvents(): void {
  const lightbox = document.getElementById('chat-image-lightbox');
  const closeLightboxBtn = document.getElementById('close-chat-image-lightbox-btn');
  const downloadBtn = document.getElementById('chat-lightbox-download-btn');
  const lightboxImg = document.getElementById('chat-lightbox-img') as HTMLImageElement | null;

  const closeLightbox = () => {
    previewChatImageUrl = null;
    previewChatImageMsgId = null;
    updateImageLightboxSlotInPlace();
  };

  closeLightboxBtn?.addEventListener('click', closeLightbox);
  lightbox?.addEventListener('click', (e) => {
    if (e.target === lightbox) {
      closeLightbox();
    }
  });

  if (lightboxImg && previewChatImageMsgId) {
    const conv = state.getActiveConversation();
    const msgId = previewChatImageMsgId;
    lightboxImg.addEventListener('error', () => {
      if (!conv || lightboxImg.dataset.refreshedUrl === '1') return;
      lightboxImg.dataset.refreshedUrl = '1';
      void state.ensureMessageMediaUrl(conv.id, msgId).then((signed) => {
        if (signed) {
          previewChatImageUrl = signed;
          lightboxImg.src = sanitizeImageSrc(signed, SAFE_FALLBACK_PET_SVG);
        }
      });
    });
  }

  downloadBtn?.addEventListener('click', async () => {
    let url = previewChatImageUrl;
    if (!url) return;
    if (downloadBtn.getAttribute('data-saving') === '1') return;

    const conv = state.getActiveConversation();
    const targetMsg =
      conv && previewChatImageMsgId
        ? conv.messages.find((m) => m.id === previewChatImageMsgId)
        : undefined;
    const fileName = targetMsg?.fileName || `meow-chat-${Date.now()}.jpg`;

    downloadBtn.setAttribute('data-saving', '1');
    try {
      let result = await saveChatImageToDevice({ url, fileName });

      // Refresh expired signed URL once automatically on failure
      if (!result.success && conv && previewChatImageMsgId) {
        const refreshed = await state.ensureMessageMediaUrl(conv.id, previewChatImageMsgId);
        if (refreshed && refreshed !== url) {
          url = refreshed;
          previewChatImageUrl = refreshed;
          if (lightboxImg) {
            lightboxImg.src = sanitizeImageSrc(refreshed, SAFE_FALLBACK_PET_SVG);
          }
          result = await saveChatImageToDevice({ url: refreshed, fileName });
        }
      }

      if (result.success) {
        showMobileToast(
          result.savedToGallery
            ? 'تم حفظ الصورة في المعرض (Pictures/Meow)'
            : 'تم حفظ الصورة',
          'success'
        );
      } else {
        showMobileToast(result.errorMessage || 'تعذر حفظ الصورة على الجهاز.', 'danger');
      }
    } finally {
      downloadBtn.removeAttribute('data-saving');
    }
  });
}

function attachStickersDrawerInnerEvents(): void {
  const stickersBtn = document.getElementById('chat-stickers-btn');
  const stickersDrawer = document.getElementById('chat-stickers-drawer');
  const closeStickersBtn = document.getElementById('close-stickers-btn');

  if (closeStickersBtn && stickersDrawer && stickersBtn) {
    const closeStickers = () => {
      isStickersOpen = false;
      stickersDrawer.classList.remove('flex');
      stickersDrawer.classList.add('hidden');
      stickersBtn.classList.remove('border-brand-orange', 'text-brand-orange', 'bg-brand-orange/15', 'shadow-soft');
      stickersBtn.classList.add('text-warm-textSec');
    };
    closeStickersBtn.addEventListener('click', closeStickers);

    attachSheetDragToDismiss(stickersDrawer, {
      handleSelector: '#chat-stickers-drag-handle',
      scrollContainerSelector: '#chat-stickers-scroll',
      onClose: closeStickers,
    });
  }
}

export function patchActiveChatRoomInPlace(): boolean {
  const conv = state.getActiveConversation();
  if (!conv) return false;
  const roomEl = document.getElementById('active-chat-room');
  if (!roomEl || roomEl.getAttribute('data-conv-id') !== conv.id) {
    return false;
  }

  const scrollContainer = document.getElementById('chat-messages-container');
  const listEl = document.getElementById('chat-messages-list');
  if (!scrollContainer || !listEl) return false;

  const prevScrollTop = scrollContainer.scrollTop;
  const prevScrollHeight = scrollContainer.scrollHeight;
  const distFromBottom =
    prevScrollHeight - prevScrollTop - scrollContainer.clientHeight;
  const anchor =
    pendingOlderScrollAnchor && pendingOlderScrollAnchor.convId === conv.id
      ? pendingOlderScrollAnchor
      : null;
  const oldestPrepended = Boolean(
    anchor && (conv.messages[0]?.id ?? null) !== anchor.prevOldestMsgId
  );
  const wasNearBottom = oldestPrepended
    ? false
    : distFromBottom <= 90 || userIsNearBottom;

  const prevMsgCount = knownConvMsgCountMap.get(conv.id) ?? conv.messages.length;
  if (
    !oldestPrepended &&
    conv.messages.length > prevMsgCount &&
    !wasNearBottom &&
    !firstUnreadMsgId
  ) {
    const newlyAdded = conv.messages.slice(prevMsgCount);
    const firstIncoming = newlyAdded.find(
      (m) => !m.isFromUser && m.senderId !== 'system'
    );
    if (firstIncoming) {
      firstUnreadMsgId = firstIncoming.id;
    }
  }
  knownConvMsgCountMap.set(conv.id, conv.messages.length);

  // Update header metadata + mute button state in-place
  const resolvedPet = state.getPetForConversation(conv);
  const isGroupConv =
    conv.adoptionType === 'group' || resolvedPet?.adoptionType === 'group';
  const groupCount =
    conv.groupCount ||
    resolvedPet?.groupCount ||
    conv.groupMembers?.length ||
    resolvedPet?.groupMembers?.length ||
    2;

  const subtitleEl = document.getElementById('chat-header-subtitle');
  if (subtitleEl) {
    subtitleEl.innerHTML = renderChatHeaderSubtitle(conv, isGroupConv, groupCount);
  }
  const mutedBadge = document.getElementById('chat-header-muted-badge');
  if (mutedBadge) {
    mutedBadge.className = `${
      conv.isMuted ? 'inline-flex' : 'hidden'
    } px-1.5 py-0.5 rounded-full bg-black/10 dark:bg-white/10 text-brand-subtleGray text-[10px] shrink-0`;
  }
  const muteBtn = document.getElementById('chat-mute-toggle-btn');
  if (muteBtn) {
    muteBtn.setAttribute('aria-label', conv.isMuted ? 'إلغاء كتم المحادثة' : 'كتم المحادثة');
    muteBtn.setAttribute('title', conv.isMuted ? 'إلغاء الكتم' : 'كتم الإشعارات');
    muteBtn.className = `w-9 h-9 rounded-full ${
      conv.isMuted
        ? 'bg-brand-orange/15 text-brand-orange'
        : 'bg-transparent hover:bg-black/5 dark:hover:bg-white/10 text-brand-dark dark:text-white'
    } flex items-center justify-center text-sm transition cursor-pointer active:scale-90`;
    muteBtn.innerHTML = `<i class="fa-solid ${conv.isMuted ? 'fa-bell-slash' : 'fa-bell'}"></i>`;
  }

  // Keep pinned privacy notice in sync without duplicating inside messages list
  const pinnedPrivacyMsg = getPinnedPrivacySystemMessage(conv);
  const pinnedSlot = document.getElementById('chat-pinned-privacy-notice');
  if (pinnedSlot) {
    pinnedSlot.outerHTML = renderPinnedPrivacyNoticeHtml(pinnedPrivacyMsg);
  }

  if (oldestPrepended) {
    pendingOlderScrollAnchor = null;
    if (loadingOlderConvId === conv.id) {
      loadingOlderConvId = null;
    }
    if (!state.hasOlderConversationMessages(conv.id)) {
      reachedConversationStartIds.add(conv.id);
    }
  }
  updateOlderMessagesSlotInPlace(conv);

  if (editingMessageState) {
    const editedTarget = conv.messages.find((m) => m.id === editingMessageState?.msgId);
    if (!canEditChatMessage(editedTarget)) {
      editingMessageState = null;
      updateEditMessageBarInPlace(conv);
    }
  }

  // Patch ONLY the messages list container (preserving #chat-message-input focus/value & drawers)
  listEl.innerHTML = renderChatMessagesListHtml(conv, pinnedPrivacyMsg?.id);
  attachChatMessagesEvents(listEl, conv);

  if (oldestPrepended && anchor) {
    const heightDelta = Math.max(0, scrollContainer.scrollHeight - anchor.prevScrollHeight);
    scrollContainer.scrollTop = anchor.prevScrollTop + heightDelta;
    const nextDistFromBottom =
      scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight;
    userIsNearBottom = nextDistFromBottom <= 90;
    const jumpBtn = document.getElementById('chat-scroll-to-bottom-btn');
    if (jumpBtn) {
      jumpBtn.classList.toggle('hidden', userIsNearBottom);
      jumpBtn.classList.toggle('flex', !userIsNearBottom);
    }
  } else if (justSentMessageFlag || wasNearBottom) {
    scrollChatToBottom();
    justSentMessageFlag = false;
  } else {
    scrollContainer.scrollTop = prevScrollTop;
    const jumpBtn = document.getElementById('chat-scroll-to-bottom-btn');
    if (jumpBtn) {
      jumpBtn.classList.remove('hidden');
      jumpBtn.classList.add('flex');
    }
  }

  return true;
}

export function attachChatEvents(): void {
  // Sub-tabs & category pills
  const chatsSubTabBtn = document.getElementById('subtab-chats-btn');
  const requestsSubTabBtn = document.getElementById('subtab-requests-btn');

  bindChatCategoryButtons();

  if (chatsSubTabBtn) {
    chatsSubTabBtn.addEventListener('click', () => {
      const wasClinics = chatCategoryFilter === 'clinics';
      if (state.getChatSubTab() === 'chats' && !wasClinics) return;
      if (wasClinics) chatCategoryFilter = 'all';
      state.setChatSubTab('chats', { silent: true });
      refreshChatListInPlace();
    });
  }
  if (requestsSubTabBtn) {
    requestsSubTabBtn.addEventListener('click', () => {
      const wasClinics = chatCategoryFilter === 'clinics';
      if (state.getChatSubTab() === 'requests' && !wasClinics) return;
      if (wasClinics) chatCategoryFilter = 'all';
      state.setChatSubTab('requests', { silent: true });
      refreshChatListInPlace();
    });
  }

  // Trigger one-time celebration on approved mating (hearts) or adoption (confetti) chat open
  const currentActiveConv = state.getActiveConversation();
  if (
    currentActiveConv &&
    state.isConversationApprovedForCelebration(currentActiveConv) &&
    state.getActiveConfettiBurstKey() === state.getCelebrationKeyForConversation(currentActiveConv)
  ) {
    state.consumeActiveConfettiBurstKey();
    if (currentActiveConv.petType === 'mating') {
      launchOneTimeMatingHearts();
    } else if (currentActiveConv.petType === 'adoption') {
      launchOneTimeAdoptionConfetti();
    }
  }

  // Pull-to-refresh on chat list (when outside active chat room and no modal open)
  const chatListRoot = document.getElementById('chat-list-view-root');
  if (chatListRoot && !currentActiveConv) {
    attachPullToRefresh(chatListRoot, {
      isBlocked: () =>
        Boolean(
          state.getActiveConversation() ||
            state.getIsFilterModalOpen() ||
            state.isNotificationsOpen() ||
            state.isSettingsOpen() ||
            state.getPendingDeleteConversation() ||
            document.querySelector('.meow-more-dropdown:not(.hidden)')
        ),
      onRefresh: async () => {
        await state.refreshFeed('chat');
        showMobileToast('تم التحديث', 'success', 1500);
      },
    });
  }

  attachChatListBodyEvents(document);

  if (!currentActiveConv) return;

  // Bind message-level interactions inside #chat-messages-list
  const messagesListEl = document.getElementById('chat-messages-list');
  if (messagesListEl) {
    attachChatMessagesEvents(messagesListEl, currentActiveConv);
  }

  // Selection mode event handlers
  const exitSelectionBtn = document.getElementById('exit-selection-mode-btn');
  if (exitSelectionBtn) {
    exitSelectionBtn.addEventListener('click', function() { exitSelectionMode(); });
  }

  const selectAllBtn = document.getElementById('select-all-messages-btn');
  if (selectAllBtn) {
    selectAllBtn.addEventListener('click', function() {
      const conv = state.getActiveConversation();
      if (!conv) return;
      conv.messages.forEach(function(m) {
        if (m.senderId !== 'system' && !m.deletedAt) {
          selectedMessageIds.add(m.id);
        }
      });
      refreshChatRoomInPlace();
    });
  }

  // Checkbox toggle handlers
  document.querySelectorAll<HTMLInputElement>('input[data-msg-select-id]').forEach(function(cb) {
    cb.addEventListener('change', function() {
      const msgId = cb.getAttribute('data-msg-select-id');
      if (!msgId) return;
      if (cb.checked) {
        selectedMessageIds.add(msgId);
      } else {
        selectedMessageIds.delete(msgId);
      }
      if (selectedMessageIds.size === 0) {
        exitSelectionMode();
      } else {
        refreshChatRoomInPlace();
      }
    });
  });

  // Back button in chat room
  const backBtn = document.getElementById('back-to-chats-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      disposeChatMediaResources();
      isGroupDetailsExpanded = false;
      previewChatImageUrl = null;
      previewChatImageMsgId = null;
      isMediaPickerSheetOpen = false;
      clearPendingAttachmentQueue();
      activeReplyTarget = null;
      editingMessageState = null;
      inRoomSearchOpen = false;
      inRoomSearchQuery = '';
      firstUnreadMsgId = null;
      loadingOlderConvId = null;
      pendingOlderScrollAnchor = null;
      dismissMessageContextMenu();
      clearChatSelection(currentActiveConv);
      state.registerChatRoomBackHandler(null);
      if (activeMagneticCleanup) {
        activeMagneticCleanup();
        activeMagneticCleanup = null;
      }
      state.setActiveConversationId(null);
    });
  }

  // Register Android hardware back handler: Emoji Picker -> Selection/Reactions -> Exit Room
  state.registerChatRoomBackHandler(() => {
    if (isReactionEmojiPickerOpen) {
      isReactionEmojiPickerOpen = false;
      updateChatSelectionUiInPlace(currentActiveConv);
      return true;
    }
    if (selectedMessageIds.size > 0 || reactionBarAnchor) {
      clearChatSelection(currentActiveConv);
      return true;
    }
    if (contextMenuState) {
      dismissMessageContextMenu();
      return true;
    }
    return false;
  });
  bindChatSelectionHeaderEvents(currentActiveConv);
  updateChatSelectionUiInPlace(currentActiveConv);

  // Mute / unmute conversation toggle
  const muteToggleBtn = document.getElementById('chat-mute-toggle-btn');
  if (muteToggleBtn) {
    muteToggleBtn.addEventListener('click', () => {
      const conv = state.getActiveConversation();
      if (!conv) return;
      triggerToggleSquash(muteToggleBtn);
      const prevMuted = Boolean(conv.isMuted);
      const nowMuted = state.toggleMuteConversation(conv.id);
      if (nowMuted !== prevMuted) {
        showMobileToast(nowMuted ? 'تم كتم إشعارات المحادثة' : 'تم إلغاء كتم المحادثة', 'default', 1600);
      }
    });
  }

  // Group adoption toggle & full pet profile inside active chat
  const toggleGroupDetailsBtn = document.getElementById('toggle-chat-group-details-btn');
  if (toggleGroupDetailsBtn) {
    toggleGroupDetailsBtn.addEventListener('click', () => {
      isGroupDetailsExpanded = !isGroupDetailsExpanded;
      const activeId = state.getActiveConversation()?.id || null;
      state.setActiveConversationId(activeId);
    });
  }

  const openPetDetailHandler = () => {
    const activeConv = state.getActiveConversation();
    if (!activeConv) return;
    const pet = state.getPetForConversation(activeConv);
    if (pet) {
      state.setSelectedPetForDetail(pet, null);
    }
  };
  document.getElementById('open-chat-pet-detail-btn')?.addEventListener('click', openPetDetailHandler);
  document.querySelectorAll<HTMLButtonElement>('.open-chat-group-full-btn').forEach((btn) => {
    btn.addEventListener('click', openPetDetailHandler);
  });

  document.querySelectorAll<HTMLButtonElement>('.open-chat-member-detail-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const memberId = btn.getAttribute('data-open-member-detail-id');
      const activeConv = state.getActiveConversation();
      if (!activeConv || !memberId) return;
      const pet = state.getPetForConversation(activeConv);
      if (pet) {
        state.setSelectedPetForDetail(pet, memberId);
      }
    });
  });

  // Edit & Reply bar bindings + Lightbox & Media Preview Modal bindings
  updateEditMessageBarInPlace(currentActiveConv);
  document.getElementById('chat-cancel-reply-btn')?.addEventListener('click', () => {
    activeReplyTarget = null;
    updateReplyPreviewBarInPlace();
  });

  attachImageLightboxEvents();
  attachMediaPickerSheetEvents();
  attachMediaPreviewModalEvents();
  updateMessageContextMenuInPlace(currentActiveConv);

  // --- WHATSAPP-LIKE TOOLS: Text, Unified Media & File Picker, Voice Notes ---
  const input = document.getElementById('chat-message-input') as HTMLInputElement | null;
  const actionBtn = document.getElementById('chat-action-btn');
  const actionIcon = document.getElementById('chat-action-icon');
  const visualPicker = document.getElementById('chat-visual-picker') as HTMLInputElement | null;
  const filePicker = document.getElementById('chat-file-picker') as HTMLInputElement | null;
  const attachmentBtn = document.getElementById('chat-attachment-btn');
  const recordingUiBar = document.getElementById('recording-ui-bar');
  const recordingTimerDisplay = document.getElementById('recording-live-timer');
  const cancelRecBtn = document.getElementById('cancel-recording-btn');
  const sendRecBtn = document.getElementById('send-recording-btn');
  const container = document.getElementById('chat-messages-container');
  const jumpBottomBtn = document.getElementById('chat-scroll-to-bottom-btn');

  // Bind older-messages pagination slot + scroll-to-bottom
  bindOlderMessagesSlotEvents(currentActiveConv.id);
  scrollChatToBottom();

  if (container) {
    container.addEventListener(
      'scroll',
      () => {
        if (contextMenuState) {
          dismissMessageContextMenu();
        }
        const dist = container.scrollHeight - container.scrollTop - container.clientHeight;
        userIsNearBottom = dist <= 90;
        if (userIsNearBottom) {
          firstUnreadMsgId = null;
          jumpBottomBtn?.classList.add('hidden');
          jumpBottomBtn?.classList.remove('flex');
        } else {
          jumpBottomBtn?.classList.remove('hidden');
          jumpBottomBtn?.classList.add('flex');
        }

        const activeConvId = state.getActiveConversation()?.id;
        if (
          activeConvId &&
          container.scrollTop <= 40 &&
          state.hasOlderConversationMessages(activeConvId) &&
          loadingOlderConvId !== activeConvId &&
          !olderMessagesErrorByConvId.has(activeConvId)
        ) {
          void triggerLoadOlderMessages(activeConvId, 'scroll');
        }
      },
      { passive: true }
    );
  }

  jumpBottomBtn?.addEventListener('click', () => {
    scrollChatToBottom(true);
  });

  if (input) {
    input.addEventListener('focus', () => {
      setTimeout(() => {
        if (userIsNearBottom) scrollChatToBottom();
      }, 250);
    });

    input.addEventListener('input', () => {
      const convId = state.getActiveConversation()?.id;
      if (convId) state.setChatDraft(convId, input.value);
      if (!actionIcon) return;
      if (input.value.trim().length > 0) {
        actionIcon.className = 'fa-solid fa-paper-plane text-lg';
        actionBtn?.setAttribute('title', 'إرسال');
      } else {
        actionIcon.className = 'fa-solid fa-microphone text-lg';
        actionBtn?.setAttribute('title', 'تسجيل صوتي');
      }
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSend();
      }
    });
  }

  const handleSend = () => {
    const activeConv = state.getActiveConversation();
    if (activeConv?.isFrozen) return;
    if (input && input.value.trim()) {
      const convId = activeConv?.id;
      const textToSend = input.value.trim();
      const replyToSend = activeReplyTarget ?? undefined;
      input.value = '';
      if (convId) state.setChatDraft(convId, '');
      activeReplyTarget = null;
      justSentMessageFlag = true;
      updateReplyPreviewBarInPlace();
      if (actionIcon) actionIcon.className = 'fa-solid fa-microphone text-lg';
      actionBtn?.setAttribute('title', 'تسجيل صوتي');
      state.sendMessage(textToSend, replyToSend);
      setTimeout(() => scrollChatToBottom(), 60);
    }
  };

  if (actionBtn) {
    actionBtn.addEventListener('click', () => {
      if (state.getActiveConversation()?.isFrozen) return;
      if (input && input.value.trim().length > 0) {
        handleSend();
      } else {
        startAudioRecording();
      }
    });
  }

  // Bind Open / Download (with live progress & retry) / Share actions on sent message bubbles
  const messagesScope = document.getElementById('chat-messages-list');
  if (messagesScope) {
    messagesScope.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('.chat-att-action-btn[data-att-action]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();

      const action = btn.getAttribute('data-att-action');
      const msgId = btn.getAttribute('data-msg-id');
      if (!action || !msgId) return;

      if (action === 'cancel-download') {
        const entry = downloadTransferByMsgId.get(msgId);
        entry?.controller?.abort();
        downloadTransferByMsgId.delete(msgId);
        const statusEl = messagesScope.querySelector<HTMLElement>(`[data-att-status-msg-id="${msgId}"]`);
        if (statusEl) {
          statusEl.textContent = 'تم إلغاء التنزيل.';
          statusEl.classList.remove('hidden');
        }
        return;
      }

      const conv = state.getActiveConversation();
      const targetMsg = conv?.messages.find((m) => m.id === msgId);
      if (!conv || !targetMsg) return;

      const resolveUrl = async (): Promise<string> => {
        const currentUrl =
          targetMsg.type === 'audio'
            ? targetMsg.fileUrl || targetMsg.audioBlobUrl || ''
            : targetMsg.fileUrl || '';
        if (currentUrl && !currentUrl.startsWith('sb-storage://')) {
          return currentUrl;
        }
        if (targetMsg.storagePath) {
          const refreshed = await state.ensureMessageMediaUrl(conv.id, targetMsg.id);
          if (refreshed) return refreshed;
        }
        return '';
      };

      const updateStatusEl = (text: string, isErr = false) => {
        const statusEl = messagesScope.querySelector<HTMLElement>(`[data-att-status-msg-id="${msgId}"]`);
        if (!statusEl) return;
        statusEl.textContent = text;
        statusEl.classList.remove('hidden');
        statusEl.classList.toggle('text-rose-500', isErr);
      };

      if (action === 'open') {
        void resolveUrl().then(async (url) => {
          if (!url) {
            showMobileToast('تعذر تجهيز رابط الملف، تأكد من الاتصال وحاول تاني.', 'danger');
            return;
          }
          const res = await openChatAttachmentSafely({ url, fileName: targetMsg.fileName });
          if (!res.success && res.errorMessage) {
            showMobileToast(res.errorMessage, 'danger');
          }
        });
        return;
      }

      if (action === 'share') {
        void resolveUrl().then(async (url) => {
          if (!url) {
            showMobileToast('تعذر تجهيز رابط المشاركة، تأكد من الاتصال وحاول تاني.', 'danger');
            return;
          }
          const res = await shareChatAttachmentSafely({
            url,
            fileName: targetMsg.fileName,
          });
          if (res.success && res.mode === 'clipboard') {
            showMobileToast('تم نسخ رابط الملف للمشاركة.', 'success');
          } else if (!res.success && res.errorMessage) {
            showMobileToast(res.errorMessage, 'danger');
          }
        });
        return;
      }

      if (action === 'download') {
        void resolveUrl().then(async (url) => {
          if (!url) {
            showMobileToast('تعذر تنزيل الملف، تأكد من الاتصال وحاول تاني.', 'danger');
            return;
          }
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
          downloadTransferByMsgId.set(msgId, {
            status: 'downloading',
            percent: 5,
            controller,
          });
          updateStatusEl('جاري التنزيل... 5%');

          const res = await downloadChatAttachmentWithProgress({
            url,
            fileName: targetMsg.fileName || `meow_${targetMsg.id}`,
            signal: controller?.signal,
            onProgress: (percent) => {
              downloadTransferByMsgId.set(msgId, {
                status: 'downloading',
                percent,
                controller,
              });
              updateStatusEl(`جاري التنزيل... ${percent}%`);
            },
          });

          if (res.success) {
            downloadTransferByMsgId.delete(msgId);
            const statusEl = messagesScope.querySelector<HTMLElement>(`[data-att-status-msg-id="${msgId}"]`);
            if (statusEl) {
              statusEl.textContent = 'تم التنزيل بنجاح.';
              statusEl.classList.remove('hidden');
            }
            showMobileToast('تم تنزيل الملف بنجاح.', 'success');
          } else {
            downloadTransferByMsgId.set(msgId, {
              status: 'error',
              percent: 0,
              errorMessage: res.errorMessage || 'تعذر تنزيل الملف، حاول تاني.',
            });
            updateStatusEl(res.errorMessage || 'تعذر تنزيل الملف، حاول تاني.', true);
            showMobileToast(res.errorMessage || 'تعذر تنزيل الملف، حاول تاني.', 'danger');
          }
        });
      }
    });
  }

  // Unified "الوسائط والملفات" picker handling (supports single & multi-file + low-memory preview)
  const stagePickedFiles = (fileList: FileList | null, sourceInput: HTMLInputElement | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).slice(0, MAX_CHAT_BATCH_FILES);
    if (fileList.length > MAX_CHAT_BATCH_FILES) {
      showMobileToast(`تم اختيار أول ${MAX_CHAT_BATCH_FILES} ملفات فقط.`, 'danger');
    }

    const rejectedMessages: string[] = [];
    const acceptedItems: PendingMediaQueueItem[] = [];

    const stageSingleImageWithReader = (file: File, meta: ReturnType<typeof classifyChatAttachment>, sizeLabel: string) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const result = typeof e.target?.result === 'string' ? e.target.result : '';
        const safeUrl = result ? sanitizeImageSrc(result, '') : '';
        if (!safeUrl) {
          showMobileToast('ماقدرناش نقرا الصورة دي.', 'danger');
          if (sourceInput) sourceInput.value = '';
          return;
        }
        clearPendingAttachmentQueue();
        pendingAttachmentQueue = [
          {
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            type: 'image',
            fileUrl: safeUrl,
            fileName: file.name,
            fileSize: sizeLabel,
            categoryLabel: meta.labelAr,
            extensionLabel: meta.extensionLabel,
            iconClass: meta.iconClass,
            iconBgClass: meta.iconBgClass,
            badgeClass: meta.badgeClass,
            pendingFile: file,
            status: 'pending',
            progress: 0,
          },
        ];
        activePendingAttachmentIndex = 0;
        if (sourceInput) sourceInput.value = '';
        updateMediaPreviewSlotInPlace();
      };
      reader.onerror = () => {
        showMobileToast('تعذر قراءة الصورة من الجهاز، حاول اختيارها مرة أخرى.', 'danger');
        if (sourceInput) sourceInput.value = '';
      };
      reader.onabort = () => {
        if (sourceInput) sourceInput.value = '';
      };
      reader.readAsDataURL(file);
    };

    for (const file of files) {
      const imageMime = resolveTrustedUploadMime({
        rawMime: file.type,
        fileName: file.name,
        allowedMimes: IMAGE_BUCKET_ALLOWED_MIMES,
      });
      const videoMime = !imageMime
        ? resolveTrustedUploadMime({
            rawMime: file.type,
            fileName: file.name,
            allowedMimes: VIDEO_BUCKET_ALLOWED_MIMES,
          })
        : null;
      const meta = classifyChatAttachment({ type: file.type, name: file.name });
      const isImage = Boolean(imageMime);
      const isVideo = Boolean(!isImage && videoMime);
      const isAudio = !isImage && !isVideo && meta.messageType === 'audio';
      const validationKind = isImage ? 'image' : isVideo ? 'video' : isAudio ? 'audio' : 'document';

      const check = validateUploadedFile(file, validationKind, { bucket: 'chat-media' });
      if (!check.valid) {
        rejectedMessages.push(`${file.name}: ${check.errorMessage || 'غير مدعوم'}`);
        continue;
      }

      const fileSizeLabel = formatFileSize(file.size);

      // Preserve instant FileReader preview path for single small images (<= 1.5 MB)
      if (isImage && files.length === 1 && file.size <= LOW_MEMORY_IMAGE_PREVIEW_THRESHOLD_BYTES) {
        void validateChatAttachmentContent(file, check.resolvedMime || file.type, 'image').then((c) => {
          if (!c.valid) {
            showMobileToast(c.errorMessage || 'محتوى الصورة غير صالح أو غير آمن.', 'danger');
          }
        });
        stageSingleImageWithReader(file, meta, fileSizeLabel);
        return;
      }

      // Low-memory safe object URL preview for videos, audio, documents, large images, and multi-file batches
      const objectUrl =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : '';

      acceptedItems.push({
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        type: isImage ? 'image' : isVideo ? 'video' : isAudio ? 'audio' : 'file',
        fileUrl: objectUrl,
        fileName: file.name,
        fileSize: fileSizeLabel,
        categoryLabel: meta.labelAr,
        extensionLabel: meta.extensionLabel,
        iconClass: meta.iconClass,
        iconBgClass: meta.iconBgClass,
        badgeClass: meta.badgeClass,
        pendingFile: file,
        status: 'pending',
        progress: 0,
      });
    }

    if (sourceInput) sourceInput.value = '';

    if (rejectedMessages.length > 0) {
      showMobileToast(rejectedMessages[0], 'danger', 3400);
    }

    if (acceptedItems.length === 0) return;

    clearPendingAttachmentQueue();
    pendingAttachmentQueue = acceptedItems;
    activePendingAttachmentIndex = 0;
    updateMediaPreviewSlotInPlace();

    // Non-blocking 64-byte magic-header check surfaces any spoofed file immediately inside the preview modal
    acceptedItems.forEach((item) => {
      if (!item.pendingFile) return;
      void validateChatAttachmentContent(
        item.pendingFile,
        item.pendingFile.type || '',
        item.type
      ).then((contentRes) => {
        if (!contentRes.valid) {
          item.status = 'failed';
          item.errorMessage = contentRes.errorMessage || 'محتوى الملف غير صالح أو غير آمن.';
          updateMediaPreviewSlotInPlace();
        }
      });
    });
  };

  // Direct Gallery Picker (images & videos open Photo Picker immediately, no intermediate sheet)
  if (attachmentBtn) {
    attachmentBtn.addEventListener('click', () => {
      if (state.getActiveConversation()?.isFrozen) return;
      triggerToggleSquash(attachmentBtn);
      visualPicker?.click();
    });
  }

  // Compact secondary button opens SAF directly for documents, audio, archives, and general files
  const fileBtn = document.getElementById('chat-file-btn');
  if (fileBtn) {
    fileBtn.addEventListener('click', () => {
      if (state.getActiveConversation()?.isFrozen) return;
      triggerToggleSquash(fileBtn);
      filePicker?.click();
    });
  }

  // Attach desktop-only magnetic button feel to primary send/mic button
  if (activeMagneticCleanup) activeMagneticCleanup();
  activeMagneticCleanup = attachMagneticButton(actionBtn, 4);

  visualPicker?.addEventListener('change', () => {
    stagePickedFiles(visualPicker.files, visualPicker);
  });

  filePicker?.addEventListener('change', () => {
    stagePickedFiles(filePicker.files, filePicker);
  });

  // Interactive Custom Stickers Drawer Toggle, Creation & Selection
  const stickersBtn = document.getElementById('chat-stickers-btn');
  const stickersDrawer = document.getElementById('chat-stickers-drawer');
  const stickerUploadInput = document.getElementById('sticker-upload-input') as HTMLInputElement | null;

  if (stickersBtn && stickersDrawer) {
    stickersBtn.addEventListener('click', () => {
      isStickersOpen = !isStickersOpen;
      if (isStickersOpen) {
        stickersDrawer.classList.remove('hidden');
        stickersDrawer.classList.add('flex');
        stickersBtn.classList.add('border-brand-orange', 'text-brand-orange', 'bg-brand-orange/15', 'shadow-soft');
        stickersBtn.classList.remove('text-warm-textSec');
      } else {
        stickersDrawer.classList.remove('flex');
        stickersDrawer.classList.add('hidden');
        stickersBtn.classList.remove('border-brand-orange', 'text-brand-orange', 'bg-brand-orange/15', 'shadow-soft');
        stickersBtn.classList.add('text-warm-textSec');
      }
      setTimeout(() => {
        if (userIsNearBottom) scrollChatToBottom();
      }, 150);
    });
  }

  attachStickersDrawerInnerEvents();

  if (stickerUploadInput) {
    stickerUploadInput.addEventListener('change', () => {
      // Stickers feature is currently marked Coming Soon ("قريبًا")
      stickerUploadInput.value = '';
    });
  }

  // Start real Audio Recording via MediaRecorder with Android WebView MIME negotiation
  const startAudioRecording = async () => {
    if (isRecordingAudio) return;
    dismissMessageContextMenu();
    clearChatSelection(currentActiveConv);
    let acquiredStream: MediaStream | null = null;
    let micPromptStartedAt = 0;
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        if (import.meta.env.DEV) {
          sendFallbackVoiceNote();
        } else {
          showMobileToast('التسجيل الصوتي مش مدعوم على الجهاز ده دلوقتي.', 'danger');
        }
        return;
      }

      const micPolicyStatus = state.getManagedPermissionStatus('microphone');
      if (micPolicyStatus === 'permanently-denied' || state.canRunNativeMicPreflight()) {
        const permRes = await state.requestMicrophonePermissionBeforeRecord();
        if (!permRes.requiresBrowserGetUserMedia) {
          if (!permRes.permanentlyDenied && !permRes.granted) {
            showMobileToast(
              'تم رفض إذن الميكروفون. اضغط على زر التسجيل تاني لو حابب تسمح بيه.',
              'danger',
              3200
            );
          }
          return;
        }
      }

      micPromptStartedAt = Date.now();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      acquiredStream = stream;
      void state.recordMicrophoneGranted();
      audioChunks = [];
      const preferredMimeTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/aac',
        'audio/ogg;codecs=opus',
        'audio/3gpp',
      ];
      const supportedMimeType =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? preferredMimeTypes.find((mime) => MediaRecorder.isTypeSupported(mime))
          : undefined;

      mediaRecorder = supportedMimeType
        ? new MediaRecorder(stream, { mimeType: supportedMimeType })
        : new MediaRecorder(stream);
      activeRecorderMimeType =
        mediaRecorder.mimeType || supportedMimeType || 'audio/webm';

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunks.push(event.data);
        }
      };

      mediaRecorder.start();
      isRecordingAudio = true;
      recordingSeconds = 0;

      if (recordingUiBar) recordingUiBar.classList.remove('hidden');
      if (recordingUiBar) recordingUiBar.classList.add('flex');

      recordingTimer = setInterval(() => {
        recordingSeconds++;
        const mins = Math.floor(recordingSeconds / 60)
          .toString()
          .padStart(2, '0');
        const secs = (recordingSeconds % 60).toString().padStart(2, '0');
        if (recordingTimerDisplay) {
          recordingTimerDisplay.innerText = `${mins}:${secs}`;
        }
      }, 1000);
    } catch (err) {
      if (acquiredStream) {
        try {
          acquiredStream.getTracks().forEach((track) => track.stop());
        } catch {
          // Ignore track stop errors
        }
      }
      const errorName = err instanceof Error ? err.name : '';
      const isPermissionDenied =
        errorName === 'NotAllowedError' ||
        errorName === 'PermissionDeniedError' ||
        errorName.includes('NotAllowed') ||
        errorName.includes('PermissionDenied');
      console.warn('Microphone permission or recording error:', err);
      if (import.meta.env.DEV && !isPermissionDenied) {
        sendFallbackVoiceNote();
        return;
      }
      if (isPermissionDenied) {
        const elapsedMs = micPromptStartedAt > 0 ? Date.now() - micPromptStartedAt : undefined;
        showMobileToast(
          'تم رفض إذن الميكروفون. تقدر تعيد المحاولة أو تفعّله من إعدادات الهاتف.',
          'danger',
          3400
        );
        void state.handleMicrophoneDenied({ elapsedMs });
      } else if (errorName === 'NotFoundError' || errorName === 'DevicesNotFoundError') {
        showMobileToast('مفيش ميكروفون شغال على الجهاز ده.', 'danger', 2800);
      } else if (errorName === 'NotReadableError') {
        showMobileToast('الميكروفون مستخدم دلوقتي في تطبيق تاني.', 'danger', 2800);
      } else {
        showMobileToast(
          'ماقدرناش نشغل التسجيل الصوتي. اتأكد من إذن الميكروفون في إعدادات الهاتف.',
          'danger',
          3200
        );
      }
    }
  };

  const stopRecordingUI = () => {
    if (recordingTimer) clearInterval(recordingTimer);
    recordingTimer = null;
    isRecordingAudio = false;
    if (recordingUiBar) {
      recordingUiBar.classList.remove('flex');
      recordingUiBar.classList.add('hidden');
    }
  };

  const sendFallbackVoiceNote = () => {
    if (!import.meta.env.DEV) return;
    justSentMessageFlag = true;
    state.sendMessage(
      {
        type: 'audio',
        audioDuration: 8,
        audioBlobUrl: '',
      },
      activeReplyTarget ?? undefined
    );
    activeReplyTarget = null;
    updateReplyPreviewBarInPlace();
    setTimeout(() => scrollChatToBottom(), 80);
  };

  if (cancelRecBtn) {
    cancelRecBtn.addEventListener('click', () => {
      stopActiveRecordingResources();
    });
  }

  if (sendRecBtn) {
    sendRecBtn.addEventListener('click', () => {
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        const activeRecorder = mediaRecorder;
        activeRecorder.onstop = () => {
          const conv = state.getActiveConversation();
          const cleanMime = activeRecorderMimeType.split(';')[0] || 'audio/webm';
          const audioBlob = new Blob(audioChunks, { type: cleanMime });
          const duration = Math.max(1, recordingSeconds);
          const localPreviewUrl =
            typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
              ? URL.createObjectURL(audioBlob)
              : '';

          activeRecorder.stream?.getTracks?.().forEach((t) => {
            try {
              t.stop();
            } catch {
              // Ignore stream track cleanup errors
            }
          });
          audioChunks = [];
          if (mediaRecorder === activeRecorder) {
            mediaRecorder = null;
          }

          if (!conv) {
            revokePreviewBlobUrl(localPreviewUrl);
            return;
          }
          const replyTo = activeReplyTarget ?? undefined;
          activeReplyTarget = null;
          updateReplyPreviewBarInPlace();

          void state
            .sendChatAudioAttachmentAsync({
              conversationId: conv.id,
              audioBlob,
              mimeType: cleanMime,
              duration,
              localPreviewUrl,
              replyTo,
            })
            .then((res) => {
              if (res.success) {
                justSentMessageFlag = true;
                setTimeout(() => scrollChatToBottom(), 80);
              } else {
                revokePreviewBlobUrl(localPreviewUrl);
                if (res.errorMessage) {
                  showMobileToast(res.errorMessage, 'danger');
                }
              }
            });
        };
        activeRecorder.stop();
      } else if (import.meta.env.DEV) {
        sendFallbackVoiceNote();
      } else {
        showMobileToast('ما اتسجلش مقطع صوتي صالح للإرسال.', 'danger');
      }
      stopRecordingUI();
    });
  }
}

function prefersReducedMotion(): boolean {
  try {
    return Boolean(
      typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

function launchOneTimeMatingHearts(): void {
  if (typeof document === 'undefined' || prefersReducedMotion()) return;
  document.getElementById('meow-adoption-confetti-overlay')?.remove();
  const existing = document.getElementById('meow-mating-hearts-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'meow-mating-hearts-overlay';
  overlay.className = 'fixed inset-0 z-[120] pointer-events-none overflow-hidden';
  overlay.setAttribute('aria-hidden', 'true');

  const pinkColors = ['#F472B6', '#F9A8D4', '#EC4899', '#FDA4AF', '#FBCFE8'];
  const heartsHtml = Array.from({ length: 18 }, (_, idx) => {
    const left = ((idx * 19 + 6) % 90) + 5;
    const delay = ((idx % 6) * 0.09).toFixed(2);
    const duration = (1.95 + (idx % 4) * 0.24).toFixed(2);
    const drift = (idx % 2 === 0 ? 1 : -1) * (10 + (idx % 4) * 4);
    const size = idx % 3 === 0 ? 16 : idx % 2 === 0 ? 14 : 12;
    const color = pinkColors[idx % pinkColors.length];
    return `<span class="meow-heart-piece" style="left:${left}%;width:${size}px;height:${size}px;color:${color};--heart-drift-x:${drift}px;animation-delay:${delay}s;animation-duration:${duration}s;"><svg viewBox="0 0 24 24" class="w-full h-full fill-current" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></span>`;
  }).join('');

  overlay.innerHTML = heartsHtml;
  document.body.appendChild(overlay);
  window.setTimeout(() => {
    overlay.remove();
  }, 2900);
}

function launchOneTimeAdoptionConfetti(): void {
  if (typeof document === 'undefined' || prefersReducedMotion()) return;
  document.getElementById('meow-mating-hearts-overlay')?.remove();
  const existing = document.getElementById('meow-adoption-confetti-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'meow-adoption-confetti-overlay';
  overlay.className = 'fixed inset-0 z-[120] pointer-events-none overflow-hidden';
  overlay.setAttribute('aria-hidden', 'true');

  const colors = ['#E67E22', '#F59E0B', '#10B981', '#38BDF8', '#FB7185', '#FBBF24'];
  const piecesHtml = Array.from({ length: 24 }, (_, idx) => {
    const left = ((idx * 17 + 7) % 92) + 4;
    const delay = ((idx % 6) * 0.08).toFixed(2);
    const duration = (1.6 + (idx % 4) * 0.22).toFixed(2);
    const drift = (idx % 2 === 0 ? 1 : -1) * (12 + (idx % 4) * 6);
    const size = idx % 3 === 0 ? 10 : 8;
    const radius = idx % 2 === 0 ? '9999px' : '2px';
    const color = colors[idx % colors.length];
    return `<span class="meow-confetti-piece" style="left:${left}%;width:${size}px;height:${size}px;border-radius:${radius};background:${color};--drift-x:${drift}px;animation-delay:${delay}s;animation-duration:${duration}s;"></span>`;
  }).join('');

  overlay.innerHTML = piecesHtml;
  document.body.appendChild(overlay);
  window.setTimeout(() => {
    overlay.remove();
  }, 2500);
}

function copyTextFallback(text: string): void {
  try {
    const ta = document.createElement('textarea');
    ta.dataset.meowInternalCopy = '1';
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    document.execCommand('copy');
    ta.remove();
  } catch {
    // ignore clipboard fallback failures
  }
}

export function renderDeleteConversationConfirmModal(): string {
  const conv = state.getPendingDeleteConversation();
  if (!conv) return '';

  return `
    <div id="meow-delete-conv-backdrop" class="fixed inset-0 z-[92] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div class="bg-white w-full max-w-sm rounded-t-[32px] rounded-b-none sm:rounded-[28px] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6 shadow-2xl border-2 border-b-0 sm:border-b-2 border-red-200 space-y-4 animate-slide-up text-right">
        
        <div class="flex items-center gap-3 pb-3 border-b border-red-100">
          <div class="w-12 h-12 rounded-2xl bg-red-500/15 text-red-600 flex items-center justify-center text-xl shrink-0">
            <i class="fa-solid fa-trash-can"></i>
          </div>
          <div class="min-w-0">
            <h3 class="text-lg font-black font-baloo text-brand-dark leading-tight m-0">
              تأكيد حذف المحادثة
            </h3>
            <p class="text-xs font-bold text-brand-subtleGray m-0 mt-0.5 truncate">
              ${escapeHtml(conv.otherUserName)} • ${escapeHtml(conv.petName)}
            </p>
          </div>
        </div>

        <p class="text-xs sm:text-sm font-semibold text-brand-dark/90 leading-relaxed">
          متأكد إنك عايز تمسح المحادثة مع <strong class="text-red-600">${escapeHtml(conv.otherUserName)}</strong>؟
          كل الرسايل اللي جوا المحادثة دي هتتمسح ومش هتقدر ترجعها تاني.
        </p>

        <div class="grid grid-cols-2 gap-3 pt-1">
          <button
            id="confirm-delete-conv-btn"
            type="button"
            class="h-12 rounded-full bg-red-600 hover:bg-red-700 text-white font-black text-sm shadow-soft transition-all active:scale-95 cursor-pointer font-baloo"
          >
            تأكيد الحذف
          </button>
          <button
            id="cancel-delete-conv-btn"
            type="button"
            class="h-12 rounded-full bg-white border-2 border-brand-peachBorder text-brand-dark font-black text-sm hover:bg-brand-peachBorder/20 transition-all active:scale-95 cursor-pointer font-baloo"
          >
            إلغاء
          </button>
        </div>

      </div>
    </div>
  `;
}

export function attachDeleteConversationModalEvents(): void {
  const backdrop = document.getElementById('meow-delete-conv-backdrop');
  const cancelBtn = document.getElementById('cancel-delete-conv-btn');
  const confirmBtn = document.getElementById('confirm-delete-conv-btn');

  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      state.setPendingDeleteConversationId(null);
    });
  }

  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        state.setPendingDeleteConversationId(null);
      }
    });
  }

  if (confirmBtn) {
    confirmBtn.addEventListener('click', () => {
      state.confirmDeleteConversation();
    });
  }
}

function getRecentReactionEmojis(): string[] {
  if (typeof localStorage === 'undefined') return [...QUICK_REACTION_EMOJIS];
  try {
    const raw = localStorage.getItem(RECENT_REACTIONS_STORAGE_KEY);
    if (!raw) return [...QUICK_REACTION_EMOJIS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const cleaned = parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 24);
      if (cleaned.length > 0) return cleaned;
    }
  } catch {
    // Ignore storage read errors
  }
  return [...QUICK_REACTION_EMOJIS];
}

function recordRecentReactionEmoji(emoji: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const prev = getRecentReactionEmojis().filter((e) => e !== emoji);
    localStorage.setItem(RECENT_REACTIONS_STORAGE_KEY, JSON.stringify([emoji, ...prev].slice(0, 24)));
  } catch {
    // Ignore storage write errors
  }
}

function renderMessageReactionsChipsHtml(msg: ChatMessage, isUser: boolean): string {
  const list = Array.isArray(msg.reactions) ? msg.reactions : [];
  if (list.length === 0) return '';
  const currentUserId = state.getUser().id;
  const counts = new Map<string, { count: number; isMine: boolean }>();
  for (const r of list) {
    if (!r?.emoji) continue;
    const entry = counts.get(r.emoji) || { count: 0, isMine: false };
    entry.count += 1;
    if (r.userId === currentUserId) entry.isMine = true;
    counts.set(r.emoji, entry);
  }
  if (counts.size === 0) return '';
  const chips = Array.from(counts.entries())
    .map(
      ([emoji, info]) => `
        <button
          type="button"
          data-reaction-msg-id="${escapeAttr(msg.id)}"
          data-reaction-emoji="${escapeAttr(emoji)}"
          class="chat-reaction-chip inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold border shadow-xs cursor-pointer transition active:scale-90 ${
            info.isMine
              ? 'bg-brand-orange/20 border-brand-orange text-brand-dark dark:text-white'
              : 'bg-white/95 dark:bg-[#27201B] border-brand-peachBorder dark:border-warm-darkBorder text-brand-dark dark:text-white'
          }"
          aria-label="تفاعل ${escapeAttr(emoji)}"
        >
          <span>${escapeHtml(emoji)}</span>
          ${info.count > 1 ? `<span class="text-[10px] font-black tabular-nums">${info.count}</span>` : ''}
        </button>
      `
    )
    .join('');
  return `<div class="flex items-center flex-wrap gap-1 mt-1 ${isUser ? 'justify-end' : 'justify-start'}">${chips}</div>`;
}

function renderChatOfflineBannerHtml(convId: string): string {
  const status = state.getOfflineStatus();
  const pendingCount = state.getPendingOfflineMessageCount(convId);
  if (!status.isOffline && pendingCount === 0) return '';
  const text = status.isOffline
    ? pendingCount > 0
      ? `لا يوجد اتصال — ${pendingCount} رسالة بانتظار الإرسال التلقائي`
      : 'لا يوجد اتصال — رسائلك تُحفظ وتُرسل عند عودة الإنترنت'
    : `جاري إرسال ${pendingCount} رسالة معلّقة...`;
  return `
    <div id="chat-offline-banner" class="shrink-0 bg-amber-100 dark:bg-amber-950/60 border-b border-amber-300/70 dark:border-amber-800/60 px-3.5 py-1.5 flex items-center justify-center gap-2 text-[11px] font-black text-amber-900 dark:text-amber-200 font-baloo z-20">
      <i class="fa-solid ${status.isOffline ? 'fa-wifi' : 'fa-cloud-arrow-up'} text-xs"></i>
      <span>${escapeHtml(text)}</span>
    </div>
  `;
}

function renderReactionBarOverlayHtml(conv: Conversation): string {
  if (selectedMessageIds.size !== 1 || !reactionBarAnchor || conv.isFrozen) return '';
  const msg = conv.messages.find((m) => m.id === reactionBarAnchor!.msgId);
  if (!msg || msg.deletedAt || msg.senderId === 'system') return '';
  const currentUserId = state.getUser().id;
  const myEmoji = msg.reactions?.find((r) => r.userId === currentUserId)?.emoji || null;
  const vw = typeof window !== 'undefined' ? window.innerWidth || 420 : 420;
  const vh = typeof window !== 'undefined' ? window.innerHeight || 760 : 760;
  const barW = 264;
  const left = Math.max(12, Math.min(reactionBarAnchor.x - barW / 2, vw - barW - 12));
  const rawTop = reactionBarAnchor.y - 56;
  const top = rawTop < 72 ? Math.min(reactionBarAnchor.y + 18, vh - 120) : rawTop;

  return `
    <div
      id="chat-reaction-bar"
      role="toolbar"
      aria-label="تفاعلات سريعة"
      dir="rtl"
      style="left:${Math.round(left)}px;top:${Math.round(top)}px;width:${barW}px;"
      class="meow-origin-menu fixed z-[88] h-11 px-2 rounded-full bg-[#FFF9E9]/98 dark:bg-[#27201B]/98 border-2 border-brand-peachBorder dark:border-warm-darkBorder shadow-xl flex items-center justify-between gap-1"
    >
      ${QUICK_REACTION_EMOJIS.map(
        (emoji) => `
          <button
            type="button"
            data-quick-reaction="${escapeAttr(emoji)}"
            aria-label="تفاعل ${escapeAttr(emoji)}"
            class="chat-quick-reaction-btn w-9 h-9 rounded-full flex items-center justify-center text-xl cursor-pointer transition active:scale-90 ${
              myEmoji === emoji ? 'bg-brand-orange/25 ring-2 ring-brand-orange/50' : 'hover:bg-black/5 dark:hover:bg-white/10'
            }"
          >${emoji}</button>
        `
      ).join('')}
      <button
        id="chat-reaction-more-btn"
        type="button"
        aria-label="المزيد من الإيموجي"
        title="المزيد"
        class="w-9 h-9 rounded-full bg-black/5 dark:bg-white/10 hover:bg-brand-orange hover:text-white text-brand-dark dark:text-white flex items-center justify-center text-sm cursor-pointer transition active:scale-90"
      >
        <i class="fa-solid fa-plus"></i>
      </button>
    </div>
  `;
}

function renderReactionEmojiPickerHtml(): string {
  if (!isReactionEmojiPickerOpen || selectedMessageIds.size !== 1) return '';
  const emojis =
    reactionEmojiCategory === 'recent'
      ? getRecentReactionEmojis()
      : REACTION_EMOJI_CATEGORIES[reactionEmojiCategory];
  const tabs: Array<{ id: 'recent' | 'faces' | 'cats' | 'hands'; icon: string; label: string }> = [
    { id: 'recent', icon: 'fa-regular fa-clock', label: 'الأخيرة' },
    { id: 'faces', icon: 'fa-regular fa-face-smile', label: 'وجوه' },
    { id: 'cats', icon: 'fa-solid fa-cat', label: 'قطط وقلوب' },
    { id: 'hands', icon: 'fa-regular fa-thumbs-up', label: 'إيماءات' },
  ];
  return `
    <div id="chat-emoji-picker-backdrop" class="fixed inset-0 z-[92] bg-black/35 flex items-end justify-center animate-fade-in" dir="rtl">
      <div class="w-full max-w-md rounded-t-[28px] bg-[#FFFDF8] dark:bg-[#27201B] border-t-2 border-x-2 border-brand-peachBorder dark:border-warm-darkBorder p-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl space-y-2.5 animate-slide-up">
        <div class="flex items-center justify-between gap-2">
          <div id="chat-emoji-picker-tabs" class="relative flex items-center gap-1 bg-black/5 dark:bg-white/5 p-1 rounded-full overflow-x-auto no-scrollbar">
            ${tabs
              .map(
                (t) => `
                  <button
                    type="button"
                    data-emoji-tab="${t.id}"
                    class="relative z-10 px-3 h-8 rounded-full text-[11px] font-black flex items-center gap-1 cursor-pointer transition font-baloo whitespace-nowrap ${
                      reactionEmojiCategory === t.id ? 'bg-brand-orange text-white' : 'text-brand-dark/80 dark:text-[#D1C7BD]'
                    }"
                  >
                    <i class="${t.icon} text-xs"></i>
                    <span>${t.label}</span>
                  </button>
                `
              )
              .join('')}
          </div>
          <button id="close-emoji-picker-btn" type="button" aria-label="إغلاق منتقي الإيموجي" class="w-8 h-8 rounded-full bg-black/5 dark:bg-white/10 text-brand-dark dark:text-white flex items-center justify-center cursor-pointer shrink-0">
            <i class="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>
        <div class="grid grid-cols-6 gap-1.5 max-h-52 overflow-y-auto py-1">
          ${emojis
            .map(
              (emoji) => `
                <button
                  type="button"
                  data-picker-emoji="${escapeAttr(emoji)}"
                  class="chat-emoji-picker-item h-10 rounded-xl hover:bg-brand-orange/15 flex items-center justify-center text-2xl cursor-pointer transition active:scale-90"
                  aria-label="${escapeAttr(emoji)}"
                >${emoji}</button>
              `
            )
            .join('')}
        </div>
      </div>
    </div>
  `;
}

function clearChatSelection(conv?: Conversation | null): void {
  selectedMessageIds.clear();
  reactionBarAnchor = null;
  isReactionEmojiPickerOpen = false;
  selectionDeleteConfirmArmed = false;
  if (activeSelectionKeyHandler && typeof document !== 'undefined') {
    document.removeEventListener('keydown', activeSelectionKeyHandler);
    activeSelectionKeyHandler = null;
  }
  if (conv) updateChatSelectionUiInPlace(conv);
}

function selectSingleMessageWithReactions(
  conv: Conversation,
  msgId: string,
  anchorX?: number,
  anchorY?: number
): void {
  selectedMessageIds = new Set([msgId]);
  selectionDeleteConfirmArmed = false;
  const row = document.querySelector<HTMLElement>(`#chat-messages-list [data-msg-id="${msgId}"]`);
  const rect = row?.getBoundingClientRect();
  reactionBarAnchor = {
    msgId,
    x: anchorX ?? (rect ? rect.left + rect.width / 2 : 180),
    y: anchorY ?? (rect ? rect.top : 240),
  };
  isReactionEmojiPickerOpen = false;
  updateChatSelectionUiInPlace(conv);
}

function toggleMessageInSelection(
  conv: Conversation,
  msgId: string,
  anchorX?: number,
  anchorY?: number
): void {
  if (selectedMessageIds.has(msgId)) {
    selectedMessageIds.delete(msgId);
  } else {
    selectedMessageIds.add(msgId);
  }
  selectionDeleteConfirmArmed = false;
  if (selectedMessageIds.size === 0) {
    clearChatSelection(conv);
    return;
  }
  if (selectedMessageIds.size === 1) {
    const onlyId = Array.from(selectedMessageIds)[0];
    const row = document.querySelector<HTMLElement>(`#chat-messages-list [data-msg-id="${onlyId}"]`);
    const rect = row?.getBoundingClientRect();
    reactionBarAnchor = {
      msgId: onlyId,
      x: anchorX ?? (rect ? rect.left + rect.width / 2 : 180),
      y: anchorY ?? (rect ? rect.top : 240),
    };
  } else {
    reactionBarAnchor = null;
    isReactionEmojiPickerOpen = false;
  }
  updateChatSelectionUiInPlace(conv);
}

function updateChatSelectionUiInPlace(conv: Conversation): void {
  const selectionBar = document.getElementById('chat-header-selection-bar');
  const normalHeader = document.getElementById('chat-header-normal');
  const countEl = document.getElementById('chat-selection-count');
  const replyBtn = document.getElementById('chat-selection-reply-btn');
  const copyBtn = document.getElementById('chat-selection-copy-btn');
  const editBtn = document.getElementById('chat-selection-edit-btn');
  const deleteBtn = document.getElementById('chat-selection-delete-btn');
  const reportBtn = document.getElementById('chat-selection-report-btn');

  const selectedMsgs = conv.messages.filter(
    (m) => selectedMessageIds.has(m.id) && !m.deletedAt && m.senderId !== 'system'
  );
  const count = selectedMsgs.length;
  const isActive = count > 0;

  if (selectionBar) {
    selectionBar.classList.toggle('hidden', !isActive);
    selectionBar.classList.toggle('flex', isActive);
  }
  if (normalHeader) {
    normalHeader.classList.toggle('hidden', isActive);
    normalHeader.classList.toggle('flex', !isActive);
  }
  if (countEl) countEl.textContent = String(count);

  const single = count === 1 ? selectedMsgs[0] : null;
  const canReply = Boolean(single && !conv.isFrozen);
  const canCopy = selectedMsgs.some((m) => Boolean(m.text?.trim()));
  const canEdit = Boolean(single && !conv.isFrozen && canEditChatMessage(single));
  const canDelete = selectedMsgs.length > 0 && selectedMsgs.every((m) => m.isFromUser);
  const canReport = Boolean(single && !single.isFromUser);

  replyBtn?.classList.toggle('hidden', !canReply);
  copyBtn?.classList.toggle('hidden', !canCopy);
  editBtn?.classList.toggle('hidden', !canEdit);
  deleteBtn?.classList.toggle('hidden', !canDelete);
  reportBtn?.classList.toggle('hidden', !canReport);

  // Sync row/bubble selected visual highlight in place
  document.querySelectorAll<HTMLElement>('#chat-messages-list > [data-msg-id]').forEach((row) => {
    const id = row.getAttribute('data-msg-id') || '';
    const sel = selectedMessageIds.has(id);
    row.classList.toggle('is-selected', sel);
    row.querySelector('.chat-msg-bubble')?.classList.toggle('is-selected', sel);
  });

  // Update floating Reactions Bar with origin-aware animation
  const reactionSlot = document.getElementById('chat-reaction-bar-slot');
  if (reactionSlot) {
    reactionSlot.innerHTML = renderReactionBarOverlayHtml(conv);
    const barEl = document.getElementById('chat-reaction-bar');
    if (barEl && reactionBarAnchor) {
      applyMenuTransformOrigin(barEl, reactionBarAnchor.x, reactionBarAnchor.y);
      barEl.querySelectorAll<HTMLButtonElement>('[data-quick-reaction]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const emoji = btn.getAttribute('data-quick-reaction');
          const msgId = reactionBarAnchor?.msgId;
          if (!emoji || !msgId) return;
          recordRecentReactionEmoji(emoji);
          if (emoji === '🧡') triggerLiquidHeart(btn);
          else triggerToggleSquash(btn);
          void state.toggleMessageReaction(conv.id, msgId, emoji);
          window.setTimeout(() => clearChatSelection(conv), emoji === '🧡' ? 220 : 80);
        });
      });
      document.getElementById('chat-reaction-more-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        isReactionEmojiPickerOpen = true;
        updateChatSelectionUiInPlace(conv);
      });
    }
  }

  // Update Emoji Picker overlay + sliding pill category tabs
  const emojiSlot = document.getElementById('chat-emoji-picker-slot');
  if (emojiSlot) {
    emojiSlot.innerHTML = renderReactionEmojiPickerHtml();
    const tabsWrap = document.getElementById('chat-emoji-picker-tabs');
    const activeTabBtn = tabsWrap?.querySelector<HTMLElement>(`[data-emoji-tab="${reactionEmojiCategory}"]`) || null;
    if (tabsWrap && activeTabBtn) updateSlidingPillTransform(tabsWrap, activeTabBtn);

    document.getElementById('close-emoji-picker-btn')?.addEventListener('click', () => {
      isReactionEmojiPickerOpen = false;
      updateChatSelectionUiInPlace(conv);
    });
    document.getElementById('chat-emoji-picker-backdrop')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) {
        isReactionEmojiPickerOpen = false;
        updateChatSelectionUiInPlace(conv);
      }
    });
    emojiSlot.querySelectorAll<HTMLButtonElement>('[data-emoji-tab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        const nextCat = tabBtn.getAttribute('data-emoji-tab') as 'recent' | 'faces' | 'cats' | 'hands' | null;
        if (!nextCat) return;
        reactionEmojiCategory = nextCat;
        updateChatSelectionUiInPlace(conv);
      });
    });
    emojiSlot.querySelectorAll<HTMLButtonElement>('[data-picker-emoji]').forEach((itemBtn) => {
      itemBtn.addEventListener('click', () => {
        const emoji = itemBtn.getAttribute('data-picker-emoji');
        const msgId = reactionBarAnchor?.msgId || Array.from(selectedMessageIds)[0];
        if (!emoji || !msgId) return;
        recordRecentReactionEmoji(emoji);
        if (emoji === '🧡') triggerLiquidHeart(itemBtn);
        void state.toggleMessageReaction(conv.id, msgId, emoji);
        clearChatSelection(conv);
      });
    });
  }

  // Keyboard Escape handler
  if (activeSelectionKeyHandler && typeof document !== 'undefined') {
    document.removeEventListener('keydown', activeSelectionKeyHandler);
    activeSelectionKeyHandler = null;
  }
  if (isActive && typeof document !== 'undefined') {
    activeSelectionKeyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isReactionEmojiPickerOpen) {
          isReactionEmojiPickerOpen = false;
          updateChatSelectionUiInPlace(conv);
        } else {
          clearChatSelection(conv);
        }
      }
    };
    document.addEventListener('keydown', activeSelectionKeyHandler);
  }
}

function bindChatSelectionHeaderEvents(conv: Conversation): void {
  document.getElementById('chat-selection-cancel-btn')?.addEventListener('click', () => {
    clearChatSelection(conv);
  });

  document.getElementById('chat-selection-reply-btn')?.addEventListener('click', () => {
    const onlyId = selectedMessageIds.size === 1 ? Array.from(selectedMessageIds)[0] : null;
    const msg = onlyId ? conv.messages.find((m) => m.id === onlyId) : null;
    clearChatSelection(conv);
    if (!msg || conv.isFrozen || msg.deletedAt || msg.senderId === 'system') return;
    activeReplyTarget = {
      messageId: msg.id,
      senderName: msg.isFromUser ? 'أنت' : conv.otherUserName,
      text: getMessagePreviewSnippet(msg),
      type: msg.type || 'text',
    };
    editingMessageState = null;
    updateEditMessageBarInPlace(conv);
    updateReplyPreviewBarInPlace();
    document.getElementById('chat-message-input')?.focus();
  });

  document.getElementById('chat-selection-copy-btn')?.addEventListener('click', () => {
    const selectedTexts = conv.messages
      .filter((m) => selectedMessageIds.has(m.id) && !m.deletedAt && m.text?.trim())
      .map((m) => m.text!.trim());
    if (selectedTexts.length > 0) {
      copyTextToClipboard(selectedTexts.join('\n'));
    }
    clearChatSelection(conv);
  });

  document.getElementById('chat-selection-edit-btn')?.addEventListener('click', () => {
    const onlyId = selectedMessageIds.size === 1 ? Array.from(selectedMessageIds)[0] : null;
    const msg = onlyId ? conv.messages.find((m) => m.id === onlyId) : null;
    clearChatSelection(conv);
    if (!msg || !canEditChatMessage(msg)) return;
    editingMessageState = { msgId: msg.id, text: msg.text || '' };
    activeReplyTarget = null;
    updateReplyPreviewBarInPlace();
    updateEditMessageBarInPlace(conv);
    const editInput = document.getElementById('chat-edit-input') as HTMLInputElement | null;
    editInput?.focus();
  });

  const deleteBtn = document.getElementById('chat-selection-delete-btn');
  if (activeDeleteHoldCleanup) {
    activeDeleteHoldCleanup();
    activeDeleteHoldCleanup = null;
  }
  const executeBulkDelete = () => {
    const ids = conv.messages
      .filter((m) => selectedMessageIds.has(m.id) && m.isFromUser && !m.deletedAt && m.senderId !== 'system')
      .map((m) => m.id);
    clearChatSelection(conv);
    for (const id of ids) {
      void state.softDeleteMessage(conv.id, id);
    }
  };
  if (deleteBtn) {
    activeDeleteHoldCleanup = attachHoldToConfirm(deleteBtn, executeBulkDelete, {
      holdMs: 650,
      onFallbackTap: () => {
        if (selectionDeleteConfirmArmed) {
          selectionDeleteConfirmArmed = false;
          executeBulkDelete();
        } else {
          selectionDeleteConfirmArmed = true;
          showMobileToast('اضغط مطوّلًا على سلة الحذف أو اضغط تاني للتأكيد', 'danger', 2200);
          window.setTimeout(() => {
            selectionDeleteConfirmArmed = false;
          }, 3000);
        }
      },
    });
  }

  document.getElementById('chat-selection-report-btn')?.addEventListener('click', () => {
    const onlyId = selectedMessageIds.size === 1 ? Array.from(selectedMessageIds)[0] : null;
    const msg = onlyId ? conv.messages.find((m) => m.id === onlyId) : null;
    clearChatSelection(conv);
    if (!msg || msg.isFromUser || msg.senderId === 'system' || msg.deletedAt) return;
    state.setPendingReportTarget({
      targetUserId: conv.otherUserId,
      targetUserName: conv.otherUserName,
      targetUserAvatar: conv.otherUserAvatar || undefined,
      targetType: 'message',
      petId: conv.petId || undefined,
      petName: conv.petName || undefined,
      conversationId: conv.id,
      reportedMessageId: msg.id,
    });
  });
}
