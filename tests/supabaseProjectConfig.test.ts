import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  EXPECTED_SUPABASE_URL,
  assertSupabaseBuildConfig,
  validateSupabaseAnonKey,
  validateSupabaseProjectConfig,
  verifyAssetsSupabaseRefs,
} from '../scripts/supabaseProjectConfig.mjs';

const OLD_SUPABASE_URL = 'https://mmwfbktpxvbruaoibjbw.supabase.co';
const PUBLISHABLE_KEY = 'sb_publishable_dummy_key_123456';

function b64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function fakeJwtWithRef(ref: string, role = 'anon'): string {
  return `eyJhbGciOiJIUzI1NiJ9.${b64urlJson({ ref, role })}.signature`;
}

function makeTempAssets(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-supabase-dist-'));
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

describe('supabaseProjectConfig env validation', () => {
  it('rejects the legacy Supabase project URL', () => {
    const result = validateSupabaseProjectConfig({
      url: OLD_SUPABASE_URL,
      anonKey: PUBLISHABLE_KEY,
      requireHttps: true,
    });
    expect(result.ok).toBe(false);
    expect(result.code).toBe('blocked_legacy_project');
    expect(result.message).toContain('xpqddjbccaqqygrmhkme');
  });

  it('accepts the expected Supabase URL with a publishable key', () => {
    const result = validateSupabaseProjectConfig({
      url: EXPECTED_SUPABASE_URL,
      anonKey: PUBLISHABLE_KEY,
      requireHttps: true,
    });
    expect(result.ok).toBe(true);
    expect(result.projectRef).toBe('xpqddjbccaqqygrmhkme');
  });

  it('requires URL and key unless placeholders are allowed', () => {
    expect(validateSupabaseProjectConfig({}).code).toBe('missing_config');
    expect(
      validateSupabaseProjectConfig({
        url: 'https://your-project-id.supabase.co',
        anonKey: 'your-supabase-anon-key',
        allowPlaceholder: true,
      }).ok
    ).toBe(true);
  });

  it('allows CI placeholder config only when allowPlaceholder is set', () => {
    expect(
      validateSupabaseProjectConfig({
        url: 'https://ci-placeholder.supabase.co',
        anonKey: 'ci-placeholder-anon-key',
      }).code
    ).toBe('placeholder_config');
    const result = validateSupabaseProjectConfig({
      url: 'https://ci-placeholder.supabase.co',
      anonKey: 'ci-placeholder-anon-key',
      allowPlaceholder: true,
    });
    expect(result.ok).toBe(true);
    expect(result.code).toBe('placeholder_allowed');
  });

  it('rejects an anon key that belongs to a different project ref', () => {
    const result = validateSupabaseAnonKey(fakeJwtWithRef('otherprojectref12345'));
    expect(result.ok).toBe(false);
    expect(result.code).toBe('jwt_ref_mismatch');
    expect(result.message).toContain('otherprojectref12345');
  });

  it('accepts an anon key with the expected project ref', () => {
    const result = validateSupabaseAnonKey(fakeJwtWithRef('xpqddjbccaqqygrmhkme'));
    expect(result.ok).toBe(true);
    expect(result.jwtRef).toBe('xpqddjbccaqqygrmhkme');
  });

  it('assertSupabaseBuildConfig throws for the legacy URL', () => {
    expect(() =>
      assertSupabaseBuildConfig({
        url: OLD_SUPABASE_URL,
        anonKey: PUBLISHABLE_KEY,
        requireHttps: true,
      })
    ).toThrow(/mmwfbktpxvbruaoibjbw/);
  });
});

describe('supabaseProjectConfig dist verification', () => {
  it('fails when only a legacy Supabase URL is embedded in built assets', () => {
    const dir = makeTempAssets({ 'index.js': `const url = "${OLD_SUPABASE_URL}";` });
    const result = verifyAssetsSupabaseRefs(dir);
    expect(result.ok).toBe(false);
    expect(result.code).toBe('blocked_ref_in_assets');
    expect(result.blockedRefs).toContain('mmwfbktpxvbruaoibjbw');
  });

  it('passes when only the expected Supabase URL is embedded in built assets', () => {
    const dir = makeTempAssets({ 'index.js': `const url = "${EXPECTED_SUPABASE_URL}";` });
    const result = verifyAssetsSupabaseRefs(dir);
    expect(result.ok).toBe(true);
    expect(result.foreignRefs).toEqual([]);
  });

  it('fails when the expected Supabase URL is missing from built assets', () => {
    const dir = makeTempAssets({ 'index.js': 'console.log("no supabase here");' });
    const result = verifyAssetsSupabaseRefs(dir);
    expect(result.ok).toBe(false);
    expect(result.code).toBe('expected_ref_missing_in_assets');
  });
});

describe('supabaseProjectConfig workflow wiring', () => {
  it('build workflows verify the Supabase project config in dist', () => {
    const releaseYml = fs.readFileSync(
      path.join(process.cwd(), '.github/workflows/android-release-apk.yml'),
      'utf8'
    );
    expect(releaseYml).toContain('node scripts/supabaseProjectConfig.mjs verify-dist dist/assets');
  });

  it('vite config enforces the Supabase project env for production builds', () => {
    const viteConfig = fs.readFileSync(path.join(process.cwd(), 'vite.config.ts'), 'utf8');
    expect(viteConfig).toContain("from './scripts/supabaseProjectConfig.mjs'");
    expect(viteConfig).toContain('supabaseProjectGuardPlugin');
  });
});
