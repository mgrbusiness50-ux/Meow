export const EXPECTED_SUPABASE_PROJECT_REF: string;
export const EXPECTED_SUPABASE_HOST: string;
export const EXPECTED_SUPABASE_URL: string;
export const BLOCKED_SUPABASE_PROJECT_REFS: readonly string[];

export interface SupabaseValidationResult {
  ok: boolean;
  code: string;
  message: string;
  projectRef: string | null;
  normalizedUrl: string;
}

export interface SupabaseAssetsVerificationResult {
  ok: boolean;
  code: string;
  message: string;
  foundRefs: string[];
  blockedRefs: string[];
  foreignRefs: string[];
}

export function normalizeSupabaseUrl(
  rawUrl: unknown,
  options?: { requireHttps?: boolean }
): string;

export function extractSupabaseProjectRef(rawUrl: unknown): string | null;

export function isBlockedSupabaseUrlOrText(rawText: unknown): boolean;

export function findBlockedSupabaseRefs(rawText: unknown): string[];

export function validateSupabaseProjectConfig(input?: {
  url?: unknown;
  anonKey?: unknown;
  requireHttps?: boolean;
  allowPlaceholder?: boolean;
  expectedProjectRef?: string;
}): SupabaseValidationResult;

export function assertSupabaseBuildConfig(input?: {
  url?: unknown;
  anonKey?: unknown;
  requireHttps?: boolean;
  allowPlaceholder?: boolean;
  expectedProjectRef?: string;
}): SupabaseValidationResult;

export function verifyAssetsSupabaseRefs(
  assetsDir: string,
  options?: {
    expectedProjectRef?: string;
    requireExpectedRef?: boolean;
  }
): SupabaseAssetsVerificationResult;
