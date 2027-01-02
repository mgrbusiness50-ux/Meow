# معمارية التكاملات الخارجية — Meow (Brevo / Resend / Google Cloud / Firebase)

> **حالة الملف:** توثيق معماري آمن — لا يحتوي على أي مفاتيح أو أسرار حقيقية.
> **مبدأ الأمان:** جميع الأسرار تُحفظ فقط في **Supabase Edge Function Secrets** أو **GitHub Actions Secrets**، ولا تُكتب أبدًا في الكود أو ملفات `.env` المرفوعة للمستودع.

---

## 1. البريد الإلكتروني: Resend (مفعّل حاليًا) ↔ Brevo (جاهز للتحويل بدون تعطيل)

تم إنشاء طبقة تجريد موحّدة في `supabase/functions/_shared/emailProvider.ts`، وتم ربط كل من:
- `send-support-email` (إشعارات الدعم والبلاغات إلى `mgrbusiness50@gmail.com`)
- `delete-account` (إرسال رمز OTP لتأكيد حذف الحساب)

**الوضع الحالي:**
- **Resend هو المزوّد الافتراضي تلقائيًا** عند عدم ضبط `EMAIL_PROVIDER` أو عند ضبطه على `resend`.
- لم يتم تعطيل Resend إطلاقًا، وجميع السلوكيات والاختبارات الحالية تعمل كما هي.

**طريقة التحويل المستقبلي إلى Brevo (بعد توثيق الدومين وتجربته):**
1. توثيق دومين الإرسال (SPF / DKIM / DMARC) داخل حساب Brevo.
2. إضافة `BREVO_API_KEY` في Supabase Edge Function Secrets.
3. ضبط `EMAIL_FROM="Meow Support <noreply@yourdomain.com>"` والتحقق منه.
4. اختبار الإرسال أولًا على بيئة `staging` بضبط `EMAIL_PROVIDER=brevo`.
5. عند نجاح الاختبار 100% فقط، يتم تفعيل `EMAIL_PROVIDER=brevo` في Production (ويمكن التراجع فورًا خلال ثوانٍ بإعادته إلى `resend`).

## 2. Google Cloud & Firebase (فصل واضح للمسؤوليات)

| الخدمة | الحالة الفعلية في Meow | الاستخدام |
|---|---|---|
| **Firebase Cloud Messaging (FCM HTTP v1)** | **نشطة ومطلوبة** | إرسال إشعارات Android الحقيقية عبر `send-push-notification` و`SafePushNotificationsPlugin.java`. |
| **Firebase Firestore / Web Auth** | **مفصولة وغير مستخدمة في التشغيل** | الملفات القديمة `src/services/firestoreService.ts` و`src/services/authService.ts` محتفظ بها فقط لتوافق اختبارات الفصل (`firestoreDecouplingAndFcm.test.ts`). |
| **Google Cloud OAuth2 (Service Account)** | **نشطة** | إصدار Access Token مؤقت بصلاحية `https://www.googleapis.com/auth/firebase.messaging` فقط (لا تُمنح صلاحيات واسعة غير لازمة). |
| **Google Sign-In (Android & Web)** | **نشطة** | تسجيل الدخول عبر `GoogleAuthPlugin.java` (مسجَّل كـ`MeowGoogleAuth` في Capacitor) ومتغير العميل العام `VITE_GOOGLE_WEB_CLIENT_ID`. |

## 3. مصفوفة المتغيرات والأسرار (أسماء فقط — بدون أي قيم)

### أسرار السيرفر (Supabase Edge Function Secrets فقط — ممنوع وضعها في العميل)
| المتغير | الوظيفة | المزوّد |
|---|---|---|
| `SUPABASE_URL` | رابط مشروع Supabase | Supabase |
| `SUPABASE_ANON_KEY` | مفتاح Anon للتحقق من JWT المستخدم | Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | صلاحية السيرفر للدوال الإدارية والعمال | Supabase |
| `EMAIL_PROVIDER` | `resend` (افتراضي) أو `brevo` | Email |
| `RESEND_API_KEY` | مفتاح إرسال Resend (الحالي) | Resend |
| `BREVO_API_KEY` | مفتاح إرسال Brevo (جاهز للمستقبل) | Brevo |
| `EMAIL_FROM` | عنوان المرسل الموثق | Email |
| `SUPPORT_TO_EMAIL` | مقفل برمجيًا على `mgrbusiness50@gmail.com` | Email |
| `ACCOUNT_DELETION_OTP_SECRET` | pepper لتشفير OTP حذف الحساب (اختياري؛ يستخدم بديل السيرفر إن لم يُضبط) | Security |
| `PUSH_WEBHOOK_SECRET` | توثيق استدعاءات Webhook إلى `send-push-notification` | FCM |
| `BACKGROUND_JOBS_SECRET` | توثيق استدعاءات عامل الخلفية `process-background-jobs` | Worker |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | حساب خدمة Google Cloud بصلاحية FCM فقط (أو البديل المنفصل `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`) | Google Cloud / FCM |
| `ALLOWED_ORIGINS` | **إلزامي في الإنتاج** (مفصولة بفاصلة، بدون `*`). لأن `capacitor.config.ts` يستخدم `androidScheme: 'https'`، يجب تضمين `https://localhost` ضمن القائمة لطلبات Android WebView إلى جانب نطاق الويب الرسمي. | Security |
| `CORS_ALLOW_DEV_LOCALHOST` | للتطوير المحلي فقط (`true` مع عدم كون البيئة `production`/`staging`) لتفعيل قائمة localhost محدودة | Security (Dev only) |

> إعداد Webhook (INSERT + UPDATE) وCron وأسماء أسرار Vault (`supabase_project_url`, `background_jobs_secret`) موحّد في `supabase/admin/PUSH_OUTBOX_OPERATIONS.md`.

### متغيرات العميل العامة (Client / Vite)
| المتغير | الوظيفة |
|---|---|
| `VITE_SUPABASE_URL` | رابط مشروع Supabase العام |
| `VITE_SUPABASE_ANON_KEY` | مفتاح Anon العام المحمي بـRLS |
| `VITE_GOOGLE_WEB_CLIENT_ID` | معرّف عميل Google Sign-In العام |

### أسرار Android / CI (GitHub Actions Secrets فقط)
- `GOOGLE_SERVICES_JSON_BASE64` (يُفكّ أثناء البناء ويُحذف في خطوة التنظيف `if: always()`)
- مفاتيح توقيع Release Keystore إن استُخدمت للإصدار الرسمي.
