/**
 * Meow Clean-Start Rebuild — P3 (RBAC/Audit) & P4 (Ops/Outbox/OTP/Storage) TypeScript Contracts
 *
 * Matches:
 *   - supabase/foundation/004_p3_rbac_security_audit.sql
 *   - supabase/foundation/005_p4_ops_storage_outbox.sql
 */

export const P3_RBAC_TABLES = [
  'admin_roles',
  'role_permissions',
  'admin_role_permissions',
  'user_role_assignments',
  'admin_audit_logs',
] as const;

export const P4_OPS_TABLES = [
  'user_push_tokens',
  'push_notification_outbox',
  'email_delivery_outbox',
  'account_deletion_otps',
  'storage_cleanup_queue',
] as const;

export type P3RbacTableName = (typeof P3_RBAC_TABLES)[number];
export type P4OpsTableName = (typeof P4_OPS_TABLES)[number];

export type AdminRoleCode =
  | 'super_admin'
  | 'admin'
  | 'moderator'
  | 'support_agent'
  | 'analyst';

export type RbacPermissionCode =
  | 'config.read'
  | 'config.write'
  | 'sections.write'
  | 'flags.write'
  | 'options.write'
  | 'reports.read'
  | 'reports.manage'
  | 'support.read'
  | 'support.manage'
  | 'users.moderate'
  | 'audit.read'
  | 'rbac.manage';

export type PushPlatform = 'android' | 'web' | 'ios';
export type PushOutboxStatus = 'pending' | 'processing' | 'sent' | 'failed' | 'skipped';
export type EmailOutboxKind = 'report_alert' | 'support_alert' | 'account_deletion_otp';
export type EmailOutboxStatus = 'pending' | 'processing' | 'sent' | 'failed';
export type StorageCleanupStatus = 'pending' | 'processing' | 'deleted' | 'failed';

export type StorageBucketName =
  | 'avatars'
  | 'pet-photos'
  | 'custom-stickers'
  | 'support-attachments'
  | 'report-attachments'
  | 'chat-media';

export interface AdminRoleRow {
  id: string;
  code: AdminRoleCode | string;
  name_ar: string;
  name_en: string;
  description: string;
  is_system: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface RolePermissionRow {
  id: string;
  code: RbacPermissionCode | string;
  description: string;
  created_at: string;
}

export interface UserRoleAssignmentRow {
  id: string;
  user_id: string;
  role_id: string;
  assigned_by: string | null;
  reason: string;
  is_active: boolean;
  expires_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminAuditLogRow {
  id: string;
  actor_user_id: string | null;
  action: string;
  target_table: string;
  target_id: string | null;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  reason: string;
  created_at: string;
}

export interface UserPushTokenRow {
  id: string;
  user_id: string;
  token: string;
  platform: PushPlatform;
  app_version: string | null;
  is_active: boolean;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
}

export interface PushNotificationOutboxRow {
  id: string;
  idempotency_key: string | null;
  recipient_user_id: string;
  actor_user_id: string | null;
  notification_type: string;
  title: string;
  body: string;
  data_payload: Record<string, unknown>;
  status: PushOutboxStatus;
  attempt_count: number;
  max_attempts: number;
  next_retry_at: string | null;
  locked_at: string | null;
  last_error: string | null;
  processed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmailDeliveryOutboxRow {
  id: string;
  idempotency_key: string | null;
  email_kind: EmailOutboxKind;
  source_table: string | null;
  source_record_id: string | null;
  recipient_email: string;
  subject: string;
  status: EmailOutboxStatus;
  attempt_count: number;
  max_attempts: number;
  next_retry_at: string | null;
  last_error: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface StorageCleanupQueueRow {
  id: string;
  bucket: StorageBucketName;
  object_path: string;
  owner_user_id: string | null;
  reason: string;
  status: StorageCleanupStatus;
  attempt_count: number;
  max_attempts: number;
  next_retry_at: string | null;
  last_error: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccountArchiveResult {
  ok: true;
  frozen_conversations: number;
  queued_storage_objects: number;
  archived_at: string;
}
