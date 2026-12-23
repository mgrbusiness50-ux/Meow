import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MEOW_P1_CONFIRMED_LEGAL_URLS,
  MEOW_P1_STAGING_TARGET,
  P1_FOUNDATION_TABLES,
} from '../src/config/foundationTypes';
import { INITIAL_EGYPT_GEO_NODES } from '../src/data/egyptGeoData';
import { CAT_BREEDS, DOG_BREEDS } from '../src/data/egyptLocations';

const ROOT = process.cwd();
const SCHEMA_PATH = path.join(ROOT, 'supabase/foundation/001_p1_foundation_schema.sql');
const SEED_PATH = path.join(ROOT, 'supabase/foundation/002_p1_reference_seed.sql');
const README_PATH = path.join(ROOT, 'supabase/foundation/README.md');

const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
const seedSql = fs.readFileSync(SEED_PATH, 'utf8');
const readmeMd = fs.readFileSync(README_PATH, 'utf8');

function extractArrayItems(fileRelPath: string, regex: RegExp): string[] {
  const content = fs.readFileSync(path.join(ROOT, fileRelPath), 'utf8');
  const match = content.match(regex);
  expect(match, `Expected pattern match in ${fileRelPath}`).not.toBeNull();
  return [...match![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

function escapeSqlLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function countGeoInsertsByLevel(sql: string): Record<string, number> {
  const counts: Record<string, number> = {};
  const levelBlocks = sql.split(/-- 12\.\d+ Level: /).slice(1);
  for (const block of levelBlocks) {
    const headerMatch = block.match(/^(\w+) \((\d+) rows\)/);
    if (!headerMatch) continue;
    const [, level, declaredCount] = headerMatch;
    counts[level] = Number(declaredCount);
  }
  return counts;
}

describe('P1 Foundation SQL & Types Verification', () => {
  it('exists with transactional BEGIN/COMMIT blocks and documentation', () => {
    expect(schemaSql.includes('BEGIN;')).toBe(true);
    expect(schemaSql.trim().endsWith('COMMIT;')).toBe(true);
    expect(seedSql.includes('BEGIN;')).toBe(true);
    expect(seedSql.trim().endsWith('COMMIT;')).toBe(true);
    expect(readmeMd.includes('xpqddjbccaqqygrmhkme')).toBe(true);
    expect(readmeMd.includes('لم يُنفَّذ أي SQL')).toBe(true);
  });

  it('targets meow-staging metadata only and contains zero secrets or legacy tokens', () => {
    expect(MEOW_P1_STAGING_TARGET.projectName).toBe('meow-staging');
    expect(MEOW_P1_STAGING_TARGET.projectRef).toBe('xpqddjbccaqqygrmhkme');
    expect(MEOW_P1_STAGING_TARGET.projectUrl).toBe('https://xpqddjbccaqqygrmhkme.supabase.co');

    const combined = `${schemaSql}\n${seedSql}\n${readmeMd}`;
    expect(combined).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/);
    expect(combined).not.toMatch(/sb_secret_[A-Za-z0-9_-]+/);
    expect(combined).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    expect(combined).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY\s*=/);
    expect(combined).not.toMatch(/postgres:\/\/[^'"\s]+:[^'"\s]+@/);
  });

  it('defines all 14 P1 tables with RLS enabled and Default-Deny REVOKE', () => {
    expect(P1_FOUNDATION_TABLES).toHaveLength(14);
    for (const table of P1_FOUNDATION_TABLES) {
      expect(
        schemaSql.includes(`CREATE TABLE IF NOT EXISTS public.${table}`),
        `Missing CREATE TABLE for ${table}`
      ).toBe(true);
      expect(
        schemaSql.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`),
        `Missing ENABLE ROW LEVEL SECURITY for ${table}`
      ).toBe(true);
      expect(
        schemaSql.includes(`public.${table}`),
        `Missing table reference for ${table}`
      ).toBe(true);
    }

    const revokeBlockMatch = schemaSql.match(
      /REVOKE ALL ON TABLE([\s\S]*?)FROM PUBLIC, anon, authenticated;/
    );
    expect(revokeBlockMatch).not.toBeNull();
    for (const table of P1_FOUNDATION_TABLES) {
      expect(
        revokeBlockMatch![1].includes(`public.${table}`),
        `Missing REVOKE ALL for ${table}`
      ).toBe(true);
    }
  });

  it('grants zero write permissions to anon/authenticated and keeps internal tables service_role only', () => {
    expect(schemaSql).not.toMatch(/GRANT\s+(?:ALL|INSERT|UPDATE|DELETE)[^;]*\b(?:anon|authenticated)\b/i);

    const clientSelectMatch = schemaSql.match(
      /GRANT SELECT ON TABLE([\s\S]*?)TO anon, authenticated;/
    );
    expect(clientSelectMatch).not.toBeNull();
    expect(clientSelectMatch![1]).not.toContain('public.schema_metadata');
    expect(clientSelectMatch![1]).not.toContain('public.app_config_versions');

    expect(schemaSql).not.toMatch(/CREATE POLICY\s+schema_metadata_/);
    expect(schemaSql).not.toMatch(/CREATE POLICY\s+app_config_versions_/);
  });

  it('hardens all SQL functions with empty search_path and enforces immutability on app_config_versions', () => {
    const fnCount = (schemaSql.match(/CREATE OR REPLACE FUNCTION\s+public\./g) ?? []).length;
    const searchPathCount = (schemaSql.match(/SET search_path = ''/g) ?? []).length;
    expect(fnCount).toBe(6);
    expect(searchPathCount).toBe(fnCount);

    expect(schemaSql).toContain('trg_app_config_versions_immutable');
    expect(schemaSql).toContain('BEFORE UPDATE OR DELETE ON public.app_config_versions');
    expect(schemaSql).toContain('app_config_no_secret_keys_chk');
    expect(schemaSql).toContain("c.is_public = true");
  });

  it('contains no user email column in P1 schema', () => {
    expect(schemaSql).not.toMatch(/^\s*email\s+text\b/m);
  });

  it('seeds confirmed legal URLs as public and support recipient email as private', () => {
    expect(MEOW_P1_CONFIRMED_LEGAL_URLS.privacyPolicy).toBe(
      'https://meow-website.mgrbusiness50.workers.dev/privacy'
    );
    expect(MEOW_P1_CONFIRMED_LEGAL_URLS.termsOfService).toBe(
      'https://meow-website.mgrbusiness50.workers.dev/terms'
    );

    expect(seedSql).toContain(
      `('legal',  'privacy_policy_url',            '"${MEOW_P1_CONFIRMED_LEGAL_URLS.privacyPolicy}"'::jsonb, 'string', 'رابط سياسة الخصوصية المعتمد', true,`
    );
    expect(seedSql).toContain(
      `('legal',  'terms_of_service_url',          '"${MEOW_P1_CONFIRMED_LEGAL_URLS.termsOfService}"'::jsonb,   'string', 'رابط الشروط والأحكام المعتمد', true,`
    );
    expect(seedSql).toContain(
      `('global', 'support_email_recipient',       '"mgrbusiness50@gmail.com"'::jsonb,                                'string', 'بريد استلام البلاغات ورسائل الدعم (خاص بالخادم فقط)', false,`
    );
  });

  it('keeps future sections coming_soon and all feature flags disabled', () => {
    for (const activeSection of ['mating', 'adoption', 'chat']) {
      expect(seedSql).toMatch(new RegExp(`\\('${activeSection}',[\\s\\S]{0,160}'active'`));
    }
    for (const futureSection of ['clinics', 'store', 'rescue']) {
      expect(seedSql).toMatch(
        new RegExp(`\\('${futureSection}',[\\s\\S]{0,180}'coming_soon',\\s*'${futureSection}',\\s*\\d+,\\s*false`)
      );
    }

    const flags = [
      'stickers_enabled',
      'ads_enabled',
      'health_records_ui_enabled',
      'flexible_group_subset_enabled',
      'apple_login_enabled',
    ];
    for (const flag of flags) {
      expect(seedSql).toMatch(new RegExp(`\\('${flag}',\\s*'[^']+',\\s*false,\\s*0,`));
    }
  });

  it('seeds every single CAT_BREED (27) and DOG_BREED (26) verbatim', () => {
    expect(CAT_BREEDS).toHaveLength(27);
    expect(DOG_BREEDS).toHaveLength(26);
    for (const breed of [...CAT_BREEDS, ...DOG_BREEDS]) {
      expect(
        seedSql.includes(`'${escapeSqlLiteral(breed)}'`),
        `Missing breed in seed SQL: ${breed}`
      ).toBe(true);
    }
  });

  it('seeds all 18 PERSONALITY_TRAITS, 5 REPORT_REASONS, and 5 support categories verbatim', () => {
    const traits = extractArrayItems(
      'src/ui/views/OnboardingView.ts',
      /export const PERSONALITY_TRAITS = \[([\s\S]*?)\];/
    );
    expect(traits).toHaveLength(18);
    for (const trait of traits) {
      expect(seedSql.includes(`'${escapeSqlLiteral(trait)}'`), `Missing trait: ${trait}`).toBe(true);
    }

    const reportReasonsSrc = fs.readFileSync(
      path.join(ROOT, 'src/ui/components/BlockMenu.ts'),
      'utf8'
    );
    const reportMatch = reportReasonsSrc.match(/const REPORT_REASONS[^=]*= \[([\s\S]*?)\];/);
    expect(reportMatch).not.toBeNull();
    const reportIds = [...reportMatch![1].matchAll(/id:\s*'([^']+)'/g)].map((m) => m[1]);
    expect(reportIds).toHaveLength(5);
    for (const id of reportIds) {
      expect(seedSql.includes(`('${id}',`), `Missing report reason code: ${id}`).toBe(true);
    }

    const contactSrc = fs.readFileSync(
      path.join(ROOT, 'src/ui/views/ContactView.ts'),
      'utf8'
    );
    const chipsMatch = contactSrc.match(/const SUBJECT_QUICK_CHIPS[^=]*= \[([\s\S]*?)\];/);
    expect(chipsMatch).not.toBeNull();
    const categories = [...chipsMatch![1].matchAll(/category:\s*'([^']+)'/g)].map((m) => m[1]);
    expect(categories).toHaveLength(5);
    for (const category of categories) {
      expect(seedSql.includes(`('${category}',`), `Missing support category: ${category}`).toBe(true);
    }
  });

  it('seeds all 6 color families matching getColorFamilies() in src/state.ts', () => {
    const expectedFamilies = ['white', 'grey', 'orange', 'brown', 'black', 'pattern'];
    for (const family of expectedFamilies) {
      expect(seedSql.includes(`('${family}',`), `Missing color family: ${family}`).toBe(true);
    }
    const stateSrc = fs.readFileSync(path.join(ROOT, 'src/state.ts'), 'utf8');
    for (const family of expectedFamilies) {
      expect(stateSrc.includes(`key: '${family}'`)).toBe(true);
    }
  });

  it('seeds all 518 INITIAL_EGYPT_GEO_NODES in MVCC-safe per-level order with zero orphans', () => {
    expect(schemaSql).toContain("'country'");
    const levelCounts = countGeoInsertsByLevel(seedSql);
    expect(levelCounts).toEqual({
      country: 1,
      governorate: 27,
      markaz: 87,
      city: 213,
      village: 190,
    });
    const totalDeclared = Object.values(levelCounts).reduce((a, b) => a + b, 0);
    expect(totalDeclared).toBe(INITIAL_EGYPT_GEO_NODES.length);

    const levelOrder = ['country', 'governorate', 'markaz', 'city', 'village'];
    const declaredOrder = [...seedSql.matchAll(/-- 12\.\d+ Level: (\w+)/g)].map((m) => m[1]);
    expect(declaredOrder).toEqual(levelOrder);

    const nodeIds = new Set(INITIAL_EGYPT_GEO_NODES.map((n) => n.id));
    expect(nodeIds.size).toBe(INITIAL_EGYPT_GEO_NODES.length);
    for (const node of INITIAL_EGYPT_GEO_NODES) {
      expect(
        seedSql.includes(`('${escapeSqlLiteral(node.id)}',`),
        `Missing geo node code: ${node.id}`
      ).toBe(true);
      if (node.parentId) {
        expect(nodeIds.has(node.parentId), `Orphan geo node: ${node.id}`).toBe(true);
      } else {
        expect(node.level).toBe('country');
      }
    }
  });
});
