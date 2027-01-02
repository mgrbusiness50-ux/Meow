# حزمة التفعيل اليدوي — Push Notifications على `meow-staging`

**المشروع المستهدف حصريًا:** `meow-staging` — `xpqddjbccaqqygrmhkme`
**ممنوع:** تنفيذ أي خطوة على المشروع القديم أو أي مشروع إنتاجي آخر.

هذه حزمة تنفيذ يدوي من Supabase Dashboard وSQL Editor، ولا تحتوي أي مفاتيح أو كلمات مرور أو قيم أسرار. لا تنشئ أي أسرار ضعيفة أو افتراضية.

## الملفات

| الملف | الاستخدام |
| --- | --- |
| `01_sql_editor.sql` | ملف SQL واحد مرتب بالمراحل: Preflight، تحديث الدالتين، تفعيل `pg_cron`/`pg_net`، فحص Vault، جدولة Cron بحماية من التكرار، تحقق نهائي، ومرجع التراجع |
| `02_dashboard_steps.md` | خطوات Dashboard فقط: Edge Function Secrets، Vault Secrets، Webhook، مراقبة السجلات، والتراجع |
| `README.md` | ترتيب التنفيذ ونقاط التحقق بين المراحل |

> **الحالة على `meow-staging`:** Stage 0 وStage 1 **مكتملتان**. لا تعد تشغيلهما إلا للتحقق أو التراجع. ابدأ التنفيذ من **Stage 2.0** ثم **Stage 2.1**.

## قبل البدء

1. افتح Dashboard وتأكد أن المشروع المحدد هو **meow-staging** وRef في الرابط هو `xpqddjbccaqqygrmhkme`. إذا اختلف المشروع أو الـRef في الرابط، **توقف فورًا ولا تنفّذ أي أمر**.
2. الحزمة تتحقق داخل SQL من `schema_metadata.target_project_ref = "xpqddjbccaqqygrmhkme"` و`target_project_name = "meow-staging"` في Stage 0.0 ثم Stage 1 وStage 2.0 وStage 4، وترفع استثناء عند الاختلاف. عند ظهور أي استثناء توقف ولا تحاول تجاوزه.
3. لا تشغّل الملف كاملًا دفعة واحدة. نفّذ **مرحلة واحدة** من `01_sql_editor.sql` في كل مرة، واقرأ نتيجة التحقق، ثم انتقل للخطوة التالية.
4. لا تطبع قيم الأسرار ولا تحفظها في ملفات المشروع أو السجل أو Git.
5. الدالتان المستهدفتان منشورتان بالفعل على staging، ولا حاجة إلى Deploy في هذه الحزمة.

## ترتيب التنفيذ

| # | المكان | الإجراء | التحقق قبل الانتقال |
| --- | --- | --- | --- |
| 1 | **SQL Editor** | **Stage 0 — Preflight (مكتمل، قراءة فقط):** حارس المشروع 0.0، تأكيد الهوية، وجود الطابور والدالتين، الإضافات وVault، حفظ تعريف الدالتين، وفحص Webhook/Cron المكرر | مكتمل على staging؛ احتفظ بنتيجة 0.5 للتراجع |
| 2 | **SQL Editor** | **Stage 1 — تحديث `admin_dashboard_stats()` و`admin_list_push_outbox()` (مكتمل)** | مكتمل على staging؛ التوقيعات و`SECURITY DEFINER` و`search_path=""` والصلاحيات ومفاتيح الإحصاءات الجديدة |
| 3 | **SQL Editor** | **Stage 2.0 — Schema Preflight (قراءة فقط):** حارس المشروع، رفض أعمدة migrations القديمة، مطابقة أعمدة الطابور وأنواعها مع `foundation/`، والتحقق من `requeue_retryable_push_outbox(integer,integer)` و`prune_completed_push_outbox(integer)` وتوقيعهما وأسماء معاملاتهما (`p_batch_limit`/`p_stale_processing_seconds` و`p_retention_days`) ونتيجتهما وصلاحية `service_role` | الحارس ينجح؛ لا استثناء `legacy_migrations_007_009_push_outbox_schema_detected_stop`؛ `push_outbox_column_count = 17`؛ `requeue` يعيد `SETOF public.push_notification_outbox`؛ `prune` يعيد `integer` |
| 4 | **SQL Editor** | **Stage 2.1 — تفعيل `pg_cron` و`pg_net`** | الحارس ينجح؛ Stage 2.2: ظهور الامتدادين و`cron.job` و`net.http_post` |
| 5 | **Dashboard** | **Edge Function Secrets:** فحص/إنشاء `PUSH_WEBHOOK_SECRET`، `BACKGROUND_JOBS_SECRET`، وسر Firebase وفق `02_dashboard_steps.md` القسم 1 | ظهور الأسماء المطلوبة؛ لا تطبع القيم؛ فحص مطابقة Webhook الآمن (القسم 1.5) |
| 6 | **Dashboard** | **Vault Secrets:** فحص/إنشاء `supabase_project_url` و`background_jobs_secret` وفق القسم 2 | صفحة Vault تعرض الاسمين؛ القيمة غير معروضة |
| 7 | **SQL Editor** | **Stage 3 — فحص Vault (قراءة فقط)** | صفان `is_present = true`؛ `matches_expected_staging_url = true`؛ كل اسم موجود مرة واحدة بالضبط ولا تكرار |
| 8 | **Dashboard** | **Webhook:** فحص عدم وجود Webhook مكرر، تفعيل تكامل Database Webhooks إن لزم، إنشاء `meow-push-outbox-webhook` (INSERT + UPDATE، HTTP Request، `x-webhook-secret`، Timeout=10000ms) وفق القسم 3 | قائمة Dashboard تعرض Hook واحدًا؛ Stage 5.4 يعرض Trigger واحدًا لديه `is_database_webhook = true` بـINSERT+UPDATE فقط، و`database_webhook_trigger_count = 1`؛ `trg_push_outbox_retry_schedule` طبيعي |
| 9 | **SQL Editor** | **Stage 4 — جدولة Cron بحماية من التكرار** | الحارس ينجح؛ Stage 4.2: مهمة واحدة `meow-process-background-jobs` بجدولة `*/2 * * * *` ومهلة `60000` وبدون أسرار حرفية؛ استعلاما التعارض = 0 صفوف |
| 10 | **SQL Editor + Dashboard** | **Stage 5 — التحقق النهائي + السجلات** وفق `02_dashboard_steps.md` القسم 5 | الامتدادات، الدوال، Vault، Cron، Webhook، `webhook_trigger_function_present`، `net._http_response`/`cron.job_run_details` الاختيارية عند توفرها، ملخص الطابور، وسجلات الدوال خالية من الأخطاء |
| 11 | **Dashboard + SQL** | **التراجع الآمن فقط عند الفشل** وفق `02_dashboard_steps.md` القسم 6 وذيل `01_sql_editor.sql` | إزالة Webhook و/أو Cron فقط؛ لا حذف بيانات أو extensions أو Vault secrets تلقائيًا |

## مسار `migrations/` القديم

- `supabase/foundation/` هو **المرجع الوحيد** للبنية الجديدة.
- `supabase/migrations/001`–`009` تاريخ قديم محفوظ فقط. لا تطبّقه ولا تعدّله ولا تحذفه ولا تستخدم `supabase db push` معه.
- `007_push_notifications.sql` و`009_production_hardening.sql` يستخدمان أعمدة قديمة (`event_type`، `sent_at`) غير متوافقة مع الدوال الحالية. **Stage 2.0** يرفضها برسالة `legacy_migrations_007_009_push_outbox_schema_detected_stop`.
- إن ظهر هذا الاستثناء: توقف ولا تشغّل Stage 2.1 ولا Webhook ولا Cron، وراجع `supabase/migrations/README.md`.

## مراجع مرتبطة

- `supabase/admin/PUSH_OUTBOX_OPERATIONS.md` — المرجع الموحّد لـWebhook/Cron وتصنيف الفشل والمراقبة.
- `supabase/foundation/009_admin_backend_completion.sql` — المصدر المرجعي لتعريفات الدوال.
- `supabase/foundation/README.md` و`supabase/migrations/README.md` — مرجع البنية الجديدة وتحذير المسار القديم.
- `supabase/functions/send-push-notification/index.ts` و`supabase/functions/process-background-jobs/index.ts` — سلوك الدالتين.
