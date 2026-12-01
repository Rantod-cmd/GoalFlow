-- Progress entries, time logs, and sync bookkeeping (Phase 3: R1-R4).

-- Change feed ordering: take a per-user lock before drawing the next change_seq.
-- The lock is held until commit, so for one user a later commit always gets a larger change_seq,
-- and a device that pulled up to N never misses a row that commits later with a number <= N.
CREATE OR REPLACE FUNCTION set_row_meta() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('change_feed:' || NEW.user_id::text));
  NEW.change_seq := nextval('change_seq_gen');
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;

-- Append-only tables have no updated_at, so they use this smaller version.
CREATE FUNCTION set_change_seq() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('change_feed:' || NEW.user_id::text));
  NEW.change_seq := nextval('change_seq_gen');
  RETURN NEW;
END $$;

CREATE TABLE progress_entry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  goal_id uuid NOT NULL,
  method text NOT NULL CHECK (method IN ('time', 'frequency')),
  value numeric NOT NULL CHECK (value > 0 AND value <= 100000),
  unit text NOT NULL CHECK (unit IN ('minutes', 'times')),
  task_id uuid,
  occurred_at timestamptz(3) NOT NULL,
  local_date date NOT NULL,
  note text CHECK (char_length(note) <= 1000),
  entry_source text NOT NULL DEFAULT 'manual' CHECK (entry_source IN ('manual', 'accepted_suggestion')),
  device_id uuid,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  change_seq bigint NOT NULL DEFAULT 0,
  voided_at timestamptz(3),
  void_reason text CHECK (char_length(void_reason) <= 200),
  UNIQUE (user_id, id),
  FOREIGN KEY (user_id, goal_id) REFERENCES goal (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, task_id) REFERENCES task (user_id, id) ON DELETE SET NULL (task_id),
  CHECK ((voided_at IS NULL) = (void_reason IS NULL))
);

CREATE TABLE time_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  task_id uuid,
  goal_id uuid,
  started_at timestamptz(3) NOT NULL,
  ended_at timestamptz(3),
  duration_minutes integer CHECK (duration_minutes BETWEEN 0 AND 1440),
  entry_method text NOT NULL CHECK (entry_method IN ('timer', 'manual')),
  note text CHECK (char_length(note) <= 1000),
  device_id uuid,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  change_seq bigint NOT NULL DEFAULT 0,
  voided_at timestamptz(3),
  void_reason text CHECK (char_length(void_reason) <= 200),
  UNIQUE (user_id, id),
  FOREIGN KEY (user_id, task_id) REFERENCES task (user_id, id) ON DELETE SET NULL (task_id),
  FOREIGN KEY (user_id, goal_id) REFERENCES goal (user_id, id) ON DELETE SET NULL (goal_id),
  CHECK (ended_at IS NULL OR ended_at >= started_at),
  CHECK ((ended_at IS NULL) = (duration_minutes IS NULL)),
  CHECK ((voided_at IS NULL) = (void_reason IS NULL))
);

-- At most one running timer per user.
CREATE UNIQUE INDEX time_log_one_running ON time_log (user_id) WHERE ended_at IS NULL AND voided_at IS NULL;

-- Confirmed records are never changed silently (CLAUDE.md rule 13). A row may only be voided once,
-- and a running timer may only be stopped once. Everything else stays as it was recorded.
CREATE FUNCTION guard_append_only() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'voided records cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  -- Nested IF on purpose: PL/pgSQL does not short-circuit AND, and progress_entry has no ended_at.
  IF TG_TABLE_NAME = 'time_log' THEN
    IF OLD.ended_at IS NOT NULL
       AND (NEW.ended_at IS DISTINCT FROM OLD.ended_at OR NEW.duration_minutes IS DISTINCT FROM OLD.duration_minutes) THEN
      RAISE EXCEPTION 'a finished time log cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER progress_entry_change_seq BEFORE INSERT OR UPDATE ON progress_entry
  FOR EACH ROW EXECUTE FUNCTION set_change_seq();
CREATE TRIGGER progress_entry_guard BEFORE UPDATE ON progress_entry
  FOR EACH ROW EXECUTE FUNCTION guard_append_only();
CREATE TRIGGER time_log_change_seq BEFORE INSERT OR UPDATE ON time_log
  FOR EACH ROW EXECUTE FUNCTION set_change_seq();
CREATE TRIGGER time_log_guard BEFORE UPDATE ON time_log
  FOR EACH ROW EXECUTE FUNCTION guard_append_only();

CREATE INDEX progress_entry_user_goal_date ON progress_entry (user_id, goal_id, local_date) WHERE voided_at IS NULL;
CREATE INDEX progress_entry_user_change ON progress_entry (user_id, change_seq);
CREATE INDEX time_log_user_task ON time_log (user_id, task_id);
CREATE INDEX time_log_user_goal ON time_log (user_id, goal_id);
CREATE INDEX time_log_user_started ON time_log (user_id, started_at);
CREATE INDEX time_log_user_change ON time_log (user_id, change_seq);

-- Records hard deletes (today only task dependencies) so devices can remove them on pull.
CREATE TABLE sync_tombstone (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  entity text NOT NULL,
  entity_key jsonb NOT NULL,
  change_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX sync_tombstone_user_change ON sync_tombstone (user_id, change_seq);
CREATE TRIGGER sync_tombstone_change_seq BEFORE INSERT ON sync_tombstone
  FOR EACH ROW EXECUTE FUNCTION set_change_seq();

CREATE FUNCTION record_dependency_delete() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO sync_tombstone (user_id, entity, entity_key)
  VALUES (OLD.user_id, 'task_dependency',
          jsonb_build_object('task_id', OLD.task_id, 'depends_on_task_id', OLD.depends_on_task_id));
  RETURN OLD;
END $$;

CREATE TRIGGER task_dependency_tombstone AFTER DELETE ON task_dependency
  FOR EACH ROW EXECUTE FUNCTION record_dependency_delete();

-- One row per offline mutation, so a retried push never applies the same change twice.
CREATE TABLE sync_mutation (
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  mutation_id uuid NOT NULL,
  device_id uuid NOT NULL,
  mutation_type text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('pending', 'applied', 'conflict', 'rejected')),
  response jsonb,
  received_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, mutation_id)
);

ALTER TABLE progress_entry ENABLE ROW LEVEL SECURITY;
ALTER TABLE progress_entry FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON progress_entry
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

ALTER TABLE time_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE time_log FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON time_log
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

ALTER TABLE sync_tombstone ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_tombstone FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON sync_tombstone
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

ALTER TABLE sync_mutation ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_mutation FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON sync_mutation
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

-- Column-level UPDATE grants: the API can only void entries and stop timers, nothing else.
GRANT SELECT, INSERT ON progress_entry, time_log TO goalflow_app;
GRANT UPDATE (voided_at, void_reason) ON progress_entry TO goalflow_app;
GRANT UPDATE (ended_at, duration_minutes, voided_at, void_reason) ON time_log TO goalflow_app;
GRANT SELECT, INSERT ON sync_tombstone TO goalflow_app;
GRANT USAGE ON SEQUENCE sync_tombstone_id_seq TO goalflow_app;
GRANT SELECT, INSERT, UPDATE ON sync_mutation TO goalflow_app;
