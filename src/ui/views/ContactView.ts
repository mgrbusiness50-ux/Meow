import { state } from '../../state.ts';
import type { SupportMessageCategory } from '../../types.ts';
import { escapeAttr, escapeHtml, sanitizeImageSrc, validateUploadedFile } from '../../utils/sanitize.ts';
import { showMobileToast } from '../../utils/touchGestures.ts';

let pendingContactSubject = '';
let pendingContactMessage = '';
let pendingContactCategory: SupportMessageCategory = 'general';
let pendingContactAttachmentFile: File | null = null;
let pendingContactAttachmentPreviewUrl = '';

function clearPendingContactAttachment(): void {
  if (pendingContactAttachmentPreviewUrl && pendingContactAttachmentPreviewUrl.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(pendingContactAttachmentPreviewUrl);
    } catch {
      // Ignore revoke error
    }
  }
  pendingContactAttachmentFile = null;
  pendingContactAttachmentPreviewUrl = '';
}

function clearContactFormDraft(): void {
  pendingContactSubject = '';
  pendingContactMessage = '';
  pendingContactCategory = 'general';
  clearPendingContactAttachment();
}

const SUBJECT_QUICK_CHIPS: Array<{ label: string; category: SupportMessageCategory }> = [
  { label: 'مشكلة تقنية', category: 'technical' },
  { label: 'استفسار عام', category: 'general' },
  { label: 'بلاغ أو شكوى', category: 'report' },
  { label: 'اقتراح تحسين', category: 'suggestion' },
  { label: 'مشكلة في الحساب', category: 'account' },
];

export function renderContactView(): string {
  const user = state.getUser();
  const displayName = (user.name || '').trim() || 'مستخدم Meow';
  const resolvedEmail = (user.email || state.getSupabaseSession()?.user?.email || '').trim();
  const displayEmail = resolvedEmail || 'غير مسجل بالبريد الإلكتروني';

  return `
    <div id="contact-us-view" class="fixed inset-0 z-50 bg-[#FFF9E9] text-[#2A2521] w-full min-h-[100dvh] overflow-y-auto flex flex-col font-baloo animate-fade-in" dir="rtl">
      
      <!-- Top Bar: Natural Meow Aesthetic -->
      <header class="sticky top-0 z-40 w-full max-w-md mx-auto px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] flex items-center gap-3 bg-[#FFF9E9]/95 backdrop-blur-md border-b border-brand-peachBorder/70">
        <button
          id="contact-back-btn"
          type="button"
          aria-label="رجوع"
          class="w-10 h-10 rounded-full bg-white border border-brand-peachBorder text-brand-dark flex items-center justify-center hover:bg-brand-orange hover:text-white transition-all cursor-pointer active:scale-90 shadow-sm shrink-0"
        >
          <i class="fa-solid fa-arrow-right text-sm"></i>
        </button>
        <h1 class="text-xl font-black text-brand-dark m-0 tracking-tight font-baloo">
          اتصل بنا
        </h1>
      </header>

      <!-- Main Content Container -->
      <div class="w-full max-w-md mx-auto px-4 sm:px-5 pt-5 pb-[max(3rem,calc(1.5rem+env(safe-area-inset-bottom)))] flex-1 flex flex-col items-center text-center min-w-0">
        
        <!-- Centered Warm Message Icon Card (Compact) -->
        <div class="w-16 h-16 rounded-2xl bg-white border-2 border-brand-peachBorder flex items-center justify-center shadow-card mb-3.5 relative group">
          <div class="w-10 h-10 rounded-xl bg-brand-orange/15 border border-brand-orange/30 flex items-center justify-center">
            <svg class="w-5 h-5 text-brand-orange" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
              <line x1="8" y1="9" x2="16" y2="9"></line>
              <line x1="8" y1="13" x2="14" y2="13"></line>
            </svg>
          </div>
          <span class="absolute -bottom-1 -left-1 w-5 h-5 rounded-full bg-brand-orange text-white text-[10px] font-black flex items-center justify-center shadow-sm">
            🐾
          </span>
        </div>

        <!-- Heading & Subtitle -->
        <h2 class="text-xl sm:text-2xl font-black text-brand-dark mb-1 tracking-tight font-baloo">
          إزاي نقدر نساعدك؟
        </h2>
        <p class="text-xs sm:text-sm font-semibold text-brand-subtleGray leading-relaxed max-w-xs mb-4">
          ابعتلنا رسالتك وفريق الدعم هيرد عليك في أقرب وقت ممكن.
        </p>

        <!-- Contact Form -->
        <form id="contact-form" class="w-full space-y-3.5 text-right">
          <div id="contact-error-msg" class="hidden bg-red-50 border border-red-200 text-red-700 px-3.5 py-2.5 rounded-2xl text-xs font-bold"></div>

          <!-- Read-only Account Name + Hidden Auto-Filled Email & Category -->
          <input type="hidden" id="contact-sender-email" value="${escapeAttr(displayEmail)}" />
          <input type="hidden" id="contact-category" value="${escapeAttr(pendingContactCategory)}" />

          <div class="space-y-1">
            <label for="contact-sender-name" class="block text-[11px] font-black text-brand-subtleGray pr-1">
              الاسم
            </label>
            <input
              type="text"
              id="contact-sender-name"
              value="${escapeAttr(displayName)}"
              readonly
              aria-readonly="true"
              class="w-full h-11 px-3.5 rounded-2xl bg-brand-cream/70 border border-brand-peachBorder text-brand-dark/85 text-xs sm:text-sm font-bold cursor-default focus:outline-none font-baloo"
            />
            <p class="text-[11px] font-bold text-brand-subtleGray pr-1 m-0">
              ${
                resolvedEmail
                  ? 'بيانات حسابك وبريد الرد بيتسجلوا تلقائيًا مع الرسالة.'
                  : 'بيانات حسابك بتتسجل تلقائيًا مع الرسالة.'
              }
            </p>
          </div>
          
          <!-- Subject Field (الموضوع) + Quick Topic Chips -->
          <div class="space-y-1.5">
            <label for="contact-subject" class="block text-xs sm:text-sm font-black text-brand-dark pr-1">
              الموضوع
            </label>
            <div id="contact-subject-chips" class="flex flex-wrap gap-1.5">
              ${SUBJECT_QUICK_CHIPS.map(
                (chip) => {
                  const isSelected = pendingContactSubject.trim() === chip.label;
                  return `
                  <button
                    type="button"
                    class="contact-subject-chip px-3 py-1.5 rounded-xl ${
                      isSelected
                        ? 'bg-brand-orange text-white border-brand-orange'
                        : 'bg-white text-brand-dark/85 border-brand-peachBorder'
                    } border hover:border-brand-orange hover:text-brand-orange text-[11px] font-black transition cursor-pointer font-baloo active:scale-95"
                    data-subject-chip="${escapeAttr(chip.label)}"
                    data-category="${escapeAttr(chip.category)}"
                  >
                    ${escapeHtml(chip.label)}
                  </button>
                `;
                }
              ).join('')}
            </div>
            <input
              type="text"
              id="contact-subject"
              required
              maxlength="140"
              value="${escapeAttr(pendingContactSubject)}"
              placeholder="اختار موضوع من فوق أو اكتبه بنفسك..."
              class="w-full h-12 px-4 rounded-2xl bg-white border-2 border-brand-peachBorder text-brand-dark placeholder-brand-subtleGray text-sm font-bold focus:outline-none focus:border-brand-orange focus:ring-2 focus:ring-brand-orange/20 transition-all font-baloo shadow-sm"
            />
          </div>

          <!-- Message Field (الرسالة) -->
          <div class="space-y-1">
            <label for="contact-message" class="block text-xs sm:text-sm font-black text-brand-dark pr-1">
              الرسالة
            </label>
            <textarea
              id="contact-message"
              required
              maxlength="3000"
              rows="4"
              placeholder="احكيلنا مشكلتك أو ملاحظاتك..."
              class="w-full p-3.5 rounded-2xl bg-white border-2 border-brand-peachBorder text-brand-dark placeholder-brand-subtleGray text-sm font-bold focus:outline-none focus:border-brand-orange focus:ring-2 focus:ring-brand-orange/20 transition-all font-baloo resize-none leading-relaxed shadow-sm"
            >${escapeHtml(pendingContactMessage)}</textarea>
          </div>

          <!-- Optional Image Attachment -->
          <div class="space-y-2">
            <input
              type="file"
              id="contact-attachment-input"
              accept="image/*"
              class="hidden"
            />
            <div class="flex items-center justify-between gap-2">
              <button
                type="button"
                id="contact-attachment-trigger"
                class="h-10 px-4 rounded-2xl bg-white border-2 border-dashed border-brand-peachBorder hover:border-brand-orange text-brand-dark hover:text-brand-orange text-xs font-black flex items-center gap-2 transition cursor-pointer font-baloo"
              >
                <i class="fa-regular fa-image text-brand-orange"></i>
                <span>ترفق لقطة شاشة؟ (اختياري)</span>
              </button>
              <span class="text-[11px] font-bold text-brand-subtleGray">لحد 12 ميجابايت</span>
            </div>

            <div
              id="contact-attachment-preview-box"
              class="${pendingContactAttachmentPreviewUrl ? 'flex' : 'hidden'} items-center justify-between gap-2.5 p-2.5 rounded-2xl bg-white border border-brand-peachBorder shadow-sm"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <img
                  id="contact-attachment-preview-img"
                  src="${escapeAttr(sanitizeImageSrc(pendingContactAttachmentPreviewUrl, ''))}"
                  alt="معاينة المرفق"
                  class="w-12 h-12 rounded-xl object-cover border border-brand-peachBorder shrink-0"
                />
                <span id="contact-attachment-file-name" class="text-xs font-bold text-brand-dark truncate">
                  ${escapeHtml(pendingContactAttachmentFile?.name || 'صورة مرفقة')}
                </span>
              </div>
              <button
                type="button"
                id="contact-attachment-remove-btn"
                aria-label="إزالة المرفق"
                class="w-8 h-8 rounded-full bg-rose-50 text-rose-600 hover:bg-rose-100 flex items-center justify-center text-xs cursor-pointer shrink-0"
              >
                <i class="fa-solid fa-xmark"></i>
              </button>
            </div>
          </div>

          <!-- Submit Button (Compact) -->
          <div class="pt-1.5 flex justify-center w-full">
            <button
              type="submit"
              id="contact-submit-btn"
              class="w-full max-w-sm h-12 px-6 rounded-full bg-brand-orange hover:bg-brand-orangeHover text-white text-sm sm:text-base font-black shadow-soft hover:shadow-lg transition-all duration-200 cursor-pointer active:scale-95 flex items-center justify-center gap-2 font-baloo border border-brand-orange/30 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <span id="contact-submit-label" class="font-black">ابعت الرسالة</span>
              <i id="contact-submit-icon" class="fa-solid fa-paper-plane text-sm"></i>
            </button>
          </div>
        </form>

      </div>

      <!-- Toast Notification Alert (Hidden by default) -->
      <div
        id="contact-toast"
        class="hidden fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] inset-x-4 max-w-sm mx-auto bg-emerald-600 text-white p-4 rounded-2xl shadow-2xl z-50 text-right animate-slide-up"
      >
        <div class="flex items-center gap-3">
          <i id="contact-toast-icon" class="fa-solid fa-circle-check text-2xl shrink-0"></i>
          <div>
            <h4 id="contact-toast-title" class="text-sm font-black m-0 font-baloo">اتّبعتت رسالتك بنجاح!</h4>
            <p id="contact-toast-desc" class="text-xs font-bold text-emerald-100 m-0 mt-0.5">
              شكرًا لتواصلك معانا، هنرد عليك في أقرب وقت ممكن.
            </p>
          </div>
        </div>
      </div>

    </div>
  `;
}

export function attachContactEvents(): void {
  const backBtn = document.getElementById('contact-back-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      clearContactFormDraft();
      state.closeContactView();
    });
  }

  const form = document.getElementById('contact-form') as HTMLFormElement | null;
  const toast = document.getElementById('contact-toast');
  const toastIcon = document.getElementById('contact-toast-icon');
  const toastTitle = document.getElementById('contact-toast-title');
  const toastDesc = document.getElementById('contact-toast-desc');
  const errorBox = document.getElementById('contact-error-msg');
  const submitBtn = document.getElementById('contact-submit-btn') as HTMLButtonElement | null;
  const submitLabel = document.getElementById('contact-submit-label');
  const submitIcon = document.getElementById('contact-submit-icon');
  const subjectInput = document.getElementById('contact-subject') as HTMLInputElement | null;
  const messageInput = document.getElementById('contact-message') as HTMLTextAreaElement | null;
  const categoryInput = document.getElementById('contact-category') as
    | HTMLInputElement
    | HTMLSelectElement
    | null;
  const subjectChips = document.querySelectorAll<HTMLButtonElement>('.contact-subject-chip');
  const attachInput = document.getElementById('contact-attachment-input') as HTMLInputElement | null;
  const attachTrigger = document.getElementById('contact-attachment-trigger');
  const attachPreviewBox = document.getElementById('contact-attachment-preview-box');
  const attachPreviewImg = document.getElementById(
    'contact-attachment-preview-img'
  ) as HTMLImageElement | null;
  const attachFileName = document.getElementById('contact-attachment-file-name');
  const attachRemoveBtn = document.getElementById('contact-attachment-remove-btn');

  if (subjectInput && subjectInput.value !== pendingContactSubject) {
    subjectInput.value = pendingContactSubject;
  }
  if (messageInput && messageInput.value !== pendingContactMessage) {
    messageInput.value = pendingContactMessage;
  }
  if (categoryInput && categoryInput.value !== pendingContactCategory) {
    categoryInput.value = pendingContactCategory;
  }

  const syncSubjectChipsUi = (activeLabel: string) => {
    subjectChips.forEach((chip) => {
      const chipLabel = chip.getAttribute('data-subject-chip') || '';
      const isSelected = activeLabel.trim() === chipLabel;
      chip.classList.toggle('bg-brand-orange', isSelected);
      chip.classList.toggle('text-white', isSelected);
      chip.classList.toggle('border-brand-orange', isSelected);
      chip.classList.toggle('bg-white', !isSelected);
      chip.classList.toggle('text-brand-dark/85', !isSelected);
      chip.classList.toggle('border-brand-peachBorder', !isSelected);
    });
  };

  syncSubjectChipsUi(pendingContactSubject);

  subjectChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      const chipLabel = chip.getAttribute('data-subject-chip') || '';
      const chipCategory = (chip.getAttribute('data-category') || 'general') as SupportMessageCategory;
      pendingContactSubject = chipLabel;
      pendingContactCategory = chipCategory;
      if (subjectInput) {
        subjectInput.value = chipLabel;
        subjectInput.focus();
      }
      if (categoryInput) {
        categoryInput.value = chipCategory;
      }
      syncSubjectChipsUi(chipLabel);
    });
  });

  subjectInput?.addEventListener('input', () => {
    pendingContactSubject = subjectInput.value;
    const val = subjectInput.value.trim();
    const matchedChip = SUBJECT_QUICK_CHIPS.find((c) => c.label === val);
    pendingContactCategory = matchedChip ? matchedChip.category : 'general';
    if (categoryInput) {
      categoryInput.value = pendingContactCategory;
    }
    syncSubjectChipsUi(val);
  });

  messageInput?.addEventListener('input', () => {
    pendingContactMessage = messageInput.value;
  });

  const syncAttachmentUi = () => {
    if (!attachPreviewBox) return;
    if (pendingContactAttachmentPreviewUrl && pendingContactAttachmentFile) {
      attachPreviewBox.classList.remove('hidden');
      attachPreviewBox.classList.add('flex');
      if (attachPreviewImg) {
        attachPreviewImg.src = sanitizeImageSrc(pendingContactAttachmentPreviewUrl, '');
      }
      if (attachFileName) {
        attachFileName.textContent = pendingContactAttachmentFile.name || 'صورة مرفقة';
      }
    } else {
      attachPreviewBox.classList.add('hidden');
      attachPreviewBox.classList.remove('flex');
      if (attachPreviewImg) attachPreviewImg.src = '';
      if (attachInput) attachInput.value = '';
    }
  };

  syncAttachmentUi();

  attachTrigger?.addEventListener('click', () => {
    attachInput?.click();
  });

  attachRemoveBtn?.addEventListener('click', () => {
    clearPendingContactAttachment();
    syncAttachmentUi();
  });

  attachInput?.addEventListener('change', () => {
    const file = attachInput.files?.[0];
    if (!file) return;
    const check = validateUploadedFile(file, 'image', { bucket: 'support-attachments' });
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
    clearPendingContactAttachment();
    pendingContactAttachmentFile = file;
    pendingContactAttachmentPreviewUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : '';
    syncAttachmentUi();
  });

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();

      const subject = (subjectInput?.value ?? pendingContactSubject).trim();
      const message = (messageInput?.value ?? pendingContactMessage).trim();
      const category = (categoryInput?.value || pendingContactCategory || 'general') as SupportMessageCategory;
      pendingContactSubject = subjectInput?.value ?? pendingContactSubject;
      pendingContactMessage = messageInput?.value ?? pendingContactMessage;
      pendingContactCategory = category;

      if (errorBox) {
        errorBox.classList.add('hidden');
        errorBox.textContent = '';
      }

      if (!subject || !message) {
        if (errorBox) {
          errorBox.textContent = 'اكتب الموضوع وتفاصيل الرسالة الأول من فضلك.';
          errorBox.classList.remove('hidden');
        }
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      if (submitLabel) submitLabel.textContent = 'بنبعت الرسالة...';
      if (submitIcon) submitIcon.className = 'fa-solid fa-spinner fa-spin text-sm';

      const result = await state.submitSupportMessage(subject, message, {
        category,
        attachmentFile: pendingContactAttachmentFile,
      });

      if (!result.success) {
        if (submitBtn) submitBtn.disabled = false;
        if (submitLabel) submitLabel.textContent = 'ابعت الرسالة';
        if (submitIcon) submitIcon.className = 'fa-solid fa-paper-plane text-sm';
        if (errorBox) {
          errorBox.textContent = result.errorMessage || 'معرفناش نبعت الرسالة، جرب تاني.';
          errorBox.classList.remove('hidden');
        }
        return;
      }

      clearContactFormDraft();
      form.reset();
      if (subjectInput) subjectInput.value = '';
      if (messageInput) messageInput.value = '';
      if (categoryInput) categoryInput.value = 'general';
      syncSubjectChipsUi('');
      syncAttachmentUi();
      if (submitBtn) submitBtn.disabled = false;
      if (submitLabel) submitLabel.textContent = 'ابعت الرسالة';
      if (submitIcon) submitIcon.className = 'fa-solid fa-paper-plane text-sm';

      const isEmailDelivered = result.emailSent === true;
      if (isEmailDelivered) {
        showMobileToast('اتّبعتت رسالتك وإيميل الدعم بنجاح', 'success', 2000);
        if (toastIcon) toastIcon.className = 'fa-solid fa-circle-check text-2xl shrink-0';
        if (toastTitle) toastTitle.textContent = 'اتّبعتت رسالتك بنجاح!';
        if (toastDesc) {
          toastDesc.textContent = 'شكرًا لتواصلك معانا، رسالتك وصلت لفريق الدعم وهنرد عليك في أقرب وقت.';
        }
      } else {
        const noteText =
          result.warningMessage || 'اتحفظت رسالتك في نظام الدعم، وهنراجعها في أقرب وقت ممكن.';
        showMobileToast(noteText, 'default', 2200);
        if (toastIcon) toastIcon.className = 'fa-solid fa-inbox text-2xl shrink-0';
        if (toastTitle) toastTitle.textContent = 'اتحفظت رسالتك بنجاح!';
        if (toastDesc) toastDesc.textContent = noteText;
      }

      if (toast) {
        toast.classList.remove('hidden');
        setTimeout(() => {
          toast.classList.add('hidden');
          state.closeContactView();
        }, 1600);
      } else {
        state.closeContactView();
      }
    });
  }
}
