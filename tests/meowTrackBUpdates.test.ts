import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation, Pet } from '../src/types.ts';
import type { DbProfileRow, DbUserPrivateDetailsRow } from '../src/services/supabaseMappers.ts';

function makePet(overrides: Partial<Pet> = {}): Pet {
  return {
    id: overrides.id || 'pet-' + Math.random().toString(36).slice(2, 8),
    name: overrides.name || 'بسبوس',
    species: overrides.species || 'cat',
    breed: overrides.breed || 'شيرازي',
    ageYears: overrides.ageYears ?? 2,
    ageMonths: overrides.ageMonths ?? 0,
    color: overrides.color || 'أبيض',
    gender: overrides.gender || 'male',
    photos: overrides.photos ?? ['https://example.com/cat-1.jpg'],
    area: overrides.area || 'المعادي',
    city: overrides.city || 'القاهرة',
    governorate: overrides.governorate || 'القاهرة',
    distanceKm: overrides.distanceKm ?? 3,
    healthStatus: 'ممتازة',
    vaccinationStatus: 'fully_vaccinated',
    personality: ['هادئ'],
    healthNotes: '',
    status: overrides.status || 'mating',
    ownerId: overrides.ownerId || 'owner-other',
    ownerName: overrides.ownerName || 'محمد',
    ownerAvatar: '',
    ownerPrivacy: overrides.ownerPrivacy || 'private',
    createdAt: overrides.createdAt || '2026-12-01',
    ...overrides,
  };
}

describe('Meow Track B Updates (Optional group photo, own listings + الكل, smart cache, gender order, logo haptics)', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    document.body.innerHTML = '';
    delete document.documentElement.dataset.meowInteractionsReady;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('1. Collective group photo is optional and group adoption succeeds with 1 total photo while keeping limits/validations', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderGroupAdoptionModal }, { validateUploadedFile }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/modals/GroupAdoptionModal.ts'),
      import('../src/utils/sanitize.ts'),
    ]);

    const pet1 = state.savePet({
      id: 'grp-p1',
      name: 'لوزة',
      species: 'cat',
      breed: 'شيرازي',
      gender: 'female',
      ageYears: 1,
      ageMonths: 2,
      color: 'أبيض',
      photos: ['https://example.com/p1.jpg'],
      status: 'adoption',
    });
    const pet2 = state.savePet({
      id: 'grp-p2',
      name: 'بندق',
      species: 'cat',
      breed: 'بلدي',
      gender: 'male',
      ageYears: 1,
      ageMonths: 0,
      color: 'مشمشي',
      photos: [],
      status: 'adoption',
    });

    state.openGroupAdoptionEditor([pet1.id, pet2.id], 'group_only');
    document.body.innerHTML = renderGroupAdoptionModal();

    const saveBtn = document.getElementById('save-group-adoption-btn') as HTMLButtonElement | null;
    expect(saveBtn).not.toBeNull();
    expect(saveBtn!.disabled).toBe(false);
    expect(document.body.textContent).toContain('الحد الأدنى: صورة واحدة');

    // Succeeds with ONLY 1 available photo & 0 shared collective photos
    const savedSingle = state.saveGroupAdoptionListing({
      orderedPetIds: [pet1.id, pet2.id],
      memberPhotosByPetId: {
        [pet1.id]: ['https://example.com/p1.jpg'],
        [pet2.id]: [],
      },
      sharedGroupPhotos: [],
      mustAdoptTogether: true,
      adoptionReason: 'متربيين سوا',
      publishMode: 'group_only',
    });
    expect(savedSingle).toBe(true);
    const groupListing = state.getUserGroupAdoptionListing();
    expect(groupListing).not.toBeNull();
    expect(groupListing!.photos).toEqual(['https://example.com/p1.jpg']);
    expect(groupListing!.sharedGroupPhotos).toEqual([]);

    // Rejects 0 total photos or > 10 total photos
    expect(
      state.saveGroupAdoptionListing({
        orderedPetIds: [pet1.id, pet2.id],
        memberPhotosByPetId: { [pet1.id]: [], [pet2.id]: [] },
        sharedGroupPhotos: [],
        mustAdoptTogether: true,
        adoptionReason: '',
      })
    ).toBe(false);

    expect(
      state.saveGroupAdoptionListing({
        orderedPetIds: [pet1.id, pet2.id],
        memberPhotosByPetId: {
          [pet1.id]: Array.from({ length: 6 }, (_, i) => `https://example.com/a${i}.jpg`),
          [pet2.id]: Array.from({ length: 5 }, (_, i) => `https://example.com/b${i}.jpg`),
        },
        sharedGroupPhotos: [],
        mustAdoptTogether: true,
        adoptionReason: '',
      })
    ).toBe(false);

    // Remaining file validation rules stay enforced
    const badFile = new File(['hello'], 'bad.exe', { type: 'application/x-msdownload' });
    expect(validateUploadedFile(badFile, 'image').valid).toBe(false);
  });

  it('2. User own listings appear in Mating and Adoption alongside other users, and Header renames الكل -> حيوانك', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderHeader, attachHeaderEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/components/Header.ts'),
    ]);

    state.setOwnerDetailsCompleted('أحمد', 'القاهرة', '01012345678', 'male', 'القاهرة');
    state.setOnboardingStep('completed');

    const myMatingCat = state.savePet({
      id: 'my-mating-1',
      name: 'مشمش الخاص بي',
      species: 'cat',
      breed: 'شيرازي',
      gender: 'male',
      status: 'mating',
      photos: ['https://example.com/my-cat.jpg'],
    });
    const myAdoptionDog = state.savePet({
      id: 'my-adopt-1',
      name: 'روكي الخاص بي',
      species: 'dog',
      breed: 'جولدن ريتريفر',
      gender: 'male',
      status: 'adoption',
      photos: ['https://example.com/my-dog.jpg'],
    });

    const otherMatingCat = makePet({
      id: 'other-mating-1',
      ownerId: 'other-user-1',
      name: 'سندريلا',
      species: 'cat',
      gender: 'female',
      status: 'mating',
    });
    const otherAdoptionDog = makePet({
      id: 'other-adopt-1',
      ownerId: 'other-user-2',
      name: 'ماكس',
      species: 'dog',
      gender: 'male',
      status: 'adoption',
      adoptionType: 'individual',
    });

    const internalState = state as unknown as { matingPets: Pet[]; adoptionPets: Pet[] };
    internalState.matingPets = [myMatingCat, otherMatingCat];
    internalState.adoptionPets = [myAdoptionDog, otherAdoptionDog];

    // Own mating pet + other users' mating pets appear without duplicates
    const matingIds = state.getFilteredMatingPets().map((p) => p.id);
    expect(matingIds).toContain(myMatingCat.id);
    expect(matingIds).toContain('other-mating-1');
    expect(matingIds.filter((id) => id === myMatingCat.id)).toHaveLength(1);

    // Own adoption pet + other users' adoption pets appear without duplicates
    const adoptionIds = state.getFilteredAdoptionPets().map((p) => p.id);
    expect(adoptionIds).toContain(myAdoptionDog.id);
    expect(adoptionIds).toContain('other-adopt-1');
    expect(adoptionIds.filter((id) => id === myAdoptionDog.id)).toHaveLength(1);

    // Header button shows "الكل" with data-species-tab="all" and resets all active filters inside current section
    state.setCurrentTab('mating');
    state.setMatingFilters({ species: 'cat', gender: 'female', breed: 'شيرازي', minAgeYears: 1 });
    document.body.innerHTML = renderHeader();
    attachHeaderEvents();

    const allBtn = document.querySelector<HTMLButtonElement>('[data-species-tab="all"]');
    expect(allBtn).not.toBeNull();
    expect(allBtn!.textContent?.trim()).toBe('الكل');

    allBtn!.click();
    expect(state.getMatingFilters().species).toBe('all');
    expect(state.getMatingFilters().gender).toBe('all');
    expect(state.getMatingFilters().breed).toBe('');
    expect(state.getMatingFilters().minAgeYears).toBeUndefined();
    expect(state.getFilteredMatingPets().map((p) => p.id)).toEqual(
      expect.arrayContaining([myMatingCat.id, 'other-mating-1'])
    );
  });

  it('3. Smart local caching enforces TTL, LRU eviction, zero private chat transcripts, and Save-Data-aware background preload', async () => {
    vi.useFakeTimers();

    const cacheSvc = await import('../src/services/localCacheService.ts');
    cacheSvc.resetPreloadSessionStateForTests();

    const secretText = 'رسالة سرية جداً لا يجب حفظها على الهاتف';
    const sampleConv: Conversation = {
      id: 'conv-sec-1',
      requestId: 'req-sec-1',
      otherUserId: 'u2',
      otherUserName: 'ندى',
      otherUserAvatar: '',
      petId: 'pet-1',
      petName: 'بندق',
      petPhoto: '',
      petType: 'mating',
      lastMessage: secretText,
      lastMessageTime: '12:00',
      unreadCount: 0,
      ownerPrivacy: 'private',
      messages: [
        {
          id: 'm1',
          conversationId: 'conv-sec-1',
          senderId: 'u2',
          senderName: 'ندى',
          text: secretText,
          type: 'text',
          timestamp: '12:00',
          createdAtMs: 1000,
          isFromUser: false,
          status: 'read',
        },
      ],
    };

    const makeSnapshot = (userId: string, now: number) => ({
      version: 1 as const,
      savedAt: now,
      userId,
      bundle: {
        exists: true,
        profile: {
          id: userId,
          name: 'مستخدم ' + userId,
          email: 'private@example.com',
          phone: '01099998888',
          city: 'القاهرة',
          governorate: 'القاهرة',
          gender: 'male' as const,
          avatar: '',
          privacyMode: 'private' as const,
          showPhoneOnlyAfterApproval: false,
          showPhoneInProfile: false,
          notificationsEnabled: true,
        },
        role: 'user' as const,
        onboardingDone: true,
        adviceDismissed: false,
        isDeleted: false,
        // Intentionally malformed row: the cache must never persist raw profile fields.
        rawProfile: { secret_field: 'do-not-store' } as unknown as DbProfileRow,
        rawPrivateDetails: { phone_secret: '01099998888' } as unknown as DbUserPrivateDetailsRow,
      },
      user: {
        id: userId,
        name: 'مستخدم ' + userId,
        email: 'private@example.com',
        phone: '01099998888',
        city: 'القاهرة',
        governorate: 'القاهرة',
        gender: 'male' as const,
        avatar: '',
        privacyMode: 'private' as const,
        showPhoneOnlyAfterApproval: false,
        showPhoneInProfile: false,
        notificationsEnabled: true,
      },
      userPets: [],
      userGroupAdoptionListing: null,
      matingPets: [makePet({ id: 'p-cache-1', photos: ['https://example.com/a.jpg'] })],
      adoptionPets: [],
      savedPetIds: [],
      contactRequests: [],
      conversations: [sampleConv],
      notifications: [],
      healthRecords: [],
      blockedUsers: [],
      reports: [{ id: 'rep-x', details: 'بلاغ سري' }],
      customStickers: [],
    });

    const t0 = 1_700_000_000_000;
    const saved = cacheSvc.saveUserOfflineSnapshot(makeSnapshot('u-1', t0), {
      storage: localStorage,
      now: t0,
      ttlMs: 10_000,
      maxUsers: 2,
    });
    expect(saved.saved).toBe(true);

    // Raw localStorage MUST NOT contain private chat message bodies or raw emails/phones
    const rawStored = localStorage.getItem(`${cacheSvc.OFFLINE_CACHE_KEY_PREFIX}u-1`) || '';
    expect(rawStored).not.toContain(secretText);
    expect(rawStored).not.toContain('private@example.com');
    expect(rawStored).not.toContain('01099998888');
    expect(rawStored).not.toContain('بلاغ سري');

    // Fresh read works within TTL, expired read clears entry automatically
    expect(cacheSvc.readUserOfflineSnapshot('u-1', { storage: localStorage, now: t0 + 5_000, ttlMs: 10_000 })).not.toBeNull();
    expect(cacheSvc.readUserOfflineSnapshot('u-1', { storage: localStorage, now: t0 + 15_000, ttlMs: 10_000 })).toBeNull();
    expect(localStorage.getItem(`${cacheSvc.OFFLINE_CACHE_KEY_PREFIX}u-1`)).toBeNull();

    // LRU cap evicts oldest user when saving > maxUsers
    cacheSvc.saveUserOfflineSnapshot(makeSnapshot('u-a', t0), { storage: localStorage, now: t0, maxUsers: 2 });
    cacheSvc.saveUserOfflineSnapshot(makeSnapshot('u-b', t0 + 100), { storage: localStorage, now: t0 + 100, maxUsers: 2 });
    cacheSvc.saveUserOfflineSnapshot(makeSnapshot('u-c', t0 + 200), { storage: localStorage, now: t0 + 200, maxUsers: 2 });
    expect(localStorage.getItem(`${cacheSvc.OFFLINE_CACHE_KEY_PREFIX}u-a`)).toBeNull();
    expect(localStorage.getItem(`${cacheSvc.OFFLINE_CACHE_KEY_PREFIX}u-c`)).not.toBeNull();

    // Background image preload respects Save-Data and skips data: URLs
    const fetchSpy = vi.fn(async (_input: string) => new Response('', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
    Object.defineProperty(window.navigator, 'connection', {
      configurable: true,
      value: { saveData: true },
    });

    cacheSvc.scheduleDiscoveryAssetPreload([
      makePet({ id: 'p-pre-1', photos: ['https://cdn.example.com/1.jpg'] }),
    ]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchSpy).not.toHaveBeenCalled();

    Object.defineProperty(window.navigator, 'connection', {
      configurable: true,
      value: { saveData: false, effectiveType: '4g' },
    });
    cacheSvc.scheduleDiscoveryAssetPreload([
      makePet({ id: 'p-pre-data', photos: ['data:image/png;base64,AAA'] }),
      makePet({ id: 'p-pre-2', photos: ['https://cdn.example.com/2.jpg'] }),
    ]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe('https://cdn.example.com/2.jpg');
  });

  it('4. Gender field appears directly below Species in FilterModal, AddPetModal, and OnboardingView pet details', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderFilterModal }, { renderAddPetModal }, { renderOnboardingView }] =
      await Promise.all([
        import('../src/state.ts'),
        import('../src/ui/modals/FilterModal.ts'),
        import('../src/ui/modals/AddPetModal.ts'),
        import('../src/ui/views/OnboardingView.ts'),
      ]);

    // A) FilterModal: عايز إيه؟ -> الجنس -> اللون -> السلالة
    state.setFilterModalOpen(true);
    const filterHtml = renderFilterModal();
    const fSpeciesIdx = filterHtml.indexOf('عايز إيه؟');
    const fGenderIdx = filterHtml.indexOf('>الجنس<');
    const fColorIdx = filterHtml.indexOf('for="filter-color-input"');
    expect(fSpeciesIdx).toBeGreaterThan(-1);
    expect(fGenderIdx).toBeGreaterThan(fSpeciesIdx);
    expect(fColorIdx).toBeGreaterThan(fGenderIdx);

    // B) AddPetModal: عندك ايه -> الجنس -> صور للمياو
    const addHtml = renderAddPetModal(null);
    const aSpeciesIdx = addHtml.indexOf('عندك ايه');
    const aGenderIdx = addHtml.indexOf('id="modal-pet-gender-group"');
    const aPhotosIdx = addHtml.indexOf('id="modal-pet-photos-group"');
    expect(aSpeciesIdx).toBeGreaterThan(-1);
    expect(aGenderIdx).toBeGreaterThan(aSpeciesIdx);
    expect(aPhotosIdx).toBeGreaterThan(aGenderIdx);

    // C) OnboardingView pet_details: عندك ايه -> الجنس -> صور للمياو
    state.setTermsAccepted(true, true);
    state.setOwnerDetailsCompleted('أحمد', 'القاهرة', '01012345678', 'male', 'القاهرة');
    state.setOnboardingStep('pet_details');
    const onboardHtml = renderOnboardingView();
    const oSpeciesIdx = onboardHtml.indexOf('عندك ايه');
    const oGenderIdx = onboardHtml.indexOf('id="pet-gender-group"');
    const oPhotosIdx = onboardHtml.indexOf('id="pet-photos-group"');
    expect(oSpeciesIdx).toBeGreaterThan(-1);
    expect(oGenderIdx).toBeGreaterThan(oSpeciesIdx);
    expect(oPhotosIdx).toBeGreaterThan(oGenderIdx);
  });

  it('5. Tapping logo triggers meow audio and non-stacking subtle vibration, with Android VIBRATE permission declared', async () => {
    vi.useFakeTimers();

    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockImplementation(async () => undefined);
    const vibrateMock = vi.fn(() => true);
    Object.defineProperty(window.navigator, 'vibrate', {
      configurable: true,
      value: vibrateMock,
    });

    const { setupGlobalInteractions } = await import('../src/utils/globalInteractions.ts');
    setupGlobalInteractions();

    const logoBtn = document.createElement('div');
    logoBtn.setAttribute('data-meow-logo', 'true');
    logoBtn.innerHTML = '<img src="/assets/meow-logo.png" alt="Meow" />';
    document.body.appendChild(logoBtn);

    // First tap triggers meow audio + single clear haptic pulse
    logoBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(vibrateMock).toHaveBeenCalledTimes(1);
    expect(vibrateMock).toHaveBeenCalledWith(35);

    // Rapid repeated taps within cooldown do NOT stack audio or vibration
    await vi.advanceTimersByTimeAsync(200);
    logoBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    logoBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(vibrateMock).toHaveBeenCalledTimes(1);

    // After cooldown expires, another tap triggers sound & vibration again
    await vi.advanceTimersByTimeAsync(700);
    logoBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(vibrateMock).toHaveBeenCalledTimes(2);

    // Verify AndroidManifest.xml declares VIBRATE permission
    const manifestPath = resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml');
    const manifest = readFileSync(manifestPath, 'utf8');
    expect(manifest).toContain('android.permission.VIBRATE');
  });
});
