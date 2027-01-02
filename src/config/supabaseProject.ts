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
];

/**
 * One-way FNV-1a fingerprints of placeholder project refs so the browser
 * bundle never embeds fake Supabase hostnames that fail strict APK checks.
 */
const PLACEHOLDER_REF_FINGERPRINTS = [
  '584ea1ac',
  'ae8bccb1',
  '8bf23ea1',
] as const;

const PLACEHOLDER_KEY_PATTERNS = [
  'your-supabase-',
  'ci-placeholder-anon-key',
];

const PRIVILEGED_JWT_ROLES = new Set(['service_role', 'supabase_admin', 'postgres']);
const SUPABASE_HOST_REGEX = /^([a-z0-9-]+)\.supabase\.co$/i;
const TWENTY_CHAR_REF_REGEX = /[a-z0-9]{20}/gi;
const PUBLISHABLE_KEY_REGEX = /^sb_publishable_[A-Za-z0-9._-]{8,}$/;
const SECRET_KEY_PREFIX_REGEX = /^sb_secret_/i;
const BASE64URL_SEGMENT_REGEX = /^[A-Za-z0-9_-]+$/;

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

export interface SupabaseProjectValidationResult {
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

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function decodeBase64UrlToUtf8(segment: string): string {
  const padded = segment
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(segment.length / 4) * 4, '=');
  const atobFn =
    typeof atob === 'function'
      ? atob
      : typeof globalThis !== 'undefined' && typeof globalThis.atob === 'function'
        ? globalThis.atob
        : typeof window !== 'undefined' && typeof window.atob === 'function'
          ? window.atob
          : undefined;
  if (typeof atobFn === 'function') {
    const binary = atobFn(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder().decode(bytes);
    }
    return binary;
  }
  throw new Error('base64_decoder_unavailable');
}

function parseJwtPayloadObject(rawToken: string): {
  ok: boolean;
  payload: Record<string, unknown> | null;
} {
  const parts = rawToken.split('.');
  if (parts.length !== 3 || !parts.every((p) => BASE64URL_SEGMENT_REGEX.test(p))) {
    return { ok: false, payload: null };
  }
  try {
    const header = JSON.parse(decodeBase64UrlToUtf8(parts[0])) as unknown;
    const payload = JSON.parse(decodeBase64UrlToUtf8(parts[1])) as unknown;
    if (!header || typeof header !== 'object' || Array.isArray(header)) {
      return { ok: false, payload: null };
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, payload: null };
    }
    return { ok: true, payload: payload as Record<string, unknown> };
  } catch {
    return { ok: false, payload: null };
  }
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

/**
 * Browser-safe validation for VITE_SUPABASE_ANON_KEY (zero Node imports, zero
 * raw legacy project ref literals embedded in dist/assets):
 * - Rejects sb_secret_* keys and privileged JWT roles
 * - Rejects retired project ref fingerprints in raw text or JWT ref claim
 * - Verifies JWT payload claims (role === 'anon', ref === expectedProjectRef)
 *   without offline cryptographic signature verification
 * - Accepts modern non-JWT sb_publishable_* keys with an offline limitation note
 */
export function validateSupabaseAnonKey(
  rawKeyInput: unknown,
  options?: {
    expectedProjectRef?: string;
    allowPlaceholder?: boolean;
  }
): SupabaseKeyValidationResult {
  const rawKey = readString(rawKeyInput);
  const allowPlaceholder = Boolean(options?.allowPlaceholder);
  const expectedRef = readString(
    options?.expectedProjectRef || EXPECTED_SUPABASE_PROJECT_REF
  ).toLowerCase();

  if (!rawKey) {
    return {
      ok: false,
      code: 'missing_config',
      message: 'Missing required VITE_SUPABASE_ANON_KEY.',
      keyType: null,
      jwtRef: null,
      jwtRole: null,
      warning: null,
    };
  }

  if (containsBlockedSupabaseRefFingerprint(rawKey)) {
    return {
      ok: false,
      code: 'blocked_legacy_project',
      message: 'Blocked retired Supabase project ref detected in VITE_SUPABASE_ANON_KEY.',
      keyType: null,
      jwtRef: null,
      jwtRole: null,
      warning: null,
    };
  }

  if (SECRET_KEY_PREFIX_REGEX.test(rawKey)) {
    return {
      ok: false,
      code: 'forbidden_service_role_key',
      message: 'Backend secret key is strictly forbidden in client builds.',
      keyType: 'secret',
      jwtRef: null,
      jwtRole: 'service_role',
      warning: null,
    };
  }

  const loweredKey = rawKey.toLowerCase();
  const isKeyPlaceholder = PLACEHOLDER_KEY_PATTERNS.some((p) => loweredKey.includes(p));
  if (isKeyPlaceholder) {
    if (allowPlaceholder) {
      return {
        ok: true,
        code: 'placeholder_allowed',
        message: 'Placeholder anon key allowed for dry-run CI verification only.',
        keyType: 'placeholder',
        jwtRef: null,
        jwtRole: null,
        warning: 'Placeholder key is strictly for dry-run verification.',
      };
    }
    return {
      ok: false,
      code: 'placeholder_config',
      message: 'Placeholder Supabase anon key is not allowed for this build.',
      keyType: 'placeholder',
      jwtRef: null,
      jwtRole: null,
      warning: null,
    };
  }

  if (/^sb_publishable_/i.test(rawKey)) {
    if (!PUBLISHABLE_KEY_REGEX.test(rawKey)) {
      return {
        ok: false,
        code: 'invalid_publishable_key',
        message: 'Malformed Supabase publishable key (expected sb_publishable_<token>).',
        keyType: 'publishable',
        jwtRef: null,
        jwtRole: null,
        warning: null,
      };
    }
    return {
      ok: true,
      code: 'ok',
      message: 'Modern Supabase publishable key format verified locally.',
      keyType: 'publishable',
      jwtRef: null,
      jwtRole: null,
      warning:
        'Non-JWT sb_publishable_ key format verified locally; project ref and role cannot be cryptographically verified offline and must be verified against the live project.',
    };
  }

  if (rawKey.includes('.')) {
    const parsed = parseJwtPayloadObject(rawKey);
    if (!parsed.ok || !parsed.payload) {
      return {
        ok: false,
        code: 'invalid_jwt_key',
        message: 'VITE_SUPABASE_ANON_KEY looks like a JWT but is malformed or unreadable.',
        keyType: 'jwt_invalid',
        jwtRef: null,
        jwtRole: null,
        warning: null,
      };
    }
    const role = readString(parsed.payload.role).toLowerCase();
    const ref = readString(parsed.payload.ref).toLowerCase();

    if (PRIVILEGED_JWT_ROLES.has(role)) {
      return {
        ok: false,
        code: 'forbidden_service_role_key',
        message: `Privileged Supabase JWT role '${role}' is strictly forbidden in client builds.`,
        keyType: 'jwt_privileged',
        jwtRef: ref || null,
        jwtRole: role,
        warning: null,
      };
    }

    if (role !== 'anon') {
      return {
        ok: false,
        code: 'invalid_jwt_role',
        message: `VITE_SUPABASE_ANON_KEY JWT must have role 'anon' (received '${role || 'missing'}').`,
        keyType: 'jwt_invalid',
        jwtRef: ref || null,
        jwtRole: role || null,
        warning: null,
      };
    }

    if (containsBlockedSupabaseRefFingerprint(ref)) {
      return {
        ok: false,
        code: 'blocked_legacy_project',
        message: `VITE_SUPABASE_ANON_KEY JWT targets a blocked legacy project ref. Only ${expectedRef} is allowed.`,
        keyType: 'jwt_anon',
        jwtRef: ref,
        jwtRole: role,
        warning: null,
      };
    }

    if (!ref) {
      return {
        ok: false,
        code: 'missing_jwt_ref',
        message: 'VITE_SUPABASE_ANON_KEY JWT is missing required project ref claim.',
        keyType: 'jwt_invalid',
        jwtRef: null,
        jwtRole: role,
        warning: null,
      };
    }

    if (ref !== expectedRef) {
      return {
        ok: false,
        code: 'jwt_ref_mismatch',
        message: `VITE_SUPABASE_ANON_KEY JWT ref '${ref}' does not match expected project '${expectedRef}'.`,
        keyType: 'jwt_anon',
        jwtRef: ref,
        jwtRole: role,
        warning: null,
      };
    }

    return {
      ok: true,
      code: 'ok',
      message: `Supabase anon JWT claims verified for role='anon' and ref='${expectedRef}'.`,
      keyType: 'jwt_anon',
      jwtRef: ref,
      jwtRole: role,
      warning:
        'JWT signature cannot be verified offline without the server JWT secret; claims (role/ref) were verified locally.',
    };
  }

  return {
    ok: false,
    code: 'invalid_anon_key_format',
    message:
      'VITE_SUPABASE_ANON_KEY format is unrecognized (expected anon JWT or sb_publishable_* key).',
    keyType: null,
    jwtRef: null,
    jwtRole: null,
    warning: null,
  };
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
      keyType: null,
      jwtRef: null,
      jwtRole: null,
      warning: null,
    };
  }

  const keyResult = validateSupabaseAnonKey(rawAnonKey, {
    expectedProjectRef: expectedRef,
    allowPlaceholder,
  });

  if (!rawUrl) {
    if (!keyResult.ok && (keyResult.code === 'blocked_legacy_project' || keyResult.code === 'forbidden_service_role_key')) {
      return {
        ok: false,
        code: keyResult.code,
        message: keyResult.message,
        projectRef: null,
        normalizedUrl: '',
        keyType: keyResult.keyType,
        jwtRef: keyResult.jwtRef,
        jwtRole: keyResult.jwtRole,
        warning: null,
      };
    }
    return {
      ok: false,
      code: 'missing_config',
      message: 'Missing required Supabase configuration (VITE_SUPABASE_URL and/or VITE_SUPABASE_ANON_KEY).',
      projectRef: null,
      normalizedUrl: '',
      keyType: keyResult.keyType,
      jwtRef: keyResult.jwtRef,
      jwtRole: keyResult.jwtRole,
      warning: null,
    };
  }

  if (!keyResult.ok) {
    return {
      ok: false,
      code: keyResult.code,
      message: keyResult.message,
      projectRef: extractSupabaseProjectRef(rawUrl),
      normalizedUrl: '',
      keyType: keyResult.keyType,
      jwtRef: keyResult.jwtRef,
      jwtRole: keyResult.jwtRole,
      warning: null,
    };
  }

  const loweredUrl = rawUrl.toLowerCase();
  const extractedPlaceholderRef = extractSupabaseProjectRef(rawUrl);
  const isUrlPlaceholder =
    PLACEHOLDER_URL_PATTERNS.some((p) => loweredUrl.includes(p)) ||
    Boolean(
      extractedPlaceholderRef &&
        (PLACEHOLDER_REF_FINGERPRINTS as readonly string[]).includes(
          fingerprintSupabaseRef(extractedPlaceholderRef)
        )
    );

  if (isUrlPlaceholder && !allowPlaceholder) {
    return {
      ok: false,
      code: 'placeholder_config',
      message: 'Placeholder Supabase URL is not allowed for this build.',
      projectRef: extractSupabaseProjectRef(rawUrl),
      normalizedUrl: '',
      keyType: keyResult.keyType,
      jwtRef: keyResult.jwtRef,
      jwtRole: keyResult.jwtRole,
      warning: null,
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
      keyType: keyResult.keyType,
      jwtRef: keyResult.jwtRef,
      jwtRole: keyResult.jwtRole,
      warning: null,
    };
  }

  if (allowPlaceholder && (isUrlPlaceholder || keyResult.code === 'placeholder_allowed')) {
    return {
      ok: true,
      code: 'placeholder_allowed',
      message: 'Placeholder config allowed for dry-run CI verification only.',
      projectRef: extractSupabaseProjectRef(normalizedUrl),
      normalizedUrl,
      keyType: keyResult.keyType,
      jwtRef: keyResult.jwtRef,
      jwtRole: keyResult.jwtRole,
      warning: keyResult.warning,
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
      keyType: keyResult.keyType,
      jwtRef: keyResult.jwtRef,
      jwtRole: keyResult.jwtRole,
      warning: null,
    };
  }

  return {
    ok: true,
    code: 'ok',
    message: `Supabase project config verified for ${expectedRef} (keyType=${keyResult.keyType}).`,
    projectRef,
    normalizedUrl,
    keyType: keyResult.keyType,
    jwtRef: keyResult.jwtRef,
    jwtRole: keyResult.jwtRole,
    warning: keyResult.warning,
  };
}
