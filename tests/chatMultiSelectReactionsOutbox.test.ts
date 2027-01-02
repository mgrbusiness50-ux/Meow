// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../src/types.ts';

const CONV_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';
const MSG_1 = '44444444-4444-4444-8444-444444444444';
const MSG_2 = '55555555-5555-4555-8555-555555555555';

function makeConv(): Conversation {
  return {
    id: CONV_ID,
    requestId: 'req-ms-1',
    otherUserId: OTHER_ID,
    otherUserName: 'نور',
    otherUserAvatar: '',
    petId: 'pet-ms-1',
    petName: 'سمسم',
    petPhoto: '',
    petType: 'mating',
    lastMessage: 'رسالة ثانية',
    lastMessageTime: '12:01',
    unreadCount: 0,
    ownerPrivacy: 'private',
    messages: [
      {
        id: MSG_1,
        conversationId: CONV_ID,
        senderId: USER_ID,
        senderName: 'أنت',
        text: 'رسالة أولى',
        type: 'text',
        timestamp: '12:00',
        createdAtMs: 1_700_000_000_000,
        isFromUser: true,
        status: 'read',
      },
      {
        id: MSG_2,
        conversationId: CONV_ID,
        senderId: OTHER_ID,
        senderName: 'نور',
        text: 'رسالة ثانية',
        type: 'text',
        timestamp: '12:01',
        createdAtMs: 1_700_000_060_000,
        isFromUser: false,
        status: 'read',
      },
    ],
  };
}

describe('Chat Multi-Select, Reactions Bar & Emoji Picker, Offline Outbox, Direct Gallery & Motion', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    localStorage.clear();
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-motion-tier');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('supports real multi-select, contextual header bar, reactions bar (😂 🧡 😹 😿 🙀 +), emoji picker, and hardware back order', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
      getSupabaseClient: () => null,
    }));

    const [{ state }, { renderChatView, attachChatEvents }] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/views/ChatView.ts'),
    ]);

    const conv = makeConv();
    (state as unknown as { conversations: Conversation[]; user: { id: string } }).conversations = [conv];
    (state as unknown as { user: { id: string } }).user.id = USER_ID;
    state.setCurrentTab('chat');
    state.setActiveConversationId(CONV_ID);

    document.body.innerHTML = renderChatView();
    attachChatEvents();

    // No chevron trigger remains anywhere
    expect(document.querySelector('.chat-msg-menu-trigger')).toBeNull();

    const bubble1 = document.querySelector<HTMLElement>(`.chat-msg-bubble[data-msg-bubble-id="${MSG_1}"]`)!;
    const bubble2 = document.querySelector<HTMLElement>(`.chat-msg-bubble[data-msg-bubble-id="${MSG_2}"]`)!;

    // Single select shows contextual header bar + floating Reactions Bar with all 5 emojis + '+'
    bubble1.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(document.getElementById('chat-header-selection-bar')?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('chat-selection-count')?.textContent?.trim()).toBe('1');
    const bar = document.getElementById('chat-reaction-bar')!;
    expect(bar).not.toBeNull();
    for (const emoji of ['😂', '🧡', '😹', '😿', '🙀']) {
      expect(bar.querySelector(`[data-quick-reaction="${emoji}"]`)).not.toBeNull();
    }
    expect(document.getElementById('chat-reaction-more-btn')).not.toBeNull();

    // Open Emoji Picker with '+', verify hardware Back closes Emoji Picker FIRST while keeping selection
    document.getElementById('chat-reaction-more-btn')!.click();
    expect(document.getElementById('chat-emoji-picker-backdrop')).not.toBeNull();
    expect(state.handleHardwareBack()).toBe(true);
    expect(document.getElementById('chat-emoji-picker-backdrop')).toBeNull();
    expect(document.getElementById('chat-header-selection-bar')?.classList.contains('hidden')).toBe(false);

    // Tapping second bubble switches to multi-select (count = 2), hides Reactions Bar & Edit & Reply & Report
    bubble2.click();
    expect(document.getElementById('chat-selection-count')?.textContent?.trim()).toBe('2');
    expect(document.getElementById('chat-reaction-bar')).toBeNull();
    expect(document.getElementById('chat-selection-reply-btn')?.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('chat-selection-edit-btn')?.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('chat-selection-report-btn')?.classList.contains('hidden')).toBe(true);
    expect(document.getElementById('chat-selection-copy-btn')?.classList.contains('hidden')).toBe(false);

    // Hardware Back exits selection mode BEFORE leaving chat room
    expect(state.handleHardwareBack()).toBe(true);
    expect(document.getElementById('chat-header-selection-bar')?.classList.contains('hidden')).toBe(true);
    expect(state.getActiveConversation()?.id).toBe(CONV_ID);
  });

  it('toggles, replaces, and removes reactions cleanly with Supabase table-missing fallback', async () => {
    const upsertMock = vi.fn(async () => ({
      error: { code: 'PGRST205', message: 'table message_reactions not in schema cache' },
    }));
    const deleteMock = vi.fn(async () => ({ error: null }));

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        auth: {
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
          getSession: async () => ({ data: { session: null }, error: null }),
        },
        from: () => ({
          upsert: upsertMock,
          delete: () => ({ eq: () => ({ eq: deleteMock }) }),
        }),
      }),
    }));

    const { state } = await import('../src/state.ts');
    const conv = makeConv();
    (state as unknown as { conversations: Conversation[]; supabaseAuthUserId: string; supabaseSession: object }).conversations = [conv];
    (state as unknown as { supabaseAuthUserId: string }).supabaseAuthUserId = USER_ID;
    (state as unknown as { supabaseSession: object }).supabaseSession = { access_token: 'tok' };

    const add1 = await state.toggleMessageReaction(CONV_ID, MSG_1, '🧡');
    expect(add1.success).toBe(true);
    expect(add1.activeEmoji).toBe('🧡');
    expect(conv.messages[0].reactions).toHaveLength(1);

    // Replace reaction (1 active per user)
    const rep = await state.toggleMessageReaction(CONV_ID, MSG_1, '😹');
    expect(rep.activeEmoji).toBe('😹');
    expect(conv.messages[0].reactions).toHaveLength(1);
    expect(conv.messages[0].reactions?.[0].emoji).toBe('😹');

    // Toggle same reaction off
    const rem = await state.toggleMessageReaction(CONV_ID, MSG_1, '😹');
    expect(rem.activeEmoji).toBeNull();
    expect(conv.messages[0].reactions).toHaveLength(0);
  });

  it('queues offline messages as pending_offline and flushes without duplicates on reconnect', async () => {
    const sentIds: string[] = [];
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        auth: {
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
          getSession: async () => ({ data: { session: null }, error: null }),
        },
        from: () => ({
          insert: (payload: { id: string; text: string }) => {
            sentIds.push(payload.id);
            return {
              select: () => ({
                single: async () => ({
                  data: {
                    id: payload.id,
                    conversation_id: CONV_ID,
                    sender_id: USER_ID,
                    is_system: false,
                    type: 'text',
                    text: payload.text,
                    status: 'sent',
                    created_at: new Date().toISOString(),
                  },
                  error: null,
                }),
              }),
            };
          },
        }),
      }),
    }));

    const { state } = await import('../src/state.ts');
    const conv = makeConv();
    (state as unknown as { conversations: Conversation[]; supabaseAuthUserId: string; supabaseSession: object }).conversations = [conv];
    (state as unknown as { supabaseAuthUserId: string }).supabaseAuthUserId = USER_ID;
    (state as unknown as { supabaseSession: object }).supabaseSession = { access_token: 'tok' };
    state.setActiveConversationId(CONV_ID);

    // Go offline and send a message
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
    state.sendMessage('رسالة بدون نت');
    const queued = conv.messages.find((m) => m.text === 'رسالة بدون نت')!;
    expect(queued.localStatus).toBe('pending_offline');
    expect(state.getPendingOfflineMessageCount(CONV_ID)).toBe(1);

    // Come back online and fire TWO concurrent flushes -> must send ONLY ONCE
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
    (state as unknown as { isOfflineState: boolean }).isOfflineState = false;
    const [c1, c2] = await Promise.all([
      state.flushPendingChatOutbox(),
      state.flushPendingChatOutbox(),
    ]);
    expect(c1).toBe(1);
    expect(c2).toBe(1);
    expect(sentIds.filter((id) => id === queued.id)).toHaveLength(1);
    expect(queued.localStatus).toBe('sent');
    expect(state.getPendingOfflineMessageCount(CONV_ID)).toBe(0);
  });

  it('initializes motion tier and wires Search Expand on chat list header', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
      getSupabaseClient: () => null,
    }));

    const [{ initMotionTier }, { state }, { renderChatView, attachChatEvents }] = await Promise.all([
      import('../src/utils/motion.ts'),
      import('../src/state.ts'),
      import('../src/ui/views/ChatView.ts'),
    ]);

    const tier = initMotionTier();
    expect(['full', 'lite', 'reduced']).toContain(tier);
    expect(document.documentElement.getAttribute('data-motion-tier')).toBe(tier);

    (state as unknown as { conversations: Conversation[] }).conversations = [makeConv()];
    state.setCurrentTab('chat');
    state.setActiveConversationId(null);

    document.body.innerHTML = renderChatView();
    attachChatEvents();

    const toggle = document.getElementById('chat-list-search-toggle-btn') as HTMLButtonElement;
    const panel = document.getElementById('chat-list-search-panel')!;
    expect(panel.classList.contains('hidden')).toBe(true);
    toggle.click();
    expect(panel.classList.contains('hidden')).toBe(false);
    const input = document.getElementById('chat-list-search-input') as HTMLInputElement;
    input.value = 'غير موجود';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.getElementById('chat-tab-content')?.textContent).not.toContain('سمسم');
  });
});
