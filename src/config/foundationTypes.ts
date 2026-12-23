/**
 * Meow Clean-Start Rebuild — P1 Foundation TypeScript Contracts
 *
 * Matches supabase/foundation/001_p1_foundation_schema.sql and
 * supabase/foundation/002_p1_reference_seed.sql 1:1.
 *
 * Placed under src/config/ to avoid colliding with src/types.ts and
 * to keep existing Frontend behavior completely unchanged in P1.
 */

export const MEOW_P1_STAGING_TARGET = {
  projectName: 'meow-staging',
  projectRef: 'xpqddjbccaqqygrmhkme',
  projectUrl: 'https://xpqddjbccaqqygrmhkme.supabase.co',
} as const;

export const MEOW_P1_CONFIRMED_LEGAL_URLS = {
  privacyPolicy: 'https://meow-website.mgrbusiness50.workers.dev/privacy',
  termsOfService: 'https://meow-website.mgrbusiness50.workers.dev/terms',
} as const;

export type AppSectionStatus = 'active' | 'coming_soon' | 'disabled' | 'maintenance';

export type AppSectionCode =
  | 'mating'
  | 'adoption'
  | 'chat'
  | 'clinics'
  | 'store'
  | 'rescue';

export type FeatureFlagPlatform = 'web' | 'android' | 'ios';

export type AppConfigValueType = 'string' | 'number' | 'boolean' | 'json';

export type AppConfigNamespace = 'legal' | 'global' | 'ota';

export type AppConfigChangeAction = 'insert' | 'update';

export type GeoLocationLevel =
  | 'country'
  | 'governorate'
  | 'markaz'
  | 'city'
  | 'village';

export type ReportTargetScope = 'pet' | 'chat' | 'request' | 'content' | 'user' | 'message';

export interface SchemaMetadataRecord {
  key: string;
  value: unknown;
  description: string;
  updated_at: string;
}

export interface AppSectionRecord {
  id: string;
  code: AppSectionCode | string;
  name_ar: string;
  name_en: string;
  description_ar: string;
  status: AppSectionStatus;
  route_key: string | null;
  sort_order: number;
  is_visible_in_nav: boolean;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface FeatureFlagRecord {
  id: string;
  key: string;
  description: string;
  enabled: boolean;
  rollout_percent: number;
  target_platforms: FeatureFlagPlatform[];
  starts_at: string | null;
  ends_at: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface AppConfigEntryRecord<TValue = unknown> {
  id: string;
  namespace: AppConfigNamespace | string;
  key: string;
  value: TValue;
  value_type: AppConfigValueType;
  description: string;
  is_public: boolean;
  version: number;
  effective_from: string | null;
  effective_until: string | null;
  updated_by: string | null;
  change_reason: string;
  created_at: string;
  updated_at: string;
}

export interface AppConfigVersionRecord<TValue = unknown> {
  id: string;
  config_entry_id: string;
  namespace: AppConfigNamespace | string;
  key: string;
  version: number;
  change_action: AppConfigChangeAction;
  old_value: TValue | null;
  new_value: TValue;
  value_type: AppConfigValueType;
  is_public: boolean;
  effective_from: string | null;
  effective_until: string | null;
  changed_by: string | null;
  change_reason: string;
  changed_at: string;
}

export interface PublicAppSectionSummary {
  code: string;
  name_ar: string;
  name_en: string;
  status: Extract<AppSectionStatus, 'active' | 'coming_soon'>;
  route_key: string | null;
  sort_order: number;
  is_visible_in_nav: boolean;
}

export interface PublicFeatureFlagState {
  enabled: boolean;
  rollout_percent: number;
  target_platforms: FeatureFlagPlatform[];
}

/** Shape returned by PostgreSQL RPC public.get_public_app_config(). */
export interface PublicAppConfigPayload {
  sections: PublicAppSectionSummary[];
  feature_flags: Record<string, PublicFeatureFlagState>;
  config: Record<string, unknown>;
  generated_at: string;
}

export interface PetSpeciesRef {
  id: string;
  code: 'cat' | 'dog' | string;
  label_ar: string;
  label_en: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PetBreedRef {
  id: string;
  species_id: string;
  code: string;
  label_ar: string;
  label_en: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PetColorFamilyRef {
  id: string;
  code: 'white' | 'grey' | 'orange' | 'brown' | 'black' | 'pattern' | string;
  label_ar: string;
  label_en: string;
  match_keywords: string[];
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PetPersonalityTraitRef {
  id: string;
  code: string;
  label_ar: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface HealthStatusRef {
  id: string;
  code: 'excellent' | 'very_good' | 'under_follow_up' | string;
  label_ar: string;
  compat_bonus: number;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface VaccinationStatusRef {
  id: string;
  code: 'fully_vaccinated' | 'partially_vaccinated' | 'not_vaccinated' | string;
  label_ar: string;
  compat_bonus: number;
  pair_compat_bonus: number;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface GeoLocationRef {
  id: string;
  code: string;
  name_ar: string;
  level: GeoLocationLevel;
  parent_id: string | null;
  parent_code: string | null;
  governorate_code: string | null;
  lat: number | null;
  lng: number | null;
  aliases: string[];
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface ReportReasonRef {
  id: string;
  code: string;
  label_ar: string;
  applicable_targets: ReportTargetScope[];
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SupportCategoryRef {
  id: string;
  code: string;
  label_ar: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export const P1_FOUNDATION_TABLES = [
  'schema_metadata',
  'app_sections',
  'feature_flags',
  'app_config_entries',
  'app_config_versions',
  'pet_species',
  'pet_breeds',
  'pet_colors',
  'pet_personality_traits',
  'health_statuses',
  'vaccination_statuses',
  'geo_locations',
  'report_reasons',
  'support_categories',
] as const;

export type P1FoundationTableName = (typeof P1_FOUNDATION_TABLES)[number];
