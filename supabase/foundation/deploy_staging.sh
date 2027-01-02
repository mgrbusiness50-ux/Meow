#!/usr/bin/env bash
# =============================================================================
# Meow P7 — Automated Staging Setup, Deployment & Verification Script
# Target Project EXCLUSIVELY:
#   name: meow-staging
#   ref:  xpqddjbccaqqygrmhkme
#   url:  https://xpqddjbccaqqygrmhkme.supabase.co
#
# Safety guarantees:
#   - Contains ZERO secrets or passwords.
#   - Refuses to run against any project ref other than xpqddjbccaqqygrmhkme.
#   - Applies supabase/foundation/001..008 strictly in order with ON_ERROR_STOP=1.
#   - Never touches supabase/migrations/, supabase/redesign/, or production.
#   - Never enables deferred features (ads, stickers, clinics, store, rescue,
#     flexible_group_subset_enabled).
#
# Prerequisites on your machine:
#   1. Supabase CLI logged in (`supabase login`)
#   2. `psql` installed (for direct transactional SQL execution)
#   3. Environment variable DATABASE_URL set to the meow-staging Postgres URI
#      (Dashboard -> Project Settings -> Database -> Connection string -> URI).
#      If unset, the script prompts silently (input is hidden, never saved).
#
# Optional flags:
#   --skip-sql        Skip SQL files 001..008 (verify & deploy functions only)
#   --skip-functions  Skip Edge Functions deployment
#   --verify-only     Run read-only SQL + HTTP smoke verification only
# =============================================================================

set -euo pipefail

EXPECTED_REF="xpqddjbccaqqygrmhkme"
EXPECTED_URL="https://${EXPECTED_REF}.supabase.co"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

SKIP_SQL=0
SKIP_FUNCTIONS=0
VERIFY_ONLY=0

for arg in "$@"; do
  case "$arg" in
    --skip-sql) SKIP_SQL=1 ;;
    --skip-functions) SKIP_FUNCTIONS=1 ;;
    --verify-only)
      SKIP_SQL=1
      SKIP_FUNCTIONS=1
      VERIFY_ONLY=1
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

echo "=== Meow P7 Staging Automation ==="
echo "Target project ref: ${EXPECTED_REF}"
echo "Target URL:         ${EXPECTED_URL}"

# ---------------------------------------------------------------------------
# 1. Tool checks
# ---------------------------------------------------------------------------
require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "ERROR: Required command '$1' is not installed." >&2
    exit 1
  fi
}

require_cmd curl
if [[ "$SKIP_SQL" -eq 0 || "$VERIFY_ONLY" -eq 1 ]]; then
  require_cmd psql
fi
if [[ "$SKIP_FUNCTIONS" -eq 0 ]]; then
  require_cmd supabase
fi

# ---------------------------------------------------------------------------
# 2. Verify target project identity (ref guard)
# ---------------------------------------------------------------------------
if [[ -n "${TARGET_PROJECT_REF:-}" && "${TARGET_PROJECT_REF}" != "${EXPECTED_REF}" ]]; then
  echo "ABORT: TARGET_PROJECT_REF='${TARGET_PROJECT_REF}' does not match '${EXPECTED_REF}'." >&2
  exit 1
fi

if [[ "$SKIP_SQL" -eq 0 || "$VERIFY_ONLY" -eq 1 ]]; then
  if [[ -z "${DATABASE_URL:-}" ]]; then
    read -rsp "Enter meow-staging DATABASE_URL (hidden): " DATABASE_URL
    echo ""
  fi
  if [[ "$DATABASE_URL" != *"${EXPECTED_REF}"* ]]; then
    echo "ABORT: DATABASE_URL does not contain expected project ref '${EXPECTED_REF}'." >&2
    echo "Double-check you copied the meow-staging connection URI (Pooler or Direct)." >&2
    exit 1
  fi
fi

# ---------------------------------------------------------------------------
# 3. Apply SQL files 001..008 strictly in order
# ---------------------------------------------------------------------------
SQL_FILES=(
  "001_p1_foundation_schema.sql"
  "002_p1_reference_seed.sql"
  "003_p2_domain_schema.sql"
  "004_p3_rbac_security_audit.sql"
  "005_p4_ops_storage_outbox.sql"
  "006_notifications_push_completion.sql"
  "007_push_outbox_recovery.sql"
  "008_attachment_ownership_hardening.sql"
)

if [[ "$SKIP_SQL" -eq 0 ]]; then
  echo ""
  echo "=== Applying SQL files 001..008 ==="
  for fname in "${SQL_FILES[@]}"; do
    fpath="${SCRIPT_DIR}/${fname}"
    if [[ ! -f "$fpath" ]]; then
      echo "ERROR: Missing SQL file: $fpath" >&2
      exit 1
    fi
    echo "-> Running ${fname} ..."
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$fpath"
    echo "   OK: ${fname}"
  done
fi

# ---------------------------------------------------------------------------
# 4. Read-only post-SQL verification (schema, RLS, buckets, realtime, flags)
# ---------------------------------------------------------------------------
if [[ "$SKIP_SQL" -eq 0 || "$VERIFY_ONLY" -eq 1 ]]; then
  echo ""
  echo "=== Verifying database schema, RLS, seed, storage & realtime ==="
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
\echo '--- schema_metadata ---'
SELECT key, value FROM public.schema_metadata ORDER BY key;

\echo '--- public table count & RLS check (must return 0 rows without RLS) ---'
SELECT schemaname, tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public' AND rowsecurity = false;

\echo '--- app_sections (clinics/store/rescue must stay coming_soon & hidden) ---'
SELECT code, status, is_visible_in_nav FROM public.app_sections ORDER BY sort_order;

\echo '--- feature_flags (must all be false) ---'
SELECT key, enabled FROM public.feature_flags ORDER BY key;

\echo '--- legal & support recipient privacy check ---'
SELECT namespace, key, is_public, value
FROM public.app_config_entries
WHERE (namespace = 'legal') OR (namespace = 'global' AND key = 'support_email_recipient')
ORDER BY namespace, key;

\echo '--- public RPC check (must NOT contain mgrbusiness50@gmail.com) ---'
SELECT (public.get_public_app_config()::text NOT LIKE '%mgrbusiness50@gmail.com%') AS support_email_hidden_from_public;

\echo '--- storage buckets ---'
SELECT id, public, file_size_limit FROM storage.buckets ORDER BY id;

\echo '--- supabase_realtime tables (must be 5 tables) ---'
SELECT tablename FROM pg_publication_tables
WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
ORDER BY tablename;

\echo '--- reference data row counts ---'
SELECT 'pet_species' AS tbl, count(*) FROM public.pet_species
UNION ALL SELECT 'pet_breeds', count(*) FROM public.pet_breeds
UNION ALL SELECT 'pet_colors', count(*) FROM public.pet_colors
UNION ALL SELECT 'pet_personality_traits', count(*) FROM public.pet_personality_traits
UNION ALL SELECT 'health_statuses', count(*) FROM public.health_statuses
UNION ALL SELECT 'vaccination_statuses', count(*) FROM public.vaccination_statuses
UNION ALL SELECT 'geo_locations', count(*) FROM public.geo_locations
UNION ALL SELECT 'report_reasons', count(*) FROM public.report_reasons
UNION ALL SELECT 'support_categories', count(*) FROM public.support_categories
UNION ALL SELECT 'admin_roles', count(*) FROM public.admin_roles
UNION ALL SELECT 'role_permissions', count(*) FROM public.role_permissions;
SQL
fi

# ---------------------------------------------------------------------------
# 5. Deploy all 6 Edge Functions (uses supabase/config.toml verify_jwt rules)
# ---------------------------------------------------------------------------
if [[ "$SKIP_FUNCTIONS" -eq 0 ]]; then
  echo ""
  echo "=== Linking & deploying 6 Edge Functions to ${EXPECTED_REF} ==="
  (
    cd "$REPO_ROOT"
    supabase link --project-ref "${EXPECTED_REF}"
    supabase functions deploy admin-moderation --project-ref "${EXPECTED_REF}"
    supabase functions deploy send-support-email --project-ref "${EXPECTED_REF}"
    supabase functions deploy delete-account --project-ref "${EXPECTED_REF}"
    supabase functions deploy admin-reply-support --project-ref "${EXPECTED_REF}"
    supabase functions deploy send-push-notification --no-verify-jwt --project-ref "${EXPECTED_REF}"
    supabase functions deploy process-background-jobs --no-verify-jwt --project-ref "${EXPECTED_REF}"
  )
fi

# ---------------------------------------------------------------------------
# 6. HTTP Smoke Checks (non-destructive, unauthenticated negative tests)
# ---------------------------------------------------------------------------
echo ""
echo "=== HTTP Smoke Checks ==="
check_status() {
  local label="$1"
  local method="$2"
  local url="$3"
  local expected="$4"
  local code
  code="$(curl -sS -o /dev/null -w "%{http_code}" --max-time 10 -X "$method" "$url" || echo "ERR")"
  if [[ "$code" == "$expected" ]]; then
    echo "  PASS [${code}] ${label}"
  else
    echo "  WARN [${code}, expected ${expected}] ${label}"
  fi
}

check_status "REST API reachable" HEAD "${EXPECTED_URL}/rest/v1/" "401"
check_status "Privacy Policy URL" HEAD "https://meow-website.mgrbusiness50.workers.dev/privacy" "200"
check_status "Terms URL" HEAD "https://meow-website.mgrbusiness50.workers.dev/terms" "200"

check_status "Edge fn admin-moderation rejects anon" POST "${EXPECTED_URL}/functions/v1/admin-moderation" "401"
check_status "Edge fn send-support-email rejects anon" POST "${EXPECTED_URL}/functions/v1/send-support-email" "401"
check_status "Edge fn delete-account rejects anon" POST "${EXPECTED_URL}/functions/v1/delete-account" "401"
check_status "Edge fn admin-reply-support rejects anon" POST "${EXPECTED_URL}/functions/v1/admin-reply-support" "401"
check_status "Edge fn send-push-notification rejects anon" POST "${EXPECTED_URL}/functions/v1/send-push-notification" "401"
check_status "Edge fn process-background-jobs rejects anon" POST "${EXPECTED_URL}/functions/v1/process-background-jobs" "401"

echo ""
echo "=== Done! ==="
echo "Remember to verify Secrets in Supabase Dashboard -> Edge Functions -> Secrets,"
echo "configure the Database Webhook on public.push_notification_outbox (INSERT + UPDATE),"
echo "(UPDATE is required so requeued failed rows set back to pending are dispatched; non-pending UPDATE echoes are ignored),"
echo "schedule Cron every 2 minutes (timeout 60000ms) for process-background-jobs with x-worker-secret from Vault,"
echo "and configure Google OAuth. Canonical setup: supabase/admin/PUSH_OUTBOX_OPERATIONS.md"
