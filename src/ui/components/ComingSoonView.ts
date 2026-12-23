export interface ComingSoonViewConfig {
  iconClass: string;
  title: string;
  description: string;
  buttonId: string;
  buttonTextId: string;
  isRequested: boolean;
}

export function renderComingSoonView(config: ComingSoonViewConfig): string {
  const { iconClass, title, description, buttonId, buttonTextId, isRequested } = config;

  return `
    <div class="w-full max-w-md mx-auto px-4 sm:px-5 pt-3 pb-6 flex-1 min-w-0">
      <div class="relative flex flex-col items-center justify-center text-center px-4 py-7 overflow-hidden bg-white/75 border border-brand-peachBorder rounded-3xl shadow-card" data-purpose="empty-messages-state">
        
        <!-- Decorative scattered paw prints -->
        <div class="absolute top-3 left-5 text-brand-orange/15 text-2xl transform -rotate-12 pointer-events-none select-none">
          <i class="fa-solid fa-paw"></i>
        </div>
        <div class="absolute top-8 right-6 text-brand-orange/15 text-xl transform rotate-45 pointer-events-none select-none">
          <i class="fa-solid fa-paw"></i>
        </div>
        <div class="absolute bottom-6 left-8 text-brand-orange/15 text-2xl transform rotate-20 pointer-events-none select-none">
          <i class="fa-solid fa-paw"></i>
        </div>
        <div class="absolute bottom-12 right-5 text-brand-orange/15 text-xl transform -rotate-25 pointer-events-none select-none">
          <i class="fa-solid fa-paw"></i>
        </div>

        <!-- Center Soft Illustration Badge -->
        <div class="relative mb-4">
          <div class="w-20 h-20 rounded-full bg-gradient-to-tr from-brand-orange/20 to-brand-peachBorder/40 flex items-center justify-center shadow-inner relative">
            <div class="w-14 h-14 rounded-full bg-white flex items-center justify-center shadow-soft border-2 border-brand-peachBorder/60">
              <div class="w-10 h-10 rounded-full bg-gradient-to-tr from-brand-orange to-brand-accent flex items-center justify-center text-white shadow-soft">
                <i class="fa-solid ${iconClass} text-base drop-shadow-sm"></i>
              </div>
            </div>
            <!-- Cute little floating paw badge -->
            <span class="absolute -bottom-1 -right-1 w-7 h-7 bg-white border-2 border-brand-peachBorder rounded-full flex items-center justify-center text-brand-orange text-xs shadow-sm">
              <i class="fa-solid fa-paw"></i>
            </span>
          </div>
        </div>

        <!-- Friendly Empty State Text -->
        <h2 class="text-lg sm:text-xl font-black text-brand-dark dark:text-white mb-1.5 tracking-tight font-baloo">${title}</h2>
        <p class="text-xs sm:text-sm font-bold text-brand-subtleGray dark:text-[#D1C7BD] max-w-xs leading-relaxed mb-5 font-baloo">
          ${description}
        </p>

        <!-- Friendly Soft Call-to-Action Button -->
        <button
          type="button"
          id="${buttonId}"
          class="h-11 max-w-full px-4 min-[360px]:px-5 sm:px-6 rounded-full ${
            isRequested
              ? 'bg-emerald-600 border-emerald-600'
              : 'bg-brand-orange border-brand-orange hover:bg-brand-orangeHover'
          } text-white font-black text-[11px] min-[360px]:text-xs sm:text-sm shadow-soft active:scale-95 transition-all inline-flex items-center justify-center gap-1.5 min-[360px]:gap-2 border cursor-pointer font-baloo whitespace-nowrap"
        >
          <i class="fa-solid ${isRequested ? 'fa-circle-check' : 'fa-bell'} text-xs shrink-0"></i>
          <span id="${buttonTextId}" class="whitespace-nowrap">${
            isRequested ? 'تم تسجيل التنبيه! 🎉' : 'نبّهني لما يفتح'
          }</span>
        </button>

      </div>
    </div>
  `;
}

export function attachComingSoonEvents(
  buttonId: string,
  textId: string,
  onRequestNotify: () => void
): void {
  const notifyBtn = document.getElementById(buttonId);
  const notifyText = document.getElementById(textId);
  if (notifyBtn && notifyText) {
    notifyBtn.addEventListener('click', () => {
      onRequestNotify();
    });
  }
}
