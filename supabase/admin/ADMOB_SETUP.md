# تجهيز الإعلانات (Google AdMob) — Meow

> **الحالة (2026-12-25):** الجزء الخلفي **مُطبَّق ومُتحقَّق منه** على meow-staging (جدول `ad_placements` + 5 بذور Android بوضع Test، `ads_enabled=false`، وRPC العام يرجع 0 صفوف). اختبار Test Ads تم محليًا على PGlite أيضًا. ربط Android الأصلي (Plugin AdMob) **لم يُنفَّذ بعد** لأنه يحتاج حساب ناشر معتمد + معرّفات التطبيق/الوحدات من المالك، وبيئة بناء Android غير متاحة محليًا (`ANDROID_HOME` غير مضبوط).

## 1. الجاهز الآن (Backend + ToolJet)
- جدول `public.ad_placements` في `supabase/foundation/009_admin_backend_completion.sql`:
  - `enabled`, `test_mode`, `admob_unit_id`, `test_admob_unit_id`.
  - التكرار: `frequency_every_n_requests` (1–100)، `min_interval_seconds` (0–86400)، `max_impressions_per_session` (0–100، و0 = بلا حد).
  - نافذة الظهور: `starts_at`, `ends_at`، وترتيب `sort_order`.
  - صيغة الوحدة: `ca-app-pub-<16 رقمًا>/<10 أرقام>` أو فارغ.
- 5 مواضع Android بذور في وضع Test (مزروعة الآن على staging):
  - `home_top_banner`, `mating_list_inline`, `adoption_list_inline`, `pet_detail_bottom`, `chat_list_banner`.
  - Test Unit ID: `ca-app-pub-3940256099942544/6300978111` (بانر أندرويد التجريبي الرسمي من Google).
  - Live Unit ID: فارغ حتى تسجيل التطبيق في AdMob.
- RPC عام: `get_public_ad_placements('android')` يرجع فقط المواضع المفعّلة داخل النافذة، ويختار Test/Live حسب `test_mode`، ويُرجع `[]` إذا كان `feature_flags.ads_enabled = false`.
- المفتاح الرئيسي: `feature_flags.ads_enabled` (يبقى `false` افتراضيًا؛ يُفعّل من ToolJet عبر `PATCH /rest/v1/feature_flags?key=eq.ads_enabled`).
- إدارة كاملة من ToolJet (قسم Ad Placements): إضافة/تعديل/إيقاف/حذف/تبديل Test/Live/ضبط التكرار — انظر `TOOLJET_INTEGRATION_GUIDE.md` القسم 7.
- التدقيق: كل تغيير على `ad_placements` يُسجّل في `admin_audit_logs`.

## 2. المطلوب من المالك (حساب AdMob)
1. إنشاء/اعتماد **حساب ناشر Google AdMob** (بإشراف ولي الأمر، لا شراء اشتراكات مدفوعة).
2. تسجيل تطبيق Android في AdMob:
   - Package Name: راجع `applicationId` في `android/app/build.gradle` (المتوقع `com.meow.app`).
   - اسم التطبيق: Meow.
3. تزويدي بـ:
   - AdMob **App ID** بالصيغة `ca-app-pub-XXXXXXXXXXXXXXXX~XXXXXXXXXX`.
   - **Live Unit IDs** لكل موضع (بانر على الأقل، ويمكن interstitial/native لاحقًا).
   - تفضيلات التكرار الابتدائية (عدد الطلبات بين الظهور، أقل فاصل زمني، أقصى ظهور لكل جلسة).
4. الموافقة على تعديل اعتماديات Android وبناء APK جديد عبر GitHub Actions (بدون Push/Deploy تلقائي).

## 3. خطوات ربط Android الأصلي (لاحقًا بعد إدخال المعرّفات)
1. إضافة Plugin AdMob لـ Capacitor (مثل `@capacitor-community/admob`) إلى `package.json` ثم `cap sync android` (يتطلب موافقة).
2. إضافة `<meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="ca-app-pub-...~..."/>` في `AndroidManifest.xml` (مع استخدام Test App ID `ca-app-pub-3940256099942544~3347511713` في نسخ الاختبار).
3. تهيئة SDK عند التشغيل على Android فقط، مع قراءة `get_public_ad_placements('android')` أولًا:
   - إذا رجعت قائمة فارغة (المفتاح `ads_enabled=false` أو لا مواضع) لا يتم تحميل أي إعلان.
   - `test_mode=true` → استخدم Test ID تلقائيًا (Test Ads).
4. عرض البانر في المواضع المحددة (يتطلب موافقة على موضع/تصميم العرض حتى لا يتغير تصميم التطبيق الحالي دون طلب).
5. تطبيق منطق التكرار في العميل: `min_interval_seconds`، `frequency_every_n_requests`، `max_impressions_per_session`.
6. إعادة بناء APK عبر GitHub Actions بعد توفير `GOOGLE_SERVICES_JSON` (موجود) والأسرار المطلوبة، ثم اختبار Test Ads، وبعد اعتماد حساب الناشر إدخال Live Unit IDs وتغيير `test_mode=false` من ToolJet.

## 4. ملاحظات أمان
- Unit IDs الخاصة بـ AdMob ليست أسرارًا، لكن لا تُخزَّن مفاتيح حساب AdMob أو بيانات الناشر في التطبيق أو المستودع.
- لا شراء اشتراكات أو خدمات مدفوعة.
- لا يُفعَّل `ads_enabled` في الإنتاج قبل اختبار Test Ads والموافقة.
