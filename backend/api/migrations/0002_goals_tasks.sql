-- Goals, milestones, tasks, task dependencies (Phase 2: G1, G2).
-- Timestamps use millisecond precision so values round-trip exactly through JavaScript Date
-- (needed for cursor paging and for restoring items deleted together).

-- One global counter for the sync change feed (05_SECURITY_AND_SYNC.md §5).
CREATE SEQUENCE change_seq_gen;
GRANT USAGE ON SEQUENCE change_seq_gen TO goalflow_app;

-- Sets change_seq on every insert/update, and updated_at on update.
CREATE FUNCTION set_row_meta() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.change_seq := nextval('change_seq_gen');
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE goal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description text CHECK (char_length(description) <= 5000),
  goal_type text NOT NULL CHECK (goal_type IN ('project', 'habit', 'learning', 'long_term')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'archived')),
  priority smallint NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  start_date date,
  target_date date,
  progress_method text NOT NULL CHECK (progress_method IN ('task', 'time', 'frequency', 'milestone')),
  progress_target numeric CHECK (progress_target > 0),
  frequency_period text CHECK (frequency_period IN ('day', 'week', 'month')),
  version bigint NOT NULL DEFAULT 1,
  change_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  deleted_at timestamptz(3),
  UNIQUE (user_id, id),
  CHECK (target_date IS NULL OR start_date IS NULL OR target_date >= start_date),
  CHECK (progress_method <> 'frequency' OR (frequency_period IS NOT NULL AND progress_target IS NOT NULL))
);

CREATE TABLE milestone (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  goal_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description text CHECK (char_length(description) <= 5000),
  target_date date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  sort_order integer NOT NULL DEFAULT 0,
  completed_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  change_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  deleted_at timestamptz(3),
  UNIQUE (user_id, id),
  UNIQUE (user_id, goal_id, id),
  FOREIGN KEY (user_id, goal_id) REFERENCES goal (user_id, id) ON DELETE CASCADE
);

CREATE TABLE task (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  goal_id uuid,
  milestone_id uuid,
  parent_task_id uuid,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  description text CHECK (char_length(description) <= 5000),
  category text CHECK (char_length(category) <= 50),
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done', 'skipped', 'cancelled')),
  priority smallint NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  estimated_minutes integer CHECK (estimated_minutes BETWEEN 1 AND 960),
  splittable boolean NOT NULL DEFAULT true,
  min_chunk_minutes integer CHECK (min_chunk_minutes BETWEEN 5 AND 960),
  earliest_start_at timestamptz,
  due_at timestamptz,
  origin text NOT NULL DEFAULT 'user' CHECK (origin IN ('user', 'ai_accepted')),
  completed_at timestamptz,
  version bigint NOT NULL DEFAULT 1,
  change_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  deleted_at timestamptz(3),
  UNIQUE (user_id, id),
  FOREIGN KEY (user_id, goal_id) REFERENCES goal (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, goal_id, milestone_id) REFERENCES milestone (user_id, goal_id, id)
    ON DELETE SET NULL (milestone_id),
  FOREIGN KEY (user_id, parent_task_id) REFERENCES task (user_id, id) ON DELETE CASCADE,
  -- Composite FKs are not checked when goal_id is null, so this keeps milestone tasks inside a goal.
  CHECK (milestone_id IS NULL OR goal_id IS NOT NULL),
  CHECK (parent_task_id IS NULL OR parent_task_id <> id),
  CHECK (min_chunk_minutes IS NULL OR estimated_minutes IS NULL OR min_chunk_minutes <= estimated_minutes)
);

CREATE TABLE task_dependency (
  user_id uuid NOT NULL,
  task_id uuid NOT NULL,
  depends_on_task_id uuid NOT NULL,
  change_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, depends_on_task_id),
  FOREIGN KEY (user_id, task_id) REFERENCES task (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, depends_on_task_id) REFERENCES task (user_id, id) ON DELETE CASCADE,
  CHECK (task_id <> depends_on_task_id)
);

CREATE TRIGGER goal_row_meta BEFORE INSERT OR UPDATE ON goal FOR EACH ROW EXECUTE FUNCTION set_row_meta();
CREATE TRIGGER milestone_row_meta BEFORE INSERT OR UPDATE ON milestone FOR EACH ROW EXECUTE FUNCTION set_row_meta();
CREATE TRIGGER task_row_meta BEFORE INSERT OR UPDATE ON task FOR EACH ROW EXECUTE FUNCTION set_row_meta();
CREATE TRIGGER task_dependency_row_meta BEFORE INSERT ON task_dependency FOR EACH ROW EXECUTE FUNCTION set_row_meta();

CREATE INDEX goal_user_status ON goal (user_id, status) WHERE deleted_at IS NULL;
CREATE INDEX goal_user_change ON goal (user_id, change_seq);
CREATE INDEX milestone_user_goal ON milestone (user_id, goal_id);
CREATE INDEX milestone_user_change ON milestone (user_id, change_seq);
CREATE INDEX task_user_status_due ON task (user_id, status, due_at) WHERE deleted_at IS NULL;
CREATE INDEX task_user_goal ON task (user_id, goal_id);
CREATE INDEX task_user_milestone ON task (user_id, milestone_id);
CREATE INDEX task_user_parent ON task (user_id, parent_task_id);
CREATE INDEX task_user_change ON task (user_id, change_seq);
CREATE INDEX task_dependency_user_depends_on ON task_dependency (user_id, depends_on_task_id);

ALTER TABLE goal ENABLE ROW LEVEL SECURITY;
ALTER TABLE goal FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON goal
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

ALTER TABLE milestone ENABLE ROW LEVEL SECURITY;
ALTER TABLE milestone FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON milestone
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

ALTER TABLE task ENABLE ROW LEVEL SECURITY;
ALTER TABLE task FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON task
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

ALTER TABLE task_dependency ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_dependency FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON task_dependency
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

-- Goals, milestones, and tasks are soft-deleted, so the API role gets no DELETE on them.
GRANT SELECT, INSERT, UPDATE ON goal, milestone, task TO goalflow_app;
GRANT SELECT, INSERT, DELETE ON task_dependency TO goalflow_app;
