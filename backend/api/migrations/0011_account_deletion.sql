-- Account deletion with a 30-day grace period and data retention (Phase 7: H2, owner decision
-- Q5 on 2026-12-01). Deleting an account hides it at once; the data is erased 30 days later
-- unless the user cancels. Finished AI jobs are erased 30 days after they finish.

-- Like ensure_app_user, but also returns the account status so the API can limit what an account
-- waiting for deletion may do.
CREATE FUNCTION ensure_app_user_status(p_subject text)
RETURNS TABLE (id uuid, status text, deletion_requested_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO app_user (auth_subject) VALUES (p_subject) ON CONFLICT (auth_subject) DO NOTHING;
  RETURN QUERY SELECT u.id, u.status, u.deletion_requested_at FROM app_user u WHERE u.auth_subject = p_subject;
END $$;

-- Accounts whose grace period is over. Runs without a signed-in user, so it bypasses RLS.
CREATE FUNCTION accounts_due_for_erasure()
RETURNS TABLE (id uuid, auth_subject text)
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  SELECT u.id, u.auth_subject FROM app_user u
  WHERE u.status = 'pending_deletion' AND u.deletion_requested_at < now() - interval '30 days'
  ORDER BY u.deletion_requested_at
  LIMIT 100
$$;

-- Erases one account and, through ON DELETE CASCADE, every row it owns. Only accounts whose grace
-- period is over can be erased, so a bug in the caller cannot erase an active account.
CREATE FUNCTION erase_account(p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  DELETE FROM app_user
  WHERE id = p_id AND status = 'pending_deletion' AND deletion_requested_at < now() - interval '30 days';
  RETURN FOUND;
END $$;

-- Erases AI jobs (and their results) that finished more than 30 days ago.
CREATE FUNCTION purge_finished_ai_jobs() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM ai_job
  WHERE status IN ('succeeded', 'failed', 'cancelled', 'expired')
    AND finished_at < now() - interval '30 days';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION ensure_app_user_status(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION accounts_due_for_erasure() FROM PUBLIC;
REVOKE ALL ON FUNCTION erase_account(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION purge_finished_ai_jobs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ensure_app_user_status(text) TO goalflow_app;
GRANT EXECUTE ON FUNCTION accounts_due_for_erasure() TO goalflow_app;
GRANT EXECUTE ON FUNCTION erase_account(uuid) TO goalflow_app;
GRANT EXECUTE ON FUNCTION purge_finished_ai_jobs() TO goalflow_app;

ALTER TABLE app_user ADD CHECK ((status = 'pending_deletion') = (deletion_requested_at IS NOT NULL));
