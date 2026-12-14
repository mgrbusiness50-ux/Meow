import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pet } from '../src/types.ts';

const flushMicrotasks = async (rounds = 8) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

function makePet(overrides: Partial<Pet> = {}): Pet {
  return {
    id: overrides.id ?? 'pet-five-1',
    ownerId: overrides.ownerId ?? 'owner-five-1',
    ownerName: overrides.ownerName ?? 'ليلى محمود',
    ownerAvatar: overrides.ownerAvatar ?? '',
    ownerPrivacy: overrides.ownerPrivacy ?? 'private',
    ownerShowPhone: overrides.ownerShowPhone ?? false,
    name: overrides.name ?? 'لوزة',
    species: overrides.species ?? 'cat',
    breed: overrides.breed ?? 'شيرازي',
    ageYears: overrides.ageYears ?? 1,
    ageMonths: overrides.ageMonths ?? 6,
    gender: overrides.gender ?? 'female',
    status: overrides.status ?? 'mating',
    photos: overrides.photos ?? [
      'https://example.com/a1.jpg',
      'https://example.com/a2.jpg',
      'https://example.com/a3.jpg',
    ],
    vaccinationStatus: overrides.vaccinationStatus ?? 'fully_vaccinated',
    personality: overrides.personality ?? ['ودود'],
    governorate: overrides.governorate ?? 'القاهرة',
    city: overrides.city ?? 'مدينة نصر',
    color: overrides.color ?? 'أبيض',
    area: overrides.area ?? 'مدينة نصر',
    distanceKm: overrides.distanceKm ?? 3,
    healthStatus: overrides.healthStatus ?? 'ممتازة',
    healthNotes: overrides.healthNotes ?? '',
    createdAt: overrides.createdAt ?? '2026-10-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeTouchEvent(
  type: 'touchstart' | 'touchmove' | 'touchend',
  clientX: number,
  clientY: number
): Event {
  const evt = new Event(type, { bubbles: true, cancelable: true }) as unknown as {
    touches: Array<{ clientX: number; clientY: number }>;
  };
  evt.touches = type === 'touchend' ? [] : [{ clientX, clientY }];
  return evt as unknown as Event;
}

function makeMouseEvent(
  type: 'mousedown' | 'mousemove' | 'mouseup',
  clientX: number,
  clientY: number,
  button = 0
): MouseEvent {
  return new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    button,
  });
}

describe('Meow 5-Item Targeted Updates Suite', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
  });

  afterEach(() => {
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseAuthService.ts');
    vi.doUnmock('../src/services/supabaseDataService.ts');
    document.body.innerHTML = '';
  });

  it('1. Changes filter species label to "عايز إيه؟" in FilterModal while preserving AddPetModal label', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderFilterModal }, { renderAddPetModal }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/modals/FilterModal.ts'),
      import('../src/ui/modals/AddPetModal.ts'),
    ]);

    state.setFilterModalOpen(true);
    state.setCurrentTab('mating');
    const matingFilterHtml = renderFilterModal();
    expect(matingFilterHtml).toContain('عايز إيه؟');
    expect(matingFilterHtml).not.toContain('عندك ايه');

    state.setCurrentTab('adoption');
    const adoptionFilterHtml = renderFilterModal();
    expect(adoptionFilterHtml).toContain('عايز إيه؟');
    expect(adoptionFilterHtml).not.toContain('عندك ايه');

    const addPetHtml = renderAddPetModal(null);
    expect(addPetHtml).toContain('عندك ايه');
  });

  it('2. Eliminates excess blank space at bottom of PetDetailModal using sticky footer and no pb-32 spacer', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ renderPetDetailModal }] = await Promise.all([
      import('../src/ui/modals/PetDetailModal.ts'),
    ]);

    const pet = makePet();
    document.body.innerHTML = renderPetDetailModal(pet);

    const backdrop = document.getElementById('pet-detail-modal-backdrop')!;
    const footer = backdrop.querySelector('footer')!;
    const detailsBody = backdrop.querySelector('.rounded-t-\\[40px\\]')!;

    expect(backdrop.className).toContain('h-[100dvh]');
    expect(backdrop.className).toContain('flex-col');
    expect(backdrop.className).not.toContain('min-h-[100dvh]');
    expect(backdrop.innerHTML).not.toContain('pb-32');
    expect(detailsBody.className).toContain('pb-4');
    expect(detailsBody.className).toContain('flex-1');
    expect(footer.className).toContain('sticky');
    expect(footer.className).toContain('bottom-0');
    expect(footer.className).toContain('mt-auto');
    expect(footer.className).not.toContain('fixed bottom-0');
    expect(detailsBody.textContent).toContain(pet.ownerName);
  });

  it('3. Uses INSERT (not UPSERT) for saved_pets & blocked_users so 42501 RLS UPDATE errors never trigger permission toasts', async () => {
    const savedInsertCalls: unknown[] = [];
    const savedUpsertCalls: unknown[] = [];
    const blockedInsertCalls: unknown[] = [];
    const blockedUpsertCalls: unknown[] = [];

    let nextInsertError: { code?: string; message?: string } | null = null;

    const mockClient = {
      from: (table: string) => {
        if (table === 'saved_pets') {
          return {
            insert: async (payload: unknown) => {
              savedInsertCalls.push(payload);
              return { error: nextInsertError };
            },
            upsert: async (payload: unknown) => {
              savedUpsertCalls.push(payload);
              return { error: { code: '42501', message: 'permission denied' } };
            },
            delete: () => ({
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            }),
          };
        }
        if (table === 'blocked_users') {
          return {
            insert: async (payload: unknown) => {
              blockedInsertCalls.push(payload);
              return { error: nextInsertError };
            },
            upsert: async (payload: unknown) => {
              blockedUpsertCalls.push(payload);
              return { error: { code: '42501', message: 'permission denied' } };
            },
            delete: () => ({
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            }),
          };
        }
        return {};
      },
    };

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockClient,
    }));

    const { toggleSavedPetInSupabase, syncBlockInSupabase } = await import(
      '../src/services/supabaseDataService.ts'
    );

    const userId = '11111111-1111-4111-8111-111111111111';
    const petId = '22222222-2222-4222-8222-222222222222';
    const blockedId = '33333333-3333-4333-8333-333333333333';

    const saveRes = await toggleSavedPetInSupabase(userId, petId, true);
    expect(saveRes).toEqual({ success: true });
    expect(savedInsertCalls).toHaveLength(1);
    expect(savedUpsertCalls).toHaveLength(0);

    // Duplicate key (already saved) resolves cleanly without error
    nextInsertError = { code: '23505', message: 'duplicate key value violates unique constraint' };
    const dupSaveRes = await toggleSavedPetInSupabase(userId, petId, true);
    expect(dupSaveRes).toEqual({ success: true });

    // Real 42501 error is still reported honestly (not masked)
    nextInsertError = { code: '42501', message: 'new row violates row-level security policy' };
    const realRlsErr = await toggleSavedPetInSupabase(userId, petId, true);
    expect(realRlsErr.success).toBe(false);
    expect(realRlsErr.errorMessage).toBe('لا تمتلك صلاحية لتنفيذ هذه العملية.');

    // Block sync also uses INSERT (never UPSERT) and ignores 23505 duplicates
    nextInsertError = null;
    await syncBlockInSupabase(
      userId,
      { userId: blockedId, userName: 'أحمد', blockedAt: new Date().toISOString() },
      false
    );
    expect(blockedInsertCalls).toHaveLength(1);
    expect(blockedUpsertCalls).toHaveLength(0);

    nextInsertError = { code: '23505', message: 'duplicate key value' };
    await expect(
      syncBlockInSupabase(
        userId,
        { userId: blockedId, userName: 'أحمد', blockedAt: new Date().toISOString() },
        false
      )
    ).resolves.toBeUndefined();
  });

  it('4. Smoothly handles touch swipe, mouse drag, flick velocity, vertical scroll tolerance, bounds, and member carousels in PetDetailModal', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const { renderPetDetailModal, attachPetDetailModalEvents } = await import(
      '../src/ui/modals/PetDetailModal.ts'
    );

    const groupPet = makePet({
      id: 'group-swipe-pet',
      status: 'adoption',
      adoptionType: 'group',
      groupCount: 2,
      photos: ['https://example.com/group-cover.jpg'],
      sharedGroupPhotos: ['https://example.com/group-cover.jpg'],
      groupMembers: [
        {
          petId: 'member-1',
          name: 'توفي',
          species: 'cat',
          breed: 'شيرازي',
          ageYears: 0,
          ageMonths: 4,
          color: 'أبيض',
          gender: 'male',
          healthNotes: '',
          vaccinationStatus: 'fully_vaccinated',
          personality: ['مرح'],
          individualPhotos: ['https://example.com/m1-a.jpg', 'https://example.com/m1-b.jpg'],
        },
        {
          petId: 'member-2',
          name: 'بندق',
          species: 'cat',
          breed: 'بلدي',
          ageYears: 1,
          ageMonths: 2,
          color: 'بني',
          gender: 'female',
          healthNotes: '',
          vaccinationStatus: 'fully_vaccinated',
          personality: ['هادئ'],
          individualPhotos: ['https://example.com/m2-a.jpg'],
        },
      ],
    });

    document.body.innerHTML = renderPetDetailModal(groupPet);
    attachPetDetailModalEvents(groupPet);

    const viewport = document.getElementById('pet-gallery-viewport')!;
    const track = document.getElementById('pet-gallery-track') as HTMLElement;
    const counter = document.getElementById('pet-gallery-counter')!;
    const caption = document.getElementById('pet-gallery-caption')!;
    Object.defineProperty(viewport, 'clientWidth', { value: 360, configurable: true });

    // Boundary clamp: swiping right at index 0 stays at 0
    viewport.dispatchEvent(makeTouchEvent('touchstart', 100, 120));
    viewport.dispatchEvent(makeTouchEvent('touchmove', 220, 120));
    viewport.dispatchEvent(makeTouchEvent('touchend', 220, 120));
    expect(counter.textContent?.trim()).toBe('1 / 3');
    expect(track.style.transform).toContain('translate3d(0%');

    // Vertical scroll gesture must NOT switch slide
    viewport.dispatchEvent(makeTouchEvent('touchstart', 150, 100));
    viewport.dispatchEvent(makeTouchEvent('touchmove', 142, 210));
    viewport.dispatchEvent(makeTouchEvent('touchend', 142, 210));
    expect(counter.textContent?.trim()).toBe('1 / 3');

    // Horizontal swipe left moves 0 -> 1 and updates counter + caption
    viewport.dispatchEvent(makeTouchEvent('touchstart', 260, 120));
    viewport.dispatchEvent(makeTouchEvent('touchmove', 150, 122));
    viewport.dispatchEvent(makeTouchEvent('touchend', 150, 122));
    expect(counter.textContent?.trim()).toBe('2 / 3');
    expect(track.style.transform).toContain('translate3d(-100%');
    expect(caption.textContent).toContain('توفي');

    // Mouse drag left moves 1 -> 2
    viewport.dispatchEvent(makeMouseEvent('mousedown', 260, 120));
    document.dispatchEvent(makeMouseEvent('mousemove', 140, 122));
    document.dispatchEvent(makeMouseEvent('mouseup', 140, 122));
    expect(counter.textContent?.trim()).toBe('3 / 3');
    expect(track.style.transform).toContain('translate3d(-200%');

    // Mouse drag right returns 2 -> 1
    viewport.dispatchEvent(makeMouseEvent('mousedown', 120, 120));
    document.dispatchEvent(makeMouseEvent('mousemove', 250, 120));
    document.dispatchEvent(makeMouseEvent('mouseup', 250, 120));
    expect(counter.textContent?.trim()).toBe('2 / 3');

    // Per-member carousel in "الكل" view also swipes smoothly
    const memberViewport = document.querySelector<HTMLElement>('[data-member-gallery="member-1"]')!;
    const memberTrack = document.querySelector<HTMLElement>('[data-member-track="member-1"]')!;
    const memberCounter = document.querySelector<HTMLElement>('[data-member-counter="member-1"]')!;
    Object.defineProperty(memberViewport, 'clientWidth', { value: 300, configurable: true });

    memberViewport.dispatchEvent(makeTouchEvent('touchstart', 240, 200));
    memberViewport.dispatchEvent(makeTouchEvent('touchmove', 140, 200));
    memberViewport.dispatchEvent(makeTouchEvent('touchend', 140, 200));
    expect(memberCounter.textContent?.trim()).toBe('2 / 2');
    expect(memberTrack.style.transform).toContain('translate3d(-100%');

    memberViewport.dispatchEvent(makeTouchEvent('touchstart', 100, 200));
    memberViewport.dispatchEvent(makeTouchEvent('touchmove', 200, 200));
    memberViewport.dispatchEvent(makeTouchEvent('touchend', 200, 200));
    expect(memberCounter.textContent?.trim()).toBe('1 / 2');
    expect(memberTrack.style.transform).toContain('translate3d(0%');
  });

  it('5. Replaces Age inputs with validated Min-Max ("من" / "إلى") range across UI and Mating/Adoption filtering', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [
      { state },
      { renderFilterModal, attachFilterModalEvents },
      { validateAgeRange, petMatchesAgeRange },
    ] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/modals/FilterModal.ts'),
      import('../src/utils/ageRange.ts'),
    ]);

    expect(validateAgeRange(5, 2).valid).toBe(false);
    expect(validateAgeRange(1, 3).valid).toBe(true);
    expect(validateAgeRange(0, 0).valid).toBe(true);

    // Seed mating & adoption pets across ages
    const kittenMating = makePet({ id: 'm-0y', status: 'mating', ageYears: 0, ageMonths: 5 });
    const youngMating = makePet({ id: 'm-1y', status: 'mating', ageYears: 1, ageMonths: 6 });
    const twoPlusMating = makePet({ id: 'm-2y', status: 'mating', ageYears: 2, ageMonths: 9 });
    const olderMating = makePet({ id: 'm-5y', status: 'mating', ageYears: 5, ageMonths: 0 });

    const kittenAdopt = makePet({ id: 'a-0y', status: 'adoption', ageYears: 0, ageMonths: 4 });
    const youngAdopt = makePet({ id: 'a-1y', status: 'adoption', ageYears: 1, ageMonths: 8 });
    const olderAdopt = makePet({ id: 'a-4y', status: 'adoption', ageYears: 4, ageMonths: 0 });
    const groupAdopt = makePet({
      id: 'a-group',
      status: 'adoption',
      adoptionType: 'group',
      ageYears: 6,
      ageMonths: 0,
      groupMembers: [
        {
          petId: 'gm-young',
          name: 'نونو',
          species: 'cat',
          breed: 'شيرازي',
          ageYears: 1,
          ageMonths: 3,
          color: 'أبيض',
          gender: 'female',
          healthNotes: '',
          vaccinationStatus: 'fully_vaccinated',
          personality: ['ودود'],
          individualPhotos: [],
        },
      ],
    });

    const internalState = state as unknown as {
      matingPets: Pet[];
      adoptionPets: Pet[];
    };
    internalState.matingPets = [kittenMating, youngMating, twoPlusMating, olderMating];
    internalState.adoptionPets = [kittenAdopt, youngAdopt, olderAdopt, groupAdopt];

    // Check FilterModal UI on Mating tab
    state.setCurrentTab('mating');
    state.setFilterModalOpen(true);
    document.body.innerHTML = renderFilterModal();
    attachFilterModalEvents();

    expect(document.getElementById('filter-age-years-input')).toBeNull();
    expect(document.getElementById('filter-age-months-input')).toBeNull();

    const minSelect = document.getElementById('filter-age-min-input') as HTMLSelectElement;
    const maxSelect = document.getElementById('filter-age-max-input') as HTMLSelectElement;
    const errorEl = document.getElementById('filter-age-range-error')!;
    const applyBtn = document.getElementById('apply-filter-btn') as HTMLButtonElement;

    expect(minSelect).not.toBeNull();
    expect(maxSelect).not.toBeNull();
    expect(minSelect.options[0].textContent).toBe('من');
    expect(minSelect.options[1].textContent).toBe('أقل من سنة');
    expect(maxSelect.options[0].textContent).toBe('إلى');

    // Invalid selection (min > max) blocks apply and displays inline error
    minSelect.value = '5';
    maxSelect.value = '2';
    minSelect.dispatchEvent(new Event('change'));
    expect(errorEl.classList.contains('hidden')).toBe(false);
    expect(errorEl.textContent).toContain('من');

    applyBtn.click();
    expect(state.getIsFilterModalOpen()).toBe(true);
    expect(state.getMatingFilters().minAgeYears).toBeUndefined();
    expect(state.getMatingFilters().maxAgeYears).toBeUndefined();

    // Valid selection (1 .. 2) applies & filters Mating pets accurately
    minSelect.value = '1';
    maxSelect.value = '2';
    minSelect.dispatchEvent(new Event('change'));
    expect(errorEl.classList.contains('hidden')).toBe(true);

    applyBtn.click();
    await flushMicrotasks();
    expect(state.getIsFilterModalOpen()).toBe(false);
    expect(state.getMatingFilters().minAgeYears).toBe(1);
    expect(state.getMatingFilters().maxAgeYears).toBe(2);

    const matingResults = state.getFilteredMatingPets().map((p) => p.id);
    expect(matingResults).toEqual(expect.arrayContaining(['m-1y', 'm-2y']));
    expect(matingResults).not.toContain('m-0y');
    expect(matingResults).not.toContain('m-5y');

    // Reset clears range
    state.setFilterModalOpen(true);
    document.body.innerHTML = renderFilterModal();
    attachFilterModalEvents();
    document.getElementById('reset-filter-btn')!.click();
    expect(state.getMatingFilters().minAgeYears).toBeUndefined();
    expect(state.getMatingFilters().maxAgeYears).toBeUndefined();

    // Recommended match ("مياو مناسب") populates a valid min/max range
    const userCat = makePet({ id: 'own-rec-cat', ownerId: 'self', ageYears: 2, ageMonths: 0, gender: 'male' });
    state.savePet(userCat);
    state.setFilterModalOpen(true);
    document.body.innerHTML = renderFilterModal();
    attachFilterModalEvents();
    document.getElementById('recommended-match-btn')!.click();
    const recMin = Number((document.getElementById('filter-age-min-input') as HTMLSelectElement).value);
    const recMax = Number((document.getElementById('filter-age-max-input') as HTMLSelectElement).value);
    expect(recMin).toBeLessThanOrEqual(recMax);
    expect(recMin).toBe(1);
    expect(recMax).toBe(3);

    // Adoption tab uses identical Min-Max range filter + supports group member matching & "أقل من سنة" (0..0)
    state.setCurrentTab('adoption');
    state.setFilterModalOpen(true);
    document.body.innerHTML = renderFilterModal();
    attachFilterModalEvents();

    const adoptMin = document.getElementById('filter-age-min-input') as HTMLSelectElement;
    const adoptMax = document.getElementById('filter-age-max-input') as HTMLSelectElement;
    adoptMin.value = '0';
    adoptMax.value = '0';
    adoptMin.dispatchEvent(new Event('change'));
    document.getElementById('apply-filter-btn')!.click();
    expect(state.getAdoptionFilters().minAgeYears).toBe(0);
    expect(state.getAdoptionFilters().maxAgeYears).toBe(0);
    expect(state.getFilteredAdoptionPets().map((p) => p.id)).toEqual(['a-0y']);

    // Range 1..2 in Adoption matches individual (1y 8m) AND group listing with member (1y 3m)
    state.setAdoptionFilters({ minAgeYears: 1, maxAgeYears: 2 });
    const adoptRangeIds = state.getFilteredAdoptionPets().map((p) => p.id);
    expect(adoptRangeIds).toEqual(expect.arrayContaining(['a-1y', 'a-group']));
    expect(adoptRangeIds).not.toContain('a-0y');
    expect(adoptRangeIds).not.toContain('a-4y');

    // Direct state guard prevents storing illogical min > max
    state.setAdoptionFilters({ minAgeYears: 7, maxAgeYears: 3 });
    expect(state.getAdoptionFilters().minAgeYears).toBe(1);
    expect(state.getAdoptionFilters().maxAgeYears).toBe(2);

    // Helper check for open upper/lower bounds
    expect(petMatchesAgeRange(olderAdopt, 3, undefined)).toBe(true);
    expect(petMatchesAgeRange(youngAdopt, 3, undefined)).toBe(false);
    expect(petMatchesAgeRange(kittenAdopt, undefined, 0)).toBe(true);
    expect(petMatchesAgeRange(youngAdopt, undefined, 0)).toBe(false);
  });
});
