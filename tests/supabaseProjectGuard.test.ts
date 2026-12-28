import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BLOCKED_SUPABASE_PROJECT_REFS as NODE_BLOCKED_REFS,
  EXPECTED_SUPABASE_PROJECT_REF as NODE_EXPECTED_REF,
  EXPECTED_SUPABASE_URL as NODE_EXPECTED_URL,
  assertSupabaseBuildConfig,
  extractSupabaseProjectRef,
  validateSupabaseAnonKey as validateNodeAnonKey,
  validateSupabaseProjectConfig,
  verifyAssetsSupabaseRefs,
} from '../scripts/supabaseProjectConfig.mjs';
import {
  BLOCKED_SUPABASE_REF_FINGERPRINTS,
  EXPECTED_SUPABASE_PROJECT_REF as WEB_EXPECTED_REF,
  EXPECTED_SUPABASE_URL as WEB_EXPECTED_URL,
  fingerprintSupabaseRef,
  validateSupabaseAnonKey as validateWebAnonKey,
  validateSupabaseProjectConfig as validateWebSupabaseConfig,
} from '../src/config/supabaseProject.ts';
import { classifyChangedFiles } from '../scripts/classify-release-change.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

function makeFixtureJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = 'fixture_unsigned_sig';
  return `${header}.${body}.${sig}`;
}

const VALID_ANON_JWT = makeFixtureJwt({
  iss: 'supabase',
  ref: 'xpqddjbccaqqygrmhkme',
  role: 'anon',
});
const VALID_PUBLISHABLE_KEY = 'sb_publishable_fixtureToken123456';
const FORBIDDEN_SECRET_KEY = 'sb_secret_fixtureBackendOnly123456';
const SERVICE_ROLE_JWT = makeFixtureJwt({
  iss: 'supabase',
  ref: 'xpqddjbccaqqygrmhkme',
  role: 'service_role',
});
const SUPABASE_ADMIN_JWT = makeFixtureJwt({
  iss: 'supabase',
  ref: 'xpqddjbccaqqygrmhkme',
  role: 'supabase_admin',
});
const AUTHENTICATED_ROLE_JWT = makeFixtureJwt({
  iss: 'supabase',
  ref: 'xpqddjbccaqqygrmhkme',
  role: 'authenticated',
});
const LEGACY_REF_JWT = makeFixtureJwt({
  iss: 'supabase',
  ref: 'mmwfbktpxvbruaoibjbw',
  role: 'anon',
});
const FOREIGN_REF_JWT = makeFixtureJwt({
  iss: 'supabase',
  ref: 'otherprojectref12345',
  role: 'anon',
});
const MISSING_REF_JWT = makeFixtureJwt({
  iss: 'supabase',
  role: 'anon',
});

describe('Supabase project guard (xpqddjbccaqqygrmhkme enforcement)', () => {
  it('keeps browser-safe config and Node CI guard constants in sync with zero Node imports or raw legacy ref literal in browser module', () => {
    expect(WEB_EXPECTED_REF).toBe('xpqddjbccaqqygrmhkme');
    expect(NODE_EXPECTED_REF).toBe(WEB_EXPECTED_REF);
    expect(NODE_EXPECTED_URL).toBe(WEB_EXPECTED_URL);
    expect(NODE_BLOCKED_REFS).toContain('mmwfbktpxvbruaoibjbw');
    expect(Array.from(BLOCKED_SUPABASE_REF_FINGERPRINTS)).toEqual(
      NODE_BLOCKED_REFS.map((ref) => fingerprintSupabaseRef(ref))
    );

    const browserModuleSource = fs.readFileSync(
      path.join(ROOT, 'src/config/supabaseProject.ts'),
      'utf8'
    );
    expect(browserModuleSource).not.toContain('node:');
    expect(browserModuleSource).not.toContain('process.env');
    expect(browserModuleSource).not.toContain('mmwfbktpxvbruaoibjbw');
  });

  it('unconditionally blocks legacy project ref mmwfbktpxvbruaoibjbw even with allowPlaceholder', () => {
    const oldUrlRes = validateSupabaseProjectConfig({
      url: 'https://mmwfbktpxvbruaoibjbw.supabase.co',
      anonKey: VALID_ANON_JWT,
      requireHttps: true,
      allowPlaceholder: true,
    });
    expect(oldUrlRes.ok).toBe(false);
    expect(oldUrlRes.code).toBe('blocked_legacy_project');

    const oldWebRes = validateWebSupabaseConfig({
      url: 'https://mmwfbktpxvbruaoibjbw.supabase.co/rest/v1/',
      anonKey: VALID_ANON_JWT,
    });
    expect(oldWebRes.ok).toBe(false);
    expect(oldWebRes.code).toBe('blocked_legacy_project');

    expect(() =>
      assertSupabaseBuildConfig({
        url: 'https://mmwfbktpxvbruaoibjbw.supabase.co',
        anonKey: VALID_ANON_JWT,
        requireHttps: true,
      })
    ).toThrow(/mmwfbktpxvbruaoibjbw/);
  });

  it('accepts valid anon JWT and modern sb_publishable_* keys in both Node and browser guards with honest offline limits', () => {
    for (const [label, fn] of [
      ['node', validateNodeAnonKey],
      ['web', validateWebAnonKey],
    ] as const) {
      const jwtRes = fn(VALID_ANON_JWT);
      expect(jwtRes.ok, `${label} valid anon jwt`).toBe(true);
      expect(jwtRes.keyType).toBe('jwt_anon');
      expect(jwtRes.jwtRef).toBe('xpqddjbccaqqygrmhkme');
      expect(jwtRes.jwtRole).toBe('anon');
      expect(jwtRes.warning).toMatch(/signature/i);

      const pubRes = fn(VALID_PUBLISHABLE_KEY);
      expect(pubRes.ok, `${label} valid publishable key`).toBe(true);
      expect(pubRes.keyType).toBe('publishable');
      expect(pubRes.warning).toMatch(/offline/i);
    }

    const fullJwt = validateSupabaseProjectConfig({
      url: 'https://xpqddjbccaqqygrmhkme.supabase.co/rest/v1/',
      anonKey: VALID_ANON_JWT,
      requireHttps: true,
    });
    expect(fullJwt.ok).toBe(true);
    expect(fullJwt.projectRef).toBe('xpqddjbccaqqygrmhkme');
    expect(fullJwt.normalizedUrl).toBe('https://xpqddjbccaqqygrmhkme.supabase.co');
    expect(extractSupabaseProjectRef(fullJwt.normalizedUrl)).toBe('xpqddjbccaqqygrmhkme');

    const fullPub = validateWebSupabaseConfig({
      url: 'https://xpqddjbccaqqygrmhkme.supabase.co',
      anonKey: VALID_PUBLISHABLE_KEY,
      requireHttps: true,
    });
    expect(fullPub.ok).toBe(true);
    expect(fullPub.keyType).toBe('publishable');
  });

  it('rejects service_role, sb_secret_*, wrong JWT ref/role, legacy JWT ref, malformed keys, and unknown formats in both Node and browser guards', () => {
    const cases: Array<{ key: string; expectedCode: string; allowPlaceholder?: boolean }> = [
      { key: FORBIDDEN_SECRET_KEY, expectedCode: 'forbidden_service_role_key', allowPlaceholder: true },
      { key: SERVICE_ROLE_JWT, expectedCode: 'forbidden_service_role_key', allowPlaceholder: true },
      { key: SUPABASE_ADMIN_JWT, expectedCode: 'forbidden_service_role_key' },
      { key: AUTHENTICATED_ROLE_JWT, expectedCode: 'invalid_jwt_role' },
      { key: LEGACY_REF_JWT, expectedCode: 'blocked_legacy_project', allowPlaceholder: true },
      { key: FOREIGN_REF_JWT, expectedCode: 'jwt_ref_mismatch' },
      { key: MISSING_REF_JWT, expectedCode: 'missing_jwt_ref' },
      { key: 'notA.validJwt.token', expectedCode: 'invalid_jwt_key' },
      { key: 'sb_publishable_short', expectedCode: 'invalid_publishable_key' },
      { key: 'sb_publishable_has space here', expectedCode: 'invalid_publishable_key' },
      { key: 'unrecognized_random_key_value', expectedCode: 'invalid_anon_key_format' },
    ];

    for (const [label, fn] of [
      ['node', validateNodeAnonKey],
      ['web', validateWebAnonKey],
    ] as const) {
      for (const tc of cases) {
        const res = fn(tc.key, { allowPlaceholder: tc.allowPlaceholder });
        expect(res.ok, `${label} must reject ${tc.expectedCode}`).toBe(false);
        expect(res.code, `${label} code for ${tc.expectedCode}`).toBe(tc.expectedCode);
      }
    }

    // Even when URL is empty, secret key / legacy ref must still be explicitly rejected
    expect(
      validateSupabaseProjectConfig({ url: '', anonKey: FORBIDDEN_SECRET_KEY }).code
    ).toBe('forbidden_service_role_key');
    expect(
      validateWebSupabaseConfig({ url: '', anonKey: LEGACY_REF_JWT }).code
    ).toBe('blocked_legacy_project');
  });

  it('rejects missing, placeholder, non-https, and foreign Supabase URLs while allowing explicit CI placeholder mode', () => {
    expect(validateSupabaseProjectConfig({ url: '', anonKey: '' }).code).toBe('missing_config');
    expect(
      validateSupabaseProjectConfig({
        url: 'https://your-project-id.supabase.co',
        anonKey: 'your-supabase-anon-key',
      }).code
    ).toBe('placeholder_config');
    expect(
      validateSupabaseProjectConfig({
        url: 'http://xpqddjbccaqqygrmhkme.supabase.co',
        anonKey: VALID_ANON_JWT,
        requireHttps: true,
      }).code
    ).toBe('https_required');
    expect(
      validateSupabaseProjectConfig({
        url: 'https://abcdefghijklmnopqrst.supabase.co',
        anonKey: VALID_ANON_JWT,
        requireHttps: true,
      }).code
    ).toBe('project_ref_mismatch');
    expect(
      validateSupabaseProjectConfig({
        url: 'https://ci-placeholder.supabase.co',
        anonKey: 'ci-placeholder-anon-key',
        requireHttps: true,
        allowPlaceholder: true,
      }).ok
    ).toBe(true);
  });

  it('verifies built assets contain expected host and zero blocked, foreign, or sb_secret_* keys', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-guard-test-'));
    try {
      const okFile = path.join(tmpDir, 'index.js');
      fs.writeFileSync(okFile, 'const u = "https://xpqddjbccaqqygrmhkme.supabase.co";');
      expect(verifyAssetsSupabaseRefs(tmpDir).ok).toBe(true);

      fs.writeFileSync(okFile, 'const u = "https://mmwfbktpxvbruaoibjbw.supabase.co";');
      const blockedRes = verifyAssetsSupabaseRefs(tmpDir);
      expect(blockedRes.ok).toBe(false);
      expect(blockedRes.code).toBe('blocked_ref_in_assets');

      fs.writeFileSync(okFile, 'const u = "https://otherprojectref12345.supabase.co";');
      const missingRes = verifyAssetsSupabaseRefs(tmpDir);
      expect(missingRes.ok).toBe(false);
      expect(missingRes.code).toBe('expected_ref_missing_in_assets');

      fs.writeFileSync(
        okFile,
        'const a = "https://xpqddjbccaqqygrmhkme.supabase.co"; const b = "https://otherprojectref12345.supabase.co";'
      );
      const foreignRes = verifyAssetsSupabaseRefs(tmpDir);
      expect(foreignRes.ok).toBe(false);
      expect(foreignRes.code).toBe('foreign_ref_in_assets');

      fs.writeFileSync(
        okFile,
        'const a = "https://xpqddjbccaqqygrmhkme.supabase.co"; const p = "https://ci-placeholder.supabase.co"; const e = "https://example.supabase.co";'
      );
      const placeholderLeakRes = verifyAssetsSupabaseRefs(tmpDir);
      expect(placeholderLeakRes.ok).toBe(false);
      expect(placeholderLeakRes.code).toBe('foreign_ref_in_assets');
      expect(placeholderLeakRes.foreignRefs).toEqual(['ci-placeholder', 'example']);

      fs.writeFileSync(
        okFile,
        `const a = "https://xpqddjbccaqqygrmhkme.supabase.co"; const k = "${FORBIDDEN_SECRET_KEY}";`
      );
      const secretRes = verifyAssetsSupabaseRefs(tmpDir);
      expect(secretRes.ok).toBe(false);
      expect(secretRes.code).toBe('forbidden_service_role_key');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps placeholder *.supabase.co literals out of browser guard source while still classifying them', async () => {
    const browserGuardSource = fs.readFileSync(
      path.join(ROOT, 'src/config/supabaseProject.ts'),
      'utf8'
    );
    expect(browserGuardSource).not.toContain('ci-placeholder.supabase.co');
    expect(browserGuardSource).not.toContain('example.supabase.co');

    const browserGuard = await import('../src/config/supabaseProject.ts');
    expect(
      browserGuard.validateSupabaseProjectConfig({
        url: 'https://ci-placeholder.supabase.co',
        anonKey: 'ci-placeholder-anon-key',
        requireHttps: true,
        allowPlaceholder: false,
      }).code
    ).toBe('placeholder_config');
    expect(
      browserGuard.validateSupabaseProjectConfig({
        url: 'https://example.supabase.co',
        anonKey: 'ci-placeholder-anon-key',
        requireHttps: true,
        allowPlaceholder: false,
      }).code
    ).toBe('placeholder_config');
    expect(
      browserGuard.validateSupabaseProjectConfig({
        url: 'https://ci-placeholder.supabase.co',
        anonKey: 'ci-placeholder-anon-key',
        requireHttps: true,
        allowPlaceholder: true,
      }).ok
    ).toBe(true);
  });

  it('wires Vite, GitHub workflows, pinned SHAs, OTA classification, and deploy_staging.sh consistently', () => {
    const viteConfig = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
    expect(viteConfig).toContain('supabaseProjectGuardPlugin');
    expect(viteConfig).toContain('verifyAssetsSupabaseRefs');

    const debugWf = fs.readFileSync(
      path.join(ROOT, '.github/workflows/android-debug-apk.yml'),
      'utf8'
    );
    expect(debugWf).toContain('node scripts/supabaseProjectConfig.mjs validate-env');
    expect(debugWf).toContain('node scripts/supabaseProjectConfig.mjs verify-dist dist/assets');
    expect(debugWf).toContain("if: steps.firebase.outputs.has_google_services == 'true'");
    expect(debugWf).toContain('RESULT=APK_SUPABASE_OK');

    const releaseWf = fs.readFileSync(
      path.join(ROOT, '.github/workflows/android-release-apk.yml'),
      'utf8'
    );
    expect(releaseWf).toContain('node scripts/supabaseProjectConfig.mjs validate-env --require-https');
    expect(releaseWf).toContain('node scripts/supabaseProjectConfig.mjs verify-dist dist/assets');
    expect(releaseWf).toContain('EXPECTED_SHA256');
    expect(releaseWf).toContain('apksigner');
    expect(releaseWf).toContain('process.env.INPUT_CHANNEL');
    expect(releaseWf).not.toContain('const channel = "${{ inputs.channel }}"');
    expect(releaseWf).toContain('RESULT=RELEASE_APK_VERIFIED');
    expect(releaseWf).not.toContain('Remove google-services.json from the workspace');
    expect(releaseWf).toContain(
      'peaceiris/actions-gh-pages@4f9cc6602d3f66b9c108549d475ec49e8ef4d45e'
    );

    const otaWf = fs.readFileSync(path.join(ROOT, '.github/workflows/ota-update.yml'), 'utf8');
    expect(otaWf).toContain('node scripts/supabaseProjectConfig.mjs validate-env --require-https');
    expect(otaWf).toContain('node scripts/supabaseProjectConfig.mjs verify-dist dist/assets');
    expect(otaWf).toContain(
      'peaceiris/actions-gh-pages@4f9cc6602d3f66b9c108549d475ec49e8ef4d45e'
    );

    const ciWf = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-quality.yml'), 'utf8');
    expect(ciWf).toContain('actions/checkout@11d5960a326750d5838078e36cf38b85af677262');
    expect(ciWf).toContain('MEOW_ALLOW_UNCONFIGURED_BUILD');
    expect(ciWf).toContain('verify-no-blocked dist/assets');

    const deploySh = fs.readFileSync(
      path.join(ROOT, 'supabase/foundation/deploy_staging.sh'),
      'utf8'
    );
    expect(deploySh).toContain('"008_attachment_ownership_hardening.sql"');

    const classifyRes = classifyChangedFiles(['scripts/supabaseProjectConfig.mjs']);
    expect(classifyRes.classification).toBe('ota_eligible');
    expect(classifyRes.shouldDeployOta).toBe(true);
  });
});
