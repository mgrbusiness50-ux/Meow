import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FoundationCatalogs } from '../src/services/foundationLookupService.ts';
import type { ChatMessage, GroupAdoptionMember, Pet } from '../src/types.ts';
import type {
  DbGroupAdoptionMemberRow,
  DbMessageAttachmentRow,
  DbMessageRow,
  DbPetPhotoRow,
  DbPetRow,
} from '../src/services/supabaseMappers.ts';

const NOW = '2026-12-20T00:00:00.000Z';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const PET_ID = '33333333-3333-4333-8333-333333333333';
const GROUP_ID = '44444444-4444-4444-8444-444444444444';
const MEMBER_PET_ID = '55555555-5555-4555-8555-555555555555';
const CONV_ID = '66666666-6666-4666-8666-666666666666';
const MSG_ID = '77777777-7777-4777-8777-777777777777';
const GOV_UUID = '88888888-8888-4888-8888-888888888888';

const SPECIES_CAT = 'aaaa0001-0000-4000-8000-000000000001';
const SPECIES_DOG = 'aaaa0001-0000-4000-8000-000000000002';
const BREED_SHIRAZI = 'bbbb0001-0000-4000-8000-000000000001';
const COLOR_WHITE = 'cccc0001-0000-4000-8000-000000000001';
const COLOR_GREY = 'cccc0001-0000-4000-8000-000000000002';
const TRAIT_CALM = 'dddd0001-0000-4000-8000-000000000001';
const TRAIT_PLAYFUL = 'dddd0001-0000-4000-8000-000000000002';
const HEALTH_EXCELLENT = 'eeee0001-0000-4000-8000-000000000001';
const HEALTH_VERY_GOOD = 'eeee0001-0000-4000-8000-000000000002';
const VAC_FULL = 'ffff0001-0000-4000-8000-000000000001';
const VAC_NONE = 'ffff0001-0000-4000-8000-000000000002';
const REASON_ABUSE = '99990001-0000-4000-8000-000000000001';
const REASON_SPAM = '99990001-0000-4000-8000-000000000002';
const REASON_OTHER = '99990001-0000-4000-8000-000000000003';

function createCatalogs(): FoundationCatalogs {
  return {
    species: [
      { id: SPECIES_CAT, code: 'cat', label_ar: 'قط', label_en: 'Cat', sort_order: 1, is_active: true, created_at: NOW, updated_at: NOW },
      { id: SPECIES_DOG, code: 'dog', label_ar: 'كلب', label_en: 'Dog', sort_order: 2, is_active: true, created_at: NOW, updated_at: NOW },
    ],
    breeds: [
      { id: BREED_SHIRAZI, species_id: SPECIES_CAT, code: 'shirazi', label_ar: 'شيرازي', label_en: 'Persian', sort_order: 1, is_active: true, created_at: NOW, updated_at: NOW },
    ],
    colors: [
      { id: COLOR_WHITE, code: 'white', label_ar: 'أبيض', label_en: 'White', match_keywords: ['أبيض', 'ابيض', 'كريمي'], sort_order: 1, is_active: true, created_at: NOW, updated_at: NOW },
      { id: COLOR_GREY, code: 'grey', label_ar: 'رمادي', label_en: 'Grey', match_keywords: ['رمادي', 'رصاصي'], sort_order: 2, is_active: true, created_at: NOW, updated_at: NOW },
    ],
    traits: [
      { id: TRAIT_CALM, code: 'calm', label_ar: 'هادي', sort_order: 1, is_active: true, created_at: NOW, updated_at: NOW },
      { id: TRAIT_PLAYFUL, code: 'playful', label_ar: 'لعوب', sort_order: 2, is_active: true, created_at: NOW, updated_at: NOW },
    ],
    healthStatuses: [
      { id: HEALTH_EXCELLENT, code: 'excellent', label_ar: 'ممتازة', compat_bonus: 10, sort_order: 1, is_active: true, created_at: NOW, updated_at: NOW },
      { id: HEALTH_VERY_GOOD, code: 'very_good', label_ar: 'جيدة جدًا', compat_bonus: 5, sort_order: 2, is_active: true, created_at: NOW, updated_at: NOW },
    ],
    vaccinationStatuses: [
      { id: VAC_FULL, code: 'fully_vaccinated', label_ar: 'مطعّم بالكامل', compat_bonus: 10, pair_compat_bonus: 10, sort_order: 1, is_active: true, created_at: NOW, updated_at: NOW },
      { id: VAC_NONE, code: 'not_vaccinated', label_ar: 'غير مطعّم', compat_bonus: 0, pair_compat_bonus: 0, sort_order: 2, is_active: true, created_at: NOW, updated_at: NOW },
    ],
    reportReasons: [
      { id: REASON_ABUSE, code: 'unsafe_animal_care', label_ar: 'إساءة معاملة أو عدم أمان للحيوان', applicable_targets: ['pet', 'content', 'user'], sort_order: 10, is_active: true, created_at: NOW, updated_at: NOW },
      { id: REASON_SPAM, code: 'spam_or_harassment', label_ar: 'إزعاج أو رسائل متكررة', applicable_targets: ['pet', 'chat', 'request', 'content', 'user', 'message'], sort_order: 20, is_active: true, created_at: NOW, updated_at: NOW },
      { id: REASON_OTHER, code: 'other', label_ar: 'سبب آخر', applicable_targets: ['pet', 'chat', 'request', 'content', 'user', 'message'], sort_order: 30, is_active: true, created_at: NOW, updated_at: NOW },
    ],
    supportCategories: [],
    sections: [],
    featureFlags: [],
    publicConfig: null,
  };
}

function makePet(overrides: Partial<Pet> = {}): Pet {
  return {
    id: PET_ID,
    name: 'لوزة',
    species: 'cat',
    breed: 'شيرازي',
    ageYears: 2,
    ageMonths: 5,
    color: 'أبيض كريمي',
    gender: 'female',
    photos: [
      'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/p1.jpg',
      'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/p2.jpg',
    ],
    area: 'المعادي',
    city: 'القاهرة',
    governorateId: GOV_UUID,
    cityId: 'non-uuid-slug',
    lat: 30.0444,
    lng: 31.2357,
    distanceKm: 0,
    healthStatus: 'ممتازة',
    vaccinationStatus: 'fully_vaccinated',
    personality: ['هادي', 'لعوب'],
    healthNotes: 'بصحة ممتازة',
    ownerPrivacy: overrides.ownerPrivacy ?? 'private',
    status: 'mating',
    ownerId: OWNER_ID,
    ownerName: 'أحمد',
    ownerAvatar: '',
    createdAt: '2026-12-01',
    ...overrides,
  };
}

describe('P6 – Normalized Data Adapter Completion', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('1. Round-trips pets, pet_photos, pet_traits, unlisted hybrid_breed, UUID-only geo FKs, and clamped bounds', async () => {
    const catalogs = createCatalogs();
    const {
      mapPetToDbPayload,
      mapDbPetToModel,
      buildPetPhotoInsertsForPet,
      extractPetPhotoStoragePath,
      isSafeHttpUrl,
    } = await import('../src/services/supabaseMappers.ts');

    // Listed breed + UUID-only geo + color keyword match
    const payload = mapPetToDbPayload(
      makePet({ ageYears: 99, ageMonths: 25, lat: 120, lng: -200 }),
      OWNER_ID,
      catalogs
    );
    expect(payload.species_id).toBe(SPECIES_CAT);
    expect(payload.breed_id).toBe(BREED_SHIRAZI);
    expect(payload.hybrid_breed).toBeNull();
    expect(payload.color_text).toBe('أبيض كريمي');
    expect(payload.color_family_id).toBe(COLOR_WHITE);
    expect(payload.health_status_id).toBe(HEALTH_EXCELLENT);
    expect(payload.vaccination_status_id).toBe(VAC_FULL);
    expect(payload.governorate_id).toBe(GOV_UUID);
    expect(payload.city_id).toBeNull();
    expect(payload.age_years).toBe(40);
    expect(payload.age_months).toBe(11);
    expect(payload.lat).toBeNull();
    expect(payload.lng).toBeNull();
    expect(payload.group_count).toBeNull();
    expect(payload.must_adopt_together).toBe(false);
    // Ensure legacy columns are absent from payload
    expect('species' in payload).toBe(false);
    expect('breed' in payload).toBe(false);
    expect('color' in payload).toBe(false);
    expect('photos' in payload).toBe(false);
    expect('personality' in payload).toBe(false);
    expect('health_status' in payload).toBe(false);
    expect('vaccination_status' in payload).toBe(false);

    // Unlisted free-text breed preserved inside hybrid_breed without data loss
    const hybridPayload = mapPetToDbPayload(
      makePet({ breed: 'هجين خاص نادر', status: 'adoption', adoptionType: 'group', groupCount: 3, mustAdoptTogether: true }),
      OWNER_ID,
      catalogs
    );
    expect(hybridPayload.breed_id).toBeNull();
    expect(hybridPayload.hybrid_breed).toBe('هجين خاص نادر');
    expect(hybridPayload.group_count).toBe(3);
    expect(hybridPayload.must_adopt_together).toBe(true);

    // Path extraction guards
    expect(
      extractPetPhotoStoragePath('https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/p1.jpg')
    ).toBe('u1/p1.jpg');
    expect(
      extractPetPhotoStoragePath('https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/sign/pet-photos/u1/p2.jpg?token=abc')
    ).toBe('u1/p2.jpg');
    expect(extractPetPhotoStoragePath('https://example.com/external.jpg')).toBeNull();
    expect(
      extractPetPhotoStoragePath('https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/../secret.jpg')
    ).toBeNull();
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:image/png;base64,AAAA')).toBe(false);

    // Photo inserts deduplicate URLs and set primary = index 0
    const photoInserts = buildPetPhotoInsertsForPet(
      PET_ID,
      makePet({
        photos: [
          'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/p1.jpg',
          'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/p1.jpg',
          'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/p2.jpg',
        ],
      })
    );
    expect(photoInserts).toHaveLength(2);
    expect(photoInserts[0].is_primary).toBe(true);
    expect(photoInserts[1].is_primary).toBe(false);
    expect(photoInserts[0].storage_path).toBe('u1/p1.jpg');

    // Round-trip back to UI model
    const dbRow: DbPetRow = {
      id: PET_ID,
      ...payload,
      deleted_at: null,
      created_at: '2026-12-01T12:00:00.000Z',
      updated_at: '2026-12-01T12:00:00.000Z',
    };
    const dbPhotos: DbPetPhotoRow[] = [
      {
        id: 'ph-2',
        pet_id: PET_ID,
        member_id: null,
        storage_bucket: 'pet-photos',
        storage_path: 'u1/p2.jpg',
        public_url: 'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/p2.jpg',
        kind: 'individual',
        label: '',
        sort_order: 1,
        is_primary: false,
        created_at: NOW,
      },
      {
        id: 'ph-1',
        pet_id: PET_ID,
        member_id: null,
        storage_bucket: 'pet-photos',
        storage_path: 'u1/p1.jpg',
        public_url: 'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/p1.jpg',
        kind: 'individual',
        label: '',
        sort_order: 0,
        is_primary: true,
        created_at: NOW,
      },
    ];
    const model = mapDbPetToModel(dbRow, {
      catalogs,
      photos: dbPhotos,
      traitIds: [TRAIT_CALM, TRAIT_PLAYFUL],
    });
    expect(model.species).toBe('cat');
    expect(model.breed).toBe('شيرازي');
    expect(model.color).toBe('أبيض كريمي');
    expect(model.healthStatus).toBe('ممتازة');
    expect(model.vaccinationStatus).toBe('fully_vaccinated');
    expect(model.personality).toEqual(['هادي', 'لعوب']);
    expect(model.photos[0]).toContain('/p1.jpg');
    expect(model.photos[1]).toContain('/p2.jpg');
  });

  it('2. upsertPetInSupabase diff-syncs pet_photos (clearing old primary first) and pet_traits, and rejects inline URLs', async () => {
    const catalogs = createCatalogs();
    const ops: Array<{ table: string; op: string; payload?: unknown }> = [];
    const oldPhotos = [
      {
        id: 'ph-old-1',
        public_url: 'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/old1.jpg',
        kind: 'individual',
        label: '',
        sort_order: 0,
        is_primary: true,
      },
      {
        id: 'ph-keep',
        public_url: 'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/keep.jpg',
        kind: 'individual',
        label: '',
        sort_order: 1,
        is_primary: false,
      },
    ];
    const oldTraits = [{ trait_id: TRAIT_CALM }];

    const makeMockClient = (opts?: { failPhotoInsert?: boolean }) => ({
      from: (table: string) => {
        if (table === 'pets') {
          return {
            upsert: (row: unknown) => {
              ops.push({ table, op: 'upsert', payload: row });
              return {
                select: () => ({
                  single: async () => ({ data: { id: PET_ID, owner_id: OWNER_ID }, error: null }),
                }),
              };
            },
          };
        }
        if (table === 'pet_photos') {
          return {
            select: () => ({
              eq: () => ({
                is: () => ({
                  order: async () => ({ data: oldPhotos, error: null }),
                }),
              }),
            }),
            update: (payload: unknown) => {
              ops.push({ table, op: 'update', payload });
              return { eq: async () => ({ error: null }) };
            },
            insert: (rows: unknown) => {
              ops.push({ table, op: 'insert', payload: rows });
              return {
                select: async () =>
                  opts?.failPhotoInsert
                    ? { data: null, error: { code: '42501', message: 'rls denied' } }
                    : {
                        data: (rows as Array<{ public_url: string }>).map((r, i) => ({
                          id: `ph-new-${i}`,
                          public_url: r.public_url,
                        })),
                        error: null,
                      },
              };
            },
            delete: () => ({
              in: async (col: string, ids: string[]) => {
                ops.push({ table, op: 'delete', payload: { col, ids } });
                return { error: null };
              },
            }),
          };
        }
        if (table === 'pet_traits') {
          return {
            select: () => ({
              eq: async () => ({ data: oldTraits, error: null }),
            }),
            insert: async (rows: unknown) => {
              ops.push({ table, op: 'insert', payload: rows });
              return { error: null };
            },
            delete: () => ({
              eq: () => ({
                in: async (col: string, ids: string[]) => {
                  ops.push({ table, op: 'delete', payload: { col, ids } });
                  return { error: null };
                },
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => makeMockClient(),
    }));
    const { upsertPetInSupabase } = await import('../src/services/supabaseDataService.ts');

    // Reject inline data URL before touching DB
    const inlineRes = await upsertPetInSupabase(
      makePet({ photos: ['data:image/jpeg;base64,abc'] }),
      OWNER_ID,
      { catalogs }
    );
    expect(inlineRes.success).toBe(false);
    expect(ops).toHaveLength(0);

    // Edit: swap primary from old1 -> new1, keep 'keep', remove old1, replace trait calm -> playful
    const res = await upsertPetInSupabase(
      makePet({
        photos: [
          'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/new1.jpg',
          'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/keep.jpg',
        ],
        personality: ['لعوب'],
      }),
      OWNER_ID,
      { catalogs }
    );
    expect(res.success).toBe(true);
    // Primary cleared BEFORE inserting new row (with is_primary: false initially)
    const photoOps = ops.filter((o) => o.table === 'pet_photos');
    expect(photoOps[0].op).toBe('update');
    expect(photoOps[0].payload).toEqual({ is_primary: false });
    expect(photoOps[1].op).toBe('insert');
    expect((photoOps[1].payload as Array<{ is_primary: boolean }>)[0].is_primary).toBe(false);
    expect(photoOps[2].op).toBe('delete');
    expect((photoOps[2].payload as { ids: string[] }).ids).toEqual(['ph-old-1']);
    // Trait diff-sync added playful and removed calm
    const traitOps = ops.filter((o) => o.table === 'pet_traits');
    expect(traitOps.some((o) => o.op === 'insert')).toBe(true);
    expect(traitOps.some((o) => o.op === 'delete')).toBe(true);

    // Honest failure when pet_photos insert fails
    vi.resetModules();
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => makeMockClient({ failPhotoInsert: true }),
    }));
    const mod2 = await import('../src/services/supabaseDataService.ts');
    const failRes = await mod2.upsertPetInSupabase(
      makePet({
        photos: ['https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/new2.jpg'],
      }),
      OWNER_ID,
      { catalogs }
    );
    expect(failRes.success).toBe(false);
  });

  it('3. saveGroupAdoptionInSupabase writes normalized member rows, traits, individual photos, and restores prior members on insert failure', async () => {
    const catalogs = createCatalogs();
    const restoredIds: string[] = [];
    const insertedMembers: Array<Record<string, unknown>> = [];
    const insertedMemberTraits: Array<Record<string, unknown>> = [];
    const insertedPhotos: Array<Record<string, unknown>> = [];
    let failMemberInsert = false;

    const makeChainClient = () => ({
      from: (table: string) => {
        if (table === 'pets') {
          return {
            upsert: async () => ({ error: null }),
            update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
          };
        }
        if (table === 'pet_photos') {
          return {
            select: () => ({ eq: () => ({ is: () => ({ order: async () => ({ data: [], error: null }) }) }) }),
            update: () => ({ eq: async () => ({ error: null }) }),
            insert: (rows: Array<Record<string, unknown>>) => {
              insertedPhotos.push(...rows);
              return {
                select: async () => ({
                  data: rows.map((r, i) => ({ id: `gp-${i}`, public_url: r.public_url })),
                  error: null,
                }),
                then: (resolve: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
              };
            },
          };
        }
        if (table === 'pet_traits') {
          return {
            select: () => ({ eq: async () => ({ data: [], error: null }) }),
            insert: async () => ({ error: null }),
          };
        }
        if (table === 'group_adoption_members') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  is: async () => ({ data: [{ id: 'old-member-1' }], error: null }),
                }),
              }),
            }),
            update: (payload: Record<string, unknown>) => ({
              eq: () => ({
                eq: () => ({
                  is: async () => ({ error: null }),
                }),
              }),
              in: (_col: string, ids: string[]) => ({
                eq: async () => {
                  if (payload.deleted_at === null) restoredIds.push(...ids);
                  return { error: null };
                },
              }),
            }),
            insert: async (rows: Array<Record<string, unknown>>) => {
              if (failMemberInsert) {
                return { error: { code: '23514', message: 'check failed' } };
              }
              insertedMembers.push(...rows);
              return { error: null };
            },
          };
        }
        if (table === 'group_adoption_member_traits') {
          return {
            insert: async (rows: Array<Record<string, unknown>>) => {
              insertedMemberTraits.push(...rows);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => makeChainClient(),
    }));
    const { saveGroupAdoptionInSupabase, removeGroupAdoptionInSupabase } = await import(
      '../src/services/supabaseDataService.ts'
    );

    const member: GroupAdoptionMember = {
      petId: MEMBER_PET_ID,
      name: 'بندق',
      species: 'cat',
      breed: 'بلدي هجين',
      ageYears: 0,
      ageMonths: 6,
      color: 'رمادي',
      gender: 'male',
      vaccinationStatus: 'not_vaccinated',
      personality: ['هادي'],
      healthNotes: 'سليم',
      individualPhotos: ['https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/m1.jpg'],
    };

    const okRes = await saveGroupAdoptionInSupabase({
      groupPet: makePet({
        id: GROUP_ID,
        status: 'adoption',
        adoptionType: 'group',
        groupCount: 2,
        sharedGroupPhotos: ['https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/collective.jpg'],
        photos: [],
      }),
      members: [member],
      updatedMemberPets: [],
      revertedMemberPets: [],
      ownerId: OWNER_ID,
      catalogs,
    });
    expect(okRes.success).toBe(true);
    expect(insertedMembers).toHaveLength(1);
    expect(insertedMembers[0].linked_pet_id).toBe(MEMBER_PET_ID);
    expect(insertedMembers[0].hybrid_breed).toBe('بلدي هجين');
    expect(insertedMembers[0].color_family_id).toBe(COLOR_GREY);
    expect(insertedMemberTraits).toHaveLength(1);
    expect(insertedMemberTraits[0].member_id).toBe(insertedMembers[0].id);
    expect(insertedMemberTraits[0].trait_id).toBe(TRAIT_CALM);
    const memberPhoto = insertedPhotos.find((p) => p.member_id === insertedMembers[0].id);
    expect(memberPhoto?.kind).toBe('individual');

    // Rollback restores previous active member IDs when fresh insert fails
    failMemberInsert = true;
    const failRes = await saveGroupAdoptionInSupabase({
      groupPet: makePet({ id: GROUP_ID, status: 'adoption', adoptionType: 'group', groupCount: 2 }),
      members: [member],
      updatedMemberPets: [],
      revertedMemberPets: [],
      ownerId: OWNER_ID,
      catalogs,
    });
    expect(failRes.success).toBe(false);
    expect(restoredIds).toEqual(['old-member-1']);

    // Soft-delete order: members first, then parent group pet
    const softDeleteOrder: string[] = [];
    vi.resetModules();
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        from: (table: string) => ({
          update: () => {
            softDeleteOrder.push(table);
            return {
              eq: () => ({
                eq: () => ({
                  is: async () => ({ error: null }),
                  then: (resolve: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
                }),
              }),
            };
          },
          select: () => ({ eq: () => ({ is: () => ({ order: async () => ({ data: [], error: null }) }), then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r) }) }),
        }),
      }),
    }));
    const modRemove = await import('../src/services/supabaseDataService.ts');
    const rmRes = await modRemove.removeGroupAdoptionInSupabase({
      groupPetId: GROUP_ID,
      ownerId: OWNER_ID,
      updatedPets: [],
      catalogs,
    });
    expect(rmRes.success).toBe(true);
    expect(softDeleteOrder).toEqual(['group_adoption_members', 'pets']);
  });

  it('4. hydrateSupabaseWorkspace batch-loads pet_photos, pet_traits, group_adoption_members, member traits, and message_attachments', async () => {
    const groupRow: DbPetRow = {
      id: GROUP_ID,
      owner_id: OWNER_ID,
      name: 'مجموعة قطط',
      species_id: SPECIES_CAT,
      breed_id: null,
      hybrid_breed: 'مختلط',
      age_years: 0,
      age_months: 4,
      color_text: 'رمادي',
      color_family_id: COLOR_GREY,
      gender: 'female',
      area_label: 'المعادي',
      city_label: 'القاهرة',
      location_id: null,
      governorate_id: GOV_UUID,
      markaz_id: null,
      city_id: null,
      village_id: null,
      lat: null,
      lng: null,
      health_status_id: HEALTH_VERY_GOOD,
      vaccination_status_id: VAC_NONE,
      health_notes: '',
      status: 'adoption',
      adoption_type: 'group',
      also_listed_individually: false,
      group_count: 2,
      must_adopt_together: true,
      adoption_reason: 'سفر',
      deleted_at: null,
      created_at: NOW,
      updated_at: NOW,
    };
    const memberRow: DbGroupAdoptionMemberRow = {
      id: 'aaaa1111-1111-4111-8111-111111111111',
      group_pet_id: GROUP_ID,
      owner_id: OWNER_ID,
      linked_pet_id: MEMBER_PET_ID,
      name: 'مشمش',
      species_id: SPECIES_CAT,
      breed_id: BREED_SHIRAZI,
      hybrid_breed: null,
      age_years: 0,
      age_months: 4,
      color_text: 'أبيض',
      color_family_id: COLOR_WHITE,
      gender: 'male',
      vaccination_status_id: VAC_FULL,
      health_notes: '',
      sort_order: 0,
      deleted_at: null,
      created_at: NOW,
      updated_at: NOW,
    };
    const photoRows: DbPetPhotoRow[] = [
      {
        id: 'ph-g-1',
        pet_id: GROUP_ID,
        member_id: null,
        storage_bucket: 'pet-photos',
        storage_path: 'u1/group.jpg',
        public_url: 'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/group.jpg',
        kind: 'collective',
        label: 'صورة جماعية',
        sort_order: 0,
        is_primary: true,
        created_at: NOW,
      },
      {
        id: 'ph-m-1',
        pet_id: GROUP_ID,
        member_id: memberRow.id,
        storage_bucket: 'pet-photos',
        storage_path: 'u1/mishmish.jpg',
        public_url: 'https://xpqddjbccaqqygrmhkme.supabase.co/storage/v1/object/public/pet-photos/u1/mishmish.jpg',
        kind: 'individual',
        label: 'مشمش',
        sort_order: 0,
        is_primary: true,
        created_at: NOW,
      },
    ];
    const msgRow: DbMessageRow = {
      id: MSG_ID,
      conversation_id: CONV_ID,
      sender_id: OTHER_ID,
      is_system: false,
      sender_is_deleted: false,
      client_message_id: null,
      type: 'file',
      text: null,
      reply_to_id: null,
      reply_to_sender_name: null,
      reply_to_text: null,
      reply_to_type: null,
      edited_at: null,
      deleted_at: null,
      status: 'delivered',
      created_at: '2026-12-20T10:00:00.000Z',
    };
    const attRow: DbMessageAttachmentRow = {
      id: 'bbbb1111-1111-4111-8111-111111111111',
      message_id: MSG_ID,
      storage_bucket: 'chat-media',
      storage_path: `${CONV_ID}/${OTHER_ID}/report.pdf`,
      mime_type: 'application/pdf',
      byte_size: 204800,
      original_filename: 'report.pdf',
      duration_seconds: null,
      sort_order: 0,
      created_at: NOW,
    };

    const catalogs = createCatalogs();
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        from: (table: string) => {
          const resolveTable = () => {
            switch (table) {
              case 'pet_species': return { data: catalogs.species, error: null };
              case 'pet_breeds': return { data: catalogs.breeds, error: null };
              case 'pet_colors': return { data: catalogs.colors, error: null };
              case 'pet_personality_traits': return { data: catalogs.traits, error: null };
              case 'health_statuses': return { data: catalogs.healthStatuses, error: null };
              case 'vaccination_statuses': return { data: catalogs.vaccinationStatuses, error: null };
              case 'report_reasons': return { data: catalogs.reportReasons, error: null };
              case 'support_categories': return { data: [], error: null };
              case 'app_sections': return { data: [], error: null };
              case 'feature_flags': return { data: [], error: null };
              case 'pets': return { data: [groupRow], error: null };
              case 'pet_photos': return { data: photoRows, error: null };
              case 'pet_traits': return { data: [{ pet_id: GROUP_ID, trait_id: TRAIT_PLAYFUL }], error: null };
              case 'group_adoption_members': return { data: [memberRow], error: null };
              case 'group_adoption_member_traits': return { data: [{ member_id: memberRow.id, trait_id: TRAIT_CALM }], error: null };
              case 'conversations': return {
                data: [{
                  id: CONV_ID,
                  request_id: null,
                  user_a_id: OWNER_ID,
                  user_b_id: OTHER_ID,
                  pet_id: GROUP_ID,
                  last_message_text: 'ملف',
                  last_message_at: '2026-12-20T10:00:00.000Z',
                  created_at: NOW,
                }],
                error: null,
              };
              case 'messages': return { data: [msgRow], error: null };
              case 'message_attachments': return { data: [attRow], error: null };
              case 'profiles': return { data: [{ id: OWNER_ID, name: 'أحمد' }, { id: OTHER_ID, name: 'سارة' }], error: null };
              default: return { data: [], error: null };
            }
          };
          const q: Record<string, unknown> = {
            select: () => q,
            eq: () => q,
            is: () => q,
            in: () => q,
            or: () => q,
            order: () => q,
            limit: () => Promise.resolve(resolveTable()),
            then: (res: (v: unknown) => unknown) => Promise.resolve(resolveTable()).then(res),
          };
          return q;
        },
        rpc: async () => ({ data: null, error: null }),
        storage: {
          from: () => ({
            createSignedUrls: async (paths: string[]) => ({
              data: paths.map((p) => ({ path: p, signedUrl: `https://signed.local/${p}` })),
              error: null,
            }),
          }),
        },
      }),
    }));

    const { clearFoundationLookupCache } = await import('../src/services/foundationLookupService.ts');
    clearFoundationLookupCache();
    const { hydrateSupabaseWorkspace } = await import('../src/services/supabaseDataService.ts');
    const res = await hydrateSupabaseWorkspace(OWNER_ID);
    expect(res.success).toBe(true);

    const hydratedGroup = res.data?.userGroupAdoptionListing;
    expect(hydratedGroup?.id).toBe(GROUP_ID);
    expect(hydratedGroup?.personality).toEqual(['لعوب']);
    expect(hydratedGroup?.sharedGroupPhotos).toHaveLength(1);
    // Group fallback displayPhotos includes collective + individual member photos
    expect(hydratedGroup?.photos).toHaveLength(2);
    expect(hydratedGroup?.groupMembers?.[0].name).toBe('مشمش');
    expect(hydratedGroup?.groupMembers?.[0].personality).toEqual(['هادي']);
    expect(hydratedGroup?.groupMembers?.[0].individualPhotos).toHaveLength(1);

    const msg = res.data?.conversations[0].messages[0];
    expect(msg?.fileName).toBe('report.pdf');
    expect(msg?.fileSize).toBe('200 KB');
    expect(msg?.fileUrl).toBe(`https://signed.local/${CONV_ID}/${OTHER_ID}/report.pdf`);
  });

  it('5. sendExtendedChatMessageInSupabase writes only P2 columns, inserts message_attachments, rejects stickers/empty text, and soft-deletes orphan on attachment failure', async () => {
    let insertedMessagePayload: Record<string, unknown> | null = null;
    let insertedAttachmentPayload: Record<string, unknown> | null = null;
    let orphanSoftDeleted = false;
    let failAttachment = false;

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        from: (table: string) => {
          if (table === 'messages') {
            return {
              insert: (row: Record<string, unknown>) => {
                insertedMessagePayload = row;
                return {
                  select: () => ({
                    single: async () => ({
                      data: {
                        id: MSG_ID,
                        conversation_id: CONV_ID,
                        sender_id: OWNER_ID,
                        is_system: false,
                        sender_is_deleted: false,
                        client_message_id: row.client_message_id ?? null,
                        type: row.type,
                        text: row.text ?? null,
                        reply_to_id: null,
                        reply_to_sender_name: null,
                        reply_to_text: null,
                        reply_to_type: null,
                        edited_at: null,
                        deleted_at: null,
                        status: 'sent',
                        created_at: NOW,
                      },
                      error: null,
                    }),
                  }),
                };
              },
              update: (patch: Record<string, unknown>) => {
                if (patch.deleted_at) orphanSoftDeleted = true;
                return { eq: async () => ({ error: null }) };
              },
            };
          }
          if (table === 'message_attachments') {
            return {
              insert: (row: Record<string, unknown>) => {
                insertedAttachmentPayload = row;
                return {
                  select: () => ({
                    single: async () =>
                      failAttachment
                        ? { data: null, error: { code: '23514', message: 'msg_att_size_chk' } }
                        : {
                            data: {
                              id: 'cccc1111-1111-4111-8111-111111111111',
                              ...row,
                              created_at: NOW,
                            },
                            error: null,
                          },
                  }),
                };
              },
            };
          }
          throw new Error(`Unexpected table ${table}`);
        },
        storage: {
          from: () => ({
            createSignedUrl: async (path: string) => ({
              data: { signedUrl: `https://signed.local/${path}` },
              error: null,
            }),
          }),
        },
      }),
    }));

    const { sendExtendedChatMessageInSupabase } = await import('../src/services/supabaseChatService.ts');
    const { formatDbMessagePreview, mapDbMessageToModel } = await import('../src/services/supabaseMappers.ts');

    // Sticker disabled while flag is off
    const stickerMsg: ChatMessage = {
      id: 'tmp-1', conversationId: CONV_ID, senderId: OWNER_ID, senderName: 'أحمد',
      type: 'sticker', stickerTitle: 'مياو', timestamp: 'الآن', isFromUser: true,
    };
    const stickerRes = await sendExtendedChatMessageInSupabase({
      conversationId: CONV_ID, senderId: OWNER_ID, message: stickerMsg,
    });
    expect(stickerRes.success).toBe(false);

    // Empty text message rejected
    const emptyRes = await sendExtendedChatMessageInSupabase({
      conversationId: CONV_ID,
      senderId: OWNER_ID,
      message: { id: 'tmp-2', conversationId: CONV_ID, senderId: OWNER_ID, senderName: 'أحمد', type: 'text', text: '   ', timestamp: 'الآن', isFromUser: true },
    });
    expect(emptyRes.success).toBe(false);

    // Media message inserts clean P2 messages row + message_attachments row
    const mediaRes = await sendExtendedChatMessageInSupabase({
      conversationId: CONV_ID,
      senderId: OWNER_ID,
      message: {
        id: 'tmp-3',
        conversationId: CONV_ID,
        senderId: OWNER_ID,
        senderName: 'أحمد',
        type: 'audio',
        storagePath: `${CONV_ID}/${OWNER_ID}/voice.m4a`,
        fileName: 'voice.m4a',
        fileSize: '42 KB',
        audioDuration: 18,
        timestamp: 'الآن',
        isFromUser: true,
      },
      attachmentMeta: { mimeType: 'audio/mp4', byteSize: 43008, durationSeconds: 18, originalFilename: 'voice.m4a' },
    });
    expect(mediaRes.success).toBe(true);
    expect(insertedMessagePayload).not.toBeNull();
    expect('file_url' in insertedMessagePayload!).toBe(false);
    expect('file_name' in insertedMessagePayload!).toBe(false);
    expect('file_size' in insertedMessagePayload!).toBe(false);
    expect('audio_duration' in insertedMessagePayload!).toBe(false);
    expect('sticker_url' in insertedMessagePayload!).toBe(false);
    expect('legacy_id' in insertedMessagePayload!).toBe(false);
    expect(insertedAttachmentPayload).toMatchObject({
      message_id: MSG_ID,
      storage_bucket: 'chat-media',
      storage_path: `${CONV_ID}/${OWNER_ID}/voice.m4a`,
      mime_type: 'audio/mp4',
      byte_size: 43008,
      duration_seconds: 18,
    });

    // Attachment failure triggers best-effort soft delete on orphan message
    failAttachment = true;
    const orphanRes = await sendExtendedChatMessageInSupabase({
      conversationId: CONV_ID,
      senderId: OWNER_ID,
      message: {
        id: 'tmp-4',
        conversationId: CONV_ID,
        senderId: OWNER_ID,
        senderName: 'أحمد',
        type: 'image',
        storagePath: `${CONV_ID}/${OWNER_ID}/broken.jpg`,
        fileName: 'broken.jpg',
        timestamp: 'الآن',
        isFromUser: true,
      },
      attachmentMeta: { byteSize: 1024, mimeType: 'image/jpeg' },
    });
    expect(orphanRes.success).toBe(false);
    expect(orphanSoftDeleted).toBe(true);

    // Deleted message masking in mapper & preview
    const deletedRow: DbMessageRow = {
      id: MSG_ID, conversation_id: CONV_ID, sender_id: OWNER_ID, is_system: false,
      sender_is_deleted: false, client_message_id: null, type: 'file', text: 'سري',
      reply_to_id: null, reply_to_sender_name: null, reply_to_text: null, reply_to_type: null,
      edited_at: null, deleted_at: NOW, status: 'sent', created_at: NOW,
    };
    const deletedModel = mapDbMessageToModel(deletedRow, OWNER_ID, []);
    expect(deletedModel.type).toBe('text');
    expect(deletedModel.text).toBe('اتمسحت الرسالة دي');
    expect(deletedModel.storagePath).toBeUndefined();
    expect(formatDbMessagePreview(deletedRow, [])).toBe('تم مسح الرسالة');
  });

  it('6. Aligns report_reasons.applicable_targets across 001, 002, ReportTargetScope, and resolveReportReasonId', async () => {
    const schemaSql = readFileSync(join(process.cwd(), 'supabase/foundation/001_p1_foundation_schema.sql'), 'utf8');
    const seedSql = readFileSync(join(process.cwd(), 'supabase/foundation/002_p1_reference_seed.sql'), 'utf8');
    const typesSrc = readFileSync(join(process.cwd(), 'src/config/foundationTypes.ts'), 'utf8');

    expect(schemaSql).toContain("ARRAY['pet', 'chat', 'request', 'content', 'user', 'message']::text[]");
    expect(seedSql).toContain("ARRAY['pet', 'chat', 'request', 'content', 'user', 'message']::text[]");
    expect(seedSql).toContain("ARRAY['pet', 'chat', 'request', 'content', 'user']::text[]");
    expect(typesSrc).toContain("export type ReportTargetScope = 'pet' | 'chat' | 'request' | 'content' | 'user' | 'message';");

    const { resolveReportReasonId } = await import('../src/services/foundationLookupService.ts');
    const catalogs = createCatalogs();
    expect(resolveReportReasonId(catalogs, 'spam_or_harassment', 'chat')).toBe(REASON_SPAM);
    expect(resolveReportReasonId(catalogs, 'spam_or_harassment', 'request')).toBe(REASON_SPAM);
    expect(resolveReportReasonId(catalogs, 'unsafe_animal_care', 'pet')).toBe(REASON_ABUSE);
  });

  it('7. Omits non-existent legacy_id from pet_health_records inserts and rolls back inserted group members when member traits fail', async () => {
    const { mapHealthRecordToDbPayload } = await import('../src/services/supabaseMappers.ts');
    const hrPayload = mapHealthRecordToDbPayload(
      {
        petId: PET_ID,
        title: 'تطعيم سنوي',
        type: 'vaccine',
        date: '2026-12-01',
        completed: true,
      },
      OWNER_ID
    );
    expect('legacy_id' in hrPayload).toBe(false);
    expect(hrPayload.record_type).toBe('vaccine');

    const catalogs = createCatalogs();
    const softDeletedNewIds: string[] = [];
    const restoredOldIds: string[] = [];
    let insertedMemberId = '';

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        from: (table: string) => {
          if (table === 'pets') {
            return { upsert: async () => ({ error: null }) };
          }
          if (table === 'pet_photos') {
            return {
              select: () => ({ eq: () => ({ is: () => ({ order: async () => ({ data: [], error: null }) }) }) }),
              update: () => ({ eq: async () => ({ error: null }) }),
              insert: () => ({ select: async () => ({ data: [], error: null }) }),
            };
          }
          if (table === 'pet_traits') {
            return {
              select: () => ({ eq: async () => ({ data: [], error: null }) }),
              insert: async () => ({ error: null }),
            };
          }
          if (table === 'group_adoption_members') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    is: async () => ({ data: [{ id: 'prev-m-9' }], error: null }),
                  }),
                }),
              }),
              update: (patch: Record<string, unknown>) => ({
                eq: () => ({
                  eq: () => ({ is: async () => ({ error: null }) }),
                }),
                in: (_col: string, ids: string[]) => ({
                  eq: async () => {
                    if (patch.deleted_at === null) restoredOldIds.push(...ids);
                    else softDeletedNewIds.push(...ids);
                    return { error: null };
                  },
                }),
              }),
              insert: async (rows: Array<{ id: string }>) => {
                insertedMemberId = rows[0].id;
                return { error: null };
              },
            };
          }
          if (table === 'group_adoption_member_traits') {
            return {
              insert: async () => ({ error: { code: '42501', message: 'rls denied' } }),
            };
          }
          throw new Error(`Unexpected table ${table}`);
        },
      }),
    }));

    const { saveGroupAdoptionInSupabase } = await import('../src/services/supabaseDataService.ts');
    const res = await saveGroupAdoptionInSupabase({
      groupPet: makePet({ id: GROUP_ID, status: 'adoption', adoptionType: 'group', groupCount: 2, photos: [] }),
      members: [
        {
          petId: MEMBER_PET_ID,
          name: 'لولو',
          species: 'cat',
          breed: 'شيرازي',
          ageYears: 1,
          ageMonths: 0,
          color: 'أبيض',
          gender: 'female',
          vaccinationStatus: 'fully_vaccinated',
          personality: ['هادي'],
          healthNotes: '',
          individualPhotos: [],
        },
      ],
      updatedMemberPets: [],
      revertedMemberPets: [],
      ownerId: OWNER_ID,
      catalogs,
    });
    expect(res.success).toBe(false);
    expect(softDeletedNewIds).toEqual([insertedMemberId]);
    expect(restoredOldIds).toEqual(['prev-m-9']);
  });
});
