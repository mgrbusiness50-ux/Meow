# حالة التكاملات الخارجية واستقلال وحدات Backend

## 1. التكاملات الخارجية — الحالة الفعلية

| الخدمة | الجاهز في الكود | ما تم التحقق منه | المطلوب (أسرار/إعداد يدوي) |
| --- | --- | --- | --- |
| **Brevo** | `_shared/emailProvider.ts` يدعم `EMAIL_PROVIDER=brevo` + `BREVO_API_KEY` + `EMAIL_FROM`. `delete-account` يرسل OTP عبر نفس الطبقة. `send-support-email` يدعم Brevo. دالة `admin-reply-support` الجديدة **تشترط Brevo** لإرسال الردود للمستخدمين. | الكود والاختبارات المحلية فقط (لم تُختبر مفاتيح حقيقية). لا توجد أسرار Brevo في ملفات المشروع. | في Supabase Edge Function Secrets: `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY`, `EMAIL_FROM` (دومين موثق SPF/DKIM/DMARC في Brevo), `ALLOWED_ORIGINS`. نُشرت `admin-reply-support` على staging (ACTIVE, verify_jwt=true) في 2026-12-25؛ الاستدعاء بلا توكن يرجع 401. لم يُختبر الإرسال الحي عبر Brevo بعد لعدم توفر المفتاح/الصلاحية. |
| **Firebase FCM** | `send-push-notification`, `process-background-jobs`, `SafePushNotificationsPlugin.java`, `pushNotificationService.ts`. Migration 001–007 تشمل outbox وبث الإشعارات. | GitHub Secrets: `GOOGLE_SERVICES_JSON`, `VITE_GOOGLE_ANDROID_CLIENT_ID`, `VITE_GOOGLE_WEB_CLIENT_ID` موجودة. بناء Android لم يُشغَّل محليًا (لا Android SDK). | Supabase Secrets: `FIREBASE_SERVICE_ACCOUNT_JSON` (أو المتغيرات المنفصلة)، `PUSH_WEBHOOK_SECRET`, `BACKGROUND_JOBS_SECRET`. ضبط Database Webhook (INSERT + UPDATE) وCron للعامل الخلفي وفق المرجع الموحّد `supabase/admin/PUSH_OUTBOX_OPERATIONS.md` (يدوي في Dashboard؛ لم يُنشئ الكود أي Cron صامت). |
| **Google OAuth** | `GoogleAuthPlugin.java` + `VITE_GOOGLE_WEB_CLIENT_ID` + مسار `signInWithGoogleSupabaseOAuth`. | `VITE_GOOGLE_WEB_CLIENT_ID` و`VITE_GOOGLE_ANDROID_CLIENT_ID` موجودان في GitHub Secrets. | تمكين مزوّد Google في Supabase Auth (Client ID/Secret + Redirect URLs) يدويًا. |
| **GitHub Actions** | 5 Workflows: `ci-quality.yml`, `gitleaks.yml`, `android-debug-apk.yml`, `android-release-apk.yml`, `ota-update.yml`. | `gh secret list` أظهر: Supabase URL/Anon، مفاتيح Google، Keystore، GOOGLE_SERVICES_JSON، OTA token، VITE_UPDATES_BASE_URL. `gh variable list`: `OTA_PUBLISH_TARGET=disabled` (حماية من نشر OTA إنتاجي). آخر التشغيلات على main ناجحة (CI, Gitleaks, OTA, Pages). | لا شيء عاجل. لم يتم Push أو Trigger لأي Workflow جديد. |
| **Cloudflare** | موقع Meow في `Websites/meow-website-2026-12-12` (Worker output) والروابط القانونية في `app_config_entries` تشير إلى `meow-website.mgrbusiness50.workers.dev`. | لم يتم التحقق من حساب Cloudflare (لا توكن في البيئة). | ربط Cloudflare/Workers عند الحاجة لنشر الموقع ولوحة الإدارة لاحقًا (لا يوجد عمل سحابي منفذ). |

## 2. Webhook وCron وStorage
- **Webhooks وCron:** المرجع الموحّد الوحيد هو `supabase/admin/PUSH_OUTBOX_OPERATIONS.md`. `send-push-notification` يعمل عبر Database Webhook على `public.push_notification_outbox` لأحداث **INSERT + UPDATE** مع ترويسة `x-webhook-secret`، و`process-background-jobs` يعمل عبر Cron كل دقيقتين مع `x-worker-secret` من Vault. الدالتان منشورتان مسبقًا على staging، لكن إنشاء الـWebhook/Cron و`pg_cron`/`pg_net` وأسرار Vault يدوي ولم يُنفّذ من الكود.
- **Storage:** 6 Buckets في 005 (`avatars`, `pet-photos`, `custom-stickers`, `support-attachments`, `report-attachments`, `chat-media`) بحدود حجم وMIME. 008 يقوّي ملكية المرفقات وسياسات القراءة الخاصة. Migration 009 لا يغيّر Storage.
- **Realtime:** منشور في 001/003 للجداول المطلوبة.

## 3. استقلال وحدات Backend (مراجعة)
المخطط الحالي (Foundation 001–008) يفصل الوحدات عبر جداول وصلاحيات ودوال وTriggers وEdge Functions دون تحويل المشروع إلى Microservices:

| الوحدة | الجداول/الوظائف الرئيسية | الصلاحيات | اختبارات ذات صلة |
| --- | --- | --- | --- |
| Accounts | `profiles`, `user_private_details`, `blocked_users`, `account_deletion_otps`, `delete-account`, `execute_user_account_archive` | `users.moderate`, service_role | `accountDeletionAndAdmin`, `p3P4Foundation`, `notificationsOtpHardening` |
| Pets | `pets`, `pet_photos`, `pet_traits`, `pet_health_records` | RLS المالك | `p2Domain`, `meowComprehensiveFixes`, `attachmentOwnershipHardening` |
| Mating | `contact_requests` (mating), `notifications` triggers | RLS أطراف الطلب | `p2Domain`, `p5Integration` |
| Adoption | `contact_requests` (adoption), `group_adoption_members`, `group_adoption_member_traits` | RLS المالك | `p2Domain`, `p5Integration` |
| Chat | `conversations`, `conversation_participants`, `messages`, `message_attachments`, `conversation_user_state`, `user_custom_stickers` | RLS المشاركين + `chat-media` | `p2Domain`, `chatEnhancementsAndContact`, `p6NormalizedAdapter` |
| Support | `support_messages`, `support_categories`, `support-attachments`, `send-support-email`, `admin-reply-support` | `support.read`, `support.manage` | `unifiedAdminNotifications`, `adminReplySupport` (جديد) |
| Reports | `reports`, `report_reasons`, `report-attachments`, triggers 008/004 | `reports.read`, `reports.manage` | `attachmentOwnershipHardening`, `adminBackendCompletion` (جديد) |
| Notifications | `notifications`, `push_notification_outbox`, `email_delivery_outbox`, `user_push_tokens`, `send-push-notification`, `process-background-jobs` | service_role + RLS المالك | `p4Foundation`, `notificationsOtpHardening`, `otaNotifications`, `pushOutboxOperations` |
| Admin | `admin_roles`, `role_permissions`, `admin_role_permissions`, `user_role_assignments`, `admin_audit_logs`, `admin-moderation`, دوال 009 | RBAC (`rbac.manage`, `audit.read`, `users.moderate`) | `p3P4Foundation`, `phase4BackendAuditFixes`, `adminBackendCompletion` (جديد) |
| Ads | `ad_placements` (009 مُطبَّق على staging), `feature_flags.ads_enabled`, `get_public_ad_placements` | `config.read/write`, `flags.write` | `adminBackendCompletion` (جديد) + اختبار PGlite المحلي + تحقق على staging 2026-12-25 |
| App Config | `app_sections`, `feature_flags`, `app_config_entries`, `app_config_versions`, `get_public_app_config` | `config.read/write`, `sections.write`, `flags.write` | `p1Foundation`, `p3P4Foundation` |
| Storage | 6 buckets + سياسات 005/008 + `storage_cleanup_queue` | RLS مسارات المالك + صلاحيات القراءة الإدارية | `storageValidationHardening`, `attachmentOwnershipHardening` |

- لا حاجة لإعادة بناء قاعدة البيانات أو فصلها إلى خدمات مصغّرة. التعديلات المضافة في 009 تلتزم بحدود الوحدات (البيانات المرجعية عبر `options.write`، الإعلانات عبر `config.write`، الدعم عبر `support.manage`).

## 4. الأمن والجودة — ما تم فحصه وحالته
- **RLS وصلاحيات الوصول:** مفعّلة على كل الجداول؛ 009 يضيف تقييد أعمدة UPDATE للبلاغات/الدعم وCRUD مرجعي محكوم. تم التحقق محليًا 60/60، وتطبيق 009 والتحقق من صلاحياته على staging في 2026-12-25.
- **Server-side Validation:** `admin-reply-support` يتحقق من UUID، طول الرد (1–5000)، الحالة المسموحة، بريد صالح، ويمنع حقن HTML في الإيميل (`escapeHtml`) وينقّي الأخطاء من المفاتيح.
- **Rate Limiting:** موجود في `send-support-email` (حد لكل مستخدم) وفي `admin-reply-support` الحماية الأساسية عبر صلاحية `support.manage` + التحقق من الجلسة (لم تُضف حدود إضافية غير مطلوبة).
- **حماية الأسرار:** لا أسرار في الكود أو `supabase/admin/*`؛ `.env.example` يحتوي متغيرات العميل فقط. ToolJet يستخدم Anon + جلسة المستخدم فقط.
- **ملكية المرفقات:** 008 مطبقة ومكتملة سابقًا (لم تُعدّل).
- **Pagination وCaching وN+1:** REST عبر `limit/offset` و`Prefer: count=exact` موثق في دليل ToolJet؛ `admin-moderation` يستخدم Range/Chunked queries (سقف 5000). لا تغييرات إضافية.
- **الصور وLazy Loading:** `loading="lazy" decoding="async"` موجود في AdoptionView وChatView وMatingView وOnboardingView (من الإصلاحات السابقة). لم يُعد فحص/تعديل باقي الملفات تجنبًا لتغيير التصميم دون طلب.
- **Android Workflows وOTA:** الملفات موجودة والتشغيلات الأخيرة ناجحة؛ `OTA_PUBLISH_TARGET=disabled` يمنع نشر OTA إنتاجي. لم يُشغَّل أي OTA/APK جديد.
- **الاعتماديات والتنظيف البرمجي:** لم تُجرَ إزالة اعتماديات ضمن هذه الجولة (تغيير الاعتماديات قد يكسر البناء). `console.info` الوحيد في `src/services/supabaseDataService.ts` **بقي عمدًا** لأن الاختبار `tests/phase2Hardening.test.ts` يتوقع استدعاءه. لم تُغيَّر ملفات التطبيق.
