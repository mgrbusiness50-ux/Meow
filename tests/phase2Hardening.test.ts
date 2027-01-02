import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Conversation } from '../src/types.ts';

vi.mock('npm:@supabase/supabase-js@2.49.1', () => ({
  createClient: vi.fn(),
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '99999999-9999-4999-8999-999999999999';
const CONV_ID = '33333333-3333-4333-8333-333333333333';
const PET_ID = '44444444-4444-4444-8444-444444444444';

function makeUuid(index: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`;
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe('Phase 2 Hardening Verification', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    document.body.innerHTML = '';
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('1. Paginates messages with composite (created_at, id) cursor without dropping same-timestamp ties and preserves them on refresh', async () => {
    const TIE_TS = '2026-12-01T10:02:00.000Z';
    const allMessages = [
      { id: '00000000-0000-4000-8000-000000000001', conversation_id: CONV_ID, sender_id: USER_ID, is_system: false, type: 'text', text: 'oldest', status: 'read', created_at: '2026-12-01T10:01:00.000Z' },
      { id: '00000000-0000-4000-8000-000000000002', conversation_id: CONV_ID, sender_id: OTHER_ID, is_system: false, type: 'text', text: 'tie-a', status: 'read', created_at: TIE_TS },
      { id: '00000000-0000-4000-8000-000000000003', conversation_id: CONV_ID, sender_id: USER_ID, is_system: false, type: 'text', text: 'tie-b', status: 'read', created_at: TIE_TS },
      { id: '00000000-0000-4000-8000-000000000004', conversation_id: CONV_ID, sender_id: OTHER_ID, is_system: false, type: 'text', text: 'tie-c', status: 'read', created_at: TIE_TS },
      { id: '00000000-0000-4000-8000-000000000005', conversation_id: CONV_ID, sender_id: USER_ID, is_system: false, type: 'text', text: 'newest', status: 'sent', created_at: '2026-12-01T10:03:00.000Z' },
    ];

    const observedOrFilters: string[] = [];

    const mockClient = {
      auth: {
        onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
        getSession: vi.fn(async () => ({ data: { session: null } })),
      },
      from: () => {
        let orFilter: string | null = null;
        const orders: Array<{ col: string; ascending: boolean }> = [];
        const q: Record<string, unknown> = {
          select: () => q,
          eq: () => q,
          is: () => q,
          or: (expr: string) => {
            orFilter = expr;
            observedOrFilters.push(expr);
            return q;
          },
          order: (col: string, opts?: { ascending?: boolean }) => {
            orders.push({ col, ascending: Boolean(opts?.ascending) });
            return q;
          },
          maybeSingle: async () => ({ data: null, error: null }),
          limit: async (n: number) => {
            let rows = [...allMessages];
            if (orFilter) {
              const match = orFilter.match(
                /created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.lt\.([^)]+)\)/
              );
              if (match) {
                const cursorTs = match[1];
                const cursorId = match[3];
                rows = rows.filter(
                  (r) => r.created_at < cursorTs || (r.created_at === cursorTs && r.id < cursorId)
                );
              }
            }
            rows.sort((a, b) => {
              if (a.created_at !== b.created_at) {
                return b.created_at.localeCompare(a.created_at);
              }
              return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
            });
            expect(orders).toEqual([
              { col: 'created_at', ascending: false },
              { col: 'id', ascending: false },
            ]);
            return { data: rows.slice(0, n), error: null };
          },
        };
        return q;
      },
      storage: { from: () => ({ createSignedUrl: vi.fn() }) },
    };

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockClient,
    }));

    const { fetchConversationMessagesInSupabase } = await import(
      '../src/services/supabaseDataService.ts'
    );

    // Page 1 (limit 2): should return tie-c and newest, with oldestCursor pointing to tie-c
    const page1 = await fetchConversationMessagesInSupabase(CONV_ID, USER_ID, { limit: 2 });
    expect(page1.success).toBe(true);
    expect(page1.hasMore).toBe(true);
    expect((page1.data || []).map((m) => m.text)).toEqual(['tie-c', 'newest']);
    expect(page1.oldestCursor).toEqual({
      createdAt: TIE_TS,
      id: '00000000-0000-4000-8000-000000000004',
    });

    // Page 2 (limit 2): before tie-c must still include tie-a and tie-b (same created_at!)
    const page2 = await fetchConversationMessagesInSupabase(CONV_ID, USER_ID, {
      limit: 2,
      beforeCursor: page1.oldestCursor,
    });
    expect(page2.success).toBe(true);
    expect(page2.hasMore).toBe(true);
    expect((page2.data || []).map((m) => m.text)).toEqual(['tie-a', 'tie-b']);
    expect(observedOrFilters[0]).toBe(
      `created_at.lt.${TIE_TS},and(created_at.eq.${TIE_TS},id.lt.00000000-0000-4000-8000-000000000004)`
    );

    // Page 3 (limit 2): before tie-a returns oldest
    const page3 = await fetchConversationMessagesInSupabase(CONV_ID, USER_ID, {
      limit: 2,
      beforeCursor: page2.oldestCursor,
    });
    expect(page3.success).toBe(true);
    expect(page3.hasMore).toBe(false);
    expect((page3.data || []).map((m) => m.text)).toEqual(['oldest']);

    // Verify StateManager preserves loaded equal-timestamp older messages across active refresh (limit=100 boundary)
    // Add 98 extra newer messages so total = 103; active refresh (limit 100) returns newest 100 (tie-b..newest+98)
    // leaving tie-a (same created_at as tie-b, smaller id) and oldest before the fetched cursor
    for (let i = 6; i <= 103; i += 1) {
      allMessages.push({
        id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        conversation_id: CONV_ID,
        sender_id: USER_ID,
        is_system: false,
        type: 'text',
        text: `msg-${i}`,
        status: 'sent',
        created_at: `2026-12-01T11:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`,
      });
    }

    const { state } = await import('../src/state.ts');
    const internal = state as unknown as {
      supabaseSession: unknown;
      supabaseAuthUserId: string | null;
      user: { id: string; name: string };
      conversations: Conversation[];
      conversationHasMoreById: Map<string, boolean>;
      conversationOldestCursorById: Map<string, { createdAt: string; id: string }>;
      refreshActiveConversationMessagesInSupabase: (id: string) => Promise<void>;
    };
    internal.supabaseSession = { user: { id: USER_ID } };
    internal.supabaseAuthUserId = USER_ID;
    internal.user = { id: USER_ID, name: 'عمر' };
    internal.conversations = [
      {
        id: CONV_ID,
        requestId: makeUuid(99),
        otherUserId: OTHER_ID,
        otherUserName: 'كريم',
        otherUserAvatar: '',
        petId: PET_ID,
        petName: 'بسبوس',
        petPhoto: '',
        petType: 'mating',
        lastMessage: 'msg-103',
        lastMessageTime: 'الآن',
        unreadCount: 0,
        ownerPrivacy: 'private',
        messages: [...(page3.data || []), ...(page2.data || [])],
      },
    ];
    internal.conversationHasMoreById.set(CONV_ID, false);
    internal.conversationOldestCursorById.set(CONV_ID, {
      createdAt: '2026-12-01T10:01:00.000Z',
      id: '00000000-0000-4000-8000-000000000001',
    });

    await internal.refreshActiveConversationMessagesInSupabase(CONV_ID);
    const syncedConv = internal.conversations[0];
    // Refresh returned 100 msgs starting from tie-c (id ...004), and retained oldest, tie-a, tie-b!
    expect(syncedConv.messages.slice(0, 5).map((m) => m.text)).toEqual([
      'oldest',
      'tie-a',
      'tie-b',
      'tie-c',
      'newest',
    ]);
    expect(syncedConv.messages).toHaveLength(103);
    expect(internal.conversationOldestCursorById.get(CONV_ID)).toEqual({
      createdAt: '2026-12-01T10:01:00.000Z',
      id: '00000000-0000-4000-8000-000000000001',
    });
  });

  it('2. Scales Realtime subscriptions beyond 100 and 800 conversations without truncation and re-subscribes on conversation change', async () => {
    const channelSubscriptions: Array<{ name: string; filters: Array<Record<string, unknown>> }> = [];
    const removeChannelSpy = vi.fn(async () => 'ok');
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});

    const mockClient = {
      auth: {
        onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
        getSession: vi.fn(async () => ({ data: { session: null } })),
      },
      channel: vi.fn((name: string) => {
        const entry = { name, filters: [] as Array<Record<string, unknown>> };
        channelSubscriptions.push(entry);
        const ch = {
          on: (_type: string, filterObj: Record<string, unknown>) => {
            entry.filters.push(filterObj);
            return ch;
          },
          subscribe: (cb?: (status: string) => void) => {
            cb?.('SUBSCRIBED');
            return ch;
          },
        };
        return ch;
      }),
      removeChannel: removeChannelSpy,
    };

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => mockClient,
    }));

    const { subscribeToSupabaseWorkspaceRealtime } = await import(
      '../src/services/supabaseDataService.ts'
    );

    // 105 conversations -> 1 channel, 2 chunked filters (100 + 5), all 105 IDs present
    const convIds105 = Array.from({ length: 105 }, (_, i) => makeUuid(i + 1));
    const unsub105 = subscribeToSupabaseWorkspaceRealtime(USER_ID, vi.fn(), {
      conversationIds: convIds105,
    });
    await flushMicrotasks();

    expect(channelSubscriptions).toHaveLength(1);
    const insertFilters105 = channelSubscriptions[0].filters.filter(
      (f) => f.table === 'messages' && f.event === 'INSERT'
    );
    expect(insertFilters105).toHaveLength(2);
    const subscribedIds105 = insertFilters105.flatMap((f) =>
      String(f.filter).replace(/^conversation_id=in\.\(/, '').replace(/\)$/, '').split(',')
    );
    expect(new Set(subscribedIds105).size).toBe(105);
    expect(infoSpy).toHaveBeenCalledWith('[Meow Realtime] SUBSCRIBED');
    unsub105();
    expect(removeChannelSpy).toHaveBeenCalledTimes(1);

    // 850 conversations -> primary channel (8 chunks = 800) + 1 shard channel (1 chunk = 50)
    channelSubscriptions.length = 0;
    const convIds850 = Array.from({ length: 850 }, (_, i) => makeUuid(i + 1));
    const unsub850 = subscribeToSupabaseWorkspaceRealtime(USER_ID, vi.fn(), {
      conversationIds: convIds850,
    });
    await flushMicrotasks();

    expect(channelSubscriptions).toHaveLength(2);
    expect(channelSubscriptions[1].name).toMatch(/_msg_1$/);
    const allInsertFilters850 = channelSubscriptions.flatMap((c) =>
      c.filters.filter((f) => f.table === 'messages' && f.event === 'INSERT')
    );
    expect(allInsertFilters850).toHaveLength(9);
    const subscribedIds850 = allInsertFilters850.flatMap((f) =>
      String(f.filter).replace(/^conversation_id=in\.\(/, '').replace(/\)$/, '').split(',')
    );
    expect(new Set(subscribedIds850).size).toBe(850);
    unsub850();

    // StateManager.ensureWorkspaceRealtime auto-resubscribes when conversationIds set changes
    channelSubscriptions.length = 0;
    const { state } = await import('../src/state.ts');
    const internal = state as unknown as {
      supabaseSession: unknown;
      supabaseAuthUserId: string | null;
      conversations: Conversation[];
      ensureWorkspaceRealtime: (uid: string, force?: boolean) => void;
    };
    internal.supabaseSession = { user: { id: USER_ID } };
    internal.supabaseAuthUserId = USER_ID;
    internal.conversations = [
      {
        id: CONV_ID,
        requestId: makeUuid(1000),
        otherUserId: OTHER_ID,
        otherUserName: 'ندى',
        otherUserAvatar: '',
        petId: PET_ID,
        petName: 'مشمش',
        petPhoto: '',
        petType: 'mating',
        lastMessage: '',
        lastMessageTime: 'الآن',
        unreadCount: 0,
        ownerPrivacy: 'private',
        messages: [],
      },
    ];
    internal.ensureWorkspaceRealtime(USER_ID);
    await flushMicrotasks();
    const initialChannelCount = channelSubscriptions.length;
    expect(initialChannelCount).toBe(1);

    // Calling again with same conversations does NOT resubscribe
    internal.ensureWorkspaceRealtime(USER_ID);
    await flushMicrotasks();
    expect(channelSubscriptions.length).toBe(initialChannelCount);

    // Adding a second conversation automatically triggers re-subscription without force=true
    const CONV_2 = makeUuid(1001);
    internal.conversations = [
      ...internal.conversations,
      {
        ...internal.conversations[0],
        id: CONV_2,
        requestId: makeUuid(1002),
      },
    ];
    internal.ensureWorkspaceRealtime(USER_ID);
    await flushMicrotasks();
    expect(channelSubscriptions.length).toBe(initialChannelCount + 1);
    const latestInsertFilter = channelSubscriptions[channelSubscriptions.length - 1].filters.find(
      (f) => f.table === 'messages' && f.event === 'INSERT'
    );
    expect(String(latestInsertFilter?.filter)).toContain(CONV_ID);
    expect(String(latestInsertFilter?.filter)).toContain(CONV_2);
  });

  it('3. Requires register_my_push_token RPC and refuses non-atomic direct user_push_tokens upsert fallback', async () => {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const fallbackUpserts: Array<Record<string, unknown>> = [];
    let rpcMode: 'ok' | 'missing' = 'ok';

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        rpc: async (fn: string, args: Record<string, unknown>) => {
          rpcCalls.push({ fn, args });
          if (rpcMode === 'ok') {
            return { data: true, error: null };
          }
          return {
            data: null,
            error: {
              code: 'PGRST202',
              message: 'Could not find the function public.register_my_push_token',
            },
          };
        },
        from: () => ({
          upsert: async (payload: Record<string, unknown>) => {
            fallbackUpserts.push(payload);
            return { error: null };
          },
        }),
      }),
    }));

    const pushSvc = await import('../src/services/pushNotificationService.ts');
    pushSvc.setCachedAndroidPushTokenForTests(null);

    const okViaRpc = await pushSvc.upsertPushTokenInSupabase({
      userId: USER_ID,
      token: 'fcm-token-rpc-1234567890',
      platform: 'android',
    });
    expect(okViaRpc).toBe(true);
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe('register_my_push_token');
    expect(rpcCalls[0].args.p_token).toBe('fcm-token-rpc-1234567890');
    expect(fallbackUpserts).toHaveLength(0);

    // Must fail closed rather than falling back to non-atomic legacy upsert
    rpcMode = 'missing';
    const okWhenMissing = await pushSvc.upsertPushTokenInSupabase({
      userId: OTHER_ID,
      token: 'fcm-token-fallback-1234567890',
      platform: 'android',
    });
    expect(okWhenMissing).toBe(false);
    expect(fallbackUpserts).toHaveLength(0);
  });

  it('4. Traverses nested storage subfolders and drains storage_cleanup_queue in delete-account and admin-moderation', async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
    process.env.ACCOUNT_DELETION_OTP_SECRET = 'otp-pepper-secret-test';

    const removedByBucket: Array<{ bucket: string; paths: string[] }> = [];
    const queueUpdatedIds: string[] = [];

    const adminClient = {
      storage: {
        from: (bucket: string) => ({
          list: async (prefix: string) => {
            if (bucket === 'pet-photos' && prefix === `${USER_ID}/${PET_ID}`) {
              return { data: [{ id: 'file-1', name: 'cat.jpg' }], error: null };
            }
            if (bucket === 'pet-photos' && prefix === USER_ID) {
              return { data: [{ id: null, name: PET_ID }], error: null };
            }
            return { data: [], error: null };
          },
          remove: async (paths: string[]) => {
            removedByBucket.push({ bucket, paths });
            return { error: null };
          },
        }),
      },
      from: (table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: ADMIN_ID, deleted_at: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'user_role_assignments') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({
                  data: [{ user_id: ADMIN_ID, role_id: 'role-admin', is_active: true, expires_at: null, revoked_at: null }],
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'admin_roles') {
          return {
            select: () => ({
              in: async () => ({
                data: [{ id: 'role-admin', code: 'admin', is_active: true }],
                error: null,
              }),
            }),
          };
        }
        if (table === 'pets') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { owner_id: USER_ID },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'storage_cleanup_queue') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  limit: async () => ({
                    data: [
                      {
                        id: 'queue-row-1',
                        bucket: 'chat-media',
                        object_path: `${CONV_ID}/${USER_ID}/voice.ogg`,
                        owner_user_id: USER_ID,
                        attempt_count: 0,
                      },
                      {
                        id: 'queue-row-2',
                        bucket: 'pet-photos',
                        object_path: `${USER_ID}/${PET_ID}/unreferenced.jpg`,
                        owner_user_id: USER_ID,
                        attempt_count: 0,
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
            update: () => ({
              in: async (_c: string, ids: string[]) => {
                queueUpdatedIds.push(...ids);
                return { error: null };
              },
            }),
          };
        }
        return {};
      },
      rpc: async () => ({ data: true, error: null }),
      auth: {
        admin: {
          deleteUser: async () => ({ error: null }),
        },
      },
    };

    const { handleAdminModerationRequest } = await import(
      '../supabase/functions/admin-moderation/index.ts'
    );

    const res = await handleAdminModerationRequest(
      new Request('https://fn.test/admin-moderation', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-jwt' },
        body: JSON.stringify({ action: 'delete_pet', petId: PET_ID, reason: 'policy' }),
      }),
      {
        createUserClient: () =>
          ({ auth: { getUser: async () => ({ data: { user: { id: ADMIN_ID } }, error: null }) } }) as never,
        createAdminClient: () => adminClient as never,
      }
    );

    expect(res.status).toBe(200);
    expect(removedByBucket).toContainEqual({
      bucket: 'pet-photos',
      paths: [`${USER_ID}/${PET_ID}/unreferenced.jpg`],
    });
    // Shared/unqueued pet-photos under `${USER_ID}/${PET_ID}` must NOT be deleted blindly
    expect(removedByBucket).not.toContainEqual({
      bucket: 'pet-photos',
      paths: [`${USER_ID}/${PET_ID}/cat.jpg`],
    });
    // delete_pet never deletes chat-media objects
    expect(removedByBucket).not.toContainEqual({
      bucket: 'chat-media',
      paths: [`${CONV_ID}/${USER_ID}/voice.ogg`],
    });
    expect(queueUpdatedIds).toEqual(['queue-row-2']);

    // Verify nested subfolder traversal works in delete-account for owned non-shared buckets (avatars),
    // while 'pet-photos' is NOT blindly deleted by prefix (only via storage_cleanup_queue).
    const delRemoved: Array<{ bucket: string; paths: string[] }> = [];
    const { handleDeleteAccountRequest } = await import(
      '../supabase/functions/delete-account/index.ts'
    );
    const cryptoNode = await import('node:crypto');
    const storedHash = cryptoNode
      .createHash('sha256')
      .update(`654321:${USER_ID}:${process.env.ACCOUNT_DELETION_OTP_SECRET}`)
      .digest('hex');

    const delAdminClient = {
      ...adminClient,
      storage: {
        from: (bucket: string) => ({
          list: async (prefix: string) => {
            if (bucket === 'avatars' && prefix === USER_ID) {
              return { data: [{ id: null, name: 'v1' }], error: null };
            }
            if (bucket === 'avatars' && prefix === `${USER_ID}/v1`) {
              return { data: [{ id: 'f-av', name: 'nested.webp' }], error: null };
            }
            if (bucket === 'pet-photos' && prefix === USER_ID) {
              return { data: [{ id: null, name: PET_ID }], error: null };
            }
            if (bucket === 'pet-photos' && prefix === `${USER_ID}/${PET_ID}`) {
              return { data: [{ id: 'f2', name: 'shared-pet.webp' }], error: null };
            }
            return { data: [], error: null };
          },
          remove: async (paths: string[]) => {
            delRemoved.push({ bucket, paths });
            return { error: null };
          },
        }),
      },
      from: (table: string) => {
        if (table === 'account_deletion_otps') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    otp_hash: storedHash,
                    attempts: 0,
                    expires_at: new Date(Date.now() + 60_000).toISOString(),
                  },
                  error: null,
                }),
              }),
            }),
            update: () => {
              const updateQuery = {
                eq: () => updateQuery,
                select: async () => ({ data: [{ user_id: USER_ID }], error: null }),
              };
              return updateQuery;
            },
            delete: () => {
              const delQuery = {
                eq: () => delQuery,
                select: async () => ({ data: [{ user_id: USER_ID }], error: null }),
              };
              return delQuery;
            },
          };
        }
        return adminClient.from(table);
      },
    };

    const delRes = await handleDeleteAccountRequest(
      new Request('https://fn.test/delete-account', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-jwt' },
        body: JSON.stringify({ action: 'confirm_delete', otp: '654321', acknowledged: true }),
      }),
      {
        createUserClient: () =>
          ({ auth: { getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }) } }) as never,
        createAdminClient: () => delAdminClient as never,
      }
    );

    expect(delRes.status).toBe(200);
    expect(delRemoved).toContainEqual({
      bucket: 'avatars',
      paths: [`${USER_ID}/v1/nested.webp`],
    });
    expect(delRemoved).not.toContainEqual({
      bucket: 'pet-photos',
      paths: [`${USER_ID}/${PET_ID}/shared-pet.webp`],
    });
  });

  it('5. Redesign SQL enforces safety invariants without blind cron/extension assumptions or data deletion', () => {
    const schemaSql = readFileSync(
      join(process.cwd(), 'supabase/redesign/001_clean_schema.sql'),
      'utf8'
    );
    const fnSql = readFileSync(
      join(process.cwd(), 'supabase/redesign/003_functions_triggers_and_workers.sql'),
      'utf8'
    );

    expect(fnSql).toContain('CREATE OR REPLACE FUNCTION public.register_my_push_token');
    expect(schemaSql).toContain('idx_messages_conv_created_desc');
    expect(fnSql).toContain('CREATE OR REPLACE FUNCTION public.enqueue_external_push_for_notification');
    expect(fnSql).toContain('IF NOT FOUND OR NOT COALESCE(notif_enabled, false) THEN');
    expect(fnSql).toContain('CREATE OR REPLACE FUNCTION public.requeue_retryable_push_outbox');
    expect(schemaSql).toContain('max_attempts integer NOT NULL DEFAULT 5');
    expect(schemaSql).toContain('CREATE EXTENSION IF NOT EXISTS pg_trgm');
    expect(schemaSql).toContain('EXCEPTION WHEN OTHERS THEN');
    expect(schemaSql).toContain('CREATE TABLE IF NOT EXISTS public.storage_cleanup_queue');
    expect(fnSql).toContain('enqueue_user_storage_paths_for_cleanup');
    expect(schemaSql + fnSql).not.toMatch(/^\s*SELECT\s+cron\.schedule\s*\(/im);
    expect(schemaSql + fnSql).not.toMatch(/DELETE\s+FROM\s+public\.(profiles|pets|messages|conversations)/i);
  });

  it('6. Enforces outbox max_attempts (5), next_retry_at backoff, UPDATE webhook loop protection, atomic claim, and dispatch-time block re-check', async () => {
    const {
      handlePushNotificationRequest,
      clearFcmOAuthTokenCacheForTests,
    } = await import('../supabase/functions/send-push-notification/index.ts');
    clearFcmOAuthTokenCacheForTests();

    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
    process.env.PUSH_WEBHOOK_SECRET = 'webhook-secret-xyz';
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      project_id: 'meow-proj',
      client_email: 'fcm@meow-proj.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
    });

    interface MockOutboxRow {
      id: string;
      status: string;
      attempt_count: number;
      max_attempts: number;
      next_retry_at: string | null;
      updated_at: string;
      last_error: string | null;
    }

    const outboxRows: Record<string, MockOutboxRow> = {
      'outbox-retry': {
        id: 'outbox-retry',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        next_retry_at: null,
        updated_at: new Date().toISOString(),
        last_error: null,
      },
      'outbox-blocked': {
        id: 'outbox-blocked',
        status: 'pending',
        attempt_count: 0,
        max_attempts: 5,
        next_retry_at: null,
        updated_at: new Date().toISOString(),
        last_error: null,
      },
      'outbox-stuck': {
        id: 'outbox-stuck',
        status: 'pending',
        attempt_count: 5,
        max_attempts: 5,
        next_retry_at: null,
        updated_at: new Date().toISOString(),
        last_error: null,
      },
    };
    let isBlockedPair = false;
    const sendCalls: string[] = [];

    const mockAdminClient = {
      from: (table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { deleted_at: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'user_private_details') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { notifications_enabled: true },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'blocked_users') {
          return {
            select: () => ({
              or: () => ({
                limit: async () => ({
                  data: isBlockedPair ? [{ blocker_id: USER_ID, blocked_id: OTHER_ID }] : [],
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'user_push_tokens') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: async () => ({
                    data: [{ id: 'tok-1', token: 'fcm-device-token-123456' }],
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === 'push_notification_outbox') {
          return {
            select: () => ({
              eq: (_col: string, id: string) => ({
                maybeSingle: async () => ({
                  data: outboxRows[id] ? { ...outboxRows[id] } : null,
                  error: null,
                }),
              }),
            }),
            update: (vals: Record<string, unknown>) => ({
              eq: (_col: string, id: string) => {
                const row = outboxRows[id];
                const applyUpdate = () => {
                  if (row) {
                    Object.assign(row, vals);
                    // Emulate trigger trg_push_outbox_retry_schedule
                    if (vals.status === 'failed') {
                      if (row.attempt_count >= row.max_attempts) {
                        row.next_retry_at = null;
                      } else {
                        row.next_retry_at = new Date(Date.now() + 60_000).toISOString();
                      }
                    } else if (vals.status === 'pending' || vals.status === 'processing') {
                      row.next_retry_at = null;
                    }
                  }
                  return { error: null };
                };
                return {
                  or: () => ({
                    select: async () => {
                      if (!row) return { data: [], error: null };
                      const now = Date.now();
                      const nextMs = row.next_retry_at ? Date.parse(row.next_retry_at) : Number.NaN;
                      const eligiblePending = row.status === 'pending';
                      const eligibleFailed =
                        row.status === 'failed' &&
                        row.attempt_count < row.max_attempts &&
                        (Number.isNaN(nextMs) || nextMs <= now);
                      if (!eligiblePending && !eligibleFailed) {
                        return { data: [], error: null };
                      }
                      Object.assign(row, vals);
                      return { data: [{ id, attempt_count: row.attempt_count }], error: null };
                    },
                  }),
                  then: (resolve: (v: unknown) => unknown) => Promise.resolve(applyUpdate()).then(resolve),
                };
              },
            }),
          };
        }
        return {};
      },
    };

    const makeRequest = (outboxId: string, extras: Record<string, unknown> = {}) =>
      new Request('https://fn.test/send-push-notification', {
        method: 'POST',
        headers: { 'x-webhook-secret': 'webhook-secret-xyz' },
        body: JSON.stringify({
          table: 'push_notification_outbox',
          ...extras,
          record: {
            id: outboxId,
            recipient_user_id: USER_ID,
            sender_user_id: OTHER_ID,
            event_type: 'new_message',
            title: 'رسالة',
            body: 'مرحبًا',
            ...((extras.record as Record<string, unknown>) || {}),
          },
        }),
      });

    // A) Simulate 5 failed FCM attempts with retry_not_due guard in between
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      if (attempt > 1) {
        // Premature call BEFORE next_retry_at must be rejected immediately
        const earlyRes = await handlePushNotificationRequest(makeRequest('outbox-retry'), {
          createAdminClient: () => mockAdminClient as never,
          mintAccessToken: async () => 'oauth-tok',
          sendFcmMessage: async () => {
            sendCalls.push('unexpected-early');
            return { ok: false, status: 503, errorMessage: 'unavailable' };
          },
        });
        expect(await earlyRes.json()).toMatchObject({ ok: true, skipped: 'retry_not_due' });

        // UPDATE webhook echo on status='failed' is also ignored without DB polling
        const echoRes = await handlePushNotificationRequest(
          makeRequest('outbox-retry', { type: 'UPDATE', record: { status: 'failed' } }),
          {
            createAdminClient: () => mockAdminClient as never,
            mintAccessToken: async () => 'oauth-tok',
          }
        );
        expect(await echoRes.json()).toMatchObject({ ok: true, skipped: 'non_pending_update_ignored' });

        // Fast-forward next_retry_at to due
        outboxRows['outbox-retry'].next_retry_at = new Date(Date.now() - 1000).toISOString();
      }

      const failRes = await handlePushNotificationRequest(makeRequest('outbox-retry'), {
        createAdminClient: () => mockAdminClient as never,
        mintAccessToken: async () => 'oauth-tok',
        sendFcmMessage: async () => {
          sendCalls.push(`attempt-${attempt}`);
          return { ok: false, status: 503, errorMessage: 'FCM transient 503' };
        },
      });
      expect(failRes.status).toBe(502);
      expect(outboxRows['outbox-retry'].attempt_count).toBe(attempt);
    }

    // Attempt 6 MUST be blocked permanently by max_attempts (5)
    expect(sendCalls).toHaveLength(5);
    const sixthRes = await handlePushNotificationRequest(makeRequest('outbox-retry'), {
      createAdminClient: () => mockAdminClient as never,
      mintAccessToken: async () => 'oauth-tok',
      sendFcmMessage: async () => {
        sendCalls.push('unexpected-6');
        return { ok: true, status: 200 };
      },
    });
    expect(await sixthRes.json()).toMatchObject({ ok: true, skipped: 'max_attempts_reached' });
    expect(sendCalls).toHaveLength(5);
    expect(outboxRows['outbox-retry'].attempt_count).toBe(5);

    // B) Dispatch-time block check skips push cleanly if users became blocked after enqueue
    isBlockedPair = true;
    const blockedRes = await handlePushNotificationRequest(makeRequest('outbox-blocked'), {
      createAdminClient: () => mockAdminClient as never,
      mintAccessToken: async () => 'oauth-tok',
      sendFcmMessage: async () => {
        sendCalls.push('unexpected-blocked');
        return { ok: true, status: 200 };
      },
    });
    expect(await blockedRes.json()).toMatchObject({ ok: true, skipped: 'blocked_users' });
    expect(outboxRows['outbox-blocked'].status).toBe('skipped');
    expect(outboxRows['outbox-blocked'].last_error).toBe('blocked_users');

    // C) A pending row already at max_attempts is terminalized instead of staying pending forever
    const stuckRes = await handlePushNotificationRequest(makeRequest('outbox-stuck'), {
      createAdminClient: () => mockAdminClient as never,
      mintAccessToken: async () => 'oauth-tok',
      sendFcmMessage: async () => {
        sendCalls.push('unexpected-stuck');
        return { ok: true, status: 200 };
      },
    });
    expect(await stuckRes.json()).toMatchObject({ ok: true, skipped: 'max_attempts_reached' });
    expect(outboxRows['outbox-stuck'].status).toBe('failed');
    expect(outboxRows['outbox-stuck'].next_retry_at).toBeNull();
    expect(outboxRows['outbox-stuck'].last_error).toBe('max_attempts_reached');
    expect(sendCalls).toHaveLength(5);
  });

  it('7. Batches storage_cleanup_queue removals <=100, drains >500 rows, records failures, blocks cross-user paths, and scopes pet queue cleanup by owner_user_id + petId', async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
    process.env.ACCOUNT_DELETION_OTP_SECRET = 'otp-pepper-secret-test';

    // Build 550 queue rows for USER_ID + 1 malicious foreign row + 1 failing batch row
    interface QueueRow {
      id: string;
      owner_user_id: string;
      bucket: string;
      object_path: string;
      status: string;
      attempt_count: number;
      last_error: string | null;
    }

    const queueRows: QueueRow[] = [];
    for (let i = 0; i < 550; i += 1) {
      queueRows.push({
        id: `q-${i}`,
        owner_user_id: USER_ID,
        bucket: 'pet-photos',
        object_path: `${USER_ID}/photo-${i}.jpg`,
        status: 'pending',
        attempt_count: 0,
        last_error: null,
      });
    }
    // Malicious cross-user path pointing at OTHER_ID inside non-chat bucket
    queueRows.push({
      id: 'q-foreign',
      owner_user_id: USER_ID,
      bucket: 'avatars',
      object_path: `${OTHER_ID}/victim-avatar.jpg`,
      status: 'pending',
      attempt_count: 0,
      last_error: null,
    });
    // Row in custom-stickers whose remove() fails
    queueRows.push({
      id: 'q-fail-sticker',
      owner_user_id: USER_ID,
      bucket: 'custom-stickers',
      object_path: `${USER_ID}/fail-sticker.png`,
      status: 'pending',
      attempt_count: 1,
      last_error: null,
    });

    const removeBatchSizes: Array<{ bucket: string; count: number }> = [];
    const cryptoNode = await import('node:crypto');
    const storedHash = cryptoNode
      .createHash('sha256')
      .update(`654321:${USER_ID}:${process.env.ACCOUNT_DELETION_OTP_SECRET}`)
      .digest('hex');

    const adminClient = {
      storage: {
        from: (bucket: string) => ({
          list: async () => ({ data: [], error: null }),
          remove: async (paths: string[]) => {
            removeBatchSizes.push({ bucket, count: paths.length });
            expect(paths.length).toBeLessThanOrEqual(100);
            // Must never attempt to delete victim's foreign path
            expect(paths).not.toContain(`${OTHER_ID}/victim-avatar.jpg`);
            if (bucket === 'custom-stickers') {
              return { error: { message: 'Storage 500 error' } };
            }
            return { error: null };
          },
        }),
      },
      from: (table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: USER_ID, deleted_at: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'account_deletion_otps') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    otp_hash: storedHash,
                    attempts: 0,
                    expires_at: new Date(Date.now() + 60_000).toISOString(),
                  },
                  error: null,
                }),
              }),
            }),
            update: () => {
              const updateQuery = {
                eq: () => updateQuery,
                select: async () => ({ data: [{ user_id: USER_ID }], error: null }),
              };
              return updateQuery;
            },
            delete: () => {
              const delQuery = {
                eq: () => delQuery,
                select: async () => ({ data: [{ user_id: USER_ID }], error: null }),
              };
              return delQuery;
            },
          };
        }
        if (table === 'storage_cleanup_queue') {
          return {
            select: () => ({
              eq: (col: string, val: string) => ({
                eq: (_c2: string, statusVal: string) => ({
                  limit: async (n: number) => ({
                    data: queueRows
                      .filter((r) => col === 'owner_user_id' && r.owner_user_id === val && r.status === statusVal)
                      .slice(0, n),
                    error: null,
                  }),
                }),
              }),
            }),
            update: (vals: Record<string, unknown>) => ({
              in: async (_col: string, ids: string[]) => {
                for (const r of queueRows) {
                  if (ids.includes(r.id)) Object.assign(r, vals);
                }
                return { error: null };
              },
              eq: async (_col: string, id: string) => {
                const r = queueRows.find((row) => row.id === id);
                if (r) Object.assign(r, vals);
                return { error: null };
              },
            }),
          };
        }
        return {};
      },
      rpc: async () => ({ data: true, error: null }),
      auth: { admin: { deleteUser: async () => ({ error: null }) } },
    };

    const { handleDeleteAccountRequest } = await import(
      '../supabase/functions/delete-account/index.ts'
    );
    const delRes = await handleDeleteAccountRequest(
      new Request('https://fn.test/delete-account', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-jwt' },
        body: JSON.stringify({ action: 'confirm_delete', otp: '654321', acknowledged: true }),
      }),
      {
        createUserClient: () =>
          ({ auth: { getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }) } }) as never,
        createAdminClient: () => adminClient as never,
      }
    );

    expect(delRes.status).toBe(200);
    // All 550 valid pet-photos deleted in <=100 chunks across 2 queue pages
    const deletedPetCount = queueRows.filter(
      (r) => r.bucket === 'pet-photos' && r.status === 'deleted'
    ).length;
    expect(deletedPetCount).toBe(550);
    expect(removeBatchSizes.filter((b) => b.bucket === 'pet-photos').map((b) => b.count)).toEqual([
      100, 100, 100, 100, 100, 50,
    ]);
    // Foreign path rejected without calling remove()
    const foreignRow = queueRows.find((r) => r.id === 'q-foreign')!;
    expect(foreignRow.status).toBe('failed');
    expect(foreignRow.last_error).toBe('rejected_unsafe_storage_path');
    // Failed sticker batch increments attempt_count and records last_error without blocking pet-photos
    const failedStickerRow = queueRows.find((r) => r.id === 'q-fail-sticker')!;
    expect(failedStickerRow.status).toBe('failed');
    expect(failedStickerRow.attempt_count).toBe(2);
    expect(failedStickerRow.last_error).toContain('Storage 500 error');

    // Admin delete_pet drains only queued pet-photos matching owner_user_id + /<petId>/
    const petQueueRemoved: string[] = [];
    const petQueueRows: QueueRow[] = [
      {
        id: 'qp-1',
        owner_user_id: USER_ID,
        bucket: 'pet-photos',
        object_path: `${USER_ID}/${PET_ID}/orphan.jpg`,
        status: 'pending',
        attempt_count: 0,
        last_error: null,
      },
      {
        id: 'qp-other',
        owner_user_id: USER_ID,
        bucket: 'pet-photos',
        object_path: `${USER_ID}/${OTHER_ID}/keep.jpg`,
        status: 'pending',
        attempt_count: 0,
        last_error: null,
      },
    ];
    const adminModClient = {
      storage: {
        from: () => ({
          list: async () => ({ data: [], error: null }),
          remove: async (paths: string[]) => {
            petQueueRemoved.push(...paths);
            return { error: null };
          },
        }),
      },
      from: (table: string) => {
        if (table === 'profiles') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: ADMIN_ID, deleted_at: null },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'user_role_assignments') {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({
                  data: [{ user_id: ADMIN_ID, role_id: 'role-admin', is_active: true, expires_at: null, revoked_at: null }],
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'admin_roles') {
          return {
            select: () => ({
              in: async () => ({
                data: [{ id: 'role-admin', code: 'admin', is_active: true }],
                error: null,
              }),
            }),
          };
        }
        if (table === 'pets') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { owner_id: USER_ID }, error: null }),
              }),
            }),
          };
        }
        if (table === 'storage_cleanup_queue') {
          return {
            select: () => ({
              eq: (_c1: string, val: string) => ({
                eq: () => ({
                  limit: async () => ({
                    data: petQueueRows.filter((r) => r.owner_user_id === val && r.status === 'pending'),
                    error: null,
                  }),
                }),
              }),
            }),
            update: (vals: Record<string, unknown>) => ({
              in: async (_c: string, ids: string[]) => {
                for (const r of petQueueRows) {
                  if (ids.includes(r.id)) Object.assign(r, vals);
                }
                return { error: null };
              },
            }),
          };
        }
        return {};
      },
      rpc: async () => ({ data: true, error: null }),
    };

    const { handleAdminModerationRequest } = await import(
      '../supabase/functions/admin-moderation/index.ts'
    );
    const petDelRes = await handleAdminModerationRequest(
      new Request('https://fn.test/admin-moderation', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-jwt' },
        body: JSON.stringify({ action: 'delete_pet', petId: PET_ID, reason: 'cleanup' }),
      }),
      {
        createUserClient: () =>
          ({ auth: { getUser: async () => ({ data: { user: { id: ADMIN_ID } }, error: null }) } }) as never,
        createAdminClient: () => adminModClient as never,
      }
    );
    expect(petDelRes.status).toBe(200);
    expect(petQueueRemoved).toEqual([`${USER_ID}/${PET_ID}/orphan.jpg`]);
    expect(petQueueRows[0].status).toBe('deleted');
    expect(petQueueRows[1].status).toBe('pending');
  });

  it('8. Redesign SQL enforces advisory lock, unique active token index, extensions-safe pg_trgm, NULL admin guard, active-pet exclusion, and mutual chat-media cleanup', () => {
    const schemaSql = readFileSync(
      join(process.cwd(), 'supabase/redesign/001_clean_schema.sql'),
      'utf8'
    );
    const fnSql = readFileSync(
      join(process.cwd(), 'supabase/redesign/003_functions_triggers_and_workers.sql'),
      'utf8'
    );

    // 1. Token race protection & uniqueness & max length
    expect(fnSql).toContain('length(clean_token) > 4096');
    expect(fnSql).toContain("pg_advisory_xact_lock(hashtextextended('push_token:' || clean_token, 0))");
    expect(schemaSql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_user_push_tokens_active_token');

    // 2. Notification trigger FK validation & multi-unique ON CONFLICT DO NOTHING
    expect(fnSql).toContain('FROM public.profiles sp');
    expect(fnSql).toContain('ON CONFLICT DO NOTHING;');

    // 3. Schema-aware pg_trgm GIN index lookup & exception guard
    expect(schemaSql).toContain('FROM pg_opclass oc');
    expect(schemaSql).toContain('%I.gin_trgm_ops');
    expect(schemaSql).toContain('Skipping pg_trgm GIN indexes due to error');

    // 4. NULL-safe admin role check in admin_soft_delete_pet
    expect(fnSql).toContain("IF caller_role IS NULL OR caller_role NOT IN ('admin', 'moderator') THEN");

    // 5. Storage path decoding, UUID prefix, owner prefix, active-pet exclusion, support attachment_path, mutual chat-media
    expect(fnSql).toContain('decode_uri_component_safe');
    expect(fnSql).toContain('still_active_paths');
    expect(fnSql).toContain("AND parsed.object_path LIKE (pet_owner::text || '/%')");
    expect(fnSql).toContain('sm.attachment_path');
    expect(fnSql).toContain('AND object_path LIKE required_prefix');
    expect(fnSql).toContain('other_p.deleted_at IS NOT NULL');
    expect(fnSql).toContain('AND m.sender_id = other_p.id');
  });

  it('9. ChatView loads older messages on button click & top-scroll, prevents concurrent duplicates, preserves scroll position, and handles errors', async () => {
    const conv: Conversation = {
      id: CONV_ID,
      requestId: makeUuid(200),
      otherUserId: OTHER_ID,
      otherUserName: 'سارة',
      otherUserAvatar: '',
      petId: PET_ID,
      petName: 'لوز',
      petPhoto: '',
      petType: 'mating',
      lastMessage: 'أحدث رسالة',
      lastMessageTime: 'الآن',
      unreadCount: 0,
      ownerPrivacy: 'private',
      messages: [
        {
          id: '00000000-0000-4000-8000-000000000010',
          conversationId: CONV_ID,
          senderId: OTHER_ID,
          senderName: 'سارة',
          text: 'رسالة ١٠',
          type: 'text',
          timestamp: '10:10 ص',
          isFromUser: false,
          status: 'read',
          createdAtMs: 10_000,
          createdAtIso: '2026-12-01T10:10:00.000Z',
        },
        {
          id: '00000000-0000-4000-8000-000000000011',
          conversationId: CONV_ID,
          senderId: USER_ID,
          senderName: 'أنت',
          text: 'رسالة ١١',
          type: 'text',
          timestamp: '10:11 ص',
          isFromUser: true,
          status: 'read',
          createdAtMs: 11_000,
          createdAtIso: '2026-12-01T10:11:00.000Z',
        },
      ],
    };

    let hasMore = true;
    let shouldFail = false;
    let deferredResolve: ((ok: boolean) => void) | null = null;

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
      getSupabaseClient: () => null,
    }));

    const { state } = await import('../src/state.ts');
    const internalState = state as unknown as {
      conversations: Conversation[];
      activeConversationId: string | null;
      currentTab: string;
    };
    internalState.currentTab = 'chat';
    internalState.conversations = [conv];
    internalState.activeConversationId = CONV_ID;

    vi.spyOn(state, 'getActiveConversation').mockImplementation(() => conv);
    vi.spyOn(state, 'getConversations').mockImplementation(() => [conv]);
    vi.spyOn(state, 'hasOlderConversationMessages').mockImplementation(
      (id: string) => id === CONV_ID && hasMore
    );
    const loadOlderSpy = vi
      .spyOn(state, 'loadOlderMessagesForConversationAsync')
      .mockImplementation(async () => {
        if (shouldFail) {
          return false;
        }
        return await new Promise<boolean>((resolve) => {
          deferredResolve = resolve;
        });
      });

    const { renderChatView, attachChatEvents, patchActiveChatRoomInPlace } = await import(
      '../src/ui/views/ChatView.ts'
    );

    const mount = document.createElement('div');
    mount.innerHTML = renderChatView();
    document.body.appendChild(mount);

    const container = document.getElementById('chat-messages-container') as HTMLElement;
    let mockScrollHeight = 600;
    const mockClientHeight = 300;
    Object.defineProperty(container, 'scrollHeight', {
      configurable: true,
      get: () => mockScrollHeight,
    });
    Object.defineProperty(container, 'clientHeight', {
      configurable: true,
      get: () => mockClientHeight,
    });
    container.scrollTo = vi.fn((opts?: ScrollToOptions | number) => {
      if (typeof opts === 'object' && opts && typeof opts.top === 'number') {
        container.scrollTop = opts.top;
      }
    }) as never;

    attachChatEvents();

    // Button is visible initially because hasOlderConversationMessages === true
    const loadBtn = document.getElementById('chat-load-older-btn') as HTMLButtonElement | null;
    expect(loadBtn).not.toBeNull();
    expect(loadBtn?.textContent).toContain('تحميل رسائل أقدم');

    // Simulate user scrolled near top
    container.scrollTop = 20;

    // Clicking button triggers fetch, shows loading spinner, and blocks duplicate clicks
    loadBtn?.click();
    expect(loadOlderSpy).toHaveBeenCalledTimes(1);
    expect(document.getElementById('chat-older-messages-loading')).not.toBeNull();
    expect(document.getElementById('chat-load-older-btn')).toBeNull();

    // Scroll to top while already loading should also be ignored
    container.scrollTop = 0;
    container.dispatchEvent(new Event('scroll'));
    expect(loadOlderSpy).toHaveBeenCalledTimes(1);

    // Complete first page load: prepend 2 older messages and increase scrollHeight by +240px
    conv.messages = [
      {
        id: '00000000-0000-4000-8000-000000000008',
        conversationId: CONV_ID,
        senderId: OTHER_ID,
        senderName: 'سارة',
        text: 'رسالة ٨',
        type: 'text',
        timestamp: '10:08 ص',
        isFromUser: false,
        status: 'read',
        createdAtMs: 8_000,
        createdAtIso: '2026-12-01T10:08:00.000Z',
      },
      {
        id: '00000000-0000-4000-8000-000000000009',
        conversationId: CONV_ID,
        senderId: USER_ID,
        senderName: 'أنت',
        text: 'رسالة ٩',
        type: 'text',
        timestamp: '10:09 ص',
        isFromUser: true,
        status: 'read',
        createdAtMs: 9_000,
        createdAtIso: '2026-12-01T10:09:00.000Z',
      },
      ...conv.messages,
    ];
    mockScrollHeight = 840;
    patchActiveChatRoomInPlace();
    (deferredResolve as ((ok: boolean) => void) | null)?.(true);
    await flushMicrotasks();

    // Scroll position must stay anchored (+240px) rather than jumping to bottom (840) or 0!
    expect(container.scrollTop).toBe(260);
    // Chronological order preserved with no duplicates
    const renderedMsgs = Array.from(
      document.querySelectorAll('#chat-messages-list [data-msg-id]')
    ).map((el) => el.getAttribute('data-msg-id'));
    expect(renderedMsgs).toEqual([
      '00000000-0000-4000-8000-000000000008',
      '00000000-0000-4000-8000-000000000009',
      '00000000-0000-4000-8000-000000000010',
      '00000000-0000-4000-8000-000000000011',
    ]);

    // Simulate failed older fetch on top scroll -> shows retry button & stops spamming scroll events
    shouldFail = true;
    container.scrollTop = 10;
    container.dispatchEvent(new Event('scroll'));
    await flushMicrotasks();
    expect(loadOlderSpy).toHaveBeenCalledTimes(2);
    expect(document.getElementById('chat-older-messages-error')).not.toBeNull();

    // Scrolling again while error banner is active must NOT auto-retry
    container.scrollTop = 5;
    container.dispatchEvent(new Event('scroll'));
    await flushMicrotasks();
    expect(loadOlderSpy).toHaveBeenCalledTimes(2);

    // Clicking retry succeeds and reaches start of conversation (hasMore -> false)
    shouldFail = false;
    const retryBtn = document.getElementById('chat-load-older-btn') as HTMLButtonElement | null;
    expect(retryBtn?.textContent).toContain('إعادة المحاولة');
    retryBtn?.click();
    expect(loadOlderSpy).toHaveBeenCalledTimes(3);

    conv.messages = [
      {
        id: '00000000-0000-4000-8000-000000000007',
        conversationId: CONV_ID,
        senderId: OTHER_ID,
        senderName: 'سارة',
        text: 'رسالة ٧',
        type: 'text',
        timestamp: '10:07 ص',
        isFromUser: false,
        status: 'read',
        createdAtMs: 7_000,
        createdAtIso: '2026-12-01T10:07:00.000Z',
      },
      ...conv.messages,
    ];
    hasMore = false;
    mockScrollHeight = 960;
    patchActiveChatRoomInPlace();
    (deferredResolve as ((ok: boolean) => void) | null)?.(true);
    await flushMicrotasks();

    expect(document.getElementById('chat-load-older-btn')).toBeNull();
    expect(document.getElementById('chat-older-messages-end')?.textContent).toContain(
      'وصلت لبداية المحادثة'
    );
  });

  it('10. Release/Debug Android workflows inject GOOGLE_SERVICES_JSON safely and package.json matches version.json (1.2.2)', () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      version: string;
    };
    const versionJson = JSON.parse(
      readFileSync(join(process.cwd(), 'version.json'), 'utf8')
    ) as { appVersion: string; buildNumber: number };
    const releaseYml = readFileSync(
      join(process.cwd(), '.github/workflows/android-release-apk.yml'),
      'utf8'
    );
    const debugYml = readFileSync(
      join(process.cwd(), '.github/workflows/android-debug-apk.yml'),
      'utf8'
    );
    const androidAppGitignore = readFileSync(
      join(process.cwd(), 'android/app/.gitignore'),
      'utf8'
    );

    // Version parity without altering buildNumber
    expect(pkg.version).toBe('1.2.2');
    expect(versionJson.appVersion).toBe('1.2.2');
    expect(versionJson.buildNumber).toBe(10);
    expect(androidAppGitignore).toContain('google-services.json');

    // Release workflow requires, validates package com.meow.app, and cleans up google-services.json without printing secrets
    expect(releaseYml).toContain('GOOGLE_SERVICES_JSON: ${{ secrets.GOOGLE_SERVICES_JSON }}');
    expect(releaseYml).toContain('> android/app/google-services.json');
    expect(releaseYml).toContain('com.meow.app');
    expect(releaseYml).toContain('rm -f "${{ runner.temp }}/meow-release.jks" android/app/google-services.json');
    expect(releaseYml).not.toMatch(/echo\s+[^\n]*\$\{?GOOGLE_SERVICES_JSON/);
    expect(releaseYml).not.toMatch(/cat\s+android\/app\/google-services\.json/);

    // Release workflow verifies the keystore certificate and built APK against the installed-app fingerprint before publishing
    expect(releaseYml).toContain('EXPECTED_SHA256: f93b6d4054ced2a1165499dd657c01d1eb8bb03c711eae709a7317e24f5d33f9');
    expect(releaseYml).toContain('RESULT=NO_MATCH (release keystore certificate does not match expected app certificate)');
    expect(releaseYml).toContain('RESULT=KEY_PASSWORD_MISMATCH');
    expect(releaseYml).toContain('apksigner');
    expect(releaseYml).toContain('RESULT=RELEASE_APK_VERIFIED');
    expect(releaseYml.indexOf('Decode release keystore and verify its certificate')).toBeLessThan(
      releaseYml.indexOf('Build signed Release APK and AAB')
    );
    expect(releaseYml.indexOf('Verify Release APK package, version, signature, Supabase ref and Firebase config')).toBeLessThan(
      releaseYml.indexOf('name: Publish GitHub Release')
    );

    // Debug workflow supports optional GOOGLE_SERVICES_JSON safely and cleans up
    expect(debugYml).toContain('GOOGLE_SERVICES_JSON: ${{ secrets.GOOGLE_SERVICES_JSON }}');
    expect(debugYml).toContain('> android/app/google-services.json');
    expect(debugYml).toContain('com.meow.app');
    expect(debugYml).toContain('rm -f android/app/google-services.json');
    expect(debugYml).not.toMatch(/echo\s+[^\n]*\$\{?GOOGLE_SERVICES_JSON/);
    expect(debugYml).not.toMatch(/cat\s+android\/app\/google-services\.json/);
  });

  it('11. Does not overwrite a concurrently sent outbox row during max_attempts finalization', async () => {
    const { handlePushNotificationRequest, clearFcmOAuthTokenCacheForTests } =
      await import('../supabase/functions/send-push-notification/index.ts');
    clearFcmOAuthTokenCacheForTests();

    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';
    process.env.PUSH_WEBHOOK_SECRET = 'webhook-secret-xyz';
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      project_id: 'meow-proj',
      client_email: 'fcm@meow-proj.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
    });

    const staleIso = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const sentIso = new Date().toISOString();
    const row: Record<string, unknown> = {
      id: 'outbox-race',
      status: 'processing',
      attempt_count: 5,
      max_attempts: 5,
      next_retry_at: null,
      locked_at: staleIso,
      updated_at: staleIso,
      last_error: 'FCM timeout',
      processed_at: null,
    };
    const updatePayloads: Array<Record<string, unknown>> = [];
    let finalizeFilter = '';

    const adminClient = {
      from: (table: string) => {
        if (table !== 'push_notification_outbox') return {};
        return {
          select: () => ({
            eq: (_col: string, _id: string) => ({
              maybeSingle: async () => {
                const snapshot = { ...row };
                // Original sender finishes successfully right after this read.
                row.status = 'sent';
                row.locked_at = null;
                row.processed_at = sentIso;
                row.updated_at = sentIso;
                row.last_error = null;
                return { data: snapshot, error: null };
              },
            }),
          }),
          update: (vals: Record<string, unknown>) => {
            updatePayloads.push(vals);
            return {
              eq: (_col: string, _id: string) => ({
                or: (filter: string) => {
                  finalizeFilter = filter;
                  return {
                    select: async () => {
                      const isStaleProcessing =
                        row.status === 'processing' &&
                        ((typeof row.locked_at === 'string' &&
                          Date.parse(row.locked_at) <= Date.now() - 2 * 60 * 1000) ||
                          (typeof row.updated_at === 'string' &&
                            Date.parse(row.updated_at) <= Date.now() - 2 * 60 * 1000));
                      const eligible = row.status === 'pending' || isStaleProcessing;
                      if (!eligible) return { data: [], error: null };
                      Object.assign(row, vals);
                      return { data: [{ id: row.id }], error: null };
                    },
                  };
                },
              }),
            };
          },
        };
      },
    };

    const res = await handlePushNotificationRequest(
      new Request('https://fn.local/send-push-notification', {
        method: 'POST',
        headers: { 'x-webhook-secret': 'webhook-secret-xyz' },
        body: JSON.stringify({
          table: 'push_notification_outbox',
          record: {
            id: 'outbox-race',
            recipient_user_id: USER_ID,
            sender_user_id: OTHER_ID,
            event_type: 'new_message',
            title: 'رسالة',
            body: 'مرحبًا',
          },
        }),
      }),
      { createAdminClient: () => adminClient as never }
    );

    expect(await res.json()).toMatchObject({ ok: true, skipped: 'already_processed' });
    expect(row.status).toBe('sent');
    expect(row.processed_at).toBe(sentIso);
    expect(row.last_error).toBeNull();
    expect(updatePayloads).toHaveLength(1);
    expect(updatePayloads[0]).toMatchObject({ status: 'failed', locked_at: null });
    expect(finalizeFilter).toContain('status.eq.pending');
    expect(finalizeFilter).toContain('status.eq.processing');
    expect(finalizeFilter).toContain('locked_at.lt.');
    expect(finalizeFilter).toContain('updated_at.lt.');
    expect(finalizeFilter).not.toContain('status.eq.sent');
    expect(finalizeFilter).not.toContain('status.eq.skipped');
  });
});


