import { state } from '../../state.ts';
import { PetStatus } from '../../types.ts';
import { APP_VERSION_INFO } from '../../config/appVersion.ts';
import {
  SAFE_FALLBACK_AVATAR_SVG,
  SAFE_FALLBACK_PET_SVG,
  escapeAttr,
  escapeHtml,
  sanitizeImageSrc,
} from '../../utils/sanitize.ts';
import { attachSheetDragToDismiss, attachSwipeToCloseDrawer } from '../../utils/touchGestures.ts';
import { processImageFileForUpload } from '../../utils/imageUpload.ts';
import type {
  AdminModerationPetItem,
  AdminModerationUserItem,
} from '../../services/accountManagementService.ts';

let activeModalType: 'settings' | 'blocked' | 'contact' | 'notifications' | 'privacy' | 'terms' | null = null;
let isSignOutConfirmOpen = false;
let isSigningOut = false;
let signOutErrorMessage = '';
let isDeleteAccountModalOpen = false;
let deleteAccountOtpSent = false;
let deleteAccountMaskedEmail = '';
let deleteAccountOtpInput = '';
let deleteAccountAcknowledged = false;
let isSendingDeleteOtp = false;
let isConfirmingDeleteAccount = false;
let deleteAccountErrorMessage = '';
let deleteAccountStatusMessage = '';
let deleteAccountCooldownUntilMs = 0;
let deleteAccountCooldownTimer: ReturnType<typeof setInterval> | null = null;

let isAdminModerationOpen = false;
let adminModerationTab: 'users' | 'pets' = 'users';
let adminSearchQuery = '';
let adminLoading = false;
let adminActionBusy = false;
let adminErrorMessage = '';
let adminUsersList: AdminModerationUserItem[] = [];
let adminPetsList: AdminModerationPetItem[] = [];
let adminConfirmTarget: {
  kind: 'user' | 'pet';
  id: string;
  title: string;
  subtitle: string;
} | null = null;
let adminDeleteReasonInput = '';

let isAvatarEditorOpen = false;
let pendingAvatarPreviewDataUrl = '';
let isSavingAvatar = false;
let isProcessingAvatarFile = false;
let avatarErrorMessage = '';
let previousBodyOverflow: string | null = null;

function stopDeleteAccountCooldownTimer(): void {
  if (deleteAccountCooldownTimer !== null) {
    clearInterval(deleteAccountCooldownTimer);
    deleteAccountCooldownTimer = null;
  }
}

function getDeleteAccountRemainingCooldownSec(): number {
  const diff = deleteAccountCooldownUntilMs - Date.now();
  return diff > 0 ? Math.ceil(diff / 1000) : 0;
}

function startDeleteAccountCooldownTimer(seconds: number): void {
  stopDeleteAccountCooldownTimer();
  deleteAccountCooldownUntilMs = Date.now() + Math.max(1, seconds) * 1000;
  deleteAccountCooldownTimer = setInterval(() => {
    const remaining = getDeleteAccountRemainingCooldownSec();
    const btn = document.getElementById('send-delete-account-otp-btn') as HTMLButtonElement | null;
    if (remaining <= 0) {
      stopDeleteAccountCooldownTimer();
      deleteAccountCooldownUntilMs = 0;
      if (btn && !isSendingDeleteOtp && !isConfirmingDeleteAccount) {
        btn.disabled = false;
        btn.textContent = deleteAccountOtpSent ? 'إعادة إرسال الرمز' : 'إرسال رمز التحقق';
      }
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = `إعادة الإرسال بعد ${remaining}ث`;
    }
  }, 1000);
}

export function setProfileDrawerScrollLock(locked: boolean): void {
  if (typeof document === 'undefined' || !document.body) return;
  if (locked) {
    if (previousBodyOverflow === null) {
      previousBodyOverflow = document.body.style.overflow;
    }
    document.body.style.overflow = 'hidden';
  } else if (previousBodyOverflow !== null) {
    document.body.style.overflow = previousBodyOverflow;
    previousBodyOverflow = null;
  }
}

export function renderProfileView(): string {
  const user = state.getUser();
  const pets = state.getUserPets();
  const groupListing = state.getUserGroupAdoptionListing();
  const adoptionPets = state.getUserAdoptionPets();

  return `
    <div class="w-full max-w-md mx-auto px-3.5 sm:px-4 pt-1 pb-6 flex-1 min-w-0">
      <div class="flex flex-col gap-4">

        <!-- 1. Profile Header Card -->
        <div class="bg-white/95 dark:bg-[#27201B] border-2 border-brand-peachBorder/70 dark:border-warm-darkBorder rounded-[34px] p-6 shadow-card relative overflow-hidden flex flex-col items-center text-center">
          
          <!-- Account Avatar with Independent Edit Trigger -->
          <div class="relative mb-3.5">
            <button
              id="open-avatar-editor-btn"
              type="button"
              aria-label="تغيير صورة الملف الشخصي"
              title="تغيير صورة الملف الشخصي"
              class="relative block w-24 h-24 rounded-full p-1 bg-gradient-to-tr from-brand-orange to-brand-peachBorder shadow-soft cursor-pointer group active:scale-95 transition-transform"
            >
              <img
                id="profile-user-avatar-img"
                src="${escapeAttr(sanitizeImageSrc(user.avatar, SAFE_FALLBACK_AVATAR_SVG))}"
                alt="${escapeAttr(user.name)}"
                referrerpolicy="no-referrer"
                data-fallback-src="${SAFE_FALLBACK_AVATAR_SVG}"
                class="w-full h-full rounded-full object-cover"
              />
              <span class="absolute -bottom-0.5 -left-0.5 w-8 h-8 rounded-full bg-brand-orange text-white border-2 border-white dark:border-[#27201B] flex items-center justify-center shadow-md group-hover:bg-brand-orangeHover transition-colors">
                <i class="fa-solid fa-camera text-xs"></i>
              </span>
            </button>
          </div>

          <!-- Name & Location -->
          <div class="flex items-center gap-2 mb-1">
            <h2 class="text-2xl font-black font-baloo text-brand-dark dark:text-white">${escapeHtml(user.name)}</h2>
            <button id="edit-user-info-btn" type="button" class="w-10 h-10 rounded-full bg-brand-orange/10 text-brand-orange hover:bg-brand-orange hover:text-white flex items-center justify-center text-sm transition cursor-pointer active:scale-90 shrink-0" title="تعديل البيانات" aria-label="تعديل بيانات المالك">
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
          </div>
          <p class="text-xs sm:text-sm font-bold text-brand-subtleGray dark:text-[#A89F91] flex items-center gap-1.5 mb-4">
            <i class="fa-solid fa-location-dot text-brand-orange text-xs"></i>
            <span>${escapeHtml(user.city)} • ${user.showPhoneInProfile && user.phone ? escapeHtml(user.phone) : 'رقم الموبايل مخفي عن الناس'}</span>
          </p>

          <!-- Total Pets Badge -->
          <div class="bg-brand-cream/70 dark:bg-[#342A24] border-2 border-brand-peachBorder/70 dark:border-warm-darkBorder py-3.5 px-7 rounded-[28px] flex flex-col items-center w-full max-w-xs shadow-sm">
            <span class="text-3xl font-black font-baloo text-brand-orange">${pets.length}</span>
            <span class="text-xs sm:text-sm font-bold text-brand-dark/80 dark:text-[#D1C7BD]">حيواناتي</span>
          </div>
        </div>

        <!-- 2. Pet Management Section -->
        <div class="flex flex-col gap-3.5">
          <div class="flex items-center justify-between px-1">
            <div class="flex items-center gap-2">
              <span class="text-xl font-black font-baloo text-brand-dark dark:text-white">حيواناتي</span>
              <span class="px-3.5 py-1 rounded-full bg-brand-peachBorder/70 dark:bg-[#342A24] text-brand-dark dark:text-white text-xs sm:text-sm font-black shadow-sm">${pets.length}</span>
            </div>
            <button
              id="open-add-pet-modal-btn"
              type="button"
              class="h-11 px-5 rounded-full bg-brand-orange hover:bg-brand-orangeHover text-white text-xs sm:text-sm font-black flex items-center gap-2 shadow-soft transition-all cursor-pointer font-baloo active:scale-95"
            >
              <i class="fa-solid fa-plus text-xs"></i>
              <span>إضافة أليف +</span>
            </button>
          </div>

          <!-- Group / Independent Adoption Management Bar (Bubble Style & Balanced Orange/Emerald) -->
          ${
            groupListing || adoptionPets.length >= 2
              ? (() => {
                  if (groupListing) {
                    const indivCount = (groupListing.photoEntries || []).filter(
                      (e) => e.kind === 'individual'
                    ).length;
                    const sharedCount = groupListing.sharedGroupPhotos?.length || 0;
                    const dualCount = pets.filter(
                      (p) =>
                        p.status === 'adoption' &&
                        groupListing.groupPetIds?.includes(p.id) &&
                        p.alsoListedIndividually
                    ).length;
                    return `
                      <div class="bg-gradient-to-br from-[#FFF9E9] via-[#fff5ea] to-white border-2 border-brand-orange/40 rounded-[34px] p-5 sm:p-6 shadow-card space-y-3.5 text-right">
                        <div class="flex items-start justify-between gap-3">
                          <div class="min-w-0 flex-1">
                            <div class="flex flex-wrap items-center gap-2">
                              <span class="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-emerald-600 text-white text-xs font-black font-baloo shadow-sm">
                                <i class="fa-solid fa-people-roof text-[11px]"></i>
                                <span>إعلان تبنٍ جماعي نشط</span>
                              </span>
                              ${
                                dualCount > 0
                                  ? `
                                    <span class="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-brand-orange/15 border border-brand-orange/35 text-brand-orange text-xs font-black font-baloo">
                                      <i class="fa-solid fa-layer-group text-[11px]"></i>
                                      <span>+ ${dualCount} إعلانات فردية</span>
                                    </span>
                                  `
                                  : ''
                              }
                            </div>
                            <h3 class="text-base sm:text-lg font-black text-[#1a1612] mt-2 m-0 font-baloo truncate">
                              ${escapeHtml(groupListing.name)}
                            </h3>
                            <p class="text-xs font-bold text-[#786555] m-0 mt-0.5 leading-relaxed">
                              ${indivCount} صور منفصلة${sharedCount > 0 ? ` + ${sharedCount} جماعية` : ' (من غير صور جماعية)'} • ${
                                groupListing.mustAdoptTogether ? 'لازم يتبنّوا مع بعض' : 'ينفع التبني مع بعض أو كل واحد لوحده'
                              }
                            </p>
                          </div>
                          <button
                            id="preview-group-listing-btn"
                            type="button"
                            class="h-10 px-4 rounded-full bg-white border-2 border-brand-orange/45 text-brand-orange hover:bg-brand-orange hover:text-white text-xs sm:text-sm font-black transition cursor-pointer shrink-0 font-baloo shadow-sm active:scale-95"
                          >
                            عرض الإعلان
                          </button>
                        </div>

                        <div class="grid grid-cols-2 gap-2.5 pt-1">
                          <button
                            id="open-group-adoption-editor-btn"
                            type="button"
                            class="h-12 px-3 sm:px-4 rounded-full bg-brand-orange hover:bg-brand-orangeHover text-white text-xs sm:text-sm font-black shadow-soft transition cursor-pointer font-baloo active:scale-95 flex items-center justify-center text-center leading-tight"
                          >
                            تعديل المجموعة والصور
                          </button>
                          <button
                            id="dissolve-group-adoption-btn-profile"
                            type="button"
                            class="h-12 px-3 sm:px-4 rounded-full bg-white border-2 border-brand-peachBorder text-brand-dark hover:bg-[#fff5ea] hover:border-brand-orange text-xs sm:text-sm font-black transition cursor-pointer font-baloo active:scale-95 flex items-center justify-center shadow-sm text-center leading-tight"
                          >
                            فصل لإعلانات مستقلة
                          </button>
                        </div>
                      </div>
                    `;
                  }
                  return `
                    <div class="bg-[#fff5ea] border-2 border-brand-orange/35 rounded-[34px] p-4 sm:p-5 shadow-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-right">
                      <div class="min-w-0">
                        <h3 class="text-sm sm:text-base font-black text-[#1a1612] m-0 font-baloo">
                          عندك ${adoptionPets.length} حيوانات معروضة للتبني لوحدهم
                        </h3>
                        <p class="text-xs font-bold text-[#786555] m-0 mt-1">
                          تقدر تدمجهم في إعلان تبني جماعي واحد أو تنشر الاتنين مع بعض.
                        </p>
                      </div>
                      <button
                        id="open-group-adoption-editor-btn"
                        type="button"
                        class="h-11 px-5 rounded-full bg-brand-orange hover:bg-brand-orangeHover text-white text-xs sm:text-sm font-black shrink-0 cursor-pointer transition font-baloo shadow-soft active:scale-95 self-start sm:self-auto"
                      >
                        إعداد التبني الجماعي
                      </button>
                    </div>
                  `;
                })()
              : ''
          }

          <!-- Pet Cards List (Bubble Style) -->
          <div class="flex flex-col gap-4">
            ${
              pets.length === 0
                ? `
                <div class="bg-white/75 dark:bg-[#27201B]/80 border-2 border-brand-peachBorder dark:border-warm-darkBorder rounded-[34px] p-9 text-center text-sm font-bold text-brand-subtleGray dark:text-[#A89F91] space-y-2.5 shadow-card">
                  <span class="text-4xl block">🐾</span>
                  <p class="text-base font-black text-brand-dark dark:text-white">مفيش حيوانات متسجلة دلوقتي.</p>
                  <p class="text-xs sm:text-sm text-brand-subtleGray">دوس على زرار «إضافة أليف +» عشان تضيف قطك أو كلبك بسهولة!</p>
                </div>
                `
                : pets
                    .map((pet) => {
                      return `
                      <div class="bg-white/95 dark:bg-[#27201B] border-2 border-brand-peachBorder/80 dark:border-warm-darkBorder rounded-[34px] p-5 sm:p-6 shadow-card flex flex-col gap-4 relative transition-all hover:shadow-soft group">
                        
                        <!-- Top Row: Clickable Area to Open Full Screen Detail Modal -->
                        <div class="flex items-center justify-between gap-2.5 sm:gap-3.5">
                          <div class="flex items-center gap-3 sm:gap-3.5 min-w-0 flex-1 cursor-pointer view-own-pet-detail-btn" data-pet-detail-id="${escapeAttr(pet.id)}">
                            <div class="w-20 h-20 sm:w-24 sm:h-24 rounded-[26px] overflow-hidden bg-brand-cream dark:bg-[#342A24] flex-shrink-0 border-2 border-brand-peachBorder dark:border-warm-darkBorder shadow-sm relative group-hover:border-brand-orange transition-colors">
                              <img src="${escapeAttr(sanitizeImageSrc(pet.photos[0], SAFE_FALLBACK_PET_SVG))}" alt="${escapeAttr(pet.name)}" class="w-full h-full object-cover" loading="lazy" decoding="async" />
                              <span class="absolute bottom-1.5 right-1.5 bg-black/65 backdrop-blur-sm text-white text-[11px] px-2 py-0.5 rounded-full font-bold">
                                ${pet.photos.length} 📸
                              </span>
                            </div>
                            <div class="flex flex-col min-w-0 gap-1.5 text-right">
                              <div class="flex items-center gap-1.5 min-w-0">
                                <span class="text-base sm:text-xl font-black font-baloo text-brand-dark dark:text-white truncate hover:text-brand-orange transition">
                                  ${escapeHtml(pet.name)}
                                </span>
                                <span class="text-xs text-brand-orange shrink-0">❯</span>
                              </div>
                              <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 mt-0.5">
                                <span class="inline-flex items-center text-[11px] sm:text-xs font-black px-3 sm:px-3.5 py-1 rounded-full font-baloo shadow-sm ${
                                  pet.status === 'mating'
                                    ? 'text-brand-orange bg-[#fff5ea] dark:bg-orange-950/30 border border-brand-orange/35'
                                    : pet.status === 'adoption'
                                    ? 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/40'
                                    : 'text-brand-subtleGray bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700'
                                }">
                                  ${
                                    pet.status === 'mating'
                                      ? 'متاح للتزاوج ❤️'
                                      : pet.status === 'adoption'
                                      ? pet.adoptionType === 'group' && groupListing?.groupPetIds?.includes(pet.id)
                                        ? 'ضمن تبنٍ جماعي 👥'
                                        : 'متاح للتبني (ملف مستقل) 🏠'
                                      : 'غير معروض ⏸️'
                                  }
                                </span>
                                ${
                                  pet.status === 'adoption' &&
                                  pet.adoptionType === 'group' &&
                                  groupListing?.groupPetIds?.includes(pet.id) &&
                                  pet.alsoListedIndividually
                                    ? `<span class="inline-flex items-center text-[11px] font-black px-3 py-1 rounded-full font-baloo bg-[#fff5ea] text-brand-orange border border-brand-orange/35">+ إعلان فردي مستقل 🏠</span>`
                                    : ''
                                }
                              </div>
                            </div>
                          </div>

                          <!-- Action buttons (Compact Edit & Delete) -->
                          <div class="flex flex-col gap-1.5 flex-shrink-0">
                            <button
                              data-edit-pet-id="${escapeAttr(pet.id)}"
                              class="edit-pet-btn h-9 px-3 rounded-full bg-brand-orange/15 hover:bg-brand-orange text-brand-orange hover:text-white flex items-center justify-center gap-1.5 text-xs font-black transition cursor-pointer active:scale-95 font-baloo border border-brand-orange/35 shadow-sm"
                              title="تعديل بيانات الأليف"
                              type="button"
                            >
                              <i class="fa-solid fa-pen text-[11px]"></i>
                              <span>تعديل</span>
                            </button>
                            <button
                              data-delete-pet-id="${escapeAttr(pet.id)}"
                              class="delete-pet-btn h-9 px-3 rounded-full bg-brand-cream/90 dark:bg-[#342A24] border border-brand-peachBorder text-brand-subtleGray dark:text-[#D1C7BD] flex items-center justify-center gap-1.5 text-xs font-black hover:bg-brand-peachBorder/50 hover:text-brand-dark transition cursor-pointer active:scale-95 shadow-sm"
                              title="حذف الأليف"
                              type="button"
                            >
                              <i class="fa-solid fa-trash text-[11px]"></i>
                              <span>حذف</span>
                            </button>
                          </div>
                        </div>

                        ${
                          pet.status === 'adoption' &&
                          pet.adoptionType === 'group' &&
                          groupListing?.groupPetIds?.includes(pet.id)
                            ? `
                              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3 rounded-[24px] bg-brand-cream/70 border border-brand-peachBorder/80 text-xs font-bold">
                                <span class="text-[#786555] leading-snug">
                                  ${
                                    pet.alsoListedIndividually
                                      ? 'الأليف ده ظاهر في إعلان فردي لوحده كمان مع المجموعة.'
                                      : 'الأليف ده ظاهر جوا الإعلان الجماعي بس دلوقتي.'
                                  }
                                </span>
                                <button
                                  type="button"
                                  data-toggle-individual-pet-id="${escapeAttr(pet.id)}"
                                  data-individual-action="${pet.alsoListedIndividually ? 'stop_individual' : 'enable_individual'}"
                                  class="toggle-individual-dual-btn h-10 px-4 rounded-full bg-white border-2 border-brand-peachBorder text-[#2d221b] hover:bg-[#fff5ea] hover:border-brand-orange text-xs font-black shrink-0 cursor-pointer transition font-baloo active:scale-95 shadow-sm self-start sm:self-auto"
                                >
                                  ${pet.alsoListedIndividually ? 'إيقاف الإعلان الفردي' : 'تفعيل إعلان فردي أيضاً'}
                                </button>
                              </div>
                            `
                            : ''
                        }

                        <!-- Status Switcher for Pet (Compact Bubble Pills) -->
                        <div class="grid grid-cols-3 gap-1.5 sm:gap-2 pt-2.5 border-t border-brand-peachBorder/50 dark:border-warm-darkBorder text-[11px] sm:text-xs font-black font-baloo">
                          <button
                            data-pet-id="${escapeAttr(pet.id)}"
                            data-target-status="mating"
                            class="pet-status-toggle-btn min-w-0 h-9 py-1.5 px-1.5 sm:px-2.5 rounded-full transition cursor-pointer text-center flex items-center justify-center truncate ${
                              pet.status === 'mating'
                                ? 'bg-brand-orange text-white shadow-soft'
                                : 'bg-white dark:bg-[#342A24] border border-brand-peachBorder dark:border-warm-darkBorder text-brand-dark/85 dark:text-[#D1C7BD] hover:border-brand-orange/60 hover:bg-[#fff5ea]'
                            }"
                            type="button"
                          >
                            للتزاوج ❤️
                          </button>
                          <button
                            data-pet-id="${escapeAttr(pet.id)}"
                            data-target-status="adoption"
                            class="pet-status-toggle-btn min-w-0 h-9 py-1.5 px-1.5 sm:px-2.5 rounded-full transition cursor-pointer text-center flex items-center justify-center truncate ${
                              pet.status === 'adoption'
                                ? 'bg-emerald-600 text-white shadow-soft'
                                : 'bg-white dark:bg-[#342A24] border border-brand-peachBorder dark:border-warm-darkBorder text-brand-dark/85 dark:text-[#D1C7BD] hover:border-emerald-500/60 hover:bg-emerald-50/40'
                            }"
                            type="button"
                          >
                            للتبني 🏠
                          </button>
                          <button
                            data-pet-id="${escapeAttr(pet.id)}"
                            data-target-status="not_available"
                            class="pet-status-toggle-btn min-w-0 h-9 py-1.5 px-1.5 sm:px-2.5 rounded-full transition cursor-pointer text-center flex items-center justify-center truncate ${
                              pet.status === 'not_available'
                                ? 'bg-brand-dark text-white shadow-sm'
                                : 'bg-white dark:bg-[#342A24] border border-brand-peachBorder dark:border-warm-darkBorder text-brand-dark/85 dark:text-[#D1C7BD] hover:bg-brand-peachBorder/25'
                            }"
                            type="button"
                          >
                            خاص ⏸️
                          </button>
                        </div>

                      </div>
                    `;
                    })
                    .join('')
            }
          </div>
        </div>

      </div>
    </div>
  `;
}

export function renderProfileDrawerHtml(animateEntry = true): string {
  const user = state.getUser();
  return renderProfileSideDrawer(user, animateEntry);
}

export function renderProfileSubModalsHtml(): string {
  const user = state.getUser();
  return `
    ${renderActiveDrawerModal(user)}
    ${renderAvatarEditorModal(user)}
    ${renderDeletePetConfirmModal()}
    ${renderStatusChangeConfirmModal()}
    ${renderAdoptionActionConfirmModal()}
    ${renderDeleteAccountConfirmModal(user)}
    ${renderAdminModerationModal()}
    ${renderSignOutConfirmModal(user)}
  `;
}

export function renderProfileOverlayModals(): string {
  return `
    ${renderProfileDrawerHtml(true)}
    ${renderProfileSubModalsHtml()}
  `;
}

function renderDrawerOtaCardInnerHtml(): string {
  const updateState = state.getUpdateState();
  const ota = updateState.result.otaUpdate;
  const liveBundleVer =
    updateState.result.currentBundleVersion || APP_VERSION_INFO.bundleVersion;
  const currentVersionLabel =
    liveBundleVer === APP_VERSION_INFO.bundleVersion
      ? `v${liveBundleVer} (${APP_VERSION_INFO.bundleBuildNumber})`
      : `v${liveBundleVer}`;

  return `
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <div class="w-8 h-8 rounded-full bg-brand-orange/15 text-brand-orange flex items-center justify-center shrink-0">
          <i class="fa-solid fa-wand-magic-sparkles text-xs"></i>
        </div>
        <div class="min-w-0">
          <span class="text-xs font-black font-baloo text-brand-dark block leading-tight">إصدار التطبيق</span>
          <span class="text-[11px] font-mono font-bold text-brand-subtleGray block truncate" dir="ltr">${escapeHtml(currentVersionLabel)}</span>
        </div>
      </div>
      <button
        id="drawer-check-updates-btn"
        type="button"
        ${updateState.isChecking || updateState.isApplyingOta ? 'disabled' : ''}
        class="h-8 px-3 rounded-full bg-brand-cream hover:bg-brand-orange hover:text-white border border-brand-peachBorder text-brand-orange text-[11px] font-black transition cursor-pointer active:scale-95 shrink-0 font-baloo ${
          updateState.isChecking ? 'opacity-65 cursor-wait' : ''
        }"
      >
        ${updateState.isChecking ? 'بنفحص...' : 'فحص التحديثات'}
      </button>
    </div>
    ${
      updateState.feedback
        ? `<p class="text-[11px] font-bold ${
            updateState.feedback.kind === 'error'
              ? 'text-rose-600'
              : updateState.feedback.kind === 'success'
              ? 'text-emerald-700'
              : 'text-brand-subtleGray'
          } m-0 leading-snug">${escapeHtml(updateState.feedback.message)}</p>`
        : ''
    }
    ${
      updateState.isOtaStagedForRestart
        ? `
        <button
          id="drawer-restart-ota-btn"
          type="button"
          class="w-full h-9 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-soft transition cursor-pointer active:scale-95 font-baloo"
        >
          تطبيق التحديث المجهز (${escapeHtml(updateState.stagedOtaVersion || ota?.version || '')}) الآن
        </button>
        `
        : ota
        ? `
        <button
          id="drawer-apply-ota-btn"
          type="button"
          ${updateState.isApplyingOta ? 'disabled' : ''}
          class="w-full h-9 rounded-full bg-brand-orange hover:bg-brand-orangeHover text-white text-xs font-black shadow-soft transition cursor-pointer active:scale-95 font-baloo"
        >
          ${updateState.isApplyingOta ? 'بنحمّل في الخلفية...' : `تثبيت التحديث السريع (${escapeHtml(ota.version)})`}
        </button>
        `
        : ''
    }
  `;
}

// Side Drawer: الإعدادات (Compact Bubble Style strictly contained inside drawer frame)
function renderProfileSideDrawer(
  user: ReturnType<typeof state.getUser>,
  animateEntry = true
): string {
  if (!state.isSettingsOpen()) return '';
  const notificationsEnabled = state.getNotificationsEnabled();
  const showPhone = state.getShowPhoneInProfile();

  return `
    <div id="profile-drawer-backdrop" class="fixed inset-0 z-[85] bg-black/60 backdrop-blur-sm animate-fade-in pointer-events-auto" dir="rtl">
      <div class="w-full max-w-md mx-auto h-full relative flex justify-start pointer-events-none">
        <!-- Drawer Panel clipped cleanly to rounded bounds (no protruding bar) -->
        <div 
          id="profile-drawer-panel" 
          class="pointer-events-auto relative w-[84%] max-w-[330px] h-full max-h-[100dvh] bg-[#FFF9E9] text-[#2d221b] shadow-2xl border-l-2 border-brand-peachBorder/90 rounded-l-[32px] overflow-hidden flex flex-col ${animateEntry ? 'meow-drawer-enter-rtl' : ''} text-right z-[86]"
        >
          <!-- Subtle Edge Grip Bar inside RTL left border for Swipe-to-Close -->
          <div class="w-1 h-12 rounded-full bg-brand-peachBorder/70 absolute left-1.5 top-1/2 -translate-y-1/2 pointer-events-none z-20"></div>
          <!-- Drawer Header -->
          <div class="shrink-0 px-4 pt-[max(0.85rem,env(safe-area-inset-top))] pb-2.5">
            <div class="flex items-center justify-between p-3 rounded-[24px] bg-white/95 border-2 border-brand-peachBorder/80 shadow-sm">
              <div class="flex items-center gap-2.5">
                <div class="w-9 h-9 rounded-full bg-brand-orange/15 text-brand-orange flex items-center justify-center shrink-0">
                  <span class="material-symbols-outlined text-xl">settings</span>
                </div>
                <h2 class="text-lg font-black font-baloo text-brand-dark m-0">الإعدادات</h2>
              </div>
              
              <button 
                id="close-profile-drawer-btn" 
                class="w-9 h-9 rounded-full bg-brand-cream border-2 border-brand-peachBorder text-brand-dark flex items-center justify-center hover:bg-brand-orange hover:text-white hover:border-brand-orange transition cursor-pointer active:scale-90 shadow-sm"
                aria-label="إغلاق الإعدادات"
                type="button"
              >
                <i class="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>
          </div>

          <!-- Inner Scrollable Drawer Items List -->
          <div class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden no-scrollbar px-4 py-1 space-y-2">
            
            <!-- 1. المحفوظات -->
            <button 
              id="drawer-saved-pets-btn" 
              class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-[22px] bg-white/95 border-2 border-brand-peachBorder/80 hover:border-brand-orange/70 hover:shadow-soft transition-all cursor-pointer group text-right shadow-sm active:scale-[0.98]"
              type="button"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <div class="w-9 h-9 rounded-full bg-red-500/15 text-red-500 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform border border-red-200/70">
                  <i class="fa-solid fa-heart text-sm"></i>
                </div>
                <div class="min-w-0">
                  <span class="text-sm font-black font-baloo text-brand-dark block leading-tight">المحفوظات</span>
                  <span class="text-[11px] font-bold text-brand-subtleGray block truncate">الحيوانات والخدمات المحفوظة</span>
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span id="drawer-saved-pets-count" class="px-2.5 py-0.5 rounded-full bg-red-500/15 text-red-500 text-xs font-black font-baloo">
                  ${state.getSavedPets().length}
                </span>
                <i class="fa-solid fa-chevron-left text-[11px] text-brand-subtleGray group-hover:text-brand-orange transition"></i>
              </div>
            </button>

            <!-- 2. الحسابات المحظورة -->
            <button 
              data-drawer-action="blocked" 
              class="drawer-item-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-[22px] bg-white/95 border-2 border-brand-peachBorder/80 hover:border-brand-orange/70 hover:shadow-soft transition-all cursor-pointer group text-right shadow-sm active:scale-[0.98]"
              type="button"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <div class="w-9 h-9 rounded-full bg-red-500/15 text-red-600 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform border border-red-200/70">
                  <span class="material-symbols-outlined text-lg">block</span>
                </div>
                <div class="min-w-0">
                  <span class="text-sm font-black font-baloo text-brand-dark block leading-tight">الحسابات المحظورة</span>
                  <span class="text-[11px] font-bold text-brand-subtleGray block truncate">إدارة الحسابات وقائمة الحظر</span>
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span id="drawer-blocked-count-badge" class="${state.getBlockedUsers().length > 0 ? '' : 'hidden '}px-2.5 py-0.5 rounded-full bg-red-100 text-red-600 text-xs font-black font-baloo">${state.getBlockedUsers().length}</span>
                <i class="fa-solid fa-chevron-left text-[11px] text-brand-subtleGray group-hover:text-brand-orange transition"></i>
              </div>
            </button>

            <!-- 3. اتصل بنا -->
            <button 
              id="drawer-contact-us-btn" 
              class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-[22px] bg-white/95 border-2 border-brand-peachBorder/80 hover:border-brand-orange/70 hover:shadow-soft transition-all cursor-pointer group text-right shadow-sm active:scale-[0.98]"
              type="button"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <div class="w-9 h-9 rounded-full bg-brand-orange/15 text-brand-orange flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform border border-brand-peachBorder/80">
                  <span class="material-symbols-outlined text-lg">call</span>
                </div>
                <div class="min-w-0">
                  <span class="text-sm font-black font-baloo text-brand-dark block leading-tight">اتصل بنا</span>
                  <span class="text-[11px] font-bold text-brand-subtleGray block truncate">الدعم الفني واستفسارات المستخدمين</span>
                </div>
              </div>
              <i class="fa-solid fa-chevron-left text-[11px] text-brand-subtleGray group-hover:text-brand-orange transition"></i>
            </button>

            <!-- 4. الإشعارات -->
            <div class="px-3.5 py-2.5 rounded-[22px] bg-white/95 border-2 border-brand-peachBorder/80 shadow-sm flex items-center justify-between gap-2">
              <div class="flex items-center gap-2.5 min-w-0">
                <div id="drawer-notifications-icon-wrap" class="w-9 h-9 rounded-full ${notificationsEnabled ? 'bg-emerald-500/15 text-emerald-600 border-emerald-200' : 'bg-brand-orange/15 text-brand-orange border-brand-peachBorder/80'} border flex items-center justify-center shrink-0">
                  <span class="material-symbols-outlined text-lg">notifications</span>
                </div>
                <div class="min-w-0">
                  <span class="text-sm font-black font-baloo text-brand-dark block leading-tight">الإشعارات</span>
                  <span class="text-[11px] font-bold text-brand-subtleGray block truncate" id="notifications-status-text">
                    ${notificationsEnabled ? 'الإشعارات مفعلة' : 'الإشعارات متوقفة'}
                  </span>
                </div>
              </div>
              <!-- Notification Bubble Toggle Switch -->
              <button 
                id="drawer-notifications-toggle" 
                type="button"
                role="switch"
                aria-checked="${notificationsEnabled ? 'true' : 'false'}"
                aria-label="تبديل الإشعارات"
                class="w-12 h-7 rounded-full p-1 transition-colors duration-200 relative shrink-0 cursor-pointer shadow-inner overflow-hidden ${notificationsEnabled ? 'bg-emerald-500' : 'bg-gray-300'}"
              >
                <div id="drawer-notifications-knob" class="w-5 h-5 rounded-full bg-white shadow-md transform transition-transform duration-200 ${notificationsEnabled ? 'translate-x-0' : '-translate-x-5'}"></div>
              </button>
            </div>

            <!-- 4.1 الخصوصية: إظهار رقم الهاتف في الملف الشخصي (مغلق افتراضياً) -->
            <div class="pt-1 pb-0.5 space-y-2">
              <span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-white/90 border border-brand-peachBorder text-[11px] font-black text-brand-subtleGray font-baloo">
                الخصوصية
              </span>
              <div class="px-3.5 py-2.5 rounded-[22px] bg-white/95 border-2 border-brand-peachBorder/85 flex items-center justify-between gap-2 shadow-sm">
                <div class="flex items-center gap-2.5 min-w-0">
                  <div id="drawer-show-phone-icon-wrap" class="w-9 h-9 rounded-full ${showPhone ? 'bg-emerald-500/15 text-emerald-600 border border-emerald-200' : 'bg-brand-orange/15 text-brand-orange border border-brand-peachBorder/80'} flex items-center justify-center shrink-0">
                    <span id="drawer-show-phone-icon" class="material-symbols-outlined text-lg">${showPhone ? 'visibility' : 'visibility_off'}</span>
                  </div>
                  <div class="min-w-0">
                    <span class="text-xs font-black font-baloo text-brand-dark block leading-snug">
                      إظهار رقم الهاتف في الملف الشخصي
                    </span>
                    <span class="text-[10px] font-bold text-brand-subtleGray block leading-snug mt-0.5" id="show-phone-privacy-status-text">
                      ${
                        showPhone
                          ? 'شغال • رقم الموبايل ظاهر في ملفات حيواناتك والمحادثات'
                          : 'مقفول افتراضيًا • رقم الموبايل مخفي عن الناس'
                      }
                    </span>
                  </div>
                </div>
                <button
                  id="drawer-show-phone-toggle"
                  type="button"
                  role="switch"
                  aria-checked="${showPhone ? 'true' : 'false'}"
                  aria-label="إظهار رقم الهاتف في الملف الشخصي"
                  class="w-12 h-7 rounded-full p-1 transition-colors duration-200 relative shrink-0 cursor-pointer shadow-inner overflow-hidden ${
                    showPhone ? 'bg-emerald-500' : 'bg-gray-300'
                  }"
                >
                  <div id="drawer-show-phone-knob" class="w-5 h-5 rounded-full bg-white shadow-md transform transition-transform duration-200 ${
                    showPhone ? 'translate-x-0' : '-translate-x-5'
                  }"></div>
                </button>
              </div>
            </div>

            <!-- 5. سياسة الخصوصية -->
            <button 
              data-drawer-action="privacy" 
              class="drawer-item-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-[22px] bg-white/95 border-2 border-brand-peachBorder/80 hover:border-brand-orange/70 hover:shadow-soft transition-all cursor-pointer group text-right shadow-sm active:scale-[0.98]"
              type="button"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <div class="w-9 h-9 rounded-full bg-brand-orange/15 text-brand-orange flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform border border-brand-peachBorder/80">
                  <span class="material-symbols-outlined text-lg">shield</span>
                </div>
                <div class="min-w-0">
                  <span class="text-sm font-black font-baloo text-brand-dark block leading-tight">سياسة الخصوصية</span>
                  <span class="text-[11px] font-bold text-brand-subtleGray block truncate">حماية وأمان بياناتك وبيانات أليفك</span>
                </div>
              </div>
              <i class="fa-solid fa-chevron-left text-[11px] text-brand-subtleGray group-hover:text-brand-orange transition"></i>
            </button>

            <!-- 6. الشروط والأحكام -->
            <button 
              data-drawer-action="terms" 
              class="drawer-item-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-[22px] bg-white/95 border-2 border-brand-peachBorder/80 hover:border-brand-orange/70 hover:shadow-soft transition-all cursor-pointer group text-right shadow-sm active:scale-[0.98]"
              type="button"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <div class="w-9 h-9 rounded-full bg-brand-orange/15 text-brand-orange flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform border border-brand-peachBorder/80">
                  <span class="material-symbols-outlined text-lg">description</span>
                </div>
                <div class="min-w-0">
                  <span class="text-sm font-black font-baloo text-brand-dark block leading-tight">الشروط والأحكام</span>
                  <span class="text-[11px] font-bold text-brand-subtleGray block truncate">ضوابط التزاوج والتبني والتعامل</span>
                </div>
              </div>
              <i class="fa-solid fa-chevron-left text-[11px] text-brand-subtleGray group-hover:text-brand-orange transition"></i>
            </button>

            <!-- Independent Section: الإنقاذ والتبرعات -->
            <div class="pt-2 pb-1 border-t-2 border-brand-peachBorder/50 space-y-2">
              <span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-white/90 border border-brand-peachBorder text-[11px] font-black text-brand-subtleGray font-baloo">
                أقسام إضافية
              </span>
              <button
                id="drawer-rescue-donations-btn"
                type="button"
                disabled
                aria-disabled="true"
                class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-[22px] bg-white/75 border-2 border-brand-peachBorder/75 opacity-85 cursor-not-allowed text-right select-none shadow-sm"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="w-9 h-9 rounded-full bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0 border border-amber-200/70">
                    <i class="fa-solid fa-hand-holding-heart text-sm"></i>
                  </div>
                  <div class="min-w-0">
                    <span class="text-sm font-black font-baloo text-brand-dark block truncate leading-tight">الإنقاذ والتبرعات</span>
                    <span class="text-[11px] font-bold text-brand-subtleGray block truncate">مقفول دلوقتي • هيتوفر قريبًا</span>
                  </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <span class="px-2.5 py-0.5 rounded-full bg-brand-cream border border-brand-peachBorder text-[10px] font-black text-brand-orange font-baloo shadow-sm">
                    قريباً
                  </span>
                  <span class="text-xs text-amber-500 font-bold" aria-hidden="true">🔒</span>
                </div>
              </button>
            </div>

            <!-- OTA Version & Updates Card -->
            <div class="pt-2 pb-1 border-t-2 border-brand-peachBorder/50 space-y-2">
              <span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-white/90 border border-brand-peachBorder text-[11px] font-black text-brand-subtleGray font-baloo">
                الإصدار والتحديثات
              </span>
              <div id="drawer-ota-card-slot" class="px-3.5 py-3 rounded-[22px] bg-white/95 border-2 border-brand-peachBorder/85 space-y-2.5 shadow-sm">
                ${renderDrawerOtaCardInnerHtml()}
              </div>
            </div>

            ${
              state.isCurrentUserAdmin()
                ? `
            <!-- Admin-Only Section -->
            <div class="pt-2 pb-1 border-t-2 border-brand-peachBorder/50 space-y-2">
              <span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-[11px] font-black text-amber-800 font-baloo">
                أدوات الإدارة
              </span>
              <button
                id="drawer-admin-moderation-btn"
                type="button"
                class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-[22px] bg-white/95 border-2 border-amber-300/90 hover:border-brand-orange hover:shadow-soft transition-all cursor-pointer group text-right shadow-sm active:scale-[0.98]"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="w-9 h-9 rounded-full bg-amber-500/15 text-amber-700 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform border border-amber-200/80">
                    <span class="material-symbols-outlined text-lg">admin_panel_settings</span>
                  </div>
                  <div class="min-w-0">
                    <span class="text-sm font-black font-baloo text-brand-dark block leading-tight">إدارة الحسابات والحيوانات</span>
                    <span class="text-[11px] font-bold text-brand-subtleGray block truncate">حذف الحسابات والملفات المخالفة</span>
                  </div>
                </div>
                <i class="fa-solid fa-chevron-left text-[11px] text-amber-600 group-hover:text-brand-orange transition"></i>
              </button>
            </div>
            `
                : ''
            }

            <!-- 6.5 إعدادات الحساب -->
            <div class="pt-2 pb-1 border-t-2 border-brand-peachBorder/50 space-y-2">
              <button
                id="drawer-account-settings-btn"
                data-drawer-action="settings"
                type="button"
                class="drawer-item-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-[22px] bg-white/95 border-2 border-brand-peachBorder/80 hover:border-brand-orange/70 hover:shadow-soft transition-all cursor-pointer group text-right shadow-sm active:scale-[0.98]"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="w-9 h-9 rounded-full bg-brand-orange/15 text-brand-orange flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform border border-brand-peachBorder/80">
                    <span class="material-symbols-outlined text-lg">manage_accounts</span>
                  </div>
                  <div class="min-w-0">
                    <span class="text-sm font-black font-baloo text-brand-dark block leading-tight">إعدادات الحساب</span>
                    <span class="text-[11px] font-bold text-brand-subtleGray block truncate">بيانات الحساب وحذف الحساب</span>
                  </div>
                </div>
                <i class="fa-solid fa-chevron-left text-[11px] text-brand-subtleGray group-hover:text-brand-orange transition"></i>
              </button>
            </div>

            <!-- 7. تسجيل الخروج -->
            <div class="pt-2 pb-2 border-t-2 border-brand-peachBorder/50">
              <button
                id="drawer-sign-out-btn"
                type="button"
                class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-[22px] bg-white/95 border-2 border-rose-200 hover:border-rose-400 hover:bg-rose-50/50 hover:shadow-soft transition-all cursor-pointer group text-right shadow-sm active:scale-[0.98]"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="w-9 h-9 rounded-full bg-rose-500/15 text-rose-600 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform border border-rose-200/80">
                    <i class="fa-solid fa-right-from-bracket text-sm"></i>
                  </div>
                  <div class="min-w-0">
                    <span class="text-sm font-black font-baloo text-rose-700 block leading-tight">تسجيل الخروج</span>
                    <span class="text-[11px] font-bold text-brand-subtleGray block truncate">
                      ${user.email ? escapeHtml(user.email) : 'الخروج من حسابك الحالي'}
                    </span>
                  </div>
                </div>
                <i class="fa-solid fa-chevron-left text-[11px] text-rose-400 group-hover:text-rose-600 transition"></i>
              </button>
            </div>
          </div>

          <!-- Footer cleanly fitted inside drawer edges -->
          <div class="shrink-0 px-4 pt-2 pb-[max(0.85rem,env(safe-area-inset-bottom))]">
            <div class="w-full py-2.5 px-4 rounded-[20px] bg-white/95 border-2 border-brand-peachBorder/80 text-center flex items-center justify-center shadow-sm">
              <p class="text-xs font-black text-brand-dark m-0 font-baloo" dir="ltr">
                @Meow2026
              </p>
            </div>
          </div>

        </div>
      </div>
    </div>
  `;
}

// Sub-modals rendered when drawer items are clicked (Bubble Style)
function renderActiveDrawerModal(user: ReturnType<typeof state.getUser>): string {
  if (!activeModalType) return '';

  return `
    <div id="drawer-submodal-backdrop" class="fixed inset-0 z-[90] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div id="drawer-submodal-sheet" class="bg-[#FFF9E9] dark:bg-[#27201B] w-full max-w-sm rounded-t-[32px] rounded-b-none sm:rounded-[36px] px-5 sm:px-6 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:py-6 shadow-2xl border-2 border-b-0 sm:border-b-2 border-brand-peachBorder dark:border-warm-darkBorder text-right space-y-4 animate-slide-up max-h-[88dvh] overflow-y-auto overscroll-contain">
        <div id="drawer-submodal-drag-handle" class="sm:hidden flex justify-center pb-1 touch-none cursor-grab">
          <div class="w-11 h-1.5 rounded-full bg-brand-peachBorder"></div>
        </div>
        
        <div class="flex items-center justify-between pb-3 border-b border-brand-peachBorder/50 dark:border-warm-darkBorder">
          <h3 class="text-lg font-black font-baloo text-brand-dark dark:text-white m-0">
            ${
              activeModalType === 'settings'
                ? 'إعدادات الحساب'
                : activeModalType === 'blocked'
                ? 'الحسابات المحظورة'
                : activeModalType === 'contact'
                ? 'اتصل بنا والدعم'
                : activeModalType === 'privacy'
                ? 'سياسة الخصوصية'
                : 'الشروط والأحكام'
            }
          </h3>
          <button id="close-drawer-submodal-btn" class="w-10 h-10 rounded-full bg-white border-2 border-brand-peachBorder/80 dark:bg-[#342A24] flex items-center justify-center text-brand-dark dark:text-white text-sm cursor-pointer hover:border-brand-orange hover:text-brand-orange transition active:scale-90">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div class="text-xs sm:text-sm font-semibold text-brand-dark/90 dark:text-[#D1C7BD] leading-relaxed space-y-3">
          ${
            activeModalType === 'settings'
              ? `
              <div class="p-4 rounded-[28px] bg-white border-2 border-brand-peachBorder/70 space-y-2 shadow-sm">
                <p><strong>اسم المالك:</strong> ${escapeHtml(user.name)}</p>
                ${user.email ? `<p><strong>البريد الإلكتروني:</strong> ${escapeHtml(user.email)}</p>` : ''}
                <p><strong>رقم الهاتف:</strong> ${user.showPhoneInProfile ? escapeHtml(user.phone) : `${escapeHtml(user.phone)} (مخفي عن الناس)`}</p>
                <p><strong>المحافظة / المدينة:</strong> ${escapeHtml(user.city)}</p>
                <p><strong>إظهار رقم الهاتف في الملف الشخصي:</strong> ${user.showPhoneInProfile ? 'شغال (ظاهر)' : 'مقفول افتراضيًا (مخفي)'}</p>
              </div>
              <button
                id="open-delete-account-modal-btn"
                type="button"
                class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-[22px] bg-rose-50/90 border-2 border-rose-200 hover:border-rose-400 hover:bg-rose-50 text-right shadow-sm cursor-pointer transition active:scale-[0.98] group"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <div class="w-9 h-9 rounded-full bg-rose-500/15 text-rose-600 flex items-center justify-center shrink-0 border border-rose-200">
                    <span class="material-symbols-outlined text-lg">delete_forever</span>
                  </div>
                  <div class="min-w-0">
                    <span class="text-sm font-black font-baloo text-rose-700 block leading-tight">حذف الحساب نهائيًا</span>
                    <span class="text-[11px] font-bold text-rose-600/80 block truncate">يتطلب تأكيد الهوية برمز OTP عبر البريد</span>
                  </div>
                </div>
                <i class="fa-solid fa-chevron-left text-[11px] text-rose-400 group-hover:text-rose-600 transition shrink-0"></i>
              </button>
              `
              : activeModalType === 'blocked'
              ? (() => {
                  const blockedList = state.getBlockedUsers();
                  if (blockedList.length === 0) {
                    return `
                      <div class="text-center py-5 px-4 rounded-[28px] bg-white border-2 border-brand-peachBorder/70 space-y-2 shadow-sm">
                        <span class="text-3xl block">🛡️</span>
                        <p class="font-black text-brand-dark font-baloo">مفيش حسابات محظورة دلوقتي.</p>
                        <p class="text-xs text-brand-subtleGray">تقدر تحظر أي مستخدم مباشرة من قائمة الثلاث نقط في ملفات الحيوانات أو جوا المحادثة.</p>
                      </div>
                    `;
                  }
                  return `
                    <div class="space-y-2.5 max-h-64 overflow-y-auto pl-1 overscroll-contain">
                      ${blockedList
                        .map(
                          (b) => `
                        <div class="flex items-center justify-between gap-2.5 p-3.5 rounded-[26px] bg-white border-2 border-brand-peachBorder/80 shadow-sm">
                          <div class="flex items-center gap-2.5 min-w-0">
                            ${
                                b.userAvatar
                                  ? `<img src="${escapeAttr(sanitizeImageSrc(b.userAvatar, SAFE_FALLBACK_AVATAR_SVG))}" alt="${escapeAttr(b.userName)}" referrerpolicy="no-referrer" loading="lazy" decoding="async" data-fallback-src="${SAFE_FALLBACK_AVATAR_SVG}" class="w-11 h-11 rounded-full object-cover border-2 border-brand-peachBorder shrink-0" />`
                                  : `<div class="w-11 h-11 rounded-full bg-red-500/15 text-red-600 flex items-center justify-center shrink-0"><i class="fa-solid fa-user-slash text-sm"></i></div>`
                            }
                            <div class="min-w-0 text-right">
                              <p class="text-sm font-black text-brand-dark truncate m-0 font-baloo">${escapeHtml(b.userName)}</p>
                              <span class="text-[11px] text-brand-subtleGray font-bold block">${b.petName ? `بخصوص: ${escapeHtml(b.petName)}` : `تاريخ الحظر: ${escapeHtml(b.blockedAt)}`}</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            data-unblock-user-id="${escapeAttr(b.userId)}"
                            class="unblock-user-btn h-10 px-4 rounded-full bg-[#fff5ea] border-2 border-brand-orange/40 text-xs font-black text-brand-orange hover:bg-brand-orange hover:text-white transition cursor-pointer shrink-0 font-baloo active:scale-95"
                          >
                            إلغاء الحظر
                          </button>
                        </div>
                      `
                        )
                        .join('')}
                    </div>
                  `;
                })()
              : activeModalType === 'contact'
              ? `
              <div class="p-4 rounded-[28px] bg-white border-2 border-brand-peachBorder/70 space-y-2 shadow-sm">
                <p class="m-0">لو عندك أي مشكلة أو استفسار، تقدر تبعتلنا مباشرة من شاشة «اتصل بنا» من القائمة.</p>
              </div>
              `
              : activeModalType === 'privacy'
              ? `
              <div id="privacy-policy-modal-body" class="p-4 rounded-[28px] bg-white border-2 border-brand-peachBorder/70 min-h-[140px] max-h-56 overflow-y-auto pl-1 shadow-sm"></div>
              `
              : `
              <div id="terms-modal-body" class="p-4 rounded-[28px] bg-white border-2 border-brand-peachBorder/70 min-h-[140px] max-h-56 overflow-y-auto pl-1 shadow-sm"></div>
              `
          }
        </div>

        <button 
          id="confirm-drawer-submodal-btn" 
          type="button" 
          class="w-full h-12 rounded-full bg-brand-orange hover:bg-brand-orangeHover text-white font-black text-sm shadow-soft cursor-pointer font-baloo transition active:scale-95"
        >
          تمام
        </button>

      </div>
    </div>
  `;
}

export function attachProfileEvents(): void {
  // Add Pet Button
  const openAddPetBtn = document.getElementById('open-add-pet-modal-btn');
  if (openAddPetBtn) {
    openAddPetBtn.addEventListener('click', () => {
      state.setAddPetModalVisible(true, null);
    });
  }

  // Edit Pet Buttons (supports both pencil beside pet name & Edit button)
  const editPetBtns = document.querySelectorAll<HTMLButtonElement>('.edit-pet-btn');
  editPetBtns.forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const petId = btn.getAttribute('data-edit-pet-id');
      const pet = state.getUserPets().find((p) => p.id === petId);
      if (pet) {
        state.setAddPetModalVisible(true, pet);
      }
    });
  });

  // Delete Pet Buttons (Opens confirmation modal before deleting)
  const deletePetBtns = document.querySelectorAll<HTMLButtonElement>('.delete-pet-btn');
  deletePetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const petId = btn.getAttribute('data-delete-pet-id');
      if (petId) {
        state.requestDeletePet(petId);
      }
    });
  });

  // Settings Drawer Opening (button sits inside Header)
  const profileMenuBtn = document.getElementById('profile-menu-dots-btn');
  if (profileMenuBtn) {
    profileMenuBtn.addEventListener('click', () => {
      state.setSettingsOpen(true);
    });
  }

  // Open Profile Avatar Editor
  const openAvatarBtn = document.getElementById('open-avatar-editor-btn');
  if (openAvatarBtn) {
    openAvatarBtn.addEventListener('click', () => {
      isAvatarEditorOpen = true;
      pendingAvatarPreviewDataUrl = '';
      avatarErrorMessage = '';
      isSavingAvatar = false;
      isProcessingAvatarFile = false;
      state.setCurrentTab('profile');
    });
  }

  // Edit Owner Details Button (Opens full original Owner Details edit page)
  const editUserBtn = document.getElementById('edit-user-info-btn');
  if (editUserBtn) {
    editUserBtn.addEventListener('click', () => {
      state.setEditOwnerModalVisible(true);
    });
  }

  // Pet Status Switcher Pills (للتزاوج / للتبني / غير معروض)
  document.querySelectorAll<HTMLButtonElement>('.pet-status-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const petId = btn.getAttribute('data-pet-id');
      const targetStatus = btn.getAttribute('data-target-status') as
        | 'mating'
        | 'adoption'
        | 'not_available'
        | null;
      if (petId && targetStatus) {
        state.requestPetStatusChange(petId, targetStatus);
      }
    });
  });

  // View Own Pet Details (clicks on own pet card header)
  document.querySelectorAll<HTMLElement>('.view-own-pet-detail-btn').forEach((el) => {
    el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.edit-pet-btn')) return;
      const petId = el.getAttribute('data-pet-detail-id');
      const pet = state.getUserPets().find((p) => p.id === petId);
      if (pet) {
        state.setSelectedPetForDetail(pet);
      }
    });
  });

  // Toggle Dual Individual Listing inside Active Group Adoption
  document.querySelectorAll<HTMLButtonElement>('.toggle-individual-dual-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const petId = btn.getAttribute('data-toggle-individual-pet-id');
      const action = btn.getAttribute('data-individual-action') as
        | 'stop_individual'
        | 'enable_individual'
        | null;
      if (petId && action) {
        state.requestAdoptionActionConfirm(action, petId);
      }
    });
  });

  // Preview Group Adoption Listing
  const previewGroupBtn = document.getElementById('preview-group-listing-btn');
  if (previewGroupBtn) {
    previewGroupBtn.addEventListener('click', () => {
      const groupListing = state.getUserGroupAdoptionListing();
      if (groupListing) {
        state.setSelectedPetForDetail(groupListing);
      }
    });
  }

  // Open Group Adoption Editor (Create or Edit Group)
  const openGroupEditorBtn = document.getElementById('open-group-adoption-editor-btn');
  if (openGroupEditorBtn) {
    openGroupEditorBtn.addEventListener('click', () => {
      state.openGroupAdoptionEditor();
    });
  }

  // Dissolve Group Adoption to Independent Listings
  const dissolveGroupBtn = document.getElementById('dissolve-group-adoption-btn-profile');
  if (dissolveGroupBtn) {
    dissolveGroupBtn.addEventListener('click', () => {
      state.requestAdoptionActionConfirm('dissolve_group');
    });
  }
}

function bindDrawerOtaButtons(): void {
  const checkUpdatesBtn = document.getElementById('drawer-check-updates-btn');
  if (checkUpdatesBtn) {
    checkUpdatesBtn.addEventListener('click', () => {
      void state.checkForAppUpdates(true);
    });
  }
  const applyOtaDrawerBtn = document.getElementById('drawer-apply-ota-btn');
  if (applyOtaDrawerBtn) {
    applyOtaDrawerBtn.addEventListener('click', () => {
      void state.applyOtaUpdateNow();
    });
  }
  const restartOtaDrawerBtn = document.getElementById('drawer-restart-ota-btn');
  if (restartOtaDrawerBtn) {
    restartOtaDrawerBtn.addEventListener('click', () => {
      void state.restartForStagedOtaUpdate();
    });
  }
}

export function syncProfileDrawerContentInPlace(): void {
  const drawerPanel = document.getElementById('profile-drawer-panel');
  if (!drawerPanel) return;
  drawerPanel.classList.remove('meow-drawer-enter-rtl');

  const savedCountEl = document.getElementById('drawer-saved-pets-count');
  if (savedCountEl) {
    savedCountEl.textContent = String(state.getSavedPets().length);
  }

  const blockedBadge = document.getElementById('drawer-blocked-count-badge');
  if (blockedBadge) {
    const blockedCount = state.getBlockedUsers().length;
    blockedBadge.textContent = String(blockedCount);
    blockedBadge.classList.toggle('hidden', blockedCount === 0);
  }

  const notificationsEnabled = state.getNotificationsEnabled();
  const notifIconWrap = document.getElementById('drawer-notifications-icon-wrap');
  if (notifIconWrap) {
    notifIconWrap.className = `w-9 h-9 rounded-full ${
      notificationsEnabled
        ? 'bg-emerald-500/15 text-emerald-600 border-emerald-200'
        : 'bg-brand-orange/15 text-brand-orange border-brand-peachBorder/80'
    } border flex items-center justify-center shrink-0`;
  }
  const notifStatusText = document.getElementById('notifications-status-text');
  if (notifStatusText) {
    notifStatusText.textContent = notificationsEnabled ? 'الإشعارات مفعلة' : 'الإشعارات متوقفة';
  }
  const notifToggle = document.getElementById('drawer-notifications-toggle');
  if (notifToggle) {
    notifToggle.setAttribute('aria-checked', notificationsEnabled ? 'true' : 'false');
    notifToggle.className = `w-12 h-7 rounded-full p-1 transition-colors duration-200 relative shrink-0 cursor-pointer shadow-inner overflow-hidden ${
      notificationsEnabled ? 'bg-emerald-500' : 'bg-gray-300'
    }`;
  }
  const notifKnob = document.getElementById('drawer-notifications-knob');
  if (notifKnob) {
    notifKnob.className = `w-5 h-5 rounded-full bg-white shadow-md transform transition-transform duration-200 ${
      notificationsEnabled ? 'translate-x-0' : '-translate-x-5'
    }`;
  }

  const showPhone = state.getShowPhoneInProfile();
  const showPhoneWrap = document.getElementById('drawer-show-phone-icon-wrap');
  if (showPhoneWrap) {
    showPhoneWrap.className = `w-9 h-9 rounded-full ${
      showPhone
        ? 'bg-emerald-500/15 text-emerald-600 border border-emerald-200'
        : 'bg-brand-orange/15 text-brand-orange border border-brand-peachBorder/80'
    } flex items-center justify-center shrink-0`;
  }
  const showPhoneIcon = document.getElementById('drawer-show-phone-icon');
  if (showPhoneIcon) {
    showPhoneIcon.textContent = showPhone ? 'visibility' : 'visibility_off';
  }
  const showPhoneText = document.getElementById('show-phone-privacy-status-text');
  if (showPhoneText) {
    showPhoneText.textContent = showPhone
      ? 'شغال • رقم الموبايل ظاهر في ملفات حيواناتك والمحادثات'
      : 'مقفول افتراضيًا • رقم الموبايل مخفي عن الناس';
  }
  const showPhoneToggle = document.getElementById('drawer-show-phone-toggle');
  if (showPhoneToggle) {
    showPhoneToggle.setAttribute('aria-checked', showPhone ? 'true' : 'false');
    showPhoneToggle.className = `w-12 h-7 rounded-full p-1 transition-colors duration-200 relative shrink-0 cursor-pointer shadow-inner overflow-hidden ${
      showPhone ? 'bg-emerald-500' : 'bg-gray-300'
    }`;
  }
  const showPhoneKnob = document.getElementById('drawer-show-phone-knob');
  if (showPhoneKnob) {
    showPhoneKnob.className = `w-5 h-5 rounded-full bg-white shadow-md transform transition-transform duration-200 ${
      showPhone ? 'translate-x-0' : '-translate-x-5'
    }`;
  }

  const otaSlot = document.getElementById('drawer-ota-card-slot');
  if (otaSlot) {
    const nextOtaHtml = renderDrawerOtaCardInnerHtml();
    if (otaSlot.innerHTML !== nextOtaHtml) {
      otaSlot.innerHTML = nextOtaHtml;
      bindDrawerOtaButtons();
    }
  }
}

export function attachProfileDrawerEvents(): void {
  const closeDrawerBtn = document.getElementById('close-profile-drawer-btn');
  const drawerBackdrop = document.getElementById('profile-drawer-backdrop');
  const drawerPanel = document.getElementById('profile-drawer-panel');
  let isClosingDrawer = false;

  if (drawerPanel) {
    drawerPanel.addEventListener(
      'animationend',
      (e) => {
        if (e.animationName === 'meow-drawer-enter-rtl') {
          drawerPanel.classList.remove('meow-drawer-enter-rtl');
        }
      },
      { once: true }
    );
  }

  const closeDrawer = () => {
    if (isClosingDrawer) return;
    isClosingDrawer = true;
    if (drawerPanel) {
      drawerPanel.classList.remove('meow-drawer-enter-rtl');
      drawerPanel.classList.add('meow-drawer-exit-rtl');
      if (drawerBackdrop) {
        drawerBackdrop.classList.add('pointer-events-auto');
        drawerBackdrop.style.transition = 'opacity 180ms ease-out';
        drawerBackdrop.style.opacity = '0';
      }
      window.setTimeout(() => {
        setProfileDrawerScrollLock(false);
        state.setSettingsOpen(false);
      }, 200);
    } else {
      setProfileDrawerScrollLock(false);
      state.setSettingsOpen(false);
    }
  };

  if (drawerPanel) {
    attachSwipeToCloseDrawer(
      drawerPanel,
      drawerBackdrop,
      () => {
        setProfileDrawerScrollLock(false);
        state.setSettingsOpen(false);
      },
      'right'
    );
  }

  if (closeDrawerBtn) closeDrawerBtn.addEventListener('click', closeDrawer);
  if (drawerBackdrop) {
    drawerBackdrop.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (e.target === drawerBackdrop || !target?.closest('#profile-drawer-panel')) {
        closeDrawer();
      }
    });
  }

  bindDrawerOtaButtons();

  // Notifications Toggle in Drawer
  const notificationsToggle = document.getElementById('drawer-notifications-toggle');
  if (notificationsToggle) {
    notificationsToggle.addEventListener('click', () => {
      state.setNotificationsEnabled(!state.getNotificationsEnabled());
    });
  }

  // Phone Visibility Toggle in Drawer Privacy Section
  const showPhoneToggle = document.getElementById('drawer-show-phone-toggle');
  if (showPhoneToggle) {
    showPhoneToggle.addEventListener('click', () => {
      state.setShowPhoneInProfile(!state.getShowPhoneInProfile());
    });
  }

  // Saved Pets Button in Drawer
  const savedPetsBtn = document.getElementById('drawer-saved-pets-btn');
  if (savedPetsBtn) {
    savedPetsBtn.addEventListener('click', () => {
      setProfileDrawerScrollLock(false);
      state.setSettingsOpen(false);
      state.openSavedPetsView();
    });
  }

  // Contact Us Button in Drawer
  const contactUsBtn = document.getElementById('drawer-contact-us-btn');
  if (contactUsBtn) {
    contactUsBtn.addEventListener('click', () => {
      setProfileDrawerScrollLock(false);
      state.setSettingsOpen(false);
      state.openContactView();
    });
  }

  // Drawer Action Items (Blocked, Privacy, Terms)
  const drawerActionBtns = document.querySelectorAll<HTMLButtonElement>('[data-drawer-action]');
  drawerActionBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.getAttribute('data-drawer-action') as any;
      if (action) {
        activeModalType = action;
        state.setCurrentTab('profile');
      }
    });
  });

  // Admin Moderation Panel Button in Drawer (Admin/Moderator ONLY)
  const adminModerationBtn = document.getElementById('drawer-admin-moderation-btn');
  if (adminModerationBtn) {
    adminModerationBtn.addEventListener('click', () => {
      if (!state.isCurrentUserAdmin()) return;
      isAdminModerationOpen = true;
      adminConfirmTarget = null;
      adminDeleteReasonInput = '';
      adminErrorMessage = '';
      adminLoading = true;
      state.setCurrentTab('profile');
      void state.loadAdminModerationOverview(adminSearchQuery).then((res) => {
        adminLoading = false;
        if (res.success) {
          adminUsersList = res.users;
          adminPetsList = res.pets;
          adminErrorMessage = '';
        } else {
          adminErrorMessage = res.errorMessage || 'تعذر تحميل بيانات الإدارة.';
        }
        state.setCurrentTab('profile');
      });
    });
  }

  // Sign Out Button in Drawer
  const signOutBtn = document.getElementById('drawer-sign-out-btn');
  if (signOutBtn) {
    signOutBtn.addEventListener('click', () => {
      isSignOutConfirmOpen = true;
      isSigningOut = false;
      signOutErrorMessage = '';
      state.setCurrentTab('profile');
    });
  }
}

export function attachProfileSubModalEvents(): void {
  // Delete Pet Confirmation Modal Events
  const confirmDeletePetBtn = document.getElementById('confirm-delete-pet-btn');
  const cancelDeletePetBtn = document.getElementById('cancel-delete-pet-btn');
  const deletePetBackdrop = document.getElementById('delete-pet-confirm-backdrop');
  if (confirmDeletePetBtn) {
    confirmDeletePetBtn.addEventListener('click', () => state.confirmDeletePet());
  }
  if (cancelDeletePetBtn) {
    cancelDeletePetBtn.addEventListener('click', () => state.cancelDeletePet());
  }
  if (deletePetBackdrop) {
    deletePetBackdrop.addEventListener('click', (e) => {
      if (e.target === deletePetBackdrop) state.cancelDeletePet();
    });
  }

  // Status Change Confirmation Modal Events
  const confirmStatusChangeBtn = document.getElementById('confirm-status-change-btn');
  const cancelStatusChangeBtn = document.getElementById('cancel-status-change-btn');
  const statusChangeBackdrop = document.getElementById('status-change-confirm-backdrop');
  if (confirmStatusChangeBtn) {
    confirmStatusChangeBtn.addEventListener('click', () => state.confirmPetStatusChange());
  }
  if (cancelStatusChangeBtn) {
    cancelStatusChangeBtn.addEventListener('click', () => state.cancelPetStatusChange());
  }
  if (statusChangeBackdrop) {
    statusChangeBackdrop.addEventListener('click', (e) => {
      if (e.target === statusChangeBackdrop) state.cancelPetStatusChange();
    });
  }

  const confirmAdoptionActionBtn = document.getElementById('confirm-adoption-action-btn');
  const cancelAdoptionActionBtn = document.getElementById('cancel-adoption-action-btn');
  const adoptionActionBackdrop = document.getElementById('adoption-action-confirm-backdrop');
  if (confirmAdoptionActionBtn) {
    confirmAdoptionActionBtn.addEventListener('click', () => state.confirmAdoptionAction());
  }
  if (cancelAdoptionActionBtn) {
    cancelAdoptionActionBtn.addEventListener('click', () => state.cancelAdoptionActionConfirm());
  }
  if (adoptionActionBackdrop) {
    adoptionActionBackdrop.addEventListener('click', (e) => {
      if (e.target === adoptionActionBackdrop) state.cancelAdoptionActionConfirm();
    });
  }

  // Close Sub-modal
  const closeSubmodalBtn = document.getElementById('close-drawer-submodal-btn');
  const confirmSubmodalBtn = document.getElementById('confirm-drawer-submodal-btn');
  const submodalBackdrop = document.getElementById('drawer-submodal-backdrop');

  const closeSubmodal = () => {
    activeModalType = null;
    state.setCurrentTab('profile');
  };

  if (closeSubmodalBtn) closeSubmodalBtn.addEventListener('click', closeSubmodal);
  if (confirmSubmodalBtn) confirmSubmodalBtn.addEventListener('click', closeSubmodal);
  if (submodalBackdrop) {
    submodalBackdrop.addEventListener('click', (e) => {
      if (e.target === submodalBackdrop) closeSubmodal();
    });
  }
  const submodalSheet = document.getElementById('drawer-submodal-sheet');
  if (submodalSheet) {
    attachSheetDragToDismiss(submodalSheet, {
      backdropEl: submodalBackdrop,
      handleSelector: '#drawer-submodal-drag-handle',
      scrollContainerSelector: '#drawer-submodal-sheet',
      onClose: closeSubmodal,
    });
  }

  // Unblock user buttons inside Blocked Accounts modal
  const unblockBtns = document.querySelectorAll<HTMLButtonElement>('.unblock-user-btn');
  unblockBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const uid = btn.getAttribute('data-unblock-user-id');
      if (uid) {
        state.unblockUser(uid);
      }
    });
  });

  // Open OTP Account Deletion modal from Account Settings modal
  const openDeleteAccountBtn = document.getElementById('open-delete-account-modal-btn');
  if (openDeleteAccountBtn) {
    openDeleteAccountBtn.addEventListener('click', () => {
      activeModalType = null;
      isDeleteAccountModalOpen = true;
      deleteAccountOtpSent = false;
      deleteAccountMaskedEmail = '';
      deleteAccountOtpInput = '';
      deleteAccountAcknowledged = false;
      isSendingDeleteOtp = false;
      isConfirmingDeleteAccount = false;
      deleteAccountErrorMessage = '';
      deleteAccountStatusMessage = '';
      stopDeleteAccountCooldownTimer();
      deleteAccountCooldownUntilMs = 0;
      state.setCurrentTab('profile');
    });
  }

  // Avatar Editor Modal Events
  const avatarBackdrop = document.getElementById('avatar-editor-backdrop');
  const closeAvatarBtn = document.getElementById('close-avatar-editor-btn');
  const pickAvatarBtn = document.getElementById('pick-profile-avatar-btn');
  const avatarFileInput = document.getElementById('profile-avatar-file-input') as HTMLInputElement | null;
  const saveAvatarBtn = document.getElementById('save-profile-avatar-btn');
  const clearPendingAvatarBtn = document.getElementById('clear-pending-avatar-btn');
  const restoreGoogleAvatarBtn = document.getElementById('restore-google-avatar-btn');
  const removeCustomAvatarBtn = document.getElementById('remove-custom-avatar-btn');

  const closeAvatarEditor = () => {
    if (isSavingAvatar || isProcessingAvatarFile) return;
    isAvatarEditorOpen = false;
    pendingAvatarPreviewDataUrl = '';
    avatarErrorMessage = '';
    state.setCurrentTab('profile');
  };

  if (closeAvatarBtn) closeAvatarBtn.addEventListener('click', closeAvatarEditor);
  if (avatarBackdrop) {
    avatarBackdrop.addEventListener('click', (e) => {
      if (e.target === avatarBackdrop) closeAvatarEditor();
    });
  }

  if (pickAvatarBtn && avatarFileInput) {
    pickAvatarBtn.addEventListener('click', () => {
      if (isSavingAvatar || isProcessingAvatarFile) return;
      avatarFileInput.value = '';
      avatarFileInput.click();
    });
  }

  if (avatarFileInput) {
    avatarFileInput.addEventListener('change', async () => {
      const file = avatarFileInput.files?.[0];
      if (!file) return;
      isProcessingAvatarFile = true;
      avatarErrorMessage = '';
      state.setCurrentTab('profile');

      const result = await processImageFileForUpload(file, {
        maxDimension: 512,
        quality: 0.82,
        bucket: 'avatars',
      });
      isProcessingAvatarFile = false;
      if (result.success) {
        pendingAvatarPreviewDataUrl = result.dataUrl;
        avatarErrorMessage = '';
      } else {
        avatarErrorMessage = result.errorMessage;
      }
      state.setCurrentTab('profile');
    });
  }

  if (clearPendingAvatarBtn) {
    clearPendingAvatarBtn.addEventListener('click', () => {
      if (isSavingAvatar) return;
      pendingAvatarPreviewDataUrl = '';
      avatarErrorMessage = '';
      state.setCurrentTab('profile');
    });
  }

  if (saveAvatarBtn) {
    saveAvatarBtn.addEventListener('click', async () => {
      if (isSavingAvatar || !pendingAvatarPreviewDataUrl) return;
      isSavingAvatar = true;
      avatarErrorMessage = '';
      state.setCurrentTab('profile');

      const res = await state.updateUserProfileAvatar(pendingAvatarPreviewDataUrl);
      isSavingAvatar = false;
      if (res.success) {
        isAvatarEditorOpen = false;
        pendingAvatarPreviewDataUrl = '';
        avatarErrorMessage = '';
      } else {
        avatarErrorMessage =
          res.errorMessage || 'ماقدرناش نحفظ صورة البروفايل، وخلّينا صورتك الحالية زي ما هي.';
      }
      state.setCurrentTab('profile');
    });
  }

  if (restoreGoogleAvatarBtn) {
    restoreGoogleAvatarBtn.addEventListener('click', async () => {
      if (isSavingAvatar) return;
      isSavingAvatar = true;
      avatarErrorMessage = '';
      state.setCurrentTab('profile');

      const res = await state.restoreGoogleProfileAvatar();
      isSavingAvatar = false;
      if (res.success) {
        isAvatarEditorOpen = false;
        pendingAvatarPreviewDataUrl = '';
        avatarErrorMessage = '';
      } else {
        avatarErrorMessage =
          res.errorMessage || 'ماقدرناش نرجّع صورة Google، وخلّينا صورتك الحالية زي ما هي.';
      }
      state.setCurrentTab('profile');
    });
  }

  if (removeCustomAvatarBtn) {
    removeCustomAvatarBtn.addEventListener('click', async () => {
      if (isSavingAvatar) return;
      isSavingAvatar = true;
      avatarErrorMessage = '';
      state.setCurrentTab('profile');

      const res = await state.updateUserProfileAvatar('');
      isSavingAvatar = false;
      if (res.success) {
        isAvatarEditorOpen = false;
        pendingAvatarPreviewDataUrl = '';
        avatarErrorMessage = '';
      } else {
        avatarErrorMessage =
          res.errorMessage || 'ماقدرناش نشيل الصورة، وخلّينا صورتك الحالية زي ما هي.';
      }
      state.setCurrentTab('profile');
    });
  }

  const confirmSignOutBtn = document.getElementById('confirm-sign-out-btn') as HTMLButtonElement | null;
  const cancelSignOutBtn = document.getElementById('cancel-sign-out-btn') as HTMLButtonElement | null;
  const signOutBackdrop = document.getElementById('sign-out-confirm-backdrop');

  const closeSignOutModal = () => {
    if (isSigningOut) return;
    isSignOutConfirmOpen = false;
    signOutErrorMessage = '';
    state.setCurrentTab('profile');
  };

  if (cancelSignOutBtn) {
    cancelSignOutBtn.addEventListener('click', closeSignOutModal);
  }
  if (signOutBackdrop) {
    signOutBackdrop.addEventListener('click', (e) => {
      if (e.target === signOutBackdrop) closeSignOutModal();
    });
  }
  if (confirmSignOutBtn) {
    confirmSignOutBtn.addEventListener('click', async () => {
      if (isSigningOut) return;
      isSigningOut = true;
      signOutErrorMessage = '';
      state.setCurrentTab('profile');

      const result = await state.signOutSupabaseAccount();
      isSigningOut = false;
      if (result.success) {
        setProfileDrawerScrollLock(false);
        isSignOutConfirmOpen = false;
        isDeleteAccountModalOpen = false;
        isAdminModerationOpen = false;
        activeModalType = null;
        signOutErrorMessage = '';
      } else {
        signOutErrorMessage =
          result.errorMessage || 'ماقدرناش نسجّل خروجك دلوقتي. جرب تاني.';
        state.setCurrentTab('profile');
      }
    });
  }

  // Delete Account with OTP Modal Events
  const deleteAccBackdrop = document.getElementById('delete-account-confirm-backdrop');
  const cancelDeleteAccBtn = document.getElementById('cancel-delete-account-btn');
  const sendDeleteOtpBtn = document.getElementById('send-delete-account-otp-btn') as HTMLButtonElement | null;
  const otpInputEl = document.getElementById('delete-account-otp-input') as HTMLInputElement | null;
  const ackCheckboxEl = document.getElementById('delete-account-ack-checkbox') as HTMLInputElement | null;
  const confirmDeleteAccBtn = document.getElementById('confirm-delete-account-btn') as HTMLButtonElement | null;

  const closeDeleteAccountModal = () => {
    if (isSendingDeleteOtp || isConfirmingDeleteAccount) return;
    isDeleteAccountModalOpen = false;
    deleteAccountErrorMessage = '';
    deleteAccountStatusMessage = '';
    stopDeleteAccountCooldownTimer();
    state.setCurrentTab('profile');
  };

  const syncDeleteConfirmButtonState = () => {
    if (!confirmDeleteAccBtn) return;
    const ready =
      /^\d{6}$/.test(deleteAccountOtpInput.trim()) &&
      deleteAccountAcknowledged &&
      !isSendingDeleteOtp &&
      !isConfirmingDeleteAccount;
    confirmDeleteAccBtn.disabled = !ready;
  };

  if (cancelDeleteAccBtn) {
    cancelDeleteAccBtn.addEventListener('click', closeDeleteAccountModal);
  }
  if (deleteAccBackdrop) {
    deleteAccBackdrop.addEventListener('click', (e) => {
      if (e.target === deleteAccBackdrop) closeDeleteAccountModal();
    });
  }
  if (otpInputEl) {
    otpInputEl.addEventListener('input', () => {
      const cleaned = otpInputEl.value.replace(/\D/g, '').slice(0, 6);
      if (otpInputEl.value !== cleaned) {
        otpInputEl.value = cleaned;
      }
      deleteAccountOtpInput = cleaned;
      syncDeleteConfirmButtonState();
    });
  }
  if (ackCheckboxEl) {
    ackCheckboxEl.addEventListener('change', () => {
      deleteAccountAcknowledged = Boolean(ackCheckboxEl.checked);
      syncDeleteConfirmButtonState();
    });
  }
  if (sendDeleteOtpBtn) {
    sendDeleteOtpBtn.addEventListener('click', async () => {
      if (isSendingDeleteOtp || isConfirmingDeleteAccount || getDeleteAccountRemainingCooldownSec() > 0) {
        return;
      }
      isSendingDeleteOtp = true;
      deleteAccountErrorMessage = '';
      deleteAccountStatusMessage = '';
      state.setCurrentTab('profile');

      const res = await state.requestAccountDeletionOtp();
      isSendingDeleteOtp = false;
      if (res.success) {
        deleteAccountOtpSent = true;
        deleteAccountMaskedEmail = res.maskedEmail || '';
        deleteAccountStatusMessage = res.maskedEmail
          ? `تم إرسال رمز التحقق (6 أرقام) إلى ${res.maskedEmail}`
          : 'تم إرسال رمز التحقق (6 أرقام) إلى بريدك الإلكتروني المسجل.';
        startDeleteAccountCooldownTimer(res.cooldownSeconds ?? 45);
      } else {
        deleteAccountErrorMessage =
          res.errorMessage || 'تعذر إرسال رمز التأكيد حاليًا، حاول مرة أخرى.';
        if (res.retryAfterSeconds && res.retryAfterSeconds > 0) {
          startDeleteAccountCooldownTimer(res.retryAfterSeconds);
        }
      }
      state.setCurrentTab('profile');
    });
  }
  if (confirmDeleteAccBtn) {
    confirmDeleteAccBtn.addEventListener('click', async () => {
      if (isSendingDeleteOtp || isConfirmingDeleteAccount) return;
      isConfirmingDeleteAccount = true;
      deleteAccountErrorMessage = '';
      state.setCurrentTab('profile');

      const res = await state.confirmAccountDeletionWithOtp(
        deleteAccountOtpInput,
        deleteAccountAcknowledged
      );
      isConfirmingDeleteAccount = false;
      if (res.success) {
        stopDeleteAccountCooldownTimer();
        setProfileDrawerScrollLock(false);
        isDeleteAccountModalOpen = false;
        isSignOutConfirmOpen = false;
        isAdminModerationOpen = false;
        activeModalType = null;
        deleteAccountOtpInput = '';
        deleteAccountAcknowledged = false;
        deleteAccountOtpSent = false;
        deleteAccountStatusMessage = '';
        deleteAccountErrorMessage = '';
      } else {
        deleteAccountErrorMessage =
          res.errorMessage || 'تعذر تأكيد حذف الحساب. تحقق من الرمز وحاول مرة أخرى.';
        state.setCurrentTab('profile');
      }
    });
  }

  // Admin Moderation Modal Events (Admin/Moderator ONLY)
  const adminBackdrop = document.getElementById('admin-moderation-backdrop');
  const closeAdminBtn = document.getElementById('close-admin-moderation-btn');
  const adminUsersTabBtn = document.getElementById('admin-tab-users');
  const adminPetsTabBtn = document.getElementById('admin-tab-pets');
  const adminSearchInputEl = document.getElementById('admin-moderation-search-input') as HTMLInputElement | null;
  const adminSearchBtn = document.getElementById('admin-moderation-search-btn');
  const adminReasonInputEl = document.getElementById('admin-delete-reason-input') as HTMLInputElement | null;
  const confirmAdminDeleteBtn = document.getElementById('confirm-admin-delete-target-btn');
  const cancelAdminDeleteBtn = document.getElementById('cancel-admin-delete-target-btn');

  const closeAdminModal = () => {
    if (adminActionBusy) return;
    isAdminModerationOpen = false;
    adminConfirmTarget = null;
    adminDeleteReasonInput = '';
    adminErrorMessage = '';
    state.setCurrentTab('profile');
  };

  const refreshAdminOverview = async () => {
    if (!state.isCurrentUserAdmin()) return;
    adminLoading = true;
    adminErrorMessage = '';
    state.setCurrentTab('profile');
    const res = await state.loadAdminModerationOverview(adminSearchQuery);
    adminLoading = false;
    if (res.success) {
      adminUsersList = res.users;
      adminPetsList = res.pets;
    } else {
      adminErrorMessage = res.errorMessage || 'تعذر تحديث قائمة الإدارة.';
    }
    state.setCurrentTab('profile');
  };

  if (closeAdminBtn) closeAdminBtn.addEventListener('click', closeAdminModal);
  if (adminBackdrop) {
    adminBackdrop.addEventListener('click', (e) => {
      if (e.target === adminBackdrop) closeAdminModal();
    });
  }
  if (adminUsersTabBtn) {
    adminUsersTabBtn.addEventListener('click', () => {
      if (adminActionBusy) return;
      adminModerationTab = 'users';
      adminConfirmTarget = null;
      state.setCurrentTab('profile');
    });
  }
  if (adminPetsTabBtn) {
    adminPetsTabBtn.addEventListener('click', () => {
      if (adminActionBusy) return;
      adminModerationTab = 'pets';
      adminConfirmTarget = null;
      state.setCurrentTab('profile');
    });
  }
  if (adminSearchInputEl) {
    adminSearchInputEl.addEventListener('input', () => {
      adminSearchQuery = adminSearchInputEl.value;
    });
  }
  if (adminSearchBtn) {
    adminSearchBtn.addEventListener('click', () => {
      void refreshAdminOverview();
    });
  }
  if (adminReasonInputEl) {
    adminReasonInputEl.addEventListener('input', () => {
      adminDeleteReasonInput = adminReasonInputEl.value;
    });
  }

  document.querySelectorAll<HTMLButtonElement>('.admin-delete-user-trigger').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (adminActionBusy) return;
      const uid = btn.getAttribute('data-admin-user-id') || '';
      const uname = btn.getAttribute('data-admin-user-name') || 'مستخدم';
      const uemail = btn.getAttribute('data-admin-user-email') || '';
      if (!uid) return;
      adminConfirmTarget = {
        kind: 'user',
        id: uid,
        title: `حذف حساب: ${uname}`,
        subtitle: uemail || uid,
      };
      adminDeleteReasonInput = '';
      adminErrorMessage = '';
      state.setCurrentTab('profile');
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.admin-delete-pet-trigger').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (adminActionBusy) return;
      const pid = btn.getAttribute('data-admin-pet-id') || '';
      const pname = btn.getAttribute('data-admin-pet-name') || 'حيوان أليف';
      const ownerName = btn.getAttribute('data-admin-pet-owner') || '';
      if (!pid) return;
      adminConfirmTarget = {
        kind: 'pet',
        id: pid,
        title: `حذف ملف الحيوان: ${pname}`,
        subtitle: ownerName ? `المالك: ${ownerName}` : pid,
      };
      adminDeleteReasonInput = '';
      adminErrorMessage = '';
      state.setCurrentTab('profile');
    });
  });

  if (cancelAdminDeleteBtn) {
    cancelAdminDeleteBtn.addEventListener('click', () => {
      if (adminActionBusy) return;
      adminConfirmTarget = null;
      adminDeleteReasonInput = '';
      state.setCurrentTab('profile');
    });
  }

  if (confirmAdminDeleteBtn) {
    confirmAdminDeleteBtn.addEventListener('click', async () => {
      if (adminActionBusy || !adminConfirmTarget) return;
      adminActionBusy = true;
      adminErrorMessage = '';
      const target = adminConfirmTarget;
      const reason = adminDeleteReasonInput;
      state.setCurrentTab('profile');

      const res =
        target.kind === 'user'
          ? await state.adminDeleteUserAccount(target.id, reason)
          : await state.adminDeletePetListing(target.id, reason);

      adminActionBusy = false;
      if (res.success) {
        if (target.kind === 'user') {
          adminUsersList = adminUsersList.filter((u) => u.id !== target.id);
          adminPetsList = adminPetsList.filter((p) => p.ownerId !== target.id);
        } else {
          adminPetsList = adminPetsList.filter((p) => p.id !== target.id);
        }
        adminConfirmTarget = null;
        adminDeleteReasonInput = '';
      } else {
        adminErrorMessage = res.errorMessage || 'تعذر تنفيذ إجراء الحذف الإداري.';
      }
      state.setCurrentTab('profile');
    });
  }
}

export function attachProfileOverlayEvents(): void {
  attachProfileDrawerEvents();
  attachProfileSubModalEvents();
}

function renderAvatarEditorModal(user: ReturnType<typeof state.getUser>): string {
  if (!isAvatarEditorOpen) return '';
  const googleAvatar = state.getGoogleAccountAvatarUrl();
  const hasCustom = state.hasCustomProfileAvatar();
  const previewSrc = pendingAvatarPreviewDataUrl || user.avatar;
  const showGoogleRestore = Boolean(googleAvatar) && (user.avatar !== googleAvatar || Boolean(pendingAvatarPreviewDataUrl));

  return `
    <div id="avatar-editor-backdrop" class="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div class="bg-[#FFF9E9] dark:bg-[#27201B] w-full max-w-sm rounded-t-[32px] rounded-b-none sm:rounded-[32px] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6 border-2 border-b-0 sm:border-b-2 border-brand-peachBorder dark:border-warm-darkBorder shadow-2xl space-y-4 text-right animate-slide-up font-baloo text-[#2d221b] dark:text-white">
        <div class="flex items-center justify-between pb-3 border-b border-brand-peachBorder/60 dark:border-warm-darkBorder">
          <div>
            <h3 class="text-lg font-black m-0">صورة الملف الشخصي</h3>
            <p class="text-[11px] font-bold text-brand-subtleGray m-0 mt-0.5">
              مستقلة تماماً عن صورة حساب Google
            </p>
          </div>
          <button
            id="close-avatar-editor-btn"
            type="button"
            aria-label="إغلاق"
            class="w-9 h-9 rounded-full bg-white dark:bg-[#342A24] border border-brand-peachBorder text-brand-dark dark:text-white flex items-center justify-center cursor-pointer"
          >
            <i class="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <div class="flex flex-col items-center gap-3 py-1">
          <div class="w-28 h-28 rounded-full p-1 bg-gradient-to-tr from-brand-orange to-brand-peachBorder shadow-soft overflow-hidden">
            <img
              id="avatar-editor-preview-img"
              src="${escapeAttr(sanitizeImageSrc(previewSrc, SAFE_FALLBACK_AVATAR_SVG))}"
              alt="${escapeAttr(user.name)}"
              referrerpolicy="no-referrer"
              data-fallback-src="${SAFE_FALLBACK_AVATAR_SVG}"
              class="w-full h-full rounded-full object-cover"
            />
          </div>
          ${
            pendingAvatarPreviewDataUrl
              ? `<span class="px-3 py-0.5 rounded-full bg-brand-orange/15 text-brand-orange text-[11px] font-black">معاينة الصورة الجديدة قبل الحفظ</span>`
              : isProcessingAvatarFile
                ? `<span class="px-3 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-black">بنجهز ونضغط الصورة...</span>`
                : ''
          }
        </div>

        ${
          avatarErrorMessage
            ? `<div id="profile-avatar-error" role="alert" class="rounded-2xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700 leading-relaxed">${escapeHtml(avatarErrorMessage)}</div>`
            : ''
        }

        <input
          id="profile-avatar-file-input"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          class="hidden"
        />

        <div class="space-y-2">
          <button
            id="pick-profile-avatar-btn"
            type="button"
            ${isSavingAvatar || isProcessingAvatarFile ? 'disabled' : ''}
            class="w-full h-11 rounded-2xl bg-white dark:bg-[#342A24] border-2 border-brand-peachBorder hover:border-brand-orange text-brand-dark dark:text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition active:scale-95"
          >
            <i class="fa-solid fa-images text-brand-orange"></i>
            <span>${pendingAvatarPreviewDataUrl ? 'اختيار صورة أخرى من المعرض' : 'اختيار صورة من المعرض'}</span>
          </button>

          ${
            pendingAvatarPreviewDataUrl
              ? `
                <div class="grid grid-cols-2 gap-2">
                  <button
                    id="save-profile-avatar-btn"
                    type="button"
                    ${isSavingAvatar ? 'disabled' : ''}
                    class="h-11 rounded-2xl bg-brand-orange hover:bg-brand-orangeHover text-white font-black text-xs sm:text-sm shadow-soft transition cursor-pointer active:scale-95"
                  >
                    ${isSavingAvatar ? 'بنحفظ...' : 'حفظ الصورة'}
                  </button>
                  <button
                    id="clear-pending-avatar-btn"
                    type="button"
                    ${isSavingAvatar ? 'disabled' : ''}
                    class="h-11 rounded-2xl bg-white border-2 border-brand-peachBorder text-brand-dark font-black text-xs sm:text-sm transition cursor-pointer active:scale-95"
                  >
                    إلغاء المعاينة
                  </button>
                </div>
              `
              : ''
          }

          ${
            showGoogleRestore
              ? `
                <button
                  id="restore-google-avatar-btn"
                  type="button"
                  ${isSavingAvatar || isProcessingAvatarFile ? 'disabled' : ''}
                  class="w-full h-11 rounded-2xl bg-amber-50/90 border border-brand-peachBorder text-brand-dark hover:border-brand-orange font-black text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition active:scale-95"
                >
                  <i class="fa-brands fa-google text-brand-orange"></i>
                  <span>استعادة صورة حساب Google</span>
                </button>
              `
              : !googleAvatar && hasCustom && !pendingAvatarPreviewDataUrl
                ? `
                  <button
                    id="remove-custom-avatar-btn"
                    type="button"
                    ${isSavingAvatar || isProcessingAvatarFile ? 'disabled' : ''}
                    class="w-full h-10 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 font-black text-xs flex items-center justify-center gap-2 cursor-pointer transition active:scale-95"
                  >
                    <i class="fa-solid fa-trash-can"></i>
                    <span>إزالة الصورة الشخصية</span>
                  </button>
                `
                : ''
          }
        </div>
      </div>
    </div>
  `;
}

function renderSignOutConfirmModal(user: ReturnType<typeof state.getUser>): string {
  if (!isSignOutConfirmOpen) return '';

  return `
    <div id="sign-out-confirm-backdrop" class="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div class="bg-[#FFF9E9] w-full max-w-sm rounded-t-[32px] rounded-b-none sm:rounded-[32px] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6 border-2 border-b-0 sm:border-b-2 border-[#d6c7b2] shadow-2xl space-y-4 text-right animate-slide-up font-baloo text-[#2d221b]">
        <div class="flex items-center gap-3 pb-3 border-b border-[#d6c7b2]/60">
          <div class="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-600 flex items-center justify-center text-xl shrink-0 border border-rose-200">
            <i class="fa-solid fa-right-from-bracket"></i>
          </div>
          <div class="min-w-0">
            <h3 class="text-lg font-black text-[#1a1612] m-0">تأكيد تسجيل الخروج</h3>
            <p class="text-xs font-bold text-[#786555] m-0 truncate">
              ${escapeHtml(user.email || user.name || 'حسابك الحالي')}
            </p>
          </div>
        </div>

        <div class="p-3.5 rounded-2xl bg-[#fffefc] border border-[#d6c7b2] space-y-1.5">
          <p class="text-sm font-black text-[#1a1612] m-0">
            متأكد إنك عايز تسجّل خروج؟
          </p>
          <p class="text-xs font-bold text-[#786555] leading-relaxed m-0">
            هنخرجك من الجلسة الحالية ونرجّعك لشاشة الدخول عشان تدخل بحسابك أو بحساب تاني.
          </p>
        </div>

        ${
          signOutErrorMessage
            ? `<div id="sign-out-error-msg" class="rounded-2xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700 leading-relaxed" role="alert">${escapeHtml(signOutErrorMessage)}</div>`
            : ''
        }

        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <button
            id="confirm-sign-out-btn"
            type="button"
            ${isSigningOut ? 'disabled' : ''}
            class="h-12 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-black text-sm shadow-sm transition active:scale-95 font-baloo ${
              isSigningOut ? 'opacity-70 cursor-wait' : 'cursor-pointer'
            }"
          >
            ${isSigningOut ? 'بنخرج...' : 'تأكيد الخروج'}
          </button>
          <button
            id="cancel-sign-out-btn"
            type="button"
            ${isSigningOut ? 'disabled' : ''}
            class="h-12 rounded-2xl bg-[#fffefc] hover:bg-[#faf6ed] border-2 border-[#d6c7b2] text-[#2d221b] font-black text-sm transition cursor-pointer active:scale-95 font-baloo"
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderDeleteAccountConfirmModal(user: ReturnType<typeof state.getUser>): string {
  if (!isDeleteAccountModalOpen) return '';
  const remainingCooldown = getDeleteAccountRemainingCooldownSec();
  const isOtpValid = /^\d{6}$/.test(deleteAccountOtpInput.trim());
  const canConfirm = isOtpValid && deleteAccountAcknowledged && !isSendingDeleteOtp && !isConfirmingDeleteAccount;
  const sendDisabled = isSendingDeleteOtp || isConfirmingDeleteAccount || remainingCooldown > 0;
  const sendLabel = isSendingDeleteOtp
    ? 'بنبعت الرمز...'
    : remainingCooldown > 0
    ? `إعادة الإرسال بعد ${remainingCooldown}ث`
    : deleteAccountOtpSent
    ? 'إعادة إرسال الرمز'
    : 'إرسال رمز التحقق';

  return `
    <div id="delete-account-confirm-backdrop" class="fixed inset-0 z-[96] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div class="bg-[#FFF9E9] w-full max-w-sm rounded-t-[32px] rounded-b-none sm:rounded-[32px] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6 border-2 border-b-0 sm:border-b-2 border-rose-300 shadow-2xl space-y-4 text-right animate-slide-up font-baloo text-[#2d221b] max-h-[90dvh] overflow-y-auto overscroll-contain">
        <div class="flex items-center gap-3 pb-3 border-b border-rose-200/80">
          <div class="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-600 flex items-center justify-center text-xl shrink-0 border border-rose-200">
            <span class="material-symbols-outlined">delete_forever</span>
          </div>
          <div class="min-w-0">
            <h3 class="text-lg font-black text-rose-800 m-0">حذف الحساب نهائيًا</h3>
            <p class="text-xs font-bold text-[#786555] m-0 truncate">
              ${escapeHtml(deleteAccountMaskedEmail || user.email || user.name || '')}
            </p>
          </div>
        </div>

        <div class="p-3.5 rounded-2xl bg-white border border-rose-200 space-y-1.5">
          <p class="text-xs sm:text-sm font-black text-rose-800 m-0">
            تحذير: الإجراء ده نهائي ومش بيتراجع!
          </p>
          <p class="text-[11px] sm:text-xs font-bold text-[#786555] leading-relaxed m-0">
            هيتم حذف حسابك، وملفات حيواناتك، والصور المحفوظة، وإيقاف تسجيل الدخول فورًا. لحمايتك، هنبعت رمز تحقق OTP من 6 أرقام على بريدك الإلكتروني.
          </p>
        </div>

        <button
          id="send-delete-account-otp-btn"
          type="button"
          ${sendDisabled ? 'disabled' : ''}
          class="w-full h-11 rounded-2xl bg-brand-orange hover:bg-brand-orangeHover disabled:opacity-60 text-white font-black text-xs sm:text-sm shadow-sm transition cursor-pointer active:scale-95 font-baloo"
        >
          ${sendLabel}
        </button>

        ${
          deleteAccountStatusMessage
            ? `<div id="delete-account-status-msg" class="rounded-2xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-800 leading-relaxed">${escapeHtml(deleteAccountStatusMessage)}</div>`
            : ''
        }

        ${
          deleteAccountErrorMessage
            ? `<div id="delete-account-error-msg" role="alert" class="rounded-2xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700 leading-relaxed">${escapeHtml(deleteAccountErrorMessage)}</div>`
            : ''
        }

        <div class="space-y-2">
          <label for="delete-account-otp-input" class="block text-xs font-black text-[#2d221b]">
            رمز التأكيد (6 أرقام)
          </label>
          <input
            id="delete-account-otp-input"
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="6"
            placeholder="000000"
            value="${escapeAttr(deleteAccountOtpInput)}"
            dir="ltr"
            class="w-full h-12 px-4 rounded-2xl bg-white border-2 border-[#d6c7b2] focus:border-brand-orange focus:outline-none text-center text-lg font-black tracking-[0.35em] text-[#1a1612]"
          />

          <label class="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
            <input
              id="delete-account-ack-checkbox"
              type="checkbox"
              ${deleteAccountAcknowledged ? 'checked' : ''}
              class="mt-0.5 w-4 h-4 rounded border-rose-300 text-rose-600 focus:ring-rose-500"
            />
            <span class="text-[11px] sm:text-xs font-bold text-[#2d221b] leading-snug">
              أؤكد رغبتي في حذف حسابي وجميع بياناتي وملفات حيواناتي نهائيًا.
            </span>
          </label>
        </div>

        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <button
            id="confirm-delete-account-btn"
            type="button"
            ${canConfirm ? '' : 'disabled'}
            class="h-12 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-black text-sm shadow-sm transition active:scale-95 font-baloo cursor-pointer"
          >
            ${isConfirmingDeleteAccount ? 'بنحذف الحساب...' : 'تأكيد الحذف'}
          </button>
          <button
            id="cancel-delete-account-btn"
            type="button"
            ${isSendingDeleteOtp || isConfirmingDeleteAccount ? 'disabled' : ''}
            class="h-12 rounded-2xl bg-[#fffefc] hover:bg-[#faf6ed] border-2 border-[#d6c7b2] text-[#2d221b] font-black text-sm transition cursor-pointer active:scale-95 font-baloo"
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderAdminModerationModal(): string {
  if (!isAdminModerationOpen || !state.isCurrentUserAdmin()) return '';

  const currentUid = state.getUser().id;
  const users = adminUsersList;
  const pets = adminPetsList;

  return `
    <div id="admin-moderation-backdrop" class="fixed inset-0 z-[96] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div class="bg-[#FFF9E9] w-full max-w-md rounded-t-[32px] rounded-b-none sm:rounded-[32px] p-5 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6 border-2 border-b-0 sm:border-b-2 border-amber-300 shadow-2xl space-y-3.5 text-right animate-slide-up font-baloo text-[#2d221b] max-h-[90dvh] flex flex-col">
        <div class="flex items-center justify-between pb-3 border-b border-brand-peachBorder/60 shrink-0">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-700 flex items-center justify-center border border-amber-200 shrink-0">
              <span class="material-symbols-outlined">admin_panel_settings</span>
            </div>
            <div class="min-w-0">
              <h3 class="text-base sm:text-lg font-black text-[#1a1612] m-0">لوحة إدارة Meow</h3>
              <p class="text-[11px] font-bold text-[#786555] m-0">إدارة وحذف الحسابات وملفات الحيوانات</p>
            </div>
          </div>
          <button
            id="close-admin-moderation-btn"
            type="button"
            aria-label="إغلاق لوحة الإدارة"
            class="w-9 h-9 rounded-full bg-white border-2 border-brand-peachBorder text-brand-dark flex items-center justify-center cursor-pointer hover:border-brand-orange"
          >
            <i class="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <!-- Tabs -->
        <div class="grid grid-cols-2 gap-2 shrink-0">
          <button
            id="admin-tab-users"
            type="button"
            class="h-10 rounded-full text-xs font-black transition cursor-pointer ${
              adminModerationTab === 'users'
                ? 'bg-brand-orange text-white shadow-soft'
                : 'bg-white border-2 border-brand-peachBorder text-brand-dark'
            }"
          >
            الحسابات (${users.length})
          </button>
          <button
            id="admin-tab-pets"
            type="button"
            class="h-10 rounded-full text-xs font-black transition cursor-pointer ${
              adminModerationTab === 'pets'
                ? 'bg-brand-orange text-white shadow-soft'
                : 'bg-white border-2 border-brand-peachBorder text-brand-dark'
            }"
          >
            ملفات الحيوانات (${pets.length})
          </button>
        </div>

        <!-- Search Bar -->
        <div class="flex items-center gap-2 shrink-0">
          <input
            id="admin-moderation-search-input"
            type="text"
            value="${escapeAttr(adminSearchQuery)}"
            placeholder="بحث بالاسم أو البريد أو المعرف..."
            class="flex-1 h-10 px-3.5 rounded-2xl bg-white border-2 border-brand-peachBorder focus:border-brand-orange focus:outline-none text-xs font-bold"
          />
          <button
            id="admin-moderation-search-btn"
            type="button"
            class="h-10 px-4 rounded-2xl bg-[#2d221b] text-white text-xs font-black cursor-pointer shrink-0 active:scale-95"
          >
            بحث
          </button>
        </div>

        ${
          adminErrorMessage
            ? `<div id="admin-moderation-error" role="alert" class="rounded-2xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 shrink-0">${escapeHtml(adminErrorMessage)}</div>`
            : ''
        }

        ${
          adminConfirmTarget
            ? `
            <div id="admin-delete-confirm-box" class="p-3.5 rounded-2xl bg-rose-50 border-2 border-rose-300 space-y-2.5 shrink-0">
              <div>
                <p class="text-xs font-black text-rose-800 m-0">${escapeHtml(adminConfirmTarget.title)}</p>
                <p class="text-[11px] font-bold text-rose-700/80 m-0 truncate">${escapeHtml(adminConfirmTarget.subtitle)}</p>
              </div>
              <input
                id="admin-delete-reason-input"
                type="text"
                maxlength="180"
                value="${escapeAttr(adminDeleteReasonInput)}"
                placeholder="سبب الحذف (اختياري للمراجعة الإدارية)..."
                class="w-full h-9 px-3 rounded-xl bg-white border border-rose-200 text-xs font-bold focus:outline-none"
              />
              <div class="grid grid-cols-2 gap-2">
                <button
                  id="confirm-admin-delete-target-btn"
                  type="button"
                  ${adminActionBusy ? 'disabled' : ''}
                  class="h-10 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer disabled:opacity-60"
                >
                  ${adminActionBusy ? 'جاري الحذف...' : 'تأكيد الحذف النهائي'}
                </button>
                <button
                  id="cancel-admin-delete-target-btn"
                  type="button"
                  ${adminActionBusy ? 'disabled' : ''}
                  class="h-10 rounded-xl bg-white border border-rose-200 text-brand-dark text-xs font-black cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
            `
            : ''
        }

        <div class="flex-1 min-h-[180px] overflow-y-auto space-y-2 pl-1 overscroll-contain">
          ${
            adminLoading
              ? `<div class="py-10 text-center text-xs font-black text-brand-subtleGray">بنحمّل البيانات من السيرفر...</div>`
              : adminModerationTab === 'users'
              ? users.length === 0
                ? `<div class="py-10 text-center text-xs font-bold text-brand-subtleGray">لا توجد حسابات مطابقة حاليًا.</div>`
                : users
                    .map((u) => {
                      const isSelf = u.id === currentUid;
                      const isProtectedAdmin = u.role === 'admin';
                      return `
                      <div class="p-3 rounded-2xl bg-white border-2 border-brand-peachBorder/80 flex items-center justify-between gap-2 shadow-sm">
                        <div class="min-w-0">
                          <p class="text-xs font-black text-[#1a1612] m-0 truncate">${escapeHtml(u.name)}</p>
                          <p class="text-[11px] font-bold text-[#786555] m-0 truncate">${escapeHtml(u.email || u.city || u.id)}</p>
                          <span class="inline-block mt-1 px-2 py-0.5 rounded-full bg-brand-cream border border-brand-peachBorder text-[10px] font-black text-brand-dark">
                            ${escapeHtml(u.role)} • ${u.petsCount} أليف
                          </span>
                        </div>
                        ${
                          isSelf || isProtectedAdmin
                            ? `<span class="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-black text-amber-700 shrink-0">${isSelf ? 'حسابك' : 'مدير'}</span>`
                            : `<button
                                type="button"
                                data-admin-user-id="${escapeAttr(u.id)}"
                                data-admin-user-name="${escapeAttr(u.name)}"
                                data-admin-user-email="${escapeAttr(u.email || u.city || '')}"
                                class="admin-delete-user-trigger h-9 px-3 rounded-xl bg-rose-50 hover:bg-rose-600 hover:text-white border border-rose-200 text-rose-700 text-[11px] font-black transition cursor-pointer shrink-0"
                              >
                                حذف الحساب
                              </button>`
                        }
                      </div>`;
                    })
                    .join('')
              : pets.length === 0
              ? `<div class="py-10 text-center text-xs font-bold text-brand-subtleGray">لا توجد ملفات حيوانات مطابقة حاليًا.</div>`
              : pets
                  .map(
                    (pet) => `
                    <div class="p-3 rounded-2xl bg-white border-2 border-brand-peachBorder/80 flex items-center justify-between gap-2 shadow-sm">
                      <div class="min-w-0">
                        <p class="text-xs font-black text-[#1a1612] m-0 truncate">${escapeHtml(pet.name)} ${pet.breed ? `• ${escapeHtml(pet.breed)}` : ''}</p>
                        <p class="text-[11px] font-bold text-[#786555] m-0 truncate">المالك: ${escapeHtml(pet.ownerName)}</p>
                        <span class="inline-block mt-1 px-2 py-0.5 rounded-full bg-brand-cream border border-brand-peachBorder text-[10px] font-black text-brand-dark">
                          ${escapeHtml(pet.species)} • ${escapeHtml(pet.status)}
                        </span>
                      </div>
                      <button
                        type="button"
                        data-admin-pet-id="${escapeAttr(pet.id)}"
                        data-admin-pet-name="${escapeAttr(pet.name)}"
                        data-admin-pet-owner="${escapeAttr(pet.ownerName)}"
                        class="admin-delete-pet-trigger h-9 px-3 rounded-xl bg-rose-50 hover:bg-rose-600 hover:text-white border border-rose-200 text-rose-700 text-[11px] font-black transition cursor-pointer shrink-0"
                      >
                        حذف الأليف
                      </button>
                    </div>`
                  )
                  .join('')
          }
        </div>
      </div>
    </div>
  `;
}

function renderDeletePetConfirmModal(): string {
  const pet = state.getPendingDeletePet();
  if (!pet) return '';

  const groupListing = state.getUserGroupAdoptionListing();
  const isInGroup = Boolean(groupListing?.groupPetIds?.includes(pet.id));

  return `
    <div id="delete-pet-confirm-backdrop" class="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div class="bg-[#FFF9E9] w-full max-w-sm rounded-t-[32px] rounded-b-none sm:rounded-[32px] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6 border-2 border-b-0 sm:border-b-2 border-[#d6c7b2] shadow-2xl space-y-4 text-right animate-slide-up font-baloo text-[#2d221b]">
        <div class="flex items-center gap-3 pb-3 border-b border-[#d6c7b2]/60">
          ${
            pet.photos?.[0]
              ? `<img src="${escapeAttr(sanitizeImageSrc(pet.photos[0], SAFE_FALLBACK_PET_SVG))}" alt="${escapeAttr(pet.name)}" loading="lazy" decoding="async" class="w-14 h-14 rounded-2xl object-cover border-2 border-[#d6c7b2] shrink-0" />`
              : `<div class="w-14 h-14 rounded-2xl bg-[#fff5ea] border-2 border-[#d6c7b2] text-[#e67e22] flex items-center justify-center text-2xl shrink-0"><i class="fa-solid fa-paw"></i></div>`
          }
          <div class="min-w-0">
            <h3 class="text-lg font-black text-[#1a1612] m-0">تأكيد حذف الأليف</h3>
            <p class="text-xs font-bold text-[#786555] m-0 truncate">${escapeHtml(pet.name)} • ${escapeHtml(pet.breed)}</p>
          </div>
        </div>

        <div class="p-3.5 rounded-2xl bg-[#fffefc] border border-[#d6c7b2] space-y-1.5">
          <p class="text-sm font-black text-[#1a1612] m-0">
            عايز تمسح ملف «${escapeHtml(pet.name)}» من حسابك؟
          </p>
          <p class="text-xs font-bold text-[#786555] leading-relaxed m-0">
            لو أكدت المسح، ملف الحيوان وصوره وبياناته هيتمسحوا من حسابك نهائيًا${
              isInGroup
                ? '، وكمان هيتشال من إعلان التبني الجماعي الحالي.'
                : '.'
            }
          </p>
        </div>

        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <button
            id="confirm-delete-pet-btn"
            type="button"
            class="h-12 rounded-2xl bg-[#2d221b] hover:bg-[#1a1612] text-white font-black text-sm shadow-sm transition cursor-pointer active:scale-95 font-baloo"
          >
            تأكيد الحذف
          </button>
          <button
            id="cancel-delete-pet-btn"
            type="button"
            class="h-12 rounded-2xl bg-[#fffefc] hover:bg-[#faf6ed] border-2 border-[#d6c7b2] text-[#2d221b] font-black text-sm transition cursor-pointer active:scale-95 font-baloo"
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  `;
}

function getStatusArabicLabel(status: PetStatus): string {
  if (status === 'mating') return 'للتزاوج ❤️';
  if (status === 'adoption') return 'للتبني 🏠';
  return 'خاص (غير معروض) ⏸️';
}

function renderStatusChangeConfirmModal(): string {
  const pending = state.getPendingStatusChange();
  if (!pending) return '';

  const { pet, targetStatus } = pending;
  const groupListing = state.getUserGroupAdoptionListing();
  const isInGroup = Boolean(groupListing?.groupPetIds?.includes(pet.id));
  const otherAdoptionCount = state
    .getUserPets()
    .filter((p) => p.status === 'adoption' && p.id !== pet.id).length;

  const safePetName = escapeHtml(pet.name);
  let detailMessage = '';
  if (targetStatus === 'mating') {
    detailMessage = `ملف «${safePetName}» هيظهر في قسم التزاوج للناس المناسبة${
      isInGroup ? '، وكمان هيتشال من إعلان التبني الجماعي الشغال دلوقتي.' : '.'
    }`;
  } else if (targetStatus === 'adoption') {
    detailMessage =
      otherAdoptionCount > 0 || groupListing
        ? `هنحوّل حالة «${safePetName}» للتبني، وبعدها تختار بين الإعلان الجماعي بس أو إعلانات منفصلة أو الاتنين مع بعض.`
        : `هنعرض «${safePetName}» في قسم التبني كإعلان لوحده عشان المهتمين بالتبني يتواصلوا معاك.`;
  } else {
    detailMessage = `هنوقف عرض «${safePetName}» مؤقتًا ونخفيه من قوايم التزاوج والتبني من غير ما نمسح بياناته${
      isInGroup ? '، وكمان هيتشال من إعلان التبني الجماعي الحالي.' : '.'
    }`;
  }

  return `
    <div id="status-change-confirm-backdrop" class="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div class="bg-[#FFF9E9] w-full max-w-sm rounded-t-[32px] rounded-b-none sm:rounded-[32px] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6 border-2 border-b-0 sm:border-b-2 border-[#d6c7b2] shadow-2xl space-y-4 text-right animate-slide-up font-baloo text-[#2d221b]">
        <div class="flex items-center gap-3 pb-3 border-b border-[#d6c7b2]/60">
          <div class="w-11 h-11 rounded-2xl bg-[#e67e22]/15 text-[#e67e22] flex items-center justify-center text-xl shrink-0">
            <i class="fa-solid fa-arrows-rotate"></i>
          </div>
          <div class="min-w-0">
            <h3 class="text-lg font-black text-[#1a1612] m-0">تأكيد تغيير الحالة</h3>
            <p class="text-xs font-bold text-[#786555] m-0 truncate">${safePetName}</p>
          </div>
        </div>

        <div class="p-3.5 rounded-2xl bg-[#fffefc] border border-[#d6c7b2] space-y-2.5">
          <div class="flex items-center justify-between gap-2 text-xs font-black">
            <span class="px-2.5 py-1 rounded-xl bg-[#f3ebdd] text-[#786555]">${getStatusArabicLabel(pet.status)}</span>
            <i class="fa-solid fa-arrow-left text-[#e67e22]"></i>
            <span class="px-2.5 py-1 rounded-xl bg-[#fff5ea] border border-[#e67e22]/40 text-[#e67e22]">${getStatusArabicLabel(targetStatus)}</span>
          </div>
          <p class="text-xs sm:text-sm font-bold text-[#2d221b] leading-relaxed m-0">
            ${detailMessage}
          </p>
        </div>

        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <button
            id="confirm-status-change-btn"
            type="button"
            class="h-12 rounded-2xl bg-[#e67e22] hover:bg-[#ea580c] text-white font-black text-sm shadow-sm transition cursor-pointer active:scale-95 font-baloo"
          >
            تأكيد التغيير
          </button>
          <button
            id="cancel-status-change-btn"
            type="button"
            class="h-12 rounded-2xl bg-[#fffefc] hover:bg-[#faf6ed] border-2 border-[#d6c7b2] text-[#2d221b] font-black text-sm transition cursor-pointer active:scale-95 font-baloo"
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderAdoptionActionConfirmModal(): string {
  const pending = state.getPendingAdoptionActionConfirm();
  if (!pending) return '';

  let title = '';
  let message = '';
  let confirmLabel = 'تأكيد';

  if (pending.kind === 'stop_group') {
    title = 'إيقاف الإعلان الجماعي';
    message =
      'هنوقف إعلان التبني الجماعي ونشيله من قسم التبني. الحيوانات اللي ليها إعلان فردي لوحده هتفضل ظاهرة لوحدها، والباقي هيبقى بحالة «خاص».';
    confirmLabel = 'تأكيد الإيقاف';
  } else if (pending.kind === 'dissolve_group') {
    title = 'فصل المجموعة لإعلانات لوحدها';
    message =
      'هنوقف الإعلان الجماعي ونحوّل كل الحيوانات اللي جوا المجموعة لإعلانات تبني فردية كل واحد لوحده.';
    confirmLabel = 'تأكيد الفصل';
  } else if (pending.kind === 'stop_individual' && pending.pet) {
    const safeName = escapeHtml(pending.pet.name);
    title = `إيقاف الإعلان الفردي: ${safeName}`;
    message = `هنوقف الإعلان الفردي اللي لوحده لـ «${safeName}»، وهيفضل ظاهر جوا إعلان التبني الجماعي الحالي.`;
    confirmLabel = 'إيقاف الفردي';
  } else if (pending.kind === 'enable_individual' && pending.pet) {
    const safeName = escapeHtml(pending.pet.name);
    title = `تفعيل إعلان فردي: ${safeName}`;
    message = `«${safeName}» هيظهر في إعلان تبني فردي لوحده كمان مع وجوده جوا الإعلان الجماعي.`;
    confirmLabel = 'تفعيل الإعلان';
  }

  return `
    <div id="adoption-action-confirm-backdrop" class="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" dir="rtl">
      <div class="bg-[#FFF9E9] w-full max-w-sm rounded-t-[32px] rounded-b-none sm:rounded-[32px] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6 border-2 border-b-0 sm:border-b-2 border-[#d6c7b2] shadow-2xl space-y-4 text-right animate-slide-up font-baloo text-[#2d221b]">
        <div class="flex items-center gap-3 pb-3 border-b border-[#d6c7b2]/60">
          <div class="w-11 h-11 rounded-2xl bg-[#e67e22]/15 text-[#e67e22] flex items-center justify-center text-xl shrink-0">
            <i class="fa-solid fa-house-chimney-heart"></i>
          </div>
          <h3 class="text-lg font-black text-[#1a1612] m-0">${title}</h3>
        </div>

        <p class="p-3.5 rounded-2xl bg-[#fffefc] border border-[#d6c7b2] text-xs sm:text-sm font-bold text-[#2d221b] leading-relaxed m-0">
          ${message}
        </p>

        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <button
            id="confirm-adoption-action-btn"
            type="button"
            class="h-12 rounded-2xl bg-[#e67e22] hover:bg-[#ea580c] text-white font-black text-sm shadow-sm transition cursor-pointer active:scale-95 font-baloo"
          >
            ${confirmLabel}
          </button>
          <button
            id="cancel-adoption-action-btn"
            type="button"
            class="h-12 rounded-2xl bg-[#fffefc] hover:bg-[#faf6ed] border-2 border-[#d6c7b2] text-[#2d221b] font-black text-sm transition cursor-pointer active:scale-95 font-baloo"
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  `;
}

