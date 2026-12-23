import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { P1_FOUNDATION_TABLES } from '../src/config/foundationTypes';
import {
  DELETED_USER_DISPLAY_NAME,
  P2_DOMAIN_TABLES,
  resolveMessageSenderDisplayName,
} from '../src/config/domainTypes';

const ROOT = process.cwd();
const P1_SCHEMA_PATH = path.join(ROOT, 'supabase/foundation/001_p1_foundation_schema.sql');
const P2_SCHEMA_PATH = path.join(ROOT, 'supabase/foundation/003_p2_domain_schema.sql');
const README_PATH = path.join(ROOT, 'supabase/foundation/README.md');

const p1Sql = fs.readFileSync(P1_SCHEMA_PATH, 'utf8');
const p2Sql = fs.readFileSync(P2_SCHEMA_PATH, 'utf8');
const readmeMd = fs.readFileSync(README_PATH, 'utf8');

function extractTableBlock(sql: string, tableName: string): string {
  const re = new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tableName}\\s*\\(([\\s\\S]*?)\\);`);
  const match = sql.match(re);
  expect(match, `Table block not found for public.${tableName}`).not.toBeNull();
  return match![1];
}

function countOccurrences(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length;
}

describe('P2 Domain Database Schema, Security & Contracts', () => {
  it('wraps SQL in BEGIN/COMMIT with balanced $$ blocks and zero secrets', () => {
    expect(p2Sql.includes('BEGIN;')).toBe(true);
    expect(p2Sql.trim().endsWith('COMMIT;')).toBe(true);

    const dollarQuoteCount = countOccurrences(p2Sql, /\$\$/g);
    expect(dollarQuoteCount % 2).toBe(0);

    expect(p2Sql).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/);
    expect(p2Sql).not.toMatch(/sb_secret_[A-Za-z0-9_-]+/);
    expect(p2Sql).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    expect(p2Sql).not.toMatch(/postgres:\/\/[^'"\s]+:[^'"\s]+@/);
  });

  it('has zero table collisions with P1 and defines all 18 P2 tables with RLS & REVOKE', () => {
    expect(P2_DOMAIN_TABLES).toHaveLength(18);
    const p1Set = new Set<string>(P1_FOUNDATION_TABLES);
    for (const table of P2_DOMAIN_TABLES) {
      expect(p1Set.has(table), `Table ${table} collides with P1`).toBe(false);
      expect(p2Sql.includes(`CREATE TABLE IF NOT EXISTS public.${table}`)).toBe(true);
      expect(p2Sql.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`)).toBe(true);
    }

    const revokeBlock = p2Sql.match(
      /REVOKE ALL ON TABLE([\s\S]*?)FROM PUBLIC, anon, authenticated;/
    );
    expect(revokeBlock).not.toBeNull();
    for (const table of P2_DOMAIN_TABLES) {
      expect(revokeBlock![1].includes(`public.${table}`), `Missing REVOKE ALL for ${table}`).toBe(
        true
      );
    }
  });

  it('does not create operational tables for disabled future sections or stickers', () => {
    for (const forbidden of [
      'clinics',
      'store_products',
      'store_orders',
      'rescue_cases',
      'ads',
      'ad_campaigns',
      'user_custom_stickers',
    ]) {
      expect(p2Sql).not.toContain(`CREATE TABLE IF NOT EXISTS public.${forbidden}`);
    }
    expect(p2Sql).toContain("WHERE key = 'stickers_enabled'");
    expect(p2Sql).toContain("RAISE EXCEPTION 'stickers_feature_disabled'");
  });

  it('grants zero write permissions to anon and never creates duplicated email/privacy columns', () => {
    expect(p2Sql).not.toMatch(/GRANT\s+(?:ALL|INSERT|UPDATE|DELETE)[^;]*\banon\b/i);

    const profilesBlock = extractTableBlock(p2Sql, 'profiles');
    expect(profilesBlock).not.toMatch(/^\s*email\b/m);
    expect(profilesBlock).not.toMatch(/\bprivacy_mode\b/);
    expect(profilesBlock).not.toMatch(/\bshow_phone_only_after_approval\b/);
    expect(profilesBlock).not.toMatch(/^\s*role\s+text\b/m);
    expect(profilesBlock).toContain('show_phone_in_profile boolean NOT NULL DEFAULT false');

    const privateBlock = extractTableBlock(p2Sql, 'user_private_details');
    expect(privateBlock).not.toMatch(/^\s*email\b/m);
    expect(privateBlock).toContain('phone text NOT NULL DEFAULT');

    // Phone must never be granted to anon
    const anonGrant = p2Sql.match(/GRANT SELECT ON TABLE([\s\S]*?)TO anon;/);
    expect(anonGrant).not.toBeNull();
    expect(anonGrant![1]).not.toContain('public.user_private_details');
    expect(anonGrant![1]).not.toContain('public.pet_health_records');
    expect(anonGrant![1]).not.toContain('public.messages');
    expect(anonGrant![1]).not.toContain('public.reports');
    expect(anonGrant![1]).not.toContain('public.support_messages');
  });

  it('references valid existing P1 foundation tables for all lookup foreign keys', () => {
    const p1Refs = [
      'pet_species',
      'pet_breeds',
      'pet_colors',
      'pet_personality_traits',
      'health_statuses',
      'vaccination_statuses',
      'geo_locations',
      'report_reasons',
      'support_categories',
    ];
    for (const ref of p1Refs) {
      expect(p1Sql).toContain(`CREATE TABLE IF NOT EXISTS public.${ref}`);
      expect(p2Sql).toContain(`REFERENCES public.${ref}(id)`);
    }
  });

  it('protects chat history, attachments, reports, and support from CASCADE deletion on user removal', () => {
    const convBlock = extractTableBlock(p2Sql, 'conversations');
    expect(convBlock).toContain('user_a_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL');
    expect(convBlock).toContain('user_b_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL');
    expect(convBlock).toContain('request_id uuid NOT NULL REFERENCES public.contact_requests(id) ON DELETE RESTRICT');

    const msgBlock = extractTableBlock(p2Sql, 'messages');
    expect(msgBlock).toContain('conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE RESTRICT');
    expect(msgBlock).toContain('sender_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL');
    expect(msgBlock).toContain('sender_is_deleted boolean NOT NULL DEFAULT false');

    const attBlock = extractTableBlock(p2Sql, 'message_attachments');
    expect(attBlock).toContain('message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE RESTRICT');

    const reportsBlock = extractTableBlock(p2Sql, 'reports');
    expect(reportsBlock).toContain('reporter_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL');
    expect(reportsBlock).toContain('target_user_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL');

    const supportBlock = extractTableBlock(p2Sql, 'support_messages');
    expect(supportBlock).toContain('user_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL');
  });

  it('enforces frozen read-only chat on account deletion in DB triggers, RLS, and TypeScript helper', () => {
    expect(p2Sql).toContain('trg_profiles_before_delete_freeze_chats');
    expect(p2Sql).toContain('freeze_conversations_for_deleted_user');
    expect(p2Sql).toContain("frozen_reason = 'participant_deleted'");
    expect(p2Sql).toContain("RAISE EXCEPTION 'conversation_frozen_read_only'");
    expect(p2Sql).toContain('AND c.is_frozen = false');
    expect(p2Sql).toContain("AND cr.status = 'accepted'");
    expect(p2Sql).toContain('enforce_message_update_policy()\nRETURNS trigger\nLANGUAGE plpgsql\nSECURITY INVOKER');

    // Private chat starts strictly from accepted contact request
    expect(p2Sql).toContain('trg_contact_requests_accept_conv');
    expect(p2Sql).toContain("NEW.status = 'accepted'");
    expect(p2Sql).toContain("OLD.status = 'pending'");

    // Neutral sender display identity
    expect(DELETED_USER_DISPLAY_NAME).toBe('مستخدم غير متاح');
    expect(
      resolveMessageSenderDisplayName({ is_system: false, sender_id: null, sender_is_deleted: true }, 'أحمد')
    ).toBe('مستخدم غير متاح');
    expect(
      resolveMessageSenderDisplayName({ is_system: false, sender_id: 'u-1', sender_is_deleted: true }, 'أحمد')
    ).toBe('مستخدم غير متاح');
    expect(
      resolveMessageSenderDisplayName({ is_system: true, sender_id: null, sender_is_deleted: false }, 'ignored')
    ).toBe('Meow');
    expect(
      resolveMessageSenderDisplayName({ is_system: false, sender_id: 'u-2', sender_is_deleted: false }, 'سارة')
    ).toBe('سارة');
  });

  it('supports oldest-first default listing order, composite message pagination, and idempotency', () => {
    expect(p2Sql).toContain('idx_pets_listing_oldest_first');
    expect(p2Sql).toContain('ON public.pets (status, created_at ASC, id ASC)');
    expect(p2Sql).toContain('idx_pets_listing_newest_first');
    expect(p2Sql).toContain('ORDER BY p.created_at ASC, p.id ASC');
    expect(p2Sql).toContain('ORDER BY p.created_at DESC, p.id DESC');

    expect(p2Sql).toContain('idx_messages_conv_cursor');
    expect(p2Sql).toContain('ON public.messages (conversation_id, created_at DESC, id DESC)');
    expect(p2Sql).toContain('uq_messages_conv_client_id');
  });

  it('hardens every SQL function with empty search_path and restricts privileged RPCs', () => {
    const fnCount = countOccurrences(p2Sql, /CREATE OR REPLACE FUNCTION\s+public\./g);
    const searchPathCount = countOccurrences(p2Sql, /SET search_path = ''/g);
    expect(fnCount).toBeGreaterThanOrEqual(15);
    expect(searchPathCount).toBe(fnCount);

    expect(p2Sql).toContain(
      'REVOKE ALL ON FUNCTION public.freeze_conversations_for_deleted_user(uuid) FROM PUBLIC, anon, authenticated;'
    );
    expect(p2Sql).toContain(
      'REVOKE ALL ON FUNCTION public.get_owner_phone_if_allowed(uuid) FROM PUBLIC, anon;'
    );
    expect(p2Sql).toContain(
      'REVOKE ALL ON FUNCTION public.are_users_blocked(uuid, uuid) FROM PUBLIC, anon;'
    );
  });

  it('safely guards Supabase Realtime publication and documents known P1/P2 gaps', () => {
    expect(p2Sql).toContain("IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN");
    expect(p2Sql).toContain("ALTER PUBLICATION supabase_realtime ADD TABLE public.%I");

    expect(readmeMd).toContain('003_p2_domain_schema.sql');
    expect(readmeMd).toContain('report_reasons.applicable_targets');
    expect(readmeMd).toContain('flexible_group_subset_enabled = false');
    expect(readmeMd).toContain('لا يُعد إثباتًا لنجاح التشغيل الفعلي');
  });
});
