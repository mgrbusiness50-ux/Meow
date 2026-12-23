// ============================================================================
// Shared Transactional Email Provider Abstraction (Resend default, Brevo-ready)
//
// Keeps Resend active as the default provider until Brevo is explicitly
// configured and tested via server-side environment variables:
//   EMAIL_PROVIDER=resend | brevo   (defaults to 'resend')
//   EMAIL_FROM="Meow Support <noreply@yourdomain.com>"
//   RESEND_API_KEY=...              (required when EMAIL_PROVIDER=resend)
//   BREVO_API_KEY=...               (required when EMAIL_PROVIDER=brevo)
// ============================================================================

import { getRuntimeEnv, sanitizeHeaderValue, sanitizeShortError } from './http.ts';

export type EmailProviderName = 'resend' | 'brevo';

export interface EmailProviderConfig {
  provider: EmailProviderName;
  apiKey: string;
  emailFrom: string;
  senderName: string;
  senderEmail: string;
  configured: boolean;
  missingReason?: 'missing_api_key' | 'missing_email_from';
  missingEnvKey?: string;
}

export interface EmailSendParams {
  to: string;
  subject: string;
  html: string;
  replyTo?: string;
}

export interface EmailSendResult {
  ok: boolean;
  status: number;
  provider: EmailProviderName;
  errorText?: string;
}

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseSenderIdentity(rawFrom: string): { name: string; email: string } {
  const clean = sanitizeHeaderValue(rawFrom);
  const match = clean.match(/^(.*)<([^>]+)>$/);
  if (match) {
    const name = match[1].trim().replace(/^["']|["']$/g, '') || 'Meow';
    const email = match[2].trim();
    return { name, email };
  }
  return { name: 'Meow', email: clean };
}

export function resolveEmailProviderConfig(
  envReader: (key: string) => string = getRuntimeEnv
): EmailProviderConfig {
  const requestedRaw = envReader('EMAIL_PROVIDER').trim().toLowerCase();
  const provider: EmailProviderName = requestedRaw === 'brevo' ? 'brevo' : 'resend';

  const emailFrom = sanitizeHeaderValue(envReader('EMAIL_FROM'));
  const parsedSender = parseSenderIdentity(emailFrom);
  const hasValidSenderEmail = SIMPLE_EMAIL_REGEX.test(parsedSender.email);

  const hasVerifiedEmailFrom =
    Boolean(emailFrom) &&
    hasValidSenderEmail &&
    !(provider === 'resend' && emailFrom.toLowerCase().includes('onboarding@resend.dev'));

  const apiKeyEnvName = provider === 'brevo' ? 'BREVO_API_KEY' : 'RESEND_API_KEY';
  const apiKey = envReader(apiKeyEnvName);

  if (!apiKey) {
    return {
      provider,
      apiKey: '',
      emailFrom,
      senderName: parsedSender.name,
      senderEmail: parsedSender.email,
      configured: false,
      missingReason: 'missing_api_key',
      missingEnvKey: apiKeyEnvName,
    };
  }

  if (!hasVerifiedEmailFrom) {
    return {
      provider,
      apiKey,
      emailFrom,
      senderName: parsedSender.name,
      senderEmail: parsedSender.email,
      configured: false,
      missingReason: 'missing_email_from',
      missingEnvKey: 'EMAIL_FROM',
    };
  }

  return {
    provider,
    apiKey,
    emailFrom,
    senderName: parsedSender.name,
    senderEmail: parsedSender.email,
    configured: true,
  };
}

export async function sendTransactionalEmail(
  config: Pick<EmailProviderConfig, 'provider' | 'apiKey' | 'emailFrom' | 'senderName' | 'senderEmail'>,
  params: EmailSendParams,
  timeoutMs = 10_000
): Promise<EmailSendResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const cleanReplyTo = params.replyTo ? sanitizeHeaderValue(params.replyTo) : '';
  const hasReplyTo = SIMPLE_EMAIL_REGEX.test(cleanReplyTo);

  try {
    let res: Response;
    if (config.provider === 'brevo') {
      const brevoPayload: Record<string, unknown> = {
        sender: {
          name: config.senderName || 'Meow',
          email: config.senderEmail,
        },
        to: [{ email: params.to }],
        subject: params.subject,
        htmlContent: params.html,
      };
      if (hasReplyTo) {
        brevoPayload.replyTo = { email: cleanReplyTo };
      }

      res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': config.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(brevoPayload),
        signal: controller.signal,
      });
    } else {
      const resendPayload: Record<string, unknown> = {
        from: config.emailFrom,
        to: [params.to],
        subject: params.subject,
        html: params.html,
      };
      if (hasReplyTo) {
        resendPayload.reply_to = cleanReplyTo;
      }

      res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(resendPayload),
        signal: controller.signal,
      });
    }

    if (res.ok) {
      return { ok: true, status: res.status, provider: config.provider };
    }
    const rawErr = await res.text().catch(() => '');
    return {
      ok: false,
      status: res.status,
      provider: config.provider,
      errorText: sanitizeShortError(rawErr || `${config.provider} HTTP ${res.status}`),
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      provider: config.provider,
      errorText: sanitizeShortError(
        err instanceof Error ? err.message : `${config.provider} network error`
      ),
    };
  } finally {
    clearTimeout(timer);
  }
}
