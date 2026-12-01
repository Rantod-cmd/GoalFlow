import { estimateFactor, LEARNING_WINDOW, type EstimateFactor, type Observation } from '@goalflow/domain';
import { localMinuteOf, localDateOf, weekdayOf } from '@goalflow/scheduler';
import type { DbClient } from '../../platform/db.ts';

// Records one observation when a task is completed, if learning is on and the task has both an
// estimate and tracked time. Called from every place that can mark a task done.
export async function recordCompletion(c: DbClient, userId: string, taskId: string) {
  const profile = await c.query<{ learning_enabled: boolean; timezone: string }>(
    'SELECT learning_enabled, timezone FROM user_profile WHERE user_id = $1',
    [userId],
  );
  const settings = profile.rows[0];
  if (!settings || !settings.learning_enabled) return;

  const task = await c.query<{
    category: string | null;
    estimated_minutes: number | null;
    completed_at: Date | null;
    actual: number;
  }>(
    `SELECT t.category, t.estimated_minutes, t.completed_at,
       COALESCE((SELECT sum(l.duration_minutes) FROM time_log l
                 WHERE l.task_id = t.id AND l.voided_at IS NULL AND l.ended_at IS NOT NULL), 0)::int AS actual
     FROM task t WHERE t.user_id = $1 AND t.id = $2 AND t.status = 'done'`,
    [userId, taskId],
  );
  const row = task.rows[0];
  if (!row || !row.estimated_minutes || !row.completed_at || row.actual <= 0) return;

  const completedAt = row.completed_at.getTime();
  await c.query(
    `INSERT INTO learning_observation (user_id, task_id, category, estimated_minutes, actual_minutes,
       completed_at, local_hour, weekday)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (user_id, task_id) DO NOTHING`,
    [
      userId,
      taskId,
      row.category,
      row.estimated_minutes,
      row.actual,
      row.completed_at,
      Math.floor(localMinuteOf(settings.timezone, completedAt) / 60),
      weekdayOf(localDateOf(settings.timezone, completedAt)),
    ],
  );
}

export async function listObservations(c: DbClient, userId: string) {
  const result = await c.query(
    `SELECT id, task_id, category, estimated_minutes, actual_minutes, completed_at, local_hour, weekday, created_at
     FROM learning_observation WHERE user_id = $1 ORDER BY completed_at DESC, id LIMIT 500`,
    [userId],
  );
  return result.rows;
}

// Most recent observations, newest first. scope 'all' = every category; otherwise one category
// (null means tasks without a category).
async function recentObservations(c: DbClient, userId: string, scope: 'all' | { category: string | null }) {
  const columns = 'category, estimated_minutes, actual_minutes';
  const order = `ORDER BY completed_at DESC, id LIMIT ${LEARNING_WINDOW}`;

  if (scope === 'all') {
    const result = await c.query<Observation>(
      `SELECT ${columns} FROM learning_observation WHERE user_id = $1 ${order}`,
      [userId],
    );
    return result.rows;
  }
  if (scope.category === null) {
    const result = await c.query<Observation>(
      `SELECT ${columns} FROM learning_observation WHERE user_id = $1 AND category IS NULL ${order}`,
      [userId],
    );
    return result.rows;
  }
  const result = await c.query<Observation>(
    `SELECT ${columns} FROM learning_observation WHERE user_id = $1 AND category = $2 ${order}`,
    [userId, scope.category],
  );
  return result.rows;
}

// Factors for every category with data, plus an overall factor across all tasks.
export async function listFactors(
  c: DbClient,
  userId: string,
): Promise<{ overall: EstimateFactor | null; categories: EstimateFactor[] }> {
  const categories = await c.query<{ category: string | null }>(
    'SELECT DISTINCT category FROM learning_observation WHERE user_id = $1 ORDER BY category NULLS LAST',
    [userId],
  );
  const result: EstimateFactor[] = [];
  for (const { category } of categories.rows) {
    const factor = estimateFactor(category, await recentObservations(c, userId, { category }));
    if (factor) result.push(factor);
  }
  return { overall: estimateFactor(null, await recentObservations(c, userId, 'all')), categories: result };
}

// The factor to use for a task: its category if there is enough data, otherwise the overall one.
export async function factorFor(
  c: DbClient,
  userId: string,
  category: string | null,
): Promise<EstimateFactor | null> {
  const enabled = await c.query<{ learning_enabled: boolean }>(
    'SELECT learning_enabled FROM user_profile WHERE user_id = $1',
    [userId],
  );
  if (!enabled.rows[0]?.learning_enabled) return null;

  if (category !== null) {
    const own = estimateFactor(category, await recentObservations(c, userId, { category }));
    if (own && own.confidence !== 'low') return own;
  }
  return estimateFactor(null, await recentObservations(c, userId, 'all'));
}
