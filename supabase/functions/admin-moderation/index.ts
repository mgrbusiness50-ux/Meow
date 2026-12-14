// ============================================================================
// Meow Edge Function: admin-moderation
// Strictly admin/moderator-only server endpoint for listing & deleting user
// accounts and pet profiles with full DB role verification (never trusts client).
//
// Actions (POST JSON):
//   - { action: 'list_overview', query?: string }
//   - { action: 'delete_pet', petId: string, reason?: string }
//   - { action: 'delete_user', targetUserId: string, reason?: string }
// ============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ADMIN_ALLOWED_ROLES = new Set(['admin', 'moderator']);

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface DenoEnvLike {
  get: (key: string) => string | undefined;
}

interface DenoGlobalLike {
  env?: DenoEnvLike;
  serve?: (handler: (req: Request) => Response | Promise<Response>) => void;
}

function getRuntimeEnv(key: string): string {
  const denoObj = (globalThis as { Deno?: DenoGlobalLike }).Deno;
  const fromDeno = denoObj?.env?.get?.(key);
  if (typeof fromDeno === 'string') return fromDeno.trim();
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const fromNode = proc?.env?.[key];
  return typeof fromNode === 'string' ? fromNode.trim() : '';
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

function sanitizeShortError(value: unknown): string {
  return String(value ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 240);
}

export interface AdminModerationDeps {
  createUserClient?: (
    url: string,
    anonKey: string,
    authHeader: string
  ) => ReturnType<typeof createClient>;
  createAdminClient?: (url: string, serviceRoleKey: string) => ReturnType<typeof createClient>;
}

export async function handleAdminModerationRequest(
  req: Request,
  deps: AdminModerationDeps = {}
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = getRuntimeEnv('SUPABASE_URL');
  const supabaseAnonKey = getRuntimeEnv('SUPABASE_ANON_KEY');
  const serviceRoleKey = getRuntimeEnv('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'Server environment is not configured' }, 503);
  }

  const authHeader = req.headers.get('Authorization') || req.headers.get('authorization') || '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse({ error: 'يجب تسجيل الدخول أولًا.' }, 401);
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
    return jsonResponse({ error: 'انتهت صلاحية الجلسة.' }, 401);
  }

  const adminClient = deps.createAdminClient
    ? deps.createAdminClient(supabaseUrl, serviceRoleKey)
    : createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

  // Authoritative server-side role verification from profiles row (never trusts client flags)
  const { data: callerProfile, error: callerErr } = await adminClient
    .from('profiles')
    .select('id, role, deleted_at')
    .eq('id', user.id)
    .maybeSingle();

  if (callerErr) {
    return jsonResponse({ error: 'تعذر التحقق من صلاحيات الإدارة.' }, 500);
  }

  const callerRole = String((callerProfile as { role?: string } | null)?.role || '');
  const callerDeletedAt = (callerProfile as { deleted_at?: string | null } | null)?.deleted_at;
  if (!callerProfile || callerDeletedAt || !ADMIN_ALLOWED_ROLES.has(callerRole)) {
    return jsonResponse({ error: 'غير مصرح لك بالوصول إلى لوحة الإدارة.' }, 403);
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
    return jsonResponse({ error: 'بيانات الطلب غير صالحة.' }, 400);
  }

  const action = String(body.action || '').trim().toLowerCase();

  if (action === 'list_overview') {
    const search = String(body.query || '').trim().toLowerCase().slice(0, 80);

    const [profilesRes, petsRes] = await Promise.all([
      adminClient
        .from('profiles')
        .select('id, role, name, city, avatar_url, created_at')
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(120),
      adminClient
        .from('pets')
        .select('id, owner_id, name, species, breed, status, adoption_type, photos, created_at')
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(120),
    ]);

    if (profilesRes.error || petsRes.error) {
      return jsonResponse({ error: 'تعذر تحميل بيانات الإدارة.' }, 500);
    }

    const profiles = (profilesRes.data as Array<Record<string, unknown>> | null) || [];
    const pets = (petsRes.data as Array<Record<string, unknown>> | null) || [];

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

    const privQuery = adminClient.from('user_private_details').select('user_id, email, phone') as {
      in?: (col: string, vals: string[]) => Promise<{ data: unknown; error: unknown }>;
      limit: (n: number) => Promise<{ data: unknown; error: unknown }>;
    };
    const privateRes =
      profileIds.length > 0 && typeof privQuery.in === 'function'
        ? await privQuery.in('user_id', profileIds)
        : await privQuery.limit(120);

    let extraOwnerProfiles: Array<Record<string, unknown>> = [];
    if (missingOwnerIds.length > 0) {
      const extraQuery = adminClient
        .from('profiles')
        .select('id, name')
        .is('deleted_at', null) as unknown as {
        in?: (col: string, vals: string[]) => Promise<{ data: unknown; error: unknown }>;
      };
      if (typeof extraQuery.in === 'function') {
        const extraRes = await extraQuery.in('id', missingOwnerIds);
        if (!extraRes.error && Array.isArray(extraRes.data)) {
          extraOwnerProfiles = extraRes.data as Array<Record<string, unknown>>;
        }
      }
    }

    const privates = (privateRes.data as Array<Record<string, unknown>> | null) || [];

    const privateByUserId = new Map<string, { email?: string; phone?: string }>();
    for (const priv of privates) {
      const uid = String(priv.user_id || '');
      if (uid) {
        privateByUserId.set(uid, {
          email: typeof priv.email === 'string' ? priv.email : '',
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
    for (const pet of pets) {
      const oid = String(pet.owner_id || '');
      if (oid) {
        petCountByUser.set(oid, (petCountByUser.get(oid) || 0) + 1);
      }
    }

    const mappedUsers = profiles
      .map((p) => {
        const id = String(p.id || '');
        const priv = privateByUserId.get(id);
        return {
          id,
          role: String(p.role || 'user'),
          name: String(p.name || 'مستخدم Meow'),
          city: String(p.city || ''),
          email: priv?.email || '',
          phone: priv?.phone || '',
          petsCount: petCountByUser.get(id) || 0,
          createdAt: String(p.created_at || ''),
        };
      })
      .filter((u) => {
        if (!search) return true;
        return (
          u.name.toLowerCase().includes(search) ||
          u.email.toLowerCase().includes(search) ||
          u.city.toLowerCase().includes(search) ||
          u.id.toLowerCase().includes(search)
        );
      });

    const mappedPets = pets
      .map((pet) => {
        const ownerId = String(pet.owner_id || '');
        const rawPhotos = Array.isArray(pet.photos) ? pet.photos : [];
        const firstPhoto = typeof rawPhotos[0] === 'string' ? rawPhotos[0] : '';
        return {
          id: String(pet.id || ''),
          ownerId,
          ownerName: profileNameById.get(ownerId) || 'مستخدم Meow',
          name: String(pet.name || 'حيوان أليف'),
          species: String(pet.species || 'cat'),
          breed: String(pet.breed || ''),
          status: String(pet.status || 'not_available'),
          adoptionType: typeof pet.adoption_type === 'string' ? pet.adoption_type : null,
          photo: firstPhoto,
          createdAt: String(pet.created_at || ''),
        };
      })
      .filter((pet) => {
        if (!search) return true;
        return (
          pet.name.toLowerCase().includes(search) ||
          pet.breed.toLowerCase().includes(search) ||
          pet.ownerName.toLowerCase().includes(search) ||
          pet.id.toLowerCase().includes(search)
        );
      });

    return jsonResponse({
      ok: true,
      callerRole,
      users: mappedUsers,
      pets: mappedPets,
    });
  }

  if (action === 'delete_pet') {
    const petId = String(body.petId || '').trim();
    const reason = String(body.reason || 'admin_moderation_delete').trim().slice(0, 200);
    if (!UUID_REGEX.test(petId)) {
      return jsonResponse({ error: 'معرّف الحيوان غير صالح.' }, 400);
    }

    const { data: deletedOk, error: rpcErr } = await adminClient.rpc('admin_soft_delete_pet', {
      p_pet_id: petId,
      p_admin_id: user.id,
      p_reason: reason,
    });

    if (rpcErr) {
      return jsonResponse(
        { error: `تعذر حذف ملف الحيوان: ${sanitizeShortError(rpcErr.message)}` },
        503
      );
    }
    if (!deletedOk) {
      return jsonResponse({ error: 'ملف الحيوان غير موجود أو تم حذفه مسبقًا.' }, 404);
    }

    return jsonResponse({
      ok: true,
      action: 'delete_pet',
      petId,
    });
  }

  if (action === 'delete_user') {
    const targetUserId = String(body.targetUserId || '').trim();
    const reason = String(body.reason || 'admin_moderation_delete').trim().slice(0, 200);
    if (!UUID_REGEX.test(targetUserId)) {
      return jsonResponse({ error: 'معرّف الحساب غير صالح.' }, 400);
    }

    if (targetUserId === user.id) {
      return jsonResponse(
        { error: 'لا يمكن حذف حسابك من لوحة الإدارة. استخدم خيار حذف الحساب الشخصي.' },
        400
      );
    }

    const { data: targetProfile, error: targetErr } = await adminClient
      .from('profiles')
      .select('id, role, deleted_at')
      .eq('id', targetUserId)
      .maybeSingle();

    if (targetErr) {
      return jsonResponse({ error: 'تعذر قراءة بيانات الحساب المستهدف.' }, 500);
    }
    if (!targetProfile) {
      return jsonResponse({ error: 'الحساب غير موجود.' }, 404);
    }

    const targetTyped = targetProfile as { id: string; role?: string; deleted_at?: string | null };
    if (targetTyped.deleted_at) {
      return jsonResponse({ error: 'هذا الحساب محذوف بالفعل.' }, 410);
    }

    const targetRole = String(targetTyped.role || 'user');
    if (targetRole === 'admin') {
      return jsonResponse({ error: 'لا يمكن حذف حساب مدير نظام من لوحة الإدارة.' }, 403);
    }
    if (callerRole === 'moderator' && ADMIN_ALLOWED_ROLES.has(targetRole)) {
      return jsonResponse({ error: 'لا تملك صلاحية لحذف حساب مشرف أو مدير.' }, 403);
    }

    const { error: archiveErr } = await adminClient.rpc('execute_user_account_archive', {
      p_target_user_id: targetUserId,
      p_actor_user_id: user.id,
      p_reason: reason,
    });

    if (archiveErr) {
      return jsonResponse(
        { error: `تعذر أرشفة حساب المستخدم: ${sanitizeShortError(archiveErr.message)}` },
        503
      );
    }

    const { error: authDeleteErr } = await adminClient.auth.admin.deleteUser(targetUserId);
    if (authDeleteErr) {
      return jsonResponse(
        {
          error: `تم مسح بيانات الحساب لكن تعذر إزالة سجل المصادقة: ${sanitizeShortError(
            authDeleteErr.message
          )}`,
        },
        502
      );
    }

    return jsonResponse({
      ok: true,
      action: 'delete_user',
      targetUserId,
    });
  }

  return jsonResponse({ error: 'إجراء إداري غير مدعوم.' }, 400);
}

const denoGlobal = (globalThis as { Deno?: DenoGlobalLike }).Deno;
if (denoGlobal && typeof denoGlobal.serve === 'function') {
  denoGlobal.serve((req) => handleAdminModerationRequest(req));
}
