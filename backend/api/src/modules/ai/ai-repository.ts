import type { DbClient } from '../../platform/db.ts';

export type JobRow = {
  id: string;
  job_type: string;
  route: string;
  status: string;
  // plan_goal jobs have goal_id; explain_plan jobs have plan_id.
  input_ref: { goal_id?: string; plan_id?: string };
  input_fingerprint: string;
  attempts: number;
  max_attempts: number;
  available_at: Date;
  lease_device_id: string | null;
  lease_expires_at: Date | null;
  cancel_requested: boolean;
  expires_at: Date;
  error_code: string | null;
  created_at: Date;
  claimed_at: Date | null;
  finished_at: Date | null;
  result_id: string | null;
  waiting_for_desktop: boolean;
};

// A job counts as "waiting for desktop" when it is queued for the local model and no device
// with a working local model has checked in during the last few minutes.
const JOB_COLUMNS = `j.id, j.job_type, j.route, j.status, j.input_ref, j.input_fingerprint, j.attempts, j.max_attempts,
  j.available_at, j.lease_device_id, j.lease_expires_at, j.cancel_requested, j.expires_at, j.error_code,
  j.created_at, j.claimed_at, j.finished_at,
  (SELECT r.id FROM ai_result r WHERE r.job_id = j.id) AS result_id,
  (j.status = 'queued' AND j.route = 'local' AND NOT EXISTS (
     SELECT 1 FROM device d WHERE d.user_id = j.user_id AND d.revoked_at IS NULL
       AND d.local_llm_status = 'available' AND d.last_seen_at > now() - interval '3 minutes'
  )) AS waiting_for_desktop`;

export const LEASE = "interval '2 minutes'";
const ACTIVE = "('queued', 'claimed', 'running')";

// Housekeeping done lazily on the user's own jobs: expire old queued jobs, and fail jobs whose
// worker vanished after the last allowed attempt.
export async function sweepJobs(c: DbClient, userId: string) {
  // Cancelled while running, and the worker has stopped sending heartbeats.
  await c.query(
    `UPDATE ai_job SET status = 'cancelled', finished_at = now()
     WHERE user_id = $1 AND status IN ('claimed', 'running') AND cancel_requested = true
       AND lease_expires_at < now()`,
    [userId],
  );
  await c.query(
    `UPDATE ai_job SET status = 'expired', finished_at = now()
     WHERE user_id = $1 AND status IN ${ACTIVE} AND expires_at <= now()`,
    [userId],
  );
  await c.query(
    `UPDATE ai_job SET status = 'failed', error_code = 'lease_expired', finished_at = now()
     WHERE user_id = $1 AND status IN ('claimed', 'running') AND lease_expires_at < now()
       AND attempts >= max_attempts`,
    [userId],
  );
}

export async function countActiveJobs(c: DbClient, userId: string): Promise<number> {
  const result = await c.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM ai_job WHERE user_id = $1 AND status IN ${ACTIVE}`,
    [userId],
  );
  return result.rows[0]?.count ?? 0;
}

export async function insertJob(
  c: DbClient,
  userId: string,
  job: { job_type: string; input_ref: object; input_fingerprint: string; idempotency_key: string },
): Promise<string | undefined> {
  const result = await c.query<{ id: string }>(
    `INSERT INTO ai_job (user_id, job_type, input_ref, input_fingerprint, idempotency_key)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING id`,
    [userId, job.job_type, JSON.stringify(job.input_ref), job.input_fingerprint, job.idempotency_key],
  );
  return result.rows[0]?.id;
}

export async function findJobByKey(c: DbClient, userId: string, key: string): Promise<JobRow | undefined> {
  const result = await c.query<JobRow>(
    `SELECT ${JOB_COLUMNS} FROM ai_job j WHERE j.user_id = $1 AND j.idempotency_key = $2`,
    [userId, key],
  );
  return result.rows[0];
}

export async function findJob(
  c: DbClient,
  userId: string,
  id: string,
  forUpdate = false,
): Promise<JobRow | undefined> {
  const result = await c.query<JobRow>(
    `SELECT ${JOB_COLUMNS} FROM ai_job j WHERE j.user_id = $1 AND j.id = $2 ${forUpdate ? 'FOR UPDATE OF j' : ''}`,
    [userId, id],
  );
  return result.rows[0];
}

export async function listJobs(c: DbClient, userId: string): Promise<JobRow[]> {
  const result = await c.query<JobRow>(
    `SELECT ${JOB_COLUMNS} FROM ai_job j WHERE j.user_id = $1 ORDER BY j.created_at DESC, j.id LIMIT 100`,
    [userId],
  );
  return result.rows;
}

// Claims the next job for this device with a 2-minute lease. Jobs whose previous lease ran out
// are claimable again (that is how a crashed desktop's job gets retried).
export async function claimJob(c: DbClient, userId: string, deviceId: string): Promise<string | undefined> {
  const result = await c.query<{ id: string }>(
    `UPDATE ai_job j
     SET status = 'claimed', lease_device_id = $2, lease_expires_at = now() + ${LEASE},
         attempts = j.attempts + 1, claimed_at = now(), error_code = NULL
     WHERE j.id = (
       SELECT id FROM ai_job
       WHERE user_id = $1 AND route = 'local' AND cancel_requested = false AND expires_at > now()
         AND attempts < max_attempts
         AND ((status = 'queued' AND available_at <= now())
           OR (status IN ('claimed', 'running') AND lease_expires_at < now()))
       ORDER BY priority DESC, created_at, id
       LIMIT 1
       FOR UPDATE SKIP LOCKED)
     RETURNING j.id`,
    [userId, deviceId],
  );
  return result.rows[0]?.id;
}

export async function setJobState(
  c: DbClient,
  userId: string,
  id: string,
  values: {
    status: string;
    error_code?: string | null;
    available_at?: Date;
    lease_expires_at?: Date | null;
    finished?: boolean;
    cancel_requested?: boolean;
  },
) {
  await c.query(
    `UPDATE ai_job SET status = $3,
       error_code = COALESCE($4, error_code),
       available_at = COALESCE($5, available_at),
       lease_expires_at = CASE WHEN $6::boolean THEN $7 ELSE lease_expires_at END,
       finished_at = CASE WHEN $8::boolean THEN now() ELSE finished_at END,
       cancel_requested = COALESCE($9, cancel_requested)
     WHERE user_id = $1 AND id = $2`,
    [
      userId,
      id,
      values.status,
      values.error_code ?? null,
      values.available_at ?? null,
      values.lease_expires_at !== undefined,
      values.lease_expires_at ?? null,
      values.finished ?? false,
      values.cancel_requested ?? null,
    ],
  );
}

export async function extendLease(c: DbClient, userId: string, id: string) {
  await c.query(
    `UPDATE ai_job SET status = 'running', lease_expires_at = now() + ${LEASE} WHERE user_id = $1 AND id = $2`,
    [userId, id],
  );
}

export type ResultRow = {
  id: string;
  job_id: string;
  output_schema: string;
  output: {
    clarified_outcome: string;
    assumptions: string[];
    tasks: {
      ref: string;
      title: string;
      estimated_minutes: number;
      priority: number;
      depends_on: string[];
    }[];
  };
  review_status: string;
  provider: string;
  model: string;
  created_at: Date;
  decided_at: Date | null;
};

const RESULT_COLUMNS =
  'id, job_id, output_schema, output, review_status, provider, model, created_at, decided_at';

export async function insertResult(
  c: DbClient,
  userId: string,
  r: {
    job_id: string;
    output_schema: string;
    output: object;
    review_status: string;
    provider: string;
    model: string;
  },
): Promise<ResultRow> {
  const result = await c.query<ResultRow>(
    `INSERT INTO ai_result (user_id, job_id, output_schema, output, review_status, provider, model)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${RESULT_COLUMNS}`,
    [userId, r.job_id, r.output_schema, JSON.stringify(r.output), r.review_status, r.provider, r.model],
  );
  return result.rows[0] as ResultRow;
}

export async function findResult(
  c: DbClient,
  userId: string,
  id: string,
  forUpdate = false,
): Promise<ResultRow | undefined> {
  const result = await c.query<ResultRow>(
    `SELECT ${RESULT_COLUMNS} FROM ai_result WHERE user_id = $1 AND id = $2 ${forUpdate ? 'FOR UPDATE' : ''}`,
    [userId, id],
  );
  return result.rows[0];
}

export async function setReviewStatus(
  c: DbClient,
  userId: string,
  id: string,
  status: string,
): Promise<ResultRow> {
  const result = await c.query<ResultRow>(
    `UPDATE ai_result SET review_status = $3, decided_at = now() WHERE user_id = $1 AND id = $2
     RETURNING ${RESULT_COLUMNS}`,
    [userId, id, status],
  );
  return result.rows[0] as ResultRow;
}
