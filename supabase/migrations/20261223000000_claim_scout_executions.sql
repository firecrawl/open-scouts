CREATE TABLE scout_run_control (
  scout_id uuid PRIMARY KEY REFERENCES scouts(id) ON DELETE CASCADE,
  last_claim_at timestamptz NOT NULL
);

ALTER TABLE scout_run_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON scout_run_control FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON scout_run_control TO service_role;

DROP POLICY IF EXISTS "Users can update executions for their scouts" ON scout_executions;
DROP POLICY IF EXISTS "Users can delete executions for their scouts" ON scout_executions;
CREATE POLICY "Users can delete finished executions for their scouts"
  ON scout_executions FOR DELETE
  USING (status IN ('completed', 'failed') AND EXISTS (
    SELECT 1 FROM scouts WHERE scouts.id = scout_executions.scout_id
      AND scouts.user_id = (SELECT auth.uid())
  ));

CREATE OR REPLACE FUNCTION claim_scout_execution(
  p_scout_id uuid,
  p_run_type text,
  p_user_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  selected_scout scouts%ROWTYPE;
  latest_start timestamptz;
  last_claim timestamptz;
  execution_id uuid;
  remaining_seconds integer;
BEGIN
  IF p_run_type IS NULL OR p_run_type NOT IN ('manual', 'scheduled') OR
    (p_run_type = 'manual' AND p_user_id IS NULL) OR
    (p_run_type = 'scheduled' AND p_user_id IS NOT NULL) THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  SELECT * INTO selected_scout FROM scouts WHERE id = p_scout_id FOR UPDATE;
  IF jsonb_typeof(selected_scout.search_queries) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;
  IF NOT FOUND OR (p_run_type = 'manual' AND selected_scout.user_id IS DISTINCT FROM p_user_id) OR
    NOT COALESCE(selected_scout.is_active, false) OR
    NULLIF(selected_scout.title, '') IS NULL OR NULLIF(selected_scout.goal, '') IS NULL OR
    NULLIF(selected_scout.description, '') IS NULL OR selected_scout.location IS NULL OR
    selected_scout.frequency IS NULL OR
    jsonb_array_length(selected_scout.search_queries) = 0 THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  IF EXISTS (SELECT 1 FROM scout_executions WHERE scout_id = p_scout_id AND status = 'running') THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  SELECT started_at INTO latest_start FROM scout_executions
    WHERE scout_id = p_scout_id ORDER BY started_at DESC LIMIT 1;
  latest_start := GREATEST(latest_start, selected_scout.last_run_at);
  SELECT last_claim_at INTO last_claim FROM scout_run_control WHERE scout_id = p_scout_id;

  IF p_run_type = 'scheduled' THEN
    IF NOT should_run_scout(selected_scout.frequency, GREATEST(latest_start, last_claim),
      selected_scout.is_active,
      selected_scout.title, selected_scout.goal, selected_scout.description,
      selected_scout.location, selected_scout.search_queries) THEN
      RETURN jsonb_build_object('status', 'not_due');
    END IF;
  ELSIF GREATEST(latest_start, last_claim) > now() - interval '20 minutes' THEN
    remaining_seconds := CEIL(EXTRACT(EPOCH FROM (
      GREATEST(latest_start, last_claim) + interval '20 minutes' - now())));
    RETURN jsonb_build_object('status', 'cooldown', 'cooldown_remaining', remaining_seconds);
  END IF;

  INSERT INTO scout_executions (scout_id, status) VALUES (p_scout_id, 'running')
    RETURNING id INTO execution_id;
  INSERT INTO scout_run_control (scout_id, last_claim_at) VALUES (p_scout_id, now())
    ON CONFLICT (scout_id) DO UPDATE SET last_claim_at = excluded.last_claim_at;
  UPDATE scouts SET last_run_at = now() WHERE id = p_scout_id;
  RETURN jsonb_build_object('status', 'accepted', 'execution_id', execution_id);
END;
$$;

REVOKE ALL ON FUNCTION claim_scout_execution(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_scout_execution(uuid, text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION enforce_scout_count()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.user_id IS NULL THEN
    RAISE EXCEPTION 'A scout owner is required';
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 0));
    IF (SELECT count(*) FROM scouts WHERE user_id = NEW.user_id) >= 5 THEN
      RAISE EXCEPTION 'Scout limit reached';
    END IF;
  ELSIF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 0));
    IF (SELECT count(*) FROM scouts WHERE user_id = NEW.user_id) >= 5 THEN
      RAISE EXCEPTION 'Scout limit reached';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER enforce_scout_count_before_write
  BEFORE INSERT OR UPDATE OF user_id ON scouts
  FOR EACH ROW EXECUTE FUNCTION enforce_scout_count();
