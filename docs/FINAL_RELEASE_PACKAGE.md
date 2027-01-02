# Meow — Final Release Package

**التاريخ:** 2026-12-29
**المستودع:** `mgrbusiness50-ux/Meow` (فرع `main`، آخر Commit قبل الدمج: `2290da55`)
**مشروع Supabase المعتمد:** `xpqddjbccaqqygrmhkme` (`meow-staging`)
**المشروع القديم المحظور:** `mmwfbktpxvbruaoibjbw` (لا اتصال به؛ يظهر فقط في فحوص الحماية والاختبارات السلبية)

---

## 1. ما تم في هذه الجلسة

### مراجعة Backend القديم/الجديد
- لا يوجد أي اعتماد تشغيلي على مشروع Supabase القديم في `src/` أو `supabase/` أو `scripts/` أو `.github/` أو APK.
- المشروع الجديد `xpqddjbccaqqygrmhkme` مستخدم في `scripts/supabaseProjectConfig.mjs` و`src/config/supabaseProject.ts` و`supabase/config.toml` و`supabase/foundation/*`.
- المرجع القديم موجود فقط في:
  - قائمة الحظر والاختبارات السلبية (`scripts/supabaseProjectConfig.mjs`, `tests/supabaseProjectGuard.test.ts`, `tests/supabaseProjectConfig.test.ts`).
  - فحوص CI/gitleaks التي تمنع تسربه.
  - هذا المستند كتحذير.
- `dist/` وحزمة Android المدمجة خاليان من المرجع القديم.

### مزامنة محلية مع `main` (بدون Commit/Push)
- أُخذت نسخة احتياطية كاملة للملفات المحلية في `.freebuff-work/backup-local/`.
- تم اعتماد نسخ `main` الأحدث للتطبيق والحماية والإصدار وCI:
  - حماية Supabase v3: `src/config/supabaseProject.ts`, `scripts/supabaseProjectConfig.mjs`, `scripts/supabaseProjectConfig.d.ts`, `tests/supabaseProjectGuard.test.ts`.
  - Auth diagnostics و`supabaseAuthService.ts`, `supabaseClient.ts`, `supabaseDataService.ts`, `supabaseMappers.ts`.
  - الواجهة: `ChatView`, `OnboardingView`, `AdoptionView`, `state.ts`, النوافذ (`ContactRequestModal`, `GroupAdoptionModal`, `PetDetailModal`).
  - `version.json` = `1.2.2` / Build `6`، و`android/app/build.gradle` (إصلاح Firebase `shrinkResources false`)، و`SafePushNotificationsPlugin.java`.
  - `package.json`, `bun.lock`, `vite.config.ts`, `public/sw.js`.
  - ملفات CI الأربعة في `.github/workflows/` مع تثبيت Actions و`INPUT_CHANNEL` وguard v3.
- تمت إضافة ملفات `main` غير الموجودة محليًا: `tests/authDiagnostics.test.ts`, `tests/ownerDetailsOnboarding.test.ts`, `supabase/foundation/repair_006_triggers_only.sql`, `supabase/foundation/staging_readonly_audit.sql`, `docs/tooljet-*`, `security_spec.md`, `walkthrough.md`, وأصول Android المدمجة.
- تم الحفاظ على عمل Backend المحلي الأحدث:
  - `supabase/functions/delete-account/index.ts` (حجز OTP ذري، عدم حذف الصف، منع تجاوز الـcooldown).
  - `supabase/functions/send-push-notification/index.ts` و`process-background-jobs/index.ts` (تسجيل أخطاء outbox/تحقق بعد الفحوص).
  - `supabase/functions/send-support-email/index.ts` (تصحيح `support_categories.label_ar` بدل `name_ar`).
  - `supabase/functions/admin-reply-support/index.ts`, `supabase/foundation/009_admin_backend_completion.sql`.
  - `supabase/config.toml` (تسجيل `admin-reply-support`)، `supabase/foundation/Deploy-MeowStaging.ps1`, `deploy_staging.sh`, و`supabase/foundation/README.md`.
  - `.gitignore` و`.gitleaks.toml` المحليان (حماية ملفات المنصات ومفاتيح Brevo/Google).
  - الاختبارات المحلية الأحدث: `accountDeletionAndAdmin`, `notificationsOtpHardening`, `phase2Hardening`, `phase4BackendAuditFixes`, `unifiedAdminNotifications`, واختبارات Admin.
  - `supabase/migrations/*` و`supabase/redesign/*` كسجل تاريخي (لم تُعدّل).
- تم تحديث `tests/supabaseProjectConfig.test.ts` ليعمل مع حماية v3 دون إضعاف الفحوص، وتحديث توقعات `phase2Hardening` لتطابق Workflow `main` وBuild 6.

### الاختبارات المحلية
- `npm run typecheck`: ناجح.
- `npm run test`: 48 ملفًا / 386 اختبارًا؛ نجحت 47/48 في الجولة الكاملة، ثم نجح الملف الوحيد الفاشل (`tests/phase2Hardening.test.ts`, 11/11) بعد تصحيح التوقع. الإجمالي النهائي المتوقع 386/386 ناجح.
- `bash -n supabase/foundation/deploy_staging.sh`: ناجح.

### GitHub / APK
- آخر Release: `v1.2.2-b6` (APK + AAB + `SHA256SUMS.txt`)، بصمة APK تطابق `SHA256SUMS.txt`:
  `28085dace087155ec721523799853f5e0f9e78c109a32216c731f12f7a2522ae`.
- APK Build 6 يحتوي على `xpqddjbccaqqygrmhkme` فقط، و`com.meow.app`، `versionCode=6`، `versionName=1.2.2`.

---

## 2. عوائق حرجة يجب حلها قبل التوزيع

### 2.1 مانيفست OTA الخارجي (عاجل — يتطلب موافقتك)
في `mgrbusiness50-ux/meow---ota--updates` (فرع `gh-pages`):
- `updates/ota-manifest.json` (SHA blob: `90f52e30ceb7a91d0324de5ca30b91f31664cbe1`) يحمل:
  - `version: 1.2.39`, `buildNumber: 41`, `minNativeVersion: 1.2.0`, `channel: production`.
  - `bundleUrl` إلى `bundle.zip` (969,406 بايت، SHA blob: `0e8964d51346785ba660e23960d6d9a6e77deb47`).
  - checksum صحيح، والحزمة تحتوي على المشروع القديم `mmwfbktpxvbruaoibjbw`.
- تطبيق Build 6 (`1.2.2`) سيعتبر هذا المانيفست تحديثًا مطبقًا وقد ينزّل الحزمة القديمة.
- `updates/apk-release.json` يشير إلى `v1.2.1-b3` (أقدم من `1.2.2`) فلا يعرض تحديث APK على Build 6.

**تم التنفيذ (2026-12-29):**
- حُذف `updates/ota-manifest.json` فقط من فرع `gh-pages` عبر GitHub API (Commit `fdd790a5910d838ae3f483843733ffe71ebdc2b3`).
- أُبقيت الحزمة القديمة `updates/bundles/1.2.39-b41-production/bundle.zip` كما طُلب.
- التحقق الحي بعد اكتمال بناء GitHub Pages: `GET /updates/ota-manifest.json` يعيد `404`، و`GET .../bundles/1.2.39-b41-production/bundle.zip` يعيد `200`.
- النتيجة: التطبيق يعامل الحالة كـ`up_to_date` ولا يمكنه تنزيل الحزمة القديمة.
- `apk-release.json` ما زال يشير إلى `v1.2.1-b3` (أقدم من 1.2.2) فلا يعرض تحديث APK على Build 6.

### 2.2 CORS والدوال (يتطلب ضبط أسرار من لوحتك)
الفحص الحي السابق أظهر أن `OPTIONS` من `https://localhost` و`capacitor://localhost` يعيد `403 {"error":"Origin not allowed"}`؛ أي `ALLOWED_ORIGINS` غير مضبوط.
- المطلوب: `ALLOWED_ORIGINS=https://localhost,capacitor://localhost`.
- الدوال المنشورة حاليًا ترد `401` للطلبات غير المصرح بها (سليم)، لكن طلبات التطبيق ستفشل بدون CORS.
- التفاصيل الكاملة في `docs/SUPABASE_BACKEND_SETUP.md`.

### 2.3 قوالب OTP والبريد (مجهّزة، تحتاج تطبيقًا في Supabase)
- قالب استعادة كلمة المرور: `docs/email-templates/reset-password.html` (يحتوي `{{ .Token }}` و`{{ .ConfirmationURL }}`).
- قالب حذف الحساب: داخل `delete-account` ويُرسل عبر Brevo عند `EMAIL_PROVIDER=brevo`.
- إعدادات SMTP وOTP length = 6 وRedirect URL `com.meow.app://auth-callback` موثقة في `docs/SUPABASE_BACKEND_SETUP.md`.

---

### 2.4 تشخيص عدم وصول الإشعارات (أولوية عاجلة — لم يُغلق بعد)
**السبب الجذري المرجّح بقوة:** سلسلة إرسال Push Outbox غير مفعّلة على `meow-staging`.
- الدليل من الحزمة والوثائق: Stage 0 وStage 1 فقط مكتملان؛ Stage 2.0/2.1 (`pg_cron` و`pg_net`) وVault وWebhook (`meow-push-outbox-webhook`) وCron (`*/2 * * * *`) لم تُنفّذ بعد. بدون Webhook أو Cron لا يُستدعى `send-push-notification` أبدًا، فتبقى صفوف `push_notification_outbox` بلا إرسال.
- `OPTIONS` من `https://localhost` إلى الدوال ما زال يعيد `403 Origin not allowed` (أي `ALLOWED_ORIGINS` غير مضبوط)؛ هذا لا يمنع RPC `register_my_push_token` (عبر PostgREST) لكنه يؤكد أن أسرار Edge لم تُطبّق بعد.
- `FIREBASE_SERVICE_ACCOUNT_JSON` غير مؤكد وجوده في Edge Secrets؛ إن غاب فستعيد الدالة `503`.

**ما تم فحصه وهو سليم:**
- APK Build 6 يحتوي على `meow-50b34` (إعداد Firebase الصحيح) ولا يحتوي `quixotic-binder-sgt36`؛ يحتوي `xpqddjbccaqqygrmhkme` و`register_my_push_token` وقناة `meow_notifications`.
- حساب الخدمة المحلي `meow-50b34-e64d7efa3eeb.json` أصدر OAuth token بنجاح (200)، وFCM HTTP v1 قبل الطلب ورفض رمزًا وهميًا بـ`INVALID_ARGUMENT` — أي أن الحساب وصلاحية FCM سليمان.
- كود التطبيق: تهيئة المستمعين، طلب الإذن، `register()`، و`register_my_push_token` مع ربط الجلسة سليمة وتمتلك اختبارات ناجحة. صلاحية anon للـRPC تعيد `42501` (متوقع: authenticated فقط) ما يؤكد وجود الدالة.
- الدالتان `send-push-notification` و`process-background-jobs` منشورتان وتعيدان `401` للطلبات غير المصرح بها.

**تم محليًا (2026-12-29، بلا أي تغيير على Supabase):**
- أُنشئ ملف أسرار محلي خارج المستودع `../Meow-Local-Secrets/Platform-Setup/Supabase/push-activation.local.env` يحتوي: `PROJECT_REF=xpqddjbccaqqygrmhkme`، `ALLOWED_ORIGINS=https://localhost,capacitor://localhost`، `PUSH_WEBHOOK_SECRET` و`BACKGROUND_JOBS_SECRET` (عشوائيان 32 بايت لكل واحد، مختلفان)، و`FIREBASE_SERVICE_ACCOUNT_JSON` (من حساب `meow-50b34`). لم تُطبع القيم ولم تظهر في المستودع (فحص grep نظيف).
- القيم جاهزة للصق في Dashboard فقط. لم يُنفّذ أي أمر على Supabase لأن البيئة لا تملك Access Token ولا `supabase login` ولا كلمة مرور قاعدة البيانات (`npx supabase` يفشل أيضًا: لا حزمة ثنائية لـ win32-x64)، ولذلك Stages 2.0–5 ما زالت غير منفّذة.

**ما يلزم للإغلاق (يتطلب وصولًا وموافقة):**
1. ضبط Edge Secrets: `FIREBASE_SERVICE_ACCOUNT_JSON` (من حساب `meow-50b34`)، `PUSH_WEBHOOK_SECRET`، `BACKGROUND_JOBS_SECRET`.
2. تنفيذ Stages 2.0–5 من `supabase/admin/push-outbox-activation/01_sql_editor.sql` وإعداد Vault وWebhook وCron وفق `02_dashboard_steps.md`.
3. إثبات وصول إشعار حقيقي على هاتف Android عليه Build 6: تسجيل دخول، منح إذن الإشعارات، إرسال إشعار تجريبي، وتأكيد ظهوره على الهاتف. لا يوجد جهاز/ADB متصل حاليًا، لذلك الاختبار الحي غير منفّذ.

## 3. ما تبقى ويتطلب تدخلك

1. **OTA:** تم إصلاحه وحذف المانيفست والتحقق من `404` مع إبقاء الحزمة.
2. **ضبط Secrets في Supabase الجديدة:** `ALLOWED_ORIGINS`, `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY`, `EMAIL_FROM`, `ACCOUNT_DELETION_OTP_SECRET`, `SUPPORT_TO_EMAIL` (+ أسرار Push/Cron عند تفعيلها).
3. **إعداد Auth SMTP وقالب Reset Password** وفق `docs/SUPABASE_BACKEND_SETUP.md`.
4. **موافقة على نشر Edge Functions** الست (يتطلب `supabase login` أو Access Token؛ لا يوجد CLI/توكن محليًا).
5. **اختبار حي:** يحتاج حساب اختبار مؤكد البريد وبريدًا حقيقيًا وموافقة صريحة لاختبار طلب/تأكيد OTP الحذف واستعادة كلمة المرور. لم يُنفّذ أي اختبار حي للبريد أو OTP اليوم.
6. **اختبار OTA/rollback حي:** يحتاج جهاز Android مثبتًا عليه Build 6؛ لا يوجد جهاز/ADB في هذه البيئة. آلية rollback تعتمد على `notifyAppReady()` خلال 10 ثوانٍ (لا rollback يدوي).
7. **Commit/Push للنسخة المدمجة:** تحتاج موافقة صريحة على Commit/Push بعد مراجعة الفروقات؛ الدمج تم محليًا فقط. المجلد المحلي ليس مستودع Git.
8. **القرار النهائي بخصوص نسخة APK:** لا حاجة لإصدار APK جديد حاليًا؛ Build 6 سليم الموقع والحزمة والإصدار. أي إصدار لاحق يحتاج مراجعة منفصلة.
