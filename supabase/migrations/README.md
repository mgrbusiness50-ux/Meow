# تحذير — Migrations قديمة لا تُطبَّق على قاعدة Meow الجديدة

هذا المجلد يحتوي سلسلة الـmigrations القديمة (`001` إلى `009`) المحفوظة **للتاريخ والمراجعة فقط**.

- **لا تنفّذ** أي ملف من `supabase/migrations/` على `meow-staging` أو أي قاعدة Meow جديدة.
- **لا تستخدم** `supabase db push` أو `supabase db reset` أو `psql -f` مع هذا المجلد.
- **لا تعدّل ولا تحذف** هذه الملفات؛ فهي سجل تاريخي لمسار سابق.
- لا تنشئ migrations جديدة هنا. أي تعديل بنيوي جديد يجب أن يمر عبر مسار `supabase/foundation/` المعتمد والمراجَع.

## لماذا؟

المسار القديم `007_push_notifications.sql` و`009_production_hardening.sql` يستخدم مخطط `push_notification_outbox` قديمًا (`event_type`، `sent_at`، tanpa `notification_type`/`data_payload`/`locked_at`/`processed_at`). هذا المخطط **غير متوافق** مع دالتي Edge الحاليتين `send-push-notification` و`process-background-jobs` ومع `foundation/005`–`007`.

## المرجع الوحيد

- البنية الجديدة: `supabase/foundation/001`–`009` فقط.
- نشر staging: `supabase/foundation/deploy_staging.sh` و`supabase/foundation/Deploy-MeowStaging.ps1`، وكلاهما لا يلمس `supabase/migrations/`.
- فحص حزمة التفعيل **Stage 2.0** يكشف أعمدة المخطط القديم ويرفع `legacy_migrations_007_009_push_outbox_schema_detected_stop` قبل أي تفعيل.

## إن ظهر مخطط قديم على قاعدة

توقف فورًا. لا تشغّل Stage 2.1 ولا Webhook ولا Cron. لا تحاول ترقية القاعدة يدويًا من هذه الملفات. اتبع إجراء إعادة البناء المعتمد في `supabase/foundation/README.md` وبعد موافقة المالك.
