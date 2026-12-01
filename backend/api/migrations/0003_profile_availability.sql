-- Profile change tracking, recurring availability rules, and one-off date exceptions (Phase 2: G3).

ALTER TABLE user_profile ADD COLUMN change_seq bigint NOT NULL DEFAULT 0;
CREATE TRIGGER user_profile_row_meta BEFORE INSERT OR UPDATE ON user_profile
  FOR EACH ROW EXECUTE FUNCTION set_row_meta();

CREATE TABLE availability_rule (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('work_window', 'commitment', 'protected_rest')),
  -- Bitmask: mon = 1, tue = 2, wed = 4, thu = 8, fri = 16, sat = 32, sun = 64.
  weekdays smallint NOT NULL CHECK (weekdays BETWEEN 1 AND 127),
  start_time time NOT NULL,
  -- end_time before start_time means the window crosses midnight.
  end_time time NOT NULL CHECK (end_time <> start_time),
  valid_from date,
  valid_to date,
  label text CHECK (char_length(label) <= 100),
  version bigint NOT NULL DEFAULT 1,
  change_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  deleted_at timestamptz(3),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);

CREATE TABLE availability_exception (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  on_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('day_off', 'extra_window', 'block')),
  start_time time,
  end_time time,
  label text CHECK (char_length(label) <= 100),
  version bigint NOT NULL DEFAULT 1,
  change_seq bigint NOT NULL DEFAULT 0,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  deleted_at timestamptz(3),
  CHECK (
    (kind = 'day_off' AND start_time IS NULL AND end_time IS NULL)
    OR (kind <> 'day_off' AND start_time IS NOT NULL AND end_time IS NOT NULL AND start_time <> end_time)
  )
);

CREATE TRIGGER availability_rule_row_meta BEFORE INSERT OR UPDATE ON availability_rule
  FOR EACH ROW EXECUTE FUNCTION set_row_meta();
CREATE TRIGGER availability_exception_row_meta BEFORE INSERT OR UPDATE ON availability_exception
  FOR EACH ROW EXECUTE FUNCTION set_row_meta();

CREATE INDEX availability_rule_user ON availability_rule (user_id) WHERE deleted_at IS NULL;
CREATE INDEX availability_rule_user_change ON availability_rule (user_id, change_seq);
CREATE INDEX availability_exception_user_date ON availability_exception (user_id, on_date) WHERE deleted_at IS NULL;
CREATE INDEX availability_exception_user_change ON availability_exception (user_id, change_seq);
CREATE INDEX user_profile_user_change ON user_profile (user_id, change_seq);

ALTER TABLE availability_rule ENABLE ROW LEVEL SECURITY;
ALTER TABLE availability_rule FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON availability_rule
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

ALTER TABLE availability_exception ENABLE ROW LEVEL SECURITY;
ALTER TABLE availability_exception FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON availability_exception
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

-- Soft-deleted like goals and tasks, so no DELETE permission.
GRANT SELECT, INSERT, UPDATE ON availability_rule, availability_exception TO goalflow_app;
