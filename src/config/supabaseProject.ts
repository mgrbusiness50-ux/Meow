export const EXPECTED_SUPABASE_PROJECT_REF = 'xpqddjbccaqqygrmhkme';
export const EXPECTED_SUPABASE_HOST = `${EXPECTED_SUPABASE_PROJECT_REF}.supabase.co`;
export const EXPECTED_SUPABASE_URL = `https://${EXPECTED_SUPABASE_HOST}`;

/**
 * One-way FNV-1a fingerprints of retired Supabase project refs so the browser
 * bundle never embeds the literal legacy project ref string in dist/assets
 * while still classifying it distinctly as 'blocked_legacy_project'.
 * Strict allowlist enforcement (EXPECTED_SUPABASE_HOST) additionally rejects
 * every non-expected host regardless of fingerprint.
 */
export const BLOCKED_SUPABASE_REF_FINGERPRINTS = ['a188bd42'] as const;

const PLACEHOLDER_URL_PATTERNS = [
  'your-project-id',
  'ci-placeholder.supabase.co',
  'example.supabase.co',
];

const PLACEHOLDER_KEY_PATTERNS = [
  'your-supabase-',
  'ci-placeholder-anon-key',
];

const SUPABASE_HOST_REGEX = /^([a-z0-9-]+)\.supabase\.co$/i;
const TWENTY_CHAR_REF_REGEX = /[a-z0-9]{20}/gi;

export interface SupabaseProjectValidationResult {
  ok: boolean;
  code: string;
  message: string;
  projectRef: string | null;
  normalizedUrl: string;
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function fingerprintSupabaseRef(value: string): string {
  const lowered = value.toLowerCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < lowered.length; i += 1) {
    hash ^= lowered.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function containsBlockedSupabaseRefFingerprint(rawText: unknown): boolean {
  const text = readString(rawText);
  if (!text) return false;
  const blockedSet = new Set<string>(BLOCKED_SUPABASE_REF_FINGERPRINTS);
  const directRef = extractSupabaseProjectRef(text);
  if (directRef && blockedSet.has(fingerprintSupabaseRef(directRef))) {
    return true;
  }
  TWENTY_CHAR_REF_REGEX.lastIndex = 0;
  let match = TWENTY_CHAR_REF_REGEX.exec(text);
  while (match) {
    if (blockedSet.has(fingerprintSupabaseRef(match[0]))) {
      return true;
    }
    match = TWENTY_CHAR_REF_REGEX.exec(text);
  }
  return false;
}

export function normalizeSupabaseUrl(
  rawUrl: unknown,
  options?: { requireHttps?: boolean }
): string {
  const requireHttps = Boolean(options?.requireHttps);
  const trimmed = readString(rawUrl);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (requireHttps) {
      if (parsed.protocol !== 'https:') return '';
    } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    const cleanedPath = parsed.pathname
      .replace(/\/(rest|auth|storage|functions)\/v\d+\/?$/i, '')
      .replace(/\/+$/, '');
    return `${parsed.origin}${cleanedPath}`;
  } catch {
    return '';
  }
}

export function extractSupabaseProjectRef(rawUrl: unknown): string | null {
  const normalized = normalizeSupabaseUrl(rawUrl);
  if (!normalized) return null;
  try {
    const host = new URL(normalized).hostname.toLowerCase();
    const match = host.match(SUPABASE_HOST_REGEX);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function validateSupabaseProjectConfig(input?: {
  url?: unknown;
  anonKey?: unknown;
  requireHttps?: boolean;
  allowPlaceholder?: boolean;
  expectedProjectRef?: string;
}): SupabaseProjectValidationResult {
  const rawUrl = readString(input?.url);
  const rawAnonKey = readString(input?.anonKey);
  const requireHttps = Boolean(input?.requireHttps);
  const allowPlaceholder = Boolean(input?.allowPlaceholder);
  const expectedRef = readString(
    input?.expectedProjectRef || EXPECTED_SUPABASE_PROJECT_REF
  ).toLowerCase();

  if (containsBlockedSupabaseRefFingerprint(rawUrl)) {
    return {
      ok: false,
      code: 'blocked_legacy_project',
      message: `Blocked retired Supabase project ref detected in VITE_SUPABASE_URL. Only ${expectedRef} is allowed.`,
      projectRef: extractSupabaseProjectRef(rawUrl),
      normalizedUrl: '',
    };
  }

  if (containsBlockedSupabaseRefFingerprint(rawAnonKey)) {
    return {
      ok: false,
      code: 'blocked_legacy_project',
      message: 'Blocked retired Supabase project ref detected in VITE_SUPABASE_ANON_KEY.',
      projectRef: null,
      normalizedUrl: '',
    };
  }

  if (!rawUrl || !rawAnonKey) {
    return {
      ok: false,
      code: 'missing_config',
      message: 'Missing required Supabase configuration (VITE_SUPABASE_URL and/or VITE_SUPABASE_ANON_KEY).',
      projectRef: null,
      normalizedUrl: '',
    };
  }

  const loweredUrl = rawUrl.toLowerCase();
  const loweredKey = rawAnonKey.toLowerCase();
  const isUrlPlaceholder = PLACEHOLDER_URL_PATTERNS.some((p) => loweredUrl.includes(p));
  const isKeyPlaceholder = PLACEHOLDER_KEY_PATTERNS.some((p) => loweredKey.includes(p));

  if ((isUrlPlaceholder || isKeyPlaceholder) && !allowPlaceholder) {
    return {
      ok: false,
      code: 'placeholder_config',
      message: 'Placeholder Supabase URL or anon key is not allowed for this build.',
      projectRef: extractSupabaseProjectRef(rawUrl),
      normalizedUrl: '',
    };
  }

  const normalizedUrl = normalizeSupabaseUrl(rawUrl, { requireHttps });
  if (!normalizedUrl) {
    return {
      ok: false,
      code: requireHttps ? 'https_required' : 'invalid_url',
      message: requireHttps
        ? 'VITE_SUPABASE_URL must be a valid https:// URL.'
        : 'VITE_SUPABASE_URL must be a valid http(s):// URL.',
      projectRef: null,
      normalizedUrl: '',
    };
  }

  if (allowPlaceholder && (isUrlPlaceholder || isKeyPlaceholder)) {
    return {
      ok: true,
      code: 'placeholder_allowed',
      message: 'Placeholder config allowed for dry-run CI verification only.',
      projectRef: extractSupabaseProjectRef(normalizedUrl),
      normalizedUrl,
    };
  }

  const parsedHost = new URL(normalizedUrl).hostname.toLowerCase();
  const projectRef = extractSupabaseProjectRef(normalizedUrl);
  if (!projectRef || parsedHost !== `${expectedRef}.supabase.co`) {
    return {
      ok: false,
      code: 'project_ref_mismatch',
      message: `VITE_SUPABASE_URL must target expected Supabase project '${expectedRef}' (${expectedRef}.supabase.co); received host '${parsedHost}'.`,
      projectRef,
      normalizedUrl: '',
    };
  }

  return {
    ok: true,
    code: 'ok',
    message: `Supabase project config verified for ${expectedRef}.`,
    projectRef,
    normalizedUrl,
  };
}
