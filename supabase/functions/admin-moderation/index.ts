// ============================================================================
// Meow Edge Function: admin-moderation
// Strictly admin/moderator-only server endpoint for listing & deleting user
// accounts and pet profiles with authoritative P3 RBAC verification via
// public.user_role_assignments + public.admin_roles (never profiles.role or client flags).
//
// Actions (POST JSON):
//   - { action: 'list_overview', query?: string }
//   - { action: 'delete_pet', petId: string, reason?: string }
//   - { action: 'delete_user', targetUserId: string, reason?: string }
// ============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import {
  cleanupPetPhotoObjects,
  cleanupUserStorageObjects,
  deleteAuthUserWithRetry,
} from '../_shared/accountCleanup.ts';
import {
  getDenoGlobal,
  getRuntimeEnv,
  handleCorsPreflight,
  jsonResponse,
  sanitizeShortError,
  UUID_REGEX,
} from '../_shared/http.ts';

const ADMIN_ALLOWED_ROLES = new Set(['super_admin', 'admin', 'moderator']);
const PROTECTED_ADMIN_ROLES = new Set(['super_admin', 'admin']);
const ADMIN_PAGE_SIZE = 500;
const ADMIN_MAX_SCAN_ROWS = 5000;

export interface AdminModerationDeps {
  createUserClient?: (
    url: string,
    anonKey: string,
    authHeader: string
  ) => ReturnType<typeof createClient>;
  createAdminClient?: (url: string, serviceRoleKey: string) => ReturnType<typeof createClient>;
}

function sanitizePostgrestLikeTerm(raw: string): string {
  return raw.replace(/[,().%*\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function chunkValues<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function fetchAllRowsWithRange(
  buildPageQuery: (from: number, to: number) => Promise<{ data: unknown; error: unknown }>,
  maxRows = ADMIN_MAX_SCAN_ROWS
): Promise<{ rows: Array<Record<string, unknown>>; error: unknown }> {
  const allRows: Array<Record<string, unknown>> = [];
  let offset = 0;
  while (offset < maxRows) {
    const to = Math.min(offset + ADMIN_PAGE_SIZE - 1, maxRows - 1);
    const { data, error } = await buildPageQuery(offset, to);
    if (error) return { rows: allRows, error };
    const page = (data as Array<Record<string, unknown>> | null) || [];
    allRows.push(...page);
    if (page.length < ADMIN_PAGE_SIZE) break;
    offset += ADMIN_PAGE_SIZE;
  }
  return { rows: allRows, error: null };
}

async function fetchByIdsInChunks(
  runInChunk: (ids: string[]) => Promise<{ data: unknown; error: unknown }>,
  ids: string[],
  chunkSize = 200
): Promise<Array<Record<string, unknown>>> {
  if (ids.length === 0) return [];
  const results: Array<Record<string, unknown>> = [];
  for (const chunk of chunkValues(ids, chunkSize)) {
    const { data, error } = await runInChunk(chunk);
    if (!error && Array.isArray(data)) {
      results.push(...(data as Array<Record<string, unknown>>));
    }
  }
  return results;
}

function pickHighestRole(codes: string[]): string {
  if (codes.includes('super_admin')) return 'super_admin';
  if (codes.includes('admin')) return 'admin';
  if (codes.includes('moderator')) return 'moderator';
  return codes[0] || 'user';
}

async function resolveUserRbacRolesMap(
  adminClient: ReturnType<typeof createClient>,
  userIds: string[],
  nowMs: number
): Promise<Map<string, string[]>> {
  const roleMap = new Map<string, string[]>();
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return roleMap;

  const assignments = await fetchByIdsInChunks(
    async (ids) => {
      const q = adminClient
        .from('user_role_assignments')
        .select('user_id, role_id, is_active, expires_at, revoked_at') as unknown as {
        in?: (col: string, vals: string[]) => Promise<{ data: unknown; error: unknown }>;
        eq?: (col: string, val: unknown) => {
          in?: (col: string, vals: string[]) => Promise<{ data: unknown; error: unknown }>;
        };
      };
      if (typeof q.eq === 'function') {
        const activeQ = q.eq('is_active', true);
        if (typeof activeQ.in === 'function') {
          return await activeQ.in('user_id', ids);
        }
      }
      if (typeof q.in === 'function') {
        return await q.in('user_id', ids);
      }
      return { data: [], error: null };
    },
    uniqueIds
  );

  const validAssignments = assignments.filter((a) => {
    if (a.is_active === false || a.revoked_at) return false;
    if (typeof a.expires_at === 'string' && a.expires_at) {
      const expMs = Date.parse(a.expires_at);
      if (!Number.isNaN(expMs) && expMs <= nowMs) return false;
    }
    return true;
  });

  const roleIds = Array.from(
    new Set(validAssignments.map((a) => String(a.role_id || '')).filter(Boolean))
  );
  if (roleIds.length === 0) return roleMap;

  const roleRows = await fetchByIdsInChunks(
    async (ids) => {
      const q = adminClient.from('admin_roles').select('id, code, is_active') as unknown as {
        in?: (col: string, vals: string[]) => Promise<{ data: unknown; error: unknown }>;
      };
      if (typeof q.in === 'function') {
        return await q.in('id', ids);
      }
      return { data: [], error: null };
    },
    roleIds
  );

  const roleCodeById = new Map<string, string>();
  for (const r of roleRows) {
    if (r.is_active === false) continue;
    const id = String(r.id || '');
    const code = String(r.code || '');
    if (id && code) roleCodeById.set(id, code);
  }

  for (const a of validAssignments) {
    const uid = String(a.user_id || '');
    const code = roleCodeById.get(String(a.role_id || ''));
    if (!uid || !code) continue;
    const list = roleMap.get(uid) || [];
    if (!list.includes(code)) list.push(code);
    roleMap.set(uid, list);
  }

  return roleMap;
}

export async function handleAdminModerationRequest(
  req: Request,
  deps: AdminModerationDeps = {}
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return handleCorsPreflight(req);
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, req);
  }

  const supabaseUrl = getRuntimeEnv('SUPABASE_URL');
  const supabaseAnonKey = getRuntimeEnv('SUPABASE_ANON_KEY');
  const serviceRoleKey = getRuntimeEnv('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'Server environment is not configured' }, 503, req);
  }

  const authHeader = req.headers.get('Authorization') || req.headers.get('authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse({ error: 'يجب تسجيل الدخول أولًا.' }, 401, req);
  }

  const userClient = deps.createUserClient
    ? deps.createUserClient(supabaseUrl, supabaseAnonKey, authHeader)
    : createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false, autoRefreshToken: false },
      });

  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();

  if (authError || !user || !UUID_REGEX.test(user.id)) {
    return jsonResponse({ error: 'انتهت صلاحية الجلسة.' }, 401, req);
  }

  const adminClient = deps.createAdminClient
    ? deps.createAdminClient(supabaseUrl, serviceRoleKey)
    : createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

  const nowMs = Date.now();

  // Verify account is active (not soft-deleted) and holds an active P3 RBAC role
  const { data: callerProfile, error: callerErr } = await adminClient
    .from('profiles')
    .select('id, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (callerErr) {
    return jsonResponse({ error: 'تعذر التحقق من صلاحيات الإدارة.' }, 500, req);
  }

  const callerDeletedAt = (callerProfile as { deleted_at?: string | null } | null)?.deleted_at;
  if (!callerProfile || callerDeletedAt) {
    return jsonResponse({ error: 'غير مصرح لك بالوصول إلى لوحة الإدارة.' }, 403, req);
  }

  const callerRolesMap = await resolveUserRbacRolesMap(adminClient, [user.id], nowMs);
  const callerRoleCodes = callerRolesMap.get(user.id) || [];
  const callerRole = pickHighestRole(callerRoleCodes);
  if (!callerRoleCodes.some((code) => ADMIN_ALLOWED_ROLES.has(code))) {
    return jsonResponse({ error: 'غير مصرح لك بالوصول إلى لوحة الإدارة.' }, 403, req);
  }

  let body: {
    action?: string;
    query?: string;
    petId?: string;
    targetUserId?: string;
    reason?: string;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400, req);
  }

  const action = String(body.action || '').trim().toLowerCase();

  if (action === 'list_overview') {
    const search = String(body.query || '').trim().toLowerCase().slice(0, 80);

    const probeQuery = adminClient
      .from('profiles')
      .select('id, name, city_label, area_label, avatar_url, created_at')
      .is('deleted_at', null)
      .order('created_at', { ascending: false }) as unknown as {
      range?: (from: number, to: number) => Promise<{ data: unknown; error: unknown }>;
      or?: (filter: string) => unknown;
      limit: (n: number) => Promise<{ data: unknown; error: unknown }>;
    };

    const supportsPaginatedSearch =
      typeof probeQuery.range === 'function' && typeof probeQuery.or === 'function';

    let profiles: Array<Record<string, unknown>> = [];
    let pets: Array<Record<string, unknown>> = [];
    let allPetsForCounts: Array<Record<string, unknown>> = [];

    if (supportsPaginatedSearch) {
      if (search) {
        const likeTerm = sanitizePostgrestLikeTerm(search);
        const isUuidSearch = UUID_REGEX.test(search);

        const [matchedProfilesRes, matchedPrivRes, matchedPetsRes] = await Promise.all([
          fetchAllRowsWithRange((from, to) => {
            const q = adminClient
              .from('profiles')
              .select('id, name, city_label, area_label, avatar_url, created_at')
              .is('deleted_at', null)
              .order('created_at', { ascending: false }) as unknown as {
              or: (f: string) => {
                range: (a: number, b: number) => Promise<{ data: unknown; error: unknown }>;
              };
            };
            const filter = isUuidSearch
              ? `id.eq.${search},name.ilike.%${likeTerm}%,city_label.ilike.%${likeTerm}%,area_label.ilike.%${likeTerm}%`
              : `name.ilike.%${likeTerm}%,city_label.ilike.%${likeTerm}%,area_label.ilike.%${likeTerm}%`;
            return q.or(filter).range(from, to);
          }),
          fetchAllRowsWithRange((from, to) => {
            const q = adminClient
              .from('user_private_details')
              .select('user_id, phone') as unknown as {
              or: (f: string) => {
                range: (a: number, b: number) => Promise<{ data: unknown; error: unknown }>;
              };
            };
            return q.or(`phone.ilike.%${likeTerm}%`).range(from, to);
          }),
          fetchAllRowsWithRange((from, to) => {
            const q = adminClient
              .from('pets')
              .select('id, owner_id, name, species_id, breed_id, hybrid_breed, status, adoption_type, created_at')
              .is('deleted_at', null)
              .order('created_at', { ascending: false }) as unknown as {
              or: (f: string) => {
                range: (a: number, b: number) => Promise<{ data: unknown; error: unknown }>;
              };
            };
            const filter = isUuidSearch
              ? `id.eq.${search},owner_id.eq.${search},name.ilike.%${likeTerm}%,hybrid_breed.ilike.%${likeTerm}%`
              : `name.ilike.%${likeTerm}%,hybrid_breed.ilike.%${likeTerm}%`;
            return q.or(filter).range(from, to);
          }),
        ]);

        if (matchedProfilesRes.error || matchedPrivRes.error || matchedPetsRes.error) {
          return jsonResponse({ error: 'تعذر تحميل بيانات الإدارة.' }, 500, req);
        }

        const profileMap = new Map<string, Record<string, unknown>>();
        for (const p of matchedProfilesRes.rows) {
          const pid = String(p.id || '');
          if (pid) profileMap.set(pid, p);
        }

        const matchedOwnerIds = Array.from(
          new Set(
            matchedProfilesRes.rows
              .map((p) => String(p.id || ''))
              .concat(matchedPrivRes.rows.map((r) => String(r.user_id || '')))
              .filter(Boolean)
          )
        );
        const missingUserProfileIds = matchedOwnerIds.filter((id) => !profileMap.has(id));
        if (missingUserProfileIds.length > 0) {
          const extraUserProfiles = await fetchByIdsInChunks(
            (ids) =>
              adminClient
                .from('profiles')
                .select('id, name, city_label, area_label, avatar_url, created_at')
                .is('deleted_at', null)
                .in('id', ids),
            missingUserProfileIds
          );
          for (const p of extraUserProfiles) {
            const pid = String(p.id || '');
            if (pid) profileMap.set(pid, p);
          }
        }
        profiles = Array.from(profileMap.values());

        const petMap = new Map<string, Record<string, unknown>>();
        for (const pet of matchedPetsRes.rows) {
          const petId = String(pet.id || '');
          if (petId) petMap.set(petId, pet);
        }
        if (matchedOwnerIds.length > 0) {
          const ownerPets = await fetchByIdsInChunks(
            (ids) =>
              adminClient
                .from('pets')
                .select('id, owner_id, name, species_id, breed_id, hybrid_breed, status, adoption_type, created_at')
                .is('deleted_at', null)
                .in('owner_id', ids),
            matchedOwnerIds
          );
          for (const pet of ownerPets) {
            const petId = String(pet.id || '');
            if (petId) petMap.set(petId, pet);
          }
        }
        pets = Array.from(petMap.values());
        allPetsForCounts = await fetchByIdsInChunks(
          (ids) =>
            adminClient
              .from('pets')
              .select('id, owner_id')
              .is('deleted_at', null)
              .in('owner_id', ids),
          profiles.map((p) => String(p.id || '')).filter(Boolean)
        );
      } else {
        const [allProfilesRes, allPetsRes] = await Promise.all([
          fetchAllRowsWithRange((from, to) =>
            adminClient
              .from('profiles')
              .select('id, name, city_label, area_label, avatar_url, created_at')
              .is('deleted_at', null)
              .order('created_at', { ascending: false })
              .range(from, to)
          ),
          fetchAllRowsWithRange((from, to) =>
            adminClient
              .from('pets')
              .select('id, owner_id, name, species_id, breed_id, hybrid_breed, status, adoption_type, created_at')
              .is('deleted_at', null)
              .order('created_at', { ascending: false })
              .range(from, to)
          ),
        ]);

        if (allProfilesRes.error || allPetsRes.error) {
          return jsonResponse({ error: 'تعذر تحميل بيانات الإدارة.' }, 500, req);
        }

        profiles = allProfilesRes.rows;
        pets = allPetsRes.rows;
        allPetsForCounts = pets;
      }
    } else {
      const [profilesRes, petsRes] = await Promise.all([
        probeQuery.limit(120),
        adminClient
          .from('pets')
          .select('id, owner_id, name, species_id, breed_id, hybrid_breed, status, adoption_type, created_at')
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(120),
      ]);

      if (profilesRes.error || petsRes.error) {
        return jsonResponse({ error: 'تعذر تحميل بيانات الإدارة.' }, 500, req);
      }

      profiles = (profilesRes.data as Array<Record<string, unknown>> | null) || [];
      pets = (petsRes.data as Array<Record<string, unknown>> | null) || [];
      allPetsForCounts = pets;
    }

    const profileIds = Array.from(
      new Set(profiles.map((p) => String(p.id || '')).filter(Boolean))
    );
    const missingOwnerIds = Array.from(
      new Set(
        pets
          .map((pet) => String(pet.owner_id || ''))
          .filter((oid) => oid && !profileIds.includes(oid))
      )
    );

    const [privates, rolesByUserId] = await Promise.all([
      (async () => {
        if (profileIds.length === 0) return [] as Array<Record<string, unknown>>;
        const privQuery = adminClient.from('user_private_details').select('user_id, phone') as {
          in?: (col: string, vals: string[]) => Promise<{ data: unknown; error: unknown }>;
          limit: (n: number) => Promise<{ data: unknown; error: unknown }>;
        };
        if (typeof privQuery.in === 'function') {
          if (profileIds.length <= 200) {
            const privateRes = await privQuery.in('user_id', profileIds);
            return (privateRes.data as Array<Record<string, unknown>> | null) || [];
          }
          return await fetchByIdsInChunks(
            (ids) =>
              adminClient.from('user_private_details').select('user_id, phone').in('user_id', ids),
            profileIds
          );
        }
        const privateRes = await privQuery.limit(120);
        return (privateRes.data as Array<Record<string, unknown>> | null) || [];
      })(),
      resolveUserRbacRolesMap(adminClient, profileIds, nowMs),
    ]);

    let extraOwnerProfiles: Array<Record<string, unknown>> = [];
    if (missingOwnerIds.length > 0) {
      const extraQuery = adminClient
        .from('profiles')
        .select('id, name')
        .is('deleted_at', null) as unknown as {
        in?: (col: string, vals: string[]) => Promise<{ data: unknown; error: unknown }>;
      };
      if (typeof extraQuery.in === 'function') {
        if (missingOwnerIds.length <= 200) {
          const extraRes = await extraQuery.in('id', missingOwnerIds);
          if (!extraRes.error && Array.isArray(extraRes.data)) {
            extraOwnerProfiles = extraRes.data as Array<Record<string, unknown>>;
          }
        } else {
          extraOwnerProfiles = await fetchByIdsInChunks(
            (ids) =>
              adminClient.from('profiles').select('id, name').is('deleted_at', null).in('id', ids),
            missingOwnerIds
          );
        }
      }
    }

    const privateByUserId = new Map<string, { phone?: string }>();
    for (const priv of privates) {
      const uid = String(priv.user_id || '');
      if (uid) {
        privateByUserId.set(uid, {
          phone: typeof priv.phone === 'string' ? priv.phone : '',
        });
      }
    }

    const profileNameById = new Map<string, string>();
    const petCountByUser = new Map<string, number>();
    for (const p of [...profiles, ...extraOwnerProfiles]) {
      const pid = String(p.id || '');
      if (pid && !profileNameById.has(pid)) {
        profileNameById.set(pid, String(p.name || 'مستخدم'));
      }
    }
    const countedPetIds = new Set<string>();
    for (const pet of allPetsForCounts) {
      const pid = String(pet.id || '');
      if (pid) {
        if (countedPetIds.has(pid)) continue;
        countedPetIds.add(pid);
      }
      const oid = String(pet.owner_id || '');
      if (oid) {
        petCountByUser.set(oid, (petCountByUser.get(oid) || 0) + 1);
      }
    }

    const mappedUsers = profiles
      .map((p) => {
        const id = String(p.id || '');
        const priv = privateByUserId.get(id);
        const roleCodes = rolesByUserId.get(id) || [];
        return {
          id,
          role: pickHighestRole(roleCodes),
          name: String(p.name || 'مستخدم Meow'),
          city: String(p.city_label || p.area_label || p.city || ''),
          email: '',
          phone: priv?.phone || '',
          petsCount: petCountByUser.get(id) || 0,
          createdAt: String(p.created_at || ''),
        };
      })
      .filter((u) => {
        if (!search) return true;
        return (
          u.name.toLowerCase().includes(search) ||
          u.phone.toLowerCase().includes(search) ||
          u.city.toLowerCase().includes(search) ||
          u.id.toLowerCase().includes(search)
        );
      });

    const speciesIds = Array.from(
      new Set(pets.map((p) => String(p.species_id || '')).filter(Boolean))
    );
    const breedIds = Array.from(
      new Set(pets.map((p) => String(p.breed_id || '')).filter(Boolean))
    );
    const petIdsForPhotos = Array.from(
      new Set(pets.map((p) => String(p.id || '')).filter(Boolean))
    );

    const speciesCodeById = new Map<string, string>();
    const breedLabelById = new Map<string, string>();
    const primaryPhotoByPetId = new Map<string, string>();

    await Promise.all([
      (async () => {
        if (speciesIds.length === 0) return;
        try {
          const rows = await fetchByIdsInChunks(
            (ids) => adminClient.from('pet_species').select('id, code').in('id', ids),
            speciesIds
          );
          for (const r of rows) {
            const id = String(r.id || '');
            const code = String(r.code || '');
            if (id && code) speciesCodeById.set(id, code);
          }
        } catch {
          // Graceful fallback when reference table mock is omitted
        }
      })(),
      (async () => {
        if (breedIds.length === 0) return;
        try {
          const rows = await fetchByIdsInChunks(
            (ids) => adminClient.from('pet_breeds').select('id, label_ar').in('id', ids),
            breedIds
          );
          for (const r of rows) {
            const id = String(r.id || '');
            const label = String(r.label_ar || '');
            if (id && label) breedLabelById.set(id, label);
          }
        } catch {
          // Graceful fallback when reference table mock is omitted
        }
      })(),
      (async () => {
        if (petIdsForPhotos.length === 0) return;
        try {
          const rows = await fetchByIdsInChunks(
            (ids) =>
              adminClient
                .from('pet_photos')
                .select('pet_id, public_url, is_primary, sort_order')
                .in('pet_id', ids),
            petIdsForPhotos
          );
          for (const r of rows) {
            const pid = String(r.pet_id || '');
            const url = String(r.public_url || '');
            if (!pid || !url) continue;
            if (r.is_primary === true || !primaryPhotoByPetId.has(pid)) {
              primaryPhotoByPetId.set(pid, url);
            }
          }
        } catch {
          // Graceful fallback when pet_photos table mock is omitted
        }
      })(),
    ]);

    const mappedPets = pets
      .map((pet) => {
        const petId = String(pet.id || '');
        const ownerId = String(pet.owner_id || '');
        const rawPhotos = Array.isArray(pet.photos) ? pet.photos : [];
        const fallbackPhoto = typeof rawPhotos[0] === 'string' ? rawPhotos[0] : '';
        const resolvedSpecies =
          speciesCodeById.get(String(pet.species_id || '')) ||
          String(pet.species || 'cat');
        const resolvedBreed =
          breedLabelById.get(String(pet.breed_id || '')) ||
          (typeof pet.hybrid_breed === 'string' && pet.hybrid_breed.trim()
            ? pet.hybrid_breed.trim()
            : '') ||
          String(pet.breed || '');
        return {
          id: petId,
          ownerId,
          ownerName: profileNameById.get(ownerId) || 'مستخدم Meow',
          name: String(pet.name || 'حيوان أليف'),
          species: resolvedSpecies,
          breed: resolvedBreed,
          status: String(pet.status || 'not_available'),
          adoptionType: typeof pet.adoption_type === 'string' ? pet.adoption_type : null,
          photo: primaryPhotoByPetId.get(petId) || fallbackPhoto,
          createdAt: String(pet.created_at || ''),
        };
      })
      .filter((pet) => {
        if (!search) return true;
        return (
          pet.name.toLowerCase().includes(search) ||
          pet.breed.toLowerCase().includes(search) ||
          pet.ownerName.toLowerCase().includes(search) ||
          pet.ownerId.toLowerCase().includes(search) ||
          pet.id.toLowerCase().includes(search)
        );
      });

    return jsonResponse(
      {
        ok: true,
        callerRole,
        users: mappedUsers,
        pets: mappedPets,
      },
      200,
      req
    );
  }

  if (action === 'delete_pet') {
    const petId = String(body.petId || '').trim();
    const reason = String(body.reason || 'admin_moderation_delete').trim().slice(0, 200);
    if (!UUID_REGEX.test(petId)) {
      return jsonResponse({ error: 'معرّف الحيوان غير صالح.' }, 400, req);
    }

    let petOwnerId = '';
    try {
      const { data: petMeta } = await adminClient
        .from('pets')
        .select('owner_id')
        .eq('id', petId)
        .maybeSingle();
      petOwnerId = String((petMeta as { owner_id?: string } | null)?.owner_id || '');
    } catch {
      petOwnerId = '';
    }

    const { data: deletedOk, error: rpcErr } = await adminClient.rpc('admin_soft_delete_pet', {
      p_pet_id: petId,
      p_admin_id: user.id,
      p_reason: reason,
    });

    if (rpcErr) {
      return jsonResponse(
        { error: `تعذر حذف ملف الحيوان: ${sanitizeShortError(rpcErr.message)}` },
        503,
        req
      );
    }
    if (!deletedOk) {
      return jsonResponse({ error: 'ملف الحيوان غير موجود أو تم حذفه مسبقًا.' }, 404, req);
    }

    await cleanupPetPhotoObjects(adminClient, petOwnerId, petId);

    return jsonResponse(
      {
        ok: true,
        action: 'delete_pet',
        petId,
      },
      200,
      req
    );
  }

  if (action === 'delete_user') {
    const targetUserId = String(body.targetUserId || '').trim();
    if (!UUID_REGEX.test(targetUserId)) {
      return jsonResponse({ error: 'معرّف الحساب غير صالح.' }, 400, req);
    }

    if (targetUserId === user.id) {
      return jsonResponse(
        { error: 'لا يمكن حذف حسابك من لوحة الإدارة. استخدم خيار حذف الحساب الشخصي.' },
        400,
        req
      );
    }

    const { data: targetProfile, error: targetErr } = await adminClient
      .from('profiles')
      .select('id, deleted_at')
      .eq('id', targetUserId)
      .maybeSingle();

    if (targetErr) {
      return jsonResponse({ error: 'تعذر قراءة بيانات الحساب المستهدف.' }, 500, req);
    }
    if (!targetProfile) {
      return jsonResponse({ error: 'الحساب غير موجود.' }, 404, req);
    }

    const targetTyped = targetProfile as { id: string; deleted_at?: string | null };
    if (targetTyped.deleted_at) {
      return jsonResponse({ error: 'هذا الحساب محذوف بالفعل.' }, 410, req);
    }

    const targetRolesMap = await resolveUserRbacRolesMap(adminClient, [targetUserId], nowMs);
    const targetRoleCodes = targetRolesMap.get(targetUserId) || [];
    if (targetRoleCodes.some((code) => PROTECTED_ADMIN_ROLES.has(code))) {
      return jsonResponse({ error: 'لا يمكن حذف حساب مدير نظام من لوحة الإدارة.' }, 403, req);
    }
    if (callerRole === 'moderator' && targetRoleCodes.some((code) => ADMIN_ALLOWED_ROLES.has(code))) {
      return jsonResponse({ error: 'لا تملك صلاحية لحذف حساب مشرف أو مدير.' }, 403, req);
    }

    const { error: archiveErr } = await adminClient.rpc('execute_user_account_archive', {
      p_user_id: targetUserId,
    });

    if (archiveErr) {
      return jsonResponse(
        { error: `تعذر أرشفة حساب المستخدم: ${sanitizeShortError(archiveErr.message)}` },
        503,
        req
      );
    }

    await cleanupUserStorageObjects(adminClient, targetUserId);

    const deleteAuthRes = await deleteAuthUserWithRetry(adminClient, targetUserId);
    if (!deleteAuthRes.ok) {
      return jsonResponse(
        {
          error: `تم مسح بيانات الحساب لكن تعذر إزالة سجل المصادقة: ${sanitizeShortError(
            deleteAuthRes.errorMessage
          )}`,
          archived: true,
          authDeleted: false,
          authDisabled: Boolean(deleteAuthRes.bannedFallbackApplied),
        },
        502,
        req
      );
    }

    return jsonResponse(
      {
        ok: true,
        action: 'delete_user',
        targetUserId,
      },
      200,
      req
    );
  }

  return jsonResponse({ error: 'إجراء إداري غير مدعوم.' }, 400, req);
}

const denoGlobal = getDenoGlobal();
if (denoGlobal && typeof denoGlobal.serve === 'function') {
  denoGlobal.serve((req) => handleAdminModerationRequest(req));
}
