# تشغيل Push Outbox — المرجع الموحّد لـWebhook وCron

هذا الملف هو **المرجع الوحيد** لإعداد Webhook وCron الخاصين بـ`push_notification_outbox`، وتصنيف الفشل، والمراقبة.
أي وثيقة أخرى تشير إلى هذه الإعدادات يجب أن تحيل إلى هنا بدل تكرار القيم، باستثناء حزمة التنفيذ اليدوي `supabase/admin/push-outbox-activation/` التي تحتوي الخطوات اللازمة للتنفيذ.

- **الحالة المرجعية:** Stage 0 وStage 1 مكتملتان على `meow-staging`، والدالتان `send-push-notification` و`process-background-jobs` منشورتان. الخطوات المتبقية تبدأ من Stage 2.0 (Schema Preflight) ثم Stage 2.1 (`pg_cron` و`pg_net`)، ثم Webhook وVault وCron؛ الحزمة اليدوية الكاملة في `supabase/admin/push-outbox-activation/`.
- **ممنوع في هذه المرحلة:** إنشاء Webhook/Cron أو تنفيذ SQL أو نشر أي شيء تلقائيًا. القيم أدناه مرجعية فقط، والتنفيذ يكون يدويًا ومرحلة واحدة بمرحلة.
- **لا تضع أي سر حرفي** في SQL أو هذا الملف أو أي ملف في المستودع.

---

## 1. التدفق النهائي

1. إنشاء إشعار داخلي يستدعي `enqueue_external_push_for_notification()` فيضيف صفًا إلى `public.push_notification_outbox` (Idempotency: `'notif:' || notification_id`).
2. **Database Webhook** على الجدول لأحداث **INSERT + UPDATE** يستدعي `send-push-notification`.
3. الدالة تقوم بـ**claim ذري** للصف (`pending`، أو `failed` مستحق، أو `processing` قديم)، ثم ترسل عبر FCM HTTP v1.
4. عند الفشل يجدول Trigger `trg_push_outbox_retry_schedule` إعادة المحاولة (Backoff أسّي من 30 ثانية إلى 1800 ثانية).
5. عند إعادة الصف إلى `pending` عبر `requeue_retryable_push_outbox` يُطلق **UPDATE** فيصل Webhook إلى الدالة. تحديثات الحالة غير `pending` يتجاهلها Edge Function (`non_pending_update_ignored`).
6. **Cron** كل دقيقتين يستدعي `process-background-jobs` كمسار احتياطي: يعيد جدولة الصفوف القابلة للإعادة، ويرسل الصفوف المُعادة (`SETOF`) إلى `send-push-notification`، وينظّف القديم، ويراقب عدادات البريد.

---

## 2. Database Webhook النهائي

| الحقل | القيمة النهائية |
| --- | --- |
| الجدول | `public.push_notification_outbox` |
| الأحداث | **INSERT و UPDATE** (كلاهما مطلوب) |
| الطريقة | `POST` |
| عنوان staging | `https://xpqddjbccaqqygrmhkme.supabase.co/functions/v1/send-push-notification` (الإنتاج لاحقًا بعنوان مشروعه المستقل) |
| المهلة | `10000` ms (الحد الأقصى المسموح في Dashboard؛ الافتراضي 1000ms) |
| الترويسة | `x-webhook-secret: <PUSH_WEBHOOK_SECRET>` (القيمة من Supabase Edge Function Secrets، وليست هنا) |
| السر في Edge | `PUSH_WEBHOOK_SECRET` |
| التحقق من JWT | `verify_jwt = false` للدالة، والحماية عبر `x-webhook-secret` أو `service_role` Bearer |

### لماذا INSERT + UPDATE معًا؟

- **INSERT:** يرسل الإشعارات الجديدة فورًا.
- **UPDATE:** ضروري لأن `requeue_retryable_push_outbox` يعيد الصف الفاشل/المتوقف إلى `pending` عبر `UPDATE`، وكذلك عند تغيير الحالة من `pending` إلى `pending`.
- **لا يسبب تكرارًا:** الدالة تتجاهل أي UPDATE تكون حالته `processing` أو `failed` أو `sent` أو `skipped`. والـclaim الذري يضمن أن طلبًا واحدًا فقط يملك الصف، وأي طلب آخر يرجع `dispatch_in_progress` أو `already_processed`.
- **لا يستخدم `public.notifications` Webhook:** المسار المعتمد هو `push_notification_outbox` فقط، لأن Trigger الإشعارات ينشئ صفوف الطابور بنفسه.

### تطابق الترويسات

- يقرأ Edge Function الترويسة `x-webhook-secret` (أسماء ترويسات HTTP غير حساسة لحالة الأحرف).
- استخدم **نفس القيمة** الموجودة في `PUSH_WEBHOOK_SECRET` داخل Edge Function Secrets.
- لا تضف الترويسة إلى أي عميل/تطبيق؛ هي للسيرفر فقط.

---

## 3. Cron النهائي (pg_cron + pg_net)

| الحقل | القيمة النهائية |
| --- | --- |
| اسم المهمة | `meow-process-background-jobs` |
| الجدولة | `*/2 * * * *` (كل دقيقتين) |
| الدالة | `process-background-jobs` |
| الطريقة | `POST` |
| الترويسة 1 | `Content-Type: application/json` |
| الترويسة 2 | `x-worker-secret: <background_jobs_secret>` من Vault |
| Body | `{}` |
| المهلة | `timeout_milliseconds := 60000` (لأن افتراضي `pg_net` قصير جدًا) |
| Vault secret 1 | `supabase_project_url` = عنوان المشروع الأساسي **بدون `/` في النهاية** |
| Vault secret 2 | `background_jobs_secret` = **نفس قيمة** `BACKGROUND_JOBS_SECRET` في Edge Function Secrets |

### SQL مرجعي — لا يُنفّذ تلقائيًا

يتطلب نجاح Stage 2.0 (Schema Preflight)، ثم تفعيل `pg_cron` و`pg_net` في Stage 2.1 (أو من Dashboard)، وإضافة سري Vault قبل الجدولة. لا تستخدم المقتطف أدناه مباشرة؛ استخدم Stage 4 المحمي في `supabase/admin/push-outbox-activation/01_sql_editor.sql` لمنع التكرار والتحقق من المشروع والسرين.

- **المسار القديم:** `supabase/migrations/001`–`009` تاريخ فقط ولا يُطبَّق. المرجع الوحيد للبنية الجديدة هو `supabase/foundation/`؛ راجع `supabase/migrations/README.md`. مخطط `007`/`009` القديم يرفضه Stage 2.0.

```sql
-- مرجع فقط: لا يُنفّذ مباشرة. النسخة المحمية موجودة في Stage 4 من حزمة التفعيل.
-- تأكد أولًا من وجود السرين في Vault بدون طباعة قيمهما:
-- SELECT name FROM vault.decrypted_secrets
-- WHERE name IN ('supabase_project_url', 'background_jobs_secret');
SELECT cron.schedule(
  'meow-process-background-jobs',
  '*/2 * * * *',
  $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'supabase_project_url')
           || '/functions/v1/process-background-jobs',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-worker-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'background_jobs_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);
```

- لتغيير الجدولة لاحقًا: `SELECT cron.unschedule('meow-process-background-jobs');` ثم أعد التنفيذ.
- إذا كان `supabase_project_url` ينتهي بـ`/` فسيصبح المسار مزدوج الشرطة؛ أزل الشرطة الأخيرة.
- إذا اختلف `background_jobs_secret` عن `BACKGROUND_JOBS_SECRET` فسيرجع العامل `401` ويظهر في سجل الدالة `unauthorized caller` مع `workerSecretConfigured: true`.
- إذا غاب `BACKGROUND_JOBS_SECRET` من Edge Secrets فسيرجع العامل `401` أيضًا مع `workerSecretConfigured: false`. لا يوجد بديل غير آمن.

---

## 4. مصفوفة الأسرار

| الاسم | المكان | الاستخدام |
| --- | --- | --- |
| `PUSH_WEBHOOK_SECRET` | Supabase Edge Function Secrets | التحقق من ترويسة `x-webhook-secret` |
| `BACKGROUND_JOBS_SECRET` | Supabase Edge Function Secrets | التحقق من ترويسة `x-worker-secret` |
| `background_jobs_secret` | Supabase Vault | قيمة مطابقة لـ`BACKGROUND_JOBS_SECRET` يرسلها Cron |
| `supabase_project_url` | Supabase Vault | عنوان المشروع لبناء URL الدالة |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Supabase Edge Function Secrets | إرسال FCM HTTP v1 (أو البديل `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase Edge Function Secrets (تلقائية عادة) | عميل الإدارة داخل الدالتين |
| `SUPABASE_ANON_KEY` | Supabase Edge Function Secrets | لا تستخدمه هاتان الدالتان للتوثيق |

**ملاحظة:** `background_jobs_secret` (Vault) و`BACKGROUND_JOBS_SECRET` (Edge) اسمان مختلفان لنفس القيمة. لا تطبع القيم في السجلات أو الردود؛ الدوال تنقّي الأخطاء ولا ترجع أي سر.

---

## 5. تصنيف حالات Push Outbox والفشل

| الحالة/التصنيف | الشرط | المعنى |
| --- | --- | --- |
| `pending` / `processing` | حسب `status` | في الانتظار أو قيد الإرسال (قفل `processing` أقصاه دقيقتان قبل اعتباره قديمًا) |
| `sent` | `status='sent'` | أُرسل بنجاح إلى جهاز واحد على الأقل |
| `skipped` | `status='skipped'` | لا حاجة للإرسال: `no_active_tokens`، `notifications_disabled`، `blocked_users`، `conversation_muted`، `conversation_frozen`، `all_tokens_deactivated` |
| **فشل قابل لإعادة المحاولة** | `status='failed' AND attempt_count < max_attempts` | ينتظر `next_retry_at` أو مستحق الآن، ويعيده العامل/Webhook للمحاولة |
| **فشل نهائي (Dead-letter)** | `status='failed' AND attempt_count >= max_attempts` | استُنفدت المحاولات (`max_attempts` افتراضي 5)، `next_retry_at = NULL`، لا يُعاد إرساله، ويُحذف بعد 14 يومًا عبر `prune_completed_push_outbox` |

- `unsupported_event_type` و`sender_excluded` يرجعان `200 skipped` قبل claim الصف، فلا يتغير `status` في الطابور.
- لا يوجد جدول Dead-letter منفصل؛ الصف النهائي يبقى بحالة `failed` مع `attempt_count >= max_attempts`.
- `last_error` يحمل آخر سبب مختصر (مثل `max_attempts_reached` أو `stale_processing_max_attempts` أو خطأ FCM).
- الفشل النهائي لا يُعاد إرساله: شرط الـclaim يمنع `attempt_count >= max_attempts`، و`requeue_retryable_push_outbox` لا يعيده إلى `pending`.
- عند غياب Firebase secret: أي طلب إرسال صالح يرجع `503` قبل أي إرسال، بينما UPDATE غير `pending` يُتجاهل بنجاح (`200 skipped`) ولا يتطلب Firebase.

---

## 6. الإحصاءات ولوحة إدارة Push Outbox

### `admin_dashboard_stats()`

المفاتيح المرتبطة بـPush Outbox بعد التحديث المحلي في `supabase/foundation/009_admin_backend_completion.sql`:

| المفتاح | الحساب |
| --- | --- |
| `push_outbox_pending` | `status IN ('pending','processing')` |
| `push_outbox_failed` | **إجمالي** `status='failed'` (للتوافق مع اللوحات الحالية) |
| `push_outbox_retryable_failed` | `status='failed' AND attempt_count < max_attempts` |
| `push_outbox_terminal_failed` | `status='failed' AND attempt_count >= max_attempts` (الفشل النهائي) |

> **مهم:** المفاتيح الجديدة مُضافة في الملف المحلي فقط. `meow-staging` ما زال يشغّل التعريف السابق حتى إعادة تعريف الدالتين في مرحلة سحابية موافَق عليها.

### `admin_list_push_outbox(p_limit, p_status)`

- القيم المقبولة لـ`p_status`: `NULL` (الكل)، `pending`، `processing`، `sent`، `failed`، `skipped`، بالإضافة إلى فلاتر الفشل:
  - `failed_retryable` = `failed` مع `attempt_count < max_attempts`.
  - `failed_terminal` = `failed` مع `attempt_count >= max_attempts`.
- `failed` بدون لاحقة يبقى يعني كل الصفوف الفاشلة (توافق خلفي).
- أمثلة Body لطلبات ToolJet:
  - `{ "p_limit": 50, "p_status": "failed_terminal" }` — الفشل النهائي.
  - `{ "p_limit": 50, "p_status": "failed_retryable" }` — الفشل القابل لإعادة المحاولة.
- الصلاحيات كما هي: `audit.read` أو `config.read` أو `reports.read`.
- لا توجد كتابة/حذف من ToolJet؛ الإدارة عبر `service_role` فقط.

---

## 7. منع التداخل والتكرار

- **فهرس Idempotency:** `uq_pno_idempotency` على `idempotency_key` يمنع إنشاء صفوف مكررة لنفس الإشعار.
- **Claim ذري:** `send-push-notification` ينفذ `UPDATE ... WHERE id=? AND (pending OR failed مستحق OR processing قديم) RETURNING id, attempt_count`. لا يرسل إلا الطلب الذي يملك الصف.
- **قفل `processing`:** يُعتبر قديمًا بعد دقيقتين (`locked_at` أو `updated_at` أقدم من الآن بدقيقتين)، فلا يعلق الصف إذا مات العامل.
- **إعادة الجدولة:** `requeue_retryable_push_outbox` يستخدم `FOR UPDATE SKIP LOCKED`، ويعيد فقط من `attempt_count < max_attempts`، ويُرجع `SETOF` بحد أقصى 25 صفًا للعامل.
- **العامل الاحتياطي:** يرسل 25 صفًا كحد أقصى بتوازٍ 5 ومهلة 10 ثوانٍ لكل إرسال. حتى لو فشل Webhook، يستعيد العامل الصفوف المتوقفة.
- **تجاهل صدى UPDATE:** أي Webhook بحالة غير `pending` يرجع `200 skipped: non_pending_update_ignored` قبل قراءة قاعدة البيانات أو استدعاء FCM.
- **حماية التكرار على FCM:** `collapse_key` و`tag` و`dedupe_key` تقلل التنبيهات المكررة على الجهاز.

---

## 8. الأخطاء والمراقبة

### رموز استجابة Edge Function

| الرمز | الحالة |
| --- | --- |
| `401` | ترويسة سر مفقودة/غير مطابقة أو JWT مستخدم غير مقبول (فشل مغلق) |
| `503` | متغيرات البيئة/الأسرار ناقصة (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, أو Firebase) |
| `400` | JSON غير صالح أو Payload/معرّف مستلم غير صالح |
| `500` | فشل فحص قاعدة البيانات (إعدادات المستلم، الحظر، الكتم، تجميد المحادثة، فشل إنهاء صف مستنفد) — فشل مغلق بلا إرسال |
| `502` | فشل FCM/OAuth بعد المحاولة؛ يُسجَّل السبب المختصر في `last_error` ويبقى الصف `failed` قابلًا لإعادة المحاولة |
| `200` | نجاح (`ok:true`) أو تخطٍّ مقصود (`skipped`) |

### السجلات (Supabase Edge Function Logs)

- `process-background-jobs` يسجل سطرًا منظمًا في كل تشغيل ناجح يحتوي: `pushRequeued`, `pushDispatched`, `pushDispatchFailed`, `pushPruned`, `storageRequeued`, `storageDeleted`, `storageFailed`, `pendingSupportEmails`, `pendingReportEmails`, `pendingEmailOutbox`, `warningCount`, `warnings`.
- يستخدم `console.info` عند عدم وجود تحذيرات، و`console.warn` عند وجودها.
- أي طلب غير مصرح يسجل `unauthorized caller` مع `workerSecretConfigured` فقط (بدون قيمة السر).
- `send-push-notification` يسجل أي فشل في تحديث صف الطابور (`outbox update failed`) مع `outboxId` والمرحلة والخطأ المختصر، بدون أسرار.
- كل الأخطاء تمر عبر `sanitizeShortError` قبل الحفظ/الإرجاع/السجل.

### المراقبة الدورية (بعد التفعيل السحابي)

1. **إحصاءات اللوحة:** راقب `push_outbox_pending`, `push_outbox_retryable_failed`, `push_outbox_terminal_failed` من ToolJet عبر `admin_dashboard_stats`.
2. **قائمة الفشل النهائي:** استخدم `admin_list_push_outbox` مع `p_status = "failed_terminal"` لفحص `attempt_count`, `max_attempts`, `last_error`.
3. **Cron:** راجع `cron.job`، و`cron.job_run_details` (إن توفر)، و`net._http_response` (جدول داخلي في `pg_net`؛ إن غاب أو رفض الوصول فاعتمد سجلات الدوال) للتأكد من نجاح الطلبات و`timeout_milliseconds`. لا تعتمد على جدول تدقيق Webhooks الداخلي.
4. **سجلات الدوال:** ابحث عن `completed with warnings` أو `unauthorized caller` أو `outbox update failed`.
5. **حدود حالية:** لا يوجد تنبيه تلقائي (Alerting) ولا لوحة Push Outbox داخل تطبيق Meow (الواجهة إدارة عبر ToolJet). الفشل النهائي مرئي عبر الإحصاءات فقط؛ إن أردت تنبيهًا لاحقًا فاجعله مهمة سحابية منفصلة.

---

## 9. المخاطر المتبقية وما يحتاج المرحلة السحابية

- تطبيق تعريف `admin_dashboard_stats()` و`admin_list_push_outbox()` المحدّث على `meow-staging` (لم يُنفّذ SQL في هذه الجولة).
- تثبيت `pg_cron` و`pg_net` وإضافة سري Vault بترويسات/قيم مطابقة.
- إنشاء Database Webhook (INSERT + UPDATE) يدويًا مع `x-webhook-secret`.
- اختبار حي بجهاز Android حقيقي (لا يوجد حاليًا أي `user_push_tokens` نشط)، واختبار مسار فشل FCM حتى الفشل النهائي.
- لا يوجد تتبع/تنبيه تلقائي للفشل النهائي أبعد من `last_error` والإحصاءات.
- تدوير الأسرار (`PUSH_WEBHOOK_SECRET`, `BACKGROUND_JOBS_SECRET`/`background_jobs_secret`, Firebase) مسؤولية تشغيلية لاحقة.

## 10. مراجع مرتبطة

- `supabase/admin/push-outbox-activation/README.md` — حزمة التنفيذ اليدوي وترتيب المراحل.
- `supabase/admin/push-outbox-activation/01_sql_editor.sql` — SQL اليدوي المحمي بمراحل.
- `supabase/admin/push-outbox-activation/02_dashboard_steps.md` — خطوات Dashboard والأسرار والتحقق.
- `supabase/foundation/009_admin_backend_completion.sql` — تعريفات `admin_dashboard_stats` و`admin_list_push_outbox`.
- `supabase/functions/send-push-notification/index.ts` — التحقق، الـclaim الذري، الإرسال، وتسجيل الأخطاء.
- `supabase/functions/process-background-jobs/index.ts` — العامل الاحتياطي والتنظيف والتسجيل.
- `supabase/foundation/006_notifications_push_completion.sql` و`007_push_outbox_recovery.sql` — الطابور وإعادة الجدولة والاسترداد.
- `supabase/admin/TOOLJET_INTEGRATION_GUIDE.md` — عقود الاستعلام واللوحة.
