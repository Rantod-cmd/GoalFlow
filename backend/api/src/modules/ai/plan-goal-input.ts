import { createHash } from 'node:crypto';
import type { PlanGoalContext } from '@goalflow/ai-core';
import type { DbClient } from '../../platform/db.ts';
import { findGoal } from '../goals/goal-repository.ts';

const MAX_EXISTING_TASKS = 50;

// Fingerprint of the data a goal breakdown depends on: the goal and its current tasks.
// If it changes while the job waits, the result is marked stale instead of being offered as fresh.
export async function planGoalFingerprint(
  c: DbClient,
  userId: string,
  goalId: string,
): Promise<string | null> {
  const goal = await findGoal(c, userId, goalId);
  if (!goal) return null;
  const tasks = await c.query<{ id: string; version: number }>(
    'SELECT id, version FROM task WHERE user_id = $1 AND goal_id = $2 AND deleted_at IS NULL ORDER BY id',
    [userId, goalId],
  );
  const data = JSON.stringify({
    goal: [goal.id, goal.version],
    tasks: tasks.rows.map((t) => [t.id, t.version]),
  });
  return `sha256:${createHash('sha256').update(data).digest('hex')}`;
}

// The minimum the desktop model needs, fetched fresh when the job runs (never stored in the queue).
export async function planGoalContext(
  c: DbClient,
  userId: string,
  goalId: string,
): Promise<PlanGoalContext | null> {
  const goal = await findGoal(c, userId, goalId);
  if (!goal) return null;
  const tasks = await c.query<{ title: string }>(
    `SELECT title FROM task WHERE user_id = $1 AND goal_id = $2 AND deleted_at IS NULL
     ORDER BY created_at LIMIT ${MAX_EXISTING_TASKS}`,
    [userId, goalId],
  );
  const profile = await c.query<{ max_daily_work_minutes: number }>(
    'SELECT max_daily_work_minutes FROM user_profile WHERE user_id = $1',
    [userId],
  );
  return {
    goal: {
      title: goal.title,
      description: goal.description,
      goal_type: goal.goal_type,
      target_date: goal.target_date,
    },
    existing_task_titles: tasks.rows.map((t) => t.title),
    max_daily_work_minutes: profile.rows[0]?.max_daily_work_minutes ?? null,
  };
}
