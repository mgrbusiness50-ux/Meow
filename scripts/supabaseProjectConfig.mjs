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

const SUPABASE_HOST_REGEX = /^([a-z0-9-]+)\.supabase\.co$/i;
const ANY_SUPABASE_HOST_IN_BUNDLE_REGEX = /([a-z0-9-]+)\.supabase\.co/gi;

function readString(value) {
  return typeof value === 'string' ? value.trim() : '';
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
    };
  }

  const blockedInKey = findBlockedSupabaseRefs(rawAnonKey);
  if (blockedInKey.length > 0) {
    return {
      ok: false,
      code: 'blocked_legacy_project',
      message: `Blocked retired Supabase project ref detected in VITE_SUPABASE_ANON_KEY (${blockedInKey.join(', ')}).`,
      projectRef: blockedInKey[0],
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

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, 'utf8');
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
      ? `Verified '${expectedRefLower}.supabase.co' embedded cleanly with zero blocked or foreign Supabase refs.`
      : 'Verified zero blocked legacy Supabase refs in built assets.',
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
