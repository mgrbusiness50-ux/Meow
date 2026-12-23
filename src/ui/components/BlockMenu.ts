import { state } from '../../state.ts';
import {
  PendingBlockTarget,
  PendingReportTarget,
  ReportReason,
  ReportTargetType,
} from '../../types.ts';
import {
  escapeAttr,
  escapeHtml,
  sanitizeImageSrc,
  validateUploadedFile,
} from '../../utils/sanitize.ts';

export interface ThreeDotsMenuOptions {
  userId: string;
  userName: string;
  userAvatar?: string;
  petId?: string;
  petName?: string;
  conversationId?: string;
  isPinned?: boolean;
  showPinActions?: boolean;
  showDeleteConversation?: boolean;
  reportTargetType?: 'pet' | 'chat' | 'request';
  buttonClass?: string;
  dropdownAlign?: 'left' | 'right';
}

const REPORT_REASONS: { id: ReportReason; label: string }[] = [
  { id: 'inappropriate_content', label: 'محتوى غير لائق أو مسيء' },
  { id: 'fraud_or_misleading', label: 'احتيال أو معلومات مضللة' },
  { id: 'unsafe_animal_care', label: 'إساءة معاملة أو عدم أمان للحيوان' },
  { id: 'spam_or_harassment', label: 'إزعاج أو رسائل متكررة' },
  { id: 'other', label: 'سبب آخر' },
];

const PET_REPORT_SCOPES: { id: ReportTargetType; label: string }[] = [
  { id: 'pet', label: 'ملف / إعلان' },
  { id: 'content', label: 'صور / محتوى' },
  { id: 'user', label: 'حساب المستخدم' },
];

let selectedReportReason: ReportReason = 'inappropriate_content';
let selectedReportScope: ReportTargetType | null = null;
let draftReportDetails = '';
let pendingReportAttachmentFile: File | null = null;
let pendingReportAttachmentPreviewUrl = '';

function clearPendingReportAttachment(): void {
  if (
    pendingReportAttachmentPreviewUrl &&
    pendingReportAttachmentPreviewUrl.startsWith('blob:')
  ) {
    try {
      URL.revokeObjectURL(pendingReportAttachmentPreviewUrl);
    } catch {
      // Ignore revoke error
    }
  }
  pendingReportAttachmentFile = null;
  pendingReportAttachmentPreviewUrl = '';
}

export function renderThreeDotsMenu(opts: ThreeDotsMenuOptions): string {
  const alignClass = opts.dropdownAlign === 'right' ? 'right-0' : 'left-0';
  const rawBtnClass =
    opts.buttonClass ||
    'w-9 h-9 min-w-[36px] min-h-[36px] bg-transparent border-0 rounded-none shadow-none ring-0 p-0 text-white inline-flex items-center justify-center leading-none transition-all cursor-pointer active:scale-90 opacity-95 hover:opacity-100 drop-shadow-[0_1px_3px_rgba(0,0,0,0.75)]';
  const btnClass = rawBtnClass
    .replace(/\brounded-(?:full|xl|2xl|lg|md|sm)\b/g, '')
    .replace(/\bbg-black\/\d+\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const targetType = opts.reportTargetType || (opts.conversationId ? 'chat' : 'pet');

  return `
    <div class="meow-more-menu-container relative inline-flex items-center justify-center">
      <button
        type="button"
        aria-label="خيارات إضافية"
        title="خيارات"
        class="meow-more-btn bg-transparent border-0 rounded-none shadow-none ring-0 p-0 inline-flex items-center justify-center leading-none ${btnClass}"
      >
        <span class="inline-flex items-center justify-center w-5 h-5 leading-none pointer-events-none">
          <i class="fa-solid fa-ellipsis-vertical text-base leading-none pointer-events-none"></i>
        </span>
      </button>

      <div
        class="meow-more-dropdown hidden absolute top-full ${alignClass} mt-1.5 min-w-[186px] rounded-2xl bg-white border border-brand-peachBorder shadow-2xl py-1.5 px-1.5 z-[65] text-right space-y-0.5"
        role="menu"
      >
        ${
          opts.showPinActions && opts.conversationId
            ? `
            <button
              type="button"
              class="meow-pin-conv-btn w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-black text-brand-dark hover:bg-brand-orange/10 hover:text-brand-orange transition-colors cursor-pointer font-baloo text-right"
              data-pin-conversation-id="${escapeAttr(opts.conversationId)}"
              role="menuitem"
            >
              <i class="fa-solid fa-thumbtack text-xs shrink-0 ${opts.isPinned ? 'text-brand-orange' : ''}"></i>
              <span>${opts.isPinned ? 'إلغاء تثبيت المحادثة' : 'تثبيت المحادثة'}</span>
            </button>
            `
            : ''
        }

        <button
          type="button"
          class="meow-report-action-btn w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-black text-amber-700 hover:bg-amber-50 transition-colors cursor-pointer font-baloo text-right"
          data-report-user-id="${escapeAttr(opts.userId)}"
          data-report-user-name="${escapeAttr(opts.userName)}"
          data-report-user-avatar="${escapeAttr(opts.userAvatar || '')}"
          data-report-pet-id="${escapeAttr(opts.petId || '')}"
          data-report-pet-name="${escapeAttr(opts.petName || '')}"
          data-report-conversation-id="${escapeAttr(opts.conversationId || '')}"
          data-report-target-type="${escapeAttr(targetType)}"
          role="menuitem"
        >
          <i class="fa-solid fa-flag text-xs shrink-0"></i>
          <span>إبلاغ</span>
        </button>

        <button
          type="button"
          class="meow-block-action-btn w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-black text-red-600 hover:bg-red-50 transition-colors cursor-pointer font-baloo text-right"
          data-block-user-id="${escapeAttr(opts.userId)}"
          data-block-user-name="${escapeAttr(opts.userName)}"
          data-block-user-avatar="${escapeAttr(opts.userAvatar || '')}"
          data-block-pet-name="${escapeAttr(opts.petName || '')}"
          role="menuitem"
        >
          <i class="fa-solid fa-ban text-xs shrink-0"></i>
          <span>حظر</span>
        </button>

        ${
          opts.showDeleteConversation && opts.conversationId
            ? `
            <div class="my-1 border-t border-brand-peachBorder/50"></div>
            <button
              type="button"
              class="meow-delete-conv-btn w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-black text-red-600 hover:bg-red-50 transition-colors cursor-pointer font-baloo text-right"
              data-delete-conversation-id="${escapeAttr(opts.conversationId)}"
              role="menuitem"
            >
              <i class="fa-solid fa-trash-can text-xs shrink-0"></i>
              <span>حذف المحادثة</span>
            </button>
            `
            : ''
        }
      </div>
    </div>
  `;
}

const FLOATING_MENU_PORTAL_ID = 'meow-floating-menu-portal';

interface OpenMenuState {
  dropdown: HTMLElement;
  btn: HTMLButtonElement;
  placeholderParent: HTMLElement;
  nextSibling: ChildNode | null;
  dropdownAlign: 'left' | 'right';
}

let activeOpenMenu: OpenMenuState | null = null;
let floatingGlobalListenersBound = false;

function getOrCreateFloatingMenuPortal(): HTMLElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  let portal = document.getElementById(FLOATING_MENU_PORTAL_ID);
  if (!portal) {
    portal = document.createElement('div');
    portal.id = FLOATING_MENU_PORTAL_ID;
    portal.className = 'fixed inset-0 pointer-events-none z-[120]';
    document.body.appendChild(portal);
  }
  return portal;
}

function positionFloatingDropdown(
  btn: HTMLButtonElement,
  dropdown: HTMLElement,
  dropdownAlign: 'left' | 'right'
): void {
  if (typeof window === 'undefined') return;
  const vw = window.innerWidth || document.documentElement?.clientWidth || 390;
  const vh = window.innerHeight || document.documentElement?.clientHeight || 760;
  const btnRect = btn.getBoundingClientRect();
  const ddRect = dropdown.getBoundingClientRect();
  const menuWidth = Math.max(ddRect.width || 0, 192);
  const menuHeight = Math.max(ddRect.height || 0, 150);

  let left =
    dropdownAlign === 'right'
      ? btnRect.right - menuWidth
      : btnRect.left;
  left = Math.max(12, Math.min(left, vw - menuWidth - 12));

  const spaceBelow = vh - btnRect.bottom - 12;
  const spaceAbove = btnRect.top - 12;
  let top = btnRect.bottom + 6;
  if (spaceBelow < menuHeight && spaceAbove > spaceBelow) {
    top = Math.max(12, btnRect.top - menuHeight - 6);
  } else {
    top = Math.min(Math.max(12, top), Math.max(12, vh - menuHeight - 12));
  }

  dropdown.style.position = 'fixed';
  dropdown.style.top = `${Math.round(top)}px`;
  dropdown.style.left = `${Math.round(left)}px`;
  dropdown.style.right = 'auto';
  dropdown.style.bottom = 'auto';
  dropdown.style.marginTop = '0px';
  dropdown.style.zIndex = '121';
}

function ensureFloatingMenuGlobalListeners(): void {
  if (floatingGlobalListenersBound || typeof window === 'undefined') return;
  floatingGlobalListenersBound = true;
  window.addEventListener(
    'scroll',
    () => {
      if (activeOpenMenu) {
        closeAllThreeDotsDropdowns();
      }
    },
    { capture: true, passive: true }
  );
  window.addEventListener('resize', () => {
    if (activeOpenMenu) {
      closeAllThreeDotsDropdowns();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeOpenMenu) {
      closeAllThreeDotsDropdowns();
    }
  });
}

export function closeAllThreeDotsDropdowns(): void {
  if (activeOpenMenu) {
    const { dropdown, placeholderParent, nextSibling } = activeOpenMenu;
    dropdown.classList.add('hidden');
    dropdown.classList.remove('pointer-events-auto');
    dropdown.style.position = '';
    dropdown.style.top = '';
    dropdown.style.left = '';
    dropdown.style.right = '';
    dropdown.style.bottom = '';
    dropdown.style.marginTop = '';
    dropdown.style.zIndex = '';
    if (placeholderParent.isConnected) {
      if (nextSibling && nextSibling.parentNode === placeholderParent) {
        placeholderParent.insertBefore(dropdown, nextSibling);
      } else {
        placeholderParent.appendChild(dropdown);
      }
    } else if (dropdown.parentElement?.id === FLOATING_MENU_PORTAL_ID) {
      dropdown.remove();
    }
    activeOpenMenu = null;
  }

  const portal =
    typeof document !== 'undefined'
      ? document.getElementById(FLOATING_MENU_PORTAL_ID)
      : null;
  if (portal) {
    portal.innerHTML = '';
  }

  const dropdowns = document.querySelectorAll<HTMLElement>('.meow-more-dropdown');
  dropdowns.forEach((dd) => dd.classList.add('hidden'));
  const elevatedCards = document.querySelectorAll<HTMLElement>('.meow-menu-elevated-card');
  elevatedCards.forEach((card) => card.classList.remove('meow-menu-elevated-card', 'z-40'));
}

export function attachThreeDotsMenuEvents(scope: ParentNode = document): void {
  ensureFloatingMenuGlobalListeners();

  const moreBtns = scope.querySelectorAll<HTMLButtonElement>('.meow-more-btn');
  moreBtns.forEach((btn) => {
    if (btn.dataset.threeDotsBound === '1') return;
    btn.dataset.threeDotsBound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();

      const container = btn.closest<HTMLElement>('.meow-more-menu-container');
      const dropdown =
        activeOpenMenu?.btn === btn
          ? activeOpenMenu.dropdown
          : container?.querySelector<HTMLElement>('.meow-more-dropdown');
      if (!dropdown || !container) return;

      const wasHidden = dropdown.classList.contains('hidden');
      closeAllThreeDotsDropdowns();
      if (wasHidden) {
        const dropdownAlign: 'left' | 'right' = dropdown.classList.contains('right-0')
          ? 'right'
          : 'left';
        const nextSibling = dropdown.nextSibling;
        const portal = getOrCreateFloatingMenuPortal();
        if (portal) {
          portal.appendChild(dropdown);
          activeOpenMenu = {
            dropdown,
            btn,
            placeholderParent: container,
            nextSibling,
            dropdownAlign,
          };
          dropdown.classList.remove('hidden');
          dropdown.classList.add(
            'pointer-events-auto',
            'bg-white',
            'dark:bg-[#27201B]',
            'dark:border-warm-darkBorder'
          );
          positionFloatingDropdown(btn, dropdown, dropdownAlign);
        } else {
          dropdown.classList.remove('hidden');
        }

        const hostCard = btn.closest<HTMLElement>(
          '.pet-card, .saved-pet-card, .conversation-item-card, .request-item-card'
        );
        if (hostCard) {
          hostCard.classList.add('meow-menu-elevated-card', 'z-40');
        }
      }
    });
  });

  const pinBtns = scope.querySelectorAll<HTMLButtonElement>('.meow-pin-conv-btn');
  pinBtns.forEach((btn) => {
    if (btn.dataset.threeDotsBound === '1') return;
    btn.dataset.threeDotsBound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeAllThreeDotsDropdowns();
      const convId = btn.getAttribute('data-pin-conversation-id') || '';
      if (convId) {
        state.togglePinConversation(convId);
      }
    });
  });

  const deleteConvBtns = scope.querySelectorAll<HTMLButtonElement>('.meow-delete-conv-btn');
  deleteConvBtns.forEach((btn) => {
    if (btn.dataset.threeDotsBound === '1') return;
    btn.dataset.threeDotsBound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeAllThreeDotsDropdowns();
      const convId = btn.getAttribute('data-delete-conversation-id') || '';
      if (convId) {
        state.setPendingDeleteConversationId(convId);
      }
    });
  });

  const reportBtns = scope.querySelectorAll<HTMLButtonElement>('.meow-report-action-btn');
  reportBtns.forEach((btn) => {
    if (btn.dataset.threeDotsBound === '1') return;
    btn.dataset.threeDotsBound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeAllThreeDotsDropdowns();

      const targetUserId = btn.getAttribute('data-report-user-id') || '';
      const targetUserName = btn.getAttribute('data-report-user-name') || 'هذا الحساب';
      const targetUserAvatar = btn.getAttribute('data-report-user-avatar') || '';
      const petId = btn.getAttribute('data-report-pet-id') || '';
      const petName = btn.getAttribute('data-report-pet-name') || '';
      const conversationId = btn.getAttribute('data-report-conversation-id') || '';
      const targetType =
        (btn.getAttribute('data-report-target-type') as 'pet' | 'chat' | 'request') || 'pet';

      if (!targetUserId) return;

      selectedReportReason = 'inappropriate_content';
      selectedReportScope = targetType;
      draftReportDetails = '';
      clearPendingReportAttachment();

      const target: PendingReportTarget = {
        targetUserId,
        targetUserName,
        targetUserAvatar: targetUserAvatar || undefined,
        targetType,
        petId: petId || undefined,
        petName: petName || undefined,
        conversationId: conversationId || undefined,
      };
      state.setPendingReportTarget(target);
    });
  });

  const blockBtns = scope.querySelectorAll<HTMLButtonElement>('.meow-block-action-btn');
  blockBtns.forEach((btn) => {
    if (btn.dataset.threeDotsBound === '1') return;
    btn.dataset.threeDotsBound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeAllThreeDotsDropdowns();

      const userId = btn.getAttribute('data-block-user-id') || '';
      const userName = btn.getAttribute('data-block-user-name') || 'هذا الحساب';
      const userAvatar = btn.getAttribute('data-block-user-avatar') || '';
      const petName = btn.getAttribute('data-block-pet-name') || '';

      if (!userId) return;

      const target: PendingBlockTarget = {
        userId,
        userName,
        userAvatar: userAvatar || undefined,
        petName: petName || undefined,
      };
      state.setPendingBlockTarget(target);
    });
  });
}

export function renderBlockConfirmModal(): string {
  const target = state.getPendingBlockTarget();
  if (!target) return '';

  return `
    <div id="meow-block-confirm-backdrop" class="fixed inset-0 z-[90] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div class="bg-white w-full max-w-sm rounded-t-[32px] sm:rounded-[28px] p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl border-t-2 sm:border-2 border-red-200 space-y-4 animate-slide-up sm:animate-scale-up text-right">
        <div class="sm:hidden flex justify-center -mt-2 pb-1">
          <span class="w-12 h-1.5 rounded-full bg-red-100"></span>
        </div>
        
        <div class="flex items-center gap-3 pb-3 border-b border-red-100">
          <div class="w-12 h-12 rounded-2xl bg-red-500/15 text-red-600 flex items-center justify-center text-xl shrink-0">
            <i class="fa-solid fa-ban"></i>
          </div>
          <div class="min-w-0">
            <h3 class="text-lg font-black font-baloo text-brand-dark leading-tight m-0">
              تأكيد الحظر
            </h3>
            <p class="text-xs font-bold text-brand-subtleGray m-0 mt-0.5 truncate">
              ${escapeHtml(target.userName)}
            </p>
          </div>
        </div>

        <p class="text-xs sm:text-sm font-semibold text-brand-dark/90 leading-relaxed">
          متأكد إنك عايز تحظر <strong class="text-red-600">${escapeHtml(target.userName)}</strong>؟
          هتتمنع المحادثات بينكم ومش هتظهرلك حيوانات أو محادثات الحساب ده بعد كده، وتقدر تفك الحظر بعدين من الإعدادات.
        </p>

        <div class="grid grid-cols-2 gap-3 pt-1">
          <button
            id="confirm-block-user-btn"
            type="button"
            class="h-12 rounded-full bg-red-600 hover:bg-red-700 text-white font-black text-sm shadow-soft transition-all active:scale-95 cursor-pointer font-baloo"
          >
            تأكيد الحظر
          </button>
          <button
            id="cancel-block-user-btn"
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

export function attachBlockConfirmModalEvents(): void {
  const backdrop = document.getElementById('meow-block-confirm-backdrop');
  const cancelBtn = document.getElementById('cancel-block-user-btn');
  const confirmBtn = document.getElementById('confirm-block-user-btn');

  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      state.setPendingBlockTarget(null);
    });
  }

  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        state.setPendingBlockTarget(null);
      }
    });
  }

  if (confirmBtn) {
    confirmBtn.addEventListener('click', () => {
      state.confirmPendingBlock();
    });
  }
}

export function renderReportModal(): string {
  const target = state.getPendingReportTarget();
  if (!target) return '';

  const activeScope: ReportTargetType =
    selectedReportScope || target.targetType || 'pet';
  const showPetScopeSelector =
    target.targetType === 'pet' || target.targetType === 'user' || target.targetType === 'content';
  const isChatOrMessageReport =
    target.targetType === 'chat' || target.targetType === 'message';

  const contextLabel =
    target.targetType === 'message'
      ? `رسالة في المحادثة مع ${target.targetUserName}`
      : target.targetType === 'chat'
      ? `المحادثة مع ${target.targetUserName}`
      : target.targetType === 'request'
      ? `طلب التواصل من ${target.targetUserName}`
      : target.targetType === 'user'
      ? `حساب ${target.targetUserName}`
      : target.petName
      ? `ملف ${target.petName} (${target.targetUserName})`
      : target.targetUserName;

  return `
    <div id="meow-report-modal-backdrop" class="fixed inset-0 z-[95] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div class="bg-white w-full max-w-sm rounded-t-[32px] sm:rounded-[28px] p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl border-t-2 sm:border-2 border-brand-peachBorder space-y-4 animate-slide-up sm:animate-scale-up text-right max-h-[90dvh] overflow-y-auto overscroll-contain">
        <div class="sm:hidden flex justify-center -mt-2 pb-1">
          <span class="w-12 h-1.5 rounded-full bg-brand-peachBorder"></span>
        </div>

        <div class="flex items-center justify-between gap-2 pb-3 border-b border-brand-peachBorder/50">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center text-lg shrink-0">
              <i class="fa-solid fa-flag"></i>
            </div>
            <div class="min-w-0">
              <h3 class="text-lg font-black font-baloo text-brand-dark leading-tight m-0">
                تقديم بلاغ
              </h3>
              <p class="text-xs font-bold text-brand-subtleGray m-0 mt-0.5 truncate">
                ${escapeHtml(contextLabel)}
              </p>
            </div>
          </div>
          <button
            id="close-report-modal-btn"
            type="button"
            class="w-10 h-10 rounded-full bg-brand-peachBorder/30 text-brand-dark flex items-center justify-center text-sm cursor-pointer hover:bg-brand-orange hover:text-white transition shrink-0"
            aria-label="إغلاق"
          >
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div id="report-error-msg" class="hidden bg-red-50 border border-red-200 text-red-700 px-3.5 py-2.5 rounded-2xl text-xs font-bold"></div>

        ${
          showPetScopeSelector
            ? `
            <div class="space-y-1.5">
              <p class="text-xs font-black text-brand-dark font-baloo m-0">البلاغ بخصوص</p>
              <div class="grid grid-cols-3 gap-1.5">
                ${PET_REPORT_SCOPES.map(
                  (sc) => `
                  <button
                    type="button"
                    data-report-scope="${sc.id}"
                    class="report-scope-option-btn h-9 px-2 rounded-xl border text-[11px] font-black transition cursor-pointer font-baloo ${
                      activeScope === sc.id
                        ? 'border-brand-orange bg-[#fff5ea] text-brand-orange'
                        : 'border-brand-peachBorder/70 bg-white text-brand-dark hover:bg-brand-peachBorder/15'
                    }"
                  >
                    ${sc.label}
                  </button>
                `
                ).join('')}
              </div>
            </div>
            `
            : ''
        }

        <div class="space-y-2">
          <p class="text-xs font-black text-brand-dark font-baloo m-0">سبب البلاغ</p>
          <div class="space-y-1.5">
            ${REPORT_REASONS.map(
              (r) => `
              <button
                type="button"
                data-report-reason="${r.id}"
                class="report-reason-option-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl border text-xs sm:text-sm font-bold transition cursor-pointer font-baloo text-right ${
                  selectedReportReason === r.id
                    ? 'border-brand-orange bg-[#fff5ea] text-brand-orange'
                    : 'border-brand-peachBorder/70 bg-white text-brand-dark hover:bg-brand-peachBorder/15'
                }"
              >
                <span>${r.label}</span>
                <i class="${
                  selectedReportReason === r.id
                    ? 'fa-solid fa-circle-check text-brand-orange'
                    : 'fa-regular fa-circle text-brand-subtleGray'
                }"></i>
              </button>
            `
            ).join('')}
          </div>
        </div>

        ${
          isChatOrMessageReport
            ? `
            <p class="text-[11px] font-bold text-brand-subtleGray bg-[#FFF9E9]/70 border border-brand-peachBorder/60 rounded-2xl px-3 py-2 m-0 leading-relaxed">
              لحفظ خصوصيتك: ما بنبعتش رسايل المحادثة تلقائيًا. بنبعت فقط البلاغ واللقطة اللي تختار ترفقها.
            </p>
            `
            : ''
        }

        <div class="space-y-1.5">
          <label for="report-details-textarea" class="block text-xs font-black text-brand-dark font-baloo">
            تفاصيل زيادة (اختياري)
          </label>
          <textarea
            id="report-details-textarea"
            rows="3"
            maxlength="3000"
            placeholder="اكتب أي تفاصيل تساعدنا نراجع البلاغ..."
            class="w-full rounded-2xl border-2 border-brand-peachBorder/80 bg-[#FFF9E9]/60 p-3 text-xs sm:text-sm font-semibold text-brand-dark placeholder-brand-subtleGray focus:outline-none focus:border-brand-orange font-baloo resize-none"
          >${escapeHtml(draftReportDetails)}</textarea>
        </div>

        <div class="space-y-2">
          <input
            type="file"
            id="report-attachment-input"
            accept="image/*"
            class="hidden"
          />
          <div class="flex items-center justify-between gap-2">
            <button
              type="button"
              id="report-attachment-trigger"
              class="h-10 px-3.5 rounded-2xl bg-white border-2 border-dashed border-brand-peachBorder hover:border-brand-orange text-brand-dark hover:text-brand-orange text-xs font-black flex items-center gap-2 transition cursor-pointer font-baloo"
            >
              <i class="fa-regular fa-image text-brand-orange"></i>
              <span>ترفق لقطة شاشة؟ (اختياري)</span>
            </button>
            <span class="text-[11px] font-bold text-brand-subtleGray">لحد 12 ميجابايت</span>
          </div>

          <div
            id="report-attachment-preview-box"
            class="${pendingReportAttachmentPreviewUrl ? 'flex' : 'hidden'} items-center justify-between gap-2.5 p-2.5 rounded-2xl bg-[#FFF9E9]/60 border border-brand-peachBorder shadow-sm"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <img
                id="report-attachment-preview-img"
                src="${escapeAttr(sanitizeImageSrc(pendingReportAttachmentPreviewUrl, ''))}"
                alt="معاينة لقطة الشاشة"
                class="w-12 h-12 rounded-xl object-cover border border-brand-peachBorder shrink-0"
              />
              <span id="report-attachment-file-name" class="text-xs font-bold text-brand-dark truncate">
                ${escapeHtml(pendingReportAttachmentFile?.name || 'صورة مرفقة')}
              </span>
            </div>
            <button
              type="button"
              id="report-attachment-remove-btn"
              aria-label="إزالة المرفق"
              class="w-8 h-8 rounded-full bg-rose-50 text-rose-600 hover:bg-rose-100 flex items-center justify-center text-xs cursor-pointer shrink-0"
            >
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-3 pt-1">
          <button
            id="submit-report-btn"
            type="button"
            class="h-12 rounded-full bg-brand-orange hover:bg-brand-orangeHover text-white font-black text-sm shadow-soft transition-all active:scale-95 cursor-pointer font-baloo disabled:opacity-60 disabled:cursor-not-allowed"
          >
            ابعت البلاغ
          </button>
          <button
            id="cancel-report-btn"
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

export function attachReportModalEvents(): void {
  const target = state.getPendingReportTarget();
  if (!target) return;

  const backdrop = document.getElementById('meow-report-modal-backdrop');
  const closeBtn = document.getElementById('close-report-modal-btn');
  const cancelBtn = document.getElementById('cancel-report-btn');
  const submitBtn = document.getElementById('submit-report-btn') as HTMLButtonElement | null;
  const errorBox = document.getElementById('report-error-msg');
  const detailsInput = document.getElementById('report-details-textarea') as HTMLTextAreaElement | null;
  const reasonBtns = document.querySelectorAll<HTMLButtonElement>('.report-reason-option-btn');
  const scopeBtns = document.querySelectorAll<HTMLButtonElement>('.report-scope-option-btn');
  const attachInput = document.getElementById('report-attachment-input') as HTMLInputElement | null;
  const attachTrigger = document.getElementById('report-attachment-trigger');
  const attachPreviewBox = document.getElementById('report-attachment-preview-box');
  const attachPreviewImg = document.getElementById(
    'report-attachment-preview-img'
  ) as HTMLImageElement | null;
  const attachFileName = document.getElementById('report-attachment-file-name');
  const attachRemoveBtn = document.getElementById('report-attachment-remove-btn');

  selectedReportScope = selectedReportScope || target.targetType || 'pet';

  const close = () => {
    draftReportDetails = '';
    selectedReportScope = null;
    clearPendingReportAttachment();
    state.setPendingReportTarget(null);
  };

  if (closeBtn) closeBtn.addEventListener('click', close);
  if (cancelBtn) cancelBtn.addEventListener('click', close);
  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
  }

  if (detailsInput) {
    detailsInput.addEventListener('input', () => {
      draftReportDetails = detailsInput.value;
    });
  }

  scopeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const scope = btn.getAttribute('data-report-scope') as ReportTargetType | null;
      if (!scope) return;
      selectedReportScope = scope;
      const currentTarget = state.getPendingReportTarget();
      if (currentTarget) {
        currentTarget.targetType = scope;
      }
      scopeBtns.forEach((other) => {
        const isSel = other.getAttribute('data-report-scope') === scope;
        other.className = `report-scope-option-btn h-9 px-2 rounded-xl border text-[11px] font-black transition cursor-pointer font-baloo ${
          isSel
            ? 'border-brand-orange bg-[#fff5ea] text-brand-orange'
            : 'border-brand-peachBorder/70 bg-white text-brand-dark hover:bg-brand-peachBorder/15'
        }`;
      });
    });
  });

  reasonBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const reason = btn.getAttribute('data-report-reason') as ReportReason | null;
      if (!reason) return;
      selectedReportReason = reason;
      reasonBtns.forEach((other) => {
        const isSel = other.getAttribute('data-report-reason') === reason;
        other.className = `report-reason-option-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl border text-xs sm:text-sm font-bold transition cursor-pointer font-baloo text-right ${
          isSel
            ? 'border-brand-orange bg-[#fff5ea] text-brand-orange'
            : 'border-brand-peachBorder/70 bg-white text-brand-dark hover:bg-brand-peachBorder/15'
        }`;
        const icon = other.querySelector('i');
        if (icon) {
          icon.className = isSel
            ? 'fa-solid fa-circle-check text-brand-orange'
            : 'fa-regular fa-circle text-brand-subtleGray';
        }
      });
    });
  });

  const syncAttachmentUi = () => {
    if (!attachPreviewBox) return;
    if (pendingReportAttachmentFile && (pendingReportAttachmentPreviewUrl || pendingReportAttachmentFile.name)) {
      attachPreviewBox.classList.remove('hidden');
      attachPreviewBox.classList.add('flex');
      if (attachPreviewImg) {
        attachPreviewImg.src = sanitizeImageSrc(pendingReportAttachmentPreviewUrl, '');
      }
      if (attachFileName) {
        attachFileName.textContent = pendingReportAttachmentFile.name || 'صورة مرفقة';
      }
    } else {
      attachPreviewBox.classList.add('hidden');
      attachPreviewBox.classList.remove('flex');
      if (attachPreviewImg) attachPreviewImg.src = '';
      if (attachInput) attachInput.value = '';
    }
  };

  attachTrigger?.addEventListener('click', () => {
    attachInput?.click();
  });

  attachRemoveBtn?.addEventListener('click', () => {
    clearPendingReportAttachment();
    syncAttachmentUi();
  });

  attachInput?.addEventListener('change', () => {
    const file = attachInput.files?.[0];
    if (!file) return;
    const check = validateUploadedFile(file, 'image', { bucket: 'report-attachments' });
    if (!check.valid) {
      if (errorBox) {
        errorBox.textContent = check.errorMessage || 'صيغة الصورة غير مدعومة.';
        errorBox.classList.remove('hidden');
      }
      attachInput.value = '';
      return;
    }
    if (errorBox) {
      errorBox.classList.add('hidden');
      errorBox.textContent = '';
    }
    clearPendingReportAttachment();
    pendingReportAttachmentFile = file;
    pendingReportAttachmentPreviewUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : '';
    syncAttachmentUi();
  });

  if (submitBtn) {
    submitBtn.addEventListener('click', async () => {
      if (submitBtn.disabled) return;
      const matched = REPORT_REASONS.find((r) => r.id === selectedReportReason) || REPORT_REASONS[0];
      const details = detailsInput ? detailsInput.value : draftReportDetails;

      if (errorBox) {
        errorBox.classList.add('hidden');
        errorBox.textContent = '';
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'بنبعت البلاغ...';

      const res = await state.submitReportAsync(matched.id, matched.label, details, {
        attachmentFile: pendingReportAttachmentFile,
      });

      if (!res.success) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'ابعت البلاغ';
        if (errorBox) {
          errorBox.textContent = res.errorMessage || 'تعذر إرسال البلاغ، حاول مرة أخرى.';
          errorBox.classList.remove('hidden');
        }
        return;
      }

      draftReportDetails = '';
      selectedReportScope = null;
      clearPendingReportAttachment();
    });
  }
}

export function renderReportSubmittedToast(): string {
  const notice = state.getLastSubmittedReportNotice();
  if (!notice) return '';

  const isFailedOrPending = notice.emailSent === false && Boolean(notice.warningMessage);
  const borderClass = isFailedOrPending ? 'border-amber-200' : 'border-emerald-200';
  const iconBoxClass = isFailedOrPending
    ? 'bg-amber-500/15 text-amber-600'
    : 'bg-emerald-500/15 text-emerald-600';
  const iconClass = isFailedOrPending ? 'fa-solid fa-inbox' : 'fa-solid fa-circle-check';
  const headline = isFailedOrPending
    ? 'اتحفظ بلاغك في قاعدة البيانات'
    : notice.emailSent === true
    ? 'استلمنا بلاغك واتبعت إشعار للإدارة بنجاح'
    : 'استلمنا بلاغك وهنراجعه في أسرع وقت';

  return `
    <div id="meow-report-notice-toast" class="fixed inset-x-4 z-[96] max-w-md mx-auto bg-white border-2 ${borderClass} rounded-2xl p-4 shadow-xl flex items-start justify-between gap-3 text-right animate-fade-in" style="top: max(1rem, env(safe-area-inset-top));" dir="rtl">
      <div class="flex items-start gap-2.5 min-w-0">
        <div class="w-9 h-9 rounded-xl ${iconBoxClass} flex items-center justify-center shrink-0">
          <i class="${iconClass}"></i>
        </div>
        <div class="min-w-0">
          <p class="text-xs sm:text-sm font-black text-brand-dark font-baloo m-0">
            ${escapeHtml(headline)}
          </p>
          <p class="text-[11px] font-bold text-brand-subtleGray m-0 mt-0.5">
            السبب: ${escapeHtml(notice.reasonLabel)} • بخصوص: ${escapeHtml(notice.targetUserName)}
          </p>
          ${
            isFailedOrPending && notice.warningMessage
              ? `<p class="text-[11px] font-bold text-amber-700 m-0 mt-1">${escapeHtml(notice.warningMessage)}</p>`
              : ''
          }
          ${
            isFailedOrPending && notice.reportId
              ? `
                <button
                  id="retry-report-email-btn"
                  type="button"
                  data-report-id="${escapeAttr(notice.reportId)}"
                  ${notice.isRetrying ? 'disabled' : ''}
                  class="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-[11px] font-black cursor-pointer disabled:opacity-60 font-baloo"
                >
                  <i class="fa-solid ${notice.isRetrying ? 'fa-spinner fa-spin' : 'fa-rotate-right'}"></i>
                  <span>${notice.isRetrying ? 'بنحاول نبعت الإشعار...' : 'إعادة إرسال الإشعار'}</span>
                </button>
              `
              : ''
          }
        </div>
      </div>
      <button
        id="dismiss-report-notice-btn"
        type="button"
        class="w-9 h-9 rounded-full bg-brand-peachBorder/30 text-brand-dark flex items-center justify-center text-sm cursor-pointer shrink-0 hover:bg-brand-orange hover:text-white transition"
        aria-label="إغلاق الإشعار"
      >
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
  `;
}

export function attachReportToastEvents(): void {
  const btn = document.getElementById('dismiss-report-notice-btn');
  if (btn) {
    btn.addEventListener('click', () => {
      state.dismissReportNotice();
    });
  }

  const retryBtn = document.getElementById('retry-report-email-btn') as HTMLButtonElement | null;
  if (retryBtn) {
    retryBtn.addEventListener('click', () => {
      const reportId = retryBtn.getAttribute('data-report-id') || '';
      if (reportId) {
        void state.retryPendingAdminNotification('report', reportId);
      }
    });
  }
}

