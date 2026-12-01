-- Progress suggestions (Phase 5: A7). Proposals only: they never count as progress until the user
-- accepts one, which adds a normal progress entry (PROG-005).

CREATE TABLE progress_suggestion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  goal_id uuid NOT NULL,
  -- Rule that produced it. Today only one: activity on a day with no logged session.
  kind text NOT NULL CHECK (kind IN ('missing_session')),
  local_date date NOT NULL,
  proposed jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'rejected', 'expired', 'stale')),
  resulting_entry_id uuid,
  decided_at timestamptz(3),
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (user_id, id),
  -- One suggestion per goal, day and rule, so a rejected one is not suggested again.
  UNIQUE (user_id, goal_id, kind, local_date),
  FOREIGN KEY (user_id, goal_id) REFERENCES goal (user_id, id) ON DELETE CASCADE,
  CHECK ((status = 'pending') = (decided_at IS NULL))
);

CREATE INDEX progress_suggestion_user_status ON progress_suggestion (user_id, status, goal_id);

ALTER TABLE progress_suggestion ENABLE ROW LEVEL SECURITY;
ALTER TABLE progress_suggestion FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON progress_suggestion
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

GRANT SELECT, INSERT ON progress_suggestion TO goalflow_app;
GRANT UPDATE (status, resulting_entry_id, decided_at, version, updated_at) ON progress_suggestion TO goalflow_app;

-- Links an accepted suggestion to the entry it created.
ALTER TABLE progress_entry ADD COLUMN suggestion_id uuid;
ALTER TABLE progress_entry
  ADD FOREIGN KEY (user_id, suggestion_id) REFERENCES progress_suggestion (user_id, id) ON DELETE SET NULL (suggestion_id);
ALTER TABLE progress_entry
  ADD CHECK ((entry_source = 'accepted_suggestion') = (suggestion_id IS NOT NULL));
