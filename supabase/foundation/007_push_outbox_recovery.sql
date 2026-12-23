-- ============================================================================
-- Meow Clean-Start Rebuild - Push Outbox Recovery and Terminal Cleanup
-- Depends on 001..006. Earlier files are not modified.
-- Scope:
--   1. Harden requeue_retryable_push_outbox(integer, integer):
--        - Terminalize exhausted pending rows (attempt_count >= max_attempts).
--        - Terminalize stale processing rows at max_attempts.
--        - Requeue only rows with attempt_count < max_attempts:
--            due failed rows, stale processing rows, and stale pending rows
--            (fallback when webhook delivery failed).
--        - Return requeued rows (SETOF push_notification_outbox) so the worker
--          can dispatch them directly as a fallback path. Atomic claim in
--          send-push-notification prevents duplicate sends.
--   2. Harden prune_completed_push_outbox(integer):
--        - Also prune terminal failed rows (attempt_count >= max_attempts).
--   3. Add recovery index for stale pending/processing scans.
--   4. Record schema_metadata.push_recovery_version = 1.0.0.
-- No new tables. No new unique functions (2 existing functions replaced).
-- ============================================================================
BEGIN;

DROP FUNCTION IF EXISTS public.requeue_retryable_push_outbox(integer, integer);

CREATE OR REPLACE FUNCTION public.requeue_retryable_push_outbox(
  p_batch_limit integer DEFAULT 50,
  p_stale_processing_seconds integer DEFAULT 120
)
RETURNS SETOF public.push_notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_batch_limit, 50), 1), 200);
  v_stale integer := LEAST(GREATEST(COALESCE(p_stale_processing_seconds, 120), 30), 3600);
  v_now timestamptz := timezone('utc', now());
  v_stale_cutoff timestamptz := v_now - make_interval(secs => v_stale);
BEGIN
  -- Pending rows that already exhausted max_attempts must become terminal failed.
  UPDATE public.push_notification_outbox
  SET
    status = 'failed',
    locked_at = NULL,
    next_retry_at = NULL,
    last_error = COALESCE(NULLIF(TRIM(last_error), ''), 'max_attempts_reached')
  WHERE status = 'pending'
    AND attempt_count >= max_attempts;

  -- Stale processing rows at max_attempts become terminal failed (never reset to pending).
  UPDATE public.push_notification_outbox
  SET
    status = 'failed',
    locked_at = NULL,
    next_retry_at = NULL,
    last_error = COALESCE(NULLIF(TRIM(last_error), ''), 'stale_processing_max_attempts')
  WHERE status = 'processing'
    AND attempt_count >= max_attempts
    AND (
      (locked_at IS NOT NULL AND locked_at <= v_stale_cutoff)
      OR updated_at <= v_stale_cutoff
    );

  -- Requeue retryable failed rows, stale processing rows, and stale pending rows
  -- (fallback when webhook delivery failed). Never exceed max_attempts.
  RETURN QUERY
  WITH eligible AS (
    SELECT o.id
    FROM public.push_notification_outbox o
    WHERE o.attempt_count < o.max_attempts
      AND (
        (o.status = 'failed' AND (o.next_retry_at IS NULL OR o.next_retry_at <= v_now))
        OR (
          o.status = 'processing'
          AND (
            (o.locked_at IS NOT NULL AND o.locked_at <= v_stale_cutoff)
            OR o.updated_at <= v_stale_cutoff
          )
        )
        OR (o.status = 'pending' AND o.updated_at <= v_stale_cutoff)
      )
    ORDER BY COALESCE(o.next_retry_at, o.locked_at, o.updated_at) ASC, o.created_at ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.push_notification_outbox target
  SET
    status = 'pending',
    locked_at = NULL,
    next_retry_at = NULL
  FROM eligible
  WHERE target.id = eligible.id
  RETURNING target.*;
END;
$$;

REVOKE ALL ON FUNCTION public.requeue_retryable_push_outbox(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_retryable_push_outbox(integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.prune_completed_push_outbox(
  p_retention_days integer DEFAULT 14
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_days integer := LEAST(GREATEST(COALESCE(p_retention_days, 14), 1), 365);
  v_deleted integer := 0;
BEGIN
  DELETE FROM public.push_notification_outbox
  WHERE (
    status IN ('sent', 'skipped')
    OR (status = 'failed' AND attempt_count >= max_attempts)
  )
    AND COALESCE(processed_at, updated_at) < timezone('utc', now()) - make_interval(days => v_days);

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_completed_push_outbox(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_completed_push_outbox(integer) TO service_role;

CREATE INDEX IF NOT EXISTS idx_pno_stale_recovery
  ON public.push_notification_outbox (status, updated_at)
  WHERE status IN ('pending', 'failed', 'processing');

INSERT INTO public.schema_metadata (key, value, description)
VALUES (
  'push_recovery_version',
  '"1.0.0"'::jsonb,
  'Terminal stale/max-attempt push outbox recovery, fallback dispatch, and terminal failed cleanup'
)
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  description = EXCLUDED.description;

COMMIT;
