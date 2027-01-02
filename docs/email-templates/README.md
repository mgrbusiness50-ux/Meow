# قوالب البريد

- `reset-password.html`: قالب Supabase Auth → Emails → Reset Password. يحتوي على `{{ .Token }}` و`{{ .ConfirmationURL }}`، ومتوافق مع `verifyOtp({ type: 'recovery' })` في التطبيق.
- قالب حذف الحساب (OTP) يُنشأ داخل `supabase/functions/delete-account/index.ts` ويُرسل عبر Brevo عند `EMAIL_PROVIDER=brevo`. لا يحتاج قالبًا في لوحة Supabase.

لإعدادات SMTP وSecrets راجع `docs/SUPABASE_BACKEND_SETUP.md`.
