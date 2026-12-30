-- Dispatch a small batch of due scouts per run without sleeping inside the
-- transaction. pg_cron runs this every minute, so the batch size sets the
-- dispatch rate. The previous version slept 60 seconds between requests,
-- which could exceed statement_timeout and roll back the queued requests.
CREATE OR REPLACE FUNCTION dispatch_due_scouts()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  scout_record RECORD;
  supabase_url TEXT;
  service_role_key TEXT;
  request_id BIGINT;
  scouts_dispatched INT := 0;
BEGIN
  SELECT decrypted_secret INTO supabase_url
  FROM vault.decrypted_secrets WHERE name = 'project_url';

  SELECT decrypted_secret INTO service_role_key
  FROM vault.decrypted_secrets WHERE name = 'service_role_key';

  IF supabase_url IS NULL OR service_role_key IS NULL THEN
    RAISE WARNING 'Vault secrets not configured for dispatcher';
    RETURN;
  END IF;

  FOR scout_record IN
    SELECT s.id, s.title
    FROM scouts s
    LEFT JOIN scout_run_control c ON c.scout_id = s.id
    LEFT JOIN LATERAL (
      SELECT max(e.started_at) AS started_at
      FROM scout_executions e
      WHERE e.scout_id = s.id
    ) latest ON true
    CROSS JOIN LATERAL (
      SELECT GREATEST(s.last_run_at, latest.started_at, c.last_claim_at) AS last_run_at
    ) effective
    WHERE should_run_scout(s.frequency, effective.last_run_at, s.is_active,
        s.title, s.goal, s.description, s.location, s.search_queries)
      AND NOT EXISTS (
        SELECT 1 FROM scout_executions e
        WHERE e.scout_id = s.id AND e.status = 'running'
      )
    ORDER BY COALESCE(effective.last_run_at, '1970-01-01'::timestamptz), s.id
    LIMIT 3
  LOOP
    SELECT net.http_post(
      url := supabase_url || '/functions/v1/scout-cron?scoutId=' || scout_record.id,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || service_role_key
      ),
      body := jsonb_build_object('scoutId', scout_record.id)
    ) INTO request_id;

    scouts_dispatched := scouts_dispatched + 1;
    RAISE NOTICE 'Dispatched scout % (request %)', scout_record.title, request_id;
  END LOOP;

  IF scouts_dispatched > 0 THEN
    RAISE NOTICE 'Dispatched % scouts', scouts_dispatched;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION dispatch_due_scouts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION dispatch_due_scouts() TO postgres, service_role;
