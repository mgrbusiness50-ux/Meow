import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient.ts';
import {
  fetchMessageAttachmentsMap,
  resolveConversationMediaUrls,
  sendExtendedChatMessageInSupabase,
} from './supabaseChatService.ts';
import { isInlineOrBlobUrl } from './supabaseStorageService.ts';
import {
  CustomStickerModel,
  DbBlockedUserRow,
  DbContactRequestRow,
  DbConversationRow,
  DbConversationUserStateRow,
  DbGroupAdoptionMemberRow,
  DbGroupAdoptionMemberTraitRow,
  DbHealthRecordRow,
  DbMessageRow,
  DbNotificationRow,
  DbPetPhotoInsert,
  DbPetPhotoRow,
  DbPetRow,
  DbPetTraitRow,
  DbProfileRow,
  DbReportRow,
  DbSavedPetRow,
  DbUserCustomStickerRow,
  MappedContactRequest,
  buildPetPhotoInsertsForGroupMember,
  buildPetPhotoInsertsForPet,
  filterVisibleMessagesForUserState,
  isConversationVisibleToUser,
  mapContactFormToSupportInsert,
  mapContactRequestToDbInsert,
  mapCustomStickerToDbInsert,
  mapDbBlockedUserToModel,
  mapDbContactRequestToModel,
  mapDbConversationToModel,
  mapDbCustomStickerToModel,
  mapDbHealthRecordToModel,
  mapDbMessageToModel,
  mapDbNotificationToModel,
  mapDbPetToModel,
  mapDbReportToModel,
  mapGroupMemberToDbInsert,
  mapHealthRecordToDbPayload,
  mapPetToDbPayload,
} from './supabaseMappers.ts';
import type {
  AppNotification,
  BlockedUser,
  ChatMessage,
  Conversation,
  GroupAdoptionMember,
  HealthRecordItem,
  Pet,
  ReportRecord,
} from '../types.ts';
import { generateUuid, isValidUuid } from '../utils/uuid.ts';
import { DELETED_USER_DISPLAY_NAME } from '../config/domainTypes.ts';
import {
  loadFoundationCatalogs,
  resolveReportReasonId,
  resolveSupportCategoryId,
  resolveTraitIds,
} from './foundationLookupService.ts';
import type { FoundationCatalogs } from './foundationLookupService.ts';

function isMissingRelationError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '').trim().toUpperCase();
  const msg = String((err as { message?: unknown }).message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('user_custom_stickers') && (msg.includes('does not exist') || msg.includes('not find'))
  );
}

export interface SupabaseActionResult<T = void> {
  success: boolean;
  data?: T;
  errorMessage?: string;
}

export interface HydratedSupabaseWorkspace {
  userPets: Pet[];
  userGroupAdoptionListing: Pet | null;
  matingPets: Pet[];
  adoptionPets: Pet[];
  savedPetIds: string[];
  contactRequests: MappedContactRequest[];
  conversations: Conversation[];
  notifications: AppNotification[];
  healthRecords: HealthRecordItem[];
  blockedUsers: BlockedUser[];
  reports: ReportRecord[];
  customStickers: CustomStickerModel[];
}

function getDbErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null) {
    const code = String((err as { code?: unknown }).code || '').trim();
    const message = String((err as { message?: unknown }).message || '').trim();
    const lower = message.toLowerCase();

    if (code === '42501' || lower.includes('row-level security')) {
      return 'لا تمتلك صلاحية لتنفيذ هذه العملية.';
    }
    if (code === '23505' || lower.includes('duplicate key')) {
      return 'يوجد طلب أو سجل مطابق قيد الانتظار بالفعل.';
    }
    if (lower.includes('mating request requires sender_pet_id') || lower.includes('sender pet must be eligible')) {
      return 'يجب أن يكون لديك أليف معروض للتزاوج قبل إرسال طلب تزاوج.';
    }
    if (lower.includes('conversation_frozen') || lower.includes('participant_deleted')) {
      return 'تم إيقاف هذه المحادثة للقراءة فقط ولا يمكن إرسال رسائل جديدة.';
    }
    if (lower.includes('stickers_disabled')) {
      return 'ميزة الملصقات غير مفعّلة حاليًا.';
    }
    if (lower.includes('blocked')) {
      return 'تعذر تنفيذ العملية لأن أحد الطرفين محظور.';
    }
    if (lower.includes('failed to fetch') || lower.includes('network')) {
      return 'تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت وحاول مرة أخرى.';
    }
  }
  return fallback;
}

function resolveCurrentUserIdSync(explicitId?: string | null): string | null {
  if (explicitId && isValidUuid(explicitId)) return explicitId;
  return null;
}

const P2_QUERY_BATCH_SIZE = 100;

async function fetchTableRowsByInBatches<T>(
  ids: string[],
  fetcher: (batch: string[]) => Promise<{ data: unknown; error: unknown }>
): Promise<{ rows: T[]; error: unknown | null }> {
  const uniqueIds = Array.from(new Set(ids.filter((id) => isValidUuid(id))));
  if (uniqueIds.length === 0) return { rows: [], error: null };

  const rows: T[] = [];
  for (let i = 0; i < uniqueIds.length; i += P2_QUERY_BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + P2_QUERY_BATCH_SIZE);
    const res = await fetcher(batch);
    if (res.error) {
      return { rows: [], error: res.error };
    }
    if (Array.isArray(res.data)) {
      rows.push(...(res.data as unknown as T[]));
    }
  }
  return { rows, error: null };
}

/**
 * Diff-syncs `public.pet_photos` rows where `member_id IS NULL`.
 * Respects partial unique index `uq_pet_photos_primary` and avoids wiping existing
 * photos before new rows succeed.
 */
async function syncParentPetPhotos(
  client: NonNullable<ReturnType<typeof getSupabaseClient>>,
  petId: string,
  nextPhotos: DbPetPhotoInsert[]
): Promise<{ success: boolean; errorMessage?: string }> {
  const existingRes = await client
    .from('pet_photos')
    .select('id, public_url, kind, label, sort_order, is_primary')
    .eq('pet_id', petId)
    .is('member_id', null)
    .order('sort_order', { ascending: true });

  if (existingRes.error) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(existingRes.error, 'تعذر قراءة صور الأليف الحالية.'),
    };
  }

  const existing = (existingRes.data as unknown as Array<
    Pick<DbPetPhotoRow, 'id' | 'public_url' | 'kind' | 'label' | 'sort_order' | 'is_primary'>
  >) || [];

  const isSameSequence =
    existing.length === nextPhotos.length &&
    existing.every((ex, idx) => {
      const nx = nextPhotos[idx];
      return (
        ex.public_url === nx.public_url &&
        ex.kind === nx.kind &&
        (ex.label || '') === (nx.label || '') &&
        ex.sort_order === nx.sort_order &&
        ex.is_primary === nx.is_primary
      );
    });
  if (isSameSequence) {
    return { success: true };
  }

  const existingByUrl = new Map(existing.map((r) => [r.public_url, r]));
  const nextUrlSet = new Set(nextPhotos.map((p) => p.public_url));

  // Clear current primary flag first so updating/inserting the new primary never hits uq_pet_photos_primary
  const currentPrimary = existing.find((r) => r.is_primary);
  const nextPrimaryUrl = nextPhotos.find((p) => p.is_primary)?.public_url ?? null;
  if (currentPrimary && currentPrimary.public_url !== nextPrimaryUrl) {
    const clearPrimaryRes = await client
      .from('pet_photos')
      .update({ is_primary: false })
      .eq('id', currentPrimary.id);
    if (clearPrimaryRes.error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(clearPrimaryRes.error, 'تعذر تحديث الصورة الرئيسية للأليف.'),
      };
    }
  }

  // Insert only newly added URLs (with is_primary = false initially if an existing row still holds primary)
  const toInsert = nextPhotos
    .filter((p) => !existingByUrl.has(p.public_url))
    .map((p) => ({ ...p, is_primary: false }));
  const insertedIdByUrl = new Map<string, string>();
  if (toInsert.length > 0) {
    const insertRes = await client
      .from('pet_photos')
      .insert(toInsert)
      .select('id, public_url');
    if (insertRes.error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(insertRes.error, 'تعذر حفظ صور الأليف الجديدة.'),
      };
    }
    if (Array.isArray(insertRes.data)) {
      for (const row of insertRes.data as Array<{ id?: string; public_url?: string }>) {
        if (row.id && row.public_url) insertedIdByUrl.set(row.public_url, row.id);
      }
    }
  }

  // Delete photos removed by the user
  const toDeleteIds = existing
    .filter((r) => !nextUrlSet.has(r.public_url))
    .map((r) => r.id);
  if (toDeleteIds.length > 0) {
    const delRes = await client
      .from('pet_photos')
      .delete()
      .in('id', toDeleteIds);
    if (delRes.error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(delRes.error, 'تعذر إزالة الصور القديمة للأليف.'),
      };
    }
  }

  // Update order/kind/label/primary on surviving & newly inserted rows
  for (const photo of nextPhotos) {
    const existingRow = existingByUrl.get(photo.public_url);
    const targetId = existingRow?.id || insertedIdByUrl.get(photo.public_url);
    if (!targetId) continue;
    const needsUpdate =
      !existingRow ||
      existingRow.sort_order !== photo.sort_order ||
      existingRow.kind !== photo.kind ||
      (existingRow.label || '') !== (photo.label || '') ||
      existingRow.is_primary !== photo.is_primary;
    if (!needsUpdate) continue;
    const updRes = await client
      .from('pet_photos')
      .update({
        kind: photo.kind,
        label: photo.label,
        sort_order: photo.sort_order,
        is_primary: photo.is_primary,
      })
      .eq('id', targetId);
    if (updRes.error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(updRes.error, 'تعذر تحديث ترتيب صور الأليف.'),
      };
    }
  }

  return { success: true };
}

/**
 * Diff-syncs `public.pet_traits` rows for a pet.
 */
async function syncPetTraits(
  client: NonNullable<ReturnType<typeof getSupabaseClient>>,
  petId: string,
  nextTraitIds: string[]
): Promise<{ success: boolean; errorMessage?: string }> {
  const cleanNextIds = Array.from(new Set(nextTraitIds.filter((id) => isValidUuid(id))));
  const existingRes = await client
    .from('pet_traits')
    .select('trait_id')
    .eq('pet_id', petId);

  if (existingRes.error) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(existingRes.error, 'تعذر قراءة صفات الأليف الحالية.'),
    };
  }

  const existingIds = new Set(
    ((existingRes.data as unknown as Array<{ trait_id?: string }>) || [])
      .map((r) => r.trait_id)
      .filter((id): id is string => Boolean(id))
  );
  const nextIdSet = new Set(cleanNextIds);

  const toInsert = cleanNextIds
    .filter((tid) => !existingIds.has(tid))
    .map((tid) => ({ pet_id: petId, trait_id: tid }));
  if (toInsert.length > 0) {
    const insRes = await client.from('pet_traits').insert(toInsert);
    if (insRes.error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(insRes.error, 'تعذر حفظ صفات شخصية الأليف.'),
      };
    }
  }

  const toDelete = Array.from(existingIds).filter((tid) => !nextIdSet.has(tid));
  if (toDelete.length > 0) {
    const delRes = await client
      .from('pet_traits')
      .delete()
      .eq('pet_id', petId)
      .in('trait_id', toDelete);
    if (delRes.error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(delRes.error, 'تعذر إزالة صفات شخصية الأليف السابقة.'),
      };
    }
  }

  return { success: true };
}

async function fetchProfilesMap(userIds: string[]): Promise<Map<string, Partial<DbProfileRow>>> {
  const map = new Map<string, Partial<DbProfileRow>>();
  const client = getSupabaseClient();
  if (!client || userIds.length === 0) return map;

  const uniqueIds = Array.from(new Set(userIds.filter((id) => isValidUuid(id))));
  if (uniqueIds.length === 0) return map;

  const { data } = await client
    .from('profiles')
    .select('id, name, avatar_url, show_phone_in_profile, city_label, area_label, deleted_at')
    .in('id', uniqueIds)
    .is('deleted_at', null);

  if (Array.isArray(data)) {
    for (const row of data as unknown as Partial<DbProfileRow>[]) {
      if (row.id) {
        map.set(row.id, row);
      }
    }
  }
  return map;
}

export interface ListPublicPetListingsParams {
  status: 'mating' | 'adoption';
  speciesId?: string | null;
  gender?: 'male' | 'female' | null;
  breedId?: string | null;
  colorFamilyId?: string | null;
  governorateId?: string | null;
  cityId?: string | null;
  vaccinationStatusId?: string | null;
  healthStatusId?: string | null;
  adoptionType?: 'individual' | 'group' | null;
  sortBy?: 'newest' | 'distance' | 'recommended' | null;
  limit?: number;
  offset?: number;
}

/**
 * Calls the authoritative P2 RPC `public.list_public_pet_listings(...)`.
 * Enforces owner rule on the server:
 *   - Unfiltered requests -> `created_at ASC, id ASC` (oldest first).
 *   - Filtered requests -> preserves caller `sortBy` (`newest` | `distance` | `recommended`).
 */
export async function fetchPublicPetListingsInSupabase(
  params: ListPublicPetListingsParams
): Promise<SupabaseActionResult<DbPetRow[]>> {
  if (!isSupabaseConfigured()) {
    return { success: false, errorMessage: 'Supabase غير مُعد.' };
  }
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, errorMessage: 'تعذر إنشاء اتصال Supabase.' };
  }

  try {
    if (typeof client.rpc === 'function') {
      const { data, error } = await client.rpc('list_public_pet_listings', {
        p_status: params.status,
        p_species_id: params.speciesId ?? null,
        p_gender: params.gender ?? null,
        p_breed_id: params.breedId ?? null,
        p_color_family_id: params.colorFamilyId ?? null,
        p_governorate_id: params.governorateId ?? null,
        p_city_id: params.cityId ?? null,
        p_vaccination_status_id: params.vaccinationStatusId ?? null,
        p_health_status_id: params.healthStatusId ?? null,
        p_adoption_type: params.adoptionType ?? null,
        p_sort_by: params.sortBy ?? null,
        p_limit: Math.min(Math.max(params.limit ?? 50, 1), 200),
        p_offset: Math.max(params.offset ?? 0, 0),
      });
      if (!error && Array.isArray(data)) {
        return { success: true, data: data as DbPetRow[] };
      }
      if (error) {
        return {
          success: false,
          errorMessage: getDbErrorMessage(error, 'تعذر تحميل الإعلانات العامة.'),
        };
      }
    }

    const { data, error } = await client
      .from('pets')
      .select('*')
      .is('deleted_at', null)
      .eq('status', params.status)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(Math.min(Math.max(params.limit ?? 50, 1), 200));

    if (error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر تحميل الإعلانات العامة.'),
      };
    }

    return { success: true, data: (data as unknown as DbPetRow[]) || [] };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر تحميل الإعلانات العامة.'),
    };
  }
}

async function fetchAllowedPhonesMap(
  profilesMap: Map<string, Partial<DbProfileRow>>
): Promise<Map<string, string>> {
  const phoneMap = new Map<string, string>();
  const client = getSupabaseClient();
  if (!client) return phoneMap;

  const allowedUserIds = Array.from(profilesMap.values())
    .filter((p) => p.id && p.show_phone_in_profile)
    .map((p) => p.id as string);

  if (allowedUserIds.length === 0) return phoneMap;

  await Promise.all(
    allowedUserIds.map(async (uid) => {
      try {
        const { data } = await client.rpc('get_owner_phone_if_allowed', {
          target_user_id: uid,
        });
        if (typeof data === 'string' && data.trim()) {
          phoneMap.set(uid, data.trim());
        }
      } catch {
        // Ignore single phone fetch failure
      }
    })
  );
  return phoneMap;
}

export async function hydrateSupabaseWorkspace(
  currentUserId: string
): Promise<SupabaseActionResult<HydratedSupabaseWorkspace>> {
  if (!isSupabaseConfigured()) {
    return { success: false, errorMessage: 'Supabase غير مُعد.' };
  }
  const client = getSupabaseClient();
  if (!client || !isValidUuid(currentUserId)) {
    return { success: false, errorMessage: 'جلسة المستخدم غير صالحة.' };
  }

  try {
    const [
      ownPetsRes,
      petsRes,
      savedRes,
      requestsRes,
      convRes,
      convStateRes,
      notifRes,
      healthRes,
      blockedRes,
      reportsRes,
      stickersRes,
    ] = await Promise.all([
      client
        .from('pets')
        .select('*')
        .eq('owner_id', currentUserId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(500),
      typeof client.rpc === 'function'
        ? Promise.all([
            client.rpc('list_public_pet_listings', {
              p_status: 'mating',
              p_limit: 200,
              p_offset: 0,
            }),
            client.rpc('list_public_pet_listings', {
              p_status: 'adoption',
              p_limit: 200,
              p_offset: 0,
            }),
          ]).then(([matingRpc, adoptionRpc]) => {
            if (matingRpc.error || adoptionRpc.error) {
              return { data: null, error: matingRpc.error || adoptionRpc.error };
            }
            const combined = [
              ...(Array.isArray(matingRpc.data) ? matingRpc.data : []),
              ...(Array.isArray(adoptionRpc.data) ? adoptionRpc.data : []),
            ];
            return { data: combined, error: null };
          })
        : client
            .from('pets')
            .select('*')
            .is('deleted_at', null)
            .in('status', ['mating', 'adoption'])
            .order('created_at', { ascending: true })
            .limit(300),
      client
        .from('saved_pets')
        .select('user_id, pet_id, created_at')
        .eq('user_id', currentUserId)
        .limit(500),
      client
        .from('contact_requests')
        .select('*')
        .or(`sender_id.eq.${currentUserId},receiver_id.eq.${currentUserId}`)
        .order('created_at', { ascending: false })
        .limit(200),
      client
        .from('conversations')
        .select('*')
        .or(`user_a_id.eq.${currentUserId},user_b_id.eq.${currentUserId}`)
        .order('last_message_at', { ascending: false })
        .limit(150),
      client
        .from('conversation_participants')
        .select('*')
        .eq('user_id', currentUserId)
        .limit(500),
      client
        .from('notifications')
        .select('*')
        .eq('user_id', currentUserId)
        .eq('dismissed', false)
        .order('created_at', { ascending: false })
        .limit(100),
      client
        .from('pet_health_records')
        .select('*')
        .eq('owner_id', currentUserId)
        .is('deleted_at', null)
        .order('record_date', { ascending: false })
        .limit(150),
      client
        .from('blocked_users')
        .select('*')
        .eq('blocker_id', currentUserId)
        .order('created_at', { ascending: false })
        .limit(500),
      client
        .from('reports')
        .select('*')
        .eq('reporter_id', currentUserId)
        .order('created_at', { ascending: false })
        .limit(500),
      // Deferred feature guard: avoid wasted network request while user_custom_stickers is disabled
      Promise.resolve({ data: [] as unknown[], error: null as unknown }),
    ]);

    // Deferred feature guard: user_custom_stickers does not exist in P1-P4 clean-start schema
    // while stickers_enabled = false; missing relation must NEVER block workspace hydration.
    const stickersError = stickersRes.error && !isMissingRelationError(stickersRes.error)
      ? stickersRes.error
      : null;

    const queryError = [
      ownPetsRes.error,
      petsRes.error,
      savedRes.error,
      requestsRes.error,
      convRes.error,
      convStateRes.error,
      notifRes.error,
      healthRes.error,
      blockedRes.error,
      reportsRes.error,
      stickersError,
    ].find(Boolean);
    if (queryError) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(queryError, 'تعذر تحميل بيانات الحساب من الخادم.'),
      };
    }

    const ownPetRows = (ownPetsRes.data as unknown as DbPetRow[]) || [];
    const publicPetRows = (petsRes.data as unknown as DbPetRow[]) || [];
    const requestRows = (requestsRes.data as unknown as DbContactRequestRow[]) || [];
    const convRows = (convRes.data as unknown as DbConversationRow[]) || [];
    const convStateRows = (convStateRes.data as unknown as DbConversationUserStateRow[]) || [];
    const notifRows = (notifRes.data as unknown as DbNotificationRow[]) || [];
    const savedRows = (savedRes.data as unknown as DbSavedPetRow[]) || [];
    const healthRows = (healthRes.data as unknown as DbHealthRecordRow[]) || [];
    const blockedRows = (blockedRes.data as unknown as DbBlockedUserRow[]) || [];
    const reportRows = (reportsRes.data as unknown as DbReportRow[]) || [];
    const stickerRows = stickersRes.error
      ? []
      : (stickersRes.data as unknown as DbUserCustomStickerRow[]) || [];

    const mergedPetMap = new Map<string, DbPetRow>();
    for (const p of ownPetRows) {
      if (p?.id) mergedPetMap.set(p.id, p);
    }
    for (const p of publicPetRows) {
      if (p?.id && !mergedPetMap.has(p.id)) {
        mergedPetMap.set(p.id, p);
      }
    }

    const referencedPetIds = new Set<string>();
    for (const req of requestRows) {
      if (req.receiver_pet_id && !mergedPetMap.has(req.receiver_pet_id)) {
        referencedPetIds.add(req.receiver_pet_id);
      }
      if (req.sender_pet_id && !mergedPetMap.has(req.sender_pet_id)) {
        referencedPetIds.add(req.sender_pet_id);
      }
    }
    for (const conv of convRows) {
      if (conv.pet_id && !mergedPetMap.has(conv.pet_id)) {
        referencedPetIds.add(conv.pet_id);
      }
    }

    if (referencedPetIds.size > 0) {
      const refPetsRes = await client
        .from('pets')
        .select('*')
        .in('id', Array.from(referencedPetIds).slice(0, 150))
        .is('deleted_at', null);
      if (!refPetsRes.error && Array.isArray(refPetsRes.data)) {
        for (const p of refPetsRes.data as unknown as DbPetRow[]) {
          if (p?.id && !mergedPetMap.has(p.id)) {
            mergedPetMap.set(p.id, p);
          }
        }
      }
    }

    const catalogs = await loadFoundationCatalogs();
    if (!catalogs) {
      return {
        success: false,
        errorMessage: 'تعذر تحميل البيانات المرجعية من قاعدة البيانات.',
      };
    }

    const petRows = Array.from(mergedPetMap.values());
    const allPetIds = petRows.map((p) => p.id);
    const groupPetIds = petRows
      .filter((p) => p.status === 'adoption' && p.adoption_type === 'group')
      .map((p) => p.id);

    const [petPhotosRes, petTraitsRes, groupMembersRes] = await Promise.all([
      fetchTableRowsByInBatches<DbPetPhotoRow>(allPetIds, async (batch) =>
        client
          .from('pet_photos')
          .select('*')
          .in('pet_id', batch)
          .order('sort_order', { ascending: true })
      ),
      fetchTableRowsByInBatches<DbPetTraitRow>(allPetIds, async (batch) =>
        client.from('pet_traits').select('pet_id, trait_id').in('pet_id', batch)
      ),
      fetchTableRowsByInBatches<DbGroupAdoptionMemberRow>(groupPetIds, async (batch) =>
        client
          .from('group_adoption_members')
          .select('*')
          .in('group_pet_id', batch)
          .is('deleted_at', null)
          .order('sort_order', { ascending: true })
      ),
    ]);

    if (petPhotosRes.error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(petPhotosRes.error, 'تعذر تحميل صور الحيوانات من الخادم.'),
      };
    }
    if (petTraitsRes.error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(petTraitsRes.error, 'تعذر تحميل صفات الحيوانات من الخادم.'),
      };
    }
    if (groupMembersRes.error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(groupMembersRes.error, 'تعذر تحميل بيانات التبني الجماعي من الخادم.'),
      };
    }

    const groupMemberRows = groupMembersRes.rows;
    const memberTraitsRes = await fetchTableRowsByInBatches<DbGroupAdoptionMemberTraitRow>(
      groupMemberRows.map((m) => m.id),
      async (batch) =>
        client
          .from('group_adoption_member_traits')
          .select('member_id, trait_id')
          .in('member_id', batch)
    );
    if (memberTraitsRes.error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(
          memberTraitsRes.error,
          'تعذر تحميل صفات حيوانات المجموعة من الخادم.'
        ),
      };
    }

    const photosByPetId = new Map<string, DbPetPhotoRow[]>();
    for (const ph of petPhotosRes.rows) {
      if (!ph?.pet_id) continue;
      const list = photosByPetId.get(ph.pet_id) || [];
      list.push(ph);
      photosByPetId.set(ph.pet_id, list);
    }

    const traitIdsByPetId = new Map<string, string[]>();
    for (const pt of petTraitsRes.rows) {
      if (!pt?.pet_id || !pt?.trait_id) continue;
      const list = traitIdsByPetId.get(pt.pet_id) || [];
      list.push(pt.trait_id);
      traitIdsByPetId.set(pt.pet_id, list);
    }

    const groupMembersByPetId = new Map<string, DbGroupAdoptionMemberRow[]>();
    for (const gm of groupMemberRows) {
      const list = groupMembersByPetId.get(gm.group_pet_id) || [];
      list.push(gm);
      groupMembersByPetId.set(gm.group_pet_id, list);
    }

    const memberTraitsByMemberId = new Map<string, string[]>();
    for (const mt of memberTraitsRes.rows) {
      if (!mt?.member_id || !mt?.trait_id) continue;
      const list = memberTraitsByMemberId.get(mt.member_id) || [];
      list.push(mt.trait_id);
      memberTraitsByMemberId.set(mt.member_id, list);
    }

    const userIdsToFetch = new Set<string>([currentUserId]);
    petRows.forEach((p) => userIdsToFetch.add(p.owner_id));
    requestRows.forEach((r) => {
      if (r.sender_id) userIdsToFetch.add(r.sender_id);
      if (r.receiver_id) userIdsToFetch.add(r.receiver_id);
    });
    convRows.forEach((c) => {
      if (c.user_a_id) userIdsToFetch.add(c.user_a_id);
      if (c.user_b_id) userIdsToFetch.add(c.user_b_id);
    });

    const profilesMap = await fetchProfilesMap(Array.from(userIdsToFetch));
    const phonesMap = await fetchAllowedPhonesMap(profilesMap);

    const allPetsMap = new Map<string, Pet>();
    const userPets: Pet[] = [];
    let userGroupAdoptionListing: Pet | null = null;
    const matingPets: Pet[] = [];
    const adoptionPets: Pet[] = [];

    for (const row of petRows) {
      const mapped = mapDbPetToModel(row, {
        catalogs,
        ownerProfile: profilesMap.get(row.owner_id) || null,
        ownerPhone: phonesMap.get(row.owner_id) || null,
        photos: photosByPetId.get(row.id) || [],
        traitIds: traitIdsByPetId.get(row.id) || [],
        groupMembers: groupMembersByPetId.get(row.id) || [],
        memberTraitsByMemberId,
      });
      allPetsMap.set(mapped.id, mapped);

      if (row.owner_id === currentUserId) {
        if (row.status === 'adoption' && row.adoption_type === 'group') {
          if (!userGroupAdoptionListing) {
            userGroupAdoptionListing = mapped;
          }
        } else {
          userPets.push(mapped);
        }
      } else if (row.status === 'mating') {
        matingPets.push(mapped);
      } else if (row.status === 'adoption') {
        adoptionPets.push(mapped);
      }
    }

    // Fetch messages for visible conversations
    const convStateMap = new Map<string, DbConversationUserStateRow>();
    convStateRows.forEach((s) => convStateMap.set(s.conversation_id, s));

    const visibleConvRows = convRows.filter((c) =>
      isConversationVisibleToUser(convStateMap.get(c.id))
    );

    const messagesByConvId = new Map<string, DbMessageRow[]>();
    if (visibleConvRows.length > 0) {
      // Bound startup message hydration to the 20 most recent visible conversations;
      // remaining conversations keep preview/unread metadata and lazy-load full transcripts on open.
      const startupConvIds = visibleConvRows.slice(0, 20).map((c) => c.id);
      const chunkSize = 40;
      const totalMessageLimit = 400;
      const collectedRows: DbMessageRow[] = [];

      for (let idx = 0; idx < startupConvIds.length && collectedRows.length < totalMessageLimit; idx += chunkSize) {
        const chunkIds = startupConvIds.slice(idx, idx + chunkSize);
        const remainingLimit = totalMessageLimit - collectedRows.length;
        const msgBaseQuery = client
          .from('messages')
          .select('*')
          .in('conversation_id', chunkIds)
          .order('created_at', { ascending: false }) as unknown as {
          order?: (col: string, opts: { ascending: boolean }) => {
            limit: (n: number) => Promise<{ data: unknown; error: unknown }>;
          };
          limit: (n: number) => Promise<{ data: unknown; error: unknown }>;
        };
        const orderedMsgQuery =
          typeof msgBaseQuery.order === 'function'
            ? msgBaseQuery.order('id', { ascending: false })
            : msgBaseQuery;
        const msgRes = await orderedMsgQuery.limit(remainingLimit);
        if (msgRes.error) {
          return {
            success: false,
            errorMessage: getDbErrorMessage(msgRes.error, 'تعذر تحميل رسائل المحادثات من الخادم.'),
          };
        }
        const chunkRows = (msgRes.data as unknown as DbMessageRow[]) || [];
        collectedRows.push(...chunkRows);
      }

      for (const m of collectedRows) {
        const arr = messagesByConvId.get(m.conversation_id) || [];
        arr.push(m);
        messagesByConvId.set(m.conversation_id, arr);
      }
      for (const [, arr] of messagesByConvId) {
        arr.sort((a, b) => {
          const timeDiff = Date.parse(a.created_at) - Date.parse(b.created_at);
          if (timeDiff !== 0) return timeDiff;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
      }
    }

    const allMediaMessageIds: string[] = [];
    for (const arr of messagesByConvId.values()) {
      for (const m of arr) {
        if (!m.deleted_at && m.type !== 'text') {
          allMediaMessageIds.push(m.id);
        }
      }
    }
    const attachmentsByMessageId = await fetchMessageAttachmentsMap(allMediaMessageIds);

    const conversations: Conversation[] = visibleConvRows.map((row) => {
      const otherId =
        (row.user_a_id === currentUserId ? row.user_b_id : row.user_a_id) || '';
      const mappedConv = mapDbConversationToModel(row, currentUserId, {
        userState: convStateMap.get(row.id) || null,
        otherUserProfile: otherId ? profilesMap.get(otherId) || null : null,
        otherUserPhone: otherId ? phonesMap.get(otherId) || null : null,
        pet: row.pet_id ? allPetsMap.get(row.pet_id) || null : null,
        messages: messagesByConvId.get(row.id) || [],
        attachmentsByMessageId,
      });
      // Populate senderName cleanly, preserving 'مستخدم غير متاح' for deleted participants
      const otherName = mappedConv.otherUserName;
      mappedConv.messages = mappedConv.messages.map((m) =>
        m.senderId === 'system'
          ? m
          : m.senderIsDeleted || m.senderId === 'deleted'
            ? { ...m, senderName: DELETED_USER_DISPLAY_NAME }
            : {
                ...m,
                senderName: m.isFromUser
                  ? profilesMap.get(currentUserId)?.name || 'أنت'
                  : otherName,
              }
      );
      return mappedConv;
    });

    await Promise.all(
      conversations.map((conv) => resolveConversationMediaUrls(conv.messages))
    );

    const contactRequests: MappedContactRequest[] = requestRows.map((row) =>
      mapDbContactRequestToModel(row, {
        senderProfile: profilesMap.get(row.sender_id) || null,
        senderPhone: phonesMap.get(row.sender_id) || null,
        senderPet: row.sender_pet_id ? allPetsMap.get(row.sender_pet_id) : undefined,
        receiverPet: allPetsMap.get(row.receiver_pet_id),
      })
    );

    return {
      success: true,
      data: {
        userPets,
        userGroupAdoptionListing,
        matingPets,
        adoptionPets,
        savedPetIds: savedRows.map((s) => s.pet_id),
        contactRequests,
        conversations,
        notifications: notifRows.map(mapDbNotificationToModel),
        healthRecords: healthRows.map(mapDbHealthRecordToModel),
        blockedUsers: blockedRows.map(mapDbBlockedUserToModel),
        reports: reportRows.map(mapDbReportToModel),
        customStickers: stickerRows.map(mapDbCustomStickerToModel),
      },
    };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر تحميل بيانات الحساب من الخادم.'),
    };
  }
}

export async function upsertPetInSupabase(
  pet: Pet,
  ownerId: string,
  opts?: { catalogs?: FoundationCatalogs }
): Promise<SupabaseActionResult<Pet>> {
  const client = getSupabaseClient();
  const uid = resolveCurrentUserIdSync(ownerId);
  if (!client || !uid) {
    return { success: false, errorMessage: 'يجب تسجيل الدخول لحفظ الأليف.' };
  }

  const petUrls = [
    ...(Array.isArray(pet.photos) ? pet.photos : []),
    ...(Array.isArray(pet.sharedGroupPhotos) ? pet.sharedGroupPhotos : []),
    ...(Array.isArray(pet.photoEntries) ? pet.photoEntries.map((entry) => entry?.url) : []),
  ];
  if (petUrls.some((url) => isInlineOrBlobUrl(url))) {
    return {
      success: false,
      errorMessage: 'تعذر حفظ بيانات الأليف قبل رفع جميع الصور إلى مخزن الملفات.',
    };
  }

  try {
    const catalogs = opts?.catalogs || (await loadFoundationCatalogs());
    if (!catalogs) {
      return {
        success: false,
        errorMessage: 'تعذر تحميل البيانات المرجعية من قاعدة البيانات لحفظ الأليف.',
      };
    }

    const petId = isValidUuid(pet.id) ? pet.id : generateUuid();
    const payload = {
      id: petId,
      ...mapPetToDbPayload(pet, uid, catalogs),
    };

    const { data, error } = await client
      .from('pets')
      .upsert(payload, { onConflict: 'id' })
      .select('*')
      .single();

    if (error || !data) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر حفظ بيانات الأليف في قاعدة البيانات.'),
      };
    }

    const photoInserts = buildPetPhotoInsertsForPet(petId, pet);
    const photosSyncRes = await syncParentPetPhotos(client, petId, photoInserts);
    if (!photosSyncRes.success) {
      return { success: false, errorMessage: photosSyncRes.errorMessage };
    }

    const traitIds = resolveTraitIds(catalogs, pet.personality);
    const traitsSyncRes = await syncPetTraits(client, petId, traitIds);
    if (!traitsSyncRes.success) {
      return { success: false, errorMessage: traitsSyncRes.errorMessage };
    }

    const row = data as unknown as DbPetRow;
    return {
      success: true,
      data: {
        ...pet,
        id: row.id,
        ownerId: row.owner_id,
      },
    };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'حدث خطأ أثناء حفظ بيانات الأليف.'),
    };
  }
}

export async function softDeletePetInSupabase(
  petId: string,
  ownerId: string
): Promise<SupabaseActionResult> {
  const client = getSupabaseClient();
  const uid = resolveCurrentUserIdSync(ownerId);
  if (!client || !uid || !isValidUuid(petId)) {
    return { success: false, errorMessage: 'معرف الأليف غير صالح.' };
  }

  try {
    const { data, error } = await client
      .from('pets')
      .update({
        deleted_at: new Date().toISOString(),
        status: 'not_available',
        adoption_type: null,
        also_listed_individually: false,
      })
      .eq('id', petId)
      .eq('owner_id', uid)
      .is('deleted_at', null)
      .select('id')
      .maybeSingle();

    if (error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر حذف الأليف من قاعدة البيانات.'),
      };
    }
    if (!data?.id) {
      return {
        success: false,
        errorMessage: 'ملف الأليف غير موجود أو تم حذفه بالفعل.',
      };
    }
    return { success: true };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر حذف الأليف.'),
    };
  }
}

export async function saveGroupAdoptionInSupabase(params: {
  groupPet: Pet;
  members: GroupAdoptionMember[];
  updatedMemberPets: Pet[];
  revertedMemberPets: Pet[];
  ownerId: string;
  catalogs?: FoundationCatalogs;
}): Promise<SupabaseActionResult<Pet>> {
  const client = getSupabaseClient();
  const uid = resolveCurrentUserIdSync(params.ownerId);
  if (!client || !uid) {
    return { success: false, errorMessage: 'يجب تسجيل الدخول لحفظ التبني الجماعي.' };
  }

  const groupUrls = [
    ...(Array.isArray(params.groupPet.photos) ? params.groupPet.photos : []),
    ...(Array.isArray(params.groupPet.sharedGroupPhotos) ? params.groupPet.sharedGroupPhotos : []),
    ...(Array.isArray(params.groupPet.photoEntries)
      ? params.groupPet.photoEntries.map((entry) => entry?.url)
      : []),
    ...params.members.flatMap((m) => (Array.isArray(m.individualPhotos) ? m.individualPhotos : [])),
    ...params.updatedMemberPets.flatMap((p) => (Array.isArray(p.photos) ? p.photos : [])),
  ];
  if (groupUrls.some((url) => isInlineOrBlobUrl(url))) {
    return {
      success: false,
      errorMessage: 'تعذر حفظ التبني الجماعي قبل رفع جميع الصور إلى مخزن الملفات.',
    };
  }

  try {
    const catalogs = params.catalogs || (await loadFoundationCatalogs());
    if (!catalogs) {
      return {
        success: false,
        errorMessage: 'تعذر تحميل البيانات المرجعية من قاعدة البيانات لحفظ التبني الجماعي.',
      };
    }

    const groupId = isValidUuid(params.groupPet.id) ? params.groupPet.id : generateUuid();
    const normalizedGroupPet: Pet = {
      ...params.groupPet,
      status: 'adoption',
      adoptionType: 'group',
      groupMembers: params.members,
    };
    const groupPayload = {
      id: groupId,
      ...mapPetToDbPayload(normalizedGroupPet, uid, catalogs),
    };

    // 1. Upsert parent group pet listing first (required by validate_group_adoption_member trigger)
    const { error: groupErr } = await client
      .from('pets')
      .upsert(groupPayload, { onConflict: 'id' });
    if (groupErr) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(groupErr, 'تعذر حفظ إعلان التبني الجماعي.'),
      };
    }

    // 1b. Sync collective parent photos & group traits
    const collectivePhotoInserts = buildPetPhotoInsertsForPet(groupId, normalizedGroupPet);
    const parentPhotosRes = await syncParentPetPhotos(client, groupId, collectivePhotoInserts);
    if (!parentPhotosRes.success) {
      return { success: false, errorMessage: parentPhotosRes.errorMessage };
    }
    const parentTraitsRes = await syncPetTraits(
      client,
      groupId,
      resolveTraitIds(catalogs, normalizedGroupPet.personality)
    );
    if (!parentTraitsRes.success) {
      return { success: false, errorMessage: parentTraitsRes.errorMessage };
    }

    // 2. Sync updated and reverted member pets in public.pets + their photos & traits
    for (const memberPet of [...params.updatedMemberPets, ...params.revertedMemberPets]) {
      if (!isValidUuid(memberPet.id)) continue;
      const pPayload = mapPetToDbPayload(memberPet, uid, catalogs);
      const { error: memberPetErr } = await client
        .from('pets')
        .update(pPayload)
        .eq('id', memberPet.id)
        .eq('owner_id', uid);
      if (memberPetErr) {
        return {
          success: false,
          errorMessage: getDbErrorMessage(memberPetErr, 'تعذر تحديث بيانات الحيوانات المرتبطة بالمجموعة.'),
        };
      }
      const mpPhotosRes = await syncParentPetPhotos(
        client,
        memberPet.id,
        buildPetPhotoInsertsForPet(memberPet.id, memberPet)
      );
      if (!mpPhotosRes.success) {
        return { success: false, errorMessage: mpPhotosRes.errorMessage };
      }
      const mpTraitsRes = await syncPetTraits(
        client,
        memberPet.id,
        resolveTraitIds(catalogs, memberPet.personality)
      );
      if (!mpTraitsRes.success) {
        return { success: false, errorMessage: mpTraitsRes.errorMessage };
      }
    }

    // 3. Snapshot previous active member IDs so we can restore them if fresh insert fails
    const prevMembersRes = await client
      .from('group_adoption_members')
      .select('id')
      .eq('group_pet_id', groupId)
      .eq('owner_id', uid)
      .is('deleted_at', null);
    const prevMemberIds =
      !prevMembersRes.error && Array.isArray(prevMembersRes.data)
        ? (prevMembersRes.data as Array<{ id?: string }>)
            .map((r) => r.id)
            .filter((id): id is string => Boolean(id))
        : [];

    // 3b. Soft-delete existing active members (required before re-inserting same linked_pet_id due to uq_gam_group_linked_pet_active)
    const { error: clearMembersErr } = await client
      .from('group_adoption_members')
      .update({ deleted_at: new Date().toISOString() })
      .eq('group_pet_id', groupId)
      .eq('owner_id', uid)
      .is('deleted_at', null);
    if (clearMembersErr) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(clearMembersErr, 'تعذر تحديث أعضاء إعلان التبني الجماعي.'),
      };
    }

    const restorePreviousMembers = async () => {
      if (prevMemberIds.length === 0) return;
      try {
        await client
          .from('group_adoption_members')
          .update({ deleted_at: null })
          .in('id', prevMemberIds)
          .eq('owner_id', uid);
      } catch {
        // Best-effort restore
      }
    };

    // 4. Insert fresh active group_adoption_members + their traits & individual pet_photos
    const preparedMembers = params.members.map((m, idx) => {
      const memberId = generateUuid();
      const mapped = mapGroupMemberToDbInsert(
        m,
        groupId,
        uid,
        idx,
        catalogs,
        isValidUuid(m.petId) && m.petId !== groupId ? m.petId : null
      );
      return {
        memberId,
        source: m,
        insertRow: { id: memberId, ...mapped.row },
        traitIds: mapped.traitIds,
      };
    });

    if (preparedMembers.length > 0) {
      const { error: membersErr } = await client
        .from('group_adoption_members')
        .insert(preparedMembers.map((p) => p.insertRow));
      if (membersErr) {
        await restorePreviousMembers();
        return {
          success: false,
          errorMessage: getDbErrorMessage(membersErr, 'تعذر حفظ حيوانات المجموعة.'),
        };
      }

      const rollbackInsertedMembers = async () => {
        try {
          await client
            .from('group_adoption_members')
            .update({ deleted_at: new Date().toISOString() })
            .in(
              'id',
              preparedMembers.map((p) => p.memberId)
            )
            .eq('owner_id', uid);
        } catch {
          // Best-effort cleanup
        }
        await restorePreviousMembers();
      };

      const memberTraitInserts: DbGroupAdoptionMemberTraitRow[] = [];
      const memberPhotoInserts: DbPetPhotoInsert[] = [];
      for (const prep of preparedMembers) {
        for (const tid of prep.traitIds) {
          memberTraitInserts.push({ member_id: prep.memberId, trait_id: tid });
        }
        memberPhotoInserts.push(
          ...buildPetPhotoInsertsForGroupMember(groupId, prep.memberId, prep.source)
        );
      }

      if (memberTraitInserts.length > 0) {
        const { error: mtErr } = await client
          .from('group_adoption_member_traits')
          .insert(memberTraitInserts);
        if (mtErr) {
          await rollbackInsertedMembers();
          return {
            success: false,
            errorMessage: getDbErrorMessage(mtErr, 'تعذر حفظ صفات حيوانات المجموعة.'),
          };
        }
      }

      if (memberPhotoInserts.length > 0) {
        const { error: mpErr } = await client
          .from('pet_photos')
          .insert(memberPhotoInserts);
        if (mpErr) {
          await rollbackInsertedMembers();
          return {
            success: false,
            errorMessage: getDbErrorMessage(mpErr, 'تعذر حفظ صور حيوانات المجموعة.'),
          };
        }
      }
    }

    return {
      success: true,
      data: {
        ...params.groupPet,
        id: groupId,
        ownerId: uid,
      },
    };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'حدث خطأ أثناء حفظ إعلان التبني الجماعي.'),
    };
  }
}

export async function removeGroupAdoptionInSupabase(params: {
  groupPetId: string;
  ownerId: string;
  updatedPets: Pet[];
  catalogs?: FoundationCatalogs;
}): Promise<SupabaseActionResult> {
  const client = getSupabaseClient();
  const uid = resolveCurrentUserIdSync(params.ownerId);
  if (!client || !uid || !isValidUuid(params.groupPetId)) {
    return { success: false };
  }

  try {
    const validUpdatedPets = params.updatedPets.filter((p) => isValidUuid(p.id));
    const catalogs =
      validUpdatedPets.length > 0
        ? params.catalogs || (await loadFoundationCatalogs())
        : null;
    if (validUpdatedPets.length > 0 && !catalogs) {
      return {
        success: false,
        errorMessage: 'تعذر تحميل البيانات المرجعية لتحديث الحيوانات الفردية.',
      };
    }

    const nowIso = new Date().toISOString();
    // 1. Soft-delete group_adoption_members first
    const { error: membersErr } = await client
      .from('group_adoption_members')
      .update({ deleted_at: nowIso })
      .eq('group_pet_id', params.groupPetId)
      .eq('owner_id', uid)
      .is('deleted_at', null);
    if (membersErr) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(membersErr, 'تعذر إيقاف أعضاء إعلان التبني الجماعي.'),
      };
    }

    // 2. Soft-delete group parent listing
    const { error: groupErr } = await client
      .from('pets')
      .update({
        deleted_at: nowIso,
        status: 'not_available',
        adoption_type: null,
        also_listed_individually: false,
        group_count: null,
        must_adopt_together: false,
      })
      .eq('id', params.groupPetId)
      .eq('owner_id', uid);
    if (groupErr) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(groupErr, 'تعذر إيقاف إعلان التبني الجماعي.'),
      };
    }

    // 3. Update affected individual pets with canonical P2 payload
    if (catalogs) {
      for (const pet of validUpdatedPets) {
        const { error: petErr } = await client
          .from('pets')
          .update(mapPetToDbPayload(pet, uid, catalogs))
          .eq('id', pet.id)
          .eq('owner_id', uid);
        if (petErr) {
          return {
            success: false,
            errorMessage: getDbErrorMessage(
              petErr,
              'تعذر تحديث حالة الحيوانات الفردية بعد إيقاف المجموعة.'
            ),
          };
        }
        const photosRes = await syncParentPetPhotos(
          client,
          pet.id,
          buildPetPhotoInsertsForPet(pet.id, pet)
        );
        if (!photosRes.success) {
          return { success: false, errorMessage: photosRes.errorMessage };
        }
        const traitsRes = await syncPetTraits(
          client,
          pet.id,
          resolveTraitIds(catalogs, pet.personality)
        );
        if (!traitsRes.success) {
          return { success: false, errorMessage: traitsRes.errorMessage };
        }
      }
    }

    return { success: true };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر تحديث إعلان التبني الجماعي.'),
    };
  }
}

export async function toggleSavedPetInSupabase(
  userId: string,
  petId: string,
  shouldSave: boolean
): Promise<SupabaseActionResult> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(userId) || !isValidUuid(petId)) {
    return { success: false };
  }

  try {
    if (shouldSave) {
      const { error } = await client
        .from('saved_pets')
        .insert({ user_id: userId, pet_id: petId });
      if (error) {
        const errCode = String((error as { code?: unknown }).code || '').trim();
        const errMsg = String((error as { message?: unknown }).message || '').toLowerCase();
        if (errCode === '23505' || errMsg.includes('duplicate key')) {
          return { success: true };
        }
        return { success: false, errorMessage: getDbErrorMessage(error, 'تعذر حفظ الأليف.') };
      }
    } else {
      const { error } = await client
        .from('saved_pets')
        .delete()
        .eq('user_id', userId)
        .eq('pet_id', petId);
      if (error) {
        return { success: false, errorMessage: getDbErrorMessage(error, 'تعذر إزالة الأليف.') };
      }
    }
    return { success: true };
  } catch (err) {
    return { success: false, errorMessage: getDbErrorMessage(err, 'تعذر تحديث المحفوظات.') };
  }
}

export async function createContactRequestInSupabase(input: {
  id?: string;
  senderId: string;
  receiverId: string;
  senderPetId?: string | null;
  receiverPetId: string;
  type: 'mating' | 'adoption';
  message: string;
}): Promise<SupabaseActionResult<DbContactRequestRow>> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(input.senderId) || !isValidUuid(input.receiverId) || !isValidUuid(input.receiverPetId)) {
    return { success: false, errorMessage: 'بيانات الطلب غير مكتملة.' };
  }

  try {
    const reqId = input.id && isValidUuid(input.id) ? input.id : generateUuid();
    const payload = {
      id: reqId,
      ...mapContactRequestToDbInsert({
        senderId: input.senderId,
        receiverId: input.receiverId,
        senderPetId:
          input.senderPetId && isValidUuid(input.senderPetId) ? input.senderPetId : null,
        receiverPetId: input.receiverPetId,
        type: input.type,
        message: input.message,
      }),
    };

    const { data, error } = await client
      .from('contact_requests')
      .insert(payload)
      .select('*')
      .single();

    if (error || !data) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر إرسال طلب التواصل. حاول مرة أخرى.'),
      };
    }

    return { success: true, data: data as unknown as DbContactRequestRow };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر إرسال طلب التواصل.'),
    };
  }
}

export async function respondContactRequestInSupabase(
  requestId: string,
  receiverId: string,
  nextStatus: 'accepted' | 'rejected'
): Promise<SupabaseActionResult<{ conversationId?: string }>> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(requestId) || !isValidUuid(receiverId)) {
    return { success: false, errorMessage: 'بيانات الطلب غير صالحة.' };
  }

  try {
    const { data: updatedRow, error } = await client
      .from('contact_requests')
      .update({ status: nextStatus })
      .eq('id', requestId)
      .eq('receiver_id', receiverId)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر تحديث حالة الطلب.'),
      };
    }

    if (!(updatedRow as { id?: string } | null)?.id) {
      return {
        success: false,
        errorMessage: 'الطلب ده اتعالج بالفعل أو اتسحب من المرسل.',
      };
    }

    if (nextStatus === 'accepted') {
      const { data: convRow } = await client
        .from('conversations')
        .select('id')
        .eq('request_id', requestId)
        .maybeSingle();
      return {
        success: true,
        data: { conversationId: (convRow as { id?: string } | null)?.id },
      };
    }

    return { success: true };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر تحديث حالة الطلب.'),
    };
  }
}

export async function withdrawContactRequestInSupabase(
  requestId: string,
  senderId: string
): Promise<SupabaseActionResult> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(requestId) || !isValidUuid(senderId)) {
    return { success: false, errorMessage: 'بيانات الطلب غير صالحة.' };
  }

  try {
    const { data: updatedRow, error } = await client
      .from('contact_requests')
      .update({ status: 'withdrawn' })
      .eq('id', requestId)
      .eq('sender_id', senderId)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (error) {
      return { success: false, errorMessage: getDbErrorMessage(error, 'تعذر سحب الطلب.') };
    }
    if (!(updatedRow as { id?: string } | null)?.id) {
      return {
        success: false,
        errorMessage: 'الطلب ده اتعالج بالفعل ومش متاح سحبه دلوقتي.',
      };
    }
    return { success: true };
  } catch (err) {
    return { success: false, errorMessage: getDbErrorMessage(err, 'تعذر سحب الطلب.') };
  }
}

export async function markContactRequestCelebratedInSupabase(
  requestId: string,
  senderId: string
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(requestId) || !isValidUuid(senderId)) return;
  try {
    await client
      .from('contact_requests')
      .update({ celebrated: true })
      .eq('id', requestId)
      .eq('sender_id', senderId)
      .eq('status', 'accepted');
  } catch {
    // Non-critical celebration flag
  }
}

export async function markConversationWelcomeCelebratedInSupabase(
  conversationId: string,
  userId: string
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(conversationId) || !isValidUuid(userId)) return;
  try {
    await client
      .from('conversation_participants')
      .update({ welcome_celebrated: true })
      .eq('conversation_id', conversationId)
      .eq('user_id', userId);
  } catch {
    // Non-fatal if offline or transient network error
  }
}

export async function sendMessageInSupabase(params: {
  id?: string;
  conversationId: string;
  senderId: string;
  message: ChatMessage;
}): Promise<SupabaseActionResult<ChatMessage>> {
  return sendExtendedChatMessageInSupabase(params);
}

export async function markConversationReadInSupabase(conversationId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(conversationId)) return;
  try {
    await client.rpc('mark_conversation_read', { p_conversation_id: conversationId });
  } catch {
    // Ignore RPC error when offline
  }
}

export async function hideConversationInSupabase(conversationId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(conversationId)) return;
  try {
    await client.rpc('hide_conversation_for_me', { p_conversation_id: conversationId });
  } catch {
    // Ignore RPC error
  }
}

export async function setConversationPinnedInSupabase(
  conversationId: string,
  userId: string,
  pinned: boolean
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(conversationId) || !isValidUuid(userId)) return;
  try {
    await client
      .from('conversation_participants')
      .update({
        is_pinned: pinned,
        pinned_at: pinned ? new Date().toISOString() : null,
      })
      .eq('conversation_id', conversationId)
      .eq('user_id', userId);
  } catch {
    // Ignore pin update error
  }
}

export async function markNotificationsReadInSupabase(
  userId: string,
  notificationIds: string[]
): Promise<void> {
  const client = getSupabaseClient();
  const validIds = notificationIds.filter((id) => isValidUuid(id));
  if (!client || !isValidUuid(userId) || validIds.length === 0) return;
  try {
    await client
      .from('notifications')
      .update({ read: true })
      .eq('user_id', userId)
      .in('id', validIds);
  } catch {
    // Ignore notification sync error
  }
}

export async function dismissNotificationInSupabase(
  userId: string,
  notificationId: string
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(userId) || !isValidUuid(notificationId)) return;
  try {
    await client
      .from('notifications')
      .update({ dismissed: true, read: true })
      .eq('user_id', userId)
      .eq('id', notificationId);
  } catch {
    // Ignore dismiss sync error
  }
}

export async function addHealthRecordInSupabase(
  record: Omit<HealthRecordItem, 'id'>,
  ownerId: string
): Promise<SupabaseActionResult<HealthRecordItem>> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(ownerId) || !isValidUuid(record.petId)) {
    return { success: false, errorMessage: 'بيانات السجل الصحي غير صالحة.' };
  }
  try {
    const id = generateUuid();
    const { data, error } = await client
      .from('pet_health_records')
      .insert({ id, ...mapHealthRecordToDbPayload(record, ownerId) })
      .select('*')
      .single();
    if (error || !data) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر حفظ السجل الصحي.'),
      };
    }
    return {
      success: true,
      data: mapDbHealthRecordToModel(data as unknown as DbHealthRecordRow),
    };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر حفظ السجل الصحي.'),
    };
  }
}

export async function syncBlockInSupabase(
  blockerId: string,
  entry: BlockedUser,
  unblock: boolean,
  onResult?: (result: SupabaseActionResult) => void
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(blockerId) || !isValidUuid(entry.userId)) {
    onResult?.({ success: false, errorMessage: 'بيانات الحظر غير صالحة.' });
    return;
  }
  try {
    if (unblock) {
      const { error } = await client
        .from('blocked_users')
        .delete()
        .eq('blocker_id', blockerId)
        .eq('blocked_id', entry.userId);
      if (error) {
        onResult?.({
          success: false,
          errorMessage: getDbErrorMessage(error, 'تعذر إلغاء الحظر على السيرفر.'),
        });
        return;
      }
      onResult?.({ success: true });
    } else {
      const { error } = await client.from('blocked_users').insert({
        blocker_id: blockerId,
        blocked_id: entry.userId,
        pet_name_context: entry.petName || null,
      });
      if (error) {
        const errCode = String((error as { code?: unknown }).code || '').trim();
        const errMsg = String((error as { message?: unknown }).message || '').toLowerCase();
        if (errCode !== '23505' && !errMsg.includes('duplicate key')) {
          console.warn('[Meow] Failed to sync block entry:', error);
          onResult?.({
            success: false,
            errorMessage: getDbErrorMessage(error, 'تعذر حفظ الحظر على السيرفر.'),
          });
          return;
        }
      }
      onResult?.({ success: true });
    }
  } catch (err) {
    onResult?.({
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر مزامنة الحظر مع السيرفر.'),
    });
  }
}

export interface AdminEmailNotificationInvokeResult {
  emailSent: boolean;
  alreadySent?: boolean;
  emailStatus: 'sent' | 'failed' | 'pending';
  retryable: boolean;
  warningMessage?: string;
}

async function invokeAdminEmailNotification(
  client: NonNullable<ReturnType<typeof getSupabaseClient>>,
  params: {
    kind: 'report' | 'support';
    recordId: string;
  }
): Promise<AdminEmailNotificationInvokeResult> {
  const isReport = params.kind === 'report';
  const savedLabel = isReport
    ? 'اتحفظ بلاغك في قاعدة البيانات بنجاح'
    : 'اتحفظت رسالتك في نظام الدعم بنجاح';

  if (typeof client.functions?.invoke !== 'function') {
    return {
      emailSent: false,
      emailStatus: 'pending',
      retryable: true,
      warningMessage: `${savedLabel}، وهيتراجع في أقرب وقت.`,
    };
  }

  try {
    const payload = isReport
      ? { kind: 'report', recordId: params.recordId, reportId: params.recordId }
      : { kind: 'support', recordId: params.recordId, supportMessageId: params.recordId };

    const fnRes = await client.functions.invoke('send-support-email', {
      body: payload,
    });
    const fnBody = fnRes.data as {
      ok?: boolean;
      alreadySent?: boolean;
      emailStatus?: string;
      error?: string;
    } | null;

    if (!fnRes.error && fnBody?.ok === true) {
      return {
        emailSent: true,
        alreadySent: Boolean(fnBody.alreadySent),
        emailStatus: 'sent',
        retryable: false,
      };
    }

    const fnStatus = Number(
      (fnRes.error as { context?: { status?: number }; status?: number } | null)?.context?.status ??
        (fnRes.error as { status?: number } | null)?.status ??
        0
    );

    if (fnStatus === 503 || fnStatus === 404) {
      return {
        emailSent: false,
        emailStatus: 'failed',
        retryable: true,
        warningMessage: isReport
          ? 'اتحفظ بلاغك في قاعدة البيانات، بس إرسال إشعار البريد للإدارة لسه بيتفعل من إعدادات السيرفر.'
          : 'اتحفظت رسالتك عند فريق الدعم، بس إرسال الإيميل الفوري لسه بيتفعل من إعدادات السيرفر.',
      };
    }

    return {
      emailSent: false,
      emailStatus: 'failed',
      retryable: true,
      warningMessage: `${savedLabel}، لكن تعذر إرسال إشعار البريد حالياً وتقدر تعيد المحاولة.`,
    };
  } catch {
    return {
      emailSent: false,
      emailStatus: 'failed',
      retryable: true,
      warningMessage: `${savedLabel}، لكن تعذر إرسال إشعار البريد حالياً وتقدر تعيد المحاولة.`,
    };
  }
}

export async function retryAdminEmailNotificationInSupabase(
  kind: 'report' | 'support',
  recordId: string
): Promise<AdminEmailNotificationInvokeResult> {
  if (!isSupabaseConfigured() || !isValidUuid(recordId)) {
    return {
      emailSent: false,
      emailStatus: 'failed',
      retryable: true,
      warningMessage: 'تعذر إعادة إرسال الإشعار حالياً.',
    };
  }
  const client = getSupabaseClient();
  if (!client) {
    return {
      emailSent: false,
      emailStatus: 'failed',
      retryable: true,
      warningMessage: 'تعذر الاتصال بالخادم لإعادة إرسال الإشعار.',
    };
  }
  return invokeAdminEmailNotification(client, { kind, recordId });
}

export interface CreateReportActionResult extends ReportRecord {
  emailSent: boolean;
  emailStatus: 'sent' | 'failed' | 'pending';
  warningMessage?: string;
}

export async function createReportInSupabase(
  reporterId: string,
  report: ReportRecord
): Promise<SupabaseActionResult<CreateReportActionResult>> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(reporterId) || !isValidUuid(report.targetUserId)) {
    return { success: false, errorMessage: 'بيانات البلاغ غير مكتملة.' };
  }
  try {
    const catalogs = await loadFoundationCatalogs();
    const resolvedReasonId =
      resolveReportReasonId(catalogs, report.reason, report.targetType) ||
      resolveReportReasonId(catalogs, report.reasonLabel, report.targetType) ||
      resolveReportReasonId(catalogs, 'other', report.targetType);
    if (!resolvedReasonId) {
      return {
        success: false,
        errorMessage: 'تعذر تحديد سبب البلاغ من إعدادات قاعدة البيانات.',
      };
    }

    const reportId = isValidUuid(report.id) ? report.id : generateUuid();
    const extendedPayload: Record<string, unknown> = {
      id: reportId,
      reporter_id: reporterId,
      target_user_id: report.targetUserId,
      target_user_name_snapshot: (report.targetUserName || '').trim(),
      target_type: report.targetType,
      pet_id: report.petId && isValidUuid(report.petId) ? report.petId : null,
      conversation_id:
        report.conversationId && isValidUuid(report.conversationId)
          ? report.conversationId
          : null,
      reason_id: resolvedReasonId,
      details: report.details || '',
      status: 'pending_review',
    };
    const cleanAttachmentPath = (report.attachmentPath || '').trim();
    if (cleanAttachmentPath) {
      extendedPayload.attachment_bucket = 'report-attachments';
      extendedPayload.attachment_path = cleanAttachmentPath;
    }
    if (report.reportedMessageId && isValidUuid(report.reportedMessageId)) {
      extendedPayload.reported_message_id = report.reportedMessageId;
    }

    const { data, error } = await client
      .from('reports')
      .insert(extendedPayload)
      .select('*')
      .single();

    if (error || !data) {
      const rawMsg = String((error as { message?: string } | null)?.message || '').toLowerCase();
      if (rawMsg.includes('too many reports')) {
        return {
          success: false,
          errorMessage: 'بعت بلاغات كتير في وقت قصير. استنى شوية وبعدين جرب تاني.',
        };
      }
      if (rawMsg.includes('duplicate report')) {
        return {
          success: false,
          errorMessage: 'انت بعت نفس البلاغ ده بالفعل من لحظات.',
        };
      }
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر إرسال البلاغ.'),
      };
    }

    const mapped = mapDbReportToModel(data as unknown as DbReportRow);
    const notifyRes = await invokeAdminEmailNotification(client, {
      kind: 'report',
      recordId: mapped.id,
    });

    return {
      success: true,
      data: {
        ...mapped,
        emailSent: notifyRes.emailSent,
        emailStatus: notifyRes.emailStatus,
        emailNotified: notifyRes.emailSent,
        warningMessage: notifyRes.warningMessage,
      },
    };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر إرسال البلاغ.'),
    };
  }
}

export async function submitSupportMessageToSupabase(input: {
  userId: string;
  senderName: string;
  senderEmail: string;
  senderPhone: string;
  subject: string;
  message: string;
  category?: string;
  attachmentPath?: string | null;
}): Promise<
  SupabaseActionResult<{
    id: string;
    emailSent?: boolean;
    emailStatus?: 'sent' | 'failed' | 'pending';
    warningMessage?: string;
  }>
> {
  if (!isSupabaseConfigured()) {
    return { success: false, errorMessage: 'خدمة التواصل غير متصلة بقاعدة البيانات حالياً.' };
  }
  const client = getSupabaseClient();
  if (!client || !isValidUuid(input.userId)) {
    return { success: false, errorMessage: 'يرجى تسجيل الدخول أولاً لإرسال رسالة إلى الدعم.' };
  }

  try {
    const catalogs = await loadFoundationCatalogs();
    const resolvedCategoryId = resolveSupportCategoryId(catalogs, input.category);
    if (!resolvedCategoryId) {
      return {
        success: false,
        errorMessage: 'تعذر تحديد تصنيف رسالة الدعم من إعدادات قاعدة البيانات.',
      };
    }

    const legacyMapped = mapContactFormToSupportInsert(input);
    const payload: Record<string, unknown> = {
      user_id: legacyMapped.user_id,
      category_id: resolvedCategoryId,
      sender_name: legacyMapped.sender_name,
      reply_email: legacyMapped.sender_email,
      sender_phone: legacyMapped.sender_phone,
      subject: legacyMapped.subject,
      message: legacyMapped.message,
    };
    if (legacyMapped.attachment_path) {
      payload.attachment_bucket = 'support-attachments';
      payload.attachment_path = legacyMapped.attachment_path;
    }
    const { data, error } = await client
      .from('support_messages')
      .insert(payload)
      .select('id')
      .single();

    if (error || !data) {
      const rawMsg = String((error as { message?: string } | null)?.message || '').toLowerCase();
      if (rawMsg.includes('too many support messages')) {
        return {
          success: false,
          errorMessage: 'بعت رسايل كتير في وقت قصير. استنى شوية وبعدين جرب تاني.',
        };
      }
      if (rawMsg.includes('duplicate support message')) {
        return {
          success: false,
          errorMessage: 'انت بعت نفس الرسالة بالفعل من لحظات.',
        };
      }
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'ماقدرناش نبعت رسالتك لفريق الدعم. جرب تاني بعد شوية.'),
      };
    }

    const supportMessageId = String((data as { id: string }).id);
    const notifyRes = await invokeAdminEmailNotification(client, {
      kind: 'support',
      recordId: supportMessageId,
    });

    return {
      success: true,
      data: {
        id: supportMessageId,
        emailSent: notifyRes.emailSent,
        emailStatus: notifyRes.emailStatus,
        warningMessage: notifyRes.warningMessage,
      },
    };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'حدث خطأ أثناء إرسال الرسالة.'),
    };
  }
}

export async function addCustomStickerInSupabase(params: {
  userId: string;
  imageUrl: string;
  title?: string;
}): Promise<SupabaseActionResult<CustomStickerModel>> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(params.userId)) {
    return { success: false, errorMessage: 'يجب تسجيل الدخول لحفظ الملصقات.' };
  }
  if (isInlineOrBlobUrl(params.imageUrl)) {
    return {
      success: false,
      errorMessage: 'تعذر حفظ الملصق قبل رفع صورته إلى مخزن الملفات.',
    };
  }
  try {
    const id = generateUuid();
    const { data, error } = await client
      .from('user_custom_stickers')
      .insert({
        id,
        ...mapCustomStickerToDbInsert({
          userId: params.userId,
          imageUrl: params.imageUrl,
          title: params.title,
        }),
      })
      .select('*')
      .single();

    if (error || !data) {
      if (isMissingRelationError(error)) {
        return {
          success: false,
          errorMessage: 'ميزة الملصقات المخصصة غير مفعّلة حاليًا.',
        };
      }
      return {
        success: false,
        errorMessage: getDbErrorMessage(error, 'تعذر حفظ الملصق المخصص.'),
      };
    }

    return {
      success: true,
      data: mapDbCustomStickerToModel(data as unknown as DbUserCustomStickerRow),
    };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر حفظ الملصق المخصص.'),
    };
  }
}

export async function deleteCustomStickerInSupabase(
  userId: string,
  stickerId: string
): Promise<SupabaseActionResult> {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(userId) || !isValidUuid(stickerId)) {
    return { success: false };
  }
  try {
    const { error } = await client
      .from('user_custom_stickers')
      .delete()
      .eq('id', stickerId)
      .eq('user_id', userId);
    if (error) {
      if (isMissingRelationError(error)) {
        return {
          success: false,
          errorMessage: 'ميزة الملصقات المخصصة غير مفعّلة حاليًا.',
        };
      }
      return { success: false, errorMessage: getDbErrorMessage(error, 'تعذر حذف الملصق.') };
    }
    return { success: true };
  } catch (err) {
    return { success: false, errorMessage: getDbErrorMessage(err, 'تعذر حذف الملصق.') };
  }
}

export interface ConversationMessageCursor {
  createdAt: string;
  id: string;
}

export interface FetchConversationMessagesResult extends SupabaseActionResult<ChatMessage[]> {
  hasMore?: boolean;
  oldestCreatedAt?: string | null;
  oldestCursor?: ConversationMessageCursor | null;
}

const SAFE_CURSOR_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export async function fetchConversationMessagesInSupabase(
  conversationId: string,
  currentUserId: string,
  options?: {
    otherUserName?: string;
    currentUserName?: string;
    limit?: number;
    beforeCursor?: ConversationMessageCursor | null;
    beforeCreatedAt?: string;
  }
): Promise<FetchConversationMessagesResult> {
  if (!isSupabaseConfigured()) {
    return { success: false, errorMessage: 'Supabase غير مُعد.' };
  }
  const client = getSupabaseClient();
  if (!client || !isValidUuid(conversationId) || !isValidUuid(currentUserId)) {
    return { success: false, errorMessage: 'بيانات المحادثة غير صالحة.' };
  }

  const pageSize = Math.min(Math.max(Number(options?.limit) || 100, 1), 400);
  const fetchLimit = pageSize + 1;

  try {
    let msgQuery = client
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId);

    const rawBeforeCursor = options?.beforeCursor;
    const hasValidCompositeCursor = Boolean(
      rawBeforeCursor &&
        typeof rawBeforeCursor.createdAt === 'string' &&
        !Number.isNaN(Date.parse(rawBeforeCursor.createdAt)) &&
        typeof rawBeforeCursor.id === 'string' &&
        SAFE_CURSOR_ID_REGEX.test(rawBeforeCursor.id.trim())
    );

    if (hasValidCompositeCursor && rawBeforeCursor) {
      const cleanCreatedAt = rawBeforeCursor.createdAt.trim();
      const cleanId = rawBeforeCursor.id.trim();
      if (typeof (msgQuery as { or?: unknown }).or === 'function') {
        // PostgREST composite cursor: (created_at, id) < (cursor.createdAt, cursor.id)
        msgQuery = (msgQuery as unknown as {
          or: (filter: string) => typeof msgQuery;
        }).or(
          `created_at.lt.${cleanCreatedAt},and(created_at.eq.${cleanCreatedAt},id.lt.${cleanId})`
        );
      } else if (typeof (msgQuery as { lt?: unknown }).lt === 'function') {
        msgQuery = (msgQuery as unknown as {
          lt: (col: string, val: string) => typeof msgQuery;
        }).lt('created_at', cleanCreatedAt);
      }
    } else if (
      options?.beforeCreatedAt &&
      !Number.isNaN(Date.parse(options.beforeCreatedAt)) &&
      typeof (msgQuery as { lt?: unknown }).lt === 'function'
    ) {
      msgQuery = (msgQuery as unknown as {
        lt: (col: string, val: string) => typeof msgQuery;
      }).lt('created_at', options.beforeCreatedAt);
    }

    const orderedPrimary = msgQuery.order('created_at', { ascending: false }) as typeof msgQuery & {
      order?: (col: string, opts: { ascending: boolean }) => typeof msgQuery;
    };
    const finalMsgQuery =
      typeof orderedPrimary.order === 'function'
        ? orderedPrimary.order('id', { ascending: false })
        : orderedPrimary;

    const [stateRes, msgRes] = await Promise.all([
      client
        .from('conversation_participants')
        .select('*')
        .eq('conversation_id', conversationId)
        .eq('user_id', currentUserId)
        .maybeSingle(),
      finalMsgQuery.limit(fetchLimit),
    ]);

    if (msgRes.error) {
      return {
        success: false,
        errorMessage: getDbErrorMessage(msgRes.error, 'تعذر تحديث رسائل المحادثة.'),
      };
    }

    const userState = (!stateRes.error
      ? (stateRes.data as unknown as DbConversationUserStateRow | null)
      : null);
    const fetchedDescRows = (msgRes.data as unknown as DbMessageRow[]) || [];
    const hasMoreRaw = fetchedDescRows.length > pageSize;
    const pageRowsDesc = hasMoreRaw ? fetchedDescRows.slice(0, pageSize) : fetchedDescRows;
    const pageRowsAsc = [...pageRowsDesc].sort((a, b) => {
      const timeDiff = Date.parse(a.created_at) - Date.parse(b.created_at);
      if (timeDiff !== 0) return timeDiff;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    const visibleRows = filterVisibleMessagesForUserState(pageRowsAsc, userState);
    const hasMore =
      hasMoreRaw && visibleRows.length > 0 && visibleRows.length === pageRowsAsc.length;
    const oldestRow = visibleRows[0] ?? null;
    const oldestCursor: ConversationMessageCursor | null = oldestRow
      ? { createdAt: oldestRow.created_at, id: oldestRow.id }
      : null;
    const oldestCreatedAt = oldestCursor?.createdAt ?? null;

    const mediaMsgIds = visibleRows
      .filter((r) => !r.deleted_at && r.type !== 'text')
      .map((r) => r.id);
    const attachmentsByMessageId = await fetchMessageAttachmentsMap(mediaMsgIds);

    const mapped = visibleRows.map((row) => {
      const msg = mapDbMessageToModel(
        row,
        currentUserId,
        attachmentsByMessageId.get(row.id)
      );
      if (msg.senderId !== 'system') {
        msg.senderName = msg.isFromUser
          ? options?.currentUserName || 'أنت'
          : options?.otherUserName || 'مستخدم Meow';
      }
      return msg;
    });

    await resolveConversationMediaUrls(mapped);
    return {
      success: true,
      data: mapped,
      hasMore,
      oldestCreatedAt,
      oldestCursor,
    };
  } catch (err) {
    return {
      success: false,
      errorMessage: getDbErrorMessage(err, 'تعذر تحديث رسائل المحادثة.'),
    };
  }
}

export function updateRealtimeAuthToken(accessToken?: string | null): void {
  if (!isSupabaseConfigured()) return;
  const token = (accessToken || '').trim();
  if (!token) return;
  try {
    const client = getSupabaseClient();
    if (!client) return;
    const realtime = (client as unknown as {
      realtime?: { setAuth?: (jwt: string) => void | Promise<void> };
    }).realtime;
    if (realtime && typeof realtime.setAuth === 'function') {
      void realtime.setAuth(token);
    }
  } catch {
    // Ignore errors when realtime client is unavailable
  }
}

export interface SupabaseRealtimeHandlers {
  conversationIds?: string[];
  onMessageEvent?: (eventType: 'INSERT' | 'UPDATE', row: DbMessageRow) => void;
  onMessageReactionEvent?: (messageId: string) => void;
  onConversationEvent?: (eventType: string) => void;
  onConversationUserStateEvent?: (row: DbConversationUserStateRow) => void;
  onContactRequestEvent?: () => void;
  onNotificationEvent?: () => void;
  onReconnectCatchup?: () => void;
}

let realtimeChannelCounter = 0;

const REALTIME_CONV_FILTER_CHUNK_SIZE = 100;
const REALTIME_MAX_MSG_CHUNKS_PER_CHANNEL = 8;

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function subscribeToSupabaseWorkspaceRealtime(
  userId: string,
  onWorkspaceChange: () => void,
  handlers?: SupabaseRealtimeHandlers
): () => void {
  const client = getSupabaseClient();
  if (!client || !isValidUuid(userId) || typeof client.channel !== 'function') {
    return () => {};
  }

  let disposed = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;
  let hasSubscribedOnce = false;
  let activeChannels: RealtimeChannel[] = [];
  let activeChannelGeneration = 0;

  const triggerRefresh = () => {
    if (disposed) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (!disposed) onWorkspaceChange();
    }, 300);
  };

  const cleanupChannels = () => {
    activeChannelGeneration += 1;
    const prevChannels = activeChannels;
    activeChannels = [];
    if (typeof client.removeChannel === 'function') {
      for (const ch of prevChannels) {
        void client.removeChannel(ch);
      }
    }
  };

  const scheduleReconnect = () => {
    if (disposed || reconnectTimer) return;
    const delays = [1000, 2000, 5000, 10000, 30000];
    const delay = delays[Math.min(retryAttempt, delays.length - 1)];
    retryAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!disposed) {
        void connect();
      }
    }, delay);
  };

  const connect = async () => {
    if (disposed) return;
    cleanupChannels();
    const generationAtConnect = activeChannelGeneration;

    try {
      if (typeof client.auth?.getSession === 'function') {
        const { data } = await client.auth.getSession();
        if (disposed || generationAtConnect !== activeChannelGeneration) return;
        if (data?.session?.access_token) {
          updateRealtimeAuthToken(data.session.access_token);
        }
      }
    } catch {
      // Non-fatal: continue with current Realtime auth token
    }

    if (disposed || generationAtConnect !== activeChannelGeneration) return;

    try {
      realtimeChannelCounter += 1;
      const baseTopic = `meow_workspace_${userId}_${realtimeChannelCounter}`;
      const primaryChannel = client
        .channel(baseTopic)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'message_reactions' },
          (payload) => {
            const row = (payload as unknown as {
              new?: { message_id?: string };
              old?: { message_id?: string };
            });
            const messageId = row.new?.message_id || row.old?.message_id;
            if (messageId && handlers?.onMessageReactionEvent) {
              handlers.onMessageReactionEvent(messageId);
            } else {
              triggerRefresh();
            }
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'contact_requests', filter: `receiver_id=eq.${userId}` },
          () => {
            if (handlers?.onContactRequestEvent) {
              handlers.onContactRequestEvent();
            } else {
              triggerRefresh();
            }
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'contact_requests', filter: `sender_id=eq.${userId}` },
          () => {
            if (handlers?.onContactRequestEvent) {
              handlers.onContactRequestEvent();
            } else {
              triggerRefresh();
            }
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
          () => {
            if (handlers?.onNotificationEvent) {
              handlers.onNotificationEvent();
            } else {
              triggerRefresh();
            }
          }
        );

      const attachMessageListeners = (targetChannel: RealtimeChannel, convFilter?: string) => {
        const insertCfg = convFilter
          ? { event: 'INSERT' as const, schema: 'public', table: 'messages', filter: convFilter }
          : { event: 'INSERT' as const, schema: 'public', table: 'messages' };
        const updateCfg = convFilter
          ? { event: 'UPDATE' as const, schema: 'public', table: 'messages', filter: convFilter }
          : { event: 'UPDATE' as const, schema: 'public', table: 'messages' };

        targetChannel
          .on('postgres_changes', insertCfg, (payload) => {
            const row = (payload as unknown as { new?: DbMessageRow }).new;
            if (row && handlers?.onMessageEvent) {
              handlers.onMessageEvent('INSERT', row);
            } else {
              triggerRefresh();
            }
          })
          .on('postgres_changes', updateCfg, (payload) => {
            const row = (payload as unknown as { new?: DbMessageRow }).new;
            if (row && handlers?.onMessageEvent) {
              handlers.onMessageEvent('UPDATE', row);
            } else {
              triggerRefresh();
            }
          });
      };

      const hasExplicitConversationIds = Array.isArray(handlers?.conversationIds);
      const filteredConversationIds = hasExplicitConversationIds
        ? Array.from(new Set(handlers!.conversationIds!.filter((id) => isValidUuid(id)))).sort()
        : null;

      const overflowMessageChannels: RealtimeChannel[] = [];
      if (filteredConversationIds === null) {
        attachMessageListeners(primaryChannel);
      } else if (filteredConversationIds.length > 0) {
        const idChunks = chunkArray(filteredConversationIds, REALTIME_CONV_FILTER_CHUNK_SIZE);
        const primaryChunks = idChunks.slice(0, REALTIME_MAX_MSG_CHUNKS_PER_CHANNEL);
        for (const chunk of primaryChunks) {
          attachMessageListeners(primaryChannel, `conversation_id=in.(${chunk.join(',')})`);
        }

        const remainingChunks = idChunks.slice(REALTIME_MAX_MSG_CHUNKS_PER_CHANNEL);
        if (remainingChunks.length > 0) {
          const channelGroups = chunkArray(remainingChunks, REALTIME_MAX_MSG_CHUNKS_PER_CHANNEL);
          channelGroups.forEach((group, shardIdx) => {
            const shardChannel = client.channel(`${baseTopic}_msg_${shardIdx + 1}`);
            for (const chunk of group) {
              attachMessageListeners(shardChannel, `conversation_id=in.(${chunk.join(',')})`);
            }
            overflowMessageChannels.push(shardChannel);
          });
        }
      }

      primaryChannel
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'conversation_participants', filter: `user_id=eq.${userId}` },
          (payload) => {
            const row = (payload as unknown as { new?: DbConversationUserStateRow }).new;
            if (row && handlers?.onConversationUserStateEvent) {
              handlers.onConversationUserStateEvent(row);
            } else {
              triggerRefresh();
            }
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'conversations', filter: `user_a_id=eq.${userId}` },
          (payload) => {
            if (handlers?.onConversationEvent) {
              handlers.onConversationEvent((payload as { eventType?: string }).eventType || '*');
            } else {
              triggerRefresh();
            }
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'conversations', filter: `user_b_id=eq.${userId}` },
          (payload) => {
            if (handlers?.onConversationEvent) {
              handlers.onConversationEvent((payload as { eventType?: string }).eventType || '*');
            } else {
              triggerRefresh();
            }
          }
        );

      const nextChannelSet = [primaryChannel, ...overflowMessageChannels];
      activeChannels = nextChannelSet;
      const isCurrentChannelSet = () =>
        !disposed && generationAtConnect === activeChannelGeneration;

      const handleChannelStatus = (
        isPrimary: boolean,
        status: string,
        err?: unknown
      ) => {
        if (!isCurrentChannelSet()) return;
        if (status === 'SUBSCRIBED') {
          if (isPrimary) {
            if (import.meta.env.DEV) {
              console.info('[Meow Realtime] SUBSCRIBED');
            }
            const isReconnect = hasSubscribedOnce || retryAttempt > 0;
            hasSubscribedOnce = true;
            retryAttempt = 0;
            if (isReconnect) {
              if (handlers?.onReconnectCatchup) {
                handlers.onReconnectCatchup();
              } else {
                triggerRefresh();
              }
            }
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          const safeErrMsg =
            err instanceof Error ? err.message : typeof err === 'string' ? err : '';
          console.warn(
            `[Meow Realtime] subscription ${status}${safeErrMsg ? `: ${safeErrMsg}` : ''}`
          );
          scheduleReconnect();
        } else if (status === 'CLOSED') {
          scheduleReconnect();
        }
      };

      primaryChannel.subscribe((status, err) => handleChannelStatus(true, status, err));
      for (const shardCh of overflowMessageChannels) {
        shardCh.subscribe((status, err) => handleChannelStatus(false, status, err));
      }
    } catch {
      scheduleReconnect();
    }
  };

  void connect();

  return () => {
    disposed = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    cleanupChannels();
  };
}
