-- ============================================================================
-- Meow Clean-Start Rebuild — P1 Foundation Initial Seed Data
-- Target Project (reference only, NOT executed automatically):
--   name: meow-staging
--   ref:  xpqddjbccaqqygrmhkme
--   url:  https://xpqddjbccaqqygrmhkme.supabase.co
--
-- Source of Truth Verification:
--   - CAT_BREEDS (27) & DOG_BREEDS (26) from src/data/egyptLocations.ts
--   - PERSONALITY_TRAITS (18) from src/ui/views/OnboardingView.ts
--   - REPORT_REASONS (5) from src/ui/components/BlockMenu.ts
--   - SUBJECT_QUICK_CHIPS / support_categories (5) from src/ui/views/ContactView.ts
--   - Color families (6) from getColorFamilies() in src/state.ts
--   - Health (3) & Vaccination (3) statuses from src/types.ts & src/state.ts
--   - INITIAL_EGYPT_GEO_NODES (518) from src/data/egyptGeoData.ts
--
-- Idempotency:
--   Safe to re-run without duplicating rows or triggering spurious config versions.
--   Zero secrets, zero API keys, zero legacy data imported.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Schema Metadata (service_role only)
-- ----------------------------------------------------------------------------
INSERT INTO public.schema_metadata (key, value, description)
VALUES
  ('foundation_phase', '"p1_foundation"'::jsonb, 'Clean-start rebuild phase identifier'),
  ('schema_version', '"1.0.0"'::jsonb, 'P1 foundation schema version'),
  ('target_project_ref', '"xpqddjbccaqqygrmhkme"'::jsonb, 'Approved staging project ref (reference only)'),
  ('target_project_name', '"meow-staging"'::jsonb, 'Approved staging project name'),
  ('clean_start_mode', 'true'::jsonb, 'Zero legacy data migration policy')
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  description = EXCLUDED.description
WHERE
  public.schema_metadata.value IS DISTINCT FROM EXCLUDED.value
  OR public.schema_metadata.description IS DISTINCT FROM EXCLUDED.description;

-- ----------------------------------------------------------------------------
-- 2. App Sections (Active core + Prepared disabled future sections)
-- ----------------------------------------------------------------------------
INSERT INTO public.app_sections (
  code, name_ar, name_en, description_ar, status, route_key, sort_order, is_visible_in_nav, metadata
)
VALUES
  ('mating',   'التزاوج',    'Mating',   'استعراض وإضافة إعلانات تزاوج القطط والكلاب مع حساب التوافق', 'active',      'mating',   10, true,  '{"core": true}'::jsonb),
  ('adoption', 'التبني',     'Adoption', 'استعراض وإضافة إعلانات التبني الفردي والجماعي',              'active',      'adoption', 20, true,  '{"core": true}'::jsonb),
  ('chat',     'المحادثات',  'Chat',     'المحادثات الخاصة بعد قبول طلب التواصل فقط',                  'active',      'messages', 30, true,  '{"core": true, "requires_contact_approval": true}'::jsonb),
  ('clinics',  'العيادات',   'Clinics',  'قسم مستقبلي للعيادات البيطرية — مُعد وغير مفعّل',           'coming_soon', 'clinics',  40, false, '{"future": true}'::jsonb),
  ('store',    'المتجر',     'Store',    'قسم مستقبلي لمستلزمات الحيوانات الأليفة — مُعد وغير مفعّل', 'coming_soon', 'store',    50, false, '{"future": true}'::jsonb),
  ('rescue',   'الإنقاذ',    'Rescue',   'قسم مستقبلي لبلاغات الإنقاذ — مُعد وغير مفعّل',              'coming_soon', 'rescue',   60, false, '{"future": true}'::jsonb)
ON CONFLICT (code) DO UPDATE SET
  name_ar = EXCLUDED.name_ar,
  name_en = EXCLUDED.name_en,
  description_ar = EXCLUDED.description_ar,
  status = EXCLUDED.status,
  route_key = EXCLUDED.route_key,
  sort_order = EXCLUDED.sort_order,
  is_visible_in_nav = EXCLUDED.is_visible_in_nav,
  metadata = EXCLUDED.metadata
WHERE
  public.app_sections.status IS DISTINCT FROM EXCLUDED.status
  OR public.app_sections.name_ar IS DISTINCT FROM EXCLUDED.name_ar
  OR public.app_sections.name_en IS DISTINCT FROM EXCLUDED.name_en
  OR public.app_sections.description_ar IS DISTINCT FROM EXCLUDED.description_ar
  OR public.app_sections.route_key IS DISTINCT FROM EXCLUDED.route_key
  OR public.app_sections.sort_order IS DISTINCT FROM EXCLUDED.sort_order
  OR public.app_sections.is_visible_in_nav IS DISTINCT FROM EXCLUDED.is_visible_in_nav
  OR public.app_sections.metadata IS DISTINCT FROM EXCLUDED.metadata;

-- ----------------------------------------------------------------------------
-- 3. Feature Flags (All disabled by default in P1)
-- ----------------------------------------------------------------------------
INSERT INTO public.feature_flags (key, description, enabled, rollout_percent, target_platforms, metadata)
VALUES
  ('stickers_enabled',              'ملصقات المحادثة — مدعومة مستقبليًا في الخلفية فقط وغير مفعّلة حاليًا', false, 0, ARRAY['web', 'android']::text[], '{"phase_target": "future"}'::jsonb),
  ('ads_enabled',                   'نظام الإعلانات — مُعد وغير مفعّل في الإطلاق الحالي',                   false, 0, ARRAY['web', 'android']::text[], '{"phase_target": "future"}'::jsonb),
  ('health_records_ui_enabled',     'واجهة السجلات الصحية — الخلفية فقط حاليًا بدون واجهة جديدة',           false, 0, ARRAY['web', 'android']::text[], '{"phase_target": "future"}'::jsonb),
  ('flexible_group_subset_enabled', 'اختيار مجموعة فرعية في التبني الجماعي — مؤجل لما بعد P1',               false, 0, ARRAY['web', 'android']::text[], '{"phase_target": "future"}'::jsonb),
  ('apple_login_enabled',           'تسجيل الدخول عبر Apple — غير مفعّل حاليًا',                            false, 0, ARRAY['web', 'android', 'ios']::text[], '{"phase_target": "future"}'::jsonb)
ON CONFLICT (key) DO UPDATE SET
  description = EXCLUDED.description,
  enabled = EXCLUDED.enabled,
  rollout_percent = EXCLUDED.rollout_percent,
  target_platforms = EXCLUDED.target_platforms,
  metadata = EXCLUDED.metadata
WHERE
  public.feature_flags.description IS DISTINCT FROM EXCLUDED.description
  OR public.feature_flags.enabled IS DISTINCT FROM EXCLUDED.enabled
  OR public.feature_flags.rollout_percent IS DISTINCT FROM EXCLUDED.rollout_percent
  OR public.feature_flags.target_platforms IS DISTINCT FROM EXCLUDED.target_platforms
  OR public.feature_flags.metadata IS DISTINCT FROM EXCLUDED.metadata;

-- ----------------------------------------------------------------------------
-- 4. App Configuration Entries (Non-secret only)
--    Confirmed legal URLs & recipient email; NO Vite env keys or secrets here.
-- ----------------------------------------------------------------------------
INSERT INTO public.app_config_entries (
  namespace, key, value, value_type, description, is_public, change_reason
)
VALUES
  ('legal',  'privacy_policy_url',            '"https://meow-website.mgrbusiness50.workers.dev/privacy"'::jsonb, 'string', 'رابط سياسة الخصوصية المعتمد', true,  'p1 initial confirmed legal url'),
  ('legal',  'terms_of_service_url',          '"https://meow-website.mgrbusiness50.workers.dev/terms"'::jsonb,   'string', 'رابط الشروط والأحكام المعتمد', true,  'p1 initial confirmed legal url'),
  ('global', 'support_email_recipient',       '"mgrbusiness50@gmail.com"'::jsonb,                                'string', 'بريد استلام البلاغات ورسائل الدعم (خاص بالخادم فقط)', false, 'p1 initial confirmed support email'),
  ('global', 'default_locale',                '"ar"'::jsonb,                                                     'string', 'اللغة الافتراضية للتطبيق', true,  'p1 initial seed'),
  ('global', 'default_listing_sort_unfiltered','"oldest_first"'::jsonb,                                          'string', 'الترتيب الافتراضي لإعلانات التزاوج والتبني عند عدم وجود فلتر', true, 'p1 confirmed sorting rule'),
  ('global', 'deleted_user_display_name',     '"مستخدم غير متاح"'::jsonb,                                        'string', 'الهوية المحايدة المعروضة لرسائل المستخدمين المحذوفين', true, 'p1 confirmed deletion rule'),
  ('ota',    'current_app_version',           '"1.2.2"'::jsonb,                                                  'string', 'إصدار التطبيق الحالي المرجعي (package.json)', true, 'p1 initial seed'),
  ('ota',    'min_native_version',            '"1.2.0"'::jsonb,                                                  'string', 'الحد الأدنى لإصدار التطبيق الأصلي الداعم للتحديثات', true, 'p1 initial seed'),
  ('ota',    'ota_channel',                   '"production"'::jsonb,                                             'string', 'قناة تحديثات OTA الافتراضية', true, 'p1 initial seed')
ON CONFLICT (namespace, key) DO UPDATE SET
  value = EXCLUDED.value,
  value_type = EXCLUDED.value_type,
  description = EXCLUDED.description,
  is_public = EXCLUDED.is_public,
  change_reason = EXCLUDED.change_reason
WHERE
  public.app_config_entries.value IS DISTINCT FROM EXCLUDED.value
  OR public.app_config_entries.value_type IS DISTINCT FROM EXCLUDED.value_type
  OR public.app_config_entries.description IS DISTINCT FROM EXCLUDED.description
  OR public.app_config_entries.is_public IS DISTINCT FROM EXCLUDED.is_public;

-- ----------------------------------------------------------------------------
-- 5. Pet Species
-- ----------------------------------------------------------------------------
INSERT INTO public.pet_species (code, label_ar, label_en, sort_order, is_active)
VALUES
  ('cat', 'قطة', 'Cat', 10, true),
  ('dog', 'كلب', 'Dog', 20, true)
ON CONFLICT (code) DO UPDATE SET
  label_ar = EXCLUDED.label_ar,
  label_en = EXCLUDED.label_en,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active
WHERE
  public.pet_species.label_ar IS DISTINCT FROM EXCLUDED.label_ar
  OR public.pet_species.label_en IS DISTINCT FROM EXCLUDED.label_en
  OR public.pet_species.sort_order IS DISTINCT FROM EXCLUDED.sort_order
  OR public.pet_species.is_active IS DISTINCT FROM EXCLUDED.is_active;

-- ----------------------------------------------------------------------------
-- 6. Pet Breeds (CAT_BREEDS: 27, DOG_BREEDS: 26)
-- ----------------------------------------------------------------------------
INSERT INTO public.pet_breeds (species_id, code, label_ar, sort_order, is_active)
VALUES
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'baladi_egyptian_mau', 'بلدي (ماو مصري)', 10, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'persian_shirazi', 'شيرازي (فارسي)', 20, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'siamese', 'سيامي', 30, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'himalayan', 'هيمالايا', 40, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'scottish_fold', 'سكوتش فولد', 50, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'british_shorthair', 'بريطاني قصير الشعر', 60, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'ragdoll', 'راغدول', 70, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'maine_coon', 'مين كون', 80, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'bengal', 'بنغالي', 90, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'sphynx', 'سفينكس (الفرعوني)', 100, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'abyssinian', 'حبشي', 110, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'russian_blue', 'روسي أزرق', 120, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'turkish_angora', 'تركي أنغورا', 130, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'birman', 'بيرمان', 140, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'american_shorthair', 'أمريكي قصير الشعر', 150, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'norwegian_forest', 'نرويجي غابات', 160, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'cornish_rex', 'كورنيش ريكس', 170, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'devon_rex', 'ديفون ريكس', 180, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'bombay', 'بومباي', 190, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'somali', 'صومالي', 200, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'tonkinese', 'تونكينيز', 210, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'manx', 'مانكس', 220, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'siberian', 'سيبيري', 230, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'burmese', 'بورمي', 240, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'oriental_shorthair', 'شرقي قصير الشعر', 250, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'mixed_hybrid', 'هجين / مختلط', 260, true),
  ((SELECT id FROM public.pet_species WHERE code = 'cat'), 'other', 'سلالة أخرى', 270, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'baladi', 'بلدي', 10, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'german_shepherd', 'جيرمن شيبرد (الراعي الألماني)', 20, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'golden_retriever', 'غولدن ريتريفر', 30, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'labrador_retriever', 'لابرادور ريتريفر', 40, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'siberian_husky', 'هاسكي سيبيري', 50, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'rottweiler', 'روتوايلر', 60, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'pit_bull', 'بيت بول', 70, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'doberman', 'دوبرمان', 80, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'french_bulldog', 'بولدوغ فرنسي', 90, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'cane_corso', 'كان كورسو', 100, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'chihuahua', 'شيواوا', 110, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'belgian_malinois', 'مالينوا بلجيكي', 120, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'boxer', 'بوكسر', 130, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'shih_tzu', 'شيتزو', 140, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'yorkshire_terrier', 'يوركشاير ترير', 150, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'poodle', 'بودل', 160, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'dachshund', 'داشهوند', 170, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'beagle', 'بيغل', 180, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'samoyed', 'سامويد', 190, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'great_dane', 'جريت دان', 200, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'saint_bernard', 'سانت برنارد', 210, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'shar_pei', 'شار بي', 220, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'boston_terrier', 'بوسطن ترير', 230, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'akita', 'أكيتا', 240, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'mixed_hybrid', 'هجين / مختلط', 250, true),
  ((SELECT id FROM public.pet_species WHERE code = 'dog'), 'other', 'سلالة أخرى', 260, true)
ON CONFLICT (species_id, code) DO UPDATE SET
  label_ar = EXCLUDED.label_ar,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active
WHERE
  public.pet_breeds.label_ar IS DISTINCT FROM EXCLUDED.label_ar
  OR public.pet_breeds.sort_order IS DISTINCT FROM EXCLUDED.sort_order
  OR public.pet_breeds.is_active IS DISTINCT FROM EXCLUDED.is_active;

-- ----------------------------------------------------------------------------
-- 7. Pet Color Families (6 canonical families from src/state.ts getColorFamilies)
-- ----------------------------------------------------------------------------
INSERT INTO public.pet_colors (code, label_ar, label_en, match_keywords, sort_order, is_active)
VALUES
  ('white',   'أبيض / كريمي',   'White / Cream',   ARRAY['ابيض', 'ناصع', 'كريمي', 'بيج', 'سيلفر', 'اوف', 'white', 'cream']::text[],                     10, true),
  ('grey',    'رمادي / فضي',    'Grey / Silver',   ARRAY['رمادي', 'رصاصي', 'دخاني', 'فضي', 'بلو', 'ازرق', 'grey', 'gray', 'blue', 'silver']::text[],      20, true),
  ('orange',  'مشمشي / برتقالي','Orange / Ginger', ARRAY['مشمشي', 'برتقالي', 'ذهبي', 'اصفر', 'احمر', 'كاليكو', 'توربي', 'orange', 'golden', 'ginger']::text[], 30, true),
  ('brown',   'بني / عسلي',     'Brown / Honey',   ARRAY['بني', 'شيكولاته', 'كاكاو', 'قهوه', 'سيل', 'عسلي', 'تايغر', 'brown', 'chocolate', 'seal']::text[], 40, true),
  ('black',   'أسود / داكن',    'Black / Dark',    ARRAY['اسود', 'غامق', 'فحمي', 'توكسيدو', 'black']::text[],                                              50, true),
  ('pattern', 'مخطط / منقوش',   'Patterned / Tabby', ARRAY['مخطط', 'تابي', 'ملون', 'ثلاثي', 'بوينت', 'point', 'tabby']::text[],                            60, true)
ON CONFLICT (code) DO UPDATE SET
  label_ar = EXCLUDED.label_ar,
  label_en = EXCLUDED.label_en,
  match_keywords = EXCLUDED.match_keywords,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active
WHERE
  public.pet_colors.label_ar IS DISTINCT FROM EXCLUDED.label_ar
  OR public.pet_colors.label_en IS DISTINCT FROM EXCLUDED.label_en
  OR public.pet_colors.match_keywords IS DISTINCT FROM EXCLUDED.match_keywords
  OR public.pet_colors.sort_order IS DISTINCT FROM EXCLUDED.sort_order
  OR public.pet_colors.is_active IS DISTINCT FROM EXCLUDED.is_active;

-- ----------------------------------------------------------------------------
-- 8. Pet Personality Traits (18 items from OnboardingView.ts)
-- ----------------------------------------------------------------------------
INSERT INTO public.pet_personality_traits (code, label_ar, sort_order, is_active)
VALUES
  ('criminal', 'مجرم', 10, true),
  ('thief', 'حرامي', 20, true),
  ('beggar', 'شحات', 30, true),
  ('panhandler', 'متسول', 40, true),
  ('silly', 'عبيط', 50, true),
  ('chaotic_mind', 'تعبان في دماغه', 60, true),
  ('sly', 'لئيم / لئيمة', 70, true),
  ('smart', 'ذكي', 80, true),
  ('sleepy_coma', 'غيبوبة', 90, true),
  ('rebellious', 'متمرد', 100, true),
  ('crazy', 'مجنون', 110, true),
  ('calm', 'هادئ', 120, true),
  ('gentle', 'لطيف', 130, true),
  ('playful', 'مرح', 140, true),
  ('brave', 'شجاع', 150, true),
  ('loyal', 'مخلص', 160, true),
  ('active', 'نشيط', 170, true),
  ('social', 'اجتماعي', 180, true)
ON CONFLICT (code) DO UPDATE SET
  label_ar = EXCLUDED.label_ar,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active
WHERE
  public.pet_personality_traits.label_ar IS DISTINCT FROM EXCLUDED.label_ar
  OR public.pet_personality_traits.sort_order IS DISTINCT FROM EXCLUDED.sort_order
  OR public.pet_personality_traits.is_active IS DISTINCT FROM EXCLUDED.is_active;

-- ----------------------------------------------------------------------------
-- 9. Health & Vaccination Statuses
-- ----------------------------------------------------------------------------
INSERT INTO public.health_statuses (code, label_ar, compat_bonus, sort_order, is_active)
VALUES
  ('excellent',       'ممتازة',       5, 10, true),
  ('very_good',       'جيدة جدًا',    3, 20, true),
  ('under_follow_up', 'تحت المتابعة', 0, 30, true)
ON CONFLICT (code) DO UPDATE SET
  label_ar = EXCLUDED.label_ar,
  compat_bonus = EXCLUDED.compat_bonus,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active
WHERE
  public.health_statuses.label_ar IS DISTINCT FROM EXCLUDED.label_ar
  OR public.health_statuses.compat_bonus IS DISTINCT FROM EXCLUDED.compat_bonus
  OR public.health_statuses.sort_order IS DISTINCT FROM EXCLUDED.sort_order
  OR public.health_statuses.is_active IS DISTINCT FROM EXCLUDED.is_active;

INSERT INTO public.vaccination_statuses (code, label_ar, compat_bonus, pair_compat_bonus, sort_order, is_active)
VALUES
  ('fully_vaccinated',     'مُطعم بالكامل', 7, 10, 10, true),
  ('partially_vaccinated', 'مطعم جزئياً',   4, 4,  20, true),
  ('not_vaccinated',       'غير مُطعم',     0, 0,  30, true)
ON CONFLICT (code) DO UPDATE SET
  label_ar = EXCLUDED.label_ar,
  compat_bonus = EXCLUDED.compat_bonus,
  pair_compat_bonus = EXCLUDED.pair_compat_bonus,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active
WHERE
  public.vaccination_statuses.label_ar IS DISTINCT FROM EXCLUDED.label_ar
  OR public.vaccination_statuses.compat_bonus IS DISTINCT FROM EXCLUDED.compat_bonus
  OR public.vaccination_statuses.pair_compat_bonus IS DISTINCT FROM EXCLUDED.pair_compat_bonus
  OR public.vaccination_statuses.sort_order IS DISTINCT FROM EXCLUDED.sort_order
  OR public.vaccination_statuses.is_active IS DISTINCT FROM EXCLUDED.is_active;

-- ----------------------------------------------------------------------------
-- 10. Report Reasons (5 items from src/ui/components/BlockMenu.ts)
-- ----------------------------------------------------------------------------
INSERT INTO public.report_reasons (code, label_ar, applicable_targets, sort_order, is_active)
VALUES
  ('inappropriate_content', 'محتوى غير لائق أو مسيء',              ARRAY['pet', 'chat', 'request', 'content', 'user', 'message']::text[], 10, true),
  ('fraud_or_misleading',   'احتيال أو معلومات مضللة',             ARRAY['pet', 'chat', 'request', 'content', 'user']::text[],            20, true),
  ('unsafe_animal_care',    'إساءة معاملة أو عدم أمان للحيوان',    ARRAY['pet', 'content', 'user']::text[],                               30, true),
  ('spam_or_harassment',    'إزعاج أو رسائل متكررة',               ARRAY['pet', 'chat', 'request', 'content', 'user', 'message']::text[], 40, true),
  ('other',                 'سبب آخر',                             ARRAY['pet', 'chat', 'request', 'content', 'user', 'message']::text[], 50, true)
ON CONFLICT (code) DO UPDATE SET
  label_ar = EXCLUDED.label_ar,
  applicable_targets = EXCLUDED.applicable_targets,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active
WHERE
  public.report_reasons.label_ar IS DISTINCT FROM EXCLUDED.label_ar
  OR public.report_reasons.applicable_targets IS DISTINCT FROM EXCLUDED.applicable_targets
  OR public.report_reasons.sort_order IS DISTINCT FROM EXCLUDED.sort_order
  OR public.report_reasons.is_active IS DISTINCT FROM EXCLUDED.is_active;

-- ----------------------------------------------------------------------------
-- 11. Support Categories (5 items from src/ui/views/ContactView.ts)
-- ----------------------------------------------------------------------------
INSERT INTO public.support_categories (code, label_ar, sort_order, is_active)
VALUES
  ('technical',  'مشكلة تقنية',     10, true),
  ('general',    'استفسار عام',     20, true),
  ('report',     'بلاغ أو شكوى',    30, true),
  ('suggestion', 'اقتراح تحسين',    40, true),
  ('account',    'مشكلة في الحساب', 50, true)
ON CONFLICT (code) DO UPDATE SET
  label_ar = EXCLUDED.label_ar,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active
WHERE
  public.support_categories.label_ar IS DISTINCT FROM EXCLUDED.label_ar
  OR public.support_categories.sort_order IS DISTINCT FROM EXCLUDED.sort_order
  OR public.support_categories.is_active IS DISTINCT FROM EXCLUDED.is_active;

-- ----------------------------------------------------------------------------
-- 12. Egypt Geographic Hierarchy (518 nodes from src/data/egyptGeoData.ts)
--     Split into one INSERT per level so PostgreSQL MVCC makes parent rows visible
--     to child rows' BEFORE INSERT integrity trigger.
-- ----------------------------------------------------------------------------
-- 12.1 Level: country (1 rows)
INSERT INTO public.geo_locations (
  code, name_ar, level, parent_code, governorate_code, lat, lng, aliases, is_active, sort_order
)
VALUES
  ('eg', 'مصر', 'country', NULL, NULL, 26.8206, 30.8025, ARRAY['جمهورية مصر العربية', 'Egypt']::text[], true, 10)
ON CONFLICT (code) DO UPDATE SET
  name_ar = EXCLUDED.name_ar,
  level = EXCLUDED.level,
  parent_code = EXCLUDED.parent_code,
  governorate_code = EXCLUDED.governorate_code,
  lat = EXCLUDED.lat,
  lng = EXCLUDED.lng,
  aliases = EXCLUDED.aliases,
  is_active = EXCLUDED.is_active,
  sort_order = EXCLUDED.sort_order
WHERE
  public.geo_locations.name_ar IS DISTINCT FROM EXCLUDED.name_ar
  OR public.geo_locations.level IS DISTINCT FROM EXCLUDED.level
  OR public.geo_locations.parent_code IS DISTINCT FROM EXCLUDED.parent_code
  OR public.geo_locations.governorate_code IS DISTINCT FROM EXCLUDED.governorate_code
  OR public.geo_locations.lat IS DISTINCT FROM EXCLUDED.lat
  OR public.geo_locations.lng IS DISTINCT FROM EXCLUDED.lng
  OR public.geo_locations.aliases IS DISTINCT FROM EXCLUDED.aliases
  OR public.geo_locations.is_active IS DISTINCT FROM EXCLUDED.is_active
  OR public.geo_locations.sort_order IS DISTINCT FROM EXCLUDED.sort_order;

-- 12.2 Level: governorate (27 rows)
INSERT INTO public.geo_locations (
  code, name_ar, level, parent_code, governorate_code, lat, lng, aliases, is_active, sort_order
)
VALUES
  ('gov_cairo', 'القاهرة', 'governorate', 'eg', 'gov_cairo', 30.0444, 31.2357, ARRAY['محافظة القاهرة', 'Cairo']::text[], true, 20),
  ('gov_giza', 'الجيزة', 'governorate', 'eg', 'gov_giza', 30.0131, 31.2089, ARRAY['محافظة الجيزة', 'Giza']::text[], true, 30),
  ('gov_alex', 'الإسكندرية', 'governorate', 'eg', 'gov_alex', 31.2001, 29.9187, ARRAY['محافظة الإسكندرية', 'Alexandria']::text[], true, 40),
  ('gov_qalyubia', 'القليوبية', 'governorate', 'eg', 'gov_qalyubia', 30.465, 31.184, ARRAY['محافظة القليوبية', 'Qalyubia']::text[], true, 50),
  ('gov_dakahlia', 'الدقهلية', 'governorate', 'eg', 'gov_dakahlia', 31.0409, 31.3785, ARRAY['محافظة الدقهلية', 'Dakahlia']::text[], true, 60),
  ('gov_sharqia', 'الشرقية', 'governorate', 'eg', 'gov_sharqia', 30.5877, 31.502, ARRAY['محافظة الشرقية', 'Sharqia']::text[], true, 70),
  ('gov_gharbia', 'الغربية', 'governorate', 'eg', 'gov_gharbia', 30.7865, 31.0004, ARRAY['محافظة الغربية', 'Gharbia']::text[], true, 80),
  ('gov_monufia', 'المنوفية', 'governorate', 'eg', 'gov_monufia', 30.5586, 31.012, ARRAY['محافظة المنوفية', 'Monufia']::text[], true, 90),
  ('gov_beheira', 'البحيرة', 'governorate', 'eg', 'gov_beheira', 31.036, 30.468, ARRAY['محافظة البحيرة', 'Beheira']::text[], true, 100),
  ('gov_kafr', 'كفر الشيخ', 'governorate', 'eg', 'gov_kafr', 31.1107, 30.9388, ARRAY['محافظة كفر الشيخ', 'Kafr El Sheikh']::text[], true, 110),
  ('gov_damietta', 'دمياط', 'governorate', 'eg', 'gov_damietta', 31.4175, 31.8144, ARRAY['محافظة دمياط', 'Damietta']::text[], true, 120),
  ('gov_portsaid', 'بورسعيد', 'governorate', 'eg', 'gov_portsaid', 31.2653, 32.3019, ARRAY['محافظة بورسعيد', 'Port Said']::text[], true, 130),
  ('gov_ismailia', 'الإسماعيلية', 'governorate', 'eg', 'gov_ismailia', 30.5965, 32.2715, ARRAY['محافظة الإسماعيلية', 'Ismailia']::text[], true, 140),
  ('gov_suez', 'السويس', 'governorate', 'eg', 'gov_suez', 29.9668, 32.5498, ARRAY['محافظة السويس', 'Suez']::text[], true, 150),
  ('gov_fayoum', 'الفيوم', 'governorate', 'eg', 'gov_fayoum', 29.3084, 30.8428, ARRAY['محافظة الفيوم', 'Fayoum']::text[], true, 160),
  ('gov_benisuef', 'بني سويف', 'governorate', 'eg', 'gov_benisuef', 29.0661, 31.0994, ARRAY['محافظة بني سويف', 'Beni Suef']::text[], true, 170),
  ('gov_minya', 'المنيا', 'governorate', 'eg', 'gov_minya', 28.1099, 30.7503, ARRAY['محافظة المنيا', 'Minya']::text[], true, 180),
  ('gov_assiut', 'أسيوط', 'governorate', 'eg', 'gov_assiut', 27.1783, 31.1859, ARRAY['محافظة أسيوط', 'Assiut']::text[], true, 190),
  ('gov_sohag', 'سوهاج', 'governorate', 'eg', 'gov_sohag', 26.559, 31.6957, ARRAY['محافظة سوهاج', 'Sohag']::text[], true, 200),
  ('gov_qena', 'قنا', 'governorate', 'eg', 'gov_qena', 26.1551, 32.716, ARRAY['محافظة قنا', 'Qena']::text[], true, 210),
  ('gov_luxor', 'الأقصر', 'governorate', 'eg', 'gov_luxor', 25.6872, 32.6396, ARRAY['محافظة الأقصر', 'Luxor']::text[], true, 220),
  ('gov_aswan', 'أسوان', 'governorate', 'eg', 'gov_aswan', 24.0889, 32.8998, ARRAY['محافظة أسوان', 'Aswan']::text[], true, 230),
  ('gov_redsea', 'البحر الأحمر', 'governorate', 'eg', 'gov_redsea', 27.2579, 33.8116, ARRAY['محافظة البحر الأحمر', 'Red Sea']::text[], true, 240),
  ('gov_newvalley', 'الوادي الجديد', 'governorate', 'eg', 'gov_newvalley', 25.439, 30.5586, ARRAY['محافظة الوادي الجديد', 'New Valley']::text[], true, 250),
  ('gov_matrouh', 'مطروح', 'governorate', 'eg', 'gov_matrouh', 31.3543, 27.2373, ARRAY['محافظة مطروح', 'Matrouh']::text[], true, 260),
  ('gov_northsinai', 'شمال سيناء', 'governorate', 'eg', 'gov_northsinai', 31.1321, 33.8033, ARRAY['محافظة شمال سيناء', 'North Sinai']::text[], true, 270),
  ('gov_southsinai', 'جنوب سيناء', 'governorate', 'eg', 'gov_southsinai', 27.9158, 34.3299, ARRAY['محافظة جنوب سيناء', 'South Sinai']::text[], true, 280)
ON CONFLICT (code) DO UPDATE SET
  name_ar = EXCLUDED.name_ar,
  level = EXCLUDED.level,
  parent_code = EXCLUDED.parent_code,
  governorate_code = EXCLUDED.governorate_code,
  lat = EXCLUDED.lat,
  lng = EXCLUDED.lng,
  aliases = EXCLUDED.aliases,
  is_active = EXCLUDED.is_active,
  sort_order = EXCLUDED.sort_order
WHERE
  public.geo_locations.name_ar IS DISTINCT FROM EXCLUDED.name_ar
  OR public.geo_locations.level IS DISTINCT FROM EXCLUDED.level
  OR public.geo_locations.parent_code IS DISTINCT FROM EXCLUDED.parent_code
  OR public.geo_locations.governorate_code IS DISTINCT FROM EXCLUDED.governorate_code
  OR public.geo_locations.lat IS DISTINCT FROM EXCLUDED.lat
  OR public.geo_locations.lng IS DISTINCT FROM EXCLUDED.lng
  OR public.geo_locations.aliases IS DISTINCT FROM EXCLUDED.aliases
  OR public.geo_locations.is_active IS DISTINCT FROM EXCLUDED.is_active
  OR public.geo_locations.sort_order IS DISTINCT FROM EXCLUDED.sort_order;

-- 12.3 Level: markaz (87 rows)
INSERT INTO public.geo_locations (
  code, name_ar, level, parent_code, governorate_code, lat, lng, aliases, is_active, sort_order
)
VALUES
  ('mkz_cairo_heliopolis', 'قسم مصر الجديدة', 'markaz', 'gov_cairo', 'gov_cairo', 30.091, 31.329, ARRAY[]::text[], true, 290),
  ('mkz_cairo_nozha', 'قسم النزهة', 'markaz', 'gov_cairo', 'gov_cairo', 30.114, 31.375, ARRAY[]::text[], true, 300),
  ('mkz_cairo_nasr_city', 'قسم مدينة نصر', 'markaz', 'gov_cairo', 'gov_cairo', 30.056, 31.339, ARRAY[]::text[], true, 310),
  ('mkz_cairo_new_cairo', 'قسم القاهرة الجديدة', 'markaz', 'gov_cairo', 'gov_cairo', 30.007, 31.491, ARRAY[]::text[], true, 320),
  ('mkz_cairo_shorouk_badr', 'قسم الشروق وبدر', 'markaz', 'gov_cairo', 'gov_cairo', 30.125, 31.629, ARRAY[]::text[], true, 330),
  ('mkz_cairo_maadi', 'قسم المعادي', 'markaz', 'gov_cairo', 'gov_cairo', 29.96, 31.258, ARRAY[]::text[], true, 340),
  ('mkz_cairo_basatin_dar', 'قسم البساتين ودار السلام', 'markaz', 'gov_cairo', 'gov_cairo', 29.985, 31.266, ARRAY[]::text[], true, 350),
  ('mkz_cairo_mokattam', 'قسم المقطم والخليفة', 'markaz', 'gov_cairo', 'gov_cairo', 30.011, 31.298, ARRAY[]::text[], true, 360),
  ('mkz_cairo_west', 'أقسام وسط القاهرة والزمالك', 'markaz', 'gov_cairo', 'gov_cairo', 30.048, 31.233, ARRAY[]::text[], true, 370),
  ('mkz_cairo_north', 'أقسام شمال القاهرة وشبرا', 'markaz', 'gov_cairo', 'gov_cairo', 30.088, 31.251, ARRAY[]::text[], true, 380),
  ('mkz_cairo_east_old', 'أقسام شرق القاهرة والسلام والمرج', 'markaz', 'gov_cairo', 'gov_cairo', 30.137, 31.335, ARRAY[]::text[], true, 390),
  ('mkz_cairo_helwan', 'أقسام حلوان ومايو والتبين', 'markaz', 'gov_cairo', 'gov_cairo', 29.849, 31.334, ARRAY[]::text[], true, 400),
  ('mkz_giza_dokki_agouza', 'قسم الدقي والعجوزة', 'markaz', 'gov_giza', 'gov_giza', 30.044, 31.207, ARRAY[]::text[], true, 410),
  ('mkz_giza_omraniya_talbiya', 'قسم العمرانية والطالبية', 'markaz', 'gov_giza', 'gov_giza', 30.001, 31.195, ARRAY[]::text[], true, 420),
  ('mkz_giza_haram_bulaq', 'قسم الهرم وبولاق الدكرور', 'markaz', 'gov_giza', 'gov_giza', 29.986, 31.148, ARRAY[]::text[], true, 430),
  ('mkz_giza_imbaba_warraq', 'قسم إمبابة والوراق', 'markaz', 'gov_giza', 'gov_giza', 30.075, 31.208, ARRAY[]::text[], true, 440),
  ('mkz_giza_october', 'أقسام 6 أكتوبر والشيخ زايد', 'markaz', 'gov_giza', 'gov_giza', 29.961, 30.928, ARRAY[]::text[], true, 450),
  ('mkz_giza_kardasa_awsim', 'مركز كرداسة وأوسيم ومنشأة القناطر', 'markaz', 'gov_giza', 'gov_giza', 30.088, 31.115, ARRAY[]::text[], true, 460),
  ('mkz_giza_abu_nomros_hawamdiya', 'مركز أبو النمرس والحوامدية', 'markaz', 'gov_giza', 'gov_giza', 29.932, 31.239, ARRAY[]::text[], true, 470),
  ('mkz_giza_badrashin_ayat', 'مركز البدرشين والعياط', 'markaz', 'gov_giza', 'gov_giza', 29.85, 31.269, ARRAY[]::text[], true, 480),
  ('mkz_giza_saff_atfih_wahat', 'مركز الصف وأطفيح والواحات البحرية', 'markaz', 'gov_giza', 'gov_giza', 29.566, 31.281, ARRAY[]::text[], true, 490),
  ('mkz_alex_sidi_gaber', 'قسم سيدي جابر', 'markaz', 'gov_alex', 'gov_alex', 31.219, 29.946, ARRAY[]::text[], true, 500),
  ('mkz_alex_raml', 'قسم أول وثان الرمل', 'markaz', 'gov_alex', 'gov_alex', 31.241, 29.974, ARRAY[]::text[], true, 510),
  ('mkz_alex_montaza', 'قسم أول وثان المنتزه', 'markaz', 'gov_alex', 'gov_alex', 31.269, 30.008, ARRAY[]::text[], true, 520),
  ('mkz_alex_center', 'أقسام وسط الإسكندرية (باب شرق ومحرم بك والعطارين والمنشية)', 'markaz', 'gov_alex', 'gov_alex', 31.201, 29.908, ARRAY[]::text[], true, 530),
  ('mkz_alex_west', 'قسم الدخيلة والعامرية وبرج العرب', 'markaz', 'gov_alex', 'gov_alex', 31.077, 29.749, ARRAY[]::text[], true, 540),
  ('mkz_qalyubia_banha', 'مركز وقسم بنها', 'markaz', 'gov_qalyubia', 'gov_qalyubia', 30.465, 31.184, ARRAY[]::text[], true, 550),
  ('mkz_qalyubia_shubra', 'قسم أول وثان شبرا الخيمة والخصوص', 'markaz', 'gov_qalyubia', 'gov_qalyubia', 30.128, 31.242, ARRAY[]::text[], true, 560),
  ('mkz_qalyubia_obour_khanka', 'قسم العبور ومركز الخانكة وشبين القناطر', 'markaz', 'gov_qalyubia', 'gov_qalyubia', 30.228, 31.479, ARRAY[]::text[], true, 570),
  ('mkz_qalyubia_qalyub_toukh', 'مركز قليوب والقناطر وطوخ وكفر شكر', 'markaz', 'gov_qalyubia', 'gov_qalyubia', 30.179, 31.206, ARRAY[]::text[], true, 580),
  ('mkz_dakahlia_mansoura', 'مركز وقسم المنصورة', 'markaz', 'gov_dakahlia', 'gov_dakahlia', 31.0409, 31.3785, ARRAY[]::text[], true, 590),
  ('mkz_dakahlia_north', 'مركز بلقاس وشربين وجمصة والمنصورة الجديدة', 'markaz', 'gov_dakahlia', 'gov_dakahlia', 31.213, 31.361, ARRAY[]::text[], true, 600),
  ('mkz_dakahlia_south', 'مركز ميت غمر والسنبلاوين وأجا', 'markaz', 'gov_dakahlia', 'gov_dakahlia', 30.715, 31.259, ARRAY[]::text[], true, 610),
  ('mkz_dakahlia_east', 'مركز دكرنس ومنية النصر والمنزلة والمطرية', 'markaz', 'gov_dakahlia', 'gov_dakahlia', 31.089, 31.594, ARRAY[]::text[], true, 620),
  ('mkz_sharqia_zagazig', 'مركز وقسم الزقازيق والقنايات', 'markaz', 'gov_sharqia', 'gov_sharqia', 30.5877, 31.502, ARRAY[]::text[], true, 630),
  ('mkz_sharqia_ramadan_belbeis', 'قسم العاشر من رمضان ومركز بلبيس ومشتول السوق', 'markaz', 'gov_sharqia', 'gov_sharqia', 30.296, 31.741, ARRAY[]::text[], true, 640),
  ('mkz_sharqia_minya_hehya', 'مركز منيا القمح وههيا وديرب نجم والإبراهيمية', 'markaz', 'gov_sharqia', 'gov_sharqia', 30.514, 31.348, ARRAY[]::text[], true, 650),
  ('mkz_sharqia_faqous_north', 'مركز فاقوس وأبو حماد وأبو كبير والحسينية وكفر صقر', 'markaz', 'gov_sharqia', 'gov_sharqia', 30.728, 31.797, ARRAY[]::text[], true, 660),
  ('mkz_gharbia_tanta', 'مركز وقسم طنطا', 'markaz', 'gov_gharbia', 'gov_gharbia', 30.7865, 31.0004, ARRAY[]::text[], true, 670),
  ('mkz_gharbia_mahalla', 'مركز وقسم المحلة الكبرى وسمنود', 'markaz', 'gov_gharbia', 'gov_gharbia', 30.9706, 31.1669, ARRAY[]::text[], true, 680),
  ('mkz_gharbia_zefta_santa', 'مركز زفتى والسنطة', 'markaz', 'gov_gharbia', 'gov_gharbia', 30.713, 31.241, ARRAY[]::text[], true, 690),
  ('mkz_gharbia_kafrzayat_basyoun', 'مركز كفر الزيات وبسيون وقطور', 'markaz', 'gov_gharbia', 'gov_gharbia', 30.824, 30.816, ARRAY[]::text[], true, 700),
  ('mkz_monufia_shibin', 'مركز وقسم شبين الكوم وبركة السبع وتلا والشهداء', 'markaz', 'gov_monufia', 'gov_monufia', 30.5586, 31.012, ARRAY[]::text[], true, 710),
  ('mkz_monufia_menouf_ashmoun', 'مركز منوف وأشمون والباجور وقويسنا وسرس الليان', 'markaz', 'gov_monufia', 'gov_monufia', 30.466, 30.931, ARRAY[]::text[], true, 720),
  ('mkz_monufia_sadat', 'قسم ومركز السادات', 'markaz', 'gov_monufia', 'gov_monufia', 30.381, 30.526, ARRAY[]::text[], true, 730),
  ('mkz_beheira_damanhour', 'مركز وقسم دمنهور وأبو حمص وإيتاي البارود', 'markaz', 'gov_beheira', 'gov_beheira', 31.036, 30.468, ARRAY[]::text[], true, 740),
  ('mkz_beheira_kafr_dawar', 'مركز وقسم كفر الدوار ورشيد وإدكو', 'markaz', 'gov_beheira', 'gov_beheira', 31.132, 30.129, ARRAY[]::text[], true, 750),
  ('mkz_beheira_desert_west', 'مركز كوم حمادة وبدر والنوبارية ووادي النطرون والدلنجات', 'markaz', 'gov_beheira', 'gov_beheira', 30.761, 30.697, ARRAY[]::text[], true, 760),
  ('mkz_kafr_center', 'مركز وقسم كفر الشيخ والرياض وقلين وسيدي سالم', 'markaz', 'gov_kafr', 'gov_kafr', 31.1107, 30.9388, ARRAY[]::text[], true, 770),
  ('mkz_kafr_west', 'مركز دسوق وفوة ومطوبس', 'markaz', 'gov_kafr', 'gov_kafr', 31.132, 30.648, ARRAY[]::text[], true, 780),
  ('mkz_kafr_east', 'مركز بيلا والحامول والبرلس (بلطيم)', 'markaz', 'gov_kafr', 'gov_kafr', 31.175, 31.221, ARRAY[]::text[], true, 790),
  ('mkz_damietta_center', 'مركز وقسم دمياط ورأس البر ودمياط الجديدة', 'markaz', 'gov_damietta', 'gov_damietta', 31.4175, 31.8144, ARRAY[]::text[], true, 800),
  ('mkz_damietta_south', 'مركز فارسكور والزرقا وكفر سعد وكفر البطيخ', 'markaz', 'gov_damietta', 'gov_damietta', 31.329, 31.716, ARRAY[]::text[], true, 810),
  ('mkz_portsaid_city', 'أقسام بورسعيد (الشرق والمناخ والعرب والزهور والضواحي)', 'markaz', 'gov_portsaid', 'gov_portsaid', 31.2653, 32.3019, ARRAY[]::text[], true, 820),
  ('mkz_portsaid_portfouad', 'قسم مدينة بورفؤاد', 'markaz', 'gov_portsaid', 'gov_portsaid', 31.247, 32.317, ARRAY[]::text[], true, 830),
  ('mkz_ismailia_center', 'أقسام ومركز الإسماعيلية وأبو صوير', 'markaz', 'gov_ismailia', 'gov_ismailia', 30.5965, 32.2715, ARRAY[]::text[], true, 840),
  ('mkz_ismailia_fayed_qantara', 'مركز فايد والقنطرة شرق والقنطرة غرب', 'markaz', 'gov_ismailia', 'gov_ismailia', 30.326, 32.301, ARRAY[]::text[], true, 850),
  ('mkz_suez_city', 'أقسام السويس (السويس والأربعين وفيصل وعتاقة والجناين)', 'markaz', 'gov_suez', 'gov_suez', 29.9668, 32.5498, ARRAY[]::text[], true, 860),
  ('mkz_fayoum_center', 'مركز وقسم الفيوم وسنورس وطامية', 'markaz', 'gov_fayoum', 'gov_fayoum', 29.3084, 30.8428, ARRAY[]::text[], true, 870),
  ('mkz_fayoum_west', 'مركز إطسا وأبشواي ويوسف الصديق', 'markaz', 'gov_fayoum', 'gov_fayoum', 29.238, 30.791, ARRAY[]::text[], true, 880),
  ('mkz_benisuef_center', 'مركز وقسم بني سويف وناصر والواسطى', 'markaz', 'gov_benisuef', 'gov_benisuef', 29.0661, 31.0994, ARRAY[]::text[], true, 890),
  ('mkz_benisuef_south', 'مركز إهناسيا وببا والفشن وسمسطا', 'markaz', 'gov_benisuef', 'gov_benisuef', 28.918, 30.985, ARRAY[]::text[], true, 900),
  ('mkz_minya_center', 'مركز وقسم المنيا وسمالوط وأبو قرقاص', 'markaz', 'gov_minya', 'gov_minya', 28.1099, 30.7503, ARRAY[]::text[], true, 910),
  ('mkz_minya_north', 'مركز مغاغة وبني مزار ومطاي والعدوة', 'markaz', 'gov_minya', 'gov_minya', 28.649, 30.841, ARRAY[]::text[], true, 920),
  ('mkz_minya_south', 'مركز ملوي ودير مواس', 'markaz', 'gov_minya', 'gov_minya', 27.731, 30.842, ARRAY[]::text[], true, 930),
  ('mkz_assiut_center', 'مركز وقسم أسيوط وأبنوب والفتح', 'markaz', 'gov_assiut', 'gov_assiut', 27.1783, 31.1859, ARRAY[]::text[], true, 940),
  ('mkz_assiut_north', 'مركز ديروط والقوصية ومنفلوط', 'markaz', 'gov_assiut', 'gov_assiut', 27.556, 30.807, ARRAY[]::text[], true, 950),
  ('mkz_assiut_south', 'مركز أبو تيج وصدفا والغنايم وساحل سليم والبداري', 'markaz', 'gov_assiut', 'gov_assiut', 27.044, 31.318, ARRAY[]::text[], true, 960),
  ('mkz_sohag_center', 'مركز وقسم سوهاج وأخميم وساقلتة والمراغة والمنشأة', 'markaz', 'gov_sohag', 'gov_sohag', 26.559, 31.6957, ARRAY[]::text[], true, 970),
  ('mkz_sohag_north', 'مركز طهطا وطما وجهينة', 'markaz', 'gov_sohag', 'gov_sohag', 26.769, 31.502, ARRAY[]::text[], true, 980),
  ('mkz_sohag_south', 'مركز جرجا والبلينا ودار السلام والعسيرات', 'markaz', 'gov_sohag', 'gov_sohag', 26.338, 31.891, ARRAY[]::text[], true, 990),
  ('mkz_qena_center', 'مركز وقسم قنا وقوص وقفط ونقادة', 'markaz', 'gov_qena', 'gov_qena', 26.1551, 32.716, ARRAY[]::text[], true, 1000),
  ('mkz_qena_north', 'مركز نجع حمادي ودشنا وأبو تشت وفرشوط والوقف', 'markaz', 'gov_qena', 'gov_qena', 26.049, 32.241, ARRAY[]::text[], true, 1010),
  ('mkz_luxor_center', 'قسم ومركز الأقصر وطيبة والبياضية والزينية والقرنة', 'markaz', 'gov_luxor', 'gov_luxor', 25.6872, 32.6396, ARRAY[]::text[], true, 1020),
  ('mkz_luxor_south', 'مركز أرمنت وإسنا', 'markaz', 'gov_luxor', 'gov_luxor', 25.293, 32.554, ARRAY[]::text[], true, 1030),
  ('mkz_aswan_center', 'مركز وقسم أسوان ودراو وأبو سمبل', 'markaz', 'gov_aswan', 'gov_aswan', 24.0889, 32.8998, ARRAY[]::text[], true, 1040),
  ('mkz_aswan_north', 'مركز كوم أمبو وإدفو ونصر النوبة', 'markaz', 'gov_aswan', 'gov_aswan', 24.476, 32.946, ARRAY[]::text[], true, 1050),
  ('mkz_redsea_hurghada', 'قسم أول وثان الغردقة ورأس غارب', 'markaz', 'gov_redsea', 'gov_redsea', 27.2579, 33.8116, ARRAY[]::text[], true, 1060),
  ('mkz_redsea_south', 'قسم سفاجا والقصير ومرسى علم والشلاتين وحلايب', 'markaz', 'gov_redsea', 'gov_redsea', 26.749, 33.936, ARRAY[]::text[], true, 1070),
  ('mkz_newvalley_kharga', 'مركز الخارجة وباريس', 'markaz', 'gov_newvalley', 'gov_newvalley', 25.439, 30.5586, ARRAY[]::text[], true, 1080),
  ('mkz_newvalley_dakhla', 'مركز الداخلة والفرافرة وبلاط', 'markaz', 'gov_newvalley', 'gov_newvalley', 25.495, 28.983, ARRAY[]::text[], true, 1090),
  ('mkz_matrouh_marsa', 'مركز وقسم مرسى مطروح والنجيلة وبراني والسلوم', 'markaz', 'gov_matrouh', 'gov_matrouh', 31.3543, 27.2373, ARRAY[]::text[], true, 1100),
  ('mkz_matrouh_alamein_east', 'قسم العلمين ومركز الحمام والضبعة وواحة سيوة', 'markaz', 'gov_matrouh', 'gov_matrouh', 30.835, 28.955, ARRAY[]::text[], true, 1110),
  ('mkz_northsinai_arish', 'أقسام العريش والشيخ زويد ورفح', 'markaz', 'gov_northsinai', 'gov_northsinai', 31.1321, 33.8033, ARRAY[]::text[], true, 1120),
  ('mkz_northsinai_west', 'مركز بئر العبد والحسنة ونخل', 'markaz', 'gov_northsinai', 'gov_northsinai', 31.019, 33.012, ARRAY[]::text[], true, 1130),
  ('mkz_southsinai_sharm', 'قسم شرم الشيخ ودهب ونويبع وطابا', 'markaz', 'gov_southsinai', 'gov_southsinai', 27.9158, 34.3299, ARRAY[]::text[], true, 1140),
  ('mkz_southsinai_tor', 'قسم طور سيناء ورأس سدر وأبو رديس وأبو زنيمة وسانت كاترين', 'markaz', 'gov_southsinai', 'gov_southsinai', 28.241, 33.622, ARRAY[]::text[], true, 1150)
ON CONFLICT (code) DO UPDATE SET
  name_ar = EXCLUDED.name_ar,
  level = EXCLUDED.level,
  parent_code = EXCLUDED.parent_code,
  governorate_code = EXCLUDED.governorate_code,
  lat = EXCLUDED.lat,
  lng = EXCLUDED.lng,
  aliases = EXCLUDED.aliases,
  is_active = EXCLUDED.is_active,
  sort_order = EXCLUDED.sort_order
WHERE
  public.geo_locations.name_ar IS DISTINCT FROM EXCLUDED.name_ar
  OR public.geo_locations.level IS DISTINCT FROM EXCLUDED.level
  OR public.geo_locations.parent_code IS DISTINCT FROM EXCLUDED.parent_code
  OR public.geo_locations.governorate_code IS DISTINCT FROM EXCLUDED.governorate_code
  OR public.geo_locations.lat IS DISTINCT FROM EXCLUDED.lat
  OR public.geo_locations.lng IS DISTINCT FROM EXCLUDED.lng
  OR public.geo_locations.aliases IS DISTINCT FROM EXCLUDED.aliases
  OR public.geo_locations.is_active IS DISTINCT FROM EXCLUDED.is_active
  OR public.geo_locations.sort_order IS DISTINCT FROM EXCLUDED.sort_order;

-- 12.4 Level: city (213 rows)
INSERT INTO public.geo_locations (
  code, name_ar, level, parent_code, governorate_code, lat, lng, aliases, is_active, sort_order
)
VALUES
  ('cty_cairo_heliopolis', 'مصر الجديدة', 'city', 'mkz_cairo_heliopolis', 'gov_cairo', 30.091, 31.329, ARRAY[]::text[], true, 1160),
  ('cty_cairo_nozha', 'النزهة', 'city', 'mkz_cairo_nozha', 'gov_cairo', 30.114, 31.365, ARRAY[]::text[], true, 1170),
  ('cty_cairo_nasr_1', 'مدينة نصر', 'city', 'mkz_cairo_nasr_city', 'gov_cairo', 30.056, 31.339, ARRAY[]::text[], true, 1180),
  ('cty_cairo_tagamoa_5', 'التجمع الخامس', 'city', 'mkz_cairo_new_cairo', 'gov_cairo', 30.007, 31.434, ARRAY[]::text[], true, 1190),
  ('cty_cairo_tagamoa_1', 'التجمع الأول', 'city', 'mkz_cairo_new_cairo', 'gov_cairo', 30.056, 31.448, ARRAY[]::text[], true, 1200),
  ('cty_cairo_madinaty', 'مدينتي', 'city', 'mkz_cairo_new_cairo', 'gov_cairo', 30.089, 31.643, ARRAY[]::text[], true, 1210),
  ('cty_cairo_tagamoa_3', 'التجمع الثالث', 'city', 'mkz_cairo_new_cairo', 'gov_cairo', 29.989, 31.436, ARRAY[]::text[], true, 1220),
  ('cty_cairo_shorouk', 'الشروق', 'city', 'mkz_cairo_shorouk_badr', 'gov_cairo', 30.125, 31.629, ARRAY[]::text[], true, 1230),
  ('cty_cairo_badr', 'مدينة بدر', 'city', 'mkz_cairo_shorouk_badr', 'gov_cairo', 30.136, 31.716, ARRAY[]::text[], true, 1240),
  ('cty_cairo_new_admin', 'العاصمة الإدارية الجديدة', 'city', 'mkz_cairo_shorouk_badr', 'gov_cairo', 30.008, 31.741, ARRAY[]::text[], true, 1250),
  ('cty_cairo_hadayek_asima', 'حدائق العاصمة', 'city', 'mkz_cairo_shorouk_badr', 'gov_cairo', 30.119, 31.792, ARRAY[]::text[], true, 1260),
  ('cty_cairo_maadi', 'المعادي', 'city', 'mkz_cairo_maadi', 'gov_cairo', 29.96, 31.258, ARRAY[]::text[], true, 1270),
  ('cty_cairo_tora', 'طرة', 'city', 'mkz_cairo_maadi', 'gov_cairo', 29.936, 31.284, ARRAY[]::text[], true, 1280),
  ('cty_cairo_basatin', 'البساتين', 'city', 'mkz_cairo_basatin_dar', 'gov_cairo', 29.992, 31.274, ARRAY[]::text[], true, 1290),
  ('cty_cairo_dar_salam', 'دار السلام', 'city', 'mkz_cairo_basatin_dar', 'gov_cairo', 29.984, 31.242, ARRAY[]::text[], true, 1300),
  ('cty_cairo_mokattam', 'المقطم', 'city', 'mkz_cairo_mokattam', 'gov_cairo', 30.011, 31.308, ARRAY[]::text[], true, 1310),
  ('cty_cairo_khalifa', 'الخليفة', 'city', 'mkz_cairo_mokattam', 'gov_cairo', 30.023, 31.264, ARRAY[]::text[], true, 1320),
  ('cty_cairo_zamalek', 'الزمالك', 'city', 'mkz_cairo_west', 'gov_cairo', 30.061, 31.219, ARRAY[]::text[], true, 1330),
  ('cty_cairo_qasr_elnil', 'قصر النيل (جاردن سيتي ووسط البلد)', 'city', 'mkz_cairo_west', 'gov_cairo', 30.039, 31.231, ARRAY[]::text[], true, 1340),
  ('cty_cairo_abdeen', 'عابدين', 'city', 'mkz_cairo_west', 'gov_cairo', 30.042, 31.247, ARRAY[]::text[], true, 1350),
  ('cty_cairo_boulaq', 'بولاق أبو العلا', 'city', 'mkz_cairo_west', 'gov_cairo', 30.056, 31.232, ARRAY[]::text[], true, 1360),
  ('cty_cairo_mosky', 'الموسكي وباب الشعرية', 'city', 'mkz_cairo_west', 'gov_cairo', 30.052, 31.254, ARRAY[]::text[], true, 1370),
  ('cty_cairo_sayeda_zeinab', 'السيدة زينب', 'city', 'mkz_cairo_west', 'gov_cairo', 30.031, 31.241, ARRAY[]::text[], true, 1380),
  ('cty_cairo_masr_qadima', 'مصر القديمة (المنيل)', 'city', 'mkz_cairo_west', 'gov_cairo', 30.018, 31.227, ARRAY[]::text[], true, 1390),
  ('cty_cairo_shubra', 'شبرا', 'city', 'mkz_cairo_north', 'gov_cairo', 30.077, 31.245, ARRAY[]::text[], true, 1400),
  ('cty_cairo_rod_farag', 'روض الفرج', 'city', 'mkz_cairo_north', 'gov_cairo', 30.075, 31.236, ARRAY[]::text[], true, 1410),
  ('cty_cairo_sahel', 'الساحل', 'city', 'mkz_cairo_north', 'gov_cairo', 30.093, 31.241, ARRAY[]::text[], true, 1420),
  ('cty_cairo_sharabiya', 'الشرابية', 'city', 'mkz_cairo_north', 'gov_cairo', 30.083, 31.261, ARRAY[]::text[], true, 1430),
  ('cty_cairo_zawya', 'الزاوية الحمراء', 'city', 'mkz_cairo_north', 'gov_cairo', 30.095, 31.268, ARRAY[]::text[], true, 1440),
  ('cty_cairo_hadayek_qobba', 'حدائق القبة', 'city', 'mkz_cairo_north', 'gov_cairo', 30.082, 31.287, ARRAY[]::text[], true, 1450),
  ('cty_cairo_zaitoun', 'الزيتون', 'city', 'mkz_cairo_north', 'gov_cairo', 30.104, 31.309, ARRAY[]::text[], true, 1460),
  ('cty_cairo_amiriya', 'الأميرية', 'city', 'mkz_cairo_north', 'gov_cairo', 30.107, 31.292, ARRAY[]::text[], true, 1470),
  ('cty_cairo_waili', 'الوايلي (العباسية)', 'city', 'mkz_cairo_north', 'gov_cairo', 30.068, 31.278, ARRAY[]::text[], true, 1480),
  ('cty_cairo_matariya', 'المطرية', 'city', 'mkz_cairo_east_old', 'gov_cairo', 30.123, 31.314, ARRAY[]::text[], true, 1490),
  ('cty_cairo_ain_shams', 'عين شمس', 'city', 'mkz_cairo_east_old', 'gov_cairo', 30.131, 31.335, ARRAY[]::text[], true, 1500),
  ('cty_cairo_marg', 'المرج', 'city', 'mkz_cairo_east_old', 'gov_cairo', 30.155, 31.341, ARRAY[]::text[], true, 1510),
  ('cty_cairo_salam', 'السلام', 'city', 'mkz_cairo_east_old', 'gov_cairo', 30.171, 31.409, ARRAY[]::text[], true, 1520),
  ('cty_cairo_helwan', 'حلوان', 'city', 'mkz_cairo_helwan', 'gov_cairo', 29.849, 31.334, ARRAY[]::text[], true, 1530),
  ('cty_cairo_15may', 'مدينة 15 مايو', 'city', 'mkz_cairo_helwan', 'gov_cairo', 29.839, 31.367, ARRAY[]::text[], true, 1540),
  ('cty_cairo_tebbin', 'التبين', 'city', 'mkz_cairo_helwan', 'gov_cairo', 29.788, 31.312, ARRAY[]::text[], true, 1550),
  ('cty_giza_dokki', 'الدقي', 'city', 'mkz_giza_dokki_agouza', 'gov_giza', 30.038, 31.211, ARRAY[]::text[], true, 1560),
  ('cty_giza_agouza', 'العجوزة والمهندسين', 'city', 'mkz_giza_dokki_agouza', 'gov_giza', 30.056, 31.203, ARRAY[]::text[], true, 1570),
  ('cty_giza_omraniya', 'العمرانية', 'city', 'mkz_giza_omraniya_talbiya', 'gov_giza', 30.002, 31.196, ARRAY[]::text[], true, 1580),
  ('cty_giza_talbiya', 'الطالبية', 'city', 'mkz_giza_omraniya_talbiya', 'gov_giza', 29.999, 31.179, ARRAY[]::text[], true, 1590),
  ('cty_giza_south', 'قسم الجيزة (المنيب وساقية مكي)', 'city', 'mkz_giza_omraniya_talbiya', 'gov_giza', 29.988, 31.211, ARRAY[]::text[], true, 1600),
  ('cty_giza_haram', 'الهرم وفيصل', 'city', 'mkz_giza_haram_bulaq', 'gov_giza', 29.989, 31.149, ARRAY[]::text[], true, 1610),
  ('cty_giza_bulaq', 'بولاق الدكرور', 'city', 'mkz_giza_haram_bulaq', 'gov_giza', 30.032, 31.179, ARRAY[]::text[], true, 1620),
  ('cty_giza_imbaba', 'إمبابة والمنيرة', 'city', 'mkz_giza_imbaba_warraq', 'gov_giza', 30.075, 31.209, ARRAY[]::text[], true, 1630),
  ('cty_giza_warraq', 'الوراق', 'city', 'mkz_giza_imbaba_warraq', 'gov_giza', 30.104, 31.213, ARRAY[]::text[], true, 1640),
  ('cty_giza_october', 'مدينة 6 أكتوبر', 'city', 'mkz_giza_october', 'gov_giza', 29.961, 30.928, ARRAY[]::text[], true, 1650),
  ('cty_giza_hadayek_october', 'حدائق أكتوبر', 'city', 'mkz_giza_october', 'gov_giza', 29.914, 31.023, ARRAY[]::text[], true, 1660),
  ('cty_giza_sheikh_zayed', 'الشيخ زايد', 'city', 'mkz_giza_october', 'gov_giza', 30.044, 30.978, ARRAY[]::text[], true, 1670),
  ('cty_giza_kardasa', 'كرداسة', 'city', 'mkz_giza_kardasa_awsim', 'gov_giza', 30.032, 31.111, ARRAY[]::text[], true, 1680),
  ('cty_giza_awsim', 'أوسيم', 'city', 'mkz_giza_kardasa_awsim', 'gov_giza', 30.123, 31.135, ARRAY[]::text[], true, 1690),
  ('cty_giza_manshaat_qanater', 'منشأة القناطر', 'city', 'mkz_giza_kardasa_awsim', 'gov_giza', 30.175, 31.106, ARRAY[]::text[], true, 1700),
  ('cty_giza_abu_nomros', 'أبو النمرس', 'city', 'mkz_giza_abu_nomros_hawamdiya', 'gov_giza', 29.959, 31.213, ARRAY[]::text[], true, 1710),
  ('cty_giza_hawamdiya', 'الحوامدية', 'city', 'mkz_giza_abu_nomros_hawamdiya', 'gov_giza', 29.898, 31.258, ARRAY[]::text[], true, 1720),
  ('cty_giza_badrashin', 'مدينة البدرشين', 'city', 'mkz_giza_badrashin_ayat', 'gov_giza', 29.85, 31.269, ARRAY[]::text[], true, 1730),
  ('cty_giza_ayat', 'العياط', 'city', 'mkz_giza_badrashin_ayat', 'gov_giza', 29.619, 31.257, ARRAY[]::text[], true, 1740),
  ('cty_giza_saff', 'الصف', 'city', 'mkz_giza_saff_atfih_wahat', 'gov_giza', 29.566, 31.281, ARRAY[]::text[], true, 1750),
  ('cty_giza_atfih', 'أطفيح', 'city', 'mkz_giza_saff_atfih_wahat', 'gov_giza', 29.409, 31.252, ARRAY[]::text[], true, 1760),
  ('cty_giza_wahat', 'الواحات البحرية (الباويطي)', 'city', 'mkz_giza_saff_atfih_wahat', 'gov_giza', 28.348, 28.865, ARRAY[]::text[], true, 1770),
  ('cty_alex_sidi_gaber', 'سيدي جابر', 'city', 'mkz_alex_sidi_gaber', 'gov_alex', 31.219, 29.946, ARRAY[]::text[], true, 1780),
  ('cty_alex_smouha', 'سموحة', 'city', 'mkz_alex_sidi_gaber', 'gov_alex', 31.213, 29.942, ARRAY[]::text[], true, 1790),
  ('cty_alex_roshdy', 'رشدي وكفر عبده', 'city', 'mkz_alex_sidi_gaber', 'gov_alex', 31.227, 29.952, ARRAY[]::text[], true, 1800),
  ('cty_alex_gleem_zizinia', 'جليم وزيزينيا وسان ستيفانو', 'city', 'mkz_alex_raml', 'gov_alex', 31.241, 29.961, ARRAY[]::text[], true, 1810),
  ('cty_alex_fleming_gianaclis', 'فلمنج وباكوس وجناكليس', 'city', 'mkz_alex_raml', 'gov_alex', 31.236, 29.965, ARRAY[]::text[], true, 1820),
  ('cty_alex_sidi_bishr', 'سيدي بشر وميامي', 'city', 'mkz_alex_montaza', 'gov_alex', 31.261, 29.992, ARRAY[]::text[], true, 1830),
  ('cty_alex_asafra_mandara', 'العصافرة والمندرة والمنتزه', 'city', 'mkz_alex_montaza', 'gov_alex', 31.277, 30.011, ARRAY[]::text[], true, 1840),
  ('cty_alex_bab_sharq', 'باب شرق والشاطبي والأزاريطة', 'city', 'mkz_alex_center', 'gov_alex', 31.207, 29.914, ARRAY[]::text[], true, 1850),
  ('cty_alex_attarin_manshia', 'محطة الرمل والعطارين والمنشية', 'city', 'mkz_alex_center', 'gov_alex', 31.199, 29.899, ARRAY[]::text[], true, 1860),
  ('cty_alex_moharram_bek', 'محرم بك وكرموز', 'city', 'mkz_alex_center', 'gov_alex', 31.187, 29.912, ARRAY[]::text[], true, 1870),
  ('cty_alex_agami', 'العجمي والدخيلة', 'city', 'mkz_alex_west', 'gov_alex', 31.095, 29.766, ARRAY[]::text[], true, 1880),
  ('cty_alex_amriya', 'العامرية', 'city', 'mkz_alex_west', 'gov_alex', 31.022, 29.798, ARRAY[]::text[], true, 1890),
  ('cty_alex_borg_alarab', 'برج العرب الجديدة والقديمة', 'city', 'mkz_alex_west', 'gov_alex', 30.896, 29.552, ARRAY[]::text[], true, 1900),
  ('cty_qalyubia_banha', 'مدينة بنها وبنها الجديدة', 'city', 'mkz_qalyubia_banha', 'gov_qalyubia', 30.465, 31.184, ARRAY[]::text[], true, 1910),
  ('cty_qalyubia_shubra', 'شبرا الخيمة', 'city', 'mkz_qalyubia_shubra', 'gov_qalyubia', 30.128, 31.242, ARRAY[]::text[], true, 1920),
  ('cty_qalyubia_khosos', 'الخصوص', 'city', 'mkz_qalyubia_shubra', 'gov_qalyubia', 30.157, 31.314, ARRAY[]::text[], true, 1930),
  ('cty_qalyubia_obour', 'مدينة العبور والعبور الجديدة', 'city', 'mkz_qalyubia_obour_khanka', 'gov_qalyubia', 30.228, 31.479, ARRAY[]::text[], true, 1940),
  ('cty_qalyubia_khanka', 'الخانكة', 'city', 'mkz_qalyubia_obour_khanka', 'gov_qalyubia', 30.211, 31.368, ARRAY[]::text[], true, 1950),
  ('cty_qalyubia_shibin_qanater', 'شبين القناطر', 'city', 'mkz_qalyubia_obour_khanka', 'gov_qalyubia', 30.312, 31.321, ARRAY[]::text[], true, 1960),
  ('cty_qalyubia_qalyub', 'قليوب', 'city', 'mkz_qalyubia_qalyub_toukh', 'gov_qalyubia', 30.179, 31.206, ARRAY[]::text[], true, 1970),
  ('cty_qalyubia_qanater', 'القناطر الخيرية', 'city', 'mkz_qalyubia_qalyub_toukh', 'gov_qalyubia', 30.193, 31.137, ARRAY[]::text[], true, 1980),
  ('cty_qalyubia_toukh', 'طوخ وقها', 'city', 'mkz_qalyubia_qalyub_toukh', 'gov_qalyubia', 30.354, 31.201, ARRAY[]::text[], true, 1990),
  ('cty_qalyubia_kafr_shokr', 'كفر شكر', 'city', 'mkz_qalyubia_qalyub_toukh', 'gov_qalyubia', 30.546, 31.266, ARRAY[]::text[], true, 2000),
  ('cty_dakahlia_mansoura', 'المنصورة', 'city', 'mkz_dakahlia_mansoura', 'gov_dakahlia', 31.0409, 31.3785, ARRAY[]::text[], true, 2010),
  ('cty_dakahlia_talkha', 'طلخا ونبروه', 'city', 'mkz_dakahlia_mansoura', 'gov_dakahlia', 31.053, 31.377, ARRAY[]::text[], true, 2020),
  ('cty_dakahlia_belqas', 'بلقاس', 'city', 'mkz_dakahlia_north', 'gov_dakahlia', 31.213, 31.361, ARRAY[]::text[], true, 2030),
  ('cty_dakahlia_gamasa', 'جمصة والمنصورة الجديدة', 'city', 'mkz_dakahlia_north', 'gov_dakahlia', 31.441, 31.531, ARRAY[]::text[], true, 2040),
  ('cty_dakahlia_sherbin', 'شربين', 'city', 'mkz_dakahlia_north', 'gov_dakahlia', 31.196, 31.524, ARRAY[]::text[], true, 2050),
  ('cty_dakahlia_mit_ghamr', 'ميت غمر', 'city', 'mkz_dakahlia_south', 'gov_dakahlia', 30.715, 31.259, ARRAY[]::text[], true, 2060),
  ('cty_dakahlia_sinbellawin', 'السنبلاوين وتمي الأمديد', 'city', 'mkz_dakahlia_south', 'gov_dakahlia', 30.883, 31.459, ARRAY[]::text[], true, 2070),
  ('cty_dakahlia_aga', 'أجا', 'city', 'mkz_dakahlia_south', 'gov_dakahlia', 30.941, 31.292, ARRAY[]::text[], true, 2080),
  ('cty_dakahlia_dekernes', 'دكرنس وبني عبيد ومحلة دمنة', 'city', 'mkz_dakahlia_east', 'gov_dakahlia', 31.089, 31.594, ARRAY[]::text[], true, 2090),
  ('cty_dakahlia_menyet_nasr', 'منية النصر والكردي وميت سلسيل', 'city', 'mkz_dakahlia_east', 'gov_dakahlia', 31.124, 31.644, ARRAY[]::text[], true, 2100),
  ('cty_dakahlia_manzala', 'المنزلة والجمالية والمطرية (الدقهلية)', 'city', 'mkz_dakahlia_east', 'gov_dakahlia', 31.158, 31.936, ARRAY[]::text[], true, 2110),
  ('cty_sharqia_zagazig', 'الزقازيق', 'city', 'mkz_sharqia_zagazig', 'gov_sharqia', 30.5877, 31.502, ARRAY[]::text[], true, 2120),
  ('cty_sharqia_qanayat', 'القنايات', 'city', 'mkz_sharqia_zagazig', 'gov_sharqia', 30.619, 31.461, ARRAY[]::text[], true, 2130),
  ('cty_sharqia_10ramadan', 'العاشر من رمضان', 'city', 'mkz_sharqia_ramadan_belbeis', 'gov_sharqia', 30.296, 31.741, ARRAY[]::text[], true, 2140),
  ('cty_sharqia_belbeis', 'بلبيس', 'city', 'mkz_sharqia_ramadan_belbeis', 'gov_sharqia', 30.421, 31.561, ARRAY[]::text[], true, 2150),
  ('cty_sharqia_mashtoul', 'مشتول السوق', 'city', 'mkz_sharqia_ramadan_belbeis', 'gov_sharqia', 30.358, 31.38, ARRAY[]::text[], true, 2160),
  ('cty_sharqia_minya_qamh', 'منيا القمح', 'city', 'mkz_sharqia_minya_hehya', 'gov_sharqia', 30.514, 31.348, ARRAY[]::text[], true, 2170),
  ('cty_sharqia_hehya', 'ههيا والإبراهيمية', 'city', 'mkz_sharqia_minya_hehya', 'gov_sharqia', 30.671, 31.588, ARRAY[]::text[], true, 2180),
  ('cty_sharqia_deirb_negm', 'ديرب نجم', 'city', 'mkz_sharqia_minya_hehya', 'gov_sharqia', 30.752, 31.454, ARRAY[]::text[], true, 2190),
  ('cty_sharqia_faqous', 'فاقوس والصالحية الجديدة والقرين', 'city', 'mkz_sharqia_faqous_north', 'gov_sharqia', 30.728, 31.797, ARRAY[]::text[], true, 2200),
  ('cty_sharqia_abu_hammad', 'أبو حماد وأبو كبير', 'city', 'mkz_sharqia_faqous_north', 'gov_sharqia', 30.531, 31.671, ARRAY[]::text[], true, 2210),
  ('cty_sharqia_kafr_saqr', 'كفر صقر وأولاد صقر', 'city', 'mkz_sharqia_faqous_north', 'gov_sharqia', 30.799, 31.622, ARRAY[]::text[], true, 2220),
  ('cty_sharqia_hussainiya', 'الحسينية وصان الحجر ومنشأة أبو عمر', 'city', 'mkz_sharqia_faqous_north', 'gov_sharqia', 30.861, 31.916, ARRAY[]::text[], true, 2230),
  ('cty_gharbia_tanta', 'طنطا', 'city', 'mkz_gharbia_tanta', 'gov_gharbia', 30.7865, 31.0004, ARRAY[]::text[], true, 2240),
  ('cty_gharbia_mahalla', 'المحلة الكبرى', 'city', 'mkz_gharbia_mahalla', 'gov_gharbia', 30.9706, 31.1669, ARRAY[]::text[], true, 2250),
  ('cty_gharbia_samannoud', 'سمنود', 'city', 'mkz_gharbia_mahalla', 'gov_gharbia', 30.961, 31.241, ARRAY[]::text[], true, 2260),
  ('cty_gharbia_zefta', 'زفتى', 'city', 'mkz_gharbia_zefta_santa', 'gov_gharbia', 30.713, 31.241, ARRAY[]::text[], true, 2270),
  ('cty_gharbia_santa', 'السنطة', 'city', 'mkz_gharbia_zefta_santa', 'gov_gharbia', 30.747, 31.132, ARRAY[]::text[], true, 2280),
  ('cty_gharbia_kafr_zayat', 'كفر الزيات', 'city', 'mkz_gharbia_kafrzayat_basyoun', 'gov_gharbia', 30.824, 30.816, ARRAY[]::text[], true, 2290),
  ('cty_gharbia_basyoun', 'بسيون', 'city', 'mkz_gharbia_kafrzayat_basyoun', 'gov_gharbia', 30.935, 30.813, ARRAY[]::text[], true, 2300),
  ('cty_gharbia_qutour', 'قطور', 'city', 'mkz_gharbia_kafrzayat_basyoun', 'gov_gharbia', 30.972, 30.955, ARRAY[]::text[], true, 2310),
  ('cty_monufia_shibin', 'شبين الكوم', 'city', 'mkz_monufia_shibin', 'gov_monufia', 30.5586, 31.012, ARRAY[]::text[], true, 2320),
  ('cty_monufia_birket_sabaa', 'بركة السبع', 'city', 'mkz_monufia_shibin', 'gov_monufia', 30.631, 31.084, ARRAY[]::text[], true, 2330),
  ('cty_monufia_tala', 'تلا', 'city', 'mkz_monufia_shibin', 'gov_monufia', 30.681, 30.942, ARRAY[]::text[], true, 2340),
  ('cty_monufia_shohada', 'الشهداء', 'city', 'mkz_monufia_shibin', 'gov_monufia', 30.596, 30.899, ARRAY[]::text[], true, 2350),
  ('cty_monufia_menouf', 'منوف وسرس الليان', 'city', 'mkz_monufia_menouf_ashmoun', 'gov_monufia', 30.466, 30.931, ARRAY[]::text[], true, 2360),
  ('cty_monufia_ashmoun', 'أشمون', 'city', 'mkz_monufia_menouf_ashmoun', 'gov_monufia', 30.298, 30.978, ARRAY[]::text[], true, 2370),
  ('cty_monufia_bagour', 'الباجور', 'city', 'mkz_monufia_menouf_ashmoun', 'gov_monufia', 30.431, 31.033, ARRAY[]::text[], true, 2380),
  ('cty_monufia_quesna', 'قويسنا', 'city', 'mkz_monufia_menouf_ashmoun', 'gov_monufia', 30.562, 31.148, ARRAY[]::text[], true, 2390),
  ('cty_monufia_sadat', 'مدينة السادات', 'city', 'mkz_monufia_sadat', 'gov_monufia', 30.381, 30.526, ARRAY[]::text[], true, 2400),
  ('cty_beheira_damanhour', 'دمنهور', 'city', 'mkz_beheira_damanhour', 'gov_beheira', 31.036, 30.468, ARRAY[]::text[], true, 2410),
  ('cty_beheira_abu_hommos', 'أبو حمص', 'city', 'mkz_beheira_damanhour', 'gov_beheira', 31.098, 30.312, ARRAY[]::text[], true, 2420),
  ('cty_beheira_etay_baroud', 'إيتاي البارود', 'city', 'mkz_beheira_damanhour', 'gov_beheira', 30.885, 30.663, ARRAY[]::text[], true, 2430),
  ('cty_beheira_kafr_dawar', 'كفر الدوار', 'city', 'mkz_beheira_kafr_dawar', 'gov_beheira', 31.132, 30.129, ARRAY[]::text[], true, 2440),
  ('cty_beheira_rashid', 'رشيد', 'city', 'mkz_beheira_kafr_dawar', 'gov_beheira', 31.404, 30.416, ARRAY[]::text[], true, 2450),
  ('cty_beheira_edku', 'إدكو', 'city', 'mkz_beheira_kafr_dawar', 'gov_beheira', 31.307, 30.299, ARRAY[]::text[], true, 2460),
  ('cty_beheira_kom_hamada', 'كوم حمادة', 'city', 'mkz_beheira_desert_west', 'gov_beheira', 30.761, 30.697, ARRAY[]::text[], true, 2470),
  ('cty_beheira_delengat', 'الدلنجات وحوش عيسى وأبو المطامير', 'city', 'mkz_beheira_desert_west', 'gov_beheira', 30.826, 30.535, ARRAY[]::text[], true, 2480),
  ('cty_beheira_badr', 'مركز بدر (البحيرة) والنوبارية الجديدة', 'city', 'mkz_beheira_desert_west', 'gov_beheira', 30.576, 30.714, ARRAY[]::text[], true, 2490),
  ('cty_beheira_wadi_natroun', 'وادي النطرون', 'city', 'mkz_beheira_desert_west', 'gov_beheira', 30.376, 30.354, ARRAY[]::text[], true, 2500),
  ('cty_kafr_city', 'كفر الشيخ ومسير', 'city', 'mkz_kafr_center', 'gov_kafr', 31.1107, 30.9388, ARRAY[]::text[], true, 2510),
  ('cty_kafr_qellin', 'قلين وسيدي سالم والرياض (كفر الشيخ)', 'city', 'mkz_kafr_center', 'gov_kafr', 31.046, 30.854, ARRAY[]::text[], true, 2520),
  ('cty_kafr_desouk', 'دسوق', 'city', 'mkz_kafr_west', 'gov_kafr', 31.132, 30.648, ARRAY[]::text[], true, 2530),
  ('cty_kafr_fowa_motobas', 'فوة ومطوبس', 'city', 'mkz_kafr_west', 'gov_kafr', 31.203, 30.549, ARRAY[]::text[], true, 2540),
  ('cty_kafr_bella_hamoul', 'بيلا والحامول', 'city', 'mkz_kafr_east', 'gov_kafr', 31.175, 31.221, ARRAY[]::text[], true, 2550),
  ('cty_kafr_baltim', 'بلطيم وبرج البرلس ومصيف بلطيم', 'city', 'mkz_kafr_east', 'gov_kafr', 31.554, 31.093, ARRAY[]::text[], true, 2560),
  ('cty_damietta_city', 'دمياط وعزبة البرج', 'city', 'mkz_damietta_center', 'gov_damietta', 31.4175, 31.8144, ARRAY[]::text[], true, 2570),
  ('cty_damietta_ras_bar', 'رأس البر', 'city', 'mkz_damietta_center', 'gov_damietta', 31.511, 31.838, ARRAY[]::text[], true, 2580),
  ('cty_damietta_new', 'دمياط الجديدة', 'city', 'mkz_damietta_center', 'gov_damietta', 31.434, 31.671, ARRAY[]::text[], true, 2590),
  ('cty_damietta_faraskour', 'فارسكور والزرقا والسرو والروضة', 'city', 'mkz_damietta_south', 'gov_damietta', 31.329, 31.716, ARRAY[]::text[], true, 2600),
  ('cty_damietta_kafr_saad', 'كفر سعد وكفر البطيخ وميت أبو غالب', 'city', 'mkz_damietta_south', 'gov_damietta', 31.356, 31.685, ARRAY[]::text[], true, 2610),
  ('cty_portsaid_sharq', 'حي الشرق وحي العرب', 'city', 'mkz_portsaid_city', 'gov_portsaid', 31.267, 32.308, ARRAY[]::text[], true, 2620),
  ('cty_portsaid_manakh_zohour', 'حي المناخ وحي الزهور', 'city', 'mkz_portsaid_city', 'gov_portsaid', 31.266, 32.275, ARRAY[]::text[], true, 2630),
  ('cty_portsaid_dawahy_janoub', 'حي الضواحي وحي الغرب وحي الجنوب', 'city', 'mkz_portsaid_city', 'gov_portsaid', 31.241, 32.271, ARRAY[]::text[], true, 2640),
  ('cty_portsaid_portfouad', 'بورفؤاد', 'city', 'mkz_portsaid_portfouad', 'gov_portsaid', 31.247, 32.317, ARRAY[]::text[], true, 2650),
  ('cty_ismailia_city', 'الإسماعيلية والإسماعيلية الجديدة', 'city', 'mkz_ismailia_center', 'gov_ismailia', 30.5965, 32.2715, ARRAY[]::text[], true, 2660),
  ('cty_ismailia_abu_suweir', 'أبو صوير والتل الكبير والقصاصين الجديدة', 'city', 'mkz_ismailia_center', 'gov_ismailia', 30.561, 32.104, ARRAY[]::text[], true, 2670),
  ('cty_ismailia_fayed', 'فايد', 'city', 'mkz_ismailia_fayed_qantara', 'gov_ismailia', 30.326, 32.301, ARRAY[]::text[], true, 2680),
  ('cty_ismailia_qantara', 'القنطرة شرق والقنطرة غرب', 'city', 'mkz_ismailia_fayed_qantara', 'gov_ismailia', 30.851, 32.312, ARRAY[]::text[], true, 2690),
  ('cty_suez_suez', 'حي السويس وبورتوفيق', 'city', 'mkz_suez_city', 'gov_suez', 29.965, 32.556, ARRAY[]::text[], true, 2700),
  ('cty_suez_arbaeen_faisal', 'حي الأربعين وحي فيصل', 'city', 'mkz_suez_city', 'gov_suez', 29.974, 32.521, ARRAY[]::text[], true, 2710),
  ('cty_suez_ataqa_sokhna', 'حي عتاقة والعين السخنة وحي الجناين', 'city', 'mkz_suez_city', 'gov_suez', 29.602, 32.319, ARRAY[]::text[], true, 2720),
  ('cty_fayoum_city', 'الفيوم والفيوم الجديدة', 'city', 'mkz_fayoum_center', 'gov_fayoum', 29.3084, 30.8428, ARRAY[]::text[], true, 2730),
  ('cty_fayoum_sinnuris', 'سنورس وطامية', 'city', 'mkz_fayoum_center', 'gov_fayoum', 29.409, 30.866, ARRAY[]::text[], true, 2740),
  ('cty_fayoum_itsa', 'إطسا', 'city', 'mkz_fayoum_west', 'gov_fayoum', 29.238, 30.791, ARRAY[]::text[], true, 2750),
  ('cty_fayoum_ibshaway_youssef', 'أبشواي ويوسف الصديق', 'city', 'mkz_fayoum_west', 'gov_fayoum', 29.359, 30.681, ARRAY[]::text[], true, 2760),
  ('cty_benisuef_city', 'بني سويف وبني سويف الجديدة', 'city', 'mkz_benisuef_center', 'gov_benisuef', 29.0661, 31.0994, ARRAY[]::text[], true, 2770),
  ('cty_benisuef_nasser', 'ناصر (بوش)', 'city', 'mkz_benisuef_center', 'gov_benisuef', 29.146, 31.124, ARRAY[]::text[], true, 2780),
  ('cty_benisuef_wasta', 'الواسطى', 'city', 'mkz_benisuef_center', 'gov_benisuef', 29.338, 31.206, ARRAY[]::text[], true, 2790),
  ('cty_benisuef_ehnasia', 'إهناسيا', 'city', 'mkz_benisuef_south', 'gov_benisuef', 29.086, 30.935, ARRAY[]::text[], true, 2800),
  ('cty_benisuef_beba', 'ببا وسمسطا والفشن', 'city', 'mkz_benisuef_south', 'gov_benisuef', 28.918, 30.985, ARRAY[]::text[], true, 2810),
  ('cty_minya_city', 'المنيا والمنيا الجديدة', 'city', 'mkz_minya_center', 'gov_minya', 28.1099, 30.7503, ARRAY[]::text[], true, 2820),
  ('cty_minya_samalut', 'سمالوط', 'city', 'mkz_minya_center', 'gov_minya', 28.311, 30.708, ARRAY[]::text[], true, 2830),
  ('cty_minya_abou_qorqas', 'أبو قرقاص (الفكرية)', 'city', 'mkz_minya_center', 'gov_minya', 27.931, 30.838, ARRAY[]::text[], true, 2840),
  ('cty_minya_maghagha', 'مغاغة والعدوة (المنيا)', 'city', 'mkz_minya_north', 'gov_minya', 28.649, 30.841, ARRAY[]::text[], true, 2850),
  ('cty_minya_beni_mazar', 'بني مزار ومطاي', 'city', 'mkz_minya_north', 'gov_minya', 28.496, 30.803, ARRAY[]::text[], true, 2860),
  ('cty_minya_mallawi', 'ملوي ودير مواس', 'city', 'mkz_minya_south', 'gov_minya', 27.731, 30.842, ARRAY[]::text[], true, 2870),
  ('cty_assiut_city', 'أسيوط وأسيوط الجديدة', 'city', 'mkz_assiut_center', 'gov_assiut', 27.1783, 31.1859, ARRAY[]::text[], true, 2880),
  ('cty_assiut_abnoub_fath', 'أبنوب والفتح', 'city', 'mkz_assiut_center', 'gov_assiut', 27.269, 31.151, ARRAY[]::text[], true, 2890),
  ('cty_assiut_dayrout', 'ديروط والقوصية', 'city', 'mkz_assiut_north', 'gov_assiut', 27.556, 30.807, ARRAY[]::text[], true, 2900),
  ('cty_assiut_manfalut', 'منفلوط', 'city', 'mkz_assiut_north', 'gov_assiut', 27.311, 30.971, ARRAY[]::text[], true, 2910),
  ('cty_assiut_abou_tig', 'أبو تيج وصدفا والغنايم', 'city', 'mkz_assiut_south', 'gov_assiut', 27.044, 31.318, ARRAY[]::text[], true, 2920),
  ('cty_assiut_sahel_badari', 'ساحل سليم والبداري', 'city', 'mkz_assiut_south', 'gov_assiut', 27.001, 31.384, ARRAY[]::text[], true, 2930),
  ('cty_sohag_city', 'سوهاج وسوهاج الجديدة', 'city', 'mkz_sohag_center', 'gov_sohag', 26.559, 31.6957, ARRAY[]::text[], true, 2940),
  ('cty_sohag_akhmim', 'أخميم وأخميم الجديدة وساقلتة', 'city', 'mkz_sohag_center', 'gov_sohag', 26.564, 31.745, ARRAY[]::text[], true, 2950),
  ('cty_sohag_maragha_menshaa', 'المراغة والمنشأة', 'city', 'mkz_sohag_center', 'gov_sohag', 26.699, 31.603, ARRAY[]::text[], true, 2960),
  ('cty_sohag_tahta_tama', 'طهطا وطما وجهينة', 'city', 'mkz_sohag_north', 'gov_sohag', 26.769, 31.502, ARRAY[]::text[], true, 2970),
  ('cty_sohag_girga_balyana', 'جرجا والبلينا والعسيرات', 'city', 'mkz_sohag_south', 'gov_sohag', 26.338, 31.891, ARRAY[]::text[], true, 2980),
  ('cty_sohag_dar_salam', 'دار السلام (أولاد طوق)', 'city', 'mkz_sohag_south', 'gov_sohag', 26.265, 32.047, ARRAY[]::text[], true, 2990),
  ('cty_qena_city', 'قنا وقنا الجديدة', 'city', 'mkz_qena_center', 'gov_qena', 26.1551, 32.716, ARRAY[]::text[], true, 3000),
  ('cty_qena_qous_qift_naqada', 'قوص وقفط ونقادة', 'city', 'mkz_qena_center', 'gov_qena', 25.914, 32.764, ARRAY[]::text[], true, 3010),
  ('cty_qena_nag_hammadi', 'نجع حمادي ودشنا والوقف', 'city', 'mkz_qena_north', 'gov_qena', 26.049, 32.241, ARRAY[]::text[], true, 3020),
  ('cty_qena_abou_tesht', 'أبو تشت وفرشوط', 'city', 'mkz_qena_north', 'gov_qena', 26.115, 32.118, ARRAY[]::text[], true, 3030),
  ('cty_luxor_city', 'الأقصر وطيبة الجديدة والزينية والبياضية', 'city', 'mkz_luxor_center', 'gov_luxor', 25.6872, 32.6396, ARRAY[]::text[], true, 3040),
  ('cty_luxor_qurna', 'القرنة (البر الغربي)', 'city', 'mkz_luxor_center', 'gov_luxor', 25.729, 32.607, ARRAY[]::text[], true, 3050),
  ('cty_luxor_armant', 'أرمنت', 'city', 'mkz_luxor_south', 'gov_luxor', 25.622, 32.536, ARRAY[]::text[], true, 3060),
  ('cty_luxor_esna', 'إسنا', 'city', 'mkz_luxor_south', 'gov_luxor', 25.293, 32.554, ARRAY[]::text[], true, 3070),
  ('cty_aswan_city', 'أسوان وأسوان الجديدة', 'city', 'mkz_aswan_center', 'gov_aswan', 24.0889, 32.8998, ARRAY[]::text[], true, 3080),
  ('cty_aswan_daraw', 'دراو', 'city', 'mkz_aswan_center', 'gov_aswan', 24.404, 32.927, ARRAY[]::text[], true, 3090),
  ('cty_aswan_abu_simbel', 'أبو سمبل السياحية', 'city', 'mkz_aswan_center', 'gov_aswan', 22.346, 31.616, ARRAY[]::text[], true, 3100),
  ('cty_aswan_kom_ombo', 'كوم أمبو ونصر النوبة', 'city', 'mkz_aswan_north', 'gov_aswan', 24.476, 32.946, ARRAY[]::text[], true, 3110),
  ('cty_aswan_edfu', 'إدفو والسباعية والرديسية والبصيلية', 'city', 'mkz_aswan_north', 'gov_aswan', 24.978, 32.875, ARRAY[]::text[], true, 3120),
  ('cty_redsea_hurghada', 'الغردقة', 'city', 'mkz_redsea_hurghada', 'gov_redsea', 27.2579, 33.8116, ARRAY[]::text[], true, 3130),
  ('cty_redsea_ras_ghareb', 'رأس غارب', 'city', 'mkz_redsea_hurghada', 'gov_redsea', 28.358, 33.077, ARRAY[]::text[], true, 3140),
  ('cty_redsea_safaga_quseir', 'سفاجا والقصير', 'city', 'mkz_redsea_south', 'gov_redsea', 26.749, 33.936, ARRAY[]::text[], true, 3150),
  ('cty_redsea_marsa_alam', 'مرسى علم والشلاتين وحلايب', 'city', 'mkz_redsea_south', 'gov_redsea', 25.067, 34.879, ARRAY[]::text[], true, 3160),
  ('cty_newvalley_kharga', 'الخارجة وباريس', 'city', 'mkz_newvalley_kharga', 'gov_newvalley', 25.439, 30.5586, ARRAY[]::text[], true, 3170),
  ('cty_newvalley_dakhla', 'الداخلة (موط) وبلاط والفرافرة', 'city', 'mkz_newvalley_dakhla', 'gov_newvalley', 25.495, 28.983, ARRAY[]::text[], true, 3180),
  ('cty_matrouh_marsa', 'مرسى مطروح', 'city', 'mkz_matrouh_marsa', 'gov_matrouh', 31.3543, 27.2373, ARRAY[]::text[], true, 3190),
  ('cty_matrouh_west', 'النجيلة وسيدي براني والسلوم', 'city', 'mkz_matrouh_marsa', 'gov_matrouh', 31.611, 25.925, ARRAY[]::text[], true, 3200),
  ('cty_matrouh_alamein', 'العلمين والعلمين الجديدة والحمام والضبعة', 'city', 'mkz_matrouh_alamein_east', 'gov_matrouh', 30.835, 28.955, ARRAY[]::text[], true, 3210),
  ('cty_matrouh_siwa', 'سيوة', 'city', 'mkz_matrouh_alamein_east', 'gov_matrouh', 29.203, 25.519, ARRAY[]::text[], true, 3220),
  ('cty_northsinai_arish', 'العريش والشيخ زويد ورفح', 'city', 'mkz_northsinai_arish', 'gov_northsinai', 31.1321, 33.8033, ARRAY[]::text[], true, 3230),
  ('cty_northsinai_bir_elabd', 'بئر العبد والحسنة ونخل', 'city', 'mkz_northsinai_west', 'gov_northsinai', 31.019, 33.012, ARRAY[]::text[], true, 3240),
  ('cty_southsinai_sharm', 'شرم الشيخ', 'city', 'mkz_southsinai_sharm', 'gov_southsinai', 27.9158, 34.3299, ARRAY[]::text[], true, 3250),
  ('cty_southsinai_dahab_nuweiba', 'دهب ونويبع وطابا', 'city', 'mkz_southsinai_sharm', 'gov_southsinai', 28.509, 34.513, ARRAY[]::text[], true, 3260),
  ('cty_southsinai_tor', 'طور سيناء وسانت كاترين', 'city', 'mkz_southsinai_tor', 'gov_southsinai', 28.241, 33.622, ARRAY[]::text[], true, 3270),
  ('cty_southsinai_ras_sudr', 'رأس سدر وأبو زنيمة وأبو رديس', 'city', 'mkz_southsinai_tor', 'gov_southsinai', 29.593, 32.711, ARRAY[]::text[], true, 3280)
ON CONFLICT (code) DO UPDATE SET
  name_ar = EXCLUDED.name_ar,
  level = EXCLUDED.level,
  parent_code = EXCLUDED.parent_code,
  governorate_code = EXCLUDED.governorate_code,
  lat = EXCLUDED.lat,
  lng = EXCLUDED.lng,
  aliases = EXCLUDED.aliases,
  is_active = EXCLUDED.is_active,
  sort_order = EXCLUDED.sort_order
WHERE
  public.geo_locations.name_ar IS DISTINCT FROM EXCLUDED.name_ar
  OR public.geo_locations.level IS DISTINCT FROM EXCLUDED.level
  OR public.geo_locations.parent_code IS DISTINCT FROM EXCLUDED.parent_code
  OR public.geo_locations.governorate_code IS DISTINCT FROM EXCLUDED.governorate_code
  OR public.geo_locations.lat IS DISTINCT FROM EXCLUDED.lat
  OR public.geo_locations.lng IS DISTINCT FROM EXCLUDED.lng
  OR public.geo_locations.aliases IS DISTINCT FROM EXCLUDED.aliases
  OR public.geo_locations.is_active IS DISTINCT FROM EXCLUDED.is_active
  OR public.geo_locations.sort_order IS DISTINCT FROM EXCLUDED.sort_order;

-- 12.5 Level: village (190 rows)
INSERT INTO public.geo_locations (
  code, name_ar, level, parent_code, governorate_code, lat, lng, aliases, is_active, sort_order
)
VALUES
  ('vil_cairo_korba', 'الكوربة', 'village', 'cty_cairo_heliopolis', 'gov_cairo', 30.089, 31.324, ARRAY[]::text[], true, 3290),
  ('vil_cairo_almaza', 'ألماظة', 'village', 'cty_cairo_heliopolis', 'gov_cairo', 30.088, 31.351, ARRAY[]::text[], true, 3300),
  ('vil_cairo_ard_elgolf', 'أرض الجولف', 'village', 'cty_cairo_heliopolis', 'gov_cairo', 30.081, 31.337, ARRAY[]::text[], true, 3310),
  ('vil_cairo_roxy', 'روكسي', 'village', 'cty_cairo_heliopolis', 'gov_cairo', 30.093, 31.317, ARRAY[]::text[], true, 3320),
  ('vil_cairo_merghany', 'الميرغني', 'village', 'cty_cairo_heliopolis', 'gov_cairo', 30.086, 31.333, ARRAY[]::text[], true, 3330),
  ('vil_cairo_sheraton', 'مساكن شيراتون', 'village', 'cty_cairo_nozha', 'gov_cairo', 30.104, 31.379, ARRAY['شيراتون']::text[], true, 3340),
  ('vil_cairo_nozha_gadida', 'النزهة الجديدة', 'village', 'cty_cairo_nozha', 'gov_cairo', 30.123, 31.361, ARRAY[]::text[], true, 3350),
  ('vil_cairo_hegaz', 'الحجاز', 'village', 'cty_cairo_nozha', 'gov_cairo', 30.109, 31.348, ARRAY[]::text[], true, 3360),
  ('vil_cairo_abbas_akkad', 'عباس العقاد', 'village', 'cty_cairo_nasr_1', 'gov_cairo', 30.062, 31.338, ARRAY[]::text[], true, 3370),
  ('vil_cairo_makram_ebeid', 'مكرم عبيد', 'village', 'cty_cairo_nasr_1', 'gov_cairo', 30.064, 31.346, ARRAY[]::text[], true, 3380),
  ('vil_cairo_zahraa_nasr', 'زهراء مدينة نصر', 'village', 'cty_cairo_nasr_1', 'gov_cairo', 30.043, 31.385, ARRAY[]::text[], true, 3390),
  ('vil_cairo_hay_asher', 'الحي العاشر', 'village', 'cty_cairo_nasr_1', 'gov_cairo', 30.049, 31.381, ARRAY[]::text[], true, 3400),
  ('vil_cairo_hay_sades', 'الحي السادس', 'village', 'cty_cairo_nasr_1', 'gov_cairo', 30.061, 31.318, ARRAY[]::text[], true, 3410),
  ('vil_cairo_ezbet_elhggana', 'عزبة الهجانة (مدينة الأمل)', 'village', 'cty_cairo_nasr_1', 'gov_cairo', 30.068, 31.391, ARRAY[]::text[], true, 3420),
  ('vil_cairo_narges', 'حي النرجس', 'village', 'cty_cairo_tagamoa_5', 'gov_cairo', 30.008, 31.454, ARRAY[]::text[], true, 3430),
  ('vil_cairo_yasmin', 'حي الياسمين', 'village', 'cty_cairo_tagamoa_5', 'gov_cairo', 30.036, 31.448, ARRAY[]::text[], true, 3440),
  ('vil_cairo_lotus', 'حي اللوتس', 'village', 'cty_cairo_tagamoa_5', 'gov_cairo', 30.024, 31.498, ARRAY[]::text[], true, 3450),
  ('vil_cairo_andalus', 'حي الأندلس', 'village', 'cty_cairo_tagamoa_5', 'gov_cairo', 30.001, 31.503, ARRAY[]::text[], true, 3460),
  ('vil_cairo_banafseg', 'حي البنفسج', 'village', 'cty_cairo_tagamoa_5', 'gov_cairo', 30.046, 31.464, ARRAY[]::text[], true, 3470),
  ('vil_cairo_rehab', 'الرحاب', 'village', 'cty_cairo_tagamoa_1', 'gov_cairo', 30.059, 31.494, ARRAY[]::text[], true, 3480),
  ('vil_cairo_qoronfol', 'القرنفل', 'village', 'cty_cairo_tagamoa_1', 'gov_cairo', 30.052, 31.482, ARRAY[]::text[], true, 3490),
  ('vil_cairo_kattameya', 'القطامية', 'village', 'cty_cairo_tagamoa_3', 'gov_cairo', 29.994, 31.419, ARRAY[]::text[], true, 3500),
  ('vil_cairo_degla', 'دجلة المعادي', 'village', 'cty_cairo_maadi', 'gov_cairo', 29.962, 31.278, ARRAY[]::text[], true, 3510),
  ('vil_cairo_sakanat', 'ثكنات المعادي', 'village', 'cty_cairo_maadi', 'gov_cairo', 29.954, 31.257, ARRAY[]::text[], true, 3520),
  ('vil_cairo_sarayat', 'سرايات المعادي', 'village', 'cty_cairo_maadi', 'gov_cairo', 29.963, 31.261, ARRAY[]::text[], true, 3530),
  ('vil_cairo_zahraa_maadi', 'زهراء المعادي', 'village', 'cty_cairo_maadi', 'gov_cairo', 29.963, 31.309, ARRAY[]::text[], true, 3540),
  ('vil_cairo_maadi_gadida', 'المعادي الجديدة', 'village', 'cty_cairo_maadi', 'gov_cairo', 29.974, 31.281, ARRAY[]::text[], true, 3550),
  ('vil_cairo_tora_balad', 'طرة البلد', 'village', 'cty_cairo_tora', 'gov_cairo', 29.935, 31.275, ARRAY[]::text[], true, 3560),
  ('vil_cairo_tora_asmant', 'طرة الأسمنت', 'village', 'cty_cairo_tora', 'gov_cairo', 29.927, 31.288, ARRAY[]::text[], true, 3570),
  ('vil_cairo_saqr_quraish', 'صقر قريش', 'village', 'cty_cairo_basatin', 'gov_cairo', 29.978, 31.285, ARRAY[]::text[], true, 3580),
  ('vil_cairo_hadayek_maadi', 'حدائق المعادي', 'village', 'cty_cairo_dar_salam', 'gov_cairo', 29.972, 31.25, ARRAY[]::text[], true, 3590),
  ('vil_cairo_hadaba_olya', 'الهضبة العليا', 'village', 'cty_cairo_mokattam', 'gov_cairo', 30.012, 31.31, ARRAY[]::text[], true, 3600),
  ('vil_cairo_hadaba_wosta', 'الهضبة الوسطى', 'village', 'cty_cairo_mokattam', 'gov_cairo', 29.995, 31.296, ARRAY[]::text[], true, 3610),
  ('vil_cairo_asmarat', 'الأسمرات', 'village', 'cty_cairo_mokattam', 'gov_cairo', 29.991, 31.326, ARRAY[]::text[], true, 3620),
  ('vil_cairo_garden_city', 'جاردن سيتي', 'village', 'cty_cairo_qasr_elnil', 'gov_cairo', 30.035, 31.232, ARRAY[]::text[], true, 3630),
  ('vil_cairo_wust_elbalad', 'وسط البلد', 'village', 'cty_cairo_qasr_elnil', 'gov_cairo', 30.046, 31.238, ARRAY[]::text[], true, 3640),
  ('vil_cairo_manial', 'المنيل', 'village', 'cty_cairo_masr_qadima', 'gov_cairo', 30.023, 31.226, ARRAY[]::text[], true, 3650),
  ('vil_cairo_fustat', 'الفسطاط', 'village', 'cty_cairo_masr_qadima', 'gov_cairo', 30.008, 31.234, ARRAY[]::text[], true, 3660),
  ('vil_cairo_ezbet_nakhl', 'عزبة النخل', 'village', 'cty_cairo_marg', 'gov_cairo', 30.139, 31.324, ARRAY[]::text[], true, 3670),
  ('vil_cairo_marg_gedida', 'المرج الجديدة', 'village', 'cty_cairo_marg', 'gov_cairo', 30.163, 31.338, ARRAY[]::text[], true, 3680),
  ('vil_cairo_el_nahda', 'حي النهضة', 'village', 'cty_cairo_salam', 'gov_cairo', 30.181, 31.434, ARRAY[]::text[], true, 3690),
  ('vil_cairo_maasara', 'المعصرة', 'village', 'cty_cairo_helwan', 'gov_cairo', 29.903, 31.299, ARRAY[]::text[], true, 3700),
  ('vil_cairo_hadayek_helwan', 'حدائق حلوان', 'village', 'cty_cairo_helwan', 'gov_cairo', 29.874, 31.315, ARRAY[]::text[], true, 3710),
  ('vil_cairo_wady_hof', 'وادي حوف', 'village', 'cty_cairo_helwan', 'gov_cairo', 29.882, 31.312, ARRAY[]::text[], true, 3720),
  ('vil_giza_mesaha', 'المساحة', 'village', 'cty_giza_dokki', 'gov_giza', 30.039, 31.213, ARRAY[]::text[], true, 3730),
  ('vil_giza_behooth', 'البحوث', 'village', 'cty_giza_dokki', 'gov_giza', 30.036, 31.202, ARRAY[]::text[], true, 3740),
  ('vil_giza_mohandessin', 'المهندسين', 'village', 'cty_giza_agouza', 'gov_giza', 30.056, 31.201, ARRAY[]::text[], true, 3750),
  ('vil_giza_mit_okba', 'ميت عقبة', 'village', 'cty_giza_agouza', 'gov_giza', 30.058, 31.196, ARRAY[]::text[], true, 3760),
  ('vil_giza_omraniya_sharq', 'العمرانية الشرقية', 'village', 'cty_giza_omraniya', 'gov_giza', 30.002, 31.204, ARRAY[]::text[], true, 3770),
  ('vil_giza_omraniya_gharb', 'العمرانية الغربية', 'village', 'cty_giza_omraniya', 'gov_giza', 30.004, 31.192, ARRAY[]::text[], true, 3780),
  ('vil_giza_konaysa', 'الكنيسة', 'village', 'cty_giza_talbiya', 'gov_giza', 29.991, 31.186, ARRAY[]::text[], true, 3790),
  ('vil_giza_monib', 'المنيب', 'village', 'cty_giza_south', 'gov_giza', 29.981, 31.212, ARRAY[]::text[], true, 3800),
  ('vil_giza_hadayek_ahram', 'حدائق الأهرام', 'village', 'cty_giza_haram', 'gov_giza', 29.975, 31.097, ARRAY[]::text[], true, 3810),
  ('vil_giza_nazlet_samman', 'نزلة السمان', 'village', 'cty_giza_haram', 'gov_giza', 29.978, 31.142, ARRAY[]::text[], true, 3820),
  ('vil_giza_kafr_tohormos', 'كفر طهرمس', 'village', 'cty_giza_haram', 'gov_giza', 30.015, 31.169, ARRAY[]::text[], true, 3830),
  ('vil_giza_maryoutiya', 'المريوطية', 'village', 'cty_giza_haram', 'gov_giza', 29.994, 31.144, ARRAY[]::text[], true, 3840),
  ('vil_giza_safat_laban', 'صفط اللبن', 'village', 'cty_giza_bulaq', 'gov_giza', 30.036, 31.167, ARRAY[]::text[], true, 3850),
  ('vil_giza_zenin', 'زنين', 'village', 'cty_giza_bulaq', 'gov_giza', 30.031, 31.185, ARRAY[]::text[], true, 3860),
  ('vil_giza_kitkat', 'الكيت كات', 'village', 'cty_giza_imbaba', 'gov_giza', 30.066, 31.213, ARRAY[]::text[], true, 3870),
  ('vil_giza_ard_elgameya', 'أرض الجمعية', 'village', 'cty_giza_imbaba', 'gov_giza', 30.071, 31.201, ARRAY[]::text[], true, 3880),
  ('vil_giza_tanash', 'طناش', 'village', 'cty_giza_warraq', 'gov_giza', 30.119, 31.196, ARRAY[]::text[], true, 3890),
  ('vil_giza_warrak_arab', 'وراق العرب', 'village', 'cty_giza_warraq', 'gov_giza', 30.102, 31.205, ARRAY[]::text[], true, 3900),
  ('vil_giza_hosary', 'الحي الأول والثاني (الحصري)', 'village', 'cty_giza_october', 'gov_giza', 29.972, 30.944, ARRAY[]::text[], true, 3910),
  ('vil_giza_motamayez', 'الحي المتميز', 'village', 'cty_giza_october', 'gov_giza', 29.988, 30.968, ARRAY[]::text[], true, 3920),
  ('vil_giza_west_somid', 'غرب سوميد', 'village', 'cty_giza_october', 'gov_giza', 29.981, 30.958, ARRAY[]::text[], true, 3930),
  ('vil_giza_zayed_beverly', 'بيفرلي هيلز (زايد)', 'village', 'cty_giza_sheikh_zayed', 'gov_giza', 30.061, 30.957, ARRAY[]::text[], true, 3940),
  ('vil_giza_zayed_16', 'الحي السادس عشر', 'village', 'cty_giza_sheikh_zayed', 'gov_giza', 30.055, 30.972, ARRAY[]::text[], true, 3950),
  ('vil_giza_nahya', 'ناهيا', 'village', 'cty_giza_kardasa', 'gov_giza', 30.044, 31.132, ARRAY[]::text[], true, 3960),
  ('vil_giza_birk_khiam', 'برك الخيام', 'village', 'cty_giza_kardasa', 'gov_giza', 30.061, 31.133, ARRAY[]::text[], true, 3970),
  ('vil_giza_kafr_hakim', 'كفر حكيم', 'village', 'cty_giza_kardasa', 'gov_giza', 30.071, 31.124, ARRAY[]::text[], true, 3980),
  ('vil_giza_abu_rawash', 'أبو رواش', 'village', 'cty_giza_kardasa', 'gov_giza', 30.043, 31.095, ARRAY[]::text[], true, 3990),
  ('vil_giza_baragil', 'البراجيل', 'village', 'cty_giza_awsim', 'gov_giza', 30.081, 31.163, ARRAY[]::text[], true, 4000),
  ('vil_giza_bashtil', 'بشتيل', 'village', 'cty_giza_awsim', 'gov_giza', 30.084, 31.178, ARRAY[]::text[], true, 4010),
  ('vil_giza_kom_bera', 'كوم برة', 'village', 'cty_giza_awsim', 'gov_giza', 30.105, 31.128, ARRAY[]::text[], true, 4020),
  ('vil_giza_nekla', 'نكلا', 'village', 'cty_giza_manshaat_qanater', 'gov_giza', 30.141, 31.093, ARRAY[]::text[], true, 4030),
  ('vil_giza_wardan', 'وردان', 'village', 'cty_giza_manshaat_qanater', 'gov_giza', 30.258, 30.945, ARRAY[]::text[], true, 4040),
  ('vil_giza_abu_ghaleb', 'أبو غالب', 'village', 'cty_giza_manshaat_qanater', 'gov_giza', 30.228, 30.958, ARRAY[]::text[], true, 4050),
  ('vil_giza_manial_shiha', 'منيل شيحة', 'village', 'cty_giza_abu_nomros', 'gov_giza', 29.943, 31.246, ARRAY[]::text[], true, 4060),
  ('vil_giza_shabramant', 'شبرامنت', 'village', 'cty_giza_abu_nomros', 'gov_giza', 29.936, 31.196, ARRAY[]::text[], true, 4070),
  ('vil_giza_tarsa', 'ترسا', 'village', 'cty_giza_abu_nomros', 'gov_giza', 29.961, 31.201, ARRAY[]::text[], true, 4080),
  ('vil_giza_om_khonan', 'أم خنان', 'village', 'cty_giza_hawamdiya', 'gov_giza', 29.883, 31.248, ARRAY[]::text[], true, 4090),
  ('vil_giza_mona_amir', 'منى الأمير', 'village', 'cty_giza_hawamdiya', 'gov_giza', 29.914, 31.252, ARRAY[]::text[], true, 4100),
  ('vil_giza_saqqara', 'سقارة', 'village', 'cty_giza_badrashin', 'gov_giza', 29.869, 31.219, ARRAY[]::text[], true, 4110),
  ('vil_giza_mit_rahina', 'ميت رهينة', 'village', 'cty_giza_badrashin', 'gov_giza', 29.849, 31.254, ARRAY[]::text[], true, 4120),
  ('vil_giza_dahshur', 'دهشور', 'village', 'cty_giza_badrashin', 'gov_giza', 29.798, 31.229, ARRAY[]::text[], true, 4130),
  ('vil_giza_mazghona', 'مزغونة', 'village', 'cty_giza_badrashin', 'gov_giza', 29.754, 31.257, ARRAY[]::text[], true, 4140),
  ('vil_giza_maraziq', 'المرازيق', 'village', 'cty_giza_badrashin', 'gov_giza', 29.811, 31.263, ARRAY[]::text[], true, 4150),
  ('vil_giza_abu_sir_badrashin', 'أبو صير (البدرشين)', 'village', 'cty_giza_badrashin', 'gov_giza', 29.895, 31.219, ARRAY[]::text[], true, 4160),
  ('vil_giza_matania', 'المتانيا', 'village', 'cty_giza_ayat', 'gov_giza', 29.669, 31.251, ARRAY[]::text[], true, 4170),
  ('vil_giza_tahma', 'طهما', 'village', 'cty_giza_ayat', 'gov_giza', 29.644, 31.239, ARRAY[]::text[], true, 4180),
  ('vil_giza_bermbel_west', 'بيدف والقطوري', 'village', 'cty_giza_ayat', 'gov_giza', 29.591, 31.261, ARRAY[]::text[], true, 4190),
  ('vil_giza_akhsas', 'الأخصاص', 'village', 'cty_giza_saff', 'gov_giza', 29.631, 31.278, ARRAY[]::text[], true, 4200),
  ('vil_giza_ghomaza', 'غمازة الكبرى', 'village', 'cty_giza_saff', 'gov_giza', 29.538, 31.284, ARRAY[]::text[], true, 4210),
  ('vil_giza_sol', 'الصول', 'village', 'cty_giza_atfih', 'gov_giza', 29.364, 31.242, ARRAY[]::text[], true, 4220),
  ('vil_giza_birmbel', 'برمبل', 'village', 'cty_giza_atfih', 'gov_giza', 29.442, 31.254, ARRAY[]::text[], true, 4230),
  ('vil_giza_keremat', 'الكريمات', 'village', 'cty_giza_atfih', 'gov_giza', 29.277, 31.227, ARRAY[]::text[], true, 4240),
  ('vil_giza_mandisha', 'منديشة', 'village', 'cty_giza_wahat', 'gov_giza', 28.363, 28.911, ARRAY[]::text[], true, 4250),
  ('vil_giza_zabou', 'الزبو', 'village', 'cty_giza_wahat', 'gov_giza', 28.368, 28.925, ARRAY[]::text[], true, 4260),
  ('vil_alex_kafr_abdo', 'كفر عبده', 'village', 'cty_alex_roshdy', 'gov_alex', 31.223, 29.954, ARRAY[]::text[], true, 4270),
  ('vil_alex_stanley', 'ستانلي', 'village', 'cty_alex_roshdy', 'gov_alex', 31.233, 29.949, ARRAY[]::text[], true, 4280),
  ('vil_alex_san_stefano', 'سان ستيفانو', 'village', 'cty_alex_gleem_zizinia', 'gov_alex', 31.244, 29.969, ARRAY[]::text[], true, 4290),
  ('vil_alex_lauran', 'لوران', 'village', 'cty_alex_gleem_zizinia', 'gov_alex', 31.249, 29.975, ARRAY[]::text[], true, 4300),
  ('vil_alex_tharwat', 'ثروت', 'village', 'cty_alex_gleem_zizinia', 'gov_alex', 31.246, 29.97, ARRAY[]::text[], true, 4310),
  ('vil_alex_bakos', 'باكوس', 'village', 'cty_alex_fleming_gianaclis', 'gov_alex', 31.231, 29.969, ARRAY[]::text[], true, 4320),
  ('vil_alex_gianaclis', 'جناكليس', 'village', 'cty_alex_fleming_gianaclis', 'gov_alex', 31.241, 29.976, ARRAY[]::text[], true, 4330),
  ('vil_alex_miami', 'ميامي', 'village', 'cty_alex_sidi_bishr', 'gov_alex', 31.267, 29.996, ARRAY[]::text[], true, 4340),
  ('vil_alex_victoria', 'فيكتوريا والسيوف', 'village', 'cty_alex_sidi_bishr', 'gov_alex', 31.249, 29.988, ARRAY[]::text[], true, 4350),
  ('vil_alex_maamoura', 'المعمورة', 'village', 'cty_alex_asafra_mandara', 'gov_alex', 31.292, 30.029, ARRAY[]::text[], true, 4360),
  ('vil_alex_abu_qir', 'أبو قير', 'village', 'cty_alex_asafra_mandara', 'gov_alex', 31.321, 30.062, ARRAY[]::text[], true, 4370),
  ('vil_alex_ibrahimiya', 'الإبراهيمية', 'village', 'cty_alex_bab_sharq', 'gov_alex', 31.211, 29.927, ARRAY[]::text[], true, 4380),
  ('vil_alex_camp_caesar', 'كامب شيزار', 'village', 'cty_alex_bab_sharq', 'gov_alex', 31.21, 29.921, ARRAY[]::text[], true, 4390),
  ('vil_alex_anfoushi', 'بحري والأنفوشي', 'village', 'cty_alex_attarin_manshia', 'gov_alex', 31.211, 29.882, ARRAY[]::text[], true, 4400),
  ('vil_alex_bitash', 'البيطاش', 'village', 'cty_alex_agami', 'gov_alex', 31.121, 29.786, ARRAY[]::text[], true, 4410),
  ('vil_alex_hannoville', 'الهانوفيل', 'village', 'cty_alex_agami', 'gov_alex', 31.096, 29.763, ARRAY[]::text[], true, 4420),
  ('vil_alex_king_mariout', 'كينج مريوط', 'village', 'cty_alex_amriya', 'gov_alex', 30.988, 29.711, ARRAY[]::text[], true, 4430),
  ('vil_qalyubia_atrib', 'أتريب', 'village', 'cty_qalyubia_banha', 'gov_qalyubia', 30.469, 31.196, ARRAY[]::text[], true, 4440),
  ('vil_qalyubia_mit_asim', 'ميت عاصم', 'village', 'cty_qalyubia_banha', 'gov_qalyubia', 30.435, 31.168, ARRAY[]::text[], true, 4450),
  ('vil_qalyubia_sandanhur', 'سندنهور', 'village', 'cty_qalyubia_banha', 'gov_qalyubia', 30.419, 31.198, ARRAY[]::text[], true, 4460),
  ('vil_qalyubia_marsafa', 'مرصفا', 'village', 'cty_qalyubia_banha', 'gov_qalyubia', 30.402, 31.162, ARRAY[]::text[], true, 4470),
  ('vil_qalyubia_behtim', 'بهتيم', 'village', 'cty_qalyubia_shubra', 'gov_qalyubia', 30.141, 31.278, ARRAY[]::text[], true, 4480),
  ('vil_qalyubia_mit_nama', 'ميت نما', 'village', 'cty_qalyubia_shubra', 'gov_qalyubia', 30.155, 31.237, ARRAY[]::text[], true, 4490),
  ('vil_qalyubia_monsha_khater', 'منشية عبد المنعم رياض', 'village', 'cty_qalyubia_shubra', 'gov_qalyubia', 30.132, 31.258, ARRAY[]::text[], true, 4500),
  ('vil_qalyubia_obour_golf', 'حي الجولف والحي الأول (العبور)', 'village', 'cty_qalyubia_obour', 'gov_qalyubia', 30.219, 31.472, ARRAY[]::text[], true, 4510),
  ('vil_qalyubia_abou_zaabal', 'أبو زعبل', 'village', 'cty_qalyubia_khanka', 'gov_qalyubia', 30.246, 31.347, ARRAY[]::text[], true, 4520),
  ('vil_qalyubia_qalag', 'القلج', 'village', 'cty_qalyubia_khanka', 'gov_qalyubia', 30.175, 31.362, ARRAY[]::text[], true, 4530),
  ('vil_qalyubia_siryaqos', 'سرياقوس', 'village', 'cty_qalyubia_khanka', 'gov_qalyubia', 30.188, 31.339, ARRAY[]::text[], true, 4540),
  ('vil_qalyubia_nawa', 'نوى', 'village', 'cty_qalyubia_shibin_qanater', 'gov_qalyubia', 30.278, 31.268, ARRAY[]::text[], true, 4550),
  ('vil_qalyubia_tahanoub', 'طحنوب', 'village', 'cty_qalyubia_shibin_qanater', 'gov_qalyubia', 30.305, 31.275, ARRAY[]::text[], true, 4560),
  ('vil_qalyubia_sindyoun', 'سنديون', 'village', 'cty_qalyubia_qalyub', 'gov_qalyubia', 30.229, 31.213, ARRAY[]::text[], true, 4570),
  ('vil_qalyubia_mit_halfa', 'ميت حلفا', 'village', 'cty_qalyubia_qalyub', 'gov_qalyubia', 30.165, 31.224, ARRAY[]::text[], true, 4580),
  ('vil_qalyubia_shalqan', 'شلقان', 'village', 'cty_qalyubia_qanater', 'gov_qalyubia', 30.178, 31.148, ARRAY[]::text[], true, 4590),
  ('vil_qalyubia_bassous', 'باسوس', 'village', 'cty_qalyubia_qanater', 'gov_qalyubia', 30.148, 31.178, ARRAY[]::text[], true, 4600),
  ('vil_qalyubia_moshtohor', 'مشتهر', 'village', 'cty_qalyubia_toukh', 'gov_qalyubia', 30.351, 31.239, ARRAY[]::text[], true, 4610),
  ('vil_qalyubia_aghour', 'أجهور الكبرى', 'village', 'cty_qalyubia_toukh', 'gov_qalyubia', 30.289, 31.149, ARRAY[]::text[], true, 4620),
  ('vil_qalyubia_namool', 'نامول', 'village', 'cty_qalyubia_toukh', 'gov_qalyubia', 30.312, 31.233, ARRAY[]::text[], true, 4630),
  ('vil_qalyubia_esnit', 'أسنيت', 'village', 'cty_qalyubia_kafr_shokr', 'gov_qalyubia', 30.517, 31.246, ARRAY[]::text[], true, 4640),
  ('vil_dakahlia_torel', 'حي توريل والجامعة', 'village', 'cty_dakahlia_mansoura', 'gov_dakahlia', 31.042, 31.391, ARRAY[]::text[], true, 4650),
  ('vil_dakahlia_awish_hagar', 'أويش الحجر', 'village', 'cty_dakahlia_mansoura', 'gov_dakahlia', 30.985, 31.368, ARRAY[]::text[], true, 4660),
  ('vil_dakahlia_shawa', 'شاوة', 'village', 'cty_dakahlia_mansoura', 'gov_dakahlia', 31.028, 31.441, ARRAY[]::text[], true, 4670),
  ('vil_dakahlia_sandoub', 'سندوب', 'village', 'cty_dakahlia_mansoura', 'gov_dakahlia', 31.021, 31.373, ARRAY[]::text[], true, 4680),
  ('vil_dakahlia_mit_antar', 'ميت عنتر', 'village', 'cty_dakahlia_talkha', 'gov_dakahlia', 31.064, 31.392, ARRAY[]::text[], true, 4690),
  ('vil_dakahlia_kafra_tawila', 'كفر الطويلة', 'village', 'cty_dakahlia_talkha', 'gov_dakahlia', 31.089, 31.351, ARRAY[]::text[], true, 4700),
  ('vil_dakahlia_basandila', 'بسنديلة', 'village', 'cty_dakahlia_belqas', 'gov_dakahlia', 31.266, 31.425, ARRAY[]::text[], true, 4710),
  ('vil_dakahlia_ras_elkhaleeg', 'رأس الخليج', 'village', 'cty_dakahlia_sherbin', 'gov_dakahlia', 31.251, 31.564, ARRAY[]::text[], true, 4720),
  ('vil_dakahlia_mit_mohsen', 'ميت محسن', 'village', 'cty_dakahlia_mit_ghamr', 'gov_dakahlia', 30.768, 31.318, ARRAY[]::text[], true, 4730),
  ('vil_dakahlia_damas', 'دماص', 'village', 'cty_dakahlia_mit_ghamr', 'gov_dakahlia', 30.799, 31.341, ARRAY[]::text[], true, 4740),
  ('vil_dakahlia_bermabal', 'برمبال وتمي الأمديد', 'village', 'cty_dakahlia_sinbellawin', 'gov_dakahlia', 30.922, 31.522, ARRAY[]::text[], true, 4750),
  ('vil_dakahlia_nosa_ghit', 'نوسا الغيط', 'village', 'cty_dakahlia_aga', 'gov_dakahlia', 30.996, 31.312, ARRAY[]::text[], true, 4760),
  ('vil_sharqia_kawmia', 'حي القومية وفلل الجامعة', 'village', 'cty_sharqia_zagazig', 'gov_sharqia', 30.586, 31.491, ARRAY[]::text[], true, 4770),
  ('vil_sharqia_shaiba', 'شيبة النكارية', 'village', 'cty_sharqia_zagazig', 'gov_sharqia', 30.573, 31.478, ARRAY[]::text[], true, 4780),
  ('vil_sharqia_bardin', 'بردين', 'village', 'cty_sharqia_zagazig', 'gov_sharqia', 30.491, 31.471, ARRAY[]::text[], true, 4790),
  ('vil_sharqia_zankalon', 'الزنكلون', 'village', 'cty_sharqia_zagazig', 'gov_sharqia', 30.546, 31.448, ARRAY[]::text[], true, 4800),
  ('vil_sharqia_ramadan_mujawara', 'الأردنية والمجاورات', 'village', 'cty_sharqia_10ramadan', 'gov_sharqia', 30.304, 31.737, ARRAY[]::text[], true, 4810),
  ('vil_sharqia_inshas', 'أنشاص الرمل', 'village', 'cty_sharqia_belbeis', 'gov_sharqia', 30.369, 31.454, ARRAY[]::text[], true, 4820),
  ('vil_sharqia_al_aziziya', 'العزيزية', 'village', 'cty_sharqia_minya_qamh', 'gov_sharqia', 30.493, 31.326, ARRAY[]::text[], true, 4830),
  ('vil_gharbia_seberbay', 'سبرباي', 'village', 'cty_gharbia_tanta', 'gov_gharbia', 30.819, 31.016, ARRAY[]::text[], true, 4840),
  ('vil_gharbia_shobra_namla', 'شبرا النملة', 'village', 'cty_gharbia_tanta', 'gov_gharbia', 30.799, 30.946, ARRAY[]::text[], true, 4850),
  ('vil_gharbia_mahalla_marhoum', 'محلة مرحوم', 'village', 'cty_gharbia_tanta', 'gov_gharbia', 30.806, 30.955, ARRAY[]::text[], true, 4860),
  ('vil_gharbia_sandisis', 'سندسيس', 'village', 'cty_gharbia_mahalla', 'gov_gharbia', 30.938, 31.224, ARRAY[]::text[], true, 4870),
  ('vil_gharbia_mahalla_abu_ali', 'محلة أبو علي', 'village', 'cty_gharbia_mahalla', 'gov_gharbia', 30.985, 31.209, ARRAY[]::text[], true, 4880),
  ('vil_gharbia_mahalla_zeyad', 'محلة زياد', 'village', 'cty_gharbia_samannoud', 'gov_gharbia', 30.916, 31.239, ARRAY[]::text[], true, 4890),
  ('vil_gharbia_ebiar', 'إبيار', 'village', 'cty_gharbia_kafr_zayat', 'gov_gharbia', 30.815, 30.871, ARRAY[]::text[], true, 4900),
  ('vil_monufia_elmay', 'المي', 'village', 'cty_monufia_shibin', 'gov_monufia', 30.517, 30.985, ARRAY[]::text[], true, 4910),
  ('vil_monufia_el_batanoon', 'البتانون', 'village', 'cty_monufia_shibin', 'gov_monufia', 30.608, 31.011, ARRAY[]::text[], true, 4920),
  ('vil_monufia_sobk_ahad', 'سبك الأحد', 'village', 'cty_monufia_ashmoun', 'gov_monufia', 30.334, 30.989, ARRAY[]::text[], true, 4930),
  ('vil_monufia_el_khatatba', 'الخطاطبة', 'village', 'cty_monufia_sadat', 'gov_monufia', 30.344, 30.824, ARRAY[]::text[], true, 4940),
  ('vil_beheira_shobrakheit', 'شبراخيت والرحمانية والمحمودية', 'village', 'cty_beheira_damanhour', 'gov_beheira', 31.028, 30.713, ARRAY[]::text[], true, 4950),
  ('vil_beheira_nikla_enab', 'نكلا العنب', 'village', 'cty_beheira_etay_baroud', 'gov_beheira', 30.873, 30.717, ARRAY[]::text[], true, 4960),
  ('vil_kafr_shaba', 'شباس الشهداء', 'village', 'cty_kafr_desouk', 'gov_kafr', 31.158, 30.714, ARRAY[]::text[], true, 4970),
  ('vil_damietta_shuaraa', 'الشعراء', 'village', 'cty_damietta_city', 'gov_damietta', 31.401, 31.818, ARRAY[]::text[], true, 4980),
  ('vil_damietta_ezbet_borg', 'عزبة البرج', 'village', 'cty_damietta_city', 'gov_damietta', 31.503, 31.841, ARRAY[]::text[], true, 4990),
  ('vil_ismailia_nafiesha', 'نفيشة', 'village', 'cty_ismailia_city', 'gov_ismailia', 30.569, 32.244, ARRAY[]::text[], true, 5000),
  ('vil_ismailia_abu_sultan', 'أبو سلطان وسرابيوم', 'village', 'cty_ismailia_fayed', 'gov_ismailia', 30.415, 32.303, ARRAY[]::text[], true, 5010),
  ('vil_suez_sokhna', 'العين السخنة', 'village', 'cty_suez_ataqa_sokhna', 'gov_suez', 29.602, 32.319, ARRAY[]::text[], true, 5020),
  ('vil_suez_ganayen', 'قرى الجناين (كبريت وجنيفة)', 'village', 'cty_suez_ataqa_sokhna', 'gov_suez', 30.088, 32.519, ARRAY[]::text[], true, 5030),
  ('vil_fayoum_seila', 'سيلا ودمو', 'village', 'cty_fayoum_city', 'gov_fayoum', 29.368, 30.922, ARRAY[]::text[], true, 5040),
  ('vil_fayoum_fedemin', 'فيديمين', 'village', 'cty_fayoum_sinnuris', 'gov_fayoum', 29.373, 30.788, ARRAY[]::text[], true, 5050),
  ('vil_fayoum_tunis', 'قرية تونس (بحيرة قارون)', 'village', 'cty_fayoum_ibshaway_youssef', 'gov_fayoum', 29.423, 30.489, ARRAY[]::text[], true, 5060),
  ('vil_benisuef_meidum', 'ميدوم', 'village', 'cty_benisuef_wasta', 'gov_benisuef', 29.388, 31.157, ARRAY[]::text[], true, 5070),
  ('vil_minya_talla', 'تلة ودمشير', 'village', 'cty_minya_city', 'gov_minya', 28.128, 30.706, ARRAY[]::text[], true, 5080),
  ('vil_minya_tuna_elgabal', 'تونا الجبل وتل العمارنة', 'village', 'cty_minya_mallawi', 'gov_minya', 27.741, 30.709, ARRAY[]::text[], true, 5090),
  ('vil_assiut_mankabad', 'منقباد', 'village', 'cty_assiut_city', 'gov_assiut', 27.203, 31.106, ARRAY[]::text[], true, 5100),
  ('vil_sohag_abydos', 'العرابة المدفونة (أبيدوس)', 'village', 'cty_sohag_girga_balyana', 'gov_sohag', 26.185, 31.919, ARRAY[]::text[], true, 5110),
  ('vil_qena_dandara', 'دندرة', 'village', 'cty_qena_city', 'gov_qena', 26.142, 32.67, ARRAY[]::text[], true, 5120),
  ('vil_luxor_karnak', 'الكرنك', 'village', 'cty_luxor_city', 'gov_luxor', 25.718, 32.657, ARRAY[]::text[], true, 5130),
  ('vil_aswan_gharb_suheil', 'غرب سهيل', 'village', 'cty_aswan_city', 'gov_aswan', 24.058, 32.868, ARRAY[]::text[], true, 5140),
  ('vil_redsea_elgouna', 'الجونة', 'village', 'cty_redsea_hurghada', 'gov_redsea', 27.394, 33.678, ARRAY[]::text[], true, 5150),
  ('vil_redsea_sahl_hasheesh', 'سهل حشيش ومكادي باي', 'village', 'cty_redsea_hurghada', 'gov_redsea', 27.039, 33.889, ARRAY[]::text[], true, 5160),
  ('vil_newvalley_qasr', 'القصر الإسلامية (الداخلة)', 'village', 'cty_newvalley_dakhla', 'gov_newvalley', 25.694, 28.885, ARRAY[]::text[], true, 5170),
  ('vil_matrouh_sidi_abdelrahman', 'سيدي عبد الرحمن ومراسي', 'village', 'cty_matrouh_alamein', 'gov_matrouh', 30.971, 28.729, ARRAY[]::text[], true, 5180)
ON CONFLICT (code) DO UPDATE SET
  name_ar = EXCLUDED.name_ar,
  level = EXCLUDED.level,
  parent_code = EXCLUDED.parent_code,
  governorate_code = EXCLUDED.governorate_code,
  lat = EXCLUDED.lat,
  lng = EXCLUDED.lng,
  aliases = EXCLUDED.aliases,
  is_active = EXCLUDED.is_active,
  sort_order = EXCLUDED.sort_order
WHERE
  public.geo_locations.name_ar IS DISTINCT FROM EXCLUDED.name_ar
  OR public.geo_locations.level IS DISTINCT FROM EXCLUDED.level
  OR public.geo_locations.parent_code IS DISTINCT FROM EXCLUDED.parent_code
  OR public.geo_locations.governorate_code IS DISTINCT FROM EXCLUDED.governorate_code
  OR public.geo_locations.lat IS DISTINCT FROM EXCLUDED.lat
  OR public.geo_locations.lng IS DISTINCT FROM EXCLUDED.lng
  OR public.geo_locations.aliases IS DISTINCT FROM EXCLUDED.aliases
  OR public.geo_locations.is_active IS DISTINCT FROM EXCLUDED.is_active
  OR public.geo_locations.sort_order IS DISTINCT FROM EXCLUDED.sort_order;

COMMIT;
