-- Automatic rescheduling permission and the audit trail of automatic changes (Phase 6: L4).
-- Automatic rescheduling is off unless the user turns it on (Q10).

CREATE TABLE automation_permission (
  user_id uuid PRIMARY KEY REFERENCES app_user (id) ON DELETE CASCADE,
  auto_reschedule_enabled boolean NOT NULL DEFAULT false,
  horizon_days integer NOT NULL DEFAULT 7 CHECK (horizon_days BETWEEN 1 AND 28),
  granted_at timestamptz(3),
  version bigint NOT NULL DEFAULT 1,
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  CHECK (auto_reschedule_enabled = (granted_at IS NOT NULL))
);

ALTER TABLE automation_permission ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_permission FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON automation_permission
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

GRANT SELECT, INSERT ON automation_permission TO goalflow_app;
GRANT UPDATE (auto_reschedule_enabled, horizon_days, granted_at, version, updated_at)
  ON automation_permission TO goalflow_app;

-- Append-only record of what changed and who changed it. An undo is a new row pointing at the
-- row it undoes; each row can be undone at most once.
CREATE TABLE change_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  actor text NOT NULL CHECK (actor IN ('user', 'auto_reschedule')),
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  action text NOT NULL,
  before jsonb,
  after jsonb,
  reason_code text,
  undo_of uuid,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (user_id, id),
  FOREIGN KEY (user_id, undo_of) REFERENCES change_audit (user_id, id)
);

CREATE UNIQUE INDEX change_audit_one_undo ON change_audit (user_id, undo_of) WHERE undo_of IS NOT NULL;
CREATE INDEX change_audit_user_created ON change_audit (user_id, created_at DESC, id DESC);

ALTER TABLE change_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE change_audit FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON change_audit
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

GRANT SELECT, INSERT ON change_audit TO goalflow_app;

-- An undone automatic plan stays as history but no longer takes effect.
ALTER TABLE schedule_plan DROP CONSTRAINT schedule_plan_status_check;
ALTER TABLE schedule_plan ADD CONSTRAINT schedule_plan_status_check
  CHECK (status IN ('proposed', 'accepted', 'rejected', 'superseded', 'undone'));
