# خطة إعادة بناء ونقل قاعدة بيانات Meow (معزولة وآمنة)

> **قرار نهائي وملزم:** `supabase/redesign/` هي **قاعدة البيانات النهائية والرسمية والوحيدة** لمشروع Meow. قاعدة البيانات القديمة وملفات `supabase/migrations/001..009` **ملغاة نهائيًا** من التطوير والاختبار والتشغيل ولا يُعتمد عليها في أي مسار مستقبلي.
> **حالة الملف:** خط أساس محلي جاهز — لم يتم تنفيذ أي SQL أو Deploy أو Push على أي بيئة حية.

---

## 1. لماذا قاعدة بيانات جديدة نظيفة (أو ترحيل مُنظَّم)؟
- السلسلة القديمة `001`–`009` احتوت على تعديلات متراكمة وإعادة تعريف متكررة لنفس الدوال (`protect_message_update`, `handle_contact_request_accepted`, `execute_user_account_archive`, `enqueue_external_push_for_notification`).
- التصميم الجديد في `supabase/redesign/` يجمع **20 جدولًا** + **6 Storage Buckets** + جميع الدوال والـTriggers المحصَّنة في 3 ملفات مرتبة فقط:
  1. `001_clean_schema.sql` — الجداول والقيود والفهارس (بما فيها `max_attempts` و`next_retry_at` في `storage_cleanup_queue`).
  2. `002_security_rls_and_storage.sql` — سياسات RLS الافتراضية بالرفض + حدود الرفع وأنواع MIME الموحّدة.
  3. `003_functions_triggers_and_workers.sql` — الدوال المحصّنة + Triggers إعادة المحاولة + مرجع `pg_cron` لعامل الخلفية.

## 2. حالة اكتمال التصميم الجديد (مقارنة دقيقة مع `001`–`009`)
> **الحالة الحالية:** **خط الأساس المحلي مكتمل برمجيًا (Functionally Complete Local Baseline)** داخل `supabase/redesign/` وجاهز للاختبار الفعلي على مشروع **Staging** فارغ. لم يتم تشغيل أي SQL على PostgreSQL محليًا أو على أي بيئة حية حتى الآن.

**حالة المسار القديم:**
- تم إلغاء اعتماد قاعدة البيانات القديمة وسلسلة `supabase/migrations/001..009` نهائيًا؛ لا تُعدّل ولا تُصلح ولا تُستخدم كمرجع تشغيلي أو بديل.
- تم تنظيف خدمات التطبيق (`supabaseChatService.ts`, `supabaseDataService.ts`, `pushNotificationService.ts`) وEdge Functions (`accountCleanup.ts`, `process-background-jobs`, `send-support-email`) والاختبارات لتعتمد حصريًا على `supabase/redesign/` بدون أي مسارات توافق قديمة (fallbacks).

**ما تم توحيده بالكامل في الملفات الثلاثة:**
1. **`001_clean_schema.sql`** — جميع الجداول الـ20 بأسماء الأعمدة والقيود والفهارس المركّبة المطابقة تمامًا للعميل والـEdge Functions (`profiles`, `user_private_details`, `pets`, `group_adoption_members`, `health_records`, `saved_pets`, `contact_requests`, `conversations`, `conversation_user_state`, `messages`, `notifications`, `blocked_users`, `reports`, `support_messages`, `user_custom_stickers`, `user_push_tokens`, `push_notification_outbox`, `account_deletion_otps`, `admin_moderation_logs`, `storage_cleanup_queue`) + نشر `supabase_realtime` مع `REPLICA IDENTITY FULL` + فهارس `pg_trgm` الاختيارية الواعية بالـschema. (`profiles.id` مفصول عن FK `auth.users` لحفظ سجلات المحادثات والبلاغات عند حذف المستخدم من Auth).
2. **`002_security_rls_and_storage.sql`** — الدوال الأمنية الـ3 (`is_admin()` يعتمد على `profiles` النشطة فقط، `is_not_blocked(uuid, uuid)`، `get_my_profile_role()`) + تفعيل RLS على جميع الجداول الـ20 + صلاحيات الأعمدة الدقيقة على `messages` (`status, deleted_at, text, edited_at`) + حجب الجداول الداخلية (`push_notification_outbox`, `account_deletion_otps`, `storage_cleanup_queue`, `admin_moderation_logs`) عن العميل + **6 Storage Buckets** موحّدة تمامًا مع `src/utils/sanitize.ts` وMigration 008 وحماية `name NOT LIKE '%..%'`.
3. **`003_functions_triggers_and_workers.sql`** — جميع الدوال والـRPCs والـTriggers التشغيلية بدون تكرار، مع `SET search_path = public` لكل دالة `SECURITY DEFINER` و`REVOKE/GRANT` صارم:
   - **حراسة الهوية والوقت:** `set_updated_at()`، `sync_profile_privacy_flags()`، `protect_profile_role()`، `handle_new_auth_user()`.
   - **RPCs العميل (4):** `get_owner_phone_if_allowed(uuid)`، `hide_conversation_for_me(uuid)`، `mark_conversation_read(uuid)`، `mark_messages_delivered(uuid)`.
   - **الحيوانات والتبني الجماعي:** `handle_pet_soft_delete()`، `cascade_pet_soft_delete()`، `validate_group_adoption_member()`.
   - **طلبات التواصل والمحادثات والرسائل والإشعارات (بما فيها ترحيب التزاوج `'داااوووووود'` من 006 وتعديل/مسح الرسائل من 004):** `validate_contact_request_insert()`، `validate_contact_request_update()`، `handle_contact_request_created()`، `handle_contact_request_accepted()`، `ensure_conversation_user_state_rows()`، `validate_message_insert()`، `protect_message_update()`، `handle_new_message_events()`، `sync_conversation_last_message_on_message_update()`، `protect_conversation_user_state()`، `protect_notification_update()`.
   - **البلاغات والدعم وحدود الإرسال (من 005):** `enforce_report_rate_limit()`، `enforce_support_message_rate_limit()`، `protect_report_immutable_fields()`، `protect_support_message_fields()`.
   - **Push وStorage Workers (من 009 + تحسينات التزامن):** `register_my_push_token(text, text, text)`، `enqueue_external_push_for_notification()`، `set_push_outbox_retry_schedule()`، `requeue_retryable_push_outbox(integer, integer)`، `prune_completed_push_outbox(integer)`، `decode_uri_component_safe(text)`، `extract_storage_object_path(text, text)`، `enqueue_pet_storage_paths_for_cleanup(uuid)`، `enqueue_user_storage_paths_for_cleanup(uuid)`، `set_storage_cleanup_retry_schedule()`، `requeue_retryable_storage_cleanup(integer)`، `claim_pending_storage_cleanup(integer, integer)`.
   - **الحذف والإدارة (service_role فقط):** `execute_user_account_archive(uuid, uuid, text)`، `admin_soft_delete_pet(uuid, uuid, text)` (بصياغة `FROM authenticated` المصححة).
   - **الـTriggers المرفقة مرة واحدة فقط:** `trg_auth_user_created` + 12 Trigger من `trg_*_updated_at` (مقصورة حصريًا على الجداول التي تحتوي عمود `updated_at`) + جميع Triggers الحماية ودورة الحياة وجدولة إعادة المحاولة (بإجمالي **36 Trigger فريد** بدون أي تكرار).

## 3. خطوات النسخ الاحتياطي (إلزامي قبل أي خطوة حية)
1. أخذ نسخة احتياطية كاملة (`pg_dump` schema + data) لقاعدة البيانات الحالية وتخزينها في موقع خاص مشفّر خارج المستودع.
2. تصدير قائمة مستخدمي `auth.users` وبيانات `storage.objects` (أسماء Buckets والمسارات فقط دون أسرار).
3. التأكد من نجاح استعادة النسخة الاحتياطية على بيئة تجريبية (`staging`) والتحقق من أعداد الصفوف لكل جدول.

## 4. التحقق من قاعدة البيانات الجديدة (Staging Verification Checklist)
- [ ] تنفيذ `001_clean_schema.sql` → `002_security_rls_and_storage.sql` → `003_functions_triggers_and_workers.sql` فعليًا على مشروع Staging فارغ.
- [ ] التحقق من وجود الجداول الـ20 كاملةً وتفعيل RLS على كل جدول منها.
- [ ] التحقق من صلاحيات `REVOKE ... FROM PUBLIC, anon, authenticated` على الجداول الداخلية (`push_notification_outbox`, `account_deletion_otps`, `storage_cleanup_queue`, `admin_moderation_logs`) ودوال `service_role`.
- [ ] التحقق من وجود 6 Buckets مطابقة تمامًا للحدود:
  - `avatars` (5 MB, public)
  - `pet-photos` (12 MB, public)
  - `custom-stickers` (4 MB, public)
  - `support-attachments` (12 MB, private)
  - `report-attachments` (8 MB, private)
  - `chat-media` (25 MB, private)
- [ ] التحقق من عدم وجود أي دالة يمكن لمستخدم عادي استدعاؤها لحذف حساب غيره أو قراءة `user_private_details` أو تغيير `role`.

## 5. سياسة البيانات والبدء النظيف (لا ترحيل افتراضي)
- **لا تُرحَّل أي بيانات من القاعدة القديمة** إلى القاعدة الجديدة إلا إذا ثبتت ضرورة تجارية/تشغيلية صريحة ومعتمدة منفصلةً.
- **لا يوجد مسار رجوع (Rollback) إلى القاعدة القديمة:** أي تراجع مستقبلي يتم داخل بيئة القاعدة الجديدة وحدها عبر النسخ الاحتياطية الخاصة بها (`pg_dump` / Point-in-Time Recovery) وإصدارات Git.

## 6. خطوات تتطلب موافقتك الصريحة قبل التنفيذ
- إنشاء مشروع Supabase الجديد المستقل (Staging أو Production).
- تطبيق `001` → `002` → `003` على القاعدة الجديدة الفارغة.
- تفعيل `pg_cron` لجدولة `process-background-jobs`.
- نشر Edge Functions (`delete-account`, `admin-moderation`, `send-support-email`, `send-push-notification`, `process-background-jobs`).
- أي Commit أو Push أو Release.
