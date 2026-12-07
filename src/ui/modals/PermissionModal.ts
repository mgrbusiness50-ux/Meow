import { state } from '../../state.ts';
import {
  ANDROID_SETTINGS_INSTRUCTIONS_AR,
  openAppPermissionsSettings,
  PermissionModalKind,
  PermissionModalPhase,
} from '../../services/permissionPolicyService.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { showMobileToast } from '../../utils/touchGestures.ts';

export interface ActivePermissionModalDescriptor {
  kind: PermissionModalKind;
  phase: PermissionModalPhase;
  feedbackMessage?: string;
}

function getBlockedPermissionCopy(kind: PermissionModalKind): {
  title: string;
  description: string;
  settingsStepHint: string;
  dismissLabel: string;
} {
  if (kind === 'notifications') {
    return {
      title: 'إذن الإشعارات مقفول من إعدادات الهاتف',
      description:
        'نظام Android منع إعادة عرض نافذة الإشعارات تلقائيًا. عشان توصلك تنبيهات الرسائل والطلبات، فعّل الإشعارات من إعدادات التطبيق.',
      settingsStepHint:
        'افتح إعدادات الهاتف ← التطبيقات ← Meow ← الإشعارات، وفعّل السماح بالإشعارات ثم ارجع للتطبيق.',
      dismissLabel: 'إغلاق',
    };
  }

  return {
    title: 'إذن الميكروفون مقفول من إعدادات الهاتف',
    description:
      'نظام Android منع إعادة طلب إذن الميكروفون تلقائيًا. عشان تسجّل رسائل صوتية في الشات، فعّل إذن الميكروفون من إعدادات التطبيق.',
    settingsStepHint:
      'افتح إعدادات الهاتف ← التطبيقات ← Meow ← الأذونات ← الميكروفون، واختر السماح ثم ارجع للتطبيق.',
    dismissLabel: 'متابعة بدون تسجيل صوتي',
  };
}

export function renderPermissionModal(): string {
  const modal = state.getPermissionModalState();
  if (!modal) return '';

  const copy = getBlockedPermissionCopy(modal.kind);

  return `
    <div
      id="permission-modal-backdrop"
      data-permission-kind="${modal.kind}"
      data-permission-phase="permanently-denied"
      class="fixed inset-0 z-[110] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in font-baloo"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="permission-modal-title"
    >
      <div
        id="permission-modal-card"
        class="bg-[#FFF9E9] w-full max-w-sm rounded-t-[32px] rounded-b-none sm:rounded-[34px] px-5 sm:px-6 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:py-6 shadow-2xl border-2 border-b-0 sm:border-b-2 border-[#f2d0a9] text-right space-y-4 max-h-[90dvh] overflow-y-auto"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-start gap-3">
            <div class="w-12 h-12 rounded-2xl border bg-rose-100 border-rose-200 text-rose-600 flex items-center justify-center text-xl shrink-0">
              <i class="fa-solid fa-gear" aria-hidden="true"></i>
            </div>
            <div>
              <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black bg-rose-100 text-rose-700 border border-rose-200">
                مطلوب التفعيل من الإعدادات
              </span>
              <h3 id="permission-modal-title" class="text-lg font-black text-[#1a1612] m-0 mt-1 leading-snug">
                ${escapeHtml(copy.title)}
              </h3>
            </div>
          </div>
          <button
            id="permission-modal-close-x-btn"
            type="button"
            aria-label="إغلاق"
            class="w-9 h-9 rounded-full bg-white border border-[#f2d0a9] text-[#5D4037] flex items-center justify-center hover:border-[#e67e22] hover:text-[#e67e22] transition cursor-pointer active:scale-90 shrink-0"
          >
            <i class="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <p class="text-xs sm:text-sm font-bold text-[#5D4037] m-0 leading-relaxed">
          ${escapeHtml(copy.description)}
        </p>

        <div class="p-3.5 rounded-2xl bg-white border border-[#f2d0a9] text-xs font-bold text-[#5D4037] space-y-1.5 leading-relaxed">
          <p class="font-black text-[#1a1612] m-0">خطوات التفعيل من الهاتف:</p>
          <p class="m-0">${escapeHtml(copy.settingsStepHint || ANDROID_SETTINGS_INSTRUCTIONS_AR)}</p>
        </div>

        ${
          modal.feedbackMessage
            ? `
              <div
                id="permission-modal-feedback"
                role="status"
                class="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold leading-relaxed"
              >
                ${escapeHtml(modal.feedbackMessage)}
              </div>
            `
            : `<div id="permission-modal-feedback" class="hidden"></div>`
        }

        <div class="flex flex-col gap-2 pt-1">
          <button
            id="permission-modal-open-settings-btn"
            type="button"
            class="w-full h-12 rounded-2xl bg-[#e67e22] hover:bg-[#d35400] text-white text-sm font-black shadow-soft transition cursor-pointer active:scale-95 flex items-center justify-center gap-2"
          >
            <i class="fa-solid fa-sliders" aria-hidden="true"></i>
            <span>فتح إعدادات التطبيق</span>
          </button>
          <button
            id="permission-modal-verify-btn"
            type="button"
            class="w-full h-11 rounded-2xl bg-white border-2 border-[#e67e22]/45 text-[#c25e00] hover:bg-[#fff5ea] text-xs sm:text-sm font-black transition cursor-pointer active:scale-95"
          >
            تحققتُ بعد التفعيل
          </button>
          <button
            id="permission-modal-dismiss-btn"
            type="button"
            class="w-full h-11 rounded-2xl bg-white border-2 border-[#f2d0a9] text-[#5D4037] hover:bg-[#fff5ea] text-xs font-black transition cursor-pointer active:scale-95"
          >
            ${escapeHtml(copy.dismissLabel)}
          </button>
        </div>
      </div>
    </div>
  `;
}

export function attachPermissionModalEvents(): void {
  const modal = state.getPermissionModalState();
  if (!modal) return;

  const backdrop = document.getElementById('permission-modal-backdrop');
  const openSettingsBtn = document.getElementById('permission-modal-open-settings-btn');
  const verifyBtn = document.getElementById('permission-modal-verify-btn');
  const dismissBtn = document.getElementById('permission-modal-dismiss-btn');
  const closeXBtn = document.getElementById('permission-modal-close-x-btn');
  const feedbackEl = document.getElementById('permission-modal-feedback');

  if (openSettingsBtn) {
    openSettingsBtn.addEventListener('click', () => {
      void openAppPermissionsSettings(modal.kind).then((res) => {
        if (!res.openedNative) {
          if (feedbackEl) {
            feedbackEl.textContent = res.instructionsAr;
            feedbackEl.className =
              'p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold leading-relaxed';
          }
          showMobileToast(res.instructionsAr, 'default', 4000);
        }
      });
    });
  }

  if (verifyBtn) {
    verifyBtn.addEventListener('click', () => {
      void state.verifyPermissionModalAfterSettings();
    });
  }

  const dismiss = () => {
    state.dismissPermissionModal();
  };

  if (dismissBtn) {
    dismissBtn.addEventListener('click', dismiss);
  }
  if (closeXBtn) {
    closeXBtn.addEventListener('click', dismiss);
  }
  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        dismiss();
      }
    });
  }
}
