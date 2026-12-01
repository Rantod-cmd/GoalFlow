-- Identity tables, row-level security, and the restricted API role grants.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'goalflow_app') THEN
    CREATE ROLE goalflow_app NOLOGIN;
  END IF;
END $$;

-- Returns the user id set by the API for the current transaction, or null.
CREATE FUNCTION app_current_user_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE TABLE app_user (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_subject text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending_deletion', 'deleted')),
  locale text NOT NULL DEFAULT 'en',
  deletion_requested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE device (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('windows', 'android', 'ios', 'web')),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 100),
  local_llm_capable boolean NOT NULL DEFAULT false,
  local_llm_status text CHECK (local_llm_status IN ('available', 'unavailable', 'unknown')),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, id)
);

CREATE TABLE user_profile (
  user_id uuid PRIMARY KEY REFERENCES app_user (id) ON DELETE CASCADE,
  timezone text NOT NULL,
  wake_time time,
  sleep_time time,
  max_daily_work_minutes integer NOT NULL CHECK (max_daily_work_minutes BETWEEN 15 AND 960),
  focus_block_minutes integer NOT NULL DEFAULT 50 CHECK (focus_block_minutes BETWEEN 5 AND 240),
  break_minutes integer NOT NULL DEFAULT 5 CHECK (break_minutes BETWEEN 1 AND 120),
  slot_minutes integer NOT NULL DEFAULT 15 CHECK (slot_minutes IN (5, 10, 15, 30)),
  learning_enabled boolean NOT NULL DEFAULT true,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE app_user ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_user FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON app_user
  USING (id = app_current_user_id())
  WITH CHECK (id = app_current_user_id());

ALTER TABLE device ENABLE ROW LEVEL SECURITY;
ALTER TABLE device FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON device
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());

ALTER TABLE user_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_profile FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON user_profile
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());

-- Finds or creates the app user for an auth provider subject.
-- SECURITY DEFINER because the lookup happens before the user id is known (RLS would hide the row).
-- Requires the migration role to bypass RLS (true for local superuser and Supabase "postgres").
CREATE FUNCTION ensure_app_user(p_subject text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO app_user (auth_subject) VALUES (p_subject) ON CONFLICT (auth_subject) DO NOTHING;
  SELECT id INTO v_id FROM app_user WHERE auth_subject = p_subject;
  RETURN v_id;
END $$;

REVOKE ALL ON FUNCTION ensure_app_user(text) FROM PUBLIC;

GRANT USAGE ON SCHEMA public TO goalflow_app;
GRANT EXECUTE ON FUNCTION app_current_user_id() TO goalflow_app;
GRANT EXECUTE ON FUNCTION ensure_app_user(text) TO goalflow_app;
GRANT SELECT, UPDATE ON app_user TO goalflow_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON device TO goalflow_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_profile TO goalflow_app;
