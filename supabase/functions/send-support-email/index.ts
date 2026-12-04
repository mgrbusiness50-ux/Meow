// ============================================================================
// Meow Edge Function: send-support-email
// Sends a real support ticket email via Resend when a verified user submits
// a Contact Us message stored in public.support_messages.
//
// Required Supabase Edge Function Secrets (DO NOT commit real values):
//   SUPABASE_URL
//   SUPABASE_ANON_KEY
//   SUPABASE_SERVICE_ROLE_KEY
//   RESEND_API_KEY
//   EMAIL_FROM             (e.g. "Meow Support <onboarding@resend.dev>")
//   SUPPORT_TO_EMAIL       (defaults to "meow.app.support@gmail.com")
// ============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const CATEGORY_LABELS_AR: Record<string, string> = {
  general: 'عام / استفسار',
  technical: 'مشكلة تقنية',
  report: 'بلاغ أو إساءة',
  suggestion: 'اقتراح تحسين',
  account: 'الحساب والخصوصية',
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sanitizeHeaderValue(value: unknown): string {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim();
  const supabaseAnonKey = (Deno.env.get('SUPABASE_ANON_KEY') ?? '').trim();
  const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  const resendApiKey = (Deno.env.get('RESEND_API_KEY') ?? '').trim();
  const emailFrom =
    sanitizeHeaderValue(Deno.env.get('EMAIL_FROM')) || 'Meow Support <onboarding@resend.dev>';
  const supportToEmail =
    sanitizeHeaderValue(Deno.env.get('SUPPORT_TO_EMAIL')) || 'meow.app.support@gmail.com';

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'Server environment is not configured' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return jsonResponse({ error: 'Missing bearer token' }, 401);
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: 'Invalid or expired session' }, 401);
  }

  let body: { supportMessageId?: string } = {};
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }

  const supportMessageId = (body.supportMessageId || '').trim();
  if (!supportMessageId || !UUID_REGEX.test(supportMessageId)) {
    return jsonResponse({ error: 'Valid supportMessageId is required' }, 400);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey);

  const { data: ticket, error: ticketError } = await adminClient
    .from('support_messages')
    .select(
      'id, user_id, sender_name, sender_email, sender_phone, category, attachment_path, subject, message, email_notified, created_at'
    )
    .eq('id', supportMessageId)
    .maybeSingle();

  if (ticketError || !ticket) {
    return jsonResponse({ error: 'Support ticket not found' }, 404);
  }

  if (ticket.user_id !== user.id) {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }

  if (ticket.email_notified) {
    return jsonResponse({ ok: true, alreadySent: true });
  }

  // Server-side per-user email send rate limit check (max 5 emails / 10 minutes)
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count: recentEmailCount } = await adminClient
    .from('support_messages')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .eq('email_notified', true)
    .gte('email_notified_at', tenMinutesAgo);

  if ((recentEmailCount ?? 0) >= 5) {
    return jsonResponse({ error: 'Rate limit exceeded for support emails' }, 429);
  }

  if (!resendApiKey) {
    return jsonResponse({ error: 'RESEND_API_KEY secret is not configured' }, 503);
  }

  let attachmentSignedUrl: string | null = null;
  if (ticket.attachment_path) {
    const { data: signedData, error: signErr } = await adminClient.storage
      .from('support-attachments')
      .createSignedUrl(ticket.attachment_path, 7 * 24 * 3600);
    if (signErr) {
      console.warn('[send-support-email] Attachment signed URL error:', signErr.message);
    } else {
      attachmentSignedUrl = signedData?.signedUrl ?? null;
    }
  }

  const categoryKey = String(ticket.category || 'general');
  const categoryLabel = CATEGORY_LABELS_AR[categoryKey] || categoryKey;
  const rawReplyEmail = sanitizeHeaderValue(ticket.sender_email || user.email || '');
  const replyToEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawReplyEmail) ? rawReplyEmail : '';
  const safeSubject = sanitizeHeaderValue(ticket.subject || '').slice(0, 140);

  const html = `
    <div dir="rtl" style="font-family: Arial, sans-serif; line-height: 1.7; color: #2A2521; background: #FFF9E9; padding: 24px;">
      <div style="max-width: 620px; margin: 0 auto; background: #ffffff; border: 2px solid #FFE2C5; border-radius: 20px; padding: 24px;">
        <h2 style="margin: 0 0 12px; color: #E67E22;">رسالة دعم جديدة — تطبيق Meow</h2>
        <p style="margin: 4px 0;"><strong>التصنيف:</strong> ${escapeHtml(categoryLabel)}</p>
        <p style="margin: 4px 0;"><strong>الاسم:</strong> ${escapeHtml(ticket.sender_name)}</p>
        <p style="margin: 4px 0;"><strong>البريد الإلكتروني:</strong> ${escapeHtml(replyToEmail || 'غير متوفر')}</p>
        <p style="margin: 4px 0;"><strong>رقم الهاتف:</strong> ${escapeHtml(ticket.sender_phone || 'غير متوفر')}</p>
        <p style="margin: 4px 0;"><strong>معرف المستخدم:</strong> ${escapeHtml(ticket.user_id)}</p>
        <p style="margin: 4px 0;"><strong>معرف الرسالة:</strong> ${escapeHtml(ticket.id)}</p>
        <hr style="border: 0; border-top: 1px solid #FFE2C5; margin: 16px 0;" />
        <p style="margin: 4px 0;"><strong>الموضوع:</strong> ${escapeHtml(ticket.subject)}</p>
        <div style="margin-top: 10px; padding: 14px; background: #FFFDF7; border: 1px solid #FFE2C5; border-radius: 12px; white-space: pre-wrap;">${escapeHtml(ticket.message)}</div>
        ${
          attachmentSignedUrl
            ? `<p style="margin-top: 14px;"><strong>المرفق:</strong> <a href="${escapeHtml(attachmentSignedUrl)}" target="_blank" rel="noopener noreferrer">عرض الصورة المرفقة</a></p>`
            : ''
        }
      </div>
    </div>
  `;

  const emailPayload: Record<string, unknown> = {
    from: emailFrom,
    to: [supportToEmail],
    subject: `[Meow Support][${sanitizeHeaderValue(categoryLabel)}] ${safeSubject}`,
    html,
  };
  if (replyToEmail) {
    emailPayload.reply_to = replyToEmail;
  }

  const resendRes = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(emailPayload),
  });

  if (!resendRes.ok) {
    const errText = await resendRes.text();
    console.error('[send-support-email] Resend error:', resendRes.status, errText);
    return jsonResponse({ error: 'Failed to deliver support email' }, 502);
  }

  const { error: updateErr } = await adminClient
    .from('support_messages')
    .update({
      email_notified: true,
      email_notified_at: new Date().toISOString(),
    })
    .eq('id', ticket.id);

  if (updateErr) {
    console.warn('[send-support-email] Failed to mark email_notified:', updateErr.message);
  }

  return jsonResponse({ ok: true, id: ticket.id });
});
