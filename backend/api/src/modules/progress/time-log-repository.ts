import type { DbClient } from '../../platform/db.ts';

export type TimeLogRow = {
  id: string;
  task_id: string | null;
  goal_id: string | null;
  started_at: Date;
  ended_at: Date | null;
  duration_minutes: number | null;
  entry_method: string;
  note: string | null;
  device_id: string | null;
  created_at: Date;
  voided_at: Date | null;
  void_reason: string | null;
};

const COLUMNS = `id, task_id, goal_id, started_at, ended_at, duration_minutes, entry_method, note, device_id,
  created_at, voided_at, void_reason`;

export type NewTimeLog = {
  id: string | null;
  task_id: string | null;
  goal_id: string | null;
  started_at: Date;
  ended_at: Date | null;
  duration_minutes: number | null;
  entry_method: string;
  note: string | null;
  device_id: string | null;
};

export async function insertTimeLog(
  c: DbClient,
  userId: string,
  log: NewTimeLog,
): Promise<TimeLogRow | undefined> {
  const result = await c.query<TimeLogRow>(
    `INSERT INTO time_log (id, user_id, task_id, goal_id, started_at, ended_at, duration_minutes, entry_method, note, device_id)
     VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (id) DO NOTHING
     RETURNING ${COLUMNS}`,
    [
      log.id,
      userId,
      log.task_id,
      log.goal_id,
      log.started_at,
      log.ended_at,
      log.duration_minutes,
      log.entry_method,
      log.note,
      log.device_id,
    ],
  );
  return result.rows[0];
}

export async function findTimeLog(c: DbClient, userId: string, id: string): Promise<TimeLogRow | undefined> {
  const result = await c.query<TimeLogRow>(`SELECT ${COLUMNS} FROM time_log WHERE user_id = $1 AND id = $2`, [
    userId,
    id,
  ]);
  return result.rows[0];
}

export async function findRunningTimer(
  c: DbClient,
  userId: string,
  forUpdate = false,
): Promise<TimeLogRow | undefined> {
  const result = await c.query<TimeLogRow>(
    `SELECT ${COLUMNS} FROM time_log
     WHERE user_id = $1 AND ended_at IS NULL AND voided_at IS NULL ${forUpdate ? 'FOR UPDATE' : ''}`,
    [userId],
  );
  return result.rows[0];
}

// Stops the running timer now, or at start + maxMinutes if that is earlier. Duration is rounded
// to whole minutes.
export async function stopTimer(
  c: DbClient,
  userId: string,
  id: string,
  maxMinutes: number,
): Promise<TimeLogRow | undefined> {
  const result = await c.query<TimeLogRow>(
    `UPDATE time_log
     SET ended_at = LEAST(now(), started_at + make_interval(mins => $3)),
         duration_minutes = GREATEST(0, round(extract(epoch FROM
           LEAST(now(), started_at + make_interval(mins => $3)) - started_at) / 60))::int
     WHERE user_id = $1 AND id = $2 AND ended_at IS NULL AND voided_at IS NULL
     RETURNING ${COLUMNS}`,
    [userId, id, maxMinutes],
  );
  return result.rows[0];
}

export async function listTimeLogs(
  c: DbClient,
  userId: string,
  opts: { taskId?: string; goalId?: string; from?: string; to?: string; includeVoided: boolean },
): Promise<TimeLogRow[]> {
  const params: unknown[] = [userId];
  const where = ['user_id = $1'];
  if (!opts.includeVoided) where.push('voided_at IS NULL');
  if (opts.taskId) {
    params.push(opts.taskId);
    where.push(`task_id = $${params.length}`);
  }
  if (opts.goalId) {
    params.push(opts.goalId);
    where.push(`goal_id = $${params.length}`);
  }
  if (opts.from) {
    params.push(opts.from);
    where.push(`started_at >= $${params.length}`);
  }
  if (opts.to) {
    params.push(opts.to);
    where.push(`started_at < $${params.length}`);
  }
  const result = await c.query<TimeLogRow>(
    `SELECT ${COLUMNS} FROM time_log WHERE ${where.join(' AND ')} ORDER BY started_at DESC, id LIMIT 500`,
    params,
  );
  return result.rows;
}

export async function voidTimeLog(
  c: DbClient,
  userId: string,
  id: string,
  reason: string,
): Promise<TimeLogRow | undefined> {
  const result = await c.query<TimeLogRow>(
    `UPDATE time_log SET voided_at = now(), void_reason = $3
     WHERE user_id = $1 AND id = $2 AND voided_at IS NULL RETURNING ${COLUMNS}`,
    [userId, id, reason],
  );
  return result.rows[0];
}
