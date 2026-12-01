-- Security hardening before launch (H1 review, 2026-12-01).

-- 1. Supabase exposes the public schema to its own roles (anon, authenticated) through the Data
-- API, and by default grants them every new table and function. GoalFlow does not use the Data
-- API: only the GoalFlow API (role goalflow_api) may touch these objects. Remove every grant and
-- the default grants for future objects. The roles exist only on Supabase, not in local Postgres.
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE CREATE ON SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- Every role inherits PUBLIC, and Postgres lets PUBLIC run new functions by default. Only the
-- roles that are granted a function (goalflow_app) may run it. Trigger functions need no grant.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- The migration log is not user data: nobody but the owner may change it.
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE schema_migrations FORCE ROW LEVEL SECURITY;

-- 2. SECURITY DEFINER functions look up pg_catalog first, so no other schema can shadow a name.
ALTER FUNCTION ensure_app_user(text) SET search_path = pg_catalog, public;
ALTER FUNCTION ensure_app_user_status(text) SET search_path = pg_catalog, public;
ALTER FUNCTION accounts_due_for_erasure() SET search_path = pg_catalog, public;
ALTER FUNCTION erase_account(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION purge_finished_ai_jobs() SET search_path = pg_catalog, public;

-- 3. Row quotas per user, so one account cannot grow without limit and slow the shared service.
-- Far above any real personal use. Errors use SQLSTATE GFQ01, which the API returns as
-- 422 quota_exceeded.
CREATE FUNCTION enforce_row_quota() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_count bigint;
BEGIN
  EXECUTE format('SELECT count(*) FROM %I WHERE user_id = $1', TG_TABLE_NAME) INTO v_count USING NEW.user_id;
  IF v_count >= TG_ARGV[0]::bigint THEN
    RAISE EXCEPTION 'row quota reached for %', TG_TABLE_NAME USING ERRCODE = 'GFQ01';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER goal_quota BEFORE INSERT ON goal FOR EACH ROW EXECUTE FUNCTION enforce_row_quota('1000');
CREATE TRIGGER milestone_quota BEFORE INSERT ON milestone FOR EACH ROW EXECUTE FUNCTION enforce_row_quota('5000');
CREATE TRIGGER task_quota BEFORE INSERT ON task FOR EACH ROW EXECUTE FUNCTION enforce_row_quota('20000');
CREATE TRIGGER availability_rule_quota BEFORE INSERT ON availability_rule
  FOR EACH ROW EXECUTE FUNCTION enforce_row_quota('200');
CREATE TRIGGER availability_exception_quota BEFORE INSERT ON availability_exception
  FOR EACH ROW EXECUTE FUNCTION enforce_row_quota('2000');
CREATE TRIGGER progress_entry_quota BEFORE INSERT ON progress_entry
  FOR EACH ROW EXECUTE FUNCTION enforce_row_quota('50000');
CREATE TRIGGER time_log_quota BEFORE INSERT ON time_log FOR EACH ROW EXECUTE FUNCTION enforce_row_quota('50000');

GRANT EXECUTE ON FUNCTION enforce_row_quota() TO goalflow_app;
