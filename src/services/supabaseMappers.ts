import {
  AdminEmailDeliveryStatus,
  AdoptionType,
  AppNotification,
  AppNotificationType,
  BlockedUser,
  ChatMessage,
  ContactRequest,
  Conversation,
  GroupAdoptionMember,
  GroupPhotoItem,
  HealthRecordItem,
  MainTab,
  Pet,
  PetGender,
  PetSpecies,
  PetStatus,
  PrivacySetting,
  ReportReason,
  ReportRecord,
  ReportStatus,
  UserProfile,
  VaccinationStatus,
} from '../types.ts';
import {
  DELETED_USER_DISPLAY_NAME,
  resolveMessageSenderDisplayName,
} from '../config/domainTypes.ts';
import type { FoundationCatalogs } from './foundationLookupService.ts';
import {
  resolveBreedId,
  resolveBreedLabel,
  resolveColorFamilyId,
  resolveColorLabel,
  resolveHealthStatusId,
  resolveHealthStatusLabel,
  resolveSpeciesCode,
  resolveSpeciesId,
  resolveTraitIds,
  resolveTraitLabel,
  resolveVaccinationStatusCode,
  resolveVaccinationStatusId,
} from './foundationLookupService.ts';
import { isValidUuid } from '../utils/uuid.ts';
import { resolveLocationLineage } from '../data/egyptLocations.ts';

// ============================================================================
// DATABASE ROW TYPES (P1–P4 Clean-Start Domain Schema)
// ============================================================================

export type ProfileRole = 'user' | 'admin' | 'moderator' | 'vet' | 'vendor' | 'rescuer';
export type DbContactRequestStatus = 'pending' | 'accepted' | 'rejected' | 'withdrawn';
export type DbReportStatus = 'pending_review' | 'under_review' | 'resolved' | 'dismissed';
export type SupportMessageStatus = 'new' | 'in_progress' | 'replied' | 'closed';
export type SupportMessagePriority = 'low' | 'normal' | 'high' | 'urgent';

export interface DbProfileRow {
  id: string;
  role?: ProfileRole;
  name: string;
  avatar_url: string;
  gender: 'male' | 'female' | null;
  city?: string;
  city_label?: string;
  area_label?: string;
  governorate?: string | null;
  markaz?: string | null;
  village?: string | null;
  location_id: string | null;
  governorate_id: string | null;
  markaz_id: string | null;
  city_id: string | null;
  village_id: string | null;
  lat: number | null;
  lng: number | null;
  // Single canonical phone visibility flag (no duplicate privacy_mode / show_phone_only_after_approval).
  show_phone_in_profile: boolean;
  notifications_enabled?: boolean;
  advice_dismissed?: boolean;
  onboarding_done?: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Strictly owner-only private details row matching P2 `public.user_private_details`.
 * Email is NOT stored here — `auth.users.email` is the single authoritative source.
 */
export interface DbUserPrivateDetailsRow {
  user_id: string;
  phone: string;
  notifications_enabled: boolean;
  advice_dismissed: boolean;
  onboarding_done: boolean;
  created_at: string;
  updated_at: string;
}

/** Canonical P2 row shape for `public.pets`. */
export interface DbPetRow {
  id: string;
  owner_id: string;
  name: string;
  species_id: string;
  breed_id: string | null;
  hybrid_breed: string | null;
  age_years: number;
  age_months: number;
  color_text: string;
  color_family_id: string | null;
  gender: PetGender;
  area_label: string;
  city_label: string;
  location_id: string | null;
  governorate_id: string | null;
  markaz_id: string | null;
  city_id: string | null;
  village_id: string | null;
  lat: number | null;
  lng: number | null;
  health_status_id: string;
  vaccination_status_id: string;
  health_notes: string;
  status: PetStatus;
  adoption_type: AdoptionType | null;
  also_listed_individually: boolean;
  group_count: number | null;
  must_adopt_together: boolean;
  adoption_reason: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Canonical P2 row shape for `public.pet_photos`. */
export interface DbPetPhotoRow {
  id: string;
  pet_id: string;
  member_id: string | null;
  storage_bucket: 'pet-photos';
  storage_path: string | null;
  public_url: string;
  kind: 'individual' | 'collective';
  label: string;
  sort_order: number;
  is_primary: boolean;
  created_at: string;
}

export type DbPetPhotoInsert = Omit<DbPetPhotoRow, 'id' | 'created_at'>;

/** Canonical P2 row shape for `public.pet_traits`. */
export interface DbPetTraitRow {
  pet_id: string;
  trait_id: string;
  created_at?: string;
}

/** Canonical P2 row shape for `public.group_adoption_members`. */
export interface DbGroupAdoptionMemberRow {
  id: string;
  group_pet_id: string;
  owner_id: string;
  linked_pet_id: string | null;
  name: string;
  species_id: string;
  breed_id: string | null;
  hybrid_breed: string | null;
  age_years: number;
  age_months: number;
  color_text: string;
  color_family_id: string | null;
  gender: PetGender;
  vaccination_status_id: string;
  health_notes: string;
  sort_order: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Canonical P2 row shape for `public.group_adoption_member_traits`. */
export interface DbGroupAdoptionMemberTraitRow {
  member_id: string;
  trait_id: string;
  created_at?: string;
}

export interface DbHealthRecordRow {
  id: string;
  legacy_id?: string | null;
  pet_id: string;
  owner_id: string;
  title: string;
  type?: HealthRecordItem['type'];
  record_type?: HealthRecordItem['type'];
  record_date: string;
  next_due_date: string | null;
  clinic_name: string | null;
  notes: string | null;
  completed: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbSavedPetRow {
  user_id: string;
  pet_id: string;
  created_at: string;
}

export interface DbContactRequestRow {
  id: string;
  legacy_id: string | null;
  sender_id: string;
  receiver_id: string;
  sender_pet_id: string | null;
  receiver_pet_id: string;
  type?: 'mating' | 'adoption';
  request_type?: 'mating' | 'adoption';
  message: string;
  status: DbContactRequestStatus;
  celebrated: boolean;
  created_at: string;
  updated_at: string;
}

export interface DbConversationRow {
  id: string;
  legacy_id?: string | null;
  request_id: string;
  user_a_id: string | null;
  user_b_id: string | null;
  pet_id: string | null;
  pet_type: 'mating' | 'adoption';
  last_message?: string;
  last_message_preview?: string;
  last_message_at: string;
  is_frozen?: boolean;
  frozen_reason?: 'participant_deleted' | 'blocked' | 'moderation' | null;
  frozen_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbConversationParticipantRow {
  conversation_id: string;
  user_id: string;
  unread_count: number;
  is_pinned: boolean;
  is_muted?: boolean;
  welcome_celebrated?: boolean;
  pinned_at: string | null;
  is_hidden: boolean;
  hidden_at: string | null;
  last_read_at: string | null;
  joined_at?: string;
  updated_at: string;
}

/** @deprecated Use DbConversationParticipantRow (P2 table: public.conversation_participants). */
export type DbConversationUserStateRow = DbConversationParticipantRow;

/** Canonical P2 row shape for `public.messages`. Media lives in `public.message_attachments`. */
export interface DbMessageRow {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  is_system: boolean;
  sender_is_deleted?: boolean;
  client_message_id?: string | null;
  type: NonNullable<ChatMessage['type']>;
  text: string | null;
  reply_to_id?: string | null;
  reply_to_sender_name?: string | null;
  reply_to_text?: string | null;
  reply_to_type?: NonNullable<ChatMessage['type']> | null;
  edited_at?: string | null;
  deleted_at?: string | null;
  status: NonNullable<ChatMessage['status']>;
  created_at: string;
}

/** Canonical P2 row shape for `public.message_attachments`. */
export interface DbMessageAttachmentRow {
  id: string;
  message_id: string;
  storage_bucket: 'chat-media';
  storage_path: string;
  mime_type: string;
  byte_size: number;
  original_filename: string | null;
  duration_seconds: number | null;
  sort_order: number;
  created_at: string;
}

export type DbMessageAttachmentInsert = Omit<DbMessageAttachmentRow, 'id' | 'created_at'>;

export interface DbNotificationRow {
  id: string;
  legacy_id: string | null;
  user_id: string;
  dedupe_key: string | null;
  type: AppNotificationType;
  title: string;
  body: string;
  read: boolean;
  dismissed: boolean;
  celebrated: boolean;
  target_tab: MainTab;
  target_sub_tab: 'chats' | 'requests' | null;
  target_request_id: string | null;
  target_conversation_id: string | null;
  target_pet_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface DbBlockedUserRow {
  blocker_id: string;
  blocked_id: string;
  pet_name_context?: string | null;
  blocked_user_name?: string | null;
  blocked_user_avatar?: string | null;
  pet_name?: string | null;
  created_at: string;
}

export interface DbReportRow {
  id: string;
  reporter_id: string | null;
  target_user_id: string | null;
  target_user_name?: string;
  target_user_name_snapshot?: string;
  target_type: ReportRecord['targetType'];
  pet_id: string | null;
  pet_name?: string | null;
  conversation_id: string | null;
  reported_message_id?: string | null;
  attachment_bucket?: string | null;
  attachment_path?: string | null;
  reason_id?: string;
  reason?: ReportReason;
  reason_label?: string;
  details: string;
  status: DbReportStatus;
  reviewed_by: string | null;
  admin_notes: string | null;
  email_notified?: boolean;
  email_notified_at?: string | null;
  email_status?: AdminEmailDeliveryStatus;
  email_attempt_count?: number;
  email_last_attempt_at?: string | null;
  email_last_error?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbSupportMessageRow {
  id: string;
  user_id: string | null;
  category_id?: string;
  sender_name: string;
  reply_email?: string;
  sender_email?: string;
  sender_phone: string;
  category?: string;
  attachment_bucket?: string | null;
  attachment_path?: string | null;
  subject: string;
  message: string;
  status: SupportMessageStatus;
  priority: SupportMessagePriority;
  assigned_admin_id: string | null;
  admin_reply: string | null;
  replied_at: string | null;
  email_notified: boolean;
  email_notified_at: string | null;
  email_status?: AdminEmailDeliveryStatus;
  email_attempt_count?: number;
  email_last_attempt_at?: string | null;
  email_last_error?: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface SupportMessageModel {
  id: string;
  userId: string;
  senderName: string;
  senderEmail: string;
  senderPhone: string;
  category?: string;
  attachmentPath?: string;
  subject: string;
  message: string;
  status: SupportMessageStatus;
  priority: SupportMessagePriority;
  adminReply?: string;
  repliedAt?: string;
  emailStatus?: AdminEmailDeliveryStatus;
  emailNotified?: boolean;
  createdAt: string;
}

export interface DbUserCustomStickerRow {
  id: string;
  legacy_id: string | null;
  user_id: string;
  image_url: string;
  title: string;
  created_at: string;
}

export interface CustomStickerModel {
  id: string;
  imageUrl: string;
  title: string;
  createdAt: string;
}

export interface MappedContactRequest extends ContactRequest {
  dbStatus: DbContactRequestStatus;
  isWithdrawn: boolean;
}

export interface MappedReportRecord extends ReportRecord {
  dbStatus: DbReportStatus;
  reviewedBy?: string;
  adminNotes?: string;
  updatedAt: string;
}

// ============================================================================
// FORMATTING & PRIVACY HELPERS
// ============================================================================

export function formatRelativeArabicTime(isoDate: string): string {
  const parsed = Date.parse(isoDate);
  if (Number.isNaN(parsed)) return 'الآن';
  const diffMs = Math.max(0, Date.now() - parsed);
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'الآن';
  if (diffMins < 60) return `منذ ${diffMins} د`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `منذ ${diffHours} س`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'أمس';
  if (diffDays < 7) return `منذ ${diffDays} أيام`;
  return new Date(parsed).toLocaleDateString('ar-EG');
}

export function formatArabicClock(isoDate: string): string {
  const parsed = Date.parse(isoDate);
  if (Number.isNaN(parsed)) return 'الآن';
  return new Date(parsed).toLocaleTimeString('ar-EG', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function resolveShowPhoneFlag(profile?: Partial<DbProfileRow> | null): boolean {
  return Boolean(profile?.show_phone_in_profile);
}

// ============================================================================
// 1. PROFILE MAPPERS
// ============================================================================

export function mapDbProfileToUserProfile(
  profile: DbProfileRow,
  privateDetails?: DbUserPrivateDetailsRow | null,
  authEmail?: string | null
): UserProfile {
  const showPhone = resolveShowPhoneFlag(profile);
  const resolvedCityLabel = profile.city_label || profile.city || '';
  const hasGeoInput = Boolean(
    resolvedCityLabel ||
      profile.area_label ||
      profile.governorate ||
      profile.markaz ||
      profile.village ||
      profile.governorate_id ||
      profile.markaz_id ||
      profile.city_id ||
      profile.village_id ||
      profile.location_id
  );
  const lineage = hasGeoInput
    ? resolveLocationLineage({
        governorateId: profile.governorate_id || undefined,
        markazId: profile.markaz_id || undefined,
        cityId: profile.city_id || undefined,
        villageId: profile.village_id || undefined,
        locationId: profile.location_id || undefined,
        governorate: profile.governorate || undefined,
        markaz: profile.markaz || undefined,
        city: resolvedCityLabel || undefined,
        area: profile.area_label || undefined,
        village: profile.village || undefined,
      })
    : null;
  const resolvedNotifications =
    typeof privateDetails?.notifications_enabled === 'boolean'
      ? privateDetails.notifications_enabled
      : profile.notifications_enabled !== false;

  return {
    id: profile.id,
    name: profile.name,
    avatar: profile.avatar_url,
    email: (authEmail || '').trim(),
    phone: privateDetails?.phone || '',
    gender: profile.gender || undefined,
    city: resolvedCityLabel || lineage?.city?.name || '',
    governorate: profile.governorate || lineage?.governorate?.name || undefined,
    markaz: profile.markaz || lineage?.markaz?.name || undefined,
    village: profile.village || lineage?.village?.name || undefined,
    locationId: profile.location_id || lineage?.deepest?.id || undefined,
    governorateId: profile.governorate_id || lineage?.governorate?.id || undefined,
    markazId: profile.markaz_id || lineage?.markaz?.id || undefined,
    cityId: profile.city_id || lineage?.city?.id || undefined,
    villageId: profile.village_id || lineage?.village?.id || undefined,
    lat: profile.lat ?? undefined,
    lng: profile.lng ?? undefined,
    // Derived in-memory strictly from canonical show_phone_in_profile (never persisted separately).
    privacyMode: showPhone ? 'public' : 'private',
    showPhoneOnlyAfterApproval: showPhone,
    showPhoneInProfile: showPhone,
    notificationsEnabled: resolvedNotifications,
  };
}

export function mapUserProfileToDbUpsert(
  user: UserProfile,
  extra?: { adviceDismissed?: boolean; onboardingDone?: boolean }
): {
  profile: {
    id: string;
    name: string;
    avatar_url: string;
    gender: 'male' | 'female' | null;
    area_label: string;
    city_label: string;
    location_id: string | null;
    governorate_id: string | null;
    markaz_id: string | null;
    city_id: string | null;
    village_id: string | null;
    lat: number | null;
    lng: number | null;
    show_phone_in_profile: boolean;
  };
  privateDetails: Omit<DbUserPrivateDetailsRow, 'created_at' | 'updated_at'>;
} {
  const showPhone = Boolean(user.showPhoneInProfile);
  return {
    profile: {
      id: user.id,
      name: user.name,
      avatar_url: user.avatar || '',
      gender: user.gender || null,
      area_label: user.markaz || user.village || '',
      city_label: user.city || user.governorate || '',
      location_id: nullableUuid(user.locationId),
      governorate_id: nullableUuid(user.governorateId),
      markaz_id: nullableUuid(user.markazId),
      city_id: nullableUuid(user.cityId),
      village_id: nullableUuid(user.villageId),
      lat: typeof user.lat === 'number' && Number.isFinite(user.lat) ? user.lat : null,
      lng: typeof user.lng === 'number' && Number.isFinite(user.lng) ? user.lng : null,
      show_phone_in_profile: showPhone,
    },
    privateDetails: {
      user_id: user.id,
      phone: user.phone || '',
      notifications_enabled: user.notificationsEnabled !== false,
      advice_dismissed: Boolean(extra?.adviceDismissed),
      onboarding_done: extra?.onboardingDone ?? true,
    },
  };
}

// ============================================================================
// 2. PETS, PHOTOS, TRAITS & GROUP ADOPTION MEMBERS MAPPERS (Normalized P2)
// ============================================================================

const SAFE_HTTP_URL_REGEX = /^https?:\/\//i;
const PATH_TRAVERSAL_REGEX = /(\.\.|^\/|\\)/;

export function isSafeHttpUrl(url?: string | null): boolean {
  const clean = (url || '').trim();
  return Boolean(clean && SAFE_HTTP_URL_REGEX.test(clean));
}

export function sanitizeStoragePath(path?: string | null): string | null {
  const clean = (path || '').trim().replace(/^\/+/, '');
  if (!clean || PATH_TRAVERSAL_REGEX.test(clean)) return null;
  return clean;
}

/**
 * Extracts a safe relative storage path for a Supabase `pet-photos` public URL.
 * Returns `null` for external URLs or paths failing traversal guards.
 */
export function extractPetPhotoStoragePath(url?: string | null): string | null {
  const clean = (url || '').trim();
  if (!isSafeHttpUrl(clean)) return null;
  const markers = [
    '/storage/v1/object/public/pet-photos/',
    '/storage/v1/object/sign/pet-photos/',
  ];
  for (const marker of markers) {
    const idx = clean.indexOf(marker);
    if (idx !== -1) {
      const rawTail = clean.slice(idx + marker.length).split('?')[0].split('#')[0];
      try {
        return sanitizeStoragePath(decodeURIComponent(rawTail));
      } catch {
        return sanitizeStoragePath(rawTail);
      }
    }
  }
  return null;
}

export function formatAttachmentByteSize(byteSize?: number | null): string | undefined {
  if (typeof byteSize !== 'number' || !Number.isFinite(byteSize) || byteSize <= 0) {
    return undefined;
  }
  if (byteSize >= 1024 * 1024) {
    return `${(byteSize / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(byteSize / 1024))} KB`;
}

export function parseAttachmentByteSizeLabel(label?: string | null): number {
  const raw = (label || '').trim().toUpperCase();
  const match = raw.match(/^([\d.]+)\s*(B|KB|MB|GB)?$/);
  if (!match) return 1024;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0) return 1024;
  const unit = match[2] || 'B';
  const mult =
    unit === 'GB'
      ? 1024 * 1024 * 1024
      : unit === 'MB'
        ? 1024 * 1024
        : unit === 'KB'
          ? 1024
          : 1;
  return Math.min(26_214_400, Math.max(1, Math.round(num * mult)));
}

function clampInt(value: number | undefined | null, min: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : min;
  return Math.min(max, Math.max(min, n));
}

function nullableUuid(value?: string | null): string | null {
  return value && isValidUuid(value) ? value : null;
}

function nullableCoord(value: number | undefined | null, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < min || value > max) return null;
  return value;
}

function resolveBreedPair(
  catalogs: FoundationCatalogs,
  speciesId: string,
  breed?: string | null,
  hybridBreed?: string | null
): { breed_id: string | null; hybrid_breed: string | null } {
  const cleanBreed = (breed || '').trim();
  const cleanHybrid = (hybridBreed || '').trim();
  const matchedBreedId = resolveBreedId(catalogs, speciesId, cleanBreed);

  if (matchedBreedId) {
    return {
      breed_id: matchedBreedId,
      hybrid_breed: cleanHybrid ? cleanHybrid.slice(0, 120) : null,
    };
  }

  // Preserve unlisted free-text breed in hybrid_breed without data loss
  const fallbackHybrid = cleanHybrid || cleanBreed;
  return {
    breed_id: null,
    hybrid_breed: fallbackHybrid ? fallbackHybrid.slice(0, 120) : null,
  };
}

function resolveTraitLabelsFromRows(
  traitIds: string[],
  catalogs?: FoundationCatalogs | null
): string[] {
  if (!catalogs || traitIds.length === 0) return [];
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const tid of traitIds) {
    const label = resolveTraitLabel(catalogs, tid);
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

export function sortPetPhotoRows(rows: DbPetPhotoRow[]): DbPetPhotoRow[] {
  return [...rows].sort((a, b) => {
    if (a.is_primary !== b.is_primary) return a.is_primary ? -1 : 1;
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function buildPetPhotoInsertsForPet(
  petId: string,
  pet: Pet
): DbPetPhotoInsert[] {
  const isGroup = pet.status === 'adoption' && pet.adoptionType === 'group';
  const rows: DbPetPhotoInsert[] = [];
  const seenUrls = new Set<string>();

  const pushPhoto = (url: string | undefined, kind: 'individual' | 'collective', label: string) => {
    const clean = (url || '').trim();
    if (!isSafeHttpUrl(clean) || seenUrls.has(clean)) return;
    seenUrls.add(clean);
    rows.push({
      pet_id: petId,
      member_id: null,
      storage_bucket: 'pet-photos',
      storage_path: extractPetPhotoStoragePath(clean),
      public_url: clean,
      kind,
      label: (label || '').trim().slice(0, 120),
      sort_order: rows.length,
      is_primary: rows.length === 0,
    });
  };

  if (isGroup) {
    const collectiveEntries = Array.isArray(pet.photoEntries)
      ? pet.photoEntries.filter((e) => e && e.kind === 'collective')
      : [];
    if (collectiveEntries.length > 0) {
      for (const entry of collectiveEntries) {
        pushPhoto(entry.url, 'collective', entry.label || 'صورة جماعية');
      }
    } else if (Array.isArray(pet.sharedGroupPhotos)) {
      for (const url of pet.sharedGroupPhotos) {
        pushPhoto(url, 'collective', 'صورة جماعية');
      }
    }
    // Preserve any standalone cover photos not already listed as member/collective photos
    const memberPhotoSet = new Set(
      (pet.groupMembers || []).flatMap((m) =>
        Array.isArray(m.individualPhotos) ? m.individualPhotos.map((u) => (u || '').trim()) : []
      )
    );
    for (const url of Array.isArray(pet.photos) ? pet.photos : []) {
      const clean = (url || '').trim();
      if (!memberPhotoSet.has(clean)) {
        pushPhoto(clean, 'collective', 'صورة جماعية');
      }
    }
    return rows;
  }

  for (const url of Array.isArray(pet.photos) ? pet.photos : []) {
    pushPhoto(url, 'individual', '');
  }
  return rows;
}

export function buildPetPhotoInsertsForGroupMember(
  groupPetId: string,
  memberId: string,
  member: GroupAdoptionMember
): DbPetPhotoInsert[] {
  const rows: DbPetPhotoInsert[] = [];
  const seen = new Set<string>();
  const urls = Array.isArray(member.individualPhotos) ? member.individualPhotos : [];
  for (const url of urls) {
    const clean = (url || '').trim();
    if (!isSafeHttpUrl(clean) || seen.has(clean)) continue;
    seen.add(clean);
    rows.push({
      pet_id: groupPetId,
      member_id: memberId,
      storage_bucket: 'pet-photos',
      storage_path: extractPetPhotoStoragePath(clean),
      public_url: clean,
      kind: 'individual',
      label: (member.name || '').trim().slice(0, 120),
      sort_order: rows.length,
      is_primary: rows.length === 0,
    });
  }
  return rows;
}

export function mapDbGroupMemberToModel(
  row: DbGroupAdoptionMemberRow,
  options?: {
    catalogs?: FoundationCatalogs | null;
    photos?: DbPetPhotoRow[];
    traitIds?: string[];
  }
): GroupAdoptionMember {
  const catalogs = options?.catalogs ?? null;
  const resolvedBreed = resolveBreedLabel(catalogs, row.breed_id);
  const resolvedColor = row.color_text || resolveColorLabel(catalogs, row.color_family_id);
  const individualPhotos = sortPetPhotoRows(
    (options?.photos || []).filter((p) => p.member_id === row.id)
  )
    .map((p) => p.public_url)
    .filter(isSafeHttpUrl);

  return {
    petId: row.linked_pet_id || row.id,
    name: row.name,
    species: resolveSpeciesCode(catalogs, row.species_id),
    breed: resolvedBreed || row.hybrid_breed || '',
    hybridBreed: row.hybrid_breed || undefined,
    ageYears: row.age_years,
    ageMonths: row.age_months,
    color: resolvedColor,
    gender: row.gender,
    vaccinationStatus: resolveVaccinationStatusCode(catalogs, row.vaccination_status_id),
    personality: resolveTraitLabelsFromRows(options?.traitIds || [], catalogs),
    healthNotes: row.health_notes || '',
    individualPhotos,
  };
}

export function mapGroupMemberToDbInsert(
  member: GroupAdoptionMember,
  groupPetId: string,
  ownerId: string,
  sortOrder: number,
  catalogs: FoundationCatalogs,
  linkedPetUuid?: string | null
): {
  row: Omit<DbGroupAdoptionMemberRow, 'id' | 'deleted_at' | 'created_at' | 'updated_at'>;
  traitIds: string[];
} {
  const cleanName = (member.name || '').trim().slice(0, 120);
  if (!cleanName) {
    throw new Error('group_member_name_required');
  }
  const speciesId =
    resolveSpeciesId(catalogs, member.species) || catalogs.species[0]?.id || null;
  if (!speciesId) {
    throw new Error('species_reference_missing');
  }
  const vaccinationStatusId =
    resolveVaccinationStatusId(catalogs, member.vaccinationStatus) ||
    resolveVaccinationStatusId(catalogs, 'not_vaccinated') ||
    catalogs.vaccinationStatuses[0]?.id ||
    null;
  if (!vaccinationStatusId) {
    throw new Error('vaccination_status_reference_missing');
  }
  const { breed_id, hybrid_breed } = resolveBreedPair(
    catalogs,
    speciesId,
    member.breed,
    member.hybridBreed
  );
  const cleanColor = (member.color || '').trim().slice(0, 120);

  return {
    row: {
      group_pet_id: groupPetId,
      owner_id: ownerId,
      linked_pet_id: nullableUuid(linkedPetUuid),
      name: cleanName,
      species_id: speciesId,
      breed_id,
      hybrid_breed,
      age_years: clampInt(member.ageYears, 0, 40),
      age_months: clampInt(member.ageMonths, 0, 11),
      color_text: cleanColor,
      color_family_id: resolveColorFamilyId(catalogs, cleanColor),
      gender: member.gender === 'female' ? 'female' : 'male',
      vaccination_status_id: vaccinationStatusId,
      health_notes: (member.healthNotes || '').trim().slice(0, 2000),
      sort_order: Math.max(0, Math.round(sortOrder)),
    },
    traitIds: resolveTraitIds(catalogs, member.personality),
  };
}

export function mapDbPetToModel(
  row: DbPetRow,
  options?: {
    catalogs?: FoundationCatalogs | null;
    ownerProfile?: Partial<DbProfileRow> | null;
    ownerPhone?: string | null;
    photos?: DbPetPhotoRow[];
    traitIds?: string[];
    groupMembers?: DbGroupAdoptionMemberRow[];
    memberTraitsByMemberId?: Map<string, string[]>;
    distanceKm?: number;
  }
): Pet {
  const catalogs = options?.catalogs ?? null;
  const ownerShowPhone = resolveShowPhoneFlag(options?.ownerProfile);
  const petPhotoRows = (options?.photos || []).filter((p) => p.pet_id === row.id);

  const activeGroupMemberRows = (options?.groupMembers || [])
    .filter((m) => !m.deleted_at)
    .sort((a, b) => a.sort_order - b.sort_order);

  const mappedMembers = activeGroupMemberRows.map((m) =>
    mapDbGroupMemberToModel(m, {
      catalogs,
      photos: petPhotoRows,
      traitIds: options?.memberTraitsByMemberId?.get(m.id) || [],
    })
  );

  const parentIndividualPhotos = sortPetPhotoRows(
    petPhotoRows.filter((p) => p.member_id === null && p.kind === 'individual')
  )
    .map((p) => p.public_url)
    .filter(isSafeHttpUrl);

  const collectivePhotoRows = sortPetPhotoRows(
    petPhotoRows.filter((p) => p.member_id === null && p.kind === 'collective')
  ).filter((p) => isSafeHttpUrl(p.public_url));

  const sharedGroupPhotos = collectivePhotoRows.map((p) => p.public_url);

  const isGroupListing = row.status === 'adoption' && row.adoption_type === 'group';
  const photoEntries: GroupPhotoItem[] = [];
  if (isGroupListing) {
    for (const cp of collectivePhotoRows) {
      photoEntries.push({
        url: cp.public_url,
        kind: 'collective',
        label: cp.label || 'صورة جماعية',
      });
    }
    for (const member of mappedMembers) {
      for (const url of member.individualPhotos) {
        photoEntries.push({
          url,
          kind: 'individual',
          petId: member.petId,
          petName: member.name,
          label: member.name,
        });
      }
    }
  }

  const displayPhotos =
    parentIndividualPhotos.length > 0
      ? parentIndividualPhotos
      : isGroupListing
        ? Array.from(
            new Set([
              ...sharedGroupPhotos,
              ...mappedMembers.flatMap((m) => m.individualPhotos),
            ])
          )
        : [];

  const resolvedBreed = resolveBreedLabel(catalogs, row.breed_id);
  const resolvedColor = row.color_text || resolveColorLabel(catalogs, row.color_family_id);

  return {
    id: row.id,
    name: row.name,
    species: resolveSpeciesCode(catalogs, row.species_id),
    breed: resolvedBreed || row.hybrid_breed || '',
    hybridBreed: row.hybrid_breed || undefined,
    ageYears: row.age_years,
    ageMonths: row.age_months,
    color: resolvedColor,
    gender: row.gender,
    photos: displayPhotos,
    area: row.area_label || '',
    city: row.city_label || '',
    locationId: row.location_id || undefined,
    governorateId: row.governorate_id || undefined,
    markazId: row.markaz_id || undefined,
    cityId: row.city_id || undefined,
    villageId: row.village_id || undefined,
    lat: row.lat ?? undefined,
    lng: row.lng ?? undefined,
    distanceKm: options?.distanceKm ?? 0,
    healthStatus: resolveHealthStatusLabel(catalogs, row.health_status_id),
    vaccinationStatus: resolveVaccinationStatusCode(catalogs, row.vaccination_status_id),
    personality: resolveTraitLabelsFromRows(options?.traitIds || [], catalogs),
    healthNotes: row.health_notes || '',
    status: row.status,
    adoptionType: row.adoption_type || undefined,
    alsoListedIndividually: row.also_listed_individually || undefined,
    groupCount: row.group_count ?? undefined,
    mustAdoptTogether: row.must_adopt_together || undefined,
    adoptionReason: row.adoption_reason || undefined,
    groupPetIds: mappedMembers.length > 0 ? mappedMembers.map((m) => m.petId) : undefined,
    groupMembers: mappedMembers.length > 0 ? mappedMembers : undefined,
    sharedGroupPhotos: sharedGroupPhotos.length > 0 ? sharedGroupPhotos : undefined,
    photoEntries: photoEntries.length > 0 ? photoEntries : undefined,
    ownerId: row.owner_id,
    ownerName: options?.ownerProfile?.name || 'مستخدم Meow',
    ownerAvatar: options?.ownerProfile?.avatar_url || '',
    ownerPhone: ownerShowPhone && options?.ownerPhone ? options.ownerPhone : undefined,
    ownerPrivacy: ownerShowPhone ? 'public' : 'private',
    ownerShowPhone,
    createdAt: row.created_at.split('T')[0],
  };
}

export function mapPetToDbPayload(
  pet: Pet,
  ownerId: string,
  catalogs: FoundationCatalogs
): Omit<DbPetRow, 'id' | 'deleted_at' | 'created_at' | 'updated_at'> {
  const cleanName = (pet.name || '').trim().slice(0, 120);
  if (!cleanName) {
    throw new Error('pet_name_required');
  }
  const speciesId =
    resolveSpeciesId(catalogs, pet.species) || catalogs.species[0]?.id || null;
  if (!speciesId) {
    throw new Error('species_reference_missing');
  }
  const healthStatusId =
    resolveHealthStatusId(catalogs, pet.healthStatus) ||
    resolveHealthStatusId(catalogs, 'very_good') ||
    catalogs.healthStatuses[0]?.id ||
    null;
  if (!healthStatusId) {
    throw new Error('health_status_reference_missing');
  }
  const vaccinationStatusId =
    resolveVaccinationStatusId(catalogs, pet.vaccinationStatus) ||
    resolveVaccinationStatusId(catalogs, 'not_vaccinated') ||
    catalogs.vaccinationStatuses[0]?.id ||
    null;
  if (!vaccinationStatusId) {
    throw new Error('vaccination_status_reference_missing');
  }

  const { breed_id, hybrid_breed } = resolveBreedPair(
    catalogs,
    speciesId,
    pet.breed,
    pet.hybridBreed
  );
  const cleanColor = (pet.color || '').trim().slice(0, 120);
  const isAdoption = pet.status === 'adoption';
  const adoptionType: AdoptionType | null = isAdoption
    ? pet.adoptionType || 'individual'
    : null;
  const isGroup = isAdoption && adoptionType === 'group';
  const rawGroupCount = isGroup ? pet.groupCount ?? pet.groupMembers?.length ?? null : null;
  const groupCount =
    isGroup && typeof rawGroupCount === 'number' && Number.isFinite(rawGroupCount)
      ? Math.round(rawGroupCount) >= 2 && Math.round(rawGroupCount) <= 30
        ? Math.round(rawGroupCount)
        : null
      : null;

  return {
    owner_id: ownerId,
    name: cleanName,
    species_id: speciesId,
    breed_id,
    hybrid_breed,
    age_years: clampInt(pet.ageYears, 0, 40),
    age_months: clampInt(pet.ageMonths, 0, 11),
    color_text: cleanColor,
    color_family_id: resolveColorFamilyId(catalogs, cleanColor),
    gender: pet.gender === 'female' ? 'female' : 'male',
    area_label: (pet.area || pet.markaz || pet.village || '').trim(),
    city_label: (pet.city || pet.governorate || '').trim(),
    location_id: nullableUuid(pet.locationId),
    governorate_id: nullableUuid(pet.governorateId),
    markaz_id: nullableUuid(pet.markazId),
    city_id: nullableUuid(pet.cityId),
    village_id: nullableUuid(pet.villageId),
    lat: nullableCoord(pet.lat, -90, 90),
    lng: nullableCoord(pet.lng, -180, 180),
    health_status_id: healthStatusId,
    vaccination_status_id: vaccinationStatusId,
    health_notes: (pet.healthNotes || '').trim().slice(0, 2000),
    status:
      pet.status === 'mating' || pet.status === 'adoption' || pet.status === 'not_available'
        ? pet.status
        : 'not_available',
    adoption_type: adoptionType,
    also_listed_individually: Boolean(isAdoption && pet.alsoListedIndividually),
    group_count: groupCount,
    must_adopt_together: Boolean(isGroup && pet.mustAdoptTogether),
    adoption_reason:
      isAdoption && pet.adoptionReason
        ? pet.adoptionReason.trim().slice(0, 1000) || null
        : null,
  };
}

// ============================================================================
// 3. HEALTH RECORDS MAPPERS
// ============================================================================

export function mapDbHealthRecordToModel(row: DbHealthRecordRow): HealthRecordItem {
  return {
    id: row.id,
    petId: row.pet_id,
    title: row.title,
    type: row.record_type ?? row.type ?? 'checkup',
    date: row.record_date,
    nextDueDate: row.next_due_date || undefined,
    clinicName: row.clinic_name || undefined,
    notes: row.notes || undefined,
    completed: row.completed,
  };
}

export function mapHealthRecordToDbPayload(
  record: Omit<HealthRecordItem, 'id'>,
  ownerId: string
): Omit<DbHealthRecordRow, 'id' | 'legacy_id' | 'deleted_at' | 'created_at' | 'updated_at'> {
  return {
    pet_id: record.petId,
    owner_id: ownerId,
    title: record.title,
    record_type: record.type,
    record_date: record.date,
    next_due_date: record.nextDueDate || null,
    clinic_name: record.clinicName || null,
    notes: record.notes || null,
    completed: record.completed,
  };
}

// ============================================================================
// 4. CONTACT REQUESTS MAPPERS
// ============================================================================

export function getContactRequestStatusLabelAr(status: DbContactRequestStatus): string {
  switch (status) {
    case 'accepted':
      return 'تمت الموافقة';
    case 'rejected':
      return 'مرفوض';
    case 'withdrawn':
      return 'تم السحب';
    default:
      return 'قيد الانتظار';
  }
}

export function mapDbContactRequestToModel(
  row: DbContactRequestRow,
  options?: {
    senderProfile?: Partial<DbProfileRow> | null;
    senderPhone?: string | null;
    senderPet?: Pet;
    receiverPet?: Pet;
  }
): MappedContactRequest {
  const senderShowPhone = resolveShowPhoneFlag(options?.senderProfile);
  // Keep ContactRequest.status compatible with src/types.ts while preserving exact dbStatus & isWithdrawn
  const legacyStatus: ContactRequest['status'] =
    row.status === 'withdrawn' ? 'rejected' : row.status;

  return {
    id: row.id,
    senderId: row.sender_id,
    senderName: options?.senderProfile?.name || 'مستخدم Meow',
    senderAvatar: options?.senderProfile?.avatar_url || '',
    senderPetId: row.sender_pet_id || undefined,
    senderPetName: options?.senderPet?.name,
    senderPet: options?.senderPet,
    senderPhone: senderShowPhone && options?.senderPhone ? options.senderPhone : undefined,
    senderShowPhone,
    receiverOwnerId: row.receiver_id,
    receiverPetId: row.receiver_pet_id,
    receiverPetName: options?.receiverPet?.name || 'أليف',
    receiverPet: options?.receiverPet,
    message: row.message,
    type: row.request_type ?? row.type ?? 'mating',
    status: legacyStatus,
    dbStatus: row.status,
    isWithdrawn: row.status === 'withdrawn',
    timestamp: formatRelativeArabicTime(row.created_at),
    celebrated: row.celebrated,
  };
}

export function mapContactRequestToDbInsert(input: {
  senderId: string;
  receiverId: string;
  senderPetId?: string | null;
  receiverPetId: string;
  type: 'mating' | 'adoption';
  message: string;
}): Omit<DbContactRequestRow, 'id' | 'legacy_id' | 'status' | 'celebrated' | 'created_at' | 'updated_at'> {
  return {
    sender_id: input.senderId,
    receiver_id: input.receiverId,
    sender_pet_id: input.senderPetId || null,
    receiver_pet_id: input.receiverPetId,
    request_type: input.type,
    message: input.message.trim(),
  };
}

// ============================================================================
// 5. CONVERSATIONS & MESSAGES MAPPERS (with hidden_at cutoff support)
// ============================================================================

export function mapDbMessageToModel(
  row: DbMessageRow,
  currentUserId: string,
  attachments?: DbMessageAttachmentRow[]
): ChatMessage {
  const isDeleted = Boolean(row.deleted_at);
  const senderIsDeleted = Boolean(
    !row.is_system && (row.sender_is_deleted || !row.sender_id)
  );
  const sortedAttachments = Array.isArray(attachments)
    ? [...attachments].sort((a, b) => a.sort_order - b.sort_order)
    : [];
  const primaryAttachment = sortedAttachments[0] ?? null;
  const safePath = primaryAttachment
    ? sanitizeStoragePath(primaryAttachment.storage_path)
    : null;
  const parsedCreatedAt = Date.parse(row.created_at);
  const derivedLegacyId =
    row.client_message_id && row.client_message_id.startsWith('auto_mating_greeting:')
      ? row.client_message_id
      : undefined;

  return {
    id: row.id,
    legacyId: derivedLegacyId,
    conversationId: row.conversation_id,
    senderId: row.is_system ? 'system' : senderIsDeleted ? 'deleted' : row.sender_id || 'system',
    senderName: row.is_system
      ? 'Meow'
      : senderIsDeleted
        ? DELETED_USER_DISPLAY_NAME
        : '',
    senderIsDeleted,
    text: isDeleted ? 'اتمسحت الرسالة دي' : row.text || undefined,
    type: isDeleted ? 'text' : row.type,
    fileUrl: undefined,
    storagePath: isDeleted ? undefined : safePath || undefined,
    fileName: isDeleted ? undefined : primaryAttachment?.original_filename || undefined,
    fileSize: isDeleted ? undefined : formatAttachmentByteSize(primaryAttachment?.byte_size),
    audioDuration: isDeleted ? undefined : primaryAttachment?.duration_seconds ?? undefined,
    stickerTitle:
      !isDeleted && row.type === 'sticker'
        ? primaryAttachment?.original_filename || undefined
        : undefined,
    replyTo:
      !isDeleted && row.reply_to_id
        ? {
            messageId: row.reply_to_id,
            senderName: row.reply_to_sender_name || DELETED_USER_DISPLAY_NAME,
            text: row.reply_to_text || '',
            type: row.reply_to_type || 'text',
          }
        : undefined,
    editedAt: !isDeleted && row.edited_at ? row.edited_at : undefined,
    deletedAt: row.deleted_at || undefined,
    timestamp: formatArabicClock(row.created_at),
    createdAtIso: row.created_at || undefined,
    createdAtMs: Number.isNaN(parsedCreatedAt) ? Date.now() : parsedCreatedAt,
    isFromUser: !row.is_system && !senderIsDeleted && row.sender_id === currentUserId,
    status: row.status,
    localStatus: 'sent',
  };
}

export function filterVisibleMessagesForUserState(
  rows: DbMessageRow[],
  userState?: DbConversationUserStateRow | null
): DbMessageRow[] {
  if (!userState?.hidden_at) return rows;
  const cutoff = Date.parse(userState.hidden_at);
  if (Number.isNaN(cutoff)) return rows;
  return rows.filter((m) => Date.parse(m.created_at) > cutoff);
}

export function isConversationVisibleToUser(
  userState?: DbConversationUserStateRow | null
): boolean {
  return !userState?.is_hidden;
}

export function formatDbMessagePreview(
  row: DbMessageRow,
  attachments?: DbMessageAttachmentRow[]
): string {
  if (row.deleted_at) {
    return 'تم مسح الرسالة';
  }
  const primary = Array.isArray(attachments) && attachments.length > 0
    ? [...attachments].sort((a, b) => a.sort_order - b.sort_order)[0]
    : null;
  switch (row.type) {
    case 'sticker':
      return `🎭 ملصق: ${primary?.original_filename || 'مياو'}`;
    case 'image':
      return '📷 صورة';
    case 'video':
      return '🎬 فيديو';
    case 'audio':
      return '🎤 رسالة صوتية';
    case 'file':
      return `📎 ${primary?.original_filename || 'ملف مرفق'}`;
    default:
      return row.text || '';
  }
}

export function mapDbConversationToModel(
  row: DbConversationRow,
  currentUserId: string,
  options?: {
    userState?: DbConversationUserStateRow | null;
    otherUserProfile?: Partial<DbProfileRow> | null;
    otherUserPhone?: string | null;
    pet?: Pet | null;
    messages?: DbMessageRow[];
    attachmentsByMessageId?: Map<string, DbMessageAttachmentRow[]>;
  }
): Conversation {
  const otherUserId =
    (row.user_a_id === currentUserId ? row.user_b_id : row.user_a_id) || '';
  const isOtherUserDeleted =
    row.frozen_reason === 'participant_deleted' ||
    !otherUserId ||
    Boolean(options?.otherUserProfile?.deleted_at);
  const otherShowPhone = !isOtherUserDeleted && resolveShowPhoneFlag(options?.otherUserProfile);
  const visibleMessageRows = filterVisibleMessagesForUserState(
    options?.messages || [],
    options?.userState
  );
  const hasHideCutoff = Boolean(options?.userState?.hidden_at);
  const hiddenCutoffMs = options?.userState?.hidden_at
    ? Date.parse(options.userState.hidden_at)
    : Number.NaN;
  const rowLastMessageMs = Date.parse(row.last_message_at);
  const isRowPreviewBeforeHide =
    hasHideCutoff &&
    !Number.isNaN(hiddenCutoffMs) &&
    !Number.isNaN(rowLastMessageMs) &&
    rowLastMessageMs <= hiddenCutoffMs;
  const lastVisibleRow =
    visibleMessageRows.length > 0 ? visibleMessageRows[visibleMessageRows.length - 1] : null;
  const rawPreview = row.last_message_preview ?? row.last_message ?? '';
  const resolvedLastMessage =
    options?.messages !== undefined && hasHideCutoff
      ? lastVisibleRow
        ? formatDbMessagePreview(
            lastVisibleRow,
            options?.attachmentsByMessageId?.get(lastVisibleRow.id)
          )
        : ''
      : isRowPreviewBeforeHide
        ? ''
        : rawPreview;
  const resolvedLastMessageAt =
    options?.messages !== undefined && hasHideCutoff && lastVisibleRow
      ? lastVisibleRow.created_at
      : row.last_message_at;

  const pet = options?.pet;
  const petPhoto =
    pet?.groupMembers?.[0]?.individualPhotos?.[0] ||
    pet?.photos?.[0] ||
    '';

  const petLocation = pet
    ? Array.from(
        new Set(
          [pet.area, pet.city, pet.governorate]
            .map((part) => (part || '').trim())
            .filter(Boolean)
        )
      ).join('، ')
    : undefined;

  const otherDisplayName = isOtherUserDeleted
    ? DELETED_USER_DISPLAY_NAME
    : options?.otherUserProfile?.name || 'مستخدم Meow';

  return {
    id: row.id,
    requestId: row.request_id,
    otherUserId,
    otherUserName: otherDisplayName,
    otherUserAvatar: isOtherUserDeleted ? '' : options?.otherUserProfile?.avatar_url || '',
    otherUserPhone: otherShowPhone && options?.otherUserPhone ? options.otherUserPhone : undefined,
    otherUserShowPhone: otherShowPhone,
    petId: row.pet_id || pet?.id || '',
    petName: pet?.name || 'أليف',
    petPhoto,
    petType: row.pet_type,
    lastMessage: resolvedLastMessage,
    lastMessageTime: formatRelativeArabicTime(resolvedLastMessageAt),
    unreadCount: options?.userState?.unread_count ?? 0,
    ownerPrivacy: otherShowPhone ? 'public' : 'private',
    messages: visibleMessageRows.map((m) => {
      const mapped = mapDbMessageToModel(
        m,
        currentUserId,
        options?.attachmentsByMessageId?.get(m.id)
      );
      if (!m.is_system) {
        mapped.senderName = resolveMessageSenderDisplayName(
          {
            is_system: m.is_system,
            sender_is_deleted: Boolean(m.sender_is_deleted || !m.sender_id),
            sender_id: m.sender_id,
          },
          mapped.isFromUser ? undefined : otherDisplayName
        );
      }
      return mapped;
    }),
    isPinned: options?.userState?.is_pinned ?? false,
    isMuted: options?.userState?.is_muted ?? false,
    welcomeCelebrated: Boolean(options?.userState?.welcome_celebrated),
    isFrozen: Boolean(row.is_frozen),
    frozenReason: row.frozen_reason ?? null,
    frozenAt: row.frozen_at ?? null,
    pinnedAt: options?.userState?.pinned_at ? Date.parse(options.userState.pinned_at) : undefined,
    updatedAt: Date.parse(row.last_message_at) || Date.parse(row.updated_at),
    adoptionType: pet?.adoptionType,
    groupCount: pet?.groupCount,
    mustAdoptTogether: pet?.mustAdoptTogether,
    adoptionReason: pet?.adoptionReason,
    petLocation: petLocation || undefined,
    groupMembers: pet?.groupMembers,
    sharedGroupPhotos: pet?.sharedGroupPhotos,
    photoEntries: pet?.photoEntries,
  };
}

// ============================================================================
// 6. NOTIFICATIONS, BLOCKS, REPORTS & SUPPORT MAPPERS
// ============================================================================

export function mapDbNotificationToModel(row: DbNotificationRow): AppNotification {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    read: row.read,
    celebrated: row.celebrated,
    targetTab: row.target_tab,
    targetSubTab: row.target_sub_tab || undefined,
    targetRequestId: row.target_request_id || undefined,
    targetConversationId: row.target_conversation_id || undefined,
    targetPetId: row.target_pet_id || undefined,
    createdAt: row.created_at,
    timestampLabel: formatRelativeArabicTime(row.created_at),
  };
}

export function mapDbBlockedUserToModel(row: DbBlockedUserRow): BlockedUser {
  return {
    userId: row.blocked_id,
    userName: row.blocked_user_name || 'مستخدم',
    userAvatar: row.blocked_user_avatar || undefined,
    petName: row.pet_name_context || row.pet_name || undefined,
    blockedAt: row.created_at.split('T')[0],
  };
}

export function mapDbReportToModel(row: DbReportRow): MappedReportRecord {
  const legacyStatus: ReportStatus = 'pending_review';
  return {
    id: row.id,
    targetUserId: row.target_user_id || '',
    targetUserName: row.target_user_name_snapshot || row.target_user_name || 'مستخدم',
    targetType: row.target_type,
    petId: row.pet_id || undefined,
    petName: row.pet_name || undefined,
    conversationId: row.conversation_id || undefined,
    reportedMessageId: row.reported_message_id || undefined,
    attachmentPath: row.attachment_path || undefined,
    reason: row.reason || 'other',
    reasonLabel: row.reason_label || '',
    details: row.details,
    status: legacyStatus,
    dbStatus: row.status,
    reviewedBy: row.reviewed_by || undefined,
    adminNotes: row.admin_notes || undefined,
    emailStatus: row.email_status || (row.email_notified ? 'sent' : undefined),
    emailNotified:
      typeof row.email_notified === 'boolean'
        ? row.email_notified
        : row.email_status
          ? row.email_status === 'sent'
          : undefined,
    emailAttemptCount: row.email_attempt_count ?? undefined,
    emailLastError: row.email_last_error || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapDbSupportMessageToModel(row: DbSupportMessageRow): SupportMessageModel {
  return {
    id: row.id,
    userId: row.user_id || '',
    senderName: row.sender_name,
    senderEmail: row.reply_email || row.sender_email || '',
    senderPhone: row.sender_phone,
    category: row.category || undefined,
    attachmentPath: row.attachment_path || undefined,
    subject: row.subject,
    message: row.message,
    status: row.status,
    priority: row.priority,
    adminReply: row.admin_reply || undefined,
    repliedAt: row.replied_at || undefined,
    emailStatus: row.email_status || (row.email_notified ? 'sent' : undefined),
    emailNotified:
      typeof row.email_notified === 'boolean'
        ? row.email_notified
        : row.email_status === 'sent',
    createdAt: row.created_at,
  };
}

export function mapContactFormToSupportInsert(input: {
  userId: string;
  senderName: string;
  senderEmail: string;
  senderPhone: string;
  subject: string;
  message: string;
  category?: string;
  attachmentPath?: string | null;
}): {
  user_id: string;
  sender_name: string;
  sender_email: string;
  sender_phone: string;
  subject: string;
  message: string;
  category?: string;
  attachment_path?: string | null;
} {
  const payload: {
    user_id: string;
    sender_name: string;
    sender_email: string;
    sender_phone: string;
    subject: string;
    message: string;
    category?: string;
    attachment_path?: string | null;
  } = {
    user_id: input.userId,
    sender_name: input.senderName.trim(),
    sender_email: input.senderEmail.trim(),
    sender_phone: input.senderPhone.trim(),
    subject: input.subject.trim(),
    message: input.message.trim(),
  };

  if (input.category) {
    payload.category = input.category.trim();
  }
  if (input.attachmentPath !== undefined && input.attachmentPath !== null) {
    payload.attachment_path = input.attachmentPath.trim() || null;
  }

  return payload;
}

export function mapDbCustomStickerToModel(row: DbUserCustomStickerRow): CustomStickerModel {
  return {
    id: row.id,
    imageUrl: row.image_url,
    title: row.title,
    createdAt: row.created_at,
  };
}

export function mapCustomStickerToDbInsert(input: {
  userId: string;
  imageUrl: string;
  title?: string;
  legacyId?: string;
}): Omit<DbUserCustomStickerRow, 'id' | 'created_at'> {
  return {
    legacy_id: input.legacyId || null,
    user_id: input.userId,
    image_url: input.imageUrl,
    title: (input.title || 'استيكر مخصص').trim() || 'استيكر مخصص',
  };
}
