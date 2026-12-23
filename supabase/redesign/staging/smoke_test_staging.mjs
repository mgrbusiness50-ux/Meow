// ============================================================================
// Meow — Automated Staging Operational Smoke & Worker Test Suite
//
// Runs strictly against a NEW isolated Supabase Staging project (never legacy
// or Production). Prints PASS / FAIL / SKIP table and saves a secret-free JSON
// report to `supabase/redesign/staging/staging-report.json`.
//
// Required env vars:
//   TARGET_ENV=staging
//   ALLOW_STAGING_SMOKE_TESTS=YES
//   STAGING_SUPABASE_URL
//   STAGING_SUPABASE_ANON_KEY
//   STAGING_SUPABASE_SERVICE_ROLE_KEY
//
// Optional env vars:
//   OLD_PROJECT_REF                (blocks accidental runs on legacy project)
//   PROD_SUPABASE_URL              (blocks accidental runs on Production)
//   RUN_EDGE_FUNCTION_SMOKE=YES    (tests deployed process-background-jobs)
//   STAGING_BACKGROUND_JOBS_SECRET (tests x-worker-secret auth path)
//   RUN_EMAIL_SMOKE=YES            (verifies send-support-email auth gate only)
// ============================================================================

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const RESULTS = [];
const REPORT_PATH = resolve(process.cwd(), 'supabase/redesign/staging/staging-report.json');

function record(group, name, status, detail = '') {
  RESULTS.push({ group, name, status, detail: String(detail).slice(0, 200) });
  const icon = status === 'PASS' ? '[PASS]' : status === 'SKIP' ? '[SKIP]' : '[FAIL]';
  console.log(`${icon} ${group} :: ${name}${detail ? ` — ${detail}` : ''}`);
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function env(name) {
  return String(process.env[name] ?? '').trim();
}

function validateSafetyGates() {
  if (env('TARGET_ENV') !== 'staging') {
    throw new Error('ABORT: TARGET_ENV must equal "staging".');
  }
  if (env('ALLOW_STAGING_SMOKE_TESTS') !== 'YES') {
    throw new Error('ABORT: ALLOW_STAGING_SMOKE_TESTS must equal "YES".');
  }
  const url = env('STAGING_SUPABASE_URL');
  const anonKey = env('STAGING_SUPABASE_ANON_KEY');
  const serviceKey = env('STAGING_SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) {
    throw new Error(
      'ABORT: Missing STAGING_SUPABASE_URL, STAGING_SUPABASE_ANON_KEY, or STAGING_SUPABASE_SERVICE_ROLE_KEY.'
    );
  }
  const oldRef = env('OLD_PROJECT_REF');
  if (oldRef && url.includes(oldRef)) {
    throw new Error('ABORT: STAGING_SUPABASE_URL matches OLD_PROJECT_REF.');
  }
  const prodUrl = env('PROD_SUPABASE_URL');
  if (prodUrl && url === prodUrl) {
    throw new Error('ABORT: STAGING_SUPABASE_URL matches PROD_SUPABASE_URL.');
  }
  return { url, anonKey, serviceKey };
}

function clientOpts() {
  return { auth: { persistSession: false, autoRefreshToken: false } };
}

async function runStep(group, name, fn) {
  try {
    const detail = await fn();
    record(group, name, 'PASS', detail || '');
    return true;
  } catch (err) {
    record(group, name, 'FAIL', err instanceof Error ? err.message : String(err));
    return false;
  }
}

async function main() {
  const { url, anonKey, serviceKey } = validateSafetyGates();
  const runId = `${Date.now()}-${randomBytes(3).toString('hex')}`;
  const password = `Meow!${randomBytes(12).toString('base64url')}`;
  const emailA = `meow-smoke-${runId}-a@example.invalid`;
  const emailB = `meow-smoke-${runId}-b@example.invalid`;

  const admin = createClient(url, serviceKey, clientOpts());
  const anonProbe = createClient(url, anonKey, clientOpts());
  const clientA = createClient(url, anonKey, clientOpts());
  const clientB = createClient(url, anonKey, clientOpts());

  let userAId = null;
  let userBId = null;
  let petAId = null;
  let petBId = null;
  let requestId = null;
  let conversationId = null;
  let sentMsgId = null;
  let syntheticToken = `fcm-staging-smoke-${runId}-${randomBytes(12).toString('hex')}`;
  let storageQueueIds = [];
  let pushOutboxIds = [];

  try {
    // 1. Auth & Profile Bootstrap
    const authOk = await runStep('auth', 'signup_bootstrap_and_signin', async () => {
      const a = await admin.auth.admin.createUser({
        email: emailA,
        password,
        email_confirm: true,
        user_metadata: { name: 'Smoke User A' },
      });
      assert(!a.error && a.data?.user?.id, a.error?.message || 'createUser A failed');
      userAId = a.data.user.id;

      const b = await admin.auth.admin.createUser({
        email: emailB,
        password,
        email_confirm: true,
        user_metadata: { name: 'Smoke User B' },
      });
      assert(!b.error && b.data?.user?.id, b.error?.message || 'createUser B failed');
      userBId = b.data.user.id;

      const signInA = await clientA.auth.signInWithPassword({ email: emailA, password });
      assert(!signInA.error && signInA.data?.session, signInA.error?.message || 'signIn A failed');
      const signInB = await clientB.auth.signInWithPassword({ email: emailB, password });
      assert(!signInB.error && signInB.data?.session, signInB.error?.message || 'signIn B failed');

      const { data: profA, error: pErr } = await clientA
        .from('profiles')
        .select('id, role, privacy_mode, show_phone_in_profile')
        .eq('id', userAId)
        .single();
      assert(!pErr && profA, pErr?.message || 'profile A not auto-created');
      assert(profA.role === 'user', `expected default role=user, got ${profA.role}`);
      assert(profA.privacy_mode === 'private', 'default privacy_mode must be private');
      assert(profA.show_phone_in_profile === false, 'default show_phone_in_profile must be false');
      return 'both users created, signed in, and bootstrapped privately';
    });

    if (!authOk) {
      throw new Error('Auth bootstrap failed; skipping dependent operational tests.');
    }

    // 2. RLS & Privilege Isolation
    await runStep('rls', 'private_pii_role_and_internal_tables_blocked', async () => {
      // Seed phone for User A
      const updPhone = await clientA
        .from('user_private_details')
        .update({ phone: '+201000000001' })
        .eq('user_id', userAId);
      assert(!updPhone.error, updPhone.error?.message || 'seed phone failed');

      // User B cannot read User A private details
      const leak = await clientB
        .from('user_private_details')
        .select('phone')
        .eq('user_id', userAId);
      assert((leak.data?.length || 0) === 0, 'User B must not see User A private details');

      // get_owner_phone_if_allowed must return null while private
      const phoneRpc = await clientB.rpc('get_owner_phone_if_allowed', { target_user_id: userAId });
      assert(!phoneRpc.error && phoneRpc.data === null, 'private phone leaked via RPC');

      // User B cannot escalate own role
      const esc = await clientB
        .from('profiles')
        .update({ role: 'admin' })
        .eq('id', userBId);
      assert(Boolean(esc.error), 'role escalation update must fail');

      // Internal tables denied to regular users
      for (const tbl of ['push_notification_outbox', 'account_deletion_otps', 'storage_cleanup_queue']) {
        const res = await clientB.from(tbl).select('*').limit(1);
        assert(Boolean(res.error), `regular user must be denied SELECT on ${tbl}`);
      }
      // admin_moderation_logs returns 0 rows for non-admin
      const mod = await clientB.from('admin_moderation_logs').select('id').limit(5);
      assert(!mod.error && (mod.data?.length || 0) === 0, 'non-admin saw admin_moderation_logs');

      // Anon cannot call service-only RPC
      const anonRpc = await anonProbe.rpc('execute_user_account_archive', {
        p_target_user_id: userBId,
      });
      assert(Boolean(anonRpc.error), 'anon must be blocked from execute_user_account_archive');
      return 'PII isolation, role guard, internal tables, and RPC guards verified';
    });

    // 3. Pets, Contact Request, Acceptance, Conversation, Auto-Greeting & Notifications
    await runStep('chat_flow', 'request_accept_creates_conversation_greeting_and_outbox', async () => {
      const pA = await clientA
        .from('pets')
        .insert({
          owner_id: userAId,
          name: 'Smoke Cat A',
          species: 'cat',
          gender: 'female',
          status: 'mating',
        })
        .select('id')
        .single();
      assert(!pA.error && pA.data?.id, pA.error?.message || 'insert pet A failed');
      petAId = pA.data.id;

      const pB = await clientB
        .from('pets')
        .insert({
          owner_id: userBId,
          name: 'Smoke Cat B',
          species: 'cat',
          gender: 'male',
          status: 'mating',
        })
        .select('id')
        .single();
      assert(!pB.error && pB.data?.id, pB.error?.message || 'insert pet B failed');
      petBId = pB.data.id;

      const reqRes = await clientB
        .from('contact_requests')
        .insert({
          sender_id: userBId,
          receiver_id: userAId,
          sender_pet_id: petBId,
          receiver_pet_id: petAId,
          type: 'mating',
          message: 'مرحبا للتزاوج',
        })
        .select('id')
        .single();
      assert(!reqRes.error && reqRes.data?.id, reqRes.error?.message || 'create request failed');
      requestId = reqRes.data.id;

      // Verify push_notification_outbox row enqueued for User A
      const outbox = await admin
        .from('push_notification_outbox')
        .select('id, event_type, recipient_user_id')
        .eq('target_request_id', requestId);
      assert(!outbox.error && (outbox.data?.length || 0) >= 1, 'push outbox row not enqueued on request');

      // User A accepts request
      const acc = await clientA
        .from('contact_requests')
        .update({ status: 'accepted' })
        .eq('id', requestId);
      assert(!acc.error, acc.error?.message || 'accept request failed');

      const conv = await clientA
        .from('conversations')
        .select('id')
        .eq('request_id', requestId)
        .single();
      assert(!conv.error && conv.data?.id, conv.error?.message || 'conversation not created');
      conversationId = conv.data.id;

      const msgs = await clientA
        .from('messages')
        .select('id, text, is_system, sender_id')
        .eq('conversation_id', conversationId);
      assert(!msgs.error && Array.isArray(msgs.data), msgs.error?.message || 'read messages failed');
      assert(
        msgs.data.some((m) => m.text === 'داااوووووود' && m.sender_id === userAId),
        'mating auto-greeting message missing'
      );
      return `conversation ${conversationId.slice(0, 8)} + mating greeting + push outbox verified`;
    });

    // 4. Messages Edit / Delete / Delivered / Read / Independent Hide
    if (conversationId) {
      await runStep('messages', 'send_deliver_edit_soft_delete_read_and_hide', async () => {
        const ins = await clientB
          .from('messages')
          .insert({
            conversation_id: conversationId,
            sender_id: userBId,
            is_system: false,
            type: 'text',
            text: 'initial smoke msg',
          })
          .select('id')
          .single();
        assert(!ins.error && ins.data?.id, ins.error?.message || 'send message failed');
        sentMsgId = ins.data.id;

        const deliv = await clientA.rpc('mark_messages_delivered', {
          p_conversation_id: conversationId,
        });
        assert(!deliv.error, deliv.error?.message || 'mark_messages_delivered failed');

        const edit = await clientB
          .from('messages')
          .update({ text: 'edited smoke msg', edited_at: new Date().toISOString() })
          .eq('id', sentMsgId)
          .select('text, edited_at')
          .single();
        assert(!edit.error && edit.data?.edited_at, edit.error?.message || 'edit message failed');

        const read = await clientA.rpc('mark_conversation_read', {
          p_conversation_id: conversationId,
        });
        assert(!read.error, read.error?.message || 'mark_conversation_read failed');

        const softDel = await clientB
          .from('messages')
          .update({ deleted_at: new Date().toISOString() })
          .eq('id', sentMsgId)
          .select('deleted_at')
          .single();
        assert(!softDel.error && softDel.data?.deleted_at, softDel.error?.message || 'soft delete failed');

        const hide = await clientB.rpc('hide_conversation_for_me', {
          p_conversation_id: conversationId,
        });
        assert(!hide.error, hide.error?.message || 'hide_conversation_for_me failed');

        const stateA = await clientA
          .from('conversation_user_state')
          .select('is_hidden')
          .eq('conversation_id', conversationId)
          .eq('user_id', userAId)
          .single();
        assert(!stateA.error && stateA.data?.is_hidden === false, 'hiding for B must not hide for A');
        return 'deliver, edit, read, soft-delete, and independent hide all passed';
      });

      // 5. Realtime Subscription
      await runStep('realtime', 'live_message_event_delivery', async () => {
        const liveText = `rt-ping-${runId}`;
        const received = await new Promise((resPromise, rejPromise) => {
          const timer = setTimeout(() => {
            clientA.removeChannel(channel);
            rejPromise(new Error('Realtime message event timed out after 8s'));
          }, 8000);

          const channel = clientA
            .channel(`smoke-rt-${runId}`)
            .on(
              'postgres_changes',
              {
                event: 'INSERT',
                schema: 'public',
                table: 'messages',
                filter: `conversation_id=eq.${conversationId}`,
              },
              (payload) => {
                if (payload?.new?.text === liveText) {
                  clearTimeout(timer);
                  clientA.removeChannel(channel);
                  resPromise(true);
                }
              }
            )
            .subscribe(async (status) => {
              if (status === 'SUBSCRIBED') {
                const { error } = await clientB.from('messages').insert({
                  conversation_id: conversationId,
                  sender_id: userBId,
                  is_system: false,
                  type: 'text',
                  text: liveText,
                });
                if (error) {
                  clearTimeout(timer);
                  clientA.removeChannel(channel);
                  rejPromise(new Error(error.message));
                }
              }
            });
        });
        assert(received === true, 'Realtime did not deliver event');
        return 'INSERT event received live via supabase_realtime';
      });
    } else {
      record('messages', 'send_deliver_edit_soft_delete_read_and_hide', 'SKIP', 'no conversationId');
      record('realtime', 'live_message_event_delivery', 'SKIP', 'no conversationId');
    }

    // 6. FCM Push Token Atomic Transfer
    await runStep('push_tokens', 'register_my_push_token_transfers_ownership', async () => {
      const tA = await clientA.rpc('register_my_push_token', {
        p_token: syntheticToken,
        p_platform: 'android',
        p_app_version: 'staging-smoke',
      });
      assert(!tA.error && tA.data === true, tA.error?.message || 'register token A failed');

      const tB = await clientB.rpc('register_my_push_token', {
        p_token: syntheticToken,
        p_platform: 'android',
        p_app_version: 'staging-smoke',
      });
      assert(!tB.error && tB.data === true, tB.error?.message || 'register token B failed');

      const rows = await admin
        .from('user_push_tokens')
        .select('user_id, is_active')
        .eq('token', syntheticToken);
      assert(!rows.error && Array.isArray(rows.data), rows.error?.message || 'query tokens failed');
      const activeRows = rows.data.filter((r) => r.is_active === true);
      assert(activeRows.length === 1 && activeRows[0].user_id === userBId, 'ownership did not transfer exclusively to B');
      return 'token deactivated on A and activated on B atomically';
    });

    // 7. Workers: Retry Backoff & Concurrent Claim (FOR UPDATE SKIP LOCKED)
    await runStep('workers', 'storage_claim_concurrency_and_push_retry_backoff', async () => {
      const testPath = `${userAId}/smoke-${runId}.jpg`;
      const qIns = await admin
        .from('storage_cleanup_queue')
        .insert({
          target_user_id: userAId,
          bucket_id: 'pet-photos',
          object_path: testPath,
          status: 'pending',
        })
        .select('id')
        .single();
      assert(!qIns.error && qIns.data?.id, qIns.error?.message || 'insert storage_cleanup_queue failed');
      storageQueueIds.push(qIns.data.id);

      const [c1, c2] = await Promise.all([
        admin.rpc('claim_pending_storage_cleanup', { p_limit: 5, p_stale_seconds: 300 }),
        admin.rpc('claim_pending_storage_cleanup', { p_limit: 5, p_stale_seconds: 300 }),
      ]);
      assert(!c1.error && !c2.error, c1.error?.message || c2.error?.message || 'claim RPC failed');
      const claimedA = (c1.data || []).filter((r) => r.id === qIns.data.id).length;
      const claimedB = (c2.data || []).filter((r) => r.id === qIns.data.id).length;
      assert(claimedA + claimedB === 1, `expected single atomic claim, got ${claimedA}+${claimedB}`);

      // Push outbox retry schedule + requeue
      const pIns = await admin
        .from('push_notification_outbox')
        .insert({
          recipient_user_id: userAId,
          event_type: 'new_message',
          title: 'Smoke Retry',
          body: 'Retry check',
          dedupe_key: `smoke-retry-${runId}`,
          status: 'failed',
          attempt_count: 1,
          max_attempts: 5,
        })
        .select('id, next_retry_at')
        .single();
      assert(!pIns.error && pIns.data?.id, pIns.error?.message || 'insert push outbox retry failed');
      pushOutboxIds.push(pIns.data.id);
      assert(Boolean(pIns.data.next_retry_at), 'trg_push_outbox_retry_schedule did not set next_retry_at');

      // Backdate next_retry_at and verify requeue
      await admin
        .from('push_notification_outbox')
        .update({ next_retry_at: new Date(Date.now() - 60_000).toISOString() })
        .eq('id', pIns.data.id);
      const reqOut = await admin.rpc('requeue_retryable_push_outbox', {
        p_batch_limit: 20,
        p_stale_processing_seconds: 120,
      });
      assert(!reqOut.error, reqOut.error?.message || 'requeue_retryable_push_outbox failed');
      const requeued = (reqOut.data || []).some((r) => r.id === pIns.data.id);
      assert(requeued, 'due failed push outbox row was not requeued to pending');
      return 'single atomic storage claim + push backoff/requeue verified';
    });

    // 8. Edge Functions (optional until deployed to Staging)
    if (env('RUN_EDGE_FUNCTION_SMOKE') === 'YES') {
      await runStep('edge_functions', 'process_background_jobs_auth_and_run', async () => {
        const fnUrl = `${url.replace(/\/$/, '')}/functions/v1/process-background-jobs`;
        const unauth = await fetch(fnUrl, { method: 'POST' });
        assert(unauth.status === 401, `expected 401 without auth, got ${unauth.status}`);

        const userJwt = (await clientB.auth.getSession()).data?.session?.access_token || '';
        const badJwt = await fetch(fnUrl, {
          method: 'POST',
          headers: { Authorization: `Bearer ${userJwt}` },
        });
        assert(badJwt.status === 401, `expected 401 for user JWT, got ${badJwt.status}`);

        const workerSecret = env('STAGING_BACKGROUND_JOBS_SECRET');
        const authHeaders = workerSecret
          ? { 'x-worker-secret': workerSecret }
          : { Authorization: `Bearer ${serviceKey}` };
        const okRes = await fetch(fnUrl, { method: 'POST', headers: authHeaders });
        assert(okRes.status === 200, `expected 200 for authorized worker, got ${okRes.status}`);
        const json = await okRes.json();
        assert(json?.ok === true, 'worker response ok != true');
        const warnings = Array.isArray(json?.warnings) ? json.warnings : [];
        assert(
          !warnings.includes('storage_claim_fallback_non_atomic'),
          'worker fell back to non-atomic claim on Staging!'
        );
        return `HTTP 200, warnings=${warnings.length}`;
      });
    } else {
      record(
        'edge_functions',
        'process_background_jobs_auth_and_run',
        'SKIP',
        'Set RUN_EDGE_FUNCTION_SMOKE=YES after deploying Edge Functions'
      );
    }

    // 9. Account Archive & Auth Deletion
    await runStep('account_deletion', 'execute_user_account_archive_and_auth_delete', async () => {
      const arch = await admin.rpc('execute_user_account_archive', {
        p_target_user_id: userBId,
        p_actor_user_id: userBId,
        p_reason: 'staging_smoke_cleanup',
      });
      assert(!arch.error && arch.data === true, arch.error?.message || 'archive RPC failed');

      const profB = await admin
        .from('profiles')
        .select('name, deleted_at, privacy_mode')
        .eq('id', userBId)
        .single();
      assert(!profB.error && profB.data?.deleted_at, 'archived profile missing deleted_at');
      assert(profB.data.name === 'حساب محذوف', `expected scrubbed name, got ${profB.data.name}`);

      const privB = await admin.from('user_private_details').select('user_id').eq('user_id', userBId);
      assert((privB.data?.length || 0) === 0, 'user_private_details not purged');

      const delAuth = await admin.auth.admin.deleteUser(userBId);
      assert(!delAuth.error, delAuth.error?.message || 'auth.admin.deleteUser failed');
      userBId = null;
      return 'profile scrubbed, private data purged, Auth user deleted cleanly';
    });

    if (env('RUN_EMAIL_SMOKE') === 'YES') {
      await runStep('email', 'send_support_email_auth_gate', async () => {
        const fnUrl = `${url.replace(/\/$/, '')}/functions/v1/send-support-email`;
        const unauth = await fetch(fnUrl, { method: 'POST' });
        assert(unauth.status === 401 || unauth.status === 403, `expected 401/403, got ${unauth.status}`);
        return `unauthenticated blocked with HTTP ${unauth.status}`;
      });
    } else {
      record('email', 'send_support_email_auth_gate', 'SKIP', 'Set RUN_EMAIL_SMOKE=YES to run');
    }
  } catch (fatal) {
    record('runner', 'fatal_abort', 'FAIL', fatal instanceof Error ? fatal.message : String(fatal));
  } finally {
    // Clean up synthetic records safely on Staging (PostgrestFilterBuilder is PromiseLike, not guaranteed to expose .catch)
    const safeIgnore = async (fn) => {
      try {
        await fn();
      } catch {
        // Best-effort cleanup
      }
    };
    for (const id of storageQueueIds) {
      await safeIgnore(() => admin.from('storage_cleanup_queue').delete().eq('id', id));
    }
    for (const id of pushOutboxIds) {
      await safeIgnore(() => admin.from('push_notification_outbox').delete().eq('id', id));
    }
    if (userAId) {
      await safeIgnore(() =>
        admin.rpc('execute_user_account_archive', {
          p_target_user_id: userAId,
          p_actor_user_id: userAId,
          p_reason: 'staging_smoke_cleanup',
        })
      );
      await safeIgnore(() => admin.auth.admin.deleteUser(userAId));
    }
    if (userBId) {
      await safeIgnore(() =>
        admin.rpc('execute_user_account_archive', {
          p_target_user_id: userBId,
          p_actor_user_id: userBId,
          p_reason: 'staging_smoke_cleanup',
        })
      );
      await safeIgnore(() => admin.auth.admin.deleteUser(userBId));
    }
    // Remove orphan test queue rows created by cleanup itself
    if (userAId || userBId) {
      await safeIgnore(() =>
        admin
          .from('storage_cleanup_queue')
          .delete()
          .like('object_path', `%smoke-${runId}%`)
      );
    }
    await safeIgnore(() => clientA.auth.signOut());
    await safeIgnore(() => clientB.auth.signOut());
  }

  const passed = RESULTS.filter((r) => r.status === 'PASS').length;
  const failed = RESULTS.filter((r) => r.status === 'FAIL').length;
  const skipped = RESULTS.filter((r) => r.status === 'SKIP').length;
  const report = {
    generatedAt: new Date().toISOString(),
    environment: 'staging',
    summary: { passed, failed, skipped, total: RESULTS.length },
    results: RESULTS,
  };
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(`\nSummary: PASS=${passed} FAIL=${failed} SKIP=${skipped} (saved to ${REPORT_PATH})`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
