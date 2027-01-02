import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../src/types.ts';

const REPORTER_UID = '11111111-1111-4111-8111-111111111111';
const TARGET_UID = '22222222-2222-4222-8222-222222222222';
const REPORT_ID = '33333333-3333-4333-8333-333333333333';
const SUPPORT_ID = '44444444-4444-4444-8444-444444444444';
const PET_ID = '55555555-5555-4555-8555-555555555555';
const CONV_ID = '66666666-6666-4666-8666-666666666666';
const MSG_ID = '77777777-7777-4777-8777-777777777777';

describe('Meow Unified Admin Email Notifications System', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '';
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('npm:@supabase/supabase-js@2.49.1');
    vi.doUnmock('../src/services/supabaseClient.ts');
    vi.doUnmock('../src/services/supabaseStorageService.ts');
    vi.doUnmock('../src/utils/imageUpload.ts');
    delete (globalThis as { Deno?: unknown }).Deno;
    document.body.innerHTML = '';
  });

  it('1. Edge Function delivers support & all report scopes solely to mgrbusiness50@gmail.com with signed private URLs and zero chat leaks', async () => {
    const queriedTables: string[] = [];
    const dbUpdates: Array<{ table: string; id: string; payload: Record<string, unknown> }> = [];
    const signedUrlRequests: Array<{ bucket: string; path: string; expiresIn: number }> = [];
    const resendCalls: Array<{ subject: string; to: string[]; html: string; reply_to?: string }> = [];

    let activeSupportRow: Record<string, unknown> | null = {
      id: SUPPORT_ID,
      user_id: REPORTER_UID,
      sender_name: 'أحمد علي',
      sender_email: 'ahmed@example.com',
      sender_phone: '01012345678',
      category: 'suggestion',
      attachment_path: `${REPORTER_UID}/support-screen.png`,
      subject: 'اقتراح إضافة فلتر جديد',
      message: 'يا ريت تضيفوا فلتر للون العين.',
      email_notified: false,
      email_status: 'pending',
      email_attempt_count: 0,
      email_last_attempt_at: null,
      created_at: '2026-12-04T10:00:00.000Z',
    };

    let activeReportRow: Record<string, unknown> | null = {
      id: REPORT_ID,
      reporter_id: REPORTER_UID,
      target_user_id: TARGET_UID,
      target_user_name: 'حساب مخالف',
      target_type: 'message',
      pet_id: PET_ID,
      pet_name: 'لولي',
      conversation_id: CONV_ID,
      reported_message_id: MSG_ID,
      attachment_path: `${REPORTER_UID}/report-proof.jpg`,
      reason: 'spam_or_harassment',
      reason_label: 'إزعاج أو رسائل متكررة',
      details: 'المستخدم بيبعت رسايل سبام كتير.',
      email_notified: false,
      email_status: 'pending',
      email_attempt_count: 0,
      email_last_attempt_at: null,
      created_at: '2026-12-04T10:05:00.000Z',
    };

    (globalThis as { Deno?: unknown }).Deno = {
      env: {
        get: (key: string) => {
          const map: Record<string, string> = {
            SUPABASE_URL: 'https://proj.supabase.co',
            SUPABASE_ANON_KEY: 'anon-key',
            SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
            RESEND_API_KEY: 're_test_secret_12345',
            EMAIL_FROM: 'Meow <noreply@meow.app>',
            // Even if stale env var tries old email, Edge Function MUST lock to mgrbusiness50@gmail.com
            SUPPORT_TO_EMAIL: 'meow.app.support@gmail.com',
          };
          return map[key];
        },
      },
      serve: vi.fn(),
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        subject: string;
        to: string[];
        html: string;
        reply_to?: string;
      };
      resendCalls.push(parsed);
      return new Response(JSON.stringify({ id: 'email_123' }), { status: 200 });
    });

    vi.doMock('npm:@supabase/supabase-js@2.49.1', () => ({
      createClient: (_url: string, key: string) => {
        if (key === 'anon-key') {
          return {
            auth: {
              getUser: async () => ({
                data: {
                  user: {
                    id: REPORTER_UID,
                    email: 'reporter@example.com',
                    user_metadata: { full_name: 'سلمى محمد' },
                  },
                },
                error: null,
              }),
            },
          };
        }

        return {
          storage: {
            from: (bucket: string) => ({
              createSignedUrl: async (path: string, expiresIn: number) => {
                signedUrlRequests.push({ bucket, path, expiresIn });
                return {
                  data: { signedUrl: `https://signed.local/${bucket}/${path}?token=abc` },
                  error: null,
                };
              },
            }),
          },
          from: (table: string) => {
            queriedTables.push(table);
            return {
              select: (_cols: string, opts?: { count?: string; head?: boolean }) => {
                if (opts?.head) {
                  const chain = {
                    eq: () => chain,
                    gte: async () => ({ count: 0, error: null }),
                  };
                  return chain;
                }
                return {
                  eq: (_col: string, val: string) => ({
                    maybeSingle: async () => {
                      if (table === 'support_messages') {
                        return { data: activeSupportRow?.id === val ? activeSupportRow : null, error: null };
                      }
                      if (table === 'reports') {
                        return { data: activeReportRow?.id === val ? activeReportRow : null, error: null };
                      }
                      if (table === 'profiles') {
                        return { data: { name: 'سلمى محمد' }, error: null };
                      }
                      if (table === 'user_private_details') {
                        return { data: { email: 'reporter@example.com' }, error: null };
                      }
                      return { data: null, error: null };
                    },
                  }),
                };
              },
              update: (payload: Record<string, unknown>) => ({
                eq: async (_col: string, id: string) => {
                  dbUpdates.push({ table, id, payload });
                  if (table === 'support_messages' && activeSupportRow) {
                    activeSupportRow = { ...activeSupportRow, ...payload };
                  }
                  if (table === 'reports' && activeReportRow) {
                    activeReportRow = { ...activeReportRow, ...payload };
                  }
                  return { error: null };
                },
              }),
            };
          },
        };
      },
    }));

    const { FIXED_ADMIN_EMAIL, handleAdminNotificationRequest } = await import(
      '../supabase/functions/send-support-email/index.ts'
    );
    expect(FIXED_ADMIN_EMAIL).toBe('mgrbusiness50@gmail.com');

    // A) Support suggestion with client attempt to tamper recipient
    const supRes = await handleAdminNotificationRequest(
      new Request('https://edge.local/send-support-email', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer user-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          supportMessageId: SUPPORT_ID,
          to: 'attacker@evil.com',
          recipientEmail: 'attacker@evil.com',
        }),
      })
    );
    expect(supRes.status).toBe(200);
    const supBody = (await supRes.json()) as Record<string, unknown>;
    expect(supBody.ok).toBe(true);
    expect(resendCalls).toHaveLength(1);
    expect(resendCalls[0].to).toEqual(['mgrbusiness50@gmail.com']);
    expect(resendCalls[0].html).toContain('اقتراح إضافة فلتر جديد');
    expect(resendCalls[0].html).toContain(`https://signed.local/support-attachments/${REPORTER_UID}/support-screen.png?token=abc`);
    expect(signedUrlRequests[0]).toEqual({
      bucket: 'support-attachments',
      path: `${REPORTER_UID}/support-screen.png`,
      expiresIn: 86400,
    });

    // B) Duplicate call on already sent support ticket is idempotent (no 2nd Resend call)
    const dupRes = await handleAdminNotificationRequest(
      new Request('https://edge.local/send-support-email', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'support', recordId: SUPPORT_ID }),
      })
    );
    expect(dupRes.status).toBe(200);
    const dupBody = (await dupRes.json()) as Record<string, unknown>;
    expect(dupBody.alreadySent).toBe(true);
    expect(resendCalls).toHaveLength(1);

    // C) Chat/message report delivers metadata + private signed URL without touching public.messages
    const repRes = await handleAdminNotificationRequest(
      new Request('https://edge.local/send-support-email', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'report', reportId: REPORT_ID }),
      })
    );
    expect(repRes.status).toBe(200);
    expect(resendCalls).toHaveLength(2);
    expect(resendCalls[1].to).toEqual(['mgrbusiness50@gmail.com']);
    expect(resendCalls[1].subject).toContain('بلاغ عن رسالة داخل محادثة');
    expect(resendCalls[1].html).toContain('سلمى محمد');
    expect(resendCalls[1].html).toContain('reporter@example.com');
    expect(resendCalls[1].html).toContain(TARGET_UID);
    expect(resendCalls[1].html).toContain(CONV_ID);
    expect(resendCalls[1].html).toContain(MSG_ID);
    expect(resendCalls[1].html).toContain(`https://signed.local/report-attachments/${REPORTER_UID}/report-proof.jpg?token=abc`);
    expect(queriedTables).not.toContain('messages');
    expect(dbUpdates.some((u) => u.table === 'reports' && u.payload.email_status === 'sent' && typeof u.payload.email_notified_at === 'string')).toBe(true);
  });

  it('2. Edge Function records failed status & retry metadata without leaking secrets on Resend failure or missing key', async () => {
    const dbUpdates: Array<Record<string, unknown>> = [];
    let currentKey = '';

    (globalThis as { Deno?: unknown }).Deno = {
      env: {
        get: (key: string) => {
          const map: Record<string, string> = {
            SUPABASE_URL: 'https://proj.supabase.co',
            SUPABASE_ANON_KEY: 'anon-key',
            SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
            RESEND_API_KEY: currentKey,
            EMAIL_FROM: 'Meow <noreply@meow.app>',
          };
          return map[key];
        },
      },
      serve: vi.fn(),
    };

    const reportRow = {
      id: REPORT_ID,
      reporter_id: REPORTER_UID,
      target_user_id: TARGET_UID,
      target_user_name: 'حساب مخالف',
      target_type: 'pet',
      pet_id: PET_ID,
      pet_name: 'مشمس',
      conversation_id: null,
      reported_message_id: null,
      attachment_path: null,
      reason: 'fraud_or_misleading',
      reason_label: 'احتيال أو معلومات مضللة',
      details: 'إعلان غير صحيح',
      email_notified: false,
      email_status: 'pending',
      email_attempt_count: 0,
      email_last_attempt_at: null,
      created_at: '2026-12-04T10:10:00.000Z',
    };

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('Resend upstream error Bearer re_secret_token_999', { status: 500 })
    );

    vi.doMock('npm:@supabase/supabase-js@2.49.1', () => ({
      createClient: (_url: string, key: string) => {
        if (key === 'anon-key') {
          return {
            auth: {
              getUser: async () => ({
                data: { user: { id: REPORTER_UID, email: 'user@example.com' } },
                error: null,
              }),
            },
          };
        }
        return {
          storage: { from: () => ({ createSignedUrl: vi.fn() }) },
          from: (table: string) => ({
            select: (_cols: string, opts?: { count?: string; head?: boolean }) => {
              if (opts?.head) {
                const chain = { eq: () => chain, gte: async () => ({ count: 0, error: null }) };
                return chain;
              }
              return {
                eq: () => ({
                  maybeSingle: async () => ({
                    data: table === 'reports' ? { ...reportRow } : table === 'profiles' ? { name: 'كريم' } : null,
                    error: null,
                  }),
                }),
              };
            },
            update: (payload: Record<string, unknown>) => ({
              eq: async () => {
                dbUpdates.push(payload);
                return { error: null };
              },
            }),
          }),
        };
      },
    }));

    const { handleAdminNotificationRequest } = await import(
      '../supabase/functions/send-support-email/index.ts'
    );

    // Case A: Missing RESEND_API_KEY -> 503 + records failed status
    const missingKeyRes = await handleAdminNotificationRequest(
      new Request('https://edge.local/send-support-email', {
        method: 'POST',
        headers: { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'report', reportId: REPORT_ID }),
      })
    );
    expect(missingKeyRes.status).toBe(503);
    expect(dbUpdates[0].email_status).toBe('failed');
    expect(dbUpdates[0].email_attempt_count).toBe(1);

    // Case B: Resend HTTP 500 -> 502 + sanitized error (secret redacted)
    currentKey = 're_real_secret_key';
    const upstreamErrRes = await handleAdminNotificationRequest(
      new Request('https://edge.local/send-support-email', {
        method: 'POST',
        headers: { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'report', reportId: REPORT_ID }),
      })
    );
    expect(upstreamErrRes.status).toBe(502);
    const lastDbUpdate = dbUpdates[dbUpdates.length - 1];
    expect(lastDbUpdate.email_status).toBe('failed');
    expect(String(lastDbUpdate.email_last_error)).not.toContain('re_secret_token_999');
  });

  it('3. ReportModal validates/uploads optional screenshot to private bucket, shows honest delivery toast on email failure, and retries without duplicating DB rows', async () => {
    const dbInsertCalls: Record<string, unknown>[] = [];
    const invokeMock = vi
      .fn()
      .mockResolvedValueOnce({
        data: null,
        error: { message: 'Upstream failure', context: { status: 502 } },
      })
      .mockResolvedValueOnce({
        data: { ok: true, id: REPORT_ID, emailStatus: 'sent' },
        error: null,
      });

    const uploadStorageMock = vi.fn().mockResolvedValue({ error: null });

    const REPORT_REASON_OTHER_ID = '99999999-9999-4999-8999-999999999901';
    const REPORT_REASON_INAPP_ID = '99999999-9999-4999-8999-999999999902';
    const lookupRows: Record<string, unknown[]> = {
      report_reasons: [
        { id: REPORT_REASON_INAPP_ID, code: 'inappropriate_content', label_ar: 'محتوى غير لائق أو مسيء', is_active: true, sort_order: 10 },
        { id: REPORT_REASON_OTHER_ID, code: 'other', label_ar: 'سبب آخر', is_active: true, sort_order: 50 },
      ],
      support_categories: [
        { id: '99999999-9999-4999-8999-999999999911', code: 'general', label_ar: 'استفسار عام', is_active: true, sort_order: 20 },
      ],
    };
    const makeLookupChain = (rows: unknown[]) => ({
      eq: () => ({ order: async () => ({ data: rows, error: null }) }),
      order: async () => ({ data: rows, error: null }),
      then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(resolve),
    });

    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => true,
      getSupabaseClient: () => ({
        auth: {
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
          getSession: async () => ({ data: { session: null }, error: null }),
        },
        realtime: { setAuth: vi.fn() },
        rpc: async () => ({ data: null, error: null }),
        storage: {
          from: () => ({
            upload: uploadStorageMock,
          }),
        },
        from: (table: string) => {
          if (table !== 'reports') {
            return { select: () => makeLookupChain(lookupRows[table] ?? []) };
          }
          return {
            insert: (payload: Record<string, unknown>) => {
              dbInsertCalls.push(payload);
              return {
                select: () => ({
                  single: async () => ({
                    data: {
                      ...payload,
                      id: REPORT_ID,
                      created_at: '2026-12-04T10:15:00.000Z',
                      updated_at: '2026-12-04T10:15:00.000Z',
                    },
                    error: null,
                  }),
                }),
              };
            },
          };
        },
        functions: { invoke: invokeMock },
      }),
    }));

    vi.doMock('../src/utils/imageUpload.ts', () => ({
      processImageFileForUpload: vi.fn().mockResolvedValue({
        success: true,
        dataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      }),
    }));

    const [
      { state },
      { renderReportModal, attachReportModalEvents, renderReportSubmittedToast, attachReportToastEvents },
      { clearFoundationLookupCache },
    ] = await Promise.all([
      import('../src/state.ts'),
      import('../src/ui/components/BlockMenu.ts'),
      import('../src/services/foundationLookupService.ts'),
    ]);
    clearFoundationLookupCache();

    (state as any).supabaseAuthUserId = REPORTER_UID;
    (state as any).supabaseSession = { user: { id: REPORTER_UID } };
    (state as any).user = {
      ...state.getUser(),
      id: REPORTER_UID,
      name: 'ياسمين',
      email: 'yasmin@example.com',
    };

    state.setPendingReportTarget({
      targetUserId: TARGET_UID,
      targetUserName: 'كريم خالد',
      targetType: 'pet',
      petId: PET_ID,
      petName: 'كوكو',
    });

    const host = document.createElement('div');
    host.innerHTML = renderReportModal();
    document.body.appendChild(host);
    attachReportModalEvents();

    // Reject invalid non-image executable attachment
    const badFile = new File([new Uint8Array(64)], 'bad.exe', { type: 'application/x-msdownload' });
    const fileInput = document.getElementById('report-attachment-input') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [badFile] });
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.getElementById('report-error-msg')?.classList.contains('hidden')).toBe(false);

    // Attach valid screenshot image
    const goodFile = new File([new Uint8Array(128)], 'proof.png', { type: 'image/png' });
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [goodFile] });
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.getElementById('report-attachment-preview-box')?.classList.contains('hidden')).toBe(false);

    // Select 'content' scope and details, then submit
    const contentScopeBtn = host.querySelector<HTMLButtonElement>('[data-report-scope="content"]');
    contentScopeBtn?.click();
    const detailsBox = document.getElementById('report-details-textarea') as HTMLTextAreaElement;
    detailsBox.value = 'صورة مخالفة في الإعلان';
    detailsBox.dispatchEvent(new Event('input', { bubbles: true }));

    document.getElementById('submit-report-btn')?.click();

    await vi.waitFor(() => {
      expect(state.getPendingReportTarget()).toBeNull();
    });

    expect(uploadStorageMock).toHaveBeenCalledTimes(1);
    expect(dbInsertCalls).toHaveLength(1);
    expect(dbInsertCalls[0].target_type).toBe('content');
    expect(dbInsertCalls[0].target_user_name_snapshot).toBe('كريم خالد');
    expect(dbInsertCalls[0].reason_id).toBeTruthy();
    expect(dbInsertCalls[0].attachment_bucket).toBe('report-attachments');
    expect(String(dbInsertCalls[0].attachment_path)).toContain(`${REPORTER_UID}/`);
    expect(invokeMock).toHaveBeenCalledWith('send-support-email', {
      body: { kind: 'report', recordId: REPORT_ID, reportId: REPORT_ID },
    });

    // Toast MUST NOT claim email was delivered when invoke failed; must offer retry button
    const notice = state.getLastSubmittedReportNotice();
    expect(notice?.emailSent).toBe(false);
    expect(state.getPendingAdminEmailRetries()).toEqual([{ kind: 'report', recordId: REPORT_ID }]);

    const toastHost = document.createElement('div');
    toastHost.innerHTML = renderReportSubmittedToast();
    document.body.appendChild(toastHost);
    attachReportToastEvents();

    expect(toastHost.textContent).toContain('اتحفظ بلاغك في قاعدة البيانات');
    expect(toastHost.textContent).not.toContain('اتبعت إشعار للإدارة بنجاح');

    const retryBtn = document.getElementById('retry-report-email-btn') as HTMLButtonElement | null;
    expect(retryBtn).not.toBeNull();
    retryBtn?.click();

    await vi.waitFor(() => {
      expect(state.getLastSubmittedReportNotice()?.emailSent).toBe(true);
    });

    // Retrying ONLY re-invoked Edge Function — ZERO duplicate DB inserts
    expect(dbInsertCalls).toHaveLength(1);
    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(state.getPendingAdminEmailRetries()).toEqual([]);

    toastHost.innerHTML = renderReportSubmittedToast();
    expect(toastHost.textContent).toContain('اتبعت إشعار للإدارة بنجاح');
  });

  it('4. Incoming chat message Report action opens ReportModal cleanly with zero chat transcript leak, and Notify-Me stays excluded', async () => {
    vi.doMock('../src/services/supabaseClient.ts', () => ({
      isSupabaseConfigured: () => false,
    }));

    const [{ state }, { renderChatView, attachChatEvents }, { renderClinicView, attachClinicEvents }, { renderStoreView, attachStoreEvents }] =
      await Promise.all([
        import('../src/state.ts'),
        import('../src/ui/views/ChatView.ts'),
        import('../src/ui/views/ClinicView.ts'),
        import('../src/ui/views/StoreView.ts'),
      ]);

    const conv: Conversation = {
      id: CONV_ID,
      requestId: 'req-1',
      otherUserId: TARGET_UID,
      otherUserName: 'نادر محسن',
      otherUserAvatar: '',
      petId: PET_ID,
      petName: 'سمسم',
      petPhoto: '',
      petType: 'mating',
      lastMessage: 'رسالة خاصة سرية لا يجب إرسالها تلقائيًا',
      lastMessageTime: '11:00 ص',
      unreadCount: 0,
      ownerPrivacy: 'private',
      messages: [
        {
          id: MSG_ID,
          conversationId: CONV_ID,
          senderId: TARGET_UID,
          senderName: 'نادر محسن',
          text: 'رسالة خاصة سرية لا يجب إرسالها تلقائيًا',
          type: 'text',
          timestamp: '11:00 ص',
          createdAtMs: 1_700_000_000_000,
          isFromUser: false,
          status: 'read',
          localStatus: 'sent',
        },
      ],
    };

    (state as any).conversations = [conv];
    state.setActiveConversationId(CONV_ID);

    const chatHost = document.createElement('div');
    chatHost.innerHTML = renderChatView();
    document.body.appendChild(chatHost);
    attachChatEvents();

    const bubble = chatHost.querySelector<HTMLElement>(`.chat-msg-bubble[data-msg-bubble-id="${MSG_ID}"]`);
    expect(bubble).not.toBeNull();
    bubble?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));

    const reportMenuBtn = document.getElementById('chat-selection-report-btn') as HTMLButtonElement | null;
    expect(reportMenuBtn?.classList.contains('hidden')).toBe(false);
    reportMenuBtn?.click();

    const pendingTarget = state.getPendingReportTarget();
    expect(pendingTarget).not.toBeNull();
    expect(pendingTarget?.targetType).toBe('message');
    expect(pendingTarget?.conversationId).toBe(CONV_ID);
    expect(pendingTarget?.reportedMessageId).toBe(MSG_ID);

    // Ensure "نبّهني لما يفتح" in Clinic & Store does NOT trigger any admin report/support notification
    const supportSpy = vi.spyOn(state, 'submitSupportMessage');
    const reportSpy = vi.spyOn(state, 'submitReportAsync');

    const clinicHost = document.createElement('div');
    clinicHost.innerHTML = renderClinicView();
    document.body.appendChild(clinicHost);
    attachClinicEvents();
    clinicHost.querySelector<HTMLButtonElement>('#clinic-notify-btn')?.click();

    const storeHost = document.createElement('div');
    storeHost.innerHTML = renderStoreView();
    document.body.appendChild(storeHost);
    attachStoreEvents();
    storeHost.querySelector<HTMLButtonElement>('#store-notify-btn')?.click();

    expect(supportSpy).not.toHaveBeenCalled();
    expect(reportSpy).not.toHaveBeenCalled();
  });

  it('5. Atomic compare-and-set lock prevents duplicate Resend delivery on concurrent triggers and blocks attachment traversal paths', async () => {
    let reportStatus: 'pending' | 'sending' | 'sent' | 'failed' = 'pending';
    let reportNotified = false;
    const resendCalls: Array<Record<string, unknown>> = [];
    const signedUrlPaths: string[] = [];

    (globalThis as { Deno?: unknown }).Deno = {
      env: {
        get: (key: string) => {
          const map: Record<string, string> = {
            SUPABASE_URL: 'https://example.supabase.co',
            SUPABASE_ANON_KEY: 'anon-key',
            SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
            RESEND_API_KEY: 'resend-secret-key',
            EMAIL_FROM: 'Meow <noreply@meow.app>',
          };
          return map[key] || '';
        },
      },
      serve: vi.fn(),
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        if (String(url) === 'https://api.resend.com/emails') {
          await new Promise((resolve) => setTimeout(resolve, 25));
          resendCalls.push(JSON.parse(String(init?.body || '{}')));
          return new Response(JSON.stringify({ id: 'resend-concurrent-1' }), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      })
    );

    let outboxRow: Record<string, unknown> | null = null;
    vi.doMock('npm:@supabase/supabase-js@2.49.1', () => ({
      createClient: (_url: string, key: string) => {
        if (key === 'anon-key') {
          return {
            auth: {
              getUser: async () => ({
                data: { user: { id: REPORTER_UID, email: 'reporter@example.com' } },
                error: null,
              }),
            },
          };
        }
        return {
          rpc: async (fn: string, args: Record<string, unknown>) => {
            if (fn === 'enqueue_email_outbox' && !outboxRow) {
              outboxRow = {
                id: 'outbox-concurrent-1',
                idempotency_key: args.p_idempotency_key,
                status: 'pending',
                attempt_count: 0,
                updated_at: new Date().toISOString(),
              };
            }
            return { data: outboxRow?.id ?? null, error: null };
          },
          storage: {
            from: () => ({
              createSignedUrl: async (path: string) => {
                signedUrlPaths.push(path);
                return { data: { signedUrl: `https://signed.local/${path}` }, error: null };
              },
            }),
          },
          from: (table: string) => ({
            select: (_cols: string, opts?: { count?: string; head?: boolean }) => {
              if (opts?.head) {
                const chain = { eq: () => chain, gte: async () => ({ count: 0, error: null }) };
                return chain;
              }
              return {
                eq: (_col: string, val: string) => ({
                  maybeSingle: async () => {
                    if (table === 'reports' && val === REPORT_ID) {
                      return {
                        data: {
                          id: REPORT_ID,
                          reporter_id: REPORTER_UID,
                          target_type: 'user',
                          target_user_id: TARGET_UID,
                          target_user_name_snapshot: 'حساب مخالف',
                          pet_id: null,
                          conversation_id: null,
                          reported_message_id: null,
                          reason_id: null,
                          reason: 'spam',
                          reason_label: 'إزعاج أو رسائل متكررة',
                          details: 'اختبار التزامن وحماية المسار',
                          attachment_bucket: 'report-attachments',
                          attachment_path: `../etc/passwd`,
                          email_status: reportStatus,
                          email_notified_at: reportNotified ? new Date().toISOString() : null,
                          email_attempt_count: 0,
                          created_at: '2026-12-04T12:00:00Z',
                        },
                        error: null,
                      };
                    }
                    if (table === 'email_delivery_outbox' && outboxRow && val === outboxRow.idempotency_key) {
                      return { data: { ...outboxRow }, error: null };
                    }
                    if (table === 'profiles') return { data: { name: 'مُبلغ' }, error: null };
                    return { data: null, error: null };
                  },
                }),
              };
            },
            update: (payload: Record<string, unknown>) => {
              const chain: Record<string, any> = {
                eq: (_col: string, val: unknown) => {
                  if (table === 'reports' && val === REPORT_ID) {
                    if (payload.email_status) reportStatus = payload.email_status as any;
                    if (payload.email_notified_at) reportNotified = true;
                  }
                  if (table === 'email_delivery_outbox' && outboxRow && payload.status !== 'processing') {
                    Object.assign(outboxRow, payload);
                  }
                  return Object.assign(Promise.resolve({ error: null }), chain);
                },
                or: () => chain,
                select: async () => {
                  if (table === 'email_delivery_outbox' && outboxRow && outboxRow.status === 'pending') {
                    outboxRow.status = 'processing';
                    outboxRow.updated_at = payload.updated_at;
                    return { data: [{ id: outboxRow.id }], error: null };
                  }
                  return { data: [], error: null };
                },
              };
              return chain;
            },
          }),
        };
      },
    }));

    const { handleAdminNotificationRequest } = await import(
      '../supabase/functions/send-support-email/index.ts'
    );

    const makeReq = () =>
      new Request('https://edge.local/send-support-email', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'report', reportId: REPORT_ID }),
      });

    const [r1, r2] = await Promise.all([
      handleAdminNotificationRequest(makeReq()),
      handleAdminNotificationRequest(makeReq()),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 429]);
    // Only ONE email sent to Resend despite parallel concurrent invocations
    expect(resendCalls).toHaveLength(1);
    // Traversal path `../etc/passwd` was blocked before calling Supabase Storage
    expect(signedUrlPaths).toEqual([]);
  });

  it('6. Support ticket category uses support_categories.label_ar instead of legacy name_ar in admin email', async () => {
    const CATEGORY_ID = '88888888-8888-4888-8888-888888888888';
    const CATEGORY_SUPPORT_ID = '99999999-9999-4999-8999-999999999999';
    const requestedCategoryColumns: string[] = [];
    const brevoPayloads: Array<{ subject?: string; htmlContent?: string; to?: Array<{ email?: string }> }> = [];

    const supportRow = {
      id: CATEGORY_SUPPORT_ID,
      user_id: REPORTER_UID,
      category_id: CATEGORY_ID,
      sender_name: 'أحمد علي',
      reply_email: 'ahmed@example.com',
      sender_phone: '01012345678',
      subject: 'مشكلة في الإشعارات',
      message: 'الإشعارات لا تصل.',
      attachment_bucket: null,
      attachment_path: null,
      status: 'new',
      priority: 'normal',
      email_status: 'pending',
      email_notified_at: null,
      email_attempt_count: 0,
      email_last_error: null,
      created_at: '2026-12-04T10:00:00.000Z',
    };
    let outboxRow: Record<string, unknown> | null = null;

    (globalThis as { Deno?: unknown }).Deno = {
      env: {
        get: (key: string) => {
          const map: Record<string, string> = {
            SUPABASE_URL: 'https://proj.supabase.co',
            SUPABASE_ANON_KEY: 'anon-key',
            SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
            EMAIL_PROVIDER: 'brevo',
            BREVO_API_KEY: 'xkeysib-test-key',
            EMAIL_FROM: 'Meow <noreply@meow.app>',
          };
          return map[key];
        },
      },
      serve: vi.fn(),
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url) !== 'https://api.brevo.com/v3/smtp/email') {
        throw new Error(`Unexpected fetch URL: ${String(url)}`);
      }
      brevoPayloads.push(JSON.parse(String(init?.body || '{}')));
      return new Response(JSON.stringify({ messageId: 'brevo-msg-label' }), { status: 201 });
    });

    vi.doMock('npm:@supabase/supabase-js@2.49.1', () => ({
      createClient: (_url: string, key: string) => {
        if (key === 'anon-key') {
          return {
            auth: {
              getUser: async () => ({
                data: {
                  user: {
                    id: REPORTER_UID,
                    email: 'ahmed@example.com',
                    user_metadata: { full_name: 'أحمد علي' },
                  },
                },
                error: null,
              }),
            },
          };
        }

        return {
          rpc: async (fn: string, args: Record<string, unknown>) => {
            if (fn === 'enqueue_email_outbox') {
              if (!outboxRow) {
                outboxRow = {
                  id: 'outbox-label-1',
                  idempotency_key: args.p_idempotency_key,
                  status: 'pending',
                  attempt_count: 0,
                  updated_at: new Date().toISOString(),
                };
              }
              return { data: outboxRow.id, error: null };
            }
            return { data: null, error: null };
          },
          from: (table: string) => ({
            select: (cols: string, opts?: { count?: string; head?: boolean }) => {
              if (opts?.head) {
                const countChain = {
                  eq: () => countChain,
                  gte: async () => ({ count: 0, error: null }),
                };
                return countChain;
              }
              if (table === 'support_categories') {
                requestedCategoryColumns.push(cols);
              }
              return {
                eq: (_col: string, val: string) => ({
                  maybeSingle: async () => {
                    if (table === 'support_messages') {
                      return { data: val === CATEGORY_SUPPORT_ID ? { ...supportRow } : null, error: null };
                    }
                    if (table === 'support_categories') {
                      return {
                        data: {
                          code: 'technical',
                          label_ar: 'تصنيف صحيح من label_ar',
                          name_ar: 'تصنيف خاطئ من name_ar',
                        },
                        error: null,
                      };
                    }
                    if (table === 'email_delivery_outbox' && outboxRow && val === outboxRow.idempotency_key) {
                      return { data: { ...outboxRow }, error: null };
                    }
                    return { data: null, error: null };
                  },
                }),
              };
            },
            update: (payload: Record<string, unknown>) => {
              const chain: Record<string, any> = {
                eq: (_col: string, _val: unknown) => {
                  if (table === 'email_delivery_outbox' && outboxRow && payload.status !== 'processing') {
                    Object.assign(outboxRow, payload);
                  }
                  return Object.assign(Promise.resolve({ error: null }), chain);
                },
                or: () => chain,
                select: async () => {
                  if (table === 'email_delivery_outbox' && outboxRow && outboxRow.status === 'pending') {
                    outboxRow.status = 'processing';
                    outboxRow.updated_at = payload.updated_at;
                    return { data: [{ id: outboxRow.id }], error: null };
                  }
                  return { data: [], error: null };
                },
              };
              return chain;
            },
          }),
        };
      },
    }));

    const { handleAdminNotificationRequest } = await import(
      '../supabase/functions/send-support-email/index.ts'
    );

    const res = await handleAdminNotificationRequest(
      new Request('https://edge.local/send-support-email', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer user-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ kind: 'support', supportMessageId: CATEGORY_SUPPORT_ID }),
      })
    );

    expect(res.status).toBe(200);
    expect(requestedCategoryColumns.length).toBeGreaterThan(0);
    expect(requestedCategoryColumns.every((cols) => cols.includes('label_ar'))).toBe(true);
    expect(requestedCategoryColumns.some((cols) => /\bname_ar\b/.test(cols))).toBe(false);
    expect(brevoPayloads).toHaveLength(1);
    expect(brevoPayloads[0].to).toEqual([{ email: 'mgrbusiness50@gmail.com' }]);
    expect(brevoPayloads[0].subject).toContain('تصنيف صحيح من label_ar');
    expect(brevoPayloads[0].subject).not.toContain('تصنيف خاطئ من name_ar');
    expect(brevoPayloads[0].htmlContent).toContain('تصنيف صحيح من label_ar');
    expect(brevoPayloads[0].htmlContent).not.toContain('تصنيف خاطئ من name_ar');
  });
});
