import type {
  AppSectionRecord,
  FeatureFlagRecord,
  HealthStatusRef,
  PetBreedRef,
  PetColorFamilyRef,
  PetPersonalityTraitRef,
  PetSpeciesRef,
  PublicAppConfigPayload,
  ReportReasonRef,
  SupportCategoryRef,
  VaccinationStatusRef,
} from '../config/foundationTypes.ts';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient.ts';

export interface FoundationCatalogs {
  species: PetSpeciesRef[];
  breeds: PetBreedRef[];
  colors: PetColorFamilyRef[];
  traits: PetPersonalityTraitRef[];
  healthStatuses: HealthStatusRef[];
  vaccinationStatuses: VaccinationStatusRef[];
  reportReasons: ReportReasonRef[];
  supportCategories: SupportCategoryRef[];
  sections: AppSectionRecord[];
  featureFlags: FeatureFlagRecord[];
  publicConfig: PublicAppConfigPayload | null;
}

let cachedCatalogs: FoundationCatalogs | null = null;
let cachedCatalogsAt = 0;
let inFlightCatalogs: Promise<FoundationCatalogs | null> | null = null;
const CATALOG_CACHE_TTL_MS = 10 * 60 * 1000;

export function clearFoundationLookupCache(): void {
  cachedCatalogs = null;
  cachedCatalogsAt = 0;
  inFlightCatalogs = null;
}

export async function loadFoundationCatalogs(options?: {
  forceRefresh?: boolean;
}): Promise<FoundationCatalogs | null> {
  if (!isSupabaseConfigured()) return null;
  const client = getSupabaseClient();
  if (!client || typeof client.from !== 'function') return null;

  const now = Date.now();
  if (
    !options?.forceRefresh &&
    cachedCatalogs &&
    now - cachedCatalogsAt < CATALOG_CACHE_TTL_MS
  ) {
    return cachedCatalogs;
  }

  if (inFlightCatalogs && !options?.forceRefresh) {
    return inFlightCatalogs;
  }

  inFlightCatalogs = (async (): Promise<FoundationCatalogs | null> => {
    try {
      const [
        speciesRes,
        breedsRes,
        colorsRes,
        traitsRes,
        healthRes,
        vaccRes,
        reportReasonsRes,
        supportCatsRes,
        sectionsRes,
        flagsRes,
        configRes,
      ] = await Promise.all([
        client.from('pet_species').select('*').eq('is_active', true).order('sort_order', { ascending: true }),
        client.from('pet_breeds').select('*').eq('is_active', true).order('sort_order', { ascending: true }),
        client.from('pet_colors').select('*').eq('is_active', true).order('sort_order', { ascending: true }),
        client.from('pet_personality_traits').select('*').eq('is_active', true).order('sort_order', { ascending: true }),
        client.from('health_statuses').select('*').eq('is_active', true).order('sort_order', { ascending: true }),
        client.from('vaccination_statuses').select('*').eq('is_active', true).order('sort_order', { ascending: true }),
        client.from('report_reasons').select('*').eq('is_active', true).order('sort_order', { ascending: true }),
        client.from('support_categories').select('*').eq('is_active', true).order('sort_order', { ascending: true }),
        client.from('app_sections').select('*').order('sort_order', { ascending: true }),
        client.from('feature_flags').select('*'),
        typeof client.rpc === 'function'
          ? client.rpc('get_public_app_config')
          : Promise.resolve({ data: null, error: null }),
      ]);

      const anyRequiredError = [
        speciesRes.error,
        healthRes.error,
        vaccRes.error,
        reportReasonsRes.error,
        supportCatsRes.error,
      ].find(Boolean);

      if (anyRequiredError) {
        return null;
      }

      const next: FoundationCatalogs = {
        species: (speciesRes.data as PetSpeciesRef[] | null) ?? [],
        breeds: (breedsRes.data as PetBreedRef[] | null) ?? [],
        colors: (colorsRes.data as PetColorFamilyRef[] | null) ?? [],
        traits: (traitsRes.data as PetPersonalityTraitRef[] | null) ?? [],
        healthStatuses: (healthRes.data as HealthStatusRef[] | null) ?? [],
        vaccinationStatuses: (vaccRes.data as VaccinationStatusRef[] | null) ?? [],
        reportReasons: (reportReasonsRes.data as ReportReasonRef[] | null) ?? [],
        supportCategories: (supportCatsRes.data as SupportCategoryRef[] | null) ?? [],
        sections: (sectionsRes.data as AppSectionRecord[] | null) ?? [],
        featureFlags: (flagsRes.data as FeatureFlagRecord[] | null) ?? [],
        publicConfig: (!configRes.error && configRes.data
          ? (configRes.data as PublicAppConfigPayload)
          : null),
      };

      cachedCatalogs = next;
      cachedCatalogsAt = Date.now();
      return next;
    } catch {
      return null;
    } finally {
      inFlightCatalogs = null;
    }
  })();

  return inFlightCatalogs;
}

export function resolveSpeciesId(catalogs: FoundationCatalogs | null, code?: string | null): string | null {
  if (!catalogs || !code) return null;
  const clean = code.trim().toLowerCase();
  return catalogs.species.find((s) => s.code.toLowerCase() === clean)?.id ?? null;
}

export function resolveBreedId(
  catalogs: FoundationCatalogs | null,
  speciesId: string | null,
  breedLabelOrCode?: string | null
): string | null {
  if (!catalogs || !breedLabelOrCode) return null;
  const clean = breedLabelOrCode.trim().toLowerCase();
  if (!clean) return null;
  return (
    catalogs.breeds.find(
      (b) =>
        (!speciesId || b.species_id === speciesId) &&
        (b.code.toLowerCase() === clean || b.label_ar.trim().toLowerCase() === clean)
    )?.id ?? null
  );
}

export function resolveHealthStatusId(
  catalogs: FoundationCatalogs | null,
  labelOrCode?: string | null
): string | null {
  if (!catalogs || !labelOrCode) return null;
  const clean = labelOrCode.trim().toLowerCase();
  return (
    catalogs.healthStatuses.find(
      (h) => h.code.toLowerCase() === clean || h.label_ar.trim().toLowerCase() === clean
    )?.id ?? null
  );
}

export function resolveVaccinationStatusId(
  catalogs: FoundationCatalogs | null,
  codeOrLabel?: string | null
): string | null {
  if (!catalogs || !codeOrLabel) return null;
  const clean = codeOrLabel.trim().toLowerCase();
  return (
    catalogs.vaccinationStatuses.find(
      (v) => v.code.toLowerCase() === clean || v.label_ar.trim().toLowerCase() === clean
    )?.id ?? null
  );
}

export function resolveReportReasonId(
  catalogs: FoundationCatalogs | null,
  reasonCodeOrLabel?: string | null,
  targetType?: string | null
): string | null {
  if (!catalogs || !reasonCodeOrLabel) return null;
  const clean = reasonCodeOrLabel.trim().toLowerCase();
  const cleanTarget = (targetType || '').trim().toLowerCase();

  const matchesCodeOrLabel = (r: ReportReasonRef) =>
    r.code.toLowerCase() === clean || r.label_ar.trim().toLowerCase() === clean;
  const supportsTarget = (r: ReportReasonRef) =>
    !cleanTarget ||
    !Array.isArray(r.applicable_targets) ||
    r.applicable_targets.length === 0 ||
    r.applicable_targets.some((t) => t.toLowerCase() === cleanTarget);

  if (cleanTarget) {
    const exact = catalogs.reportReasons.find(
      (r) => matchesCodeOrLabel(r) && supportsTarget(r)
    );
    if (exact) return exact.id;
  }

  return catalogs.reportReasons.find(matchesCodeOrLabel)?.id ?? null;
}

export function resolveSupportCategoryId(
  catalogs: FoundationCatalogs | null,
  categoryCodeOrLabel?: string | null
): string | null {
  if (!catalogs) return null;
  const clean = (categoryCodeOrLabel || 'general').trim().toLowerCase();
  return (
    catalogs.supportCategories.find(
      (c) => c.code.toLowerCase() === clean || c.label_ar.trim().toLowerCase() === clean
    )?.id ??
    catalogs.supportCategories.find((c) => c.code === 'general')?.id ??
    catalogs.supportCategories[0]?.id ??
    null
  );
}

export function resolveColorFamilyId(
  catalogs: FoundationCatalogs | null,
  colorText?: string | null
): string | null {
  if (!catalogs || !colorText) return null;
  const clean = colorText.trim().toLowerCase();
  if (!clean) return null;
  return (
    catalogs.colors.find(
      (c) =>
        c.code.toLowerCase() === clean ||
        c.label_ar.trim().toLowerCase() === clean ||
        (Array.isArray(c.match_keywords) &&
          c.match_keywords.some((kw) => kw && clean.includes(kw.trim().toLowerCase()))) ||
        clean.includes(c.label_ar.trim().toLowerCase())
    )?.id ?? null
  );
}

export function resolveTraitId(
  catalogs: FoundationCatalogs | null,
  traitCodeOrLabel?: string | null
): string | null {
  if (!catalogs || !traitCodeOrLabel) return null;
  const clean = traitCodeOrLabel.trim().toLowerCase();
  if (!clean) return null;
  return (
    catalogs.traits.find(
      (t) => t.code.toLowerCase() === clean || t.label_ar.trim().toLowerCase() === clean
    )?.id ?? null
  );
}

export function resolveTraitIds(
  catalogs: FoundationCatalogs | null,
  traits?: string[] | null
): string[] {
  if (!catalogs || !Array.isArray(traits) || traits.length === 0) return [];
  const ids = new Set<string>();
  for (const label of traits) {
    const id = resolveTraitId(catalogs, label);
    if (id) ids.add(id);
  }
  return Array.from(ids);
}

export function resolveSpeciesCode(
  catalogs: FoundationCatalogs | null,
  speciesId?: string | null
): 'cat' | 'dog' {
  if (!catalogs || !speciesId) return 'cat';
  const found = catalogs.species.find((s) => s.id === speciesId);
  return found?.code === 'dog' ? 'dog' : 'cat';
}

export function resolveBreedLabel(
  catalogs: FoundationCatalogs | null,
  breedId?: string | null
): string {
  if (!catalogs || !breedId) return '';
  return catalogs.breeds.find((b) => b.id === breedId)?.label_ar || '';
}

export function resolveColorLabel(
  catalogs: FoundationCatalogs | null,
  colorFamilyId?: string | null
): string {
  if (!catalogs || !colorFamilyId) return '';
  return catalogs.colors.find((c) => c.id === colorFamilyId)?.label_ar || '';
}

export function resolveTraitLabel(
  catalogs: FoundationCatalogs | null,
  traitId?: string | null
): string | null {
  if (!catalogs || !traitId) return null;
  return catalogs.traits.find((t) => t.id === traitId)?.label_ar ?? null;
}

export function resolveHealthStatusLabel(
  catalogs: FoundationCatalogs | null,
  healthStatusId?: string | null
): 'ممتازة' | 'جيدة جدًا' | 'تحت المتابعة' {
  const row = catalogs?.healthStatuses.find((h) => h.id === healthStatusId);
  if (row?.code === 'excellent' || row?.label_ar === 'ممتازة') return 'ممتازة';
  if (row?.code === 'under_follow_up' || row?.label_ar === 'تحت المتابعة') return 'تحت المتابعة';
  return 'جيدة جدًا';
}

export function resolveVaccinationStatusCode(
  catalogs: FoundationCatalogs | null,
  vaccinationStatusId?: string | null
): 'fully_vaccinated' | 'partially_vaccinated' | 'not_vaccinated' {
  const row = catalogs?.vaccinationStatuses.find((v) => v.id === vaccinationStatusId);
  if (row?.code === 'fully_vaccinated') return 'fully_vaccinated';
  if (row?.code === 'partially_vaccinated') return 'partially_vaccinated';
  return 'not_vaccinated';
}

export function isFeatureFlagEnabled(
  catalogs: FoundationCatalogs | null,
  key: string
): boolean {
  if (!catalogs) return false;
  return Boolean(catalogs.featureFlags.find((f) => f.key === key)?.enabled);
}

export function isAppSectionVisible(
  catalogs: FoundationCatalogs | null,
  sectionCode: string
): boolean {
  if (!catalogs) return false;
  const row = catalogs.sections.find((s) => s.code === sectionCode);
  return Boolean(row && row.is_visible_in_nav && row.status === 'active');
}
