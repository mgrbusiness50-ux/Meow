import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const EXPECTED_SUPABASE_PROJECT_REF = 'xpqddjbccaqqygrmhkme';
export const EXPECTED_SUPABASE_HOST = `${EXPECTED_SUPABASE_PROJECT_REF}.supabase.co`;
export const EXPECTED_SUPABASE_URL = `https://${EXPECTED_SUPABASE_HOST}`;

/**
 * Legacy / retired Supabase project refs that must NEVER be accepted in any
 * runtime, web bundle, OTA bundle, or Android APK build.
 */
export const BLOCKED_SUPABASE_PROJECT_REFS = Object.freeze(['mmwfbktpxvbruaoibjbw']);

const PLACEHOLDER_URL_PATTERNS = [
  'your-project-id',
  'ci-placeholder.supabase.co',
  'example.supabase.co',
];

const PLACEHOLDER_KEY_PATTERNS = [
  'your-supabase-',
  'ci-placeholder-anon-key',
];

const PRIVILEGED_JWT_ROLES = new Set(['service_role', 'supabase_admin', 'postgres']);
const SUPABASE_HOST_REGEX = /^([a-z0-9-]+)\.supabase\.co$/i;
const ANY_SUPABASE_HOST_IN_BUNDLE_REGEX = /([a-z0-9-]+)\.supabase\.co/gi;
const PUBLISHABLE_KEY_REGEX = /^sb_publishable_[A-Za-z0-9._-]{8,}$/;
const SECRET_KEY_PREFIX_REGEX = /^sb_secret_/i;
const BASE64URL_SEGMENT_REGEX = /^[A-Za-z0-9_-]+$/;

function readString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function decodeBase64UrlToUtf8(segment) {
  const padded = segment
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(segment.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

function parseJwtPayloadObject(rawToken) {
  const parts = rawToken.split('.');
  if (parts.length !== 3 || !parts.every((p) => BASE64URL_SEGMENT_REGEX.test(p))) {
    return { ok: false, payload: null };
  }
  try {
    const header = JSON.parse(decodeBase64UrlToUtf8(parts[0]));
    const payload = JSON.parse(decodeBase64UrlToUtf8(parts[1]));
    if (!header || typeof header !== 'object' || Array.isArray(header)) {
      return { ok: false, payload: null };
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, payload: null };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false, payload: null };
  }
}

export function normalizeSupabaseUrl(rawUrl, options = {}) {
  const { requireHttps = false } = options;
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

export function extractSupabaseProjectRef(rawUrl) {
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

export function isBlockedSupabaseUrlOrText(rawText) {
  const lowered = readString(rawText).toLowerCase();
  if (!lowered) return false;
  return BLOCKED_SUPABASE_PROJECT_REFS.some((ref) => lowered.includes(ref));
}

export function findBlockedSupabaseRefs(rawText) {
  const lowered = readString(rawText).toLowerCase();
  if (!lowered) return [];
  return BLOCKED_SUPABASE_PROJECT_REFS.filter((ref) => lowered.includes(ref));
}

/**
 * Validates VITE_SUPABASE_ANON_KEY (never prints or returns the raw key value):
 * - Rejects sb_secret_* keys and privileged JWT roles (service_role / supabase_admin / postgres)
 * - Rejects retired project ref (mmwfbktpxvbruaoibjbw) in raw text or JWT ref claim
 * - For JWT keys: checks payload structure, role === 'anon', and ref === expectedProjectRef
 *   (signature verification requires the server-side JWT secret and cannot run offline)
 * - For modern non-JWT sb_publishable_* keys: accepts supported format and emits a note that
 *   project ref and role cannot be verified offline from a non-JWT publishable key
 */
export function validateSupabaseAnonKey(rawKeyInput, options = {}) {
  const rawKey = readString(rawKeyInput);
  const allowPlaceholder = Boolean(options.allowPlaceholder);
  const expectedRef = readString(
    options.expectedProjectRef || EXPECTED_SUPABASE_PROJECT_REF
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

  const blockedInKey = findBlockedSupabaseRefs(rawKey);
  if (blockedInKey.length > 0) {
    return {
      ok: false,
      code: 'blocked_legacy_project',
      message: `Blocked retired Supabase project ref detected in VITE_SUPABASE_ANON_KEY (${blockedInKey.join(', ')}).`,
      keyType: null,
      jwtRef: blockedInKey[0],
      jwtRole: null,
      warning: null,
    };
  }

  if (SECRET_KEY_PREFIX_REGEX.test(rawKey)) {
    return {
      ok: false,
      code: 'forbidden_service_role_key',
      message: 'Backend secret key (sb_secret_*) is strictly forbidden in client/APK/OTA builds.',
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
    if (!parsed.ok) {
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
        message: `Privileged Supabase JWT role '${role}' is strictly forbidden in client/APK/OTA builds.`,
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

    const blockedInJwtRef = findBlockedSupabaseRefs(ref);
    if (blockedInJwtRef.length > 0) {
      return {
        ok: false,
        code: 'blocked_legacy_project',
        message: `VITE_SUPABASE_ANON_KEY JWT targets blocked legacy project ref (${blockedInJwtRef.join(', ')}). Only ${expectedRef} is allowed.`,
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

export function validateSupabaseProjectConfig(input = {}) {
  const rawUrl = readString(input.url);
  const rawAnonKey = readString(input.anonKey);
  const requireHttps = Boolean(input.requireHttps);
  const allowPlaceholder = Boolean(input.allowPlaceholder);
  const expectedRef = readString(input.expectedProjectRef || EXPECTED_SUPABASE_PROJECT_REF).toLowerCase();

  // Unconditional block: retired project ref is forbidden even in dev/placeholder modes.
  const blockedInUrl = findBlockedSupabaseRefs(rawUrl);
  if (blockedInUrl.length > 0) {
    return {
      ok: false,
      code: 'blocked_legacy_project',
      message: `Blocked retired Supabase project ref detected in VITE_SUPABASE_URL (${blockedInUrl.join(', ')}). Only ${expectedRef} is allowed.`,
      projectRef: blockedInUrl[0],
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
  const isUrlPlaceholder = PLACEHOLDER_URL_PATTERNS.some((p) => loweredUrl.includes(p));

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

export function assertSupabaseBuildConfig(input = {}) {
  const result = validateSupabaseProjectConfig(input);
  if (!result.ok) {
    throw new Error(`[Meow Supabase Guard] ${result.message} (code: ${result.code})`);
  }
  return result;
}

function listJsFilesRecursively(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...listJsFilesRecursively(fullPath));
    } else if (entry.isFile() && /\.(m?js|html|json)$/i.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

/**
 * Verifies built web/APK asset files:
 * - Zero occurrences of any blocked legacy project ref (mmwfbktpxvbruaoibjbw)
 * - Zero occurrences of sb_secret_* keys
 * - When requireExpectedRef is true (default), confirms expected ref is embedded
 *   and zero foreign *.supabase.co project refs exist.
 */
export function verifyAssetsSupabaseRefs(assetsDir, options = {}) {
  const {
    expectedProjectRef = EXPECTED_SUPABASE_PROJECT_REF,
    requireExpectedRef = true,
  } = options;
  const expectedRefLower = readString(expectedProjectRef).toLowerCase();
  const files = listJsFilesRecursively(assetsDir);

  if (files.length === 0) {
    return {
      ok: false,
      code: 'no_assets',
      message: `No built assets found in '${assetsDir}'.`,
      foundRefs: [],
      blockedRefs: [],
      foreignRefs: [],
    };
  }

  const foundRefsSet = new Set();
  const blockedRefsSet = new Set();
  let secretKeyFound = false;

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, 'utf8');
    if (/\bsb_secret_[A-Za-z0-9._-]{8,}/i.test(content)) {
      secretKeyFound = true;
    }
    for (const blockedRef of findBlockedSupabaseRefs(content)) {
      blockedRefsSet.add(blockedRef);
    }
    ANY_SUPABASE_HOST_IN_BUNDLE_REGEX.lastIndex = 0;
    let match = ANY_SUPABASE_HOST_IN_BUNDLE_REGEX.exec(content);
    while (match) {
      const ref = match[1].toLowerCase();
      if (ref) foundRefsSet.add(ref);
      match = ANY_SUPABASE_HOST_IN_BUNDLE_REGEX.exec(content);
    }
  }

  const foundRefs = Array.from(foundRefsSet).sort();
  const blockedRefs = Array.from(blockedRefsSet).sort();
  const foreignRefs = foundRefs.filter(
    (ref) => ref !== expectedRefLower && ref !== 'ci-placeholder' && ref !== 'example'
  );

  if (secretKeyFound) {
    return {
      ok: false,
      code: 'forbidden_service_role_key',
      message: 'Backend secret key pattern (sb_secret_*) detected inside built assets.',
      foundRefs,
      blockedRefs,
      foreignRefs,
    };
  }

  if (blockedRefs.length > 0) {
    return {
      ok: false,
      code: 'blocked_ref_in_assets',
      message: `Blocked legacy Supabase project ref(s) found in built assets: ${blockedRefs.join(', ')}.`,
      foundRefs,
      blockedRefs,
      foreignRefs,
    };
  }

  if (requireExpectedRef) {
    if (!foundRefsSet.has(expectedRefLower)) {
      return {
        ok: false,
        code: 'expected_ref_missing_in_assets',
        message: `Expected Supabase project host '${expectedRefLower}.supabase.co' was not embedded in built assets (${assetsDir}).`,
        foundRefs,
        blockedRefs,
        foreignRefs,
      };
    }

    if (foreignRefs.length > 0) {
      return {
        ok: false,
        code: 'foreign_ref_in_assets',
        message: `Unexpected foreign Supabase project ref(s) found in built assets: ${foreignRefs.join(', ')}. Only '${expectedRefLower}' is allowed.`,
        foundRefs,
        blockedRefs,
        foreignRefs,
      };
    }
  }

  return {
    ok: true,
    code: 'ok',
    message: requireExpectedRef
      ? `Verified '${expectedRefLower}.supabase.co' embedded cleanly with zero blocked, foreign, or secret keys.`
      : 'Verified zero blocked legacy Supabase refs or secret keys in built assets.',
    foundRefs,
    blockedRefs,
    foreignRefs,
  };
}

function runCli() {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'validate-env';

  if (cmd === 'validate-env') {
    const requireHttps = args.includes('--require-https');
    const allowPlaceholder = args.includes('--allow-placeholder');
    const result = validateSupabaseProjectConfig({
      url: process.env.VITE_SUPABASE_URL,
      anonKey: process.env.VITE_SUPABASE_ANON_KEY,
      requireHttps,
      allowPlaceholder,
    });
    if (!result.ok) {
      console.error(`::error::[Meow Supabase Guard] ${result.message} (code: ${result.code})`);
      process.exit(1);
    }
    console.log(`[Meow Supabase Guard] ${result.message}`);
    if (result.warning) {
      console.log(`[Meow Supabase Guard] NOTE: ${result.warning}`);
    }
    return;
  }

  if (cmd === 'verify-dist' || cmd === 'verify-no-blocked') {
    const targetDir = args[1] || path.resolve('dist/assets');
    const requireExpectedRef = cmd === 'verify-dist';
    const result = verifyAssetsSupabaseRefs(targetDir, { requireExpectedRef });
    if (!result.ok) {
      console.error(`::error::[Meow Supabase Guard] ${result.message} (code: ${result.code})`);
      process.exit(1);
    }
    console.log(`[Meow Supabase Guard] ${result.message}`);
    return;
  }

  console.error(`Unknown command: ${cmd}. Use validate-env | verify-dist | verify-no-blocked.`);
  process.exit(2);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runCli();
}
