# دليل ربط لوحة إدارة Meow على ToolJet Cloud (Supabase: `xpqddjbccaqqygrmhkme`)

يوفّر هذا الدليل تعليمات التنفيذ الدقيقة لربط **تطبيق ToolJet Cloud الواحد (RTL عربي، AppShell، وجميع المسارات الـ11)** بمشروع Supabase الجديد فقط (`xpqddjbccaqqygrmhkme`) بالاعتماد على:
- [`docs/tooljet-admin-contract.json`](./tooljet-admin-contract.json) (العقد المرجعي الموحّد للأدوار الـ5 والصلاحيات الـ12)
- [`docs/tooljet-data-source-and-queries.json`](./tooljet-data-source-and-queries.json) (إعداد Data Source + الثوابت/المتغيرات + **35 استعلام API جاهز للنسخ**)

> **ملاحظة صادقة:** تطبيق **AppShell ذو المسارات الـ11** موجود داخل مساحة عمل **ToolJet Cloud** الخارجية وليس داخل هذا المستودع؛ لذلك لا يمكن تعديل مكوناته من هنا مباشرةً، ولم يتم إنشاء أي واجهة بديلة أو تعديل أي SQL أو Edge Functions. اتّبع الخطوات التالية بدقة لربط كل مسار باستعلاماته الحقيقية.

---

## 1. إعداد مصدر البيانات الوحيد داخل ToolJet Cloud

1. افتح **Data Sources → Add Data Source → REST API** (لا تستخدم موصّل Supabase الأصلي ولا الاتصال المباشر بـ PostgreSQL).
2. الاسم: `meow_supabase_staging_rest`
3. **Base URL:** `https://xpqddjbccaqqygrmhkme.supabase.co`
4. **Authentication:** `None` (يُمرَّر JWT لكل إداري عبر Headers).
5. **Default Headers:**
   - `apikey`: `{{constants.MEOW_SUPABASE_PUBLISHABLE_KEY}}`
   - `Content-Type`: `application/json`
6. أنشئ **Global Constants** في ToolJet:
   - `MEOW_SUPABASE_PROJECT_REF` = `xpqddjbccaqqygrmhkme`
   - `MEOW_SUPABASE_URL` = `https://xpqddjbccaqqygrmhkme.supabase.co`
   - `MEOW_SUPABASE_PUBLISHABLE_KEY` = *(أدخله يدويًا: Publishable / Anon Key فقط من Supabase → Project Settings → API — يُمنع إدخال أي مفتاح خادم مميّز أو كلمة مرور DB).*

---

## 2. متغيرات الجلسة (Variables) داخل تطبيق ToolJet

أنشئ المتغيرات التالية (من `Variables` في الشريط الأيمن):
`accessToken`, `refreshToken`, `currentUserId`, `currentUserEmail`, `callerRole`, `permissions` (`{}`), `selectedLookupTable` (`pet_species`), `reportsOffset` (`0`), `supportOffset` (`0`), `auditOffset` (`0`).

في جميع الاستعلامات المحمية أضف Header:
- `Authorization`: `Bearer {{variables.accessToken}}`

---

## 3. التحقق من RBAC الفعلي (`004_p3_rbac_security_audit.sql`)

الأدوار الفعلية في قاعدة البيانات (**5 أدوار / 12 صلاحية**):
- **`super_admin`**: جميع الصلاحيات الـ12 (`config.read`, `config.write`, `sections.write`, `flags.write`, `options.write`, `reports.read`, `reports.manage`, `support.read`, `support.manage`, `users.moderate`, `audit.read`, `rbac.manage`).
- **`admin`**: جميع الصلاحيات عدا `rbac.manage`.
- **`moderator`**: `reports.read`, `reports.manage`, `users.moderate`.
- **`support_agent`**: `support.read`, `support.manage`.
- **`analyst`**: `config.read`, `audit.read`, `reports.read`, `support.read`.

**تصحيح مهم بعد فحص `004_p3_rbac_security_audit.sql`:**
صلاحيات `GRANT UPDATE` مفعّلة **بالفعل** في `004` على الجداول التالية:
- `public.reports` (`reports.manage`)
- `public.support_messages` (`support.manage`)
- `public.app_sections` (`sections.write`)
- `public.feature_flags` (`flags.write`)
- `public.app_config_entries` (`SELECT, INSERT, UPDATE` بـ `config.read` / `config.write`)
- `public.user_role_assignments` (`SELECT, INSERT, UPDATE` بـ `rbac.manage` مع منع التعديل على الذات `user_id <> auth.uid()`)

---

## 4. ربط جميع المسارات الـ11 باستعلاماتها الحقيقية (دون حذف أي مكون)

> جميع تفاصيل `path` و`headers` و`body` الجاهزة للنسخ موجودة داخل `docs/tooljet-data-source-and-queries.json`.

| # | المسار في AppShell | الاستعلامات المرتبطة | الحالة الفعلية |
|---|---|---|---|
| 1 | تسجيل الدخول (`login`) | `auth_sign_in`, `auth_refresh_session`, `auth_logout`, `rbac_check_permission` | **جاهز** |
| 2 | لوحة التحكم (`dashboard`) | `dashboard_overview`, `dashboard_reports_summary`, `dashboard_support_summary` | **جاهز** (مع ضبط `ALLOWED_ORIGINS`) |
| 3 | المستخدمون (`users`) | `users_list` (`data.users`), `users_delete`, `conversations_freeze` | **جاهز** |
| 4 | الحيوانات (`pets`) | `pets_list` (`data.pets`), `pets_delete` | **جاهز** |
| 5 | البلاغات (`reports`) | `reports_list`, `reports_update` | **جاهز (قراءة وتحديث)** |
| 6 | صندوق الدعم (`support`) | `support_list`, `support_update_ticket`, *(+ `support_send_brevo_reply` لاحقًا)* | **قراءة وتحديث جاهزان** — إرسال بريد Brevo ينتظر دالة `admin-reply-support` |
| 7 | الإشعارات (`notifications`) | `notifications_list` | **قراءة صفوف المستخدم الحالي فقط** — البث الجماعي ينتظر Edge Function مخصصة |
| 8 | الأقسام والخصائص والإعدادات (`sections_flags`) | `sections_list`, `sections_update`, `feature_flags_list`, `feature_flags_update`, `config_entries_list`, `config_entries_update`, `config_versions_list` | **جاهز** *(ملاحظة: أضف سياسة SELECT للإداريين لاحقًا لرؤية الأقسام المعطّلة)* |
| 9 | البيانات المرجعية (`reference_data`) | `reference_lookup_list` (الجداول الـ9) | **جاهز (قراءة فقط)** — التعديل ينتظر سياسات `options.write` |
| 10 | مواضع الإعلانات (`ad_placements`) | `ads_flag_get`, `ads_flag_update` (`ads_enabled`) | **المفتاح العام جاهز** — المواضع التفصيلية اختيارية (`ad_placements`) |
| 11 | الصلاحيات وسجل العمليات (`roles_permissions` & `audit_logs`) | `rbac_roles_list`, `rbac_permissions_list`, `rbac_role_permissions_list`, `rbac_assignments_list`, `rbac_assign_role`, `rbac_revoke_role`, `audit_logs_list` | **جاهز** |

---

## 5. ما يحتاج إدخالًا يدويًا فقط (Checklist قبل التشغيل)

1. إدخال قيمة **`MEOW_SUPABASE_PUBLISHABLE_KEY`** في Global Constants داخل ToolJet (من Supabase → Project Settings → API).
2. إضافة نطاق **ToolJet Cloud** الدقيق (مثل `https://app.tooljet.com` أو نطاق مساحة العمل المخصص لديك) داخل Secret **`ALLOWED_ORIGINS`** في `xpqddjbccaqqygrmhkme` حتى تقبل دالة `admin-moderation` طلبات المتصفح دون خطأ CORS.
3. التأكد من وجود سجل في `public.user_role_assignments` لحساب المدير الإداري بدور `super_admin` في `xpqddjbccaqqygrmhkme`.
4. ربط أزرار وجداول الصفحات الـ11 في AppShell RTL باستعلامات `docs/tooljet-data-source-and-queries.json` بدل أي Mock/Static Data، وإخفاء الأزرار حسب نتيجة `rbac_check_permission`.
5. **بنود اختيارية/لاحقة في Backend (لم تُعدّل هنا):**
   - دالة `admin-reply-support` لإرسال رد Brevo لبريد المستخدم فقط (`notifyAdmin: false`).
   - سياسات `GRANT INSERT/UPDATE/DELETE` + `has_permission('options.write')` للجداول المرجعية الـ9.
   - سياسة `SELECT` إدارية على `public.app_sections` لعرض الأقسام `disabled` / `maintenance`.
   - *(اختياري)* جدول `public.ad_placements` ودالة إشعارات جماعية ودالة `admin-outbox-stats`.
