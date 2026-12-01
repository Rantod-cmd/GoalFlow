-- Schedule plans, their items, and the issues the scheduler reported (Phase 4: S-3 to S-6).

CREATE TABLE schedule_plan (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  range_start date NOT NULL,
  range_end date NOT NULL,
  -- The same range as instants in the user's time zone when the plan was made.
  range_start_at timestamptz(3) NOT NULL,
  range_end_at timestamptz(3) NOT NULL,
  status text NOT NULL CHECK (status IN ('proposed', 'accepted', 'rejected', 'superseded')),
  mode text NOT NULL CHECK (mode IN ('new', 'reschedule')),
  origin text NOT NULL DEFAULT 'scheduler' CHECK (origin IN ('scheduler', 'auto_reschedule')),
  input_fingerprint text NOT NULL,
  scheduler_version text NOT NULL,
  explanation jsonb NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  decided_at timestamptz(3),
  UNIQUE (user_id, id),
  CHECK (range_end >= range_start),
  CHECK (range_end_at > range_start_at)
);

CREATE TABLE schedule_item (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  task_id uuid,
  kind text NOT NULL CHECK (kind IN ('work', 'break')),
  start_at timestamptz(3) NOT NULL,
  end_at timestamptz(3) NOT NULL,
  locked boolean NOT NULL DEFAULT false,
  over_limit boolean NOT NULL DEFAULT false,
  version bigint NOT NULL DEFAULT 1,
  change_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, plan_id) REFERENCES schedule_plan (user_id, id) ON DELETE CASCADE,
  FOREIGN KEY (user_id, task_id) REFERENCES task (user_id, id) ON DELETE CASCADE,
  CHECK (end_at > start_at),
  CHECK ((kind = 'work') = (task_id IS NOT NULL))
);

CREATE TABLE schedule_issue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  task_id uuid,
  code text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  FOREIGN KEY (user_id, plan_id) REFERENCES schedule_plan (user_id, id) ON DELETE CASCADE
);

CREATE TRIGGER schedule_item_row_meta BEFORE INSERT OR UPDATE ON schedule_item
  FOR EACH ROW EXECUTE FUNCTION set_row_meta();

CREATE INDEX schedule_plan_user_status ON schedule_plan (user_id, status, range_start);
CREATE INDEX schedule_item_user_start ON schedule_item (user_id, start_at);
CREATE INDEX schedule_item_plan ON schedule_item (plan_id);
CREATE INDEX schedule_item_user_change ON schedule_item (user_id, change_seq);
CREATE INDEX schedule_issue_plan ON schedule_issue (plan_id);

ALTER TABLE schedule_plan ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_plan FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON schedule_plan
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

ALTER TABLE schedule_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_item FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON schedule_item
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

ALTER TABLE schedule_issue ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_issue FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON schedule_issue
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

-- Plans are kept as history (never deleted by the API). Plan status changes; items can be moved or locked.
GRANT SELECT, INSERT ON schedule_plan, schedule_item, schedule_issue TO goalflow_app;
GRANT UPDATE (status, decided_at) ON schedule_plan TO goalflow_app;
GRANT UPDATE (start_at, end_at, locked, over_limit, version) ON schedule_item TO goalflow_app;
