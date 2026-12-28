export const EXPECTED_SUPABASE_PROJECT_REF: string;
export const EXPECTED_SUPABASE_HOST: string;
export const EXPECTED_SUPABASE_URL: string;
export const BLOCKED_SUPABASE_PROJECT_REFS: readonly string[];

export type SupabaseKeyType =
  | 'jwt_anon'
  | 'jwt_privileged'
  | 'jwt_invalid'
  | 'publishable'
  | 'secret'
  | 'placeholder'
  | null;

export interface SupabaseKeyValidationResult {
  ok: boolean;
  code: string;
  message: string;
  keyType: SupabaseKeyType;
  jwtRef: string | null;
  jwtRole: string | null;
  warning: string | null;
}

export interface SupabaseValidationResult {
  ok: boolean;
  code: string;
  message: string;
  projectRef: string | null;
  normalizedUrl: string;
  keyType: SupabaseKeyType;
  jwtRef: string | null;
  jwtRole: string | null;
  warning: string | null;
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

export function validateSupabaseAnonKey(
  rawKeyInput: unknown,
  options?: {
    expectedProjectRef?: string;
    allowPlaceholder?: boolean;
  }
): SupabaseKeyValidationResult;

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
