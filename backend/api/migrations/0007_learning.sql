-- Behavior learning observations (Phase 6: L1, L2). Raw observations only; estimate factors are
-- computed from them when read, so what the user inspects is exactly what the suggestions use.

CREATE TABLE learning_observation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  task_id uuid,
  category text CHECK (char_length(category) <= 50),
  estimated_minutes integer NOT NULL CHECK (estimated_minutes > 0),
  actual_minutes integer NOT NULL CHECK (actual_minutes > 0),
  completed_at timestamptz(3) NOT NULL,
  local_hour smallint NOT NULL CHECK (local_hour BETWEEN 0 AND 23),
  weekday text NOT NULL CHECK (weekday IN ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  -- One observation per task: the first time it is completed.
  UNIQUE (user_id, task_id),
  FOREIGN KEY (user_id, task_id) REFERENCES task (user_id, id) ON DELETE SET NULL (task_id)
);

CREATE INDEX learning_observation_user_category ON learning_observation (user_id, category, completed_at DESC);

ALTER TABLE learning_observation ENABLE ROW LEVEL SECURITY;
ALTER TABLE learning_observation FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON learning_observation
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

-- DELETE is allowed so the user can reset learning. Observations are never edited.
GRANT SELECT, INSERT, DELETE ON learning_observation TO goalflow_app;
GRANT UPDATE (learning_enabled, version) ON user_profile TO goalflow_app;
