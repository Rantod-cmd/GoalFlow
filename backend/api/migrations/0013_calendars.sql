-- Calendar connection (owner request 2026-12-01, proposed design). The user adds the private iCal
-- address of a calendar (Google, Outlook, Apple); the API reads it regularly and keeps the busy
-- times, which the scheduler never plans over. Read-only: GoalFlow never writes to the calendar.

CREATE TABLE calendar_source (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  -- The private iCal address works like a password: it is never sent back to any client.
  ics_url text NOT NULL CHECK (char_length(ics_url) <= 2000),
  last_synced_at timestamptz(3),
  last_error text CHECK (char_length(last_error) <= 100),
  event_count integer NOT NULL DEFAULT 0,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (user_id, id)
);

-- Busy times read from a calendar, replaced on every refresh. Only what scheduling needs: when,
-- and a short title so the user can see why a time is busy.
CREATE TABLE calendar_busy (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  source_id uuid NOT NULL,
  starts_at timestamptz(3) NOT NULL,
  ends_at timestamptz(3) NOT NULL,
  title text NOT NULL CHECK (char_length(title) <= 200),
  all_day boolean NOT NULL DEFAULT false,
  FOREIGN KEY (user_id, source_id) REFERENCES calendar_source (user_id, id) ON DELETE CASCADE,
  CHECK (ends_at > starts_at)
);

CREATE INDEX calendar_busy_user_time ON calendar_busy (user_id, starts_at);

ALTER TABLE calendar_source ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_source FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON calendar_source
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

ALTER TABLE calendar_busy ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_busy FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON calendar_busy
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

GRANT SELECT, INSERT, DELETE ON calendar_source, calendar_busy TO goalflow_app;
GRANT UPDATE (name, last_synced_at, last_error, event_count, version, updated_at) ON calendar_source TO goalflow_app;
GRANT USAGE ON SEQUENCE calendar_busy_id_seq TO goalflow_app;

CREATE TRIGGER calendar_source_quota BEFORE INSERT ON calendar_source
  FOR EACH ROW EXECUTE FUNCTION enforce_row_quota('10');

-- Sources not refreshed for 15 minutes, for the background refresh (runs without a signed-in user,
-- so it bypasses RLS; it returns only ids, never addresses or events).
CREATE FUNCTION calendar_sources_due()
RETURNS TABLE (user_id uuid, source_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT s.user_id, s.id FROM calendar_source s
  JOIN app_user u ON u.id = s.user_id AND u.status = 'active'
  WHERE s.last_synced_at IS NULL OR s.last_synced_at < now() - interval '15 minutes'
  ORDER BY s.last_synced_at NULLS FIRST
  LIMIT 200
$$;
REVOKE ALL ON FUNCTION calendar_sources_due() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION calendar_sources_due() TO goalflow_app;
