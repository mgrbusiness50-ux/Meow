/**
 * Meow Clean-Start Rebuild — P2 Domain Database TypeScript Contracts
 *
 * Matches supabase/foundation/003_p2_domain_schema.sql 1:1.
 *
 * Placed under src/config/ alongside foundationTypes.ts (P1) so existing
 * src/types.ts, services, and UI remain completely unchanged during P2.
 */

export const DELETED_USER_DISPLAY_NAME = 'مستخدم غير متاح' as const;

export const P2_DOMAIN_TABLES = [
  'profiles',
  'user_private_details',
  'pets',
  'pet_photos',
  'pet_traits',
  'group_adoption_members',
  'group_adoption_member_traits',
  'pet_health_records',
  'saved_pets',
  'blocked_users',
  'contact_requests',
  'conversations',
  'conversation_participants',
  'messages',
  'message_attachments',
  'notifications',
  'reports',
  'support_messages',
] as const;

export type P2DomainTableName = (typeof P2_DOMAIN_TABLES)[number];

export type UserGender = 'male' | 'female';
export type DomainPetGender = 'male' | 'female';
export type DomainPetStatus = 'mating' | 'adoption' | 'not_available';
export type DomainAdoptionType = 'individual' | 'group';
export type PetPhotoKind = 'individual' | 'collective';
export type HealthRecordType = 'vaccine' | 'checkup' | 'treatment' | 'deworming';
export type ContactRequestType = 'mating' | 'adoption';
export type ContactRequestStatus = 'pending' | 'accepted' | 'rejected' | 'withdrawn';
export type ConversationFrozenReason = 'participant_deleted' | 'blocked' | 'moderation';
export type MessageType = 'text' | 'image' | 'video' | 'file' | 'audio' | 'sticker';
export type MessageDeliveryStatus = 'sent' | 'delivered' | 'read';
export type NotificationType =
  | 'contact_request'
  | 'mating_approved'
  | 'adoption_approved'
  | 'new_message'
  | 'system';
export type NotificationTargetTab =
  | 'mating'
  | 'adoption'
  | 'chat'
  | 'clinic'
  | 'store'
  | 'profile';
export type NotificationSubTab = 'chats' | 'requests';
export type DomainReportTargetType =
  | 'pet'
  | 'chat'
  | 'request'
  | 'user'
  | 'content'
  | 'message';
export type DomainReportStatus =
  | 'pending_review'
  | 'under_review'
  | 'resolved'
  | 'dismissed';
export type SupportTicketStatus = 'new' | 'in_progress' | 'replied' | 'closed';
export type SupportTicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type EmailDeliveryStatus = 'pending' | 'sent' | 'failed';
export type ListingSortMode = 'newest' | 'distance' | 'recommended';

/** Public non-sensitive profile (email is authoritative in auth.users; single phone toggle). */
export interface P2ProfileRow {
  id: string;
  name: string;
  avatar_url: string;
  gender: UserGender | null;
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
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Strictly owner-only private details (no email duplication). */
export interface P2UserPrivateDetailsRow {
  user_id: string;
  phone: string;
  notifications_enabled: boolean;
  advice_dismissed: boolean;
  onboarding_done: boolean;
  created_at: string;
  updated_at: string;
}

export interface P2PetRow {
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
  gender: DomainPetGender;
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
  status: DomainPetStatus;
  adoption_type: DomainAdoptionType | null;
  also_listed_individually: boolean;
  group_count: number | null;
  must_adopt_together: boolean;
  adoption_reason: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface P2PetPhotoRow {
  id: string;
  pet_id: string;
  member_id: string | null;
  storage_bucket: 'pet-photos';
  storage_path: string | null;
  public_url: string;
  kind: PetPhotoKind;
  label: string;
  sort_order: number;
  is_primary: boolean;
  created_at: string;
}

export interface P2PetTraitRow {
  pet_id: string;
  trait_id: string;
  created_at: string;
}

export interface P2GroupAdoptionMemberRow {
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
  gender: DomainPetGender;
  vaccination_status_id: string;
  health_notes: string;
  sort_order: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface P2GroupAdoptionMemberTraitRow {
  member_id: string;
  trait_id: string;
  created_at: string;
}

export interface P2PetHealthRecordRow {
  id: string;
  pet_id: string;
  owner_id: string;
  title: string;
  record_type: HealthRecordType;
  record_date: string;
  next_due_date: string | null;
  clinic_name: string | null;
  notes: string | null;
  completed: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface P2SavedPetRow {
  user_id: string;
  pet_id: string;
  created_at: string;
}

export interface P2BlockedUserRow {
  blocker_id: string;
  blocked_id: string;
  pet_name_context: string | null;
  created_at: string;
}

export interface P2ContactRequestRow {
  id: string;
  sender_id: string | null;
  receiver_id: string | null;
  sender_pet_id: string | null;
  receiver_pet_id: string | null;
  request_type: ContactRequestType;
  message: string;
  status: ContactRequestStatus;
  celebrated: boolean;
  responded_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface P2ConversationRow {
  id: string;
  request_id: string;
  user_a_id: string | null;
  user_b_id: string | null;
  pet_id: string | null;
  pet_type: ContactRequestType;
  last_message_preview: string;
  last_message_at: string;
  is_frozen: boolean;
  frozen_reason: ConversationFrozenReason | null;
  frozen_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface P2ConversationParticipantRow {
  conversation_id: string;
  user_id: string;
  unread_count: number;
  is_pinned: boolean;
  pinned_at: string | null;
  is_muted: boolean;
  is_hidden: boolean;
  hidden_at: string | null;
  welcome_celebrated: boolean;
  last_read_at: string | null;
  joined_at: string;
  updated_at: string;
}

export interface P2MessageRow {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  is_system: boolean;
  sender_is_deleted: boolean;
  client_message_id: string | null;
  type: MessageType;
  text: string | null;
  reply_to_id: string | null;
  reply_to_sender_name: string | null;
  reply_to_text: string | null;
  reply_to_type: MessageType | null;
  edited_at: string | null;
  deleted_at: string | null;
  status: MessageDeliveryStatus;
  created_at: string;
}

export interface P2MessageAttachmentRow {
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

export interface P2NotificationRow {
  id: string;
  user_id: string;
  dedupe_key: string | null;
  type: NotificationType;
  title: string;
  body: string;
  read: boolean;
  dismissed: boolean;
  celebrated: boolean;
  target_tab: NotificationTargetTab;
  target_sub_tab: NotificationSubTab | null;
  target_request_id: string | null;
  target_conversation_id: string | null;
  target_pet_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface P2ReportRow {
  id: string;
  reporter_id: string | null;
  target_user_id: string | null;
  target_user_name_snapshot: string;
  target_type: DomainReportTargetType;
  pet_id: string | null;
  conversation_id: string | null;
  reported_message_id: string | null;
  reason_id: string;
  details: string;
  attachment_bucket: 'report-attachments' | null;
  attachment_path: string | null;
  status: DomainReportStatus;
  reviewed_by: string | null;
  admin_notes: string | null;
  email_status: EmailDeliveryStatus;
  email_notified_at: string | null;
  email_attempt_count: number;
  email_last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface P2SupportMessageRow {
  id: string;
  user_id: string | null;
  category_id: string;
  sender_name: string;
  reply_email: string;
  sender_phone: string;
  subject: string;
  message: string;
  attachment_bucket: 'support-attachments' | null;
  attachment_path: string | null;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  assigned_admin_id: string | null;
  admin_reply: string | null;
  replied_at: string | null;
  email_status: EmailDeliveryStatus;
  email_notified_at: string | null;
  email_attempt_count: number;
  email_last_error: string | null;
  created_at: string;
  updated_at: string;
}

export function resolveMessageSenderDisplayName(
  msg: Pick<P2MessageRow, 'is_system' | 'sender_id' | 'sender_is_deleted'>,
  activeSenderName?: string | null
): string {
  if (msg.is_system) return 'Meow';
  if (msg.sender_is_deleted || !msg.sender_id) return DELETED_USER_DISPLAY_NAME;
  const trimmed = (activeSenderName || '').trim();
  return trimmed || 'مستخدم Meow';
}
