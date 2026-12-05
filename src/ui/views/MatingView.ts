import { state } from '../../state.ts';
import { getViewMode } from '../components/Header.ts';
import { attachPullToRefresh, showMobileToast } from '../../utils/touchGestures.ts';
import { escapeAttr, escapeHtml, sanitizeImageSrc } from '../../utils/sanitize.ts';
import { handleZeroFlashSavePetClick } from '../../utils/savePetDom.ts';

export function renderMatingView(): string {
  const filters = state.getMatingFilters();
  const pets = state.getFilteredMatingPets();
  const matchSummary = state.getMatingMatchSummary();
  const viewMode = getViewMode();
  const refPet = filters.recommendedMatchEnabled ? state.getRecommendedReferencePet() : undefined;
  const loadingState = state.getFilteringLoadingState();
  const workspaceLoad = state.getWorkspaceLoadState();
  const offlineStatus = state.getOfflineStatus();
  const isOffline = Boolean(
    offlineStatus.isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false)
  );

  return `
    <div id="mating-view-root" class="max-w-md mx-auto px-3.5 min-[360px]:px-4 pt-1 pb-24 flex-1 space-y-4">

      <!-- Dismissible Meow Advice Message (Small message with X button) -->
      ${
        !state.getIsAdviceDismissed()
          ? `
          <div id="meow-advice-banner" class="bg-amber-50/90 border border-brand-peachBorder/70 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-sm text-brand-dark/90 shadow-sm transition-all">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="text-lg text-brand-orange shrink-0">💡</span>
              <p class="m-0 font-bold text-xs sm:text-sm leading-normal">
                <strong class="text-brand-orange font-black">نصيحة Meow:</strong> اختار الفلاتر المناسبة عشان تلاقي تجربة تزاوج ناجحة ومريحة لأليفك!
              </p>
            </div>
            <button
              id="dismiss-advice-btn"
              class="w-9 h-9 rounded-full flex items-center justify-center text-brand-subtleGray hover:text-brand-orange hover:bg-black/5 shrink-0 cursor-pointer transition active:scale-90"
              type="button"
              aria-label="إغلاق الرسالة"
              title="إغلاق"
            >
              <i class="fa-solid fa-xmark text-sm"></i>
            </button>
          </div>
          `
          : ''
      }

      <!-- Count Bar -->
      <div class="flex items-center justify-between gap-2 px-1 relative meow-floating-hearts">
        <div class="pointer-events-none select-none" aria-hidden="true">
          <i class="fa-solid fa-heart meow-ambient-heart text-[10px]" style="left: 18px; top: 4px; --heart-dur: 4.5s; --heart-delay: 0.2s; --heart-drift: 9px;"></i>
          <i class="fa-solid fa-heart meow-ambient-heart text-[8px]" style="left: 44px; top: 8px; --heart-dur: 5.2s; --heart-delay: 1.8s; --heart-drift: -7px;"></i>
        </div>
        <div class="flex items-center gap-1.5 text-sm font-extrabold text-brand-dark">
          <span class="text-brand-orange text-lg">🐾</span>
          <span class="text-xs font-black text-brand-orange px-2.5 py-0.5 rounded-full bg-white border border-brand-peachBorder shadow-sm">${pets.length} متاح</span>
        </div>
        ${
          filters.recommendedMatchEnabled && refPet
            ? `
              <button
                id="clear-recommended-match-btn"
                type="button"
                class="flex items-center gap-1.5 px-3 py-1 rounded-xl bg-[#fff5ea] border border-[#e67e22] text-[#e67e22] text-xs font-black font-baloo cursor-pointer hover:bg-[#e67e22] hover:text-white transition"
              >
                <i class="fa-solid fa-wand-magic-sparkles text-[11px]"></i>
                <span>ترشيح ${escapeHtml(refPet.name)}</span>
                <i class="fa-solid fa-xmark text-[11px] mr-0.5"></i>
              </button>
            `
            : ''
        }
      </div>

      ${
        filters.recommendedMatchEnabled && refPet
          ? `
            <div class="bg-[#fff5ea] border border-[#e67e22]/50 rounded-2xl px-4 py-2.5 text-right flex items-center justify-between gap-2 font-baloo">
              <div class="min-w-0">
                <p class="text-xs sm:text-sm font-black text-[#1a1612] m-0">
                  مياو مناسب لـ «${escapeHtml(refPet.name)}» (${refPet.gender === 'male' ? 'إناث متوافقة' : 'ذكور متوافقة'})
                </p>
                <p class="text-[11px] font-bold text-[#786555] m-0">
                  مرتبة من الأكثر توافقاً حسب الموقع، السلالة، اللون، العمر والحالة الصحية
                </p>
              </div>
            </div>
          `
          : matchSummary.hasFilters && !matchSummary.hasExactMatch && pets.length > 0
          ? `
              <div id="mating-ranked-fallback-notice" class="bg-[#fff5ea] border border-[#e67e22]/45 rounded-2xl px-4 py-2.5 text-right font-baloo">
              <p class="text-xs font-black text-[#1a1612] m-0">
                دي أقرب النتائج المتاحة حسب اختيارك، مرتبة من الأنسب للأقل
              </p>
              <p class="text-[11px] font-bold text-[#786555] m-0">
                ملقيناش تطابق لكل الشروط بالظبط، فرتبنالك أقرب الحالات المناسبة للتزاوج
              </p>
            </div>
          `
          : ''
      }

      ${
        loadingState.active
          ? `
            <div id="mating-loading-indicator" class="bg-[#fff5ea] border border-[#e67e22]/40 rounded-2xl px-4 py-2.5 flex items-center gap-2.5 text-xs font-black text-[#786555] font-baloo shadow-sm animate-fade-in">
              <span class="w-4 h-4 rounded-full border-2 border-[#e67e22] border-t-transparent animate-spin shrink-0"></span>
              <span>${escapeHtml(loadingState.label || 'بنحمّل النتائج...')}</span>
            </div>
          `
          : ''
      }

      <!-- Cats Cards Grid (Original Stitch Layout: 2-column bg-brand-lightCream cards, h-44 photo, centered name/age & breed) -->
      ${
        pets.length === 0
          ? workspaceLoad.isLoading
            ? `
            <div id="mating-initial-loading-state" class="space-y-3" aria-busy="true">
              <div class="bg-[#fff5ea] dark:bg-[#27201B] border border-brand-peachBorder/70 dark:border-warm-darkBorder rounded-2xl px-4 py-3 flex items-center justify-center gap-2.5 text-xs font-black text-brand-dark dark:text-white font-baloo shadow-sm">
                <span class="w-4 h-4 rounded-full border-2 border-brand-orange border-t-transparent animate-spin shrink-0"></span>
                <span>بنحمّل الحيوانات المتاحة للتزاوج...</span>
              </div>
              <div class="grid grid-cols-2 gap-3 sm:gap-4">
                ${[0, 1, 2, 3]
                  .map(
                    () => `
                    <div class="bg-white/90 dark:bg-[#27201B] rounded-3xl border border-brand-peachBorder/60 dark:border-warm-darkBorder shadow-card overflow-hidden animate-pulse">
                      <div class="w-full h-44 bg-brand-peachBorder/35 dark:bg-[#342A24]"></div>
                      <div class="p-3 min-h-[76px] flex flex-col justify-center items-center gap-2">
                        <div class="h-4 w-24 rounded-full bg-brand-peachBorder/50 dark:bg-[#3A3027]"></div>
                        <div class="h-3 w-16 rounded-full bg-brand-peachBorder/35 dark:bg-[#342A24]"></div>
                      </div>
                    </div>
                  `
                  )
                  .join('')}
              </div>
            </div>
            `
            : loadingState.active
              ? ''
              : workspaceLoad.error
                ? `
              <div id="mating-load-error-state" class="bg-white/90 dark:bg-[#27201B] border border-rose-200 dark:border-warm-darkBorder rounded-3xl p-7 text-center space-y-3 shadow-card">
                <span class="text-3xl block">⚠️</span>
                <h3 class="text-base font-black text-brand-dark dark:text-white font-baloo m-0">معرفناش نحمّل بيانات التزاوج</h3>
                <p class="text-xs font-semibold text-brand-subtleGray dark:text-[#A89F91] max-w-xs mx-auto leading-relaxed">
                  ${escapeHtml(workspaceLoad.error)}
                </p>
                <button
                  id="retry-mating-load-btn"
                  type="button"
                  class="h-10 px-5 rounded-full bg-brand-orange hover:bg-brand-orangeHover text-white text-xs sm:text-sm font-black shadow-soft transition cursor-pointer active:scale-95 font-baloo"
                >
                  جرّب تاني
                </button>
              </div>
              `
                : isOffline
                  ? ''
                  : `
              <div id="mating-empty-state" class="bg-white/80 dark:bg-[#27201B]/80 border border-brand-peachBorder/60 dark:border-warm-darkBorder rounded-3xl px-5 py-6 text-center space-y-2">
                <div class="w-10 h-10 rounded-full bg-brand-orange/10 text-brand-orange/80 flex items-center justify-center mx-auto text-base">
                  <i class="fa-solid fa-paw"></i>
                </div>
                <p class="text-sm font-semibold text-brand-subtleGray dark:text-[#C8BEB0] max-w-xs mx-auto leading-relaxed m-0">
                  مفيش حيوانات متاحة للتزاوج مطابقة لاختيارك دلوقتي
                </p>
              </div>
              `
          : `
          <div class="${viewMode === 'grid' ? 'grid grid-cols-2 gap-3 sm:gap-4 items-stretch' : 'flex flex-col gap-4'}" data-purpose="pet-listings-grid">
            ${pets
              .map((pet) => {
                const isSaved = state.isPetSaved(pet.id);
                const ageDisplay = pet.ageYears > 0 ? pet.ageYears : `${pet.ageMonths}ش`;
                const safePhoto = sanitizeImageSrc(pet.photos[0]);

                if (viewMode === 'grid') {
                  return `
                    <article
                      class="pet-card meow-card-enter h-full min-w-0 bg-brand-lightCream dark:bg-[#27201B] rounded-3xl border border-brand-peachBorder dark:border-warm-darkBorder shadow-card flex flex-col group transition-all duration-300 hover:shadow-soft cursor-pointer relative"
                      data-pet-detail-id="${escapeAttr(pet.id)}"
                      data-pet-type="${escapeAttr(pet.species)}"
                    >
                      <!-- Photo with 'للزواج' Badge & Heart Save Button + 3-Dots Menu -->
                      <div class="relative w-full h-44 shrink-0 rounded-t-3xl bg-brand-peachBorder/30 dark:bg-[#342A24]">
                        <div class="relative w-full h-full overflow-hidden rounded-t-3xl">
                          <img
                            alt="${escapeAttr(pet.name)}"
                            class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                            src="${escapeAttr(safePhoto)}"
                            loading="lazy" decoding="async"
                          />
                        </div>

                        <!-- Top-left action: Heart Save Button -->
                        <div class="absolute top-2 left-2 flex items-center gap-1.5 z-30">
                          <button
                            type="button"
                            aria-label="حفظ الأليف"
                            class="toggle-save-pet-btn w-8 h-8 rounded-full bg-black/50 backdrop-blur-md text-white flex items-center justify-center hover:bg-black/70 transition-all active:scale-90 cursor-pointer shadow-md"
                            data-pet-save-id="${escapeAttr(pet.id)}"
                            title="${isSaved ? 'إزالة من المحفوظات' : 'حفظ في المحفوظات'}"
                          >
                            <i class="${isSaved ? 'fa-solid fa-heart text-red-500 scale-110' : 'fa-regular fa-heart text-white'} text-sm transition-transform"></i>
                          </button>
                        </div>

                        <!-- 'للزواج' Badge: Original rounded-xl style -->
                        <div class="absolute top-2 right-2 bg-brand-orange/95 backdrop-blur-sm text-white px-2.5 py-0.5 rounded-xl text-[11px] font-bold flex items-center gap-1 shadow-sm font-baloo pointer-events-none z-20">
                          <span>للزواج</span>
                        </div>
                        ${
                          filters.recommendedMatchEnabled && pet.compatibilityScore !== undefined
                            ? `
                              <div class="absolute bottom-2 right-2 bg-emerald-600/90 backdrop-blur-sm text-white px-2.5 py-0.5 rounded-lg text-[11px] font-black font-baloo pointer-events-none shadow-sm">
                                توافق ${pet.compatibilityScore}%
                              </div>
                            `
                            : ''
                        }
                      </div>

                      <!-- Basic Info: Centered Name, Age & Breed matching unified card footer -->
                      <div class="p-3 min-h-[76px] flex-1 text-center flex flex-col justify-center items-center min-w-0">
                        <h2 class="text-base sm:text-lg font-black text-brand-dark dark:text-white tracking-tight leading-tight font-baloo max-w-full truncate">
                          ${escapeHtml(pet.name)}, ${escapeHtml(String(ageDisplay))}
                        </h2>
                        <p class="text-xs uppercase font-extrabold text-brand-subtleGray dark:text-[#A89F91] tracking-wider mt-0.5 max-w-full truncate">
                          ${escapeHtml(pet.breed)}
                        </p>
                      </div>
                    </article>
                  `;
                }

                // Single-column / Full card View Mode
                return `
                  <article
                    class="pet-card meow-card-enter bg-brand-lightCream dark:bg-[#27201B] rounded-3xl border border-brand-peachBorder dark:border-warm-darkBorder shadow-card flex flex-col group transition-all duration-300 hover:shadow-soft cursor-pointer relative"
                    data-pet-detail-id="${escapeAttr(pet.id)}"
                    data-pet-type="${escapeAttr(pet.species)}"
                  >
                    <!-- Photo filling card with Gradient & Superimposed Info -->
                    <div class="relative w-full aspect-[4/4.3] sm:aspect-[4/4] rounded-3xl bg-brand-peachBorder/30 dark:bg-[#342A24]">
                      <div class="relative w-full h-full overflow-hidden rounded-3xl">
                        <img
                          alt="${escapeAttr(pet.name)}"
                          class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                          src="${escapeAttr(safePhoto)}"
                          loading="lazy" decoding="async"
                        />

                        <!-- Soft Bottom Gradient Overlay -->
                        <div class="absolute inset-x-0 bottom-0 h-[48%] bg-gradient-to-t from-black/52 via-black/18 to-transparent pointer-events-none"></div>
                      </div>

                      <!-- Top-left action: Heart Save Button -->
                      <div class="absolute top-2.5 left-2.5 flex items-center gap-1.5 z-30">
                        <button
                          type="button"
                          aria-label="حفظ الأليف"
                          class="toggle-save-pet-btn w-8 h-8 rounded-full bg-black/50 backdrop-blur-md text-white flex items-center justify-center hover:bg-black/70 transition-all active:scale-90 cursor-pointer shadow-md"
                          data-pet-save-id="${escapeAttr(pet.id)}"
                          title="${isSaved ? 'إزالة من المحفوظات' : 'حفظ في المحفوظات'}"
                        >
                          <i class="${isSaved ? 'fa-solid fa-heart text-red-500 scale-110' : 'fa-regular fa-heart text-white'} text-sm transition-transform"></i>
                        </button>
                      </div>

                      <!-- 'للزواج' Badge -->
                      <div class="absolute top-2.5 right-2.5 flex items-center gap-1.5 z-20 pointer-events-none">
                        <div class="bg-brand-orange/95 backdrop-blur-sm text-white px-2.5 py-0.5 rounded-xl text-[11px] font-bold shadow-sm font-baloo">
                          <span>للزواج</span>
                        </div>
                        ${
                          filters.recommendedMatchEnabled && pet.compatibilityScore !== undefined
                            ? `<div class="bg-emerald-600/90 backdrop-blur-sm text-white px-3 py-1 rounded-xl text-xs font-bold shadow-sm font-baloo">توافق ${pet.compatibilityScore}%</div>`
                            : ''
                        }
                      </div>

                      <!-- Basic Info Overlaid on Image with Gradient: Name, Age, Location, Breed & Traits -->
                      <div class="absolute bottom-0 inset-x-0 p-4 sm:p-5 text-right flex flex-col gap-1.5 z-20 text-white">
                        <h2 class="text-2xl sm:text-3xl font-black text-white tracking-tight leading-tight font-baloo drop-shadow-md m-0">
                          ${escapeHtml(pet.name)}, ${escapeHtml(String(ageDisplay))}
                        </h2>
                        <p class="text-xs sm:text-sm font-bold text-white/95 drop-shadow-sm m-0 font-baloo flex items-center gap-1.5">
                          <span>${pet.area && pet.area !== pet.city ? `${escapeHtml(pet.area)}، ${escapeHtml(pet.city)}` : escapeHtml(pet.city || pet.governorate)}</span>
                          <span class="opacity-70">•</span>
                          <span>${escapeHtml(pet.breed)}</span>
                        </p>

                        <!-- Traits Chips on Photo -->
                        <div class="flex items-center gap-2 flex-wrap pt-1.5">
                          ${pet.personality
                            .slice(0, 3)
                            .map(
                              (trait) => `
                              <span class="px-3 py-1 rounded-xl bg-white/25 backdrop-blur-md border border-white/30 text-white text-xs font-bold shadow-sm font-baloo">
                                ${escapeHtml(trait)}
                              </span>
                            `
                            )
                            .join('')}
                        </div>
                      </div>

                    </div>
                  </article>
                `;
              })
              .join('')}
          </div>
          `
      }

    </div>
  `;
}

export function attachMatingEvents(): void {
  const retryLoadBtn = document.getElementById('retry-mating-load-btn');
  if (retryLoadBtn) {
    retryLoadBtn.addEventListener('click', () => {
      void state.retryWorkspaceHydration();
    });
  }

  const clearRecBtn = document.getElementById('clear-recommended-match-btn');
  if (clearRecBtn) {
    clearRecBtn.addEventListener('click', () => {
      state.setMatingRecommendedMode(false);
    });
  }

  // Dismiss Meow Advice Message
  const dismissBtn = document.getElementById('dismiss-advice-btn');
  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      state.dismissAdvice();
      const banner = document.getElementById('meow-advice-banner');
      if (banner) banner.remove();
    });
  }

  // Sort By
  const sortBy = document.getElementById('mating-sort-by') as HTMLSelectElement;
  if (sortBy) {
    sortBy.addEventListener('change', () => {
      state.setMatingFilters({ sortBy: sortBy.value as any });
    });
  }

  // Apply Advanced
  const applyBtn = document.getElementById('apply-advanced-filters-btn');
  if (applyBtn) {
    applyBtn.addEventListener('click', () => {
      const gender = (document.getElementById('mating-filter-gender') as HTMLSelectElement)?.value as any;
      const color = (document.getElementById('mating-filter-color') as HTMLInputElement)?.value;
      const breed = (document.getElementById('mating-search-breed') as HTMLInputElement)?.value;
      const city = (document.getElementById('mating-filter-city') as HTMLInputElement)?.value;

      state.setMatingFilters({
        gender: gender || 'all',
        color: color ? color.trim() : '',
        breed: breed ? breed.trim() : '',
        city: city ? city.trim() : '',
      });
    });
  }

  // Reset Filters
  const resetBtn = document.getElementById('reset-mating-filters-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      state.setMatingFilters({
        species: 'all',
        gender: 'all',
        breed: '',
        color: '',
        city: '',
        maxDistanceKm: 150,
      });
    });
  }

  const gridScope = document.querySelector<HTMLElement>('[data-purpose="pet-listings-grid"]');

  // Toggle Save Pet (Heart button) - Zero-flash DOM update scoped to grid/list container
  const saveTriggers = gridScope
    ? gridScope.querySelectorAll<HTMLElement>('.toggle-save-pet-btn')
    : [];
  saveTriggers.forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const petId = btn.getAttribute('data-pet-save-id');
      if (petId) {
        handleZeroFlashSavePetClick(petId);
      }
    });
  });

  // Open Details Modal - Scoped strictly to grid/list container
  const detailTriggers = gridScope
    ? gridScope.querySelectorAll<HTMLElement>('[data-pet-detail-id]')
    : [];
  detailTriggers.forEach((el) => {
    el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.toggle-save-pet-btn, .meow-more-menu-container')) {
        return;
      }
      const petId = el.getAttribute('data-pet-detail-id');
      const pet = state.getFilteredMatingPets().find((p) => p.id === petId);
      if (pet) {
        state.setSelectedPetForDetail(pet);
      }
    });
  });

  // Open Request Modal
  const requestTriggers = document.querySelectorAll<HTMLElement>('[data-pet-request-id]');
  requestTriggers.forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const petId = el.getAttribute('data-pet-request-id');
      const pet = state.getFilteredMatingPets().find((p) => p.id === petId);
      if (pet) {
        state.setSelectedPetForRequest(pet);
      }
    });
  });

  attachPullToRefresh(document.getElementById('mating-view-root'), {
    isBlocked: () =>
      Boolean(
        state.isNotificationsOpen() ||
          state.isSettingsOpen() ||
          state.getSelectedPetForDetail() ||
          state.getSelectedPetForRequest() ||
          state.isAddPetModalVisible() ||
          state.getIsFilterModalOpen() ||
          state.isEditOwnerModalVisible() ||
          state.isSavedPetsVisible() ||
          state.isContactOpen() ||
          state.getPendingBlockTarget() ||
          state.getPendingReportTarget()
      ),
    onRefresh: async () => {
      await state.refreshFeed('mating');
      showMobileToast('تم التحديث', 'success', 1500);
    },
  });
}

