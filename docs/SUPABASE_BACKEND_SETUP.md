# Meow — إعداد Supabase الجديدة والبريد (بدون أسرار)

**المشروع الوحيد المعتمد:** `xpqddjbccaqqygrmhkme` (`https://xpqddjbccaqqygrmhkme.supabase.co`)

> لا تضع أي مفتاح أو كلمة مرور في هذا الملف أو في Git. تُضبط القيم السرية من لوحة Supabase أو CLI فقط.

## 1. Edge Function Secrets

المسار: Supabase Dashboard → Project `xpqddjbccaqqygrmhkme` → Edge Functions → Secrets.

| الاسم | القيمة |
| --- | --- |
| `ALLOWED_ORIGINS` | `https://localhost,capacitor://localhost` |
| `EMAIL_PROVIDER` | `brevo` |
| `BREVO_API_KEY` | مفتاح API من Brevo (لوحة Brevo → SMTP & API → API Keys) |
| `EMAIL_FROM` | مرسل موثّق في Brevo، مثل `Meow <no-reply@your-domain>` مع SPF/DKIM/DMARC |
| `ACCOUNT_DELETION_OTP_SECRET` | سر عشوائي طويل (مثلاً 32+ حرفًا) خاص برموز حذف الحساب |
| `SUPPORT_TO_EMAIL` | `mgrbusiness50@gmail.com` |
| `PUSH_WEBHOOK_SECRET` | سر عشوائي لـ Webhook الإشعارات (عند تفعيلها) |
| `BACKGROUND_JOBS_SECRET` | سر عشوائي لـ Cron العامل الخلفي (عند تفعيله) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | حساب خدمة FCM (عند تفعيل الإشعارات) |

ملاحظات:
- `ALLOWED_ORIGINS` لا يقبل `*`. أصل تطبيق Android هو `https://localhost` (لأن `androidScheme: 'https'`)، ويُضاف `capacitor://localhost` لـ iOS/webview.
- `EMAIL_PROVIDER` يجب أن يكون `brevo`؛ الافتراضي في الكود هو `resend`.
- لا تضف أي أصل غير مستخدم.

## 2. Supabase Auth — SMTP قالبي استعادة كلمة المرور

المسار: Authentication → Emails / SMTP Settings.

1. **Custom SMTP:**
   - Host: `smtp-relay.brevo.com`
   - Port: `587` (STARTTLS) — أو `465` (SSL) إن لزم.
   - Username/Password: من صفحة Brevo → SMTP & API → SMTP (ليست مفتاح API).
   - Sender email/name: نفس المرسل الموثّق في `EMAIL_FROM`.
2. **Email OTP Length:** `6` (التطبيق يتحقق من 6 أرقام عبر `verifyOtp({ type: 'recovery' })`).
3. **Redirect URLs** (Authentication → URL Configuration): أضف
   `com.meow.app://auth-callback`
4. **Reset Password template** (Authentication → Emails → Reset Password):
   - انسخ محتوى `docs/email-templates/reset-password.html`.
   - يجب أن يحتوي على `{{ .Token }}` (الرمز المكوّن من 6 أرقام) و`{{ .ConfirmationURL }}` (رابط الاستعادة).
   - Subject مقترح: `رمز استعادة كلمة المرور - Meow`
5. قوالب التأكيد/الدعوة إن استُخدمت: استخدم نفس المرسل الموثّق.

## 3. Edge Functions المطلوبة

الدوال: `admin-moderation`, `admin-reply-support`, `delete-account`, `process-background-jobs`, `send-push-notification`, `send-support-email`.

- `verify_jwt`: حسب `supabase/config.toml` (الأولى والثانية والثالثة والرابعة `true`؛ `send-push-notification` و`process-background-jobs` بـ `false` مع تحقق داخلي).
- `delete-account`: يرسل OTP الحذف (6 أرقام، صلاحية 10 دقائق، إعادة إرسال كل 45 ثانية) عبر `EMAIL_PROVIDER=brevo`؛ القالب داخل الدالة نفسها.
- النشر يحتاج موافقة صريحة و`supabase login` أو Access Token.

## 4. تحقق CORS بعد ضبط الأسرار

طلب `OPTIONS` من `https://localhost` إلى أي دالة يجب أن يعيد `200` مع
`Access-Control-Allow-Origin: https://localhost`، وليس `403 Origin not allowed`.
