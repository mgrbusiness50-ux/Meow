# Dashboard Steps — تفعيل Push Notifications على `meow-staging`

**المشروع المستهدف حصريًا:** `meow-staging` — `xpqddjbccaqqygrmhkme`
**لا تنفّذ أي خطوة على أي مشروع آخر.**

هذا الملف يحتوي **خطوات Dashboard فقط**. خطوات SQL Editor موجودة في `01_sql_editor.sql` وترتيب التنفيذ الكامل في `README.md`.

> **الحالة:** Stage 0 وStage 1 مكتملتان على `meow-staging`. ابدأ من Stage 2.0 (Schema Preflight) ثم Stage 2.1 قبل خطوات Dashboard التالية.

> **بوابة إيقاف المشروع:** قبل أي خطوة، تحقق من أن رابط Dashboard يعرض `xpqddjbccaqqygrmhkme` وأن اسم المشروع `meow-staging`. إذا اختلف أي منهما، **توقف فورًا**. في SQL Editor، يتحقق Stage 0.0 ثم Stage 1 وStage 2.0 وStage 4 من `schema_metadata.target_project_ref` و`target_project_name` ويرفع استثناء عند الاختلاف.

> **قاعدة الأسرار:** لا تضع أي قيمة سر في ملف أو في المحادثة أو في مستودع Git. اكتب القيم مباشرة داخل حقول Dashboard، واستخدم مدير كلمات مرور أو مولّد أسرار عالي العشوائية. لا تستخدم قيمًا افتراضية أو ضعيفة أو قابلة للتخمين.

---

## 1. Edge Function Secrets (Dashboard)

**الرابط:** `https://supabase.com/dashboard/project/xpqddjbccaqqygrmhkme/functions/secrets`
(أو: المشروع → Edge Functions → Secrets)

### 1.1 فحص الأسماء الموجودة

تحقق من وجود الأسماء التالية **بدون نسخ قيمها**:

| الاسم | مطلوب؟ | الاستخدام |
| --- | --- | --- |
| `PUSH_WEBHOOK_SECRET` | نعم | مطابقة ترويسة `x-webhook-secret` في Webhook |
| `BACKGROUND_JOBS_SECRET` | نعم | مطابقة ترويسة `x-worker-secret` القادمة من Cron/Vault |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | نعم (أو البديل المنفصل) | إرسال FCM HTTP v1 |
| `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` | بديل | يُستخدم فقط إن لم يوجد `FIREBASE_SERVICE_ACCOUNT_JSON` |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | تلقائية عادة | لا تنشئ نسخًا يدوية بأسماء تبدأ بـ`SUPABASE_` |

- إن كانت `FIREBASE_SERVICE_ACCOUNT_JSON` مفقودة: أضفها من ملف حساب خدمة Firebase الخاص بـ`meow-staging` فقط، دون طباعة محتواها.
- قيم الأسرار لا تُقرأ مرة أخرى من Dashboard بعد الحفظ (تظهر الأسماء/البصمات فقط). إن كانت القيمة الحالية غير معروفة، اتبع أسلوب التدوير في القسم 2.3 لضمان التطابق.

### 1.2 إنشاء/تحديث `PUSH_WEBHOOK_SECRET`

1. إن لم يكن موجودًا: أضف Key باسم `PUSH_WEBHOOK_SECRET` وقيمة عشوائية قوية (مثل ناتج مولّد أسرار موثوق بطول 32 بايت على الأقل).
2. إن كان موجودًا بقيمة معروفة لديك: أبقِه واستخدم نفس القيمة لاحقًا في ترويسة Webhook.
3. إن كان موجودًا بقيمة مجهولة: دوّره إلى قيمة جديدة قوية، ثم حدّث **نفس القيمة** في ترويسة Webhook (القسم 3)، أو استخدمها عند إنشائه إن لم يكن موجودًا بعد.
4. اضغط Save. تغييرات Edge Secrets لا تحتاج إعادة نشر الدالة.

### 1.3 إنشاء/تحديث `BACKGROUND_JOBS_SECRET`

1. أنشئ قيمة عشوائية قوية مستقلة **لا تساوي** `PUSH_WEBHOOK_SECRET`.
2. أضف/حدّث المفتاح `BACKGROUND_JOBS_SECRET` في Edge Function Secrets.
3. أضف/حدّث **نفس القيمة** في Vault تحت الاسم `background_jobs_secret` (القسم 2).
4. لا تنسخ القيمة إلى ملف أو أمر محفوظ في السجل.

### 1.4 فحص وجود Firebase

- تأكد من ظهور اسم `FIREBASE_SERVICE_ACCOUNT_JSON` أو الأسماء الثلاثة البديلة في القائمة.
- إن كانت مفقودة، أضفها الآن من Dashboard. لا تختبر FCM هنا؛ الاختبار الحقيقي يكون لاحقًا بجهاز Android.

### 1.5 فحص آمن لمطابقة `PUSH_WEBHOOK_SECRET` (اختياري لكنه مفيد)

هذا الطلب لا ينشئ صفًا في الطابور ولا يرسل إشعارًا ولا يحتاج Firebase، لأنه UPDATE لحالة غير `pending`:

- في Git Bash / Linux / macOS:
  ```bash
  curl -sS -X POST "https://xpqddjbccaqqygrmhkme.supabase.co/functions/v1/send-push-notification" \
    -H "Content-Type: application/json" \
    -H "x-webhook-secret: $PUSH_WEBHOOK_SECRET" \
    --data '{"table":"push_notification_outbox","type":"UPDATE","record":{"status":"failed"}}'
  ```
- في PowerShell (تمرير JSON عبر stdin يتجنب مشكلة علامات الاقتباس في `curl.exe`):
  ```powershell
  '{"table":"push_notification_outbox","type":"UPDATE","record":{"status":"failed"}}' | curl.exe -sS -X POST "https://xpqddjbccaqqygrmhkme.supabase.co/functions/v1/send-push-notification" `
    -H "Content-Type: application/json" `
    -H "x-webhook-secret: $env:PUSH_WEBHOOK_SECRET" `
    --data-binary '@-'
  ```
- **النتيجة المتوقعة:** `{"ok":true,"skipped":"non_pending_update_ignored"}`.
- **`401`:** الترويسة لا تطابق سر Edge، أو السر غير مضبوط.
- لا تضع القيمة مكان `$PUSH_WEBHOOK_SECRET` داخل ملف أو في سجل دائم.

### 1.6 فحص مطابقة `BACKGROUND_JOBS_SECRET` مع Vault

لا يمكن قراءة قيمة Edge Secret برمجيًا. التطابق يُضمن بإدخال نفس القيمة يدويًا في Edge Secret وVault، ثم يُتحقق منه بعد تشغيل Cron في القسم 5:
- نجاح: `net._http_response.status_code = 200` وسجل العامل يحتوي `[process-background-jobs] completed`.
- فشل التطابق: `401` وسجل `unauthorized caller` مع `workerSecretConfigured: true` (أو `false` إن كان سر Edge مفقودًا).

---

## 2. Vault Secrets (Dashboard)

**الرابط:** `https://supabase.com/dashboard/project/xpqddjbccaqqygrmhkme/settings/vault/secrets`
(أو: Project Settings → Vault → Secrets، وقد يظهر أيضًا ضمن Integrations → Vault → Secrets)

### 2.1 الأسماء والقيم المطلوبة

| الاسم في Vault | القيمة | ملاحظات |
| --- | --- | --- |
| `supabase_project_url` | `https://xpqddjbccaqqygrmhkme.supabase.co` | عنوان عام وليس سرًا؛ **بدون `/` في النهاية** |
| `background_jobs_secret` | نفس قيمة `BACKGROUND_JOBS_SECRET` في Edge Function Secrets | قيمة عشوائية قوية؛ لا تضعها في ملفات |

### 2.2 خطوات الإنشاء والفحص

1. افتح صفحة Vault وتأكد من المشروع `xpqddjbccaqqygrmhkme`.
2. ابحث عن الاسمين أعلاه.
3. **إن وُجد الاسم مسبقًا:** لا تنشئ نسخة ثانية. تحقق من وجوده فقط عبر الاستعلام الآمن في `01_sql_editor.sql` — **المرحلة 3.1** (يعرض `is_present` و`matches_expected_staging_url` فقط، ولا يعرض القيمة).
4. **إن كان أحدهما مفقودًا:** اضغط `Add new secret` وأدخل:
   - `supabase_project_url`: Name = `supabase_project_url`، Description = `Meow staging base URL for process-background-jobs`، Secret value = العنوان أعلاه.
   - `background_jobs_secret`: Name = `background_jobs_secret`، Description = `Meow staging worker secret matching BACKGROUND_JOBS_SECRET`، Secret value = نفس قيمة Edge Secret.
5. احفظ ثم أعد تشغيل استعلام المرحلة 3.1. يجب أن يعيد صفين `is_present = true`، وأن يكون `matches_expected_staging_url = true` للـURL.
6. يجب أن يوجد كل اسم مرة واحدة بالضبط. إن أظهر استعلام التكرار (`duplicate_count > 0`) أكثر من صف لنفس الاسم: توقف ولا تحذف شيئًا دون مراجعة؛ أبلغ عن الحالة. Stage 4 يرفض أيضًا التكرار برسالة واضحة قبل الجدولة.

### 2.3 التدوير/المطابقة عند عدم معرفة القيمة الحالية

قيم `background_jobs_secret` و`BACKGROUND_JOBS_SECRET` يجب أن تتطابق. لا توجد طريقة آمنة لاستخراج قيمة Edge Secret من Dashboard؛ لذلك:
1. أنشئ قيمة جديدة قوية عبر مولّد أسرار موثوق.
2. حدّث `BACKGROUND_JOBS_SECRET` في Edge Function Secrets إلى القيمة الجديدة.
3. افتح Vault → `background_jobs_secret` → Edit → ضع نفس القيمة الجديدة → Save (أو أنشئ السر إن كان مفقودًا).
4. أكمل الإعداد ثم تحقق من أول تشغيل لـCron بعد Stage 4 وفق القسم 5. إن كانت مهمة Cron مجدولة مسبقًا فانتظر الدورة التالية (دقيقتان).
5. لا تكرر الإنشاء باسم جديد؛ استخدم نفس الاسم.

> **ممنوع:** استخدام `SELECT decrypted_secret` في SQL Editor أو أي استعلام يعرض القيم. الاستعلامات المسموحة في الحزمة تعرض الوجود/المطابقة فقط أو تقرأ القيمة داخل Cron command دون إرجاعها.

---

## 3. Database Webhook (Dashboard)

**قبل الإنشاء — تحقق من عدم وجود Webhook مكرر:**
1. نفّذ الاستعلام **0.6** من `01_sql_editor.sql` في SQL Editor. يجب ألا يظهر أي صف لديه `is_database_webhook = true`. ظهور `trg_push_outbox_retry_schedule` طبيعي ومتوقع، وليس Webhook.
2. افتح Dashboard → Integrations → Database Webhooks (أو Database → Webhooks) للمشروع `xpqddjbccaqqygrmhkme`، وتأكد من عدم وجود Hook على `push_notification_outbox` أو يشير إلى `send-push-notification`.
3. إن وُجد Hook مطابق مسبقًا: **لا تنشئ آخر**. راجع إعداداته ثم نفّذ استعلامات التحقق 5.4/5.5. إن كان مختلفًا أو خاطئًا، أصلحه يدويًا أو احذفه بعد التأكد من أنه الخاص بـPush Outbox فقط.

### 3.1 تفعيل تكامل Database Webhooks (إن لم يكن مفعّلًا)

- في صفحة Database Webhooks اضغط **Enable** إن ظهر الزر.
- هذا ينشئ مخطط `supabase_functions` (وليس `pg_net`؛ `pg_net` يُفعّل في SQL Stage 2.1 بعد نجاح Stage 2.0).
- تحقق من خلال الاستعلام **0.7** أو **5.5**: `webhooks_integration_enabled = true`.

### 3.2 إنشاء Webhook

اضغط **Create a new hook** وأدخل:

| الحقل | القيمة |
| --- | --- |
| Name | `meow-push-outbox-webhook` |
| Table | schema `public` → `push_notification_outbox` |
| Events | **Insert** و **Update** فقط (لا تختر Delete) |
| Type of webhook | **HTTP Request** (وليس Supabase Edge Functions) |
| Method | `POST` |
| URL | `https://xpqddjbccaqqygrmhkme.supabase.co/functions/v1/send-push-notification` |
| HTTP Header 1 | `Content-Type` = `application/json` |
| HTTP Header 2 | `x-webhook-secret` = قيمة `PUSH_WEBHOOK_SECRET` من Edge Function Secrets (نفس القيمة حرفيًا) |
| Timeout | `10000` ms (الحد الأقصى المسموح في Dashboard هو 10,000ms؛ الافتراضي 1000ms) |

- اختر **HTTP Request** وليس **Supabase Edge Functions**، لأن النوع الثاني يضيف مفتاح الخدمة تلقائيًا بدل الاعتماد على `x-webhook-secret` المطلوب.
- حقل Timeout يقبل من 1000 إلى 10000 ms. استخدم الحد الأقصى 10000؛ لا تزد عنه. مهلة إرسال FCM داخل الدالة هي 10 ثوانٍ أيضًا؛ إن استغرق الإرسال كل المدة فقد يسجل `pg_net` انتهاء المهلة، والعامل الاحتياطي يعيد المحاولة.
- لا تضف ترويسة `Authorization` يدوية.
- بعد الحفظ: Dashboard يخزن ترويسة السر داخل تعريف الـTrigger؛ لا تصدّر تعريف الـTrigger ولا تنشره ولا ترفعه إلى Git.

### 3.3 التحقق بعد الإنشاء

نفّذ من SQL Editor:
- **5.4** (قائمة Trigger على `push_notification_outbox`): يجب أن يظهر **Trigger واحد** لديه `is_database_webhook = true` واسمه `meow-push-outbox-webhook` (أو الاسم الذي اخترته)، مع:
  - `on_insert = true`
  - `on_update = true`
  - `on_delete = false`
  - `trigger_function = supabase_functions.http_request`
- قد يظهر أيضًا `trg_push_outbox_retry_schedule` في القائمة؛ هذا Trigger إعادة المحاولة الطبيعي وليس Webhook.
- يجب أن يعيد استعلام العدد `database_webhook_trigger_count = 1` بعد الإنشاء (وكان 0 قبله).
- **5.5**: `webhooks_integration_enabled = true` و`webhook_trigger_function_present = true`. لا تعتمد الحزمة على جدول التدقيق الداخلي للـWebhooks لأنه غير مضمون ولا تملك صلاحية قراءته بالضرورة.
- في Dashboard تحقق من ظهور الـWebhook مرة واحدة في القائمة وحالته مفعّل.
- لا تُنشئ صف اختبار وهمي في الطابور. أول اختبار حقيقي سيكون مع إشعار Android الفعلي.

---

## 4. Cron (الإنشاء من SQL — التحقق فقط هنا)

مهمة `meow-process-background-jobs` تُنشأ من **SQL Stage 4** في `01_sql_editor.sql`، وليس من Dashboard.

- **لا تنشئ مهمة يدوية في Integrations → Cron**؛ هذا قد يسبب تكرارًا.
- بعد تنفيذ Stage 4، افتح Dashboard → Integrations → Cron وتأكد من وجود **مهمة واحدة فقط**:
  - الاسم: `meow-process-background-jobs`
  - الجدولة: `*/2 * * * *` (كل دقيقتين)
  - الحالة: Active
- تحقق أيضًا عبر SQL:
  - **4.2** (أو **5.3**): صف واحد فقط، و`command` يستخدم `vault.decrypted_secrets` و`timeout_milliseconds := 60000` ولا يحتوي أي سر حرفي.
  - استعلام منع التكرار في **4.2**: يجب أن يعيد 0 صفوف.
- إن وجدت مهمة أخرى تشير إلى `/functions/v1/process-background-jobs` باسم مختلف: توقف. لا تحذفها تلقائيًا؛ راجعها ثم قرر الإبقاء على واحدة فقط.

---

## 5. المراقبة والتحقق من التشغيل (Dashboard + SQL)

وجود Cron/Webhook لا يكفي كدليل على نجاح الإرسال. نفّذ الفحوص التالية:

### 5.1 سجلات Edge Functions

- Dashboard → Edge Functions → `process-background-jobs` → Logs:
  - كل دقيقتين تقريبًا: `[process-background-jobs] completed {...}` عند النجاح بدون تحذيرات.
  - عند وجود مشاكل: `completed with warnings {...}` مع أسماء الإجراءات مثل `dispatch_push`.
  - عند رفض الاستدعاء: `unauthorized caller {"workerSecretConfigured":true|false}`.
  - لا يجب أن تظهر أي قيمة سر في السجلات.
- Dashboard → Edge Functions → `send-push-notification` → Logs:
  - ابحث عن `outbox update failed` (فشل تحديث قاعدة البيانات).
  - استجابة `non_pending_update_ignored` طبيعية عند صدى UPDATE وتظهر في استجابة الدالة/`net._http_response` إن توفر، وليست سطر سجل.
  - أخطاء الإرسال الأخرى تظهر في `last_error` وسجلات المنصة/الطلبات؛ راجع 5.3.

### 5.2 استعلامات SQL

من `01_sql_editor.sql` — **Stage 5**:
- **5.3:** مهمة Cron واحدة فعالة.
- **5.4:** Trigger الـWebhook وعدد Triggers الويب على الطابور (`database_webhook_trigger_count` يجب أن يساوي 1 بعد الإنشاء).
- **5.5:** جاهزية تكامل Webhooks (`webhooks_integration_enabled` و`webhook_trigger_function_present`). لا تعتمد الحزمة على جدول التدقيق الداخلي للـWebhooks.
- **5.6:** جدول `net._http_response` داخلي في `pg_net`. Stage 5.6 كتلة `DO` محمية: تتخطاه برسالة `NOTICE` إن غاب الجدول أو تعذرت قراءته، فلا تفشل المرحلة. عند توفره، الحالة المتوقعة للطلبات الناجحة `status_code = 200` (وليس `401`/`503`/`502`)؛ وإلا فاعتمد سجلات دالة Edge.
- **5.7:** `cron.job_run_details` جزء من `pg_cron`. Stage 5.7 كتلة `DO` محمية أيضًا وتتخطاه برسالة `NOTICE` إن غاب. عند توفره تحقق من `status = 'succeeded'` و`return_message`.
- **5.8:** ملخص الطابور فقط (أعداد الحالات وretryable/terminal، قراءة فقط). لا يستدعي RPC ولا يعرض قيمًا حساسة.

### 5.3 تفسير الأخطاء الشائعة

| العَرَض | السبب المحتمل | الإجراء |
| --- | --- | --- |
| عامل Cron يرجع `401` و`workerSecretConfigured: true` | `background_jobs_secret` في Vault لا يطابق `BACKGROUND_JOBS_SECRET` | دوّر الاثنين إلى قيمة واحدة كما في 2.3 |
| عامل Cron يرجع `401` و`workerSecretConfigured: false` | `BACKGROUND_JOBS_SECRET` مفقود من Edge Secrets | أضفه من Dashboard |
| Webhook يرجع `401` | `x-webhook-secret` لا يطابق `PUSH_WEBHOOK_SECRET`، أو السر غير مضبوط في Edge Secrets | حدّث ترويسة Webhook أو دوّر السر في الطرفين |
| Webhook يرجع `503` | سر Firebase أو `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` غير مضبوط | أضف السر/المتغير الناقص من Edge Function Secrets |
| Webhook يرجع `500` | فشل فحص قاعدة البيانات أو إنهاء صف | راجع `last_error` وسجلات الدالة |
| `net._http_response.status_code` فارغ/`timed_out` | مهلة Webhook قصيرة أو `pg_net` غير جاهز | تأكد من Timeout=10000 (الحد الأقصى)، ومن أن الإرسال لا يتجاوز المهلة، ومن حالة `pg_net` |

---

## 6. التراجع الآمن (Dashboard + SQL)

نفّذ فقط عند فشل التفعيل أو الحاجة للرجوع. **لا تحذف بيانات أو جداول أو Vault secrets أو extensions تلقائيًا.**

1. **Webhook (Dashboard):** Integrations → Database Webhooks → احذف `meow-push-outbox-webhook` فقط. أو من SQL (بعد التأكد أن الاسم صحيح وأنه الـTrigger الوحيد للـOutbox):
   ```sql
   DROP TRIGGER IF EXISTS "meow-push-outbox-webhook" ON public.push_notification_outbox;
   ```
2. **Cron (SQL):**
   ```sql
   DO $$
   BEGIN
     IF to_regclass('cron.job') IS NOT NULL
        AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'meow-process-background-jobs') THEN
       PERFORM cron.unschedule('meow-process-background-jobs');
     END IF;
   END
   $$;
   ```
3. **Trigger إعادة المحاولة:** لا تحذف `trg_push_outbox_retry_schedule`؛ هذا Trigger طبيعي لإعادة جدولة المحاولات وليس Webhook.
4. **الدوال:** التعريفان الجديدان متوافقان خلفيًا؛ لا تحذف الدالتين لأن التطبيق وToolJet يعتمدان عليهما. إن لزم التراجع الكامل، استعد تعريفيهما السابقين من نسخة Stage 0.5 التي حفظتها قبل التطبيق.
5. **الإضافات والأسرار:** أبقِ `pg_cron` و`pg_net` وVault secrets كما هي إلا إذا طلب المالك صراحة إزالتها؛ إسقاط `pg_cron` يحذف كل المهام على المشروع وقد يكسر ميزات أخرى.
6. **إعادة الفحص بعد التراجع:** نفّذ استعلامات 0.6 و0.8 للتأكد من عدم بقاء Webhook/Cron خاصين بـPush Outbox: يجب ألا يظهر أي صف لديه `is_database_webhook = true`، ويجب ألا تظهر مهمة Cron باسم `meow-process-background-jobs`.
