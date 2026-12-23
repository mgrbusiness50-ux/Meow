#!/usr/bin/env bash
# ============================================================================
# Meow — Safe Empty Supabase Staging Bootstrap Script
#
# Executes redesign baseline in strict order:
#   1. supabase/redesign/001_clean_schema.sql
#   2. supabase/redesign/002_security_rls_and_storage.sql
#   3. supabase/redesign/003_functions_triggers_and_workers.sql
#   4. supabase/redesign/staging/01_verify_schema_rls_storage.sql (read-only)
#
# Safety Gates:
#   - NEVER prints connection URLs or passwords.
#   - Requires TARGET_ENV=staging and ALLOW_STAGING_BOOTSTRAP=YES.
#   - Refuses Supabase transaction pooler (:6543); use direct DB port (:5432).
#   - Refuses OLD_PROJECT_REF match if provided.
#   - Refuses non-empty `public` schema unless ALLOW_REAPPLY=YES.
# ============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REDESIGN_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

if [[ "${TARGET_ENV:-}" != "staging" ]]; then
  echo "ABORT: Set TARGET_ENV=staging explicitly before running this script." >&2
  exit 1
fi

if [[ "${ALLOW_STAGING_BOOTSTRAP:-}" != "YES" ]]; then
  echo "ABORT: Set ALLOW_STAGING_BOOTSTRAP=YES to confirm applying SQL to the NEW empty Staging DB." >&2
  exit 1
fi

if [[ -z "${STAGING_DB_URL:-}" ]]; then
  echo "ABORT: STAGING_DB_URL is not set (use direct Postgres connection string on port 5432)." >&2
  exit 1
fi

if [[ "${STAGING_DB_URL}" == *":6543"* ]]; then
  echo "ABORT: Transaction pooler (:6543) detected. Use direct connection (:5432) for DDL migrations." >&2
  exit 1
fi

if [[ -n "${OLD_PROJECT_REF:-}" && "${STAGING_DB_URL}" == *"${OLD_PROJECT_REF}"* ]]; then
  echo "ABORT: STAGING_DB_URL matches OLD_PROJECT_REF. Refusing to touch the legacy database." >&2
  exit 1
fi

if [[ -n "${PROD_DB_URL:-}" && "${STAGING_DB_URL}" == "${PROD_DB_URL}" ]]; then
  echo "ABORT: STAGING_DB_URL matches PROD_DB_URL. Refusing to bootstrap Production." >&2
  exit 1
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "ABORT: psql is not installed or not in PATH." >&2
  exit 1
fi

# Verify target database public schema is empty (unless explicitly re-applying)
EXISTING_TABLES="$(psql "${STAGING_DB_URL}" -P pager=off -t -A -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';")"
EXISTING_TABLES="${EXISTING_TABLES//[[:space:]]/}"

if [[ "${EXISTING_TABLES}" != "0" && "${ALLOW_REAPPLY:-NO}" != "YES" ]]; then
  echo "ABORT: Target public schema already has ${EXISTING_TABLES} table(s). Use a brand-new empty DB or set ALLOW_REAPPLY=YES." >&2
  exit 1
fi

echo "[1/4] Applying 001_clean_schema.sql..."
psql "${STAGING_DB_URL}" -P pager=off -v ON_ERROR_STOP=1 -f "${REDESIGN_DIR}/001_clean_schema.sql"

echo "[2/4] Applying 002_security_rls_and_storage.sql..."
psql "${STAGING_DB_URL}" -P pager=off -v ON_ERROR_STOP=1 --single-transaction -f "${REDESIGN_DIR}/002_security_rls_and_storage.sql"

echo "[3/4] Applying 003_functions_triggers_and_workers.sql..."
psql "${STAGING_DB_URL}" -P pager=off -v ON_ERROR_STOP=1 --single-transaction -f "${REDESIGN_DIR}/003_functions_triggers_and_workers.sql"

echo "[4/4] Running read-only verification 01_verify_schema_rls_storage.sql..."
VERIFY_OUTPUT="$(psql "${STAGING_DB_URL}" -P pager=off -t -A -F '|' -v ON_ERROR_STOP=1 -f "${SCRIPT_DIR}/01_verify_schema_rls_storage.sql")"
echo "${VERIFY_OUTPUT}"

if [[ -z "${VERIFY_OUTPUT}" ]] || echo "${VERIFY_OUTPUT}" | grep -Eq '^[^|]+\|[^|]+\|FAIL\|'; then
  echo "RESULT: FAILED — one or more verification checks reported FAIL (or verification returned no rows)." >&2
  exit 2
fi

echo "RESULT: PASSED — Staging database bootstrap and structural verification succeeded."
