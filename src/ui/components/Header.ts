import { state } from '../../state.ts';

export const MEOW_LOGO_URL = '/assets/meow-logo.png';

let viewMode: 'grid' | 'list' = 'grid';
let isDrawerOpen = false;

export function getViewMode(): 'grid' | 'list' {
  return viewMode;
}

export function setViewMode(mode: 'grid' | 'list') {
  viewMode = mode;
}

export function renderHeader(): string {
  const user = state.getUser();
  const currentTab = state.getCurrentTab();
  const isBrowseTab = currentTab === 'mating' || currentTab === 'adoption';
  const filterState = currentTab === 'mating' ? state.getMatingFilters() : state.getAdoptionFilters();
  const selectedSpecies = filterState.species || 'all';
  const unreadNotificationsCount = state.getUnreadNotificationsCount();

  const bellButtonHtml = `
    <button
      id="header-notifications-btn"
      aria-label="الإشعارات"
      class="relative w-10 h-10 rounded-full bg-white/95 dark:bg-[#342A24] border-2 border-brand-peachBorder/80 dark:border-warm-darkBorder text-brand-dark dark:text-white flex items-center justify-center shadow-sm hover:border-brand-orange hover:text-brand-orange transition-all cursor-pointer active:scale-95 shrink-0"
      type="button"
      title="الإشعارات"
    >
      <span class="material-symbols-outlined text-[21px]">notifications</span>
      ${
        unreadNotificationsCount > 0
          ? `<span class="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-black flex items-center justify-center shadow-sm border-2 border-[#FFF9E9]">${
              unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount
            }</span>`
          : ''
      }
    </button>
  `;

  return `
    <header class="sticky top-0 z-40 w-full bg-[#FFF9E9]/95 dark:bg-[#27201B]/95 backdrop-blur-md border-b border-brand-peachBorder/40 dark:border-warm-darkBorder shadow-sm transition-transform duration-300 ease-out will-change-transform" id="main-header">
      <div class="max-w-md mx-auto px-3.5 min-[360px]:px-4 pt-[max(0.15rem,env(safe-area-inset-top))] pb-1 flex flex-col gap-0.5">
        
        <!-- Row 1: Review/View Switcher + Notifications Bell & Meow Logo -->
        <div class="flex items-center justify-between w-full gap-2 min-w-0">
          
          <!-- One side (Right in RTL): View Switcher / Settings + Notifications Bell -->
          <div id="header-actions-group" class="flex items-center gap-1.5 shrink-0">
            ${
              isBrowseTab
                ? `
                <div class="bg-white/95 dark:bg-[#342A24] border-2 border-brand-peachBorder/80 dark:border-warm-darkBorder p-1 rounded-2xl flex items-center gap-1 shadow-sm" id="view-switcher">
                  <button
                    aria-label="عرض شبكي"
                    class="h-8 w-8 rounded-xl ${
                      viewMode === 'grid' ? 'bg-brand-orange text-white shadow-soft' : 'text-brand-dark/70 dark:text-[#D1C7BD] hover:bg-white/70 dark:hover:bg-[#3D312A]'
                    } flex items-center justify-center transition-all cursor-pointer"
                    id="btn-grid-view"
                    type="button"
                    title="عرض شبكي"
                  >
                    <i class="fa-solid fa-table-cells-large text-sm"></i>
                  </button>
                  <button
                    aria-label="عرض قائمة"
                    class="h-8 w-8 rounded-xl ${
                      viewMode === 'list' ? 'bg-brand-orange text-white shadow-soft' : 'text-brand-dark/70 dark:text-[#D1C7BD] hover:bg-white/70 dark:hover:bg-[#3D312A]'
                    } flex items-center justify-center transition-all cursor-pointer"
                    id="btn-list-view"
                    type="button"
                    title="عرض قائمة"
                  >
                    <i class="fa-solid fa-list-ul text-sm"></i>
                  </button>
                </div>
                ${bellButtonHtml}
                `
                : currentTab === 'profile'
                ? `
                <button
                  id="profile-menu-dots-btn"
                  aria-label="الإعدادات"
                  class="w-10 h-10 rounded-full bg-white/95 dark:bg-[#342A24] border-2 border-brand-peachBorder/80 dark:border-warm-darkBorder text-warm-text dark:text-white flex items-center justify-center shadow-sm hover:border-brand-orange hover:text-brand-orange transition-all cursor-pointer active:scale-95"
                  type="button"
                  title="الإعدادات"
                >
                  <span class="material-symbols-outlined text-[21px]">settings</span>
                </button>
                ${bellButtonHtml}
                `
                : bellButtonHtml
            }
          </div>

          <!-- Opposite side (Left in RTL): Prominent Brand Logo trimmed of transparent vertical alpha gap -->
          <div class="cursor-pointer flex items-center justify-end transition-transform active:scale-95 shrink min-w-0 -my-1" id="header-logo-container" data-meow-logo="true">
            <img
              id="header-logo-img"
              width="240"
              height="218"
              alt="Meow Brand Logo"
              class="h-[70px] sm:h-[78px] max-w-[152px] w-auto aspect-[240/218] object-contain drop-shadow-sm"
              src="${MEOW_LOGO_URL}"
            />
          </div>

        </div>

        <!-- Row 2: Filter Button (icon only) & Category Pills: 1. الكل, 2. قطط, 3. كلاب -->
        ${
          isBrowseTab
            ? `
            <div id="header-filter-row" class="flex items-center gap-2 overflow-x-auto no-scrollbar pt-0.5 pb-0" data-no-ptr="true">
              <!-- Filter Button: ONLY filter icon in compact rounded box, no text -->
              <div class="relative shrink-0">
                <button
                  aria-label="تصفية"
                  class="h-[42px] w-[42px] min-h-[42px] min-w-[42px] rounded-2xl border-2 border-brand-peachBorder dark:border-warm-darkBorder bg-white dark:bg-[#342A24] flex items-center justify-center text-brand-orange font-bold shadow-sm transition hover:bg-brand-peachBorder/20 dark:hover:bg-[#3D312A] cursor-pointer"
                  id="filter-toggle-btn"
                  type="button"
                  title="تصفية وفلاتر"
                >
                  <i class="fa-solid fa-sliders text-[15px]"></i>
                </button>
              </div>

              <!-- 1. Category: All (الكل) - الأول دائماً -->
              <button
                data-species-tab="all"
                class="category-species-btn min-h-[42px] h-[42px] px-4 sm:px-[18px] rounded-2xl ${
                  selectedSpecies === 'all'
                    ? 'bg-brand-orange text-white font-black shadow-soft border-2 border-brand-orange'
                    : 'bg-white dark:bg-[#342A24] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-brand-dark dark:text-[#D1C7BD] font-black hover:bg-white/80 dark:hover:bg-[#3D312A]'
                } text-xs sm:text-[13px] flex items-center justify-center shrink-0 transition-all cursor-pointer font-baloo"
                type="button"
              >
                <span>الكل</span>
              </button>

              <!-- 2. Category: Cats (قطط) - الثاني -->
              <button
                data-species-tab="cat"
                class="category-species-btn min-h-[42px] h-[42px] px-4 sm:px-[18px] rounded-2xl ${
                  selectedSpecies === 'cat'
                    ? 'bg-brand-orange text-white font-black shadow-soft border-2 border-brand-orange'
                    : 'bg-white dark:bg-[#342A24] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-brand-dark dark:text-[#D1C7BD] font-black hover:bg-white/80 dark:hover:bg-[#3D312A]'
                } text-xs sm:text-[13px] flex items-center justify-center shrink-0 transition-all cursor-pointer font-baloo"
                type="button"
              >
                <span>قطط</span>
              </button>

              <!-- 3. Category: Dogs (كلاب) - الثالث -->
              <button
                data-species-tab="dog"
                class="category-species-btn min-h-[42px] h-[42px] px-4 sm:px-[18px] rounded-2xl ${
                  selectedSpecies === 'dog'
                    ? 'bg-brand-orange text-white font-black shadow-soft border-2 border-brand-orange'
                    : 'bg-white dark:bg-[#342A24] border-2 border-brand-peachBorder dark:border-warm-darkBorder text-brand-dark dark:text-[#D1C7BD] font-black hover:bg-white/80 dark:hover:bg-[#3D312A]'
                } text-xs sm:text-[13px] flex items-center justify-center shrink-0 transition-all cursor-pointer font-baloo"
                type="button"
              >
                <span>كلاب</span>
              </button>
            </div>
            `
            : ''
        }

      </div>
    </header>
  `;
}

export function attachHeaderEvents(): void {
  // Logo click -> go to mating
  const logo = document.getElementById('header-logo-container');
  if (logo) {
    logo.addEventListener('click', () => {
      state.setCurrentTab('mating');
    });
  }

  // Grid/List View Switcher
  const btnGrid = document.getElementById('btn-grid-view');
  const btnList = document.getElementById('btn-list-view');

  if (btnGrid) {
    btnGrid.addEventListener('click', () => {
      viewMode = 'grid';
      state.setCurrentTab(state.getCurrentTab());
    });
  }

  if (btnList) {
    btnList.addEventListener('click', () => {
      viewMode = 'list';
      state.setCurrentTab(state.getCurrentTab());
    });
  }

  // Filter Toggle Button -> Open Modern Filter Modal
  const filterBtn = document.getElementById('filter-toggle-btn');
  if (filterBtn) {
    filterBtn.addEventListener('click', () => {
      state.setFilterModalOpen(true);
    });
  }

  // Notifications Bell Button -> Open Notification Center
  const notifBtn = document.getElementById('header-notifications-btn');
  if (notifBtn) {
    notifBtn.addEventListener('click', () => {
      state.setNotificationsOpen(true);
    });
  }

  // Category Species Pills
  const speciesBtns = document.querySelectorAll<HTMLButtonElement>('.category-species-btn');
  speciesBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const sp = btn.getAttribute('data-species-tab') as 'all' | 'cat' | 'dog';
      const currentTab = state.getCurrentTab();
      if (currentTab === 'mating') {
        if (sp === 'all') {
          state.resetMatingFilters();
        } else {
          state.setMatingFilters({ species: sp });
        }
      } else if (currentTab === 'adoption') {
        if (sp === 'all') {
          state.resetAdoptionFilters();
        } else {
          state.setAdoptionFilters({ species: sp });
        }
      }
    });
  });
}


