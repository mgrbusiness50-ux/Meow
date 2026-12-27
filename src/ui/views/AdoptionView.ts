import { state } from '../../state.ts';
import { getViewMode } from '../components/Header.ts';
import { attachPullToRefresh, showMobileToast } from '../../utils/touchGestures.ts';
import { escapeAttr, escapeHtml, sanitizeImageSrc } from '../../utils/sanitize.ts';
import { handleZeroFlashSavePetClick } from '../../utils/savePetDom.ts';

export function renderAdoptionView(): string {
  const filters = state.getAdoptionFilters();
  const pets = state.getFilteredAdoptionPets();
  const matchSummary = state.getAdoptionMatchSummary();
  const viewMode = getViewMode();
  const loadingState = state.getFilteringLoadingState();
  const workspaceLoad = state.getWorkspaceLoadState();
  const offlineStatus = state.getOfflineStatus();
  const isOffline = Boolean(
    offlineStatus.isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false)
  );

  return `
    <div id="adoption-view-root" class="w-full max-w-md mx-auto px-3.5 min-[360px]:px-4 pt-1 pb-24 flex-1 space-y-4">
      
      <!-- Dismissible Meow Advice Message (Small message with X button) -->
      ${
        !state.getIsAdviceDismissed()
          ? `
          <div id="meow-adoption-advice-banner" class="bg-amber-50/90 dark:bg-[#342A24] border border-brand-peachBorder/70 dark:border-warm-darkBorder rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-sm text-brand-dark/90 dark:text-white shadow-sm transition-all">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="text-lg text-brand-orange shrink-0">💡</span>
              <p class="m-0 font-bold text-xs sm:text-sm leading-normal">
                <strong class="text-brand-orange font-black">نصيحة Meow:</strong> التبني مسؤولية جميلة، تواصل مع صاحب الأليف واعرف احتياجاته كويس!
              </p>
            </div>
            <button
              id="dismiss-adoption-advice-btn"
              class="w-9 h-9 rounded-full flex items-center justify-center text-brand-subtleGray dark:text-[#A89F91] hover:text-brand-orange hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer transition active:scale-90"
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

      <!-- Smart Warm Banner for Adoption -->
      <div class="bg-white/90 dark:bg-[#27201B] border border-brand-peachBorder dark:border-warm-darkBorder rounded-3xl p-4 shadow-sm relative overflow-hidden meow-floating-hearts">
        <div class="pointer-events-none select-none" aria-hidden="true">
          <i class="fa-solid fa-heart meow-ambient-heart text-[11px]" style="left: 16px; bottom: 18px; --heart-dur: 4.4s; --heart-delay: 0s; --heart-drift: 8px;"></i>
          <i class="fa-solid fa-heart meow-ambient-heart text-[9px]" style="left: 42px; bottom: 12px; --heart-dur: 5.1s; --heart-delay: 1.4s; --heart-drift: -6px;"></i>
        </div>
        <div class="flex items-center gap-3 relative z-10">
          <div class="w-12 h-12 rounded-2xl bg-brand-orange/15 border border-brand-peachBorder dark:border-warm-darkBorder flex items-center justify-center text-2xl flex-shrink-0 text-brand-orange">
            <i class="fa-solid fa-hand-holding-heart"></i>
          </div>
          <div class="min-w-0">
            <h3 class="text-base font-black text-brand-dark dark:text-white truncate font-baloo m-0">امنح حيوانًا أليفًا بيتًا دافئًا ومستقرًا</h3>
          </div>
        </div>

        <!-- Filter pills for Individual vs Group -->
        <div id="adoption-type-switcher" class="relative flex items-center gap-2 mt-3 pt-3 border-t border-brand-peachBorder/40 dark:border-warm-darkBorder/40 overflow-x-auto no-scrollbar">
          <div
            id="adoption-type-pill"
            aria-hidden="true"
            class="meow-sliding-pill pointer-events-none absolute top-3 bottom-0 rounded-full bg-brand-orange shadow-soft opacity-0"
          ></div>
          <button
            data-adopt-type="all"
            type="button"
            class="adopt-type-btn relative z-10 text-xs sm:text-sm font-black px-4 py-2 rounded-full transition-colors duration-200 cursor-pointer whitespace-nowrap font-baloo ${
              filters.adoptionType === 'all'
                ? 'bg-brand-orange text-white shadow-soft'
                : 'bg-white dark:bg-[#342A24] text-brand-dark dark:text-[#D1C7BD] border border-brand-peachBorder/80 dark:border-warm-darkBorder hover:bg-brand-peachBorder/20'
            }"
          >
            الكل (${pets.length})
          </button>
          <button
            data-adopt-type="individual"
            type="button"
            class="adopt-type-btn relative z-10 text-xs sm:text-sm font-black px-4 py-2 rounded-full transition-colors duration-200 cursor-pointer whitespace-nowrap font-baloo ${
              filters.adoptionType === 'individual'
                ? 'bg-brand-orange text-white shadow-soft'
                : 'bg-white dark:bg-[#342A24] text-brand-dark dark:text-[#D1C7BD] border border-brand-peachBorder/80 dark:border-warm-darkBorder hover:bg-brand-peachBorder/20'
            }"
          >
            🐾 تبني فردي
          </button>
          <button
            data-adopt-type="group"
            type="button"
            class="adopt-type-btn relative z-10 text-xs sm:text-sm font-black px-4 py-2 rounded-full transition-colors duration-200 cursor-pointer whitespace-nowrap font-baloo ${
              filters.adoptionType === 'group'
                ? 'bg-brand-orange text-white shadow-soft'
                : 'bg-white dark:bg-[#342A24] text-brand-dark dark:text-[#D1C7BD] border border-brand-peachBorder/80 dark:border-warm-darkBorder hover:bg-brand-peachBorder/20'
            }"
          >
            👨‍👩‍👧 مجموعات وعائلات
          </button>
        </div>
      </div>

      <!-- Search Row -->
      <div class="flex items-center justify-between gap-2 px-1">
        <div class="relative flex-1">
          <input
            type="text"
            id="adoption-search-input"
            value="${escapeAttr(filters.breed || '')}"
            placeholder="دوّر بالسلالة أو المدينة أو المحافظة..."
            class="w-full bg-white dark:bg-[#27201B] border border-brand-peachBorder dark:border-warm-darkBorder rounded-2xl py-2 px-3 pr-8 text-xs sm:text-sm font-bold text-brand-dark dark:text-white placeholder-brand-subtleGray focus:outline-none focus:border-brand-orange shadow-sm font-baloo"
          />
          <i class="fa-solid fa-magnifying-glass absolute right-2.5 top-3 text-xs text-brand-subtleGray"></i>
        </div>
      </div>

      ${
        matchSummary.hasFilters && !matchSummary.hasExactMatch && pets.length > 0
          ? `
            <div id="adoption-ranked-fallback-notice" class="bg-[#fff5ea] border border-[#e67e22]/45 rounded-2xl px-4 py-2.5 text-right font-baloo">
              <p class="text-xs font-black text-[#1a1612] m-0">
                دي أقرب حالات التبني المتاحة لفلترك والموقع الجغرافي
              </p>
              <p class="text-[11px] font-bold text-[#786555] m-0">
                ملقيناش تطابق لكل الاختيارات بالظبط، فرتبنالك أقرب الحالات المناسبة في الأول
              </p>
            </div>
          `
          : ''
      }

      ${
        loadingState.active
          ? `
            <div id="adoption-loading-indicator" class="bg-[#fff5ea] border border-[#e67e22]/40 rounded-2xl px-4 py-2.5 flex items-center gap-2.5 text-xs font-black text-[#786555] font-baloo shadow-sm animate-fade-in">
              <span class="w-4 h-4 rounded-full border-2 border-[#e67e22] border-t-transparent animate-spin shrink-0"></span>
              <span>${escapeHtml(loadingState.label || 'بنحمّل حالات التبني...')}</span>
            </div>
          `
          : ''
      }

      <!-- Adoption Grid (Original Stitch Layout: 2-column bg-brand-lightCream cards, h-44 photo, centered name/age & breed) -->
      ${
        pets.length === 0
          ? workspaceLoad.isLoading
            ? `
            <div id="adoption-initial-loading-state" class="space-y-3" aria-busy="true">
              <div class="bg-[#fff5ea] dark:bg-[#27201B] border border-brand-peachBorder/70 dark:border-warm-darkBorder rounded-2xl px-4 py-3 flex items-center justify-center gap-2.5 text-xs font-black text-brand-dark dark:text-white font-baloo shadow-sm">
                <span class="w-4 h-4 rounded-full border-2 border-brand-orange border-t-transparent animate-spin shrink-0"></span>
                <span>بنحمّل حالات التبني...</span>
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
              <div id="adoption-load-error-state" class="bg-white/90 dark:bg-[#27201B] border border-rose-200 dark:border-warm-darkBorder rounded-3xl p-7 text-center shadow-card space-y-3">
                <span class="text-3xl block">⚠️</span>
                <h4 class="text-base font-black text-brand-dark dark:text-white font-baloo m-0">معرفناش نحمّل حالات التبني</h4>
                <p class="text-xs font-semibold text-brand-subtleGray dark:text-[#A89F91] max-w-xs mx-auto leading-relaxed">
                  ${escapeHtml(workspaceLoad.error)}
                </p>
                <button
                  id="retry-adoption-load-btn"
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
              <div id="adoption-empty-state" class="bg-white/80 dark:bg-[#27201B]/80 border border-brand-peachBorder/60 dark:border-warm-darkBorder rounded-3xl px-5 py-6 text-center space-y-2">
                <div class="w-10 h-10 rounded-full bg-brand-orange/10 text-brand-orange/80 flex items-center justify-center mx-auto text-base">
                  <i class="fa-solid fa-shield-cat"></i>
                </div>
                <p class="text-sm font-semibold text-brand-subtleGray dark:text-[#C8BEB0] max-w-xs mx-auto leading-relaxed m-0">
                  مفيش حالات تبني مطابقة لاختيارك دلوقتي
                </p>
              </div>
              `
          : `
          <div class="${viewMode === 'grid' ? 'grid grid-cols-2 gap-3 sm:gap-4 items-stretch' : 'flex flex-col gap-4'}" data-purpose="pet-listings-grid">
            ${pets
              .map((pet) => {
                const isGroup = pet.adoptionType === 'group';
                const isSaved = state.isPetSaved(pet.id);
                const groupMembers = isGroup && pet.groupMembers ? pet.groupMembers : [];
                const groupCount = pet.groupCount || groupMembers.length || 2;
                const primaryPhoto = sanitizeImageSrc(
                  isGroup && groupMembers[0]?.individualPhotos?.[0]
                    ? groupMembers[0].individualPhotos[0]
                    : pet.photos[0]
                );
                const safePetPhoto = sanitizeImageSrc(pet.photos[0]);
                const memberThumbs = isGroup
                  ? groupMembers
                      .map((m) => ({
                        name: m.name,
                        photo: sanitizeImageSrc(m.individualPhotos?.[0] || ''),
                      }))
                      .filter((t) => Boolean(t.photo))
                      .slice(0, 4)
                  : [];
                const locationLabel =
                  pet.area && pet.area !== pet.city
                    ? `${pet.area}، ${pet.city}`
                    : pet.city || pet.governorate;
                const ageDisplay = pet.ageYears > 0 ? pet.ageYears : `${pet.ageMonths}ش`;

                if (viewMode === 'grid') {
                  if (isGroup) {
                    const memberSummaryText =
                      groupMembers.length > 0
                        ? groupMembers
                            .map((m) => {
                              const ageText =
                                m.ageYears > 0
                                  ? `${m.ageYears} سنة`
                                  : m.ageMonths > 0
                                  ? `${m.ageMonths} شهر`
                                  : '';
                              return `${m.name} (${m.breed} • ${m.gender === 'male' ? 'ذكر' : 'أنثى'}${
                                ageText ? ` • ${ageText}` : ''
                              })`;
                            })
                            .join(' | ')
                        : `${groupCount} حيوانات`;

                    return `
                      <article
                        class="pet-card meow-card-enter h-full min-w-0 bg-brand-lightCream dark:bg-[#27201B] rounded-3xl border border-brand-peachBorder dark:border-warm-darkBorder shadow-card flex flex-col group transition-all duration-300 hover:shadow-soft cursor-pointer relative"
                        data-pet-detail-id="${escapeAttr(pet.id)}"
                        data-pet-type="${escapeAttr(pet.species || 'cat')}"
                      >
                        <!-- Group Adoption Primary Image & Thumbnails Strip -->
                        <div class="relative w-full h-44 shrink-0 rounded-t-3xl bg-brand-peachBorder/30 dark:bg-[#342A24]">
                          <div class="absolute inset-0 overflow-hidden rounded-t-3xl">
                            <img
                              src="${escapeAttr(primaryPhoto)}"
                              alt="${escapeAttr(`تبني جماعي: ${pet.name}`)}"
                              class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 pet-card-img"
                              loading="lazy" decoding="async"
                            />
                            <div class="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/50 via-black/16 to-transparent pointer-events-none"></div>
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

                          <!-- Clear Group Adoption Status Badge -->
                          <div class="absolute top-2 right-2 bg-brand-orange/95 backdrop-blur-sm text-white px-2 py-0.5 rounded-xl text-[10px] sm:text-[11px] font-bold shadow-sm font-baloo pointer-events-none z-20 flex items-center gap-1">
                            <i class="fa-solid fa-people-roof text-[9px]"></i>
                            <span>تبني جماعي (${groupCount})</span>
                          </div>

                          <!-- Individual Animal Thumbnails + Adoption Rule Pill -->
                          <div class="absolute bottom-2 inset-x-2 flex flex-col gap-1 z-10 pointer-events-none">
                            ${
                              memberThumbs.length > 0
                                ? `
                                  <div class="flex items-center gap-1">
                                    ${memberThumbs
                                      .map(
                                        (t) => `
                                          <img
                                            src="${escapeAttr(t.photo)}"
                                            alt="${escapeAttr(t.name)}"
                                            loading="lazy"
                                            decoding="async"
                                            class="w-7 h-7 rounded-lg object-cover border border-white/90 shadow-sm shrink-0"
                                          />
                                        `
                                      )
                                      .join('')}
                                    ${
                                      groupCount > memberThumbs.length
                                        ? `<span class="w-7 h-7 rounded-lg bg-black/65 text-white text-[10px] font-black flex items-center justify-center border border-white/60 shrink-0">+${groupCount - memberThumbs.length}</span>`
                                        : ''
                                    }
                                  </div>
                                `
                                : ''
                            }
                            <div class="bg-brand-dark/80 backdrop-blur-md text-white text-[9px] font-bold px-2 py-0.5 rounded-lg text-center truncate">
                              ${pet.mustAdoptTogether ? 'يُشترط التبني معاً' : 'متاح التبني منفرداً أو معاً'}
                            </div>
                          </div>
                        </div>

                        <!-- Group Card Info Summary (Uniform height matching individual & mating cards) -->
                        <div class="p-3 min-h-[76px] flex-1 text-center flex flex-col justify-center items-center gap-0.5 min-w-0">
                          <h2 class="text-base sm:text-lg font-black text-brand-dark dark:text-white tracking-tight leading-tight font-baloo max-w-full truncate">
                            ${escapeHtml(pet.name)}
                          </h2>
                          <p class="text-[11px] font-extrabold text-brand-subtleGray dark:text-[#D1C7BD] mt-0.5 max-w-full truncate">
                            ${escapeHtml(memberSummaryText)}
                          </p>
                          ${
                            locationLabel
                              ? `
                                <p class="text-[10px] font-bold text-brand-orange flex items-center justify-center gap-1 max-w-full truncate m-0">
                                  <i class="fa-solid fa-location-dot text-[9px] shrink-0"></i>
                                  <span class="truncate">${escapeHtml(locationLabel)}</span>
                                </p>
                              `
                              : ''
                          }
                        </div>
                      </article>
                    `;
                  }

                  return `
                    <article
                      class="pet-card meow-card-enter h-full min-w-0 bg-brand-lightCream dark:bg-[#27201B] rounded-3xl border border-brand-peachBorder dark:border-warm-darkBorder shadow-card flex flex-col group transition-all duration-300 hover:shadow-soft cursor-pointer relative"
                      data-pet-detail-id="${escapeAttr(pet.id)}"
                      data-pet-type="${escapeAttr(pet.species || 'cat')}"
                    >
                      <!-- Pet Image Container with Heart Save Button + 3-Dots Menu & Status Badge -->
                      <div class="relative w-full h-44 shrink-0 rounded-t-3xl bg-brand-peachBorder/30 dark:bg-[#342A24]">
                        <div class="absolute inset-0 overflow-hidden rounded-t-3xl">
                          <img
                            src="${escapeAttr(safePetPhoto)}"
                            alt="${escapeAttr(`صورة ${pet.name}`)}"
                            class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 pet-card-img"
                            loading="lazy" decoding="async"
                          />
                        </div>

                        <!-- Top-left actions: Heart Save Button + 3-Dots More Menu -->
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

                        <!-- Status Badge: Original rounded-xl style -->
                        <div class="absolute top-2 right-2 bg-brand-orange/95 backdrop-blur-sm text-white px-2.5 py-0.5 rounded-xl text-[11px] font-bold flex items-center gap-1 shadow-sm font-baloo pointer-events-none z-20">
                          <span>للتبني</span>
                        </div>
                      </div>

                      <!-- Pet Info Content matching unified card footer -->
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

                // Single column / Full card view: Group adoption keeps distinct member info & thumbnails
                if (isGroup) {
                  return `
                    <article
                      class="pet-card meow-card-enter bg-brand-lightCream dark:bg-[#27201B] rounded-3xl border border-brand-peachBorder dark:border-warm-darkBorder shadow-card flex flex-col group transition-all duration-300 hover:shadow-soft cursor-pointer relative"
                      data-pet-detail-id="${escapeAttr(pet.id)}"
                      data-pet-type="${escapeAttr(pet.species || 'cat')}"
                    >
                      <div class="relative w-full aspect-[4/4.3] sm:aspect-[4/4] rounded-3xl bg-brand-peachBorder/30 dark:bg-[#342A24]">
                        <div class="absolute inset-0 overflow-hidden rounded-3xl">
                          <img
                            src="${escapeAttr(primaryPhoto)}"
                            alt="${escapeAttr(`تبني جماعي: ${pet.name}`)}"
                            class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                            loading="lazy" decoding="async"
                          />
                          <div class="absolute inset-x-0 bottom-0 h-[50%] bg-gradient-to-t from-black/55 via-black/18 to-transparent pointer-events-none"></div>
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

                        <!-- Group Adoption Badge -->
                        <div class="absolute top-2.5 right-2.5 bg-brand-orange/95 backdrop-blur-sm text-white px-2.5 py-0.5 rounded-xl text-[11px] font-bold shadow-sm font-baloo pointer-events-none z-20 flex items-center gap-1.5">
                          <i class="fa-solid fa-people-roof text-[10px]"></i>
                          <span>تبني جماعي • ${groupCount} حيوانات</span>
                        </div>

                        <!-- Bottom Overlaid External Group Summary -->
                        <div class="absolute bottom-0 inset-x-0 p-4 sm:p-5 text-right flex flex-col gap-2 z-20 text-white">
                          <div class="flex items-center justify-between gap-2 flex-wrap">
                            <span class="px-3 py-1 rounded-xl text-[11px] font-bold font-baloo ${
                              pet.mustAdoptTogether
                                ? 'bg-brand-orange/90 text-white'
                                : 'bg-emerald-600/90 text-white'
                            }">
                              ${pet.mustAdoptTogether ? 'يُشترط تبني المجموعة كاملة معاً' : 'يمكن تبني كل حيوان منفرداً أو معاً'}
                            </span>
                            ${
                              locationLabel
                                ? `
                                  <span class="text-xs font-bold text-white/95 flex items-center gap-1">
                                    <i class="fa-solid fa-location-dot text-brand-orange text-[11px]"></i>
                                    <span>${escapeHtml(locationLabel)}</span>
                                  </span>
                                `
                                : ''
                            }
                          </div>

                          <h2 class="text-2xl sm:text-3xl font-black text-white tracking-tight leading-tight font-baloo drop-shadow-md m-0">
                            ${escapeHtml(pet.name)}
                          </h2>

                          <!-- Individual Animals Mini Cards (Fixed single-row horizontal layout matching تيمور وبندق) -->
                          ${
                            groupMembers.length > 0
                              ? `
                                <div class="flex items-center gap-2 overflow-x-auto no-scrollbar pt-0.5">
                                  ${groupMembers
                                    .map((m) => {
                                      const mAge =
                                        m.ageYears > 0
                                          ? `${m.ageYears} سنة`
                                          : m.ageMonths > 0
                                          ? `${m.ageMonths} شهر`
                                          : '';
                                      const memberPhoto = sanitizeImageSrc(m.individualPhotos?.[0] || '') || primaryPhoto;
                                      return `
                                        <div class="flex items-center gap-2 px-2.5 py-1.5 rounded-2xl bg-black/55 backdrop-blur-md border border-white/25 shrink-0 max-w-[190px]">
                                          <img
                                            src="${escapeAttr(memberPhoto)}"
                                            alt="${escapeAttr(m.name)}"
                                            loading="lazy"
                                            decoding="async"
                                            class="w-7 h-7 rounded-xl object-cover border border-white/80 shrink-0"
                                          />
                                          <div class="min-w-0 text-right">
                                            <div class="text-xs font-black text-white font-baloo leading-tight truncate">
                                              ${escapeHtml(m.name)} (${m.gender === 'male' ? 'ذكر' : 'أنثى'})
                                            </div>
                                            <div class="text-[10px] font-bold text-white/85 truncate">
                                              ${escapeHtml(m.breed)}${mAge ? ` • ${escapeHtml(mAge)}` : ''}
                                            </div>
                                          </div>
                                        </div>
                                      `;
                                    })
                                    .join('')}
                                </div>
                              `
                              : ''
                          }
                        </div>
                      </div>
                    </article>
                  `;
                }

                // Single column / Full card view
                return `
                  <article
                    class="pet-card meow-card-enter bg-brand-lightCream dark:bg-[#27201B] rounded-3xl border border-brand-peachBorder dark:border-warm-darkBorder shadow-card flex flex-col group transition-all duration-300 hover:shadow-soft cursor-pointer relative"
                    data-pet-detail-id="${escapeAttr(pet.id)}"
                    data-pet-type="${escapeAttr(pet.species || 'cat')}"
                  >
                    <!-- Photo filling card with Gradient & Superimposed Info -->
                    <div class="relative w-full aspect-[4/4.3] sm:aspect-[4/4] rounded-3xl bg-brand-peachBorder/30 dark:bg-[#342A24]">
                      <div class="absolute inset-0 overflow-hidden rounded-3xl">
                        <img
                          src="${escapeAttr(safePetPhoto)}"
                          alt="${escapeAttr(`صورة ${pet.name}`)}"
                          class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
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

                      <!-- Status Badge -->
                      <div class="absolute top-2.5 right-2.5 bg-brand-orange/95 backdrop-blur-sm text-white px-2.5 py-0.5 rounded-xl text-[11px] font-bold shadow-sm font-baloo pointer-events-none z-20">
                        <span>للتبني</span>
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

export function attachAdoptionEvents(): void {
  // Dismiss Meow Advice Message
  const dismissBtn = document.getElementById('dismiss-adoption-advice-btn');
  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      state.dismissAdvice();
      const banner = document.getElementById('meow-adoption-advice-banner');
      if (banner) banner.remove();
    });
  }

  // Adoption Type Filter Buttons (with smooth indicator glide across re-renders)
  const switcher = document.getElementById('adoption-type-switcher');
  const pill = document.getElementById('adoption-type-pill');
  const typeButtons = document.querySelectorAll<HTMLButtonElement>('.adopt-type-btn');
  const syncAdoptionPill = (animateFromPrevious: boolean) => {
    if (!switcher || !pill) return;
    const activeType = state.getAdoptionFilters().adoptionType || 'all';
    const activeBtn = switcher.querySelector<HTMLButtonElement>(
      `.adopt-type-btn[data-adopt-type="${activeType}"]`
    );
    if (!activeBtn || activeBtn.offsetWidth <= 0) return;

    const prevLeft = switcher.dataset.prevPillLeft;
    const prevWidth = switcher.dataset.prevPillWidth;
    const targetLeft = `${activeBtn.offsetLeft}px`;
    const targetWidth = `${activeBtn.offsetWidth}px`;

    pill.style.top = `${activeBtn.offsetTop}px`;
    pill.style.height = `${activeBtn.offsetHeight}px`;

    if (animateFromPrevious && prevLeft && prevWidth) {
      pill.style.transition = 'none';
      pill.style.left = prevLeft;
      pill.style.width = prevWidth;
      pill.style.opacity = '1';
      void pill.offsetWidth;
      pill.style.transition = '';
      pill.style.left = targetLeft;
      pill.style.width = targetWidth;
    } else {
      pill.style.left = targetLeft;
      pill.style.width = targetWidth;
      pill.style.opacity = '1';
    }
    activeBtn.classList.remove('bg-brand-orange');
    activeBtn.classList.add('bg-transparent');
  };

  if (switcher) {
    const canUseStorage = state.canPersistLocalStorage() && typeof sessionStorage !== 'undefined';
    const storedPill = canUseStorage ? sessionStorage.getItem('meow_adopt_pill_prev') : null;
    const hadPrev = Boolean(storedPill);
    if (hadPrev && storedPill) {
      try {
        const parsed = JSON.parse(storedPill);
        if (parsed.left && parsed.width) {
          switcher.dataset.prevPillLeft = parsed.left;
          switcher.dataset.prevPillWidth = parsed.width;
        }
      } catch {
        // Ignore storage error
      }
      sessionStorage.removeItem('meow_adopt_pill_prev');
    }
    syncAdoptionPill(hadPrev);
  }

  typeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const type = btn.getAttribute('data-adopt-type') as any;
      if (switcher && state.canPersistLocalStorage() && typeof sessionStorage !== 'undefined') {
        const currentType = state.getAdoptionFilters().adoptionType || 'all';
        const currentBtn = switcher.querySelector<HTMLButtonElement>(
          `.adopt-type-btn[data-adopt-type="${currentType}"]`
        );
        if (currentBtn && currentBtn.offsetWidth > 0) {
          try {
            sessionStorage.setItem(
              'meow_adopt_pill_prev',
              JSON.stringify({
                left: `${currentBtn.offsetLeft}px`,
                width: `${currentBtn.offsetWidth}px`,
              })
            );
          } catch {
            // Ignore storage error
          }
        }
      }
      state.applyAdoptionFiltersWithLoading({ adoptionType: type }, 'بنحدّث حالات التبني...');
    });
  });

  // Retry initial workspace load on error
  const retryAdoptionBtn = document.getElementById('retry-adoption-load-btn');
  if (retryAdoptionBtn) {
    retryAdoptionBtn.addEventListener('click', () => {
      void state.retryWorkspaceHydration();
    });
  }

  // Search Input (preserves input focus & cursor across re-render)
  const searchInput = document.getElementById('adoption-search-input') as HTMLInputElement;
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      const inputEl = e.target as HTMLInputElement;
      const val = inputEl.value;
      const caret = inputEl.selectionStart ?? val.length;
      state.setAdoptionFilters({ breed: val });
      const restored = document.getElementById('adoption-search-input') as HTMLInputElement | null;
      if (restored) {
        restored.focus();
        try {
          restored.setSelectionRange(caret, caret);
        } catch {
          // Ignore selection errors on unsupported input types
        }
      }
    });
  }

  // Sort By
  const sortBySelect = document.getElementById('adoption-sort-by') as HTMLSelectElement;
  if (sortBySelect) {
    sortBySelect.addEventListener('change', (e) => {
      state.setAdoptionFilters({ sortBy: (e.target as HTMLSelectElement).value as any });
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

  // View Details (clicks on card) - Scoped strictly to grid/list container
  const detailTriggers = gridScope
    ? gridScope.querySelectorAll<HTMLElement>('[data-pet-detail-id]')
    : [];
  detailTriggers.forEach((trigger) => {
    trigger.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.toggle-save-pet-btn, .meow-more-menu-container')) {
        return;
      }
      const petId = trigger.getAttribute('data-pet-detail-id');
      const pet = state.getFilteredAdoptionPets().find((p) => p.id === petId);
      if (pet) {
        state.setSelectedPetForDetail(pet);
      }
    });
  });

  // Send Request
  const sendRequestBtns = document.querySelectorAll<HTMLButtonElement>('.send-adoption-request-btn');
  sendRequestBtns.forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const petId = btn.getAttribute('data-pet-request-id');
      const pet = state.getFilteredAdoptionPets().find((p) => p.id === petId);
      if (pet) {
        state.setSelectedPetForRequest(pet);
      }
    });
  });

  attachPullToRefresh(document.getElementById('adoption-view-root'), {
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
      await state.refreshFeed('adoption');
      showMobileToast('تم التحديث', 'success', 1500);
    },
  });
}
