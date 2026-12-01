import type { DbClient } from '../../platform/db.ts';

export type ProgressEntryRow = {
  id: string;
  goal_id: string;
  method: string;
  value: number;
  unit: string;
  task_id: string | null;
  occurred_at: Date;
  local_date: string;
  note: string | null;
  entry_source: string;
  suggestion_id: string | null;
  device_id: string | null;
  created_at: Date;
  voided_at: Date | null;
  void_reason: string | null;
};

const COLUMNS = `id, goal_id, method, value, unit, task_id, occurred_at, local_date, note, entry_source,
  suggestion_id, device_id, created_at, voided_at, void_reason`;

export type NewProgressEntry = {
  id: string | null;
  goal_id: string;
  method: string;
  value: number;
  unit: string;
  task_id: string | null;
  occurred_at: Date;
  local_date: string;
  note: string | null;
  device_id: string | null;
  // Set only when the entry comes from an accepted progress suggestion.
  suggestion_id?: string | null;
};

export async function insertProgressEntry(
  c: DbClient,
  userId: string,
  e: NewProgressEntry,
): Promise<ProgressEntryRow | undefined> {
  const result = await c.query<ProgressEntryRow>(
    `INSERT INTO progress_entry (id, user_id, goal_id, method, value, unit, task_id, occurred_at, local_date, note,
       device_id, suggestion_id, entry_source)
     VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
       CASE WHEN $12::uuid IS NULL THEN 'manual' ELSE 'accepted_suggestion' END)
     ON CONFLICT (id) DO NOTHING
     RETURNING ${COLUMNS}`,
    [
      e.id,
      userId,
      e.goal_id,
      e.method,
      e.value,
      e.unit,
      e.task_id,
      e.occurred_at,
      e.local_date,
      e.note,
      e.device_id,
      e.suggestion_id ?? null,
    ],
  );
  return result.rows[0];
}

export async function findProgressEntry(
  c: DbClient,
  userId: string,
  id: string,
): Promise<ProgressEntryRow | undefined> {
  const result = await c.query<ProgressEntryRow>(
    `SELECT ${COLUMNS} FROM progress_entry WHERE user_id = $1 AND id = $2`,
    [userId, id],
  );
  return result.rows[0];
}

export async function listProgressEntries(
  c: DbClient,
  userId: string,
  opts: { goalId?: string; from?: string; to?: string; includeVoided: boolean },
): Promise<ProgressEntryRow[]> {
  const params: unknown[] = [userId];
  const where = ['user_id = $1'];
  if (!opts.includeVoided) where.push('voided_at IS NULL');
  if (opts.goalId) {
    params.push(opts.goalId);
    where.push(`goal_id = $${params.length}`);
  }
  if (opts.from) {
    params.push(opts.from);
    where.push(`local_date >= $${params.length}`);
  }
  if (opts.to) {
    params.push(opts.to);
    where.push(`local_date <= $${params.length}`);
  }
  const result = await c.query<ProgressEntryRow>(
    `SELECT ${COLUMNS} FROM progress_entry WHERE ${where.join(' AND ')}
     ORDER BY occurred_at DESC, id LIMIT 500`,
    params,
  );
  return result.rows;
}

// Marks an entry as voided. Returns undefined if it does not exist or is already voided.
export async function voidProgressEntry(
  c: DbClient,
  userId: string,
  id: string,
  reason: string,
): Promise<ProgressEntryRow | undefined> {
  const result = await c.query<ProgressEntryRow>(
    `UPDATE progress_entry SET voided_at = now(), void_reason = $3
     WHERE user_id = $1 AND id = $2 AND voided_at IS NULL RETURNING ${COLUMNS}`,
    [userId, id, reason],
  );
  return result.rows[0];
}

export async function countTasksForProgress(c: DbClient, userId: string, goalId: string) {
  const result = await c.query<{ done: number; total: number }>(
    `SELECT count(*) FILTER (WHERE status = 'done')::int AS done, count(*)::int AS total
     FROM task
     WHERE user_id = $1 AND goal_id = $2 AND parent_task_id IS NULL
       AND deleted_at IS NULL AND status <> 'cancelled'`,
    [userId, goalId],
  );
  return result.rows[0] ?? { done: 0, total: 0 };
}

export async function countMilestonesForProgress(c: DbClient, userId: string, goalId: string) {
  const result = await c.query<{ done: number; total: number }>(
    `SELECT count(*) FILTER (WHERE status = 'done')::int AS done, count(*)::int AS total
     FROM milestone
     WHERE user_id = $1 AND goal_id = $2 AND deleted_at IS NULL AND status <> 'cancelled'`,
    [userId, goalId],
  );
  return result.rows[0] ?? { done: 0, total: 0 };
}

// Minutes from finished time logs plus manual time entries for a goal.
export async function sumMinutesForGoal(c: DbClient, userId: string, goalId: string): Promise<number> {
  const result = await c.query<{ minutes: number }>(
    `SELECT
       COALESCE((SELECT sum(duration_minutes) FROM time_log
                 WHERE user_id = $1 AND goal_id = $2 AND voided_at IS NULL AND ended_at IS NOT NULL), 0)
     + COALESCE((SELECT sum(value) FROM progress_entry
                 WHERE user_id = $1 AND goal_id = $2 AND voided_at IS NULL AND method = 'time'), 0)
       AS minutes`,
    [userId, goalId],
  );
  return result.rows[0]?.minutes ?? 0;
}

export async function sumFrequencyInRange(
  c: DbClient,
  userId: string,
  goalId: string,
  from: string,
  to: string,
): Promise<number> {
  const result = await c.query<{ total: number }>(
    `SELECT COALESCE(sum(value), 0) AS total FROM progress_entry
     WHERE user_id = $1 AND goal_id = $2 AND voided_at IS NULL AND method = 'frequency'
       AND local_date BETWEEN $3 AND $4`,
    [userId, goalId, from, to],
  );
  return result.rows[0]?.total ?? 0;
}

export async function findUserTimeZone(c: DbClient, userId: string): Promise<string> {
  const result = await c.query<{ timezone: string }>('SELECT timezone FROM user_profile WHERE user_id = $1', [
    userId,
  ]);
  return result.rows[0]?.timezone ?? 'UTC';
}
