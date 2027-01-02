# Migration 009 — Admin Backend Completion (خطة التطبيق والأثر)

> **الحالة (2026-12-25):** **مُطبَّقة ومُتحقَّق منها على meow-staging** عبر Session Pooler (منفذ 5432) مرة واحدة (`APPLY_RESULT=OK`). التحقق: جدول `ad_placements` و5 بذور Test، والدوال الست، ومنح UPDATE على أعمدة محددة فقط للبلاغات والدعم (لا منح على مستوى الجدول)، وسياسات وTriggers الجداول المرجعية التسعة، و`ads_enabled=false`، و`get_public_ad_placements('android')` يرجع 0 صفوف، و`authenticated` لا يستطيع استدعاء `admin_bootstrap_super_admin`. **تعيين Super Admin تم 2026-12-25:** `admin_bootstrap_super_admin('mgrbusiness50@gmail.com')` نُفِّذت مرة واحدة بعد إنشاء حساب المالك، والنتيجة `{ ok: true, alreadyAssigned: false }`. التحقق: 12/12 صلاحية مفعّلة للحساب، والمستخدم العادي لا يستطيع إسناد دور لنفسه (RLS `42501`)، وعدد حسابات Super Admin النشطين = 1.
> **الملف:** `supabase/foundation/009_admin_backend_completion.sql`
> **لا تُعدّل 001–008** ولا يعيد هذا الملف تطبيق أي منها؛ كل ما فيه إضافي (Additive).

## 1. ما يضيفه الملف (SQL الموجود بالكامل في المسار أعلاه)
1. **تعديل البلاغات وتذاكر الدعم (أقل صلاحية):**
   - إلغاء `UPDATE` على مستوى الجدول عن `authenticated` للجدولين `reports` و`support_messages`.
   - منح `UPDATE` للأعمدة المسموحة فقط:
     - `reports`: `status`, `reviewed_by`, `admin_notes`.
     - `support_messages`: `status`, `priority`, `assigned_admin_id`, `admin_reply`, `replied_at`.
   - السياسات الحالية من 004 تبقى كما هي (`reports_staff_update` تتطلب `reports.manage`، و`support_staff_update` تتطلب `support.manage`).
   - Triggers التدقيق الحالية من 004 تبقى وتسجّل الفاعل تلقائيًا.
2. **إدارة البيانات المرجعية التسعة (`options.write`):**
   - منح `INSERT, UPDATE, DELETE` لـ `authenticated` على: `pet_species`, `pet_breeds`, `pet_colors`, `pet_personality_traits`, `health_statuses`, `vaccination_statuses`, `geo_locations`, `report_reasons`, `support_categories`.
   - سياسات RLS لكل جدول: قراءة كاملة للموظفين (`options.write` أو `config.read`)، وإضافة/تعديل/حذف عبر `options.write` فقط.
   - Trigger تدقيق `trg_write_admin_audit` على كل جدول (INSERT/UPDATE/DELETE).
   - القراءة العامة الحالية (`is_active = true`) دون تغيير.
3. **جدول `public.ad_placements` (إعلانات AdMob):**
   - حقول: الكود، العنوان، الموضع، الصيغة، المنصة، Live Unit ID، Test Unit ID، التشغيل، وضع الاختبار، التكرار (`frequency_every_n_requests`, `min_interval_seconds`, `max_impressions_per_session`)، نافذة زمنية، ترتيب، منشئ/محدث.
   - RLS: قراءة وتعديل عبر `config.read` / `config.write`، وTrigger تدقيق.
   - بذور: 5 مواضع Android بوضع Test تستخدم بانر Google التجريبي `ca-app-pub-3940256099942544/6300978111`؛ حقول Live فارغة.
   - دالة عامة `get_public_ad_placements(p_platform)` تُرجع المواضع المفعّلة داخل نافذتها فقط عندما يكون `feature_flags.ads_enabled = true` (يبقى `false` افتراضيًا).
4. **دوال لوحة الإدارة لـ ToolJet:**
   - `is_admin_staff()` (helper صلاحيات).
   - `admin_dashboard_stats()` — إحصائيات مجمعة للوحة.
   - `admin_list_email_outbox(p_limit, p_status)` — قراءة صندوق البريد الصادر وفق الصلاحيات.
   - `admin_list_push_outbox(p_limit, p_status)` — قراءة صندوق إشعارات Push وفق الصلاحيات.
5. **تعيين Super Admin الآمن بالبريد:**
   - `admin_bootstrap_super_admin(p_email)` بصلاحية `service_role` فقط. تبحث عن المستخدم في `auth.users` بالبريد (بدون تخمين User ID)، ثم تسند دور `super_admin` بشكل Idempotent.
   - مثال تنفيذ (SQL Editor أو server-side بـ service_role):
     `SELECT public.admin_bootstrap_super_admin('owner@example.com');`
   - ترجع `{ ok: true, userId, role: 'super_admin', alreadyAssigned }`.
6. **تسجيل الإصدار:** `schema_metadata.admin_backend_version = 1.0.0`.

## 2. التحقق المحلي المنفَّذ
- تطبيق `001` → `009` بالتسلسل على PostgreSQL محلي (PGlite 0.6.4 + pgcrypto): نجح.
- **60/60 فحصًا ناجحًا**: مصفوفة صلاحيات Super Admin / Admin / Moderator / Support Agent / مستخدم عادي، RLS على البلاغات والدعم، حظر تعديل الأعمدة غير المسموحة، CRUD البيانات المرجعية + التدقيق، إدارة `ad_placements` وRPC العام (Test/Live/الإيقاف/المفتاح الرئيسي)، إسناد الأدوار، قراءة Audit وحمايته من UPDATE/DELETE، دوال Dashboard/Outbox، وbootstrap حسابات Super Admin.
- اختبارات Vitest المستهدفة: `tests/adminBackendCompletion.test.ts` و`tests/adminReplySupport.test.ts` (10/10) + ملف التحقق `.freebuff-work/verify-migration-009.mjs` (يتطلب `@electric-sql/pglite`).

## 3. خطة التنفيذ (بعد الموافقة الصريحة فقط)
1. أخذ نسخة احتياطية/لقطة من meow-staging والتأكد أن Foundation 001–008 COMPLETE (معروف من الفحص السابق).
2. مراجعة SQL النهائي للملف `supabase/foundation/009_admin_backend_completion.sql`.
3. تنفيذ الملف دفعة واحدة عبر SQL Editor أو `psql`/Session Pooler بحساب المالك (بدون حفظ بيانات الاعتماد في ملفات).
4. التحقق بعد التطبيق:
   - وجود الجدول `public.ad_placements` و5 بذور.
   - وجود الدوال `get_public_ad_placements`, `admin_dashboard_stats`, `admin_list_email_outbox`, `admin_list_push_outbox`, `admin_bootstrap_super_admin`.
   - `schema_metadata.admin_backend_version = 1.0.0`.
   - فحص GRANT/RLS: `reports`/`support_messages` أعمدة محددة، والجداول المرجعية التسعة بسياسات CRUD.
5. ✅ نشر `admin-reply-support` (تم 2026-12-25)، ثم ضبط أسرار Brevo (متبقٍ).
6. ✅ استدعاء `admin_bootstrap_super_admin` ببريد المالك (تم 2026-12-25؛ الحساب `mgrbusiness50@gmail.com` أصبح Super Admin).
7. تنفيذ اختبار قبول بحسابات حقيقية على staging (Super Admin / Moderator / Support Agent) وتعديل/حذف فعلي محدود.

## 4. الأثر المتوقع
- **تغييرات هيكلية إضافية فقط**: جدول واحد + دوال + سياسات + Triggers + Grants. لا حذف بيانات ولا تعديل بيانات قائمة.
- **لا تغيير على 001–008**.
- **أثر أمني إيجابي**: تقييد أعمدة UPDATE للبلاغات/الدعم، CRUD مرجعي بصلاحية `options.write` مع تدقيق كامل، فصل إعدادات الإعلانات، bootstrap آمن.
- **أثر تشغيلي**: يمكن لـ ToolJet بعد الربط إدارة كل الأقسام عبر جلسة المستخدم + RLS. المفتاح `ads_enabled` يبقى `false` (لا إعلانات حقيقية في التطبيق حتى تفعيله وربط Android).
- **بدون تعديل**: Edge Functions الخمس المنشورة، Storage policies، بيانات المستخدمين.

## 5. التراجع (Rollback) إن لزم
- حذف الدوال الخمس الجديدة والجدول `ad_placements` (مع Triggers/السياسات المرتبطة).
- إعادة `GRANT UPDATE ON TABLE public.reports TO authenticated;` و`support_messages` كما في 004، وإلغاء Grants/سياسات/Triggers البيانات المرجعية التسعة.
- حذف مفتاح `admin_backend_version` من `schema_metadata`.
- ملاحظة: صفوف `admin_audit_logs` الناتجة عن اختبارات staging تبقى (append-only) ولا تُحذف.

## 6. حالة التنفيذ الحالية (2026-12-25)
- SQL مكتوب ومختبر محليًا: نعم (PGlite 60/60 على 001→009).
- الموافقة الصريحة على التطبيق: نعم.
- تطبيق على Supabase: **تم** 2026-12-25 عبر Session Pooler (منفذ 5432) مرة واحدة، دون حفظ بيانات الاعتماد. النتيجة: `admin_backend_version = 1.0.0`.
- نشر `admin-reply-support`: **تم** — ACTIVE، version=1، `verify_jwt=true`، والاستدعاء بلا توكن يرجع 401.
- الدوال الست على staging: admin-moderation، send-support-email، delete-account، send-push-notification، process-background-jobs، admin-reply-support (كلها ACTIVE).
- تحقق 001–008: `schema_metadata` على staging يحمل مفاتيحها (`schema_version`, `foundation_phase`, `p3_rbac_version`, `p4_ops_version`, `notifications_version`, `push_recovery_version`, `attachment_ownership_version`).
- تعيين Super Admin: **تم** 2026-12-25 — نُفِّذ `SELECT public.admin_bootstrap_super_admin('mgrbusiness50@gmail.com');` مرة واحدة على staging عبر Session Pooler (`ok=true`, `alreadyAssigned=false`).
  - إسناد نشط واحد: `super_admin` للحساب `mgrbusiness50@gmail.com` (بدون انتهاء، `reason=bootstrap_super_admin`).
  - جميع الصلاحيات الإدارية الـ12 مرتبطة بالدور، وفحص `has_permission()` للحساب أعاد `true` للاثنتي عشرة كلها؛ `is_admin_staff()` = `true`.
  - مستخدم عادي (Authenticated) لا يستطيع إدخال/تعديل إسناد لنفسه: RLS ترفض بـ `42501`، واستدعاء `admin_bootstrap_super_admin` مرفوض بـ `42501`.
  - الحساب هو Super Admin الأساسي الوحيد: إسنادات `super_admin` النشطة = 1، والمستخدمون المختلفون = 1، وإجمالي `auth.users` = 1.
  - لم يُنشأ حساب جديد ولم يُعدَّل أي حساب آخر.

### استعلام التحقق بعد تطبيق 009 (من SQL Editor)
```sql
SELECT key, value FROM public.schema_metadata WHERE key = 'admin_backend_version';
SELECT to_regclass('public.ad_placements') AS ad_placements_table;
SELECT count(*) AS ad_seeds FROM public.ad_placements;
SELECT proname FROM pg_proc WHERE proname IN (
  'get_public_ad_placements','is_admin_staff','admin_dashboard_stats',
  'admin_list_email_outbox','admin_list_push_outbox','admin_bootstrap_super_admin'
) ORDER BY proname;
SELECT grantee, privilege_type, column_name
FROM information_schema.column_privileges
WHERE table_schema='public' AND table_name IN ('reports','support_messages')
  AND grantee='authenticated' AND privilege_type='UPDATE'
ORDER BY table_name, column_name;
SELECT tablename, policyname FROM pg_policies
WHERE schemaname='public' AND tablename IN (
  'pet_species','pet_breeds','pet_colors','pet_personality_traits','health_statuses',
  'vaccination_statuses','geo_locations','report_reasons','support_categories','ad_placements'
) ORDER BY tablename, policyname;
SELECT enabled FROM public.feature_flags WHERE key='ads_enabled';
```

### تعيين Super Admin (بعد توفير بريد المالك، من SQL Editor)
```sql
SELECT public.admin_bootstrap_super_admin('<owner-email>');
```
