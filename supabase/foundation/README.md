# Meow Clean-Start Rebuild — P1 Foundation

> **الحالة:** جاهز للمراجعة فقط — **لم يُنفَّذ أي SQL على Supabase أو أي بيئة سحابية.**
> **المشروع المستهدف (مرجعي فقط):** `meow-staging` (`xpqddjbccaqqygrmhkme`) — `https://xpqddjbccaqqygrmhkme.supabase.co`

## 1. الملفات المنشأة ضمن P1

| الملف | الغرض |
| --- | --- |
| `supabase/foundation/001_p1_foundation_schema.sql` | مخطط المرحلة الأولى (14 جدولًا + قيود + فهارس + Triggers للتتبع والتدقيق وسلامة الشجرة الجغرافية + سياسات RLS بنهج Default-Deny + دالة `public.get_public_app_config()`). |
| `supabase/foundation/002_p1_reference_seed.sql` | بيانات التأسيس الأولية المطابقة تمامًا لقوائم التطبيق الفعلية (Idempotent، بدون أسرار، بدون بيانات قديمة). |
| `src/config/foundationTypes.ts` | عقود TypeScript المطابقة لمخطط P1 بنسبة 1:1 (مفصولة عن `src/types.ts` لضمان عدم كسر أي Import أو تغيير سلوك الواجهة). |
| `tests/p1Foundation.test.ts` | اختبارات تحقق محلية (Vitest) تطابق ملفات SQL مع ثوابت التطبيق الفعلية وتتحقق من الأمان وعدم تفعيل الميزات المعطلة. |
| `supabase/foundation/README.md` | هذا التوثيق. |

> **ملاحظة:** لم يتم تعديل أو حذف مجلد `supabase/migrations/` القديم أو مسودة `supabase/redesign/` السابقة، وتم عزل ملفات P1 الجديدة داخل `supabase/foundation/` بوضوح تام.
>
> **تحذير المسار القديم:** `supabase/migrations/001`–`009` تاريخ قديم فقط ولا تُطبَّق على قاعدة Meow الجديدة؛ مخطط `007`/`009` لـ`push_notification_outbox` غير متوافق مع الدوال الحالية. المرجع الوحيد للبنية الجديدة هو `supabase/foundation/`. راجع `supabase/migrations/README.md`.

## 2. ملخص الجداول (14 جدولًا)

1. **`schema_metadata`**: توثيق إصدار مرحلة إعادة البناء (`p1_foundation`) والمرجع المعتمد `meow-staging` (`service_role` فقط).
2. **`app_sections`**: سجل أقسام التطبيق:
   - مفعّلة (`active`): `mating`, `adoption`, `chat`.
   - معدة وغير مفعّلة (`coming_soon`): `clinics`, `store`, `rescue`.
3. **`feature_flags`**: أعلام الميزات المستقبلية (جميعها `enabled = false` في P1):
   - `stickers_enabled`, `ads_enabled`, `health_records_ui_enabled`, `flexible_group_subset_enabled`, `apple_login_enabled`.
4. **`app_config_entries`**: الإعدادات غير السرية القابلة للإصدار (يمنع قيد `CHECK` تخزين أي مفتاح يحمل أسماءً مثل `secret`, `password`, `api_key`, `service_role`, `token`).
   - تتضمن الروابط القانونية المؤكدة (`is_public = true`):
     - `legal.privacy_policy_url` → `https://meow-website.mgrbusiness50.workers.dev/privacy`
     - `legal.terms_of_service_url` → `https://meow-website.mgrbusiness50.workers.dev/terms`
   - وتتضمن بريد استلام البلاغات والدعم (`is_public = false` — للخادم فقط):
     - `global.support_email_recipient` → `mgrbusiness50@gmail.com`
5. **`app_config_versions`**: سجل إصدارات غير قابل للتعديل أو الحذف (Append-Only Immutable Audit) يتم تعبئته تلقائيًا عبر Triggers. (`service_role` فقط).
6. **`pet_species`**: الأنواع (`cat`, `dog`).
7. **`pet_breeds`**: السلالات الفعلية كاملة (`27` للقطط + `26` للكلاب = `53` سلالة) من `src/data/egyptLocations.ts`.
8. **`pet_colors`**: عائلات الألوان الست المستخدمة فعليًا في `getColorFamilies()` داخل `src/state.ts` مع كلمات المطابقة (`match_keywords`).
9. **`pet_personality_traits`**: السمات الشخصية الثماني عشرة الفعلية من `src/ui/views/OnboardingView.ts`.
10. **`health_statuses`**: الحالات الصحية الثلاث (`excellent`, `very_good`, `under_follow_up`) مع نقاط التوافق (`compat_bonus`).
11. **`vaccination_statuses`**: حالات التطعيم الثلاث (`fully_vaccinated`, `partially_vaccinated`, `not_vaccinated`) مع نقاط التوافق الفردية والزوجية.
12. **`geo_locations`**: التسلسل الجغرافي الكامل لمصر (`518` عقدة: `1` دولة + `27` محافظة + `87` مركز + `213` مدينة + `190` قرية) مطابقة حرفيًا لـ `INITIAL_EGYPT_GEO_NODES` في `src/data/egyptGeoData.ts`.
    - تم تقسيم الإدخال إلى **5 عبارات `INSERT` منفصلة حسب المستوى** (`country` → `governorate` → `markaz` → `city` → `village`) لضمان رؤية الصفوف الأب داخل `BEFORE INSERT` trigger وفق قواعد PostgreSQL MVCC.
13. **`report_reasons`**: أسباب البلاغ الخمسة الفعلية من `src/ui/components/BlockMenu.ts`.
14. **`support_categories`**: تصنيفات رسائل الدعم الخمسة الفعلية من `src/ui/views/ContactView.ts`.

## 3. نموذج الأمان وRLS في P1

- `REVOKE ALL` صريح عن `PUBLIC`, `anon`, `authenticated` لجميع جداول P1 الأربعة عشر وجميع الدوال المساعدة.
- `ENABLE ROW LEVEL SECURITY` مفعّل على جميع الجداول الـ 14.
- **قراءة عامة انتقائية فقط (`SELECT`):**
  - `app_sections`: `status IN ('active', 'coming_soon')` فقط.
  - `feature_flags`: قراءة غير حساسة لحالة التفعيل (`enabled = false` افتراضيًا).
  - `app_config_entries`: `is_public = true` فقط وضمن نافذة السريان (`effective_from` / `effective_until`).
  - جداول البيانات المرجعية: `is_active = true` فقط.
- **حجب كامل عن العملاء (`service_role` فقط):** `schema_metadata` و`app_config_versions` والصفوف غير العامة من `app_config_entries` (مثل `support_email_recipient`).
- **لا توجد أي صلاحيات كتابة (`INSERT`/`UPDATE`/`DELETE`) لـ `anon` أو `authenticated`** في P1؛ تُربط صلاحيات الكتابة الإدارية بنظام RBAC (`admin_roles`, `role_permissions`, `user_role_assignments`) في P2/P3.
- **لا يوجد أي عمود `email` للمستخدمين** في P1 (يبقى `auth.users` / `user_private_details` في P2 هو المصدر المعتمد).

## 4. التعارضات المرصودة مع المخطط المقترح (Blueprint) وطريقة معالجتها

1. **مستوى `country` في `geo_locations`:** المخطط النظري ذكر `['governorate','markaz','city','village']` فقط، بينما الكود الفعلي (`src/data/egyptGeoData.ts`) يحتوي على عقدة جذرية بمستوى `country` (`id: 'eg'`). تم اعتماد `country` ضمن قيد `CHECK` وتغذيته لضمان سلامة المرجع (`parent_id`) لجميع العقد الـ 518.
2. **ألوان الحيوانات (`pet_colors`):** الواجهة الحالية (`AddPetModal.ts` و`FilterModal.ts`) تستخدم حقل إدخال نص حر وليست قائمة منسدلة ثابتة. لذلك تم تأسيس `pet_colors` بعائلات الألوان الست الفعلية من خوارزمية التوافق (`getColorFamilies` في `src/state.ts`) دون تغيير الواجهة.
3. **غياب جداول RBAC في P1:** لأن `admin_roles` و`role_permissions` و`user_role_assignments` و`profiles` تُبنى في P2/P3، أُبقيت صلاحيات الكتابة محصورة في `service_role` فقط (Fail-Closed)، وحقل `updated_by` في `app_config_entries` أُبقي `uuid NULL` بدون مفتاح أجنبي مؤقتًا حتى P2/P3.
4. **عزل المسار:** لعدم وجود `supabase/config.toml` ووجود `supabase/migrations/` (القديم) و`supabase/redesign/` (المسودة السابقة)، وُضعت ملفات Clean Start الجديدة في `supabase/foundation/`. المسار القديم `001`–`009` لا يُنفّذ ولا يُستخدم لإصلاح قاعدة جديدة؛ `foundation/` هو المرجع الوحيد، و`supabase/migrations/README.md` يوضح التعامل مع الملفات القديمة.

## 5. ترتيب التنفيذ اليدوي المستقبلي على `meow-staging` (بعد الموافقة الصريحة فقط)

1. التحقق من هوية المشروع المستهدف: `xpqddjbccaqqygrmhkme` (عدم لمس أي مشروع قديم).
2. تنفيذ `supabase/foundation/001_p1_foundation_schema.sql` عبر اتصال PostgreSQL المباشر (منفذ `5432`).
3. تنفيذ `supabase/foundation/002_p1_reference_seed.sql`.
4. التحقق من أعداد الصفوف: `app_sections = 6`, `feature_flags = 5`, `app_config_entries = 9`, `pet_species = 2`, `pet_breeds = 53`, `pet_colors = 6`, `pet_personality_traits = 18`, `health_statuses = 3`, `vaccination_statuses = 3`, `report_reasons = 5`, `support_categories = 5`, `geo_locations = 518`.
5. التحقق من أن `SELECT public.get_public_app_config();` يعيد الروابط القانونية ولا يكشف `global.support_email_recipient`.
6. إعادة تشغيل `002_p1_reference_seed.sql` مرة ثانية للتأكد من Idempotency وعدم إضافة صفوف مكررة في `app_config_versions`.

---

## 6. المرحلة الثانية (P2 Domain Database) — `003_p2_domain_schema.sql`

> **الحالة:** جاهز للمراجعة المحلية فقط — **لم يُنفَّذ أي SQL على `meow-staging` أو أي بيئة سحابية.**
> **الاعتماد:** يعتمد على `001_p1_foundation_schema.sql` و`002_p1_reference_seed.sql`.
> **عقود TypeScript:** `src/config/domainTypes.ts` (منفصلة عن `src/types.ts` دون تغيير الواجهة).
> **الاختبارات المحلية:** `tests/p2Domain.test.ts`.

### الجداول المنشأة في P2 (18 جدولًا) وربطها بوظائف التطبيق الفعلية

| النطاق | الجدول | الوظيفة الفعلية في التطبيق |
| --- | --- | --- |
| **المستخدمون والخصوصية** | `public.profiles` | الملف العام (`supabaseAuthService.ts`, `supabaseDataService.ts`) — **بدون عمود `email`** (مصدره `auth.users`)، وإعداد خصوصية هاتف واحد فقط (`show_phone_in_profile`). |
| | `public.user_private_details` | رقم الهاتف وإعدادات المستخدم الخاصة (`notifications_enabled`, `advice_dismissed`, `onboarding_done`) — **بدون تكرار `email`**. محمي للمالك فقط؛ الهاتف لا يُكشف إلا عبر `get_owner_phone_if_allowed()`. |
| **الحيوانات ووسائطها وسماتها** | `public.pets` | إعلانات التزاوج والتبني الفردي والجماعي مرتبطة بـ `pet_species`, `pet_breeds`, `pet_colors`, `health_statuses`, `vaccination_statuses`, `geo_locations` من P1، مع نص لون حر `color_text` يحافظ على `computeColorAffinity()`. |
| | `public.pet_photos` | صور الحيوانات الفردية والجماعية (`pet-photos`) مرتبة بدون تكرار `photos[]` / `shared_group_photos[]`. |
| | `public.pet_traits` | ربط متعدد لمتعدد بين الحيوانات و`pet_personality_traits` (P1). |
| | `public.group_adoption_members` | أعضاء إعلان التبني الجماعي (`GroupAdoptionMember`) مع تحقق `owner_id` والنوع والسلالة والعضو الأب. |
| | `public.group_adoption_member_traits` | سمات أعضاء مجموعة التبني مرتبطة بـ `pet_personality_traits` (P1). |
| | `public.pet_health_records` | السجلات الصحية الخاصة بالمالك (خلفية فقط حاليًا بدون واجهة جديدة؛ علم `health_records_ui_enabled` يظل `false`). |
| **المحفوظات والحظر والطلبات** | `public.saved_pets` | قائمة الأليف المحفوظ (`toggleSavedPetInSupabase`). |
| | `public.blocked_users` | الحظر المتبادل (`syncBlockInSupabase`) والدالة `are_users_blocked()` لمنع الطلبات وكشف الهاتف والرسائل. |
| | `public.contact_requests` | طلبات التزاوج والتبني (`createContactRequestInSupabase`, `respondContactRequestInSupabase`, `withdrawContactRequestInSupabase`) — بوابة المحادثة الوحيدة. |
| **المحادثات والرسائل** | `public.conversations` | محادثات خاصة 1:1 تُنشأ **تلقائيًا فقط** عند انتقال `contact_requests.status` من `pending` إلى `accepted`. تدعم التجميد للقراءة فقط (`is_frozen`, `frozen_reason`, `frozen_at`). |
| | `public.conversation_participants` | حالة المحادثة لكل مشارك (بديل نظيف لـ `conversation_user_state`: `unread_count`, `is_pinned`, `pinned_at`, `is_muted`, `is_hidden`, `hidden_at`, `welcome_celebrated`, `last_read_at`). |
| | `public.messages` | رسائل المحادثة مع ترقيم مؤشر مركب `(conversation_id, created_at DESC, id DESC)` ومفتاح منع التكرار `client_message_id` وحفظ الرسائل عند حذف الحساب (`sender_id = NULL`, `sender_is_deleted = true`). |
| | `public.message_attachments` | مرفقات `chat-media` بحد 25 MB منفصلة عن جدول الرسائل وغير قابلة للحذف التلقائي مع حذف حساب المستخدم. |
| **الإشعارات والبلاغات والدعم** | `public.notifications` | الإشعارات داخل التطبيق (`read`, `dismissed`, `celebrated`, `dedupe_key`). |
| | `public.reports` | البلاغات مرتبطة بـ `report_reasons` (P1)، محفوظة بـ `ON DELETE SET NULL` مع حماية ضد التكرار ومعدل الإرسال. |
| | `public.support_messages` | رسائل الدعم مرتبطة بـ `support_categories` (P1)، محفوظة بـ `ON DELETE SET NULL` مع لقطة `reply_email` للرد على التذكرة فقط. |

### ضمانات تجميد المحادثة وحفظ الرسائل عند حذف الحساب
- عند استدعاء `public.freeze_conversations_for_deleted_user(p_user_id)` أو حتى عند حذف صف من `auth.users` مباشرة (عبر Trigger الأمان `trg_profiles_before_delete_freeze_chats`):
  1. يتم الاحتفاظ بجميع الرسائل القديمة والمرفقات للطرف المتبقي دون حذف.
  2. تُفصل هوية المرسل المحذوف (`sender_id = NULL`, `sender_is_deleted = true`) وتُعرض في التطبيق كـ **`«مستخدم غير متاح»`**.
  3. تُجمّد المحادثة (`is_frozen = true`, `frozen_reason = 'participant_deleted'`, `frozen_at = now()`) ويُملى الطرف المحذوف بـ `NULL`.
  4. يُمنع إرسال أو تعديل أي رسائل جديدة من **قاعدة البيانات نفسها** عبر سياسات RLS (`msg_insert_active_participant`, `msg_update_own_unfrozen`) والـ Triggers (`enforce_message_insert_policy`, `enforce_message_update_policy`).
- **ملاحظة:** `enforce_message_update_policy()` تعمل بوضع **`SECURITY INVOKER`** بحيث يُحترم منع التعديل لجميع عملاء `authenticated`، بينما تمر دوال النظام المحمية (`mark_conversation_read`, `mark_messages_delivered`, `freeze_conversations_for_deleted_user`, `handle_profile_delete_freeze_chats`) المملوكة لـ `postgres` بأمان.

### قاعدة الترتيب الافتراضي (الأقدم أولًا)
- الدالة `public.list_public_pet_listings(...)` تطبق القاعدة المعتمدة:
  - **بدون فلاتر نشطة:** `ORDER BY created_at ASC, id ASC` (الأقدم إلى الأحدث) مستفيدة من `idx_pets_listing_oldest_first`.
  - **مع فلاتر نشطة:** تحفظ منطق الفرز الحالي (`newest` → `created_at DESC, id DESC`، مع التحقق من `p_sort_by`).

### الفجوات والتعارضات الموثقة (دون تعديل الواجهة أو P1)
1. **اختيار جزء من مجموعة التبني:** الواجهة الحالية لا تدعم اختيار مجموعة فرعية؛ الجدول يدعم الإعلان الجماعي الكامل فقط (`flexible_group_subset_enabled = false`).
2. **ترتيب الواجهة الحالية:** `src/state.ts` و`src/services/supabaseDataService.ts` لا يزالان يرتبان افتراضيًا `DESC` (`newest`). تم تجهيز الفهارس وRPC في P2، وسيُربط Frontend في مرحلة التكامل اللاحقة.
3. **بريد `user_private_details` وأعمدة الخصوصية المكررة:** الكود الحالي (`supabaseMappers.ts`, `supabaseAuthService.ts`) يقرأ/يكتب `user_private_details.email` وثلاثة أعمدة متطابقة للخصوصية (`show_phone_in_profile`, `privacy_mode`, `show_phone_only_after_approval`). مخطط P2 يزيل التكرار (مصدر البريد: `auth.users`، وعلم خصوصية هاتف واحد: `show_phone_in_profile`).
4. **فارق `report_reasons.applicable_targets` بين P1 وP2:** **تم إصلاحه** في قيد `001_p1_foundation_schema.sql` وبذرة `002_p1_reference_seed.sql` بإضافة `'chat'` و`'request'` ليطابق الستة أنواع في `src/types.ts` و`reports.target_type` (P2).
5. **المؤجَّل إلى تكامل الواجهة / الميزات المعطَّلة:**
   - معطّلة: `clinics`, `store`, `rescue`, `ads`, `user_custom_stickers` (ورسائل `type = 'sticker'` ورفع `custom-stickers` محظوران بـ Trigger/RLS طالما `feature_flags.stickers_enabled = false`).
6. **توافق الواجهة مع تجميد المحادثة:** قاعدة البيانات تمنع الإرسال فعليًا، لكن الواجهة الحالية تحتاج في مرحلة التكامل اللاحقة لقراءة `is_frozen` وتعطيل صندوق الإرسال وعرض `«مستخدم غير متاح»`.

---

## 7. المرحلة الثالثة (P3 RBAC & Audit) — `004_p3_rbac_security_audit.sql`

- **5 جداول جديدة:** `admin_roles`, `role_permissions`, `admin_role_permissions`, `user_role_assignments` (بمنع التعيين الذاتي)، و`admin_audit_logs` (سجل تدقيق غير قابل للتعديل أو الحذف).
- **الدالة المحورية:** `public.has_permission(p_permission)` للتحقق من الصلاحيات النشطة غير المنتهية دون الاعتماد على عمود `role` قابل للتعديل في `profiles`.
- **ربط الصلاحيات بـ P1 وP2:** سياسات كتابة/قراءة للإدارة على `app_config_entries`, `app_config_versions`, `app_sections`, `feature_flags`, `reports`, `support_messages` + دالة `moderate_freeze_conversation()` + مفاتيح أجنبية آمنة لـ `updated_by`, `reviewed_by`, `assigned_admin_id`.
- **لا يوجد تعيين تلقائي لأي مستخدم** بدور مدير؛ يُعيّن أول `super_admin` يدويًا عبر `service_role` بعد مراجعة وتشغيل `meow-staging`.

---

## 8. المرحلة الرابعة (P4 Ops, Outbox, OTP & Storage) — `005_p4_ops_storage_outbox.sql`

- **5 جداول تشغيلية جديدة:**
  - `user_push_tokens` (إدارة الرموز عبر `register_my_push_token` الذرية).
  - `push_notification_outbox` (`service_role` فقط، مع إعادة محاولة وتنظيف دوري).
  - `email_delivery_outbox` (`service_role` فقط، لتسليم تنبيهات البلاغات والدعم إلى `mgrbusiness50@gmail.com` من `app_config_entries`).
  - `account_deletion_otps` (`service_role` فقط، تخزين `SHA-256` hash فقط بدون أي OTP نصي).
  - `storage_cleanup_queue` (`service_role` فقط، لتجنب حذف صور `pet-photos` المشتركة بالخطأ).
- **الدوال المطابقة للـ Edge Functions الحالية:** `register_my_push_token`, `requeue_retryable_push_outbox`, `prune_completed_push_outbox`, `requeue_retryable_storage_cleanup`, **`claim_pending_storage_cleanup`**, `enqueue_email_outbox`, **`admin_soft_delete_pet`**, `execute_user_account_archive` (40 دالة عبر `001–005` + 6 دوال في `006` = **46 دالة فريدة**، جميعها تضبط `SET search_path = ''`؛ ويعيد `007` تعريف دالتين من دون إضافة دوال جديدة).
- **سياسات التخزين (Storage Buckets & RLS):** محمية بوجود `storage.buckets` / `storage.objects` ومطابقة لحدود الأحجام وMIME في `src/utils/sanitize.ts`:
  - عامة قراءة فقط: `avatars` (5 MB), `pet-photos` (12 MB).
  - خاصة: `chat-media` (25 MB — قراءة متاحة حتى للمحادثة المجمدة، ورفع ممنوع عند التجميد أو الحظر)، `support-attachments` (12 MB)، `report-attachments` (8 MB).
  - معطّلة: `custom-stickers` (4 MB — خاصة وممنوع الرفع طالما `stickers_enabled = false`).
- **إصلاح أمني محلي في `supabase/functions/delete-account/index.ts`:** إزالة البديل غير الآمن `|| serviceRoleKey` وإلزام وجود `ACCOUNT_DELETION_OTP_SECRET` (يرفض بـ `503` إذا غاب).

### إكمال مسار الإشعارات والدفع — `006_notifications_push_completion.sql`
- **بدون جداول جديدة** (تبقى 42) و**6 دوال و6 Triggers** جديدة (إجمالي **46 دالة** و**56 Trigger**).
- منشئو الإشعارات الداخلية: `contact_request` عند إنشاء الطلب، `mating_approved`/`adoption_approved` عند القبول، و`new_message` للرسائل غير النظامية، مع احترام `user_private_details.notifications_enabled` و`profiles.deleted_at`.
- حماية الإشعارات: `trg_notifications_protect_update` يمنع العملاء من تغيير أي حقل غير `read`/`dismissed`/`celebrated`.
- طابور الدفع: `trg_notifications_enqueue_push` يضيف صفًا إلى `push_notification_outbox` بالمخطط الفعلي (`idempotency_key`, `recipient_user_id`, `actor_user_id`, `notification_type`, `data_payload`) ويتحقق من إعدادات المستلم والحظر والكتم (`conversation_participants.is_muted`).
- إعادة المحاولة: `trg_push_outbox_retry_schedule` يضبط `next_retry_at` بتراجع أسي (30 ثانية حتى 30 دقيقة) مع احترام `max_attempts`.
- **تشغيل إعادة المحاولة:** يجب ضبط Database Webhook على `public.push_notification_outbox` لأحداث **INSERT و UPDATE** (الدالة تتجاهل تحديثات الحالة غير `pending`)، لأن `requeue_retryable_push_outbox` يعيد الصفوف الفاشلة إلى `pending` عبر `UPDATE`. ويعزز `007` ذلك بإرجاع الصفوف المُعادة (`SETOF`) وإرسالها احتياطيًا من العامل الخلفي عند فشل تسليم UPDATE. **الإعداد النهائي والترويسات وVault وCron:** `supabase/admin/PUSH_OUTBOX_OPERATIONS.md`.

### استرداد طابور الدفع والتنظيف النهائي — `007_push_outbox_recovery.sql`
- **بدون جداول أو دوال جديدة** (تبقى 42 جدولًا و46 دالة فريدة و56 Trigger)؛ يعيد تعريف `requeue_retryable_push_outbox(integer, integer)` و`prune_completed_push_outbox(integer)` فقط، مع `SET search_path = ''` و`service_role` فقط.
- **إنهاء الصفوف العالقة عند `max_attempts`:** يحوّل `requeue_retryable_push_outbox` صفوف `pending` التي بلغت `max_attempts` إلى `failed` نهائي (`locked_at = NULL`, `next_retry_at = NULL`, `last_error = 'max_attempts_reached'`)، ويحوّل `processing` القديمة (stale) التي بلغت الحد إلى `failed` (`last_error = 'stale_processing_max_attempts'`). لا يعيد أي صف `attempt_count >= max_attempts` إلى `pending`.
- **إعادة الجدولة بشرط الحد:** يعيد فقط الصفوف التي `attempt_count < max_attempts`: `failed` المستحقة (`next_retry_at`), `processing` القديمة، و`pending` القديمة (استرداد احتياطي عند فشل/غياب Webhook)، مع `FOR UPDATE SKIP LOCKED` وفهرس `idx_pno_stale_recovery`.
- **إرجاع الصفوف للعامل:** تُرجع الدالة `SETOF public.push_notification_outbox`؛ ويرسل `process-background-jobs` الدفعة المُعادة إلى `send-push-notification` كمسار احتياطي (مع مهلة 10 ثوانٍ وتوازي محدود 5)، والـ claim الذري في Edge يمنع التكرار ويحترم `next_retry_at` و`max_attempts`.
- **حماية إضافية في Edge:** عند `max_attempts_reached`، ينهي `send-push-notification` أي صف `pending` أو `processing` قديم (stale) إلى `failed` نهائي بدل تركه عالقًا، ولا يلمس `processing` النشط.
- **تنظيف الفشل النهائي:** `prune_completed_push_outbox` يحذف أيضًا `failed` التي بلغت `max_attempts` بعد `COALESCE(processed_at, updated_at)` ومدة الاحتفاظ (14 يومًا افتراضيًا).
- **التشغيل:** Webhook (INSERT + UPDATE) وCron كل دقيقتين للعامل الخلفي مطلوبان معًا وفق `supabase/admin/PUSH_OUTBOX_OPERATIONS.md`؛ Cron يضمن استرداد الصفوف المتوقفة حتى لو فشل تسليم UPDATE.

---

## 9. ترتيب التنفيذ اليدوي المستقبلي على `meow-staging` (بعد الموافقة الصريحة فقط)

1. `001_p1_foundation_schema.sql`
2. `002_p1_reference_seed.sql`
3. `003_p2_domain_schema.sql`
4. `004_p3_rbac_security_audit.sql`
5. `005_p4_ops_storage_outbox.sql`
6. `006_notifications_push_completion.sql`
7. `007_push_outbox_recovery.sql`

> **إجمالي الجداول:** **42 جدولًا** فريدًا (14 P1 + 18 P2 + 5 P3 + 5 P4). **إجمالي الدوال:** **46 دالة فريدة** (`007` يعيد تعريف دالتين من دون إضافة دوال جديدة؛ `0` تعارض RPC أو ACL محليًا).
> **تنبيه التحقق المحلي:** لا يوجد خادم PostgreSQL/Docker/Supabase CLI مثبت محليًا داخل بيئة العمل؛ الفحص الثابت واختبارات Vitest **لا يُعد إثباتًا لنجاح التشغيل الفعلي** على PostgreSQL بعد.

---

## 10. P5 Complete Backend Integration & Final Local Readiness

> تم التوافق المحلي وإغلاق فجوات الـ RPC والـ Edge Functions والخدمات المباشرة (`blocked_users`, `reports`, `support_messages`, `contact_requests`, `pet_health_records`, `user_custom_stickers`) دون تغيير تصميم الواجهة أو تنفيذ أي SQL/Deploy/Cloud على `meow-staging`. الاستثناء الوحيد المقصود في الواجهة هو شريط القراءة فقط للمحادثة المجمدة (`#chat-composer-frozen-banner`) داخل `src/ui/views/ChatView.ts`.

### المراجع القديمة والتعارضات التي أُغلقت محليًا
- `user_private_details.email` (المرجع المعتمد الوحيد: `auth.users.email`).
- `profiles.privacy_mode` و `profiles.show_phone_only_after_approval` (المرجع المعتمد: `profiles.show_phone_in_profile`).
- `profiles.role` (المرجع المعتمد في `admin-moderation` و`admin_soft_delete_pet`: جدولي P3 `user_role_assignments` + `admin_roles`).
- `conversation_user_state` (استُبدلت بـ `conversation_participants`).
- `health_records` (استُبدلت بـ `pet_health_records`).
- `email_notified` و `email_last_attempt_at` والحالة `'sending'` على `reports` / `support_messages` (استُبدلت بـ `email_status IN ('pending','sent','failed')` مع طابور `email_delivery_outbox`).
- توقيع `execute_user_account_archive` في `delete-account` و`admin-moderation` (صُحّح إلى `{ p_user_id }`).
- **إضافة RPC `claim_pending_storage_cleanup(p_limit, p_stale_seconds)`** في `005_p4_ops_storage_outbox.sql` (`FOR UPDATE SKIP LOCKED`, `service_role` فقط).
- **إضافة RPC `admin_soft_delete_pet(p_pet_id, p_admin_id, p_reason)`** في `005_p4_ops_storage_outbox.sql` (تحقق RBAC + حجر الصور غير المشتركة + سجل تدقيق `admin_audit_logs`, `service_role` فقط).
- **إصلاح `send-push-notification`**: تغيير `sent_at` إلى `processed_at` وإضافة إدارة `locked_at` لاستعادة الأقفال العالقة.
- **إصلاح `admin-moderation`**: استعلام أعمدة P2 الفعلية على `pets` (`species_id`, `breed_id`, `hybrid_breed`) وإثراء `species`/`breed`/`photo` من `pet_species`, `pet_breeds`, `pet_photos`.
- **إصلاح `hydrateSupabaseWorkspace`**: حماية `user_custom_stickers` المؤجّلة (`42P01`/`PGRST205`) حتى لا تُسقط تحميل التطبيق بالكامل، وحماية `sender_id`/`receiver_id` عند قيمة `NULL`.
- **إصلاح كتابات `supabaseDataService` / `supabaseMappers`**: `blocked_users.pet_name_context`، `contact_requests.request_type`، `pet_health_records.record_type`، `reports` (`target_user_name_snapshot`, `reason_id`, `attachment_bucket`), `support_messages` (`reply_email`, `category_id`, `attachment_bucket`).
- **تحصين المسارات** داخل `execute_user_account_archive` و`admin_soft_delete_pet` لمنع فشل القيد `scq_no_traversal_chk`.
- إزالة الإشارة القديمة `التحديث 008` من رسالة خطأ `delete-account`.

### مصفوفة الميزات والخدمات

| الميزة / الشاشة | الخدمة / Edge Function | الجداول / الـ RPC | الحالة |
| --- | --- | --- | --- |
| الأقسام والـ Flags والإعدادات المرجعية | `src/services/foundationLookupService.ts` | `pet_species`, `pet_breeds`, `pet_colors`, `pet_personality_traits`, `health_statuses`, `vaccination_statuses`, `report_reasons`, `support_categories`, `app_sections`, `feature_flags`, `get_public_app_config()` | متحقق محليًا — يحتاج Runtime على `meow-staging` |
| الحساب والجلسة وتفضيلات الخصوصية والإشعارات | `src/services/supabaseAuthService.ts`, `supabaseMappers.ts` | `auth.users`, `profiles`, `user_private_details` (`notifications_enabled`, `advice_dismissed`, `onboarding_done`) | متحقق محليًا — يحتاج Runtime |
| عرض التزاوج والتبني (الافتراضي: الأقدم أولًا) | `src/services/supabaseDataService.ts`, `supabaseMappers.ts`, `src/state.ts` | `list_public_pet_listings()`, `pets`, `pet_photos`, `pet_traits`, `group_adoption_members`, `group_adoption_member_traits` (`oldest_first` افتراضيًا مع بقاء `newest` / `distance` / `recommended`) | متحقق محليًا (P6) — يحتاج Runtime على `meow-staging` |
| المحفوظات، الحظر، الطلبات، الإشعارات، السجلات الصحية | `src/services/supabaseDataService.ts` | `saved_pets`, `blocked_users` (`pet_name_context`), `contact_requests` (`request_type`), `notifications`, `pet_health_records` (`record_type`) | متحقق محليًا — يحتاج Runtime |
| المحادثات والرسائل والمرفقات وRealtime والتصفح | `src/services/supabaseDataService.ts`, `supabaseChatService.ts`, `supabaseMappers.ts` | `conversations`, `conversation_participants`, `messages` (`client_message_id`), `message_attachments`, `chat-media` | متحقق محليًا (P6) — يحتاج Runtime |
| المحادثة المجمدة بعد حذف طرف | `supabaseMappers.ts`, `src/state.ts`, `src/ui/views/ChatView.ts` | `conversations.is_frozen`, `frozen_reason`, `messages.sender_is_deleted` (`«مستخدم غير متاح»`) | متحقق محليًا — يحتاج Runtime |
| البلاغات والدعم والبريد الإداري (Brevo/Resend) | `supabase/functions/send-support-email/index.ts`, `_shared/emailProvider.ts`, `supabaseDataService.ts` | `reports` (`reason_id`, `target_user_name_snapshot`, `attachment_bucket`), `support_messages` (`category_id`, `reply_email`, `attachment_bucket`), `email_delivery_outbox`, `enqueue_email_outbox()` (`mgrbusiness50@gmail.com`) | متحقق محليًا (P6) — يحتاج Runtime + Secrets |
| إشعارات الدفع (Android FCM) | `supabase/functions/send-push-notification/index.ts`, `pushNotificationService.ts` | `profiles.deleted_at`, `user_private_details.notifications_enabled`, `conversation_participants.is_muted`, `user_push_tokens`, `push_notification_outbox` (`processed_at`, `locked_at`), `register_my_push_token()` | متحقق محليًا — يحتاج Runtime + Firebase Secret |
| حذف الحساب عبر OTP | `supabase/functions/delete-account/index.ts`, `accountManagementService.ts` | `account_deletion_otps` (`ACCOUNT_DELETION_OTP_SECRET` إلزامي), `execute_user_account_archive(p_user_id)`, `storage_cleanup_queue` | متحقق محليًا — يحتاج Runtime + Secrets |
| لوحة الإدارة والإشراف | `supabase/functions/admin-moderation/index.ts` | `user_role_assignments`, `admin_roles`, `profiles`, `user_private_details`, `pets` + `pet_species`/`pet_breeds`/`pet_photos`, `admin_soft_delete_pet()`, `execute_user_account_archive(p_user_id)` | متحقق محليًا — يحتاج Runtime |
| العامل الخلفي وتنظيف الملفات اليتيمة | `supabase/functions/process-background-jobs/index.ts`, `_shared/accountCleanup.ts` | `requeue_retryable_push_outbox` (`007` SETOF + fallback dispatch), `prune_completed_push_outbox` (`007` terminal failed cleanup), `requeue_retryable_storage_cleanup`, `claim_pending_storage_cleanup`, `storage_cleanup_queue`, `email_delivery_outbox` | متحقق محليًا — يحتاج Runtime |

### إغلاق P6 — محوّل البيانات المطبّعة (مكتمل محليًا)
- تم تحويل القراءة والكتابة بالكامل في `src/services/supabaseMappers.ts` و`src/services/supabaseDataService.ts` و`src/services/supabaseChatService.ts` إلى مخطط P2 الفعلي (`pets` مع مفاتيح P1، `pet_photos`، `pet_traits`، `group_adoption_members`، `group_adoption_member_traits`، `message_attachments`).
- تمت إزالة جميع أعمدة الوسائط/الملصقات القديمة و`legacy_id` من كتابات `messages` (الاعتماد على `client_message_id` لمنع التكرار، مع حذف ناعم للرسالة اليتيمة إذا فشل إدراج `message_attachments`).
- تمت مواءمة `report_reasons.applicable_targets` في `002_p1_reference_seed.sql` و`ReportTargetScope` في `src/config/foundationTypes.ts` مع الأنواع الستة في `reports.target_type` (`pet`, `chat`, `request`, `content`, `user`, `message`).

### الفجوات المتبقية ومتطلبات `meow-staging` قبل التشغيل الكامل
1. **التنفيذ الفعلي على PostgreSQL (`meow-staging`):** لم يتوفر PostgreSQL محليًا؛ الفحص الثابت واختبارات Vitest **لا يُعد إثباتًا لنجاح التشغيل الفعلي**. يلزم تطبيق `001`–`007` بعد الموافقة الصريحة والتحقق الحي من RLS وTriggers والـ Storage Policies.
2. **الكتابة متعددة الجداول عبر PostgREST من العميل:** عمليات حفظ `pets` + `pet_photos` + `pet_traits` وحفظ/استعادة `group_adoption_members` وإدراج `messages` + `message_attachments` تتضمن آليات استرجاع/تعويض best-effort لكنها ليست معاملة SQL ذرية واحدة؛ يجب اختبار حالات الفشل الجزئي والصلاحيات حيًا على `meow-staging`.
3. **تهيئة الأسرار السحابية خارج Git:** `ACCOUNT_DELETION_OTP_SECRET`، `EMAIL_PROVIDER=brevo` + `BREVO_API_KEY` (أو `RESEND_API_KEY`)، `EMAIL_FROM`، `SUPPORT_TO_EMAIL=mgrbusiness50@gmail.com`، `PUSH_WEBHOOK_SECRET`، `BACKGROUND_JOBS_SECRET`، `FIREBASE_SERVICE_ACCOUNT_JSON`.
4. **الميزات المؤجلة / المعطّلة:** `clinics`, `store`, `rescue`, `ads`, `stickers_enabled = false`, `flexible_group_subset_enabled = false` تبقى غير مفعّلة.
5. **الإشعارات:** منشئو الإشعارات الداخلية وطابور الدفع وجدولة إعادة المحاولة مكتملون محليًا في `006`، واسترداد الصفوف العالقة/المتوقفة وإرسالها الاحتياطي وتنظيف الفشل النهائي في `007`؛ التشغيل الفعلي يحتاج Webhook (INSERT + UPDATE) على `push_notification_outbox` وتشغيل Cron كل دقيقتين للعامل الخلفي وفق `supabase/admin/PUSH_OUTBOX_OPERATIONS.md`.

