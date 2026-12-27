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
  validateSupabaseProjectConfig,
  verifyAssetsSupabaseRefs,
} from '../scripts/supabaseProjectConfig.mjs';
import {
  BLOCKED_SUPABASE_REF_FINGERPRINTS,
  EXPECTED_SUPABASE_PROJECT_REF as WEB_EXPECTED_REF,
  EXPECTED_SUPABASE_URL as WEB_EXPECTED_URL,
  fingerprintSupabaseRef,
  validateSupabaseProjectConfig as validateWebSupabaseConfig,
} from '../src/config/supabaseProject.ts';
import { classifyChangedFiles } from '../scripts/classify-release-change.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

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
      anonKey: 'anon-fixture-value-12345',
      requireHttps: true,
      allowPlaceholder: true,
    });
    expect(oldUrlRes.ok).toBe(false);
    expect(oldUrlRes.code).toBe('blocked_legacy_project');

    const oldWebRes = validateWebSupabaseConfig({
      url: 'https://mmwfbktpxvbruaoibjbw.supabase.co/rest/v1/',
      anonKey: 'anon-fixture-value-12345',
    });
    expect(oldWebRes.ok).toBe(false);
    expect(oldWebRes.code).toBe('blocked_legacy_project');

    expect(() =>
      assertSupabaseBuildConfig({
        url: 'https://mmwfbktpxvbruaoibjbw.supabase.co',
        anonKey: 'anon-fixture-value-12345',
        requireHttps: true,
      })
    ).toThrow(/mmwfbktpxvbruaoibjbw/);
  });

  it('rejects missing, placeholder, non-https, and foreign Supabase project refs', () => {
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
        anonKey: 'anon-fixture-value-12345',
        requireHttps: true,
      }).code
    ).toBe('https_required');
    expect(
      validateSupabaseProjectConfig({
        url: 'https://abcdefghijklmnopqrst.supabase.co',
        anonKey: 'anon-fixture-value-12345',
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

  it('accepts and normalizes the expected project URL', () => {
    const res = validateSupabaseProjectConfig({
      url: 'https://xpqddjbccaqqygrmhkme.supabase.co/rest/v1/',
      anonKey: 'anon-fixture-value-12345',
      requireHttps: true,
    });
    expect(res.ok).toBe(true);
    expect(res.projectRef).toBe('xpqddjbccaqqygrmhkme');
    expect(res.normalizedUrl).toBe('https://xpqddjbccaqqygrmhkme.supabase.co');
    expect(extractSupabaseProjectRef(res.normalizedUrl)).toBe('xpqddjbccaqqygrmhkme');
  });

  it('verifies built assets contain expected host and zero blocked/foreign refs', () => {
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
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('wires Vite, GitHub workflows, OTA classification, and deploy_staging.sh consistently', () => {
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

    const otaWf = fs.readFileSync(path.join(ROOT, '.github/workflows/ota-update.yml'), 'utf8');
    expect(otaWf).toContain('node scripts/supabaseProjectConfig.mjs validate-env --require-https');
    expect(otaWf).toContain('node scripts/supabaseProjectConfig.mjs verify-dist dist/assets');

    const ciWf = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-quality.yml'), 'utf8');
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
