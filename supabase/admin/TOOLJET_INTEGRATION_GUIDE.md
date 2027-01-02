# دليل ربط ToolJet بـ Meow Admin (REST API + جلسة المستخدم)

> **الحالة (2026-12-25):** جاهز للربط اليدوي. ToolJet **غير مربوط** بـ Supabase حتى الآن، ولم يتم إنشاء أي لوحة جديدة.
> **السيرفر:** الدوال الست منشورة ونشطة على meow-staging (منها `admin-reply-support`). Migration 009 **مُطبَّقة ومُتحقَّق منها** على meow-staging (2026-12-25)، فأقسام Reference/Ads/RBAC/Dashboard RPCs جاهزة للربط.
> **الهدف:** تطبيق Meow Admin الموجود في ToolJet (الأقسام الثمانية) يتصل بـ meow-staging عبر REST آمن فقط.

---

## 1. قواعد الأمان (إلزامية)

| مسموح في ToolJet | ممنوع منعًا باتًا |
| --- | --- |
| `VITE_SUPABASE_ANON_KEY` (مفتاح Anon العام) | `SUPABASE_SERVICE_ROLE_KEY` (Service Role) |
| `access_token` الخاص بجلسة المستخدم بعد تسجيل الدخول | كلمة مرور قاعدة البيانات (Postgres) |
| `refresh_token` الخاص بالمستخدم | `BREVO_API_KEY` أو أي مفتاح سيرفر |
| استدعاء Edge Functions بترويسة `Authorization: Bearer <user JWT>` | وضع أي مفتاح سيرفر داخل ToolJet أو المتصفح |

- الصلاحيات تُفرض في قاعدة البيانات عبر RLS + RBAC (`public.has_permission`) وفي Edge Functions. لا تعتمد على إخفاء الأزرار فقط.
- الـ Edge Functions تحتفظ بـ Service Role على السيرفر فقط؛ ToolJet لا يرسله أبدًا.
- لا تُخزَّن أسرار في متغيرات التطبيق أو الكود المصدري أو الـ Git.

---

## 2. اتصال واحد آمن (خطوات الربط اليدوي اللاحق)

### 2.1 إنشاء Data Source واحد في ToolJet
- النوع: **REST API**
- الاسم: `Meow Admin REST`
- Base URL: `https://xpqddjbccaqqygrmhkme.supabase.co`
- Headers الافتراضية (لكل الاستعلامات):
  - `apikey`: قيمة **Anon Key** لمشروع meow-staging (ضعها في Workspace Environment Variable مثل `MEOW_ANON_KEY`، وليست سرًا حساسًا لكن لا تخلطها مع Service Role).
  - `Content-Type: application/json`
  - `Authorization`: `Bearer {{state.meowAccessToken}}` (توكن المستخدم الحالي — يُضاف لكل استعلام يحتاج جلسة).

> يمكن أيضًا إنشاء Authorization header على مستوى كل استعلام بدلًا من الـ Data Source إذا كان ToolJet لا يدعم المتغيرات داخل Headers الافتراضية.

### 2.2 شاشة تسجيل الدخول في ToolJet (جلسة المستخدم)
أنشئ شاشة `Login` فيها حقلان: `email` و`password`، وزر يتصل بالاستعلامات التالية:

1. **MeowLogin** — `POST /auth/v1/token?grant_type=password`
   - Headers: `apikey: {{env.MEOW_ANON_KEY}}`, `Content-Type: application/json`
   - Body: `{ "email": "{{components.loginEmail.value}}", "password": "{{components.loginPassword.value}}" }`
   - النتيجة تحتوي: `access_token`, `refresh_token`, `expires_in`, `user.id`.
   - خزّن `access_token` و`refresh_token` و`user.id` في متغيرات حالة التطبيق (وعبر RunJS في `localStorage` إن أردت بقاء الجلسة بعد التحديث). لا تخزن كلمة المرور إطلاقًا.
2. **MeowRefreshToken** — `POST /auth/v1/token?grant_type=refresh_token`
   - Body: `{ "refresh_token": "{{state.meowRefreshToken}}" }`
   - استخدمه عند `401` أو قبل انتهاء `expires_in`.
3. **MeowLogout** — `POST /auth/v1/logout`
   - Header: `Authorization: Bearer {{state.meowAccessToken}}`
   - ثم امسح متغيرات الجلسة (لا تمسح متغيرات البيئة العامة).

### 2.3 متطلبات سيرفر (تُنفَّذ مرة واحدة بعد موافقة المالك)
- ✅ تطبيق `supabase/foundation/009_admin_backend_completion.sql` على meow-staging — تم 2026-12-25 ومُتحقَّق منه.
- ✅ نشر `admin-reply-support` على meow-staging (مع الدوال الخمس المنشورة مسبقًا) — تم 2026-12-25، ACTIVE وverify_jwt=true.
- ضبط أسرار Edge Functions:
  - `ALLOWED_ORIGINS`: يشمل أصل ToolJet (مثل `https://<tooljet-host>`) إلى جانب أصول التطبيق والويب. (مطلوب فقط إذا كان ToolJet يستدعي Edge Functions من المتصفح؛ ToolJet Server لا يرسل Origin).
  - `EMAIL_PROVIDER=brevo` + `BREVO_API_KEY` + `EMAIL_FROM` (لدالة الرد على الدعم).
  - الأسرار الموجودة مسبقًا للدوال الأخرى دون تغيير.
- تعيين مالك Meow كـ Super Admin بطريقة آمنة (بدون تخمين User ID):
  ```sql
  -- من SQL Editor أو server-side بـ service_role فقط
  SELECT public.admin_bootstrap_super_admin('owner@example.com');
  ```
- عدم استخدام `admin_bootstrap_super_admin` من ToolJet (مصلحة service_role فقط).

### 2.4 صيغة PostgREST الشائعة
- الفلاتر: `?id=eq.<uuid>`، `?status=eq.pending_review`، `?status=in.(new,in_progress)`، `?created_at=gte.2026-12-01T00:00:00Z`، `?details=ilike.*كلمة*`.
- الترتيب والصفحات: `?order=created_at.desc&limit=20&offset=0` (حد أقصى عملي 1000 صف لكل طلب REST).
- العدّ الكلي: أضف Header `Prefer: count=exact` واقرأ `Content-Range` (مثل `0-19/123`).
- إرجاع الصف بعد الكتابة: أضف `Prefer: return=representation`.
- عند إنشاء/تعديل عبر PATCH/DELETE يجب دائمًا وجود فلتر (مثل `?id=eq.<uuid>`) وإلا يرفض PostgREST الطلب.
- RPC: `POST /rest/v1/rpc/<function_name>` بجسم JSON يحتوي أسماء المعاملات.

---

## 3. عقود الاستعلامات لكل قسم (8 أقسام)

### القسم 1 — Dashboard
| العملية | الطلب | الصلاحية | ملاحظات |
| --- | --- | --- | --- |
| إحصائيات اللوحة | `POST /rest/v1/rpc/admin_dashboard_stats` — Body `{}` | أي موظف إداري نشط (`is_admin_staff`) | يرجع `users_total`, `pets_total`, `reports_pending`, `reports_total`, `support_open`, `support_total`, `staff_active`, `admin_audit_total`, `email_outbox_pending`, `email_outbox_failed`, `push_outbox_pending`, `push_outbox_failed` (إجمالي failed), `push_outbox_retryable_failed` (قابل لإعادة المحاولة), `push_outbox_terminal_failed` (فشل نهائي), `ads_enabled` |
| أحدث البلاغات | `GET /rest/v1/reports?select=id,target_type,status,created_at&order=created_at.desc&limit=5` | `reports.read` أو `reports.manage` | RLS تفلتر تلقائيًا |
| أحدث تذاكر الدعم | `GET /rest/v1/support_messages?select=id,subject,status,priority,created_at&order=created_at.desc&limit=5` | `support.read` أو `support.manage` | RLS تفلتر تلقائيًا |

### القسم 2 — Users & Pets
الاعتماد الأساسي على Edge Function `admin-moderation` (تتحقق من صلاحيات `super_admin` / `admin` / `moderator` عبر RBAC):
| العملية | الطلب | Body | الصلاحية |
| --- | --- | --- | --- |
| قائمة المستخدمين والحيوانات | `POST /functions/v1/admin-moderation` | `{ "action": "list_overview", "query": "نص البحث اختياري" }` | Super Admin / Admin / Moderator |
| حذف ناعم لملف حيوان | `POST /functions/v1/admin-moderation` | `{ "action": "delete_pet", "petId": "<uuid>", "reason": "سبب" }` | Super Admin / Admin / Moderator |
| حذف/أرشفة حساب مستخدم | `POST /functions/v1/admin-moderation` | `{ "action": "delete_user", "targetUserId": "<uuid>", "reason": "سبب" }` | Super Admin / Admin / Moderator (Moderator لا يستطيع حذف مشرف/مدير) |

- الاستجابة لـ `list_overview`: `{ ok, callerRole, users:[{id, role, name, city, email:"", phone, petsCount, createdAt}], pets:[{id, ownerId, ownerName, name, species, breed, status, adoptionType, photo, createdAt}] }`.
- `email` فارغ عمدًا لعدم كشف بريد auth؛ الهاتف متاح للإدارة.
- البحث يتم server-side حتى 5000 صف؛ اعرض الجدول في ToolJet مع Pagination من جهة العميل.
- الحذف يتطلب تأكيدًا مزدوجًا في واجهة ToolJet (إجراء مؤثر ولا رجعة فيه للحساب).

### القسم 3 — Reports
| العملية | الطلب | الصلاحية |
| --- | --- | --- |
| قائمة البلاغات | `GET /rest/v1/reports?select=id,reporter_id,target_user_id,target_user_name_snapshot,target_type,pet_id,conversation_id,reported_message_id,reason_id,details,status,reviewed_by,admin_notes,attachment_bucket,attachment_path,email_status,email_notified_at,email_attempt_count,email_last_error,created_at,updated_at,reason:report_reasons(id,code,label_ar)&order=created_at.desc&limit=20&offset=0` | `reports.read` أو `reports.manage` |
| تصفية | أضف `&status=eq.<pending_review|under_review|resolved|dismissed>` أو `&target_type=eq.<pet|chat|request|user|content|message>` | نفس ما فوق |
| تعديل حالة/ملاحظات | `PATCH /rest/v1/reports?id=eq.<uuid>` — Body `{ "status": "under_review", "admin_notes": "ملاحظة", "reviewed_by": "{{state.meowUserId}}" }` + `Prefer: return=representation` | `reports.manage` |
| رابط مؤقت لمرفق البلاغ | `POST /storage/v1/object/sign/report-attachments` — Body `{ "path": "<bucket path>", "expiresIn": 3600 }` | `reports.read` (أو المالك) |

- الحالات المسموحة: `pending_review`, `under_review`, `resolved`, `dismissed`.
- الأعمدة القابلة للتعديل فقط: `status`, `reviewed_by`, `admin_notes`. أي عمود آخر يُرفض على مستوى PostgreSQL (Migration 009).
- **لا يوجد حذف** للبلاغات من ToolJet (غير ممنوح ولا مطلوب).
- كل تعديل يُسجّل تلقائيًا في `admin_audit_logs` عبر Trigger في 004.

### القسم 4 — Support Inbox
| العملية | الطلب | الصلاحية |
| --- | --- | --- |
| قائمة التذاكر | `GET /rest/v1/support_messages?select=id,user_id,category_id,sender_name,reply_email,sender_phone,subject,message,attachment_bucket,attachment_path,status,priority,assigned_admin_id,admin_reply,replied_at,email_status,created_at,updated_at,category:support_categories(id,code,label_ar)&order=created_at.desc&limit=20&offset=0` | `support.read` أو `support.manage` |
| تصفية | أضف `&status=eq.<new|in_progress|replied|closed>` أو `&priority=eq.<low|normal|high|urgent>` | نفس ما فوق |
| فرز/إسناد داخلي | `PATCH /rest/v1/support_messages?id=eq.<uuid>` — Body `{ "status": "in_progress", "priority": "high", "assigned_admin_id": "{{state.meowUserId}}" }` | `support.manage` |
| **الرد على المستخدم وإرسال الإيميل** | `POST /functions/v1/admin-reply-support` — Body `{ "ticketId": "<uuid>", "reply": "نص الرد", "status": "replied" }` | `support.manage` |
| رابط مؤقت لمرفق الدعم | `POST /storage/v1/object/sign/support-attachments` — Body `{ "path": "<bucket path>", "expiresIn": 3600 }` | `support.read` (أو المالك) |

- دالة `admin-reply-support` هي المسار الرسمي للرد: تتحقق من `support.manage`، ترسل الرد عبر **Brevo** إلى بريد المستخدم المسجل فقط، تحفظ `admin_reply` و`status` و`replied_at` و`assigned_admin_id`، وتسجل `support.reply` في `admin_audit_logs`. **لا ترسل أي إشعار بريدي للإدارة**.
- الحالة الافتراضية للرد: `replied`؛ مسموح أيضًا `in_progress` أو `closed`.
- استجابة نجاح: `{ ok:true, ticketId, status, repliedAt, recipient:"xx***@domain", emailProvider:"brevo", emailSent:true, auditLogged:true }`.
- أخطاء: `403` صلاحية ناقصة، `503` إعداد Brevo ناقص، `502` فشل إرسال البريد (لا تتغير التذكرة)، `400` بيانات غير صالحة.
- إذا فشل الإرسال لا تعتمد على PATCH مباشر لتغيير الحالة إلى `replied`؛ أعد المحاولة عبر الدالة.
- الأعمدة القابلة للتعديل المباشر: `status`, `priority`, `assigned_admin_id`, `admin_reply`, `replied_at` (ويُفضّل استخدام الدالة للرد).

### القسم 5 — Admin Notifications
| العملية | الطلب | الصلاحية |
| --- | --- | --- |
| صندوق البريد الصادر (Outbox) | `POST /rest/v1/rpc/admin_list_email_outbox` — Body `{ "p_limit": 50, "p_status": null }` (الحالات: `pending`, `processing`, `sent`, `failed`) | `audit.read` أو `config.read` أو `support.read` |
| صندوق إشعارات Push | `POST /rest/v1/rpc/admin_list_push_outbox` — Body `{ "p_limit": 50, "p_status": null }` (الحالات: `pending`, `processing`, `sent`, `failed`, `skipped`؛ فلاتر الفشل: `failed_retryable` = `attempt_count < max_attempts`، `failed_terminal` = `attempt_count >= max_attempts`) | `audit.read` أو `config.read` أو `reports.read` |
| بلاغات بانتظار/فشل الإيميل | `GET /rest/v1/reports?select=id,target_type,status,email_status,email_notified_at,email_attempt_count,email_last_error,created_at&email_status=in.(pending,failed)&order=created_at.asc&limit=20` | `reports.read` |
| تذاكر بانتظار/فشل الإيميل | `GET /rest/v1/support_messages?select=id,subject,status,email_status,email_notified_at,email_attempt_count,email_last_error,created_at&email_status=in.(pending,failed)&order=created_at.asc&limit=20` | `support.read` |

- بريد الإدارة مقفل برمجيًا على `mgrbusiness50@gmail.com` في الدوال ولا يمكن تغييره من العميل.
- إشعارات الإدارة للبلاغات/الدعم لا تُرسل تلقائيًا من ToolJet؛ تُرسل عبر الدوال الموجودة عند إرسال المستخدم للبلاغ/الرسالة.
- لا توجد عمليات كتابة/حذف على الـ Outbox من ToolJet (service_role فقط).
- **لوحة Push Outbox:** اعرض `push_outbox_retryable_failed` و`push_outbox_terminal_failed` كبطاقتين منفصلتين (ولا تستخدم `push_outbox_failed` وحده لأنه يشمل الاثنين). استخدم `admin_list_push_outbox` مع `p_status = "failed_terminal"` لقائمة الفشل النهائي، و`p_status = "failed_retryable"` للقابل لإعادة المحاولة.
- المرجع الموحّد لـWebhook/Cron وتصنيف الفشل: `supabase/admin/PUSH_OUTBOX_OPERATIONS.md` (المفاتيح الجديدة مُضافة محليًا في 009 وتحتاج تفعيلًا سحابيًا لاحقًا).

### القسم 6 — Config & Reference
| العملية | الطلب | الصلاحية |
| --- | --- | --- |
| أقسام التطبيق | `GET /rest/v1/app_sections?select=*&order=sort_order.asc` / `PATCH /rest/v1/app_sections?id=eq.<uuid>` Body `{ "status": "active"|"coming_soon"|"disabled"|"maintenance", "sort_order": 1, "is_visible_in_nav": true, "metadata": {} }` | `sections.write` |
| أعلام الميزات | `GET /rest/v1/feature_flags?select=*&order=key.asc` / `PATCH /rest/v1/feature_flags?key=eq.<key>` Body `{ "enabled": true, "rollout_percent": 100, "target_platforms": ["android","web"], "metadata": {} }` | `flags.write` |
| إعدادات التطبيق | `GET /rest/v1/app_config_entries?select=*&order=namespace.asc,key.asc` / `POST /rest/v1/app_config_entries` Body `{ "namespace":"global", "key":"example_key", "value":"...", "value_type":"string", "description":"", "is_public":true, "change_reason":"..." }` / `PATCH /rest/v1/app_config_entries?id=eq.<uuid>` Body `{ "value": "...", "change_reason": "..." }` | `config.read` للقراءة، `config.write` للكتابة |
| البيانات المرجعية التسعة (قراءة) | `GET /rest/v1/<table>?select=*&order=sort_order.asc` | `config.read` أو `options.write` |
| البيانات المرجعية (إضافة) | `POST /rest/v1/<table>` Body بالحقول المطلوبة + `Prefer: return=representation` | `options.write` |
| البيانات المرجعية (تعديل) | `PATCH /rest/v1/<table>?id=eq.<uuid>` Body بالحقول + `Prefer: return=representation` | `options.write` |
| البيانات المرجعية (حذف) | `DELETE /rest/v1/<table>?id=eq.<uuid>` + `Prefer: return=representation` | `options.write` |

الجداول المرجعية التسعة:
1. `pet_species`: `code`, `label_ar`, `label_en`, `sort_order`, `is_active`
2. `pet_breeds`: `species_id` (من `pet_species`), `code`, `label_ar`, `label_en` (اختياري), `sort_order`, `is_active`
3. `pet_colors`: `code`, `label_ar`, `label_en`, `match_keywords` (text[]), `sort_order`, `is_active`
4. `pet_personality_traits`: `code`, `label_ar`, `sort_order`, `is_active`
5. `health_statuses`: `code`, `label_ar`, `compat_bonus` (0–20), `sort_order`, `is_active`
6. `vaccination_statuses`: `code`, `label_ar`, `compat_bonus`, `pair_compat_bonus` (0–20), `sort_order`, `is_active`
7. `geo_locations`: `code`, `name_ar`, `level` (`country|governorate|markaz|city|village`), `parent_code` (مطلوب لغير country), `parent_id` يُملأ تلقائيًا، `governorate_code`, `lat`, `lng`, `aliases` (text[]), `sort_order`, `is_active`
8. `support_categories`: `code`, `label_ar`, `sort_order`, `is_active`
9. `report_reasons`: `code`, `label_ar`, `applicable_targets` (`pet|chat|request|content|user|message`), `sort_order`, `is_active`

- `code` يجب أن يطابق `^[a-z][a-z0-9_]{1,...}$` حسب القيد في كل جدول.
- لا تحذف محافظة/مركزًا له أبناء في `geo_locations` (قيد RESTRICT يرفض الحذف).
- إعدادات `app_config_entries` لا تقبل مفاتيح تشبه الأسرار (`secret`, `password`, `api_key`, `service_role`, `token`...) بفضل قيد CHECK.
- كل إضافة/تعديل/حذف على البيانات المرجعية والإعدادات والأقسام والأعلام يُسجّل في `admin_audit_logs`.

### القسم 7 — Ad Placements
| العملية | الطلب | الصلاحية |
| --- | --- | --- |
| قائمة المواضع | `GET /rest/v1/ad_placements?select=*&order=sort_order.asc` | `config.read` أو `config.write` |
| إضافة موضع | `POST /rest/v1/ad_placements` Body بحقول الموضع + `Prefer: return=representation` | `config.write` |
| تعديل/تشغيل/إيقاف | `PATCH /rest/v1/ad_placements?id=eq.<uuid>` Body `{ "enabled": false }` أو `{ "test_mode": true }` أو `{ "frequency_every_n_requests": 2, "min_interval_seconds": 120, "max_impressions_per_session": 2 }` | `config.write` |
| حذف موضع | `DELETE /rest/v1/ad_placements?id=eq.<uuid>` | `config.write` |
| المفتاح الرئيسي للإعلانات | `PATCH /rest/v1/feature_flags?key=eq.ads_enabled` Body `{ "enabled": true }` | `flags.write` |
| قراءة التطبيق العامة | `POST /rest/v1/rpc/get_public_ad_placements` Body `{ "p_platform": "android" }` (بـ Anon Key فقط) | عام (`anon`, `authenticated`) |

حقول `ad_placements` المهمة:
- `code` (فريد، `^[a-z][a-z0-9_]{1,49}$`)، `title_ar`، `placement` (مثل `home_top_banner`)، `format` (`banner|native|interstitial|rewarded|app_open`)، `platform` (`android|ios|web|all`).
- `admob_unit_id` (Live — اتركه فارغًا حتى اعتماد حساب AdMob) و`test_admob_unit_id` (Test — قيم Google التجريبية مغروسة في البذور).
- الصيغة المقبولة لوحدات AdMob: `ca-app-pub-<16 رقمًا>/<10 أرقام>` أو نص فارغ.
- `enabled` (تشغيل/إيقاف الموضع)، `test_mode` (true = Test Ads).
- التكرار: `frequency_every_n_requests` (1–100)، `min_interval_seconds` (0–86400)، `max_impressions_per_session` (0–100 وتعني 0 بلا حد أقصى).
- نافذة الظهور: `starts_at`, `ends_at` (اختيارية)، `sort_order`.
- البذور الحالية: 5 مواضع Android بوضع Test (بانر Google التجريبي `ca-app-pub-3940256099942544/6300978111`) والـ Live فارغ، والمفتاح الرئيسي `ads_enabled` يبقى `false` حتى يفعّله المالك.

### القسم 8 — RBAC & Audit
| العملية | الطلب | الصلاحية |
| --- | --- | --- |
| الأدوار | `GET /rest/v1/admin_roles?select=id,code,name_ar,name_en,description,is_active,is_system&order=code.asc` | `rbac.manage` أو `audit.read` |
| الصلاحيات | `GET /rest/v1/role_permissions?select=id,code,description&order=code.asc` | `rbac.manage` |
| ربط الصلاحيات بالأدوار | `GET /rest/v1/admin_role_permissions?select=role_id,permission_id,role:admin_roles(code),permission:role_permissions(code)` | `rbac.manage` |
| تعيينات المستخدمين | `GET /rest/v1/user_role_assignments?select=id,user_id,role_id,assigned_by,reason,is_active,expires_at,revoked_at,created_at,role:admin_roles(code)&order=created_at.desc&limit=50` | `rbac.manage` (أو صف المستخدم نفسه) |
| إسناد دور | `POST /rest/v1/user_role_assignments` Body `{ "user_id":"<uuid>", "role_id":"<role uuid>", "assigned_by":"{{state.meowUserId}}", "reason":"سبب", "expires_at":null }` | `rbac.manage` + لا يمكن إسناد دور لنفسك |
| سحب دور | `PATCH /rest/v1/user_role_assignments?id=eq.<assignment id>` Body `{ "is_active": false, "revoked_at": "<ISO now>", "revoked_by": "{{state.meowUserId}}" }` | `rbac.manage` |
| سجل الإدارة (Audit) | `GET /rest/v1/admin_audit_logs?select=id,actor_user_id,action,target_table,target_id,old_data,new_data,reason,created_at&order=created_at.desc&limit=50&offset=0` | `audit.read` |

- فلاتر Audit المفيدة: `&action=eq.support.reply`، `&target_table=eq.support_messages`، `&actor_user_id=eq.<uuid>`، `&created_at=gte.<iso>`.
- `admin_audit_logs` للإضافة فقط (append-only)؛ أي UPDATE/DELETE مرفوض بـ Trigger.
- Super Admin يملك `rbac.manage`؛ Admin لا يملكها (لذلك لا يرى `admin_role_permissions` ولا يسند أدوارًا).
- تعيين Super Admin الأول لا يتم من ToolJet؛ استخدم `admin_bootstrap_super_admin(email)` بصلاحية service_role/server أو SQL Editor.

---

## 4. مصفوفة الصلاحيات المتوقعة (للفحص بعد الربط)

| الدور | Reports/Support | Reference | Config/Ads | RBAC | Audit |
| --- | --- | --- | --- | --- | --- |
| `super_admin` | كل الصلاحيات | CRUD | CRUD + flags + sections | إسناد/سحب + رؤية | قراءة |
| `admin` | `reports.manage` + `support.manage` | CRUD (`options.write`) | CRUD (`config.write`, `flags.write`, `sections.write`) | لا يملك `rbac.manage` | قراءة |
| `moderator` | `reports.manage` فقط (لا Support) | لا | لا | لا | لا |
| `support_agent` | `support.manage` + `support.read` فقط (لا Reports) | لا | لا | لا | لا |
| مستخدم عادي | لا شيء | قراءة عامة فقط | قراءة عامة فقط | لا | لا |

> تم التحقق من هذه المصفوفة محليًا على PostgreSQL (PGlite) بعد تطبيق 001–009: 60/60 فحصًا ناجحًا.

---

## 5. ما يلزم لربط ToolJet لاحقًا يدويًا (قائمة واحدة)
1. ✅ تطبيق Migration 009 على meow-staging — تم 2026-12-25 ومُتحقَّق منه.
2. ✅ نشر `admin-reply-support` — تم 2026-12-25 (مع الدوال الخمس المنشورة مسبقًا).
3. ضبط `EMAIL_PROVIDER=brevo` + `BREVO_API_KEY` + `EMAIL_FROM` + `ALLOWED_ORIGINS` في Supabase Edge Function Secrets.
4. ✅ تعيين Super Admin عبر `admin_bootstrap_super_admin('mgrbusiness50@gmail.com')` — تم 2026-12-25 (12/12 صلاحية، والحساب هو Super Admin النشط الوحيد).
5. إنشاء Data Source واحد `Meow Admin REST` بالـ Base URL وAnon Key فقط.
6. إنشاء شاشة Login وربط `Authorization: Bearer {{state.meowAccessToken}}` بكل استعلامات الإدارة.
7. إنشاء استعلامات الأقسام الثمانية حسب الجداول أعلاه وربطها بالجداول/النماذج في التطبيق الموجود.
8. اختبار قبول بحسابات حقيقية: Super Admin، Admin، Moderator، Support Agent، ومستخدم عادي (متوقع 403/صفوف صفرية).
