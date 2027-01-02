import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SHA256_REGEX = /^[0-9a-f]{64}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeHtml(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function validateApkReleaseManifest(manifest) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('APK release manifest must be a JSON object.');
  }
  const latestVersion = String(manifest.latestVersion || '').trim();
  const latestBuildNumber = Number(manifest.latestBuildNumber || 0);
  const apkUrl = String(manifest.apkUrl || '').trim();
  const sha256 = String(manifest.sha256 || '').trim().toLowerCase();
  const releaseNotes = String(manifest.releaseNotes || '').trim();
  const publishedAt = String(manifest.publishedAt || '').trim();
  const mandatory = Boolean(manifest.mandatory);

  if (!latestVersion || !/^\d+\.\d+\.\d+/.test(latestVersion)) {
    throw new Error(`Invalid latestVersion: "${latestVersion}"`);
  }
  if (!Number.isInteger(latestBuildNumber) || latestBuildNumber <= 0) {
    throw new Error(`Invalid latestBuildNumber: "${manifest.latestBuildNumber}"`);
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(apkUrl);
  } catch {
    throw new Error('apkUrl must be a valid HTTPS URL.');
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error(`apkUrl must use https:// (got ${parsedUrl.protocol})`);
  }
  if (!SHA256_REGEX.test(sha256)) {
    throw new Error('apk-release.json must include a valid 64-char SHA-256 checksum.');
  }

  return {
    latestVersion,
    latestBuildNumber,
    apkUrl: parsedUrl.toString(),
    sha256,
    releaseNotes,
    publishedAt,
    mandatory,
  };
}

export function buildApkReleaseEmailPayload(manifest, options = {}) {
  const valid = validateApkReleaseManifest(manifest);
  const downloadPageUrl = String(options.officialDownloadUrl || valid.apkUrl).trim();
  const parsedPage = new URL(downloadPageUrl);
  if (parsedPage.protocol !== 'https:') {
    throw new Error('officialDownloadUrl must use https://');
  }

  const safeVersion = escapeHtml(valid.latestVersion);
  const safeNotes = escapeHtml(
    valid.releaseNotes || 'تحسينات في الأداء والأمان وتوافق أوسع مع أجهزة Android.'
  ).replace(/\n/g, '<br/>');
  const safeUrl = escapeHtml(parsedPage.toString());
  const safeSha = escapeHtml(valid.sha256);
  const badge = valid.mandatory ? 'تحديث مهم وموصى به فورًا' : 'تحديث جديد متاح الآن';
  const subject = `تحديث Meow الجديد v${valid.latestVersion} جاهز للتحميل`;

  const htmlContent = `<!doctype html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:24px;background:#FFF9E9;font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#2A2521;">
  <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:2px solid #F7E1C3;border-radius:20px;padding:24px;">
    <p style="margin:0 0 8px;font-size:12px;font-weight:700;color:#E67E22;">${badge}</p>
    <h1 style="margin:0 0 12px;font-size:22px;color:#3E2723;">إصدار Meow v${safeVersion} (Build ${valid.latestBuildNumber})</h1>
    <p style="margin:0 0 16px;font-size:14px;line-height:1.7;">
      تم إطلاق نسخة رسمية جديدة من تطبيق <strong>Meow</strong>. يمكنك التحديث مباشرة فوق النسخة الحالية بدون فقدان بياناتك أو حسابك.
    </p>
    <div style="background:#FFF8E7;border:1px solid #F3D9B1;border-radius:14px;padding:14px;margin:0 0 18px;">
      <p style="margin:0 0 6px;font-size:13px;font-weight:700;color:#3E2723;">أبرز التغييرات:</p>
      <p style="margin:0;font-size:13px;line-height:1.7;">${safeNotes}</p>
    </div>
    <p style="margin:0 0 18px;text-align:center;">
      <a href="${safeUrl}" style="display:inline-block;background:#E67E22;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:999px;">
        تحميل التحديث الرسمي
      </a>
    </p>
    <p style="margin:0 0 8px;font-size:11px;color:#6E6259;word-break:break-all;">
      بصمة التحقق (SHA-256): <code>${safeSha}</code>
    </p>
    <p style="margin:12px 0 0;font-size:11px;color:#8C827A;">
      تأكد دائمًا من التحميل من الرابط الرسمي لتطبيق Meow فقط. التطبيق لن يطلب منك أبدًا إلغاء تثبيت النسخة القديمة.
    </p>
  </div>
</body>
</html>`;

  const textContent = [
    `Meow - ${badge}`,
    `الإصدار الجديد: v${valid.latestVersion} (Build ${valid.latestBuildNumber})`,
    '',
    'أبرز التغييرات:',
    valid.releaseNotes || 'تحسينات في الأداء والأمان وتوافق أوسع مع أجهزة Android.',
    '',
    `رابط التحميل الرسمي: ${parsedPage.toString()}`,
    `بصمة التحقق (SHA-256): ${valid.sha256}`,
    '',
    'يمكنك تثبيت التحديث فوق النسخة الحالية بدون فقدان حسابك أو بياناتك.',
  ].join('\n');

  return {
    subject,
    htmlContent,
    textContent,
    metadata: valid,
  };
}

export function buildPushReleasePayload(manifest, options = {}) {
  const valid = validateApkReleaseManifest(manifest);
  const downloadPageUrl = String(options.officialDownloadUrl || valid.apkUrl).trim();
  return {
    eventType: 'apk_release_available',
    version: valid.latestVersion,
    buildNumber: valid.latestBuildNumber,
    mandatory: valid.mandatory,
    title: `تحديث Meow v${valid.latestVersion} متاح الآن`,
    body: valid.releaseNotes
      ? valid.releaseNotes.slice(0, 140)
      : 'نسخة رسمية جديدة بتحسينات مهمة في الأداء والأمان.',
    url: downloadPageUrl,
    sha256: valid.sha256,
  };
}

export function parseRecipientList(raw) {
  const items = String(raw || '')
    .split(/[\s,;]+/)
    .map((v) => v.trim())
    .filter(Boolean);
  return Array.from(new Set(items.filter((email) => EMAIL_REGEX.test(email))));
}

async function sendBrevoBatch({ apiKey, senderEmail, senderName, recipients, payload }) {
  let sentCount = 0;
  const results = [];
  for (const email of recipients) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': apiKey,
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: senderEmail, name: senderName },
        to: [{ email }],
        subject: payload.subject,
        htmlContent: payload.htmlContent,
        textContent: payload.textContent,
      }),
    });
    let messageId = '';
    try {
      const json = await res.json();
      if (json && typeof json.messageId === 'string') {
        messageId = json.messageId;
      }
    } catch {
      // Ignore JSON parse errors on empty error responses
    }
    results.push({ ok: res.ok, status: res.status, messageId: messageId || undefined });
    if (res.ok) sentCount += 1;
  }
  return { sentCount, total: recipients.length, results };
}

async function runCli() {
  const args = process.argv.slice(2);
  const manifestIdx = args.indexOf('--manifest');
  const dryRun = args.includes('--dry-run') || !args.includes('--send');
  const manifestPath =
    manifestIdx !== -1 && args[manifestIdx + 1]
      ? args[manifestIdx + 1]
      : 'public/updates/apk-release.json';

  const resolvedPath = path.resolve(process.cwd(), manifestPath);
  const manifest = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
  const officialDownloadUrl = (process.env.MEOW_OFFICIAL_DOWNLOAD_URL || '').trim() || undefined;
  const emailPayload = buildApkReleaseEmailPayload(manifest, { officialDownloadUrl });
  const pushPayload = buildPushReleasePayload(manifest, { officialDownloadUrl });
  const recipients = parseRecipientList(process.env.APK_RELEASE_NOTIFY_EMAILS || '');

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          version: emailPayload.metadata.latestVersion,
          buildNumber: emailPayload.metadata.latestBuildNumber,
          mandatory: emailPayload.metadata.mandatory,
          sha256Present: Boolean(emailPayload.metadata.sha256),
          subject: emailPayload.subject,
          recipientCount: recipients.length,
          pushEventType: pushPayload.eventType,
        },
        null,
        2
      )
    );
    return;
  }

  const brevoApiKey = (process.env.BREVO_API_KEY || '').trim();
  const senderEmail = (process.env.EMAIL_FROM || '').trim();
  const senderName = (process.env.EMAIL_FROM_NAME || 'Meow').trim() || 'Meow';

  if (!brevoApiKey || !senderEmail) {
    throw new Error('BREVO_API_KEY and EMAIL_FROM are required when using --send.');
  }
  if (recipients.length === 0) {
    console.log('[Meow Release Notify] No valid recipients configured; skipping email dispatch.');
  } else {
    const emailRes = await sendBrevoBatch({
      apiKey: brevoApiKey,
      senderEmail,
      senderName,
      recipients,
      payload: emailPayload,
    });
    console.log(
      JSON.stringify({
        event: 'apk_release_email_dispatch',
        provider: 'brevo',
        version: emailPayload.metadata.latestVersion,
        sentCount: emailRes.sentCount,
        total: emailRes.total,
        messageIds: emailRes.results.map((r) => r.messageId).filter(Boolean),
      })
    );
  }

  const pushWebhookUrl = (process.env.APK_RELEASE_PUSH_WEBHOOK_URL || '').trim();
  const pushWebhookSecret = (process.env.PUSH_WEBHOOK_SECRET || '').trim();
  if (pushWebhookUrl) {
    const parsedWebhook = new URL(pushWebhookUrl);
    if (parsedWebhook.protocol !== 'https:') {
      throw new Error('APK_RELEASE_PUSH_WEBHOOK_URL must use https://');
    }
    const pushRes = await fetch(parsedWebhook.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(pushWebhookSecret ? { 'x-webhook-secret': pushWebhookSecret } : {}),
      },
      body: JSON.stringify(pushPayload),
    });
    console.log(
      JSON.stringify({
        event: 'apk_release_push_dispatch',
        ok: pushRes.ok,
        status: pushRes.status,
        version: pushPayload.version,
      })
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runCli().catch((err) => {
    console.error('[Meow Release Notify] Failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
