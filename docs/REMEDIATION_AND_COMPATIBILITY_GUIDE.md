# Meow — دليل الإصلاح الشامل والتوافق مع أجهزة Android (2027)

هذا الدليل يوثّق ما تم تنفيذه **محليًا** وما ينتظر **موافقة صريحة وإعدادًا حيًا** على `Supabase` / `Brevo` / `GitHub` / الأجهزة الفعلية.

---

## 1. الحد الأدنى المدعوم لأجهزة Android (بناءً على الكود الفعلي)

| البند | القيمة الفعلية في المشروع | المصدر |
|---|---|---|
| `minSdkVersion` | **API 24 (Android 7.0 Nougat)** | `android/variables.gradle` |
| `compileSdkVersion` | **API 36** | `android/variables.gradle` |
| `targetSdkVersion` | **API 36** | `android/variables.gradle` |
| Java | **21** | `android/app/build.gradle` |
| Release `minifyEnabled` | `true` (مع `proguard-android-optimize.txt`) | `android/app/build.gradle` |
| `shrinkResources` | `false` (لحماية موارد Firebase FCM) | `android/app/build.gradle` |
| `applicationId` | `com.meow.app` (ثابت، ممنوع تغييره) | `android/app/build.gradle` |
| Signing SHA-256 | `f93b6d4054ced2a1165499dd657c01d1eb8bb03c711eae709a7317e24f5d33f9` | لم يُغيّر |
| Backups | `android:allowBackup="false"` | `AndroidManifest.xml` |

### المواصفات الدنيا الموصى بها للمستخدمين
- **الحد الأدنى التقني للتثبيت:** Android 7.0 (API 24) مع Android System WebView محدّث (Chromium >= 90 موصى به).
- **ذاكرة RAM:**
  - 2 GB RAM: مدعوم مع تعطيل التحميل المسبق للصور بالخلفية تلقائيًا (`deviceMemory <= 2`).
  - 3–4 GB RAM: أداء مريح وموصى به للتجربة اليومية.
  - 6 GB+ RAM: تجربة فائقة السلاسة.
- **الأذونات المعلنة فقط:** `INTERNET`, `ACCESS_NETWORK_STATE`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `POST_NOTIFICATIONS`, `VIBRATE` (+ `hardware.microphone required=false`).
  - مستبعدة عمدًا: `CAMERA`, `ACCESS_FINE_LOCATION`, `READ_MEDIA_*`, `READ_EXTERNAL_STORAGE`, `REQUEST_INSTALL_PACKAGES`.
  - **`RECORD_AUDIO` سياقي فقط:** لا يُطلب عند فتح التطبيق، بل فقط عند الضغط على زر تسجيل الصوت داخل الشات.

### حدود التوافق الموثّقة
- الأجهزة التي تعمل بإصدار Android أقل من 7.0 (API < 24) أو WebView قديم جدًا لا تدعم متطلبات الأمان الحديثة (`TLS 1.2/1.3`, `Credential Manager`, `Capacitor 7+`) ولن تُثبّت الإصدار.
- على أندرويد 12 وأقدم (API < 33)، لا يوجد حوار `POST_NOTIFICATIONS`؛ الإشعارات تُفعّل افتراضيًا وتُدار من إعدادات النظام.

---

## 2. مصفوفة فئات الأجهزة وخطة الأداء والاختبار

| الفئة | أمثلة المواصفات | الشبكة المستهدفة | تركيز الاختبار |
|---|---|---|---|
| اقتصادية (Low-End) | 2 GB RAM / Android 7.0–9 / 720p | 2G / 3G بطيء / Offline | سرعة الفتح البارد، عدم حدوث OOM، تعطيل preload التلقائي، وضوح الخطوط والـ RTL |
| محدودة-متوسطة (Budget) | 3–4 GB RAM / Android 10–12 / 1080p | 3G / 4G متقطع | التنقل بين التبويبات، ضغط/رفع الصور، استقرار الشات والصوت |
| متوسطة (Mid-Range) | 6 GB RAM / Android 12–14 / 1080p+ | 4G / Wi-Fi | FCM push في الخلفية والمقدمة، استكمال التسجيل دون إنترنت، OTA staging |
| قوية (Flagship) | 8–12 GB RAM / Android 14–16 / 1440p | 5G / Wi-Fi 6 | حواف الشاشة (`viewport-fit=cover` و`safe-area-inset`), تحديث OTA وتلقائية Rollback، Google Auth |

### مؤشرات الأداء المستهدفة للقياس على جهاز فعلي
- **Cold Start (حتى Splash جاهز):** `< 1.8s` على الفئة المتوسطة، `< 3.2s` على الاقتصادية.
- **RAM Peak (أثناء تصفح القوائم والشات):** `< 180 MB` WebView على 2 GB RAM.
- **LocalStorage Offline Snapshot:** بحد أقصى `2.4 MB` ومستخدمين اثنين (`MAX_CACHED_USERS = 2`).
- **Media Cache:** بحد أقصى `60` صورة، ويُحذف فورًا عند تسجيل الخروج.
- **البطارية:** عدم تشغيل timers أو preloads عند انقطاع الشبكة أو وضع توفير البيانات (`saveData`) أو `2g`/`slow-2g` أو `deviceMemory <= 2`.

---

## 3. التعديلات المحلية المنفّذة والمحقّقة

1. **Android Permissions:** إضافة `ACCESS_NETWORK_STATE` في `AndroidManifest.xml`، وتحويل `RECORD_AUDIO` لطلب سياقي فقط عند التسجيل الصوتي في الشات (`permissionPolicyService.ts`).
2. **Offline Cache:** تمديد الصلاحية من 24 ساعة إلى **14 يومًا** (مع المسح الفوري عند تسجيل الخروج أو حذف الحساب أو إبطال الجلسة)، وحفظ/استعادة لقطة المستخدم فور حفظ بيانات المالك (`has_pet`) وليس بعد `onboardingDone` فقط، وإيقاف التحميل المسبق على أجهزة `<= 2 GB RAM`.
3. **OTA & APK Notifications:**
   - إضافة `isValidApkChecksum` في `src/services/updateService.ts`.
   - إنشاء `scripts/notify-apk-release.mjs` (يدعم `--dry-run` افتراضيًا، Brevo HTML + `textContent` عربي، بصمة `SHA-256`، رابط HTTPS رسمي، وwebhook اختياري لإشعار Push).
   - ربط خطوة opt-in `notify_users` (`default: false`) في `.github/workflows/android-release-apk.yml`.
4. **السنة الحالية (`2026` → `2027`):** تحديث مقبض الواجهة الحالي `@Meow2026` إلى `@Meow2027` فقط في `OnboardingView.ts` و`ProfileView.ts` واختباره، مع **حماية** جميع التواريخ التاريخية وبيانات الاختبار.

---

## 4. الإعدادات الحية المطلوبة (تحتاج موافقة صريحة قبل التنفيذ)

> **لم يُنفّذ أي من التالي بعد.**

### أ) OTP حذف الحساب (`xpqddjbccaqqygrmhkme`)
1. ضبط **Edge Function Secret `ALLOWED_ORIGINS`** ليشمل الأصول الرسمية للتطبيق (`https://localhost,http://localhost,capacitor://localhost` + دومين الويب المعتمد). السبب المثبت سابقًا: `OPTIONS` كان يرجع `403 Origin not allowed`.
2. التحقق من الأسرار الحية:
   - `EMAIL_PROVIDER=brevo` (الافتراضي في الكود `resend` إن لم يُضبط).
   - `BREVO_API_KEY` (مفتاح v3 سليم بدون تقييد IP).
   - `EMAIL_FROM` (بريد موثّق بـ SPF/DKIM/DMARC).
   - `ACCOUNT_DELETION_OTP_SECRET`.
3. نشر Edge Functions المعدّلة: `delete-account` و`send-support-email`.
4. اختبار حي: `OPTIONS` يرجع `200` + طلب OTP حي يرجع `200` + ظهور سجل `[Meow Email]` مع `messageId` + وصول الرسالة للبريد.

### ب) استعادة كلمة المرور (Forgot Password) بهوية Meow
1. في **Supabase Dashboard → Authentication → SMTP Settings**: تفعيل **Custom SMTP** عبر Brevo:
   - Host: `smtp-relay.brevo.com` | Port: `587`
   - User: Brevo SMTP login | Password: **Brevo SMTP Key** (منفصل عن v3 REST API key)
   - Sender Name: `Meow` | Sender Email: بريد موثّق
2. في **Authentication → Email Templates → Reset Password**: استخدام قالب عربي RTL بهوية Meow يعرض **`{{ .Token }}`** (6 أرقام).
3. التأكد من ضبط **OTP length = 6** ومدة الصلاحية (10 دقائق) وإبقاء `com.meow.app://auth-callback` في Redirect URLs.
4. اختبار حي كامل: طلب OTP → استلام الرسالة بهوية Meow → إدخال الأرقام الستة → تغيير كلمة المرور → تسجيل الدخول بالجديدة.

### ج) منظومة OTA & APK
1. التأكد من ضبط متغير/سر `VITE_UPDATES_BASE_URL` (HTTPS) و`OTA_PUBLISH_TARGET` في GitHub.
2. (موصى به للإصدار التالي) تفعيل توقيع `publicKey` لـ `@capgo/capacitor-updater` في `capacitor.config.ts` مع `OTA_SESSION_KEY` في GitHub Secrets.
3. قبل تفعيل `notify_users=true` عند إصدار APK جديد، ضبط `MEOW_OFFICIAL_DOWNLOAD_URL` و`APK_RELEASE_NOTIFY_EMAILS` (و`APK_RELEASE_PUSH_WEBHOOK_URL` إن رغبت).
4. **مهم:** لا تغيّر `applicationId` أو Keystore حتى يثبّت المستخدمون التحديث فوق الإصدار الحالي بدون فقدان البيانات.

---

## 5. الفرق بين التحقق المحلي والحي
- **مُتحقّق محليًا:** اختبارات الوحدة والتكامل (`typecheck`, `lint`, `vitest`) لجميع الإصلاحات أعلاه.
- **غير مُتحقّق حيًا بعد:** وصول OTP عبر Brevo من `xpqddjbccaqqygrmhkme`، إرسال قالب Reset Password عبر Brevo SMTP، نشر OTA على قناة `staging` واختبار Rollback على جهاز فعلي، واختبار APK على أجهزة اقتصادية ومتوسطة وقوية.
