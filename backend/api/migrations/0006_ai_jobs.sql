-- AI job queue for desktop Local LLM work and results waiting for review (Phase 5: A2, A4, A5; ADR 0008).

CREATE TABLE ai_job (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  job_type text NOT NULL CHECK (job_type IN ('plan_goal')),
  route text NOT NULL DEFAULT 'local' CHECK (route IN ('local', 'cloud')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'claimed', 'running', 'succeeded', 'failed', 'cancelled', 'expired')),
  priority integer NOT NULL DEFAULT 0,
  -- References and versions only. Prompt text is built on the device and never stored (privacy).
  input_ref jsonb NOT NULL,
  input_fingerprint text NOT NULL,
  idempotency_key text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  available_at timestamptz(3) NOT NULL DEFAULT now(),
  lease_device_id uuid,
  lease_expires_at timestamptz(3),
  cancel_requested boolean NOT NULL DEFAULT false,
  expires_at timestamptz(3) NOT NULL DEFAULT now() + interval '7 days',
  error_code text CHECK (char_length(error_code) <= 50),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  claimed_at timestamptz(3),
  finished_at timestamptz(3),
  UNIQUE (user_id, id),
  UNIQUE (user_id, idempotency_key)
);

CREATE TABLE ai_result (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  job_id uuid NOT NULL UNIQUE,
  output_schema text NOT NULL,
  output jsonb NOT NULL,
  review_status text NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending', 'accepted', 'partially_accepted', 'rejected', 'stale')),
  provider text NOT NULL CHECK (char_length(provider) <= 50),
  model text NOT NULL CHECK (char_length(model) <= 100),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  decided_at timestamptz(3),
  UNIQUE (user_id, id),
  FOREIGN KEY (user_id, job_id) REFERENCES ai_job (user_id, id) ON DELETE CASCADE
);

ALTER TABLE task ADD COLUMN ai_result_id uuid;
ALTER TABLE task ADD FOREIGN KEY (user_id, ai_result_id) REFERENCES ai_result (user_id, id) ON DELETE SET NULL (ai_result_id);

CREATE INDEX ai_job_claim ON ai_job (user_id, route, status, available_at) WHERE status IN ('queued', 'claimed', 'running');
CREATE INDEX ai_job_user_created ON ai_job (user_id, created_at);

ALTER TABLE ai_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_job FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON ai_job
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

ALTER TABLE ai_result ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_result FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_only ON ai_result
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());

GRANT SELECT, INSERT ON ai_job, ai_result TO goalflow_app;
GRANT UPDATE (status, attempts, available_at, lease_device_id, lease_expires_at, cancel_requested, error_code,
  claimed_at, finished_at) ON ai_job TO goalflow_app;
GRANT UPDATE (review_status, decided_at) ON ai_result TO goalflow_app;
