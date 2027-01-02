# دليل تأسيس واختبار بيئة Supabase Staging الجديدة (Meow)

> **الحالة الحالية:** حزمة محلية جاهزة بالكامل للتنفيذ — **لم يتم إنشاء أي مشروع Supabase أو Firebase أو Google Cloud أو Brevo جديد، ولم يُتصل بأي قاعدة بيانات قديمة.**

---

## 1. مراجعة الاعتماديات وترتيب التنفيذ (`001` → `002` → `003`)
تم فحص الترتيب آليًا قبل تجهيز الحزمة وكانت النتيجة:
- **`001_clean_schema.sql`**: 20 جدولًا، **0 مشاكل ترتيب FK**، 0 اعتماديات على `002`/`003`.
- **`002_security_rls_and_storage.sql`**: 3 دوال أمنية، RLS مفعَّل على **20/20** جدولًا، 0 اعتماديات على `003`، 0 مراجع غير معروفة.
- **`003_functions_triggers_and_workers.sql`**: 40 دالة (إجمالي 43 مع `002`)، **0 استدعاءات `public.*()` غير معرَّفة**، **0 مشاكل جداول Triggers**، وجميع أوامر `PERFORM` تشير لدوال معرَّفة قبلها، مع ربط `trg_auth_user_created` بجدول `auth.users` الجاهز في Supabase.

---

## 2. أقصر خطوات عملية لإنشاء البيئة الجديدة وتأسيسها

1. **إنشاء مشروع Supabase جديد وفارغ** باسم مثل `meow-staging` (منفصل تمامًا عن المشروع القديم).
2. **الحصول على بيانات الاتصال الآمنة** (دون وضعها في Git أو مشاركتها في الدردشة):
   - `STAGING_DB_URL`: رابط PostgreSQL المباشر (**منفذ `5432`** وليس pooler `:6543`).
   - `STAGING_SUPABASE_URL` / `STAGING_SUPABASE_ANON_KEY` / `STAGING_SUPABASE_SERVICE_ROLE_KEY`.
3. **تصدير المتغيرات في الجلسة المحلية** (حسب قالب `supabase/redesign/staging/.env.staging.example`) مع تفعيل بوابات الأمان:
   - `TARGET_ENV=staging`
   - `ALLOW_STAGING_BOOTSTRAP=YES`
   - `OLD_PROJECT_REF=<معرّف المشروع القديم لمنع أي تشغيل خاطئ>`
4. **أمر التأسيس والتحقق البنيوي الآلي (خطوة واحدة):**
   ```bash
   bash supabase/redesign/staging/bootstrap_staging.sh
   ```
   ينفّذ الملفات بالترتيب الصارم `001` → `002` → `003` ثم يشغّل `01_verify_schema_rls_storage.sql` ويخرج بكود خطأ إن ظهر أي `FAIL`.
5. **نشر Edge Functions الخمس على Staging** (فقط بعد موافقتك وربط Supabase CLI بالمشروع الجديد):
   - `admin-moderation`، `delete-account`، `process-background-jobs`، `send-push-notification`، `send-support-email`.
6. **تشغيل اختبارات التشغيل والتزامن وإعادة المحاولة (تقرير `PASS/FAIL/SKIP` آلي):**
   ```bash
   ALLOW_STAGING_SMOKE_TESTS=YES RUN_EDGE_FUNCTION_SMOKE=YES node supabase/redesign/staging/smoke_test_staging.mjs
   ```
   يُحفظ التقرير النظيف (دون أسرار) في `supabase/redesign/staging/staging-report.json`.

---

## 3. الإضافات والأسرار وCron المطلوبة (أسماء فقط — دون أي قيم)

### Supabase Extensions
| Extension | الاستخدام | الحالة |
|---|---|---|
| `pgcrypto` | توليد UUID والتشفير | يُفعَّل تلقائيًا في `001` |
| `pg_trgm` | تسريع البحث النصي للأدمن | اختياري ومحمي بـ`EXCEPTION` في `001` |
| `pg_cron` + `pg_net` | جدولة `process-background-jobs` كل دقيقتين | يُفعَّلان يدويًا بعد موافقتك وفق `supabase/admin/PUSH_OUTBOX_OPERATIONS.md` (المرجع مُعلَّق أيضًا في آخر `003`) |

### الأسرار والمتغيرات المطلوبة (Supabase Edge Function Secrets)
- **أساسية (تُضاف تلقائيًا أو يدويًا):** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- **الأمان والوصول:** `ALLOWED_ORIGINS` (**إلزامي بدون `*`؛ يشمل `https://localhost` لتطبيق Android Capacitor**), `BACKGROUND_JOBS_SECRET`, `PUSH_WEBHOOK_SECRET`, `ACCOUNT_DELETION_OTP_SECRET`.
- **البريد الإلكتروني:** `EMAIL_PROVIDER` (`resend` حاليًا / `brevo` مستقبلًا), `EMAIL_FROM`, `RESEND_API_KEY`, `BREVO_API_KEY`, `SUPPORT_TO_EMAIL` (مقفل برمجيًا على `mgrbusiness50@gmail.com`).
- **الإشعارات الخارجية (FCM):** `FIREBASE_SERVICE_ACCOUNT_JSON` (أو البديل المنفصل `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`).
- **متغيرات العميل العامة (Vite فقط):** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_WEB_CLIENT_ID`.
- **GitHub Actions Secrets (Android CI):** `GOOGLE_SERVICES_JSON_BASE64` (+ مفاتيح توقيع Release عند الإصدار).

### إعداد `pg_cron` وWebhooks (بعد نجاح Staging)
> **المرجع الموحّد الوحيد:** `supabase/admin/PUSH_OUTBOX_OPERATIONS.md` (لا تكرر القيم في وثائق أخرى).
- **Database Webhook:** على `public.push_notification_outbox` لأحداث **INSERT + UPDATE** → `send-push-notification` مع ترويسة `x-webhook-secret` المطابقة لـ`PUSH_WEBHOOK_SECRET`. UPDATE ضروري لإعادة إرسال الصفوف المعادة إلى `pending`، والدالة تتجاهل تحديثات الحالات الأخرى.
- **Cron (`*/2 * * * *`):** استدعاء `process-background-jobs` بترويسة `x-worker-secret` من Vault (`background_jobs_secret` المطابق لـ`BACKGROUND_JOBS_SECRET`) مع `timeout_milliseconds := 60000`، وفق المرجع الموحّد.

---

## 4. متطلبات ما قبل إنشاء الخدمات الخارجية
1. **Firebase (FCM فقط):** مشروع Firebase لتطبيق `com.meow.app`، توليد `google-services.json` (يُشفَّر إلى Base64 لـCI)، وحساب خدمة بصلاحية `https://www.googleapis.com/auth/firebase.messaging` فقط (لا حاجة لتفعيل Firestore أو Web Auth).
2. **Google Cloud (Sign-In):** OAuth Web Client ID لـ`VITE_GOOGLE_WEB_CLIENT_ID`، وAndroid OAuth Client مع بصمات SHA-1/SHA-256 لحزمة `com.meow.app`، وإضافة Redirect URL الخاص بمشروع Supabase الجديد في Auth Providers.
3. **Resend (الافتراضي الحالي) ↔ Brevo (للمستقبل):** الإبقاء على `EMAIL_PROVIDER=resend` أثناء البداية. قبل التحويل إلى Brevo: توثيق الدومين (SPF/DKIM/DMARC)، إضافة `BREVO_API_KEY` و`EMAIL_FROM`، اختبار الإرسال على Staging بضبط `EMAIL_PROVIDER=brevo` ثم الترقية عند النجاح فقط.

---

## 5. فصل واضح: Staging مقابل Production

| البند | Staging | Production |
|---|---|---|
| **المشروع وقاعدة البيانات** | مشروع جديد مستقل وفارغ ببيانات اختبار اصطناعية فقط | مشروع إنتاجي منفصل تمامًا مع نسخ احتياطي تلقائي |
| **بوابات الأمان** | `TARGET_ENV=staging` + تفعيل سكريبتات التأسيس والدخان | محظور تشغيل `bootstrap_staging.sh` و`smoke_test_staging.mjs` |
| **`ALLOWED_ORIGINS`** | نطاق معاينة Staging + `http://localhost:3000` + `https://localhost` | نطاق الإنتاج الرسمي + `https://localhost` فقط (بدون localhost:3000) |
| **مزوّد البريد (`EMAIL_PROVIDER`)** | `resend` (أو تجربة `brevo` قبل الترقية) | `resend` حتى نجاح اختبار `brevo` الكامل على Staging |
| **مفاتيح الأسرار وFirebase** | أسرار وService Account معزولة للـStaging إن أمكن | أسرار الإنتاج النهائية مع دوران دوري للمفاتيح |
| **الـCron وWebhooks** | تشغيل يدوي للتحقق ثم إعداد Webhook (INSERT + UPDATE) وCron كل دقيقتين وفق المرجع الموحّد | Webhook (INSERT + UPDATE) وCron كل دقيقتين + مراقبة `pendingSupportEmails` / `pendingReportEmails` وعدّادات Push Outbox |
| **المشروع القديم** | **ملغى نهائيًا — ممنوع استخدامه أو الاتصال به** | **ملغى نهائيًا — لا يُعتمد عليه كمسار بديل أو تراجع** |

---

## 6. ما لا يُنفَّذ إلا بموافقتك الصريحة
- إنشاء مشاريع Supabase / Firebase / Google Cloud / Brevo أو Repository جديد.
- تشغيل أي SQL أو Migration أو Edge Function Deploy أو `pg_cron` على بيئة حية.
- أي Push أو Merge أو Release أو تعديل على المشروع القديم.
