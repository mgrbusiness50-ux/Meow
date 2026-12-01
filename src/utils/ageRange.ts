import type { FilterState, GroupAdoptionMember, Pet } from '../types.ts';

export const MIN_FILTER_AGE_YEARS = 0;
export const MAX_FILTER_AGE_YEARS = 25;

export interface AgeRangeValidationResult {
  valid: boolean;
  errorMessage?: string;
}

export function parseFilterAgeValue(raw: string | number | null | undefined): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const trimmed = String(raw).trim();
  if (trimmed === '') return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.trunc(parsed);
}

export function validateAgeRange(
  minAgeYears?: number,
  maxAgeYears?: number
): AgeRangeValidationResult {
  const hasMin = typeof minAgeYears === 'number' && !Number.isNaN(minAgeYears);
  const hasMax = typeof maxAgeYears === 'number' && !Number.isNaN(maxAgeYears);

  if (
    hasMin &&
    (minAgeYears! < MIN_FILTER_AGE_YEARS || minAgeYears! > MAX_FILTER_AGE_YEARS)
  ) {
    return {
      valid: false,
      errorMessage: 'يرجى اختيار عمر بداية صحيح بين أقل من سنة و25 سنة.',
    };
  }
  if (
    hasMax &&
    (maxAgeYears! < MIN_FILTER_AGE_YEARS || maxAgeYears! > MAX_FILTER_AGE_YEARS)
  ) {
    return {
      valid: false,
      errorMessage: 'يرجى اختيار عمر نهاية صحيح بين أقل من سنة و25 سنة.',
    };
  }
  if (hasMin && hasMax && minAgeYears! > maxAgeYears!) {
    return {
      valid: false,
      errorMessage: 'لا يمكن أن يكون العمر «من» أكبر من العمر «إلى».',
    };
  }
  return { valid: true };
}

export function getPetTotalMonths(ageYears?: number, ageMonths?: number): number {
  const y =
    typeof ageYears === 'number' && Number.isFinite(ageYears) && ageYears > 0
      ? Math.floor(ageYears)
      : 0;
  const m =
    typeof ageMonths === 'number' && Number.isFinite(ageMonths) && ageMonths > 0
      ? Math.floor(ageMonths)
      : 0;
  return y * 12 + m;
}

export function hasAgeRangeCriteria(f: Pick<FilterState, 'minAgeYears' | 'maxAgeYears'>): boolean {
  const hasMin = typeof f.minAgeYears === 'number' && !Number.isNaN(f.minAgeYears);
  const hasMax = typeof f.maxAgeYears === 'number' && !Number.isNaN(f.maxAgeYears);
  return hasMin || hasMax;
}

export function getAgeRangeMonthBounds(
  minAgeYears?: number,
  maxAgeYears?: number
): { minMonths: number; maxMonths: number } | null {
  const hasMin = typeof minAgeYears === 'number' && !Number.isNaN(minAgeYears);
  const hasMax = typeof maxAgeYears === 'number' && !Number.isNaN(maxAgeYears);
  if (!hasMin && !hasMax) return null;

  const clampedMin = hasMin
    ? Math.max(MIN_FILTER_AGE_YEARS, Math.min(MAX_FILTER_AGE_YEARS, Math.floor(minAgeYears!)))
    : MIN_FILTER_AGE_YEARS;
  const clampedMax = hasMax
    ? Math.max(MIN_FILTER_AGE_YEARS, Math.min(MAX_FILTER_AGE_YEARS, Math.floor(maxAgeYears!)))
    : MAX_FILTER_AGE_YEARS;

  const safeMin = hasMin && hasMax ? Math.min(clampedMin, clampedMax) : clampedMin;
  const safeMax = hasMin && hasMax ? Math.max(clampedMin, clampedMax) : clampedMax;

  return {
    minMonths: hasMin ? safeMin * 12 : 0,
    maxMonths: hasMax ? safeMax * 12 + 11 : Number.POSITIVE_INFINITY,
  };
}

export function isAgeMonthsWithinRange(
  totalMonths: number,
  minAgeYears?: number,
  maxAgeYears?: number
): boolean {
  const bounds = getAgeRangeMonthBounds(minAgeYears, maxAgeYears);
  if (!bounds) return true;
  return totalMonths >= bounds.minMonths && totalMonths <= bounds.maxMonths;
}

export function petMatchesAgeRange(
  pet: Pick<Pet, 'ageYears' | 'ageMonths' | 'adoptionType'> & {
    groupMembers?: Pick<GroupAdoptionMember, 'ageYears' | 'ageMonths'>[];
  },
  minAgeYears?: number,
  maxAgeYears?: number
): boolean {
  const bounds = getAgeRangeMonthBounds(minAgeYears, maxAgeYears);
  if (!bounds) return true;

  if (pet.adoptionType === 'group' && pet.groupMembers && pet.groupMembers.length > 0) {
    return pet.groupMembers.some((member) => {
      const total = getPetTotalMonths(member.ageYears, member.ageMonths);
      return total >= bounds.minMonths && total <= bounds.maxMonths;
    });
  }

  const total = getPetTotalMonths(pet.ageYears, pet.ageMonths);
  return total >= bounds.minMonths && total <= bounds.maxMonths;
}

export function sanitizeIncomingAgeRangeFilters(
  current: FilterState,
  incoming: Partial<FilterState>
): Partial<FilterState> {
  const hasMinUpdate = 'minAgeYears' in incoming;
  const hasMaxUpdate = 'maxAgeYears' in incoming;
  if (!hasMinUpdate && !hasMaxUpdate) return incoming;

  const rawMin = hasMinUpdate ? incoming.minAgeYears : current.minAgeYears;
  const rawMax = hasMaxUpdate ? incoming.maxAgeYears : current.maxAgeYears;

  const cleanMin =
    typeof rawMin === 'number' && Number.isFinite(rawMin)
      ? Math.max(MIN_FILTER_AGE_YEARS, Math.min(MAX_FILTER_AGE_YEARS, Math.floor(rawMin)))
      : undefined;
  const cleanMax =
    typeof rawMax === 'number' && Number.isFinite(rawMax)
      ? Math.max(MIN_FILTER_AGE_YEARS, Math.min(MAX_FILTER_AGE_YEARS, Math.floor(rawMax)))
      : undefined;

  if (!validateAgeRange(cleanMin, cleanMax).valid) {
    // Reject illogical range (min > max) while preserving remaining filter fields
    const safeIncoming: Partial<FilterState> = { ...incoming };
    safeIncoming.minAgeYears = current.minAgeYears;
    safeIncoming.maxAgeYears = current.maxAgeYears;
    return safeIncoming;
  }

  return {
    ...incoming,
    minAgeYears: cleanMin,
    maxAgeYears: cleanMax,
    ageYears: undefined,
    ageMonths: undefined,
  };
}
