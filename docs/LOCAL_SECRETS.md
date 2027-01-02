# Local Secrets — Keep Outside the Repository

Local platform setup files and credentials must stay outside the Git project folder.

| Local file | Purpose |
| --- | --- |
| `Platform-Setup/Brevo/BREVO_API_KEY.txt.txt` | Brevo API key for OTP and transactional email |
| `Platform-Setup/Supabase/Project-Info.txt.txt` | Staging project reference and URL notes |
| `Platform-Setup/Freebase/google-services.json` | Firebase Android config for `com.meow.app` |
| `meow-50b34-e64d7efa3eeb.json` | Firebase service account key (FCM HTTP v1) |
| `Platform-Setup/Supabase/push-activation.local.env` | Local-only Push activation values: `PROJECT_REF`, `ALLOWED_ORIGINS`, generated `PUSH_WEBHOOK_SECRET`, generated `BACKGROUND_JOBS_SECRET`, `FIREBASE_SERVICE_ACCOUNT_JSON` (single line) |

Rules:

- Do not commit these files. `.gitignore` and `.gitleaks.toml` block them.
- Do not paste their values into docs, chat, issues, or logs.
- Production values live only in GitHub Actions Secrets and Supabase Edge Function Secrets.
- If a key is ever committed or shared, rotate it in the provider dashboard.

`security_spec.md` and `walkthrough.md` are documentation only and live in `docs/`.
