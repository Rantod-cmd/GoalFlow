import { addDays, localDateOf, localToUtc } from '@goalflow/scheduler';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, type DbClient } from '../../platform/db.ts';
import type { GoalRow } from '../goals/goal-repository.ts';
import { findUserTimeZone } from '../progress/progress-repository.ts';
import { goalProgress } from '../progress/progress-service.ts';
import { findRunningTimer } from '../progress/time-log-repository.ts';
import { listEffectiveItems } from '../scheduling/schedule-repository.ts';

const FOCUS_TASK_LIMIT = 3;
const GOAL_LIMIT = 5;

async function focusTasks(c: DbClient, userId: string) {
  const result = await c.query(
    `SELECT id, title, status, priority, due_at, estimated_minutes, goal_id
     FROM task
     WHERE user_id = $1 AND deleted_at IS NULL AND status IN ('todo', 'in_progress') AND parent_task_id IS NULL
     ORDER BY due_at NULLS LAST, priority DESC, created_at, id
     LIMIT $2`,
    [userId, FOCUS_TASK_LIMIT],
  );
  return result.rows;
}

async function activeGoals(c: DbClient, userId: string): Promise<GoalRow[]> {
  const result = await c.query<GoalRow>(
    `SELECT id, title, description, goal_type, status, priority, start_date, target_date, progress_method,
       progress_target, frequency_period, version, created_at, updated_at, deleted_at
     FROM goal WHERE user_id = $1 AND deleted_at IS NULL AND status = 'active'
     ORDER BY priority DESC, target_date NULLS LAST, created_at, id
     LIMIT $2`,
    [userId, GOAL_LIMIT],
  );
  return result.rows;
}

async function todaySummary(c: DbClient, userId: string, from: Date, to: Date) {
  const result = await c.query<{ logged_minutes: number; tasks_done: number }>(
    `SELECT
       COALESCE((SELECT sum(duration_minutes) FROM time_log
                 WHERE user_id = $1 AND voided_at IS NULL AND ended_at IS NOT NULL
                   AND started_at >= $2 AND started_at < $3), 0)::int AS logged_minutes,
       (SELECT count(*) FROM task
        WHERE user_id = $1 AND deleted_at IS NULL AND status = 'done'
          AND completed_at >= $2 AND completed_at < $3)::int AS tasks_done`,
    [userId, from, to],
  );
  return result.rows[0] ?? { logged_minutes: 0, tasks_done: 0 };
}

// Problems the scheduler reported in the plan currently covering today (for example work that
// did not fit), limited to tasks that are still open.
async function todayIssues(c: DbClient, userId: string, from: Date, to: Date) {
  const result = await c.query(
    `SELECT i.task_id, t.title AS task_title, i.code, i.detail
     FROM schedule_issue i
     LEFT JOIN task t ON t.id = i.task_id AND t.user_id = i.user_id
     WHERE i.user_id = $1
       AND i.plan_id = (SELECT p.id FROM schedule_plan p
                        WHERE p.user_id = $1 AND p.status IN ('accepted', 'superseded')
                          AND p.range_start_at < $3 AND p.range_end_at > $2
                        ORDER BY p.decided_at DESC LIMIT 1)
       AND (i.task_id IS NULL OR (t.deleted_at IS NULL AND t.status IN ('todo', 'in_progress')))
     ORDER BY i.code, t.title`,
    [userId, from, to],
  );
  return result.rows;
}

async function goalTitleOfTask(c: DbClient, userId: string, taskId: string): Promise<string | null> {
  const result = await c.query<{ title: string }>(
    `SELECT g.title FROM task t JOIN goal g ON g.id = t.goal_id AND g.user_id = t.user_id
     WHERE t.user_id = $1 AND t.id = $2 AND g.deleted_at IS NULL`,
    [userId, taskId],
  );
  return result.rows[0]?.title ?? null;
}

async function rhythm(c: DbClient, userId: string) {
  const result = await c.query<{
    focus_block_minutes: number;
    break_minutes: number;
    max_daily_work_minutes: number;
  }>(
    'SELECT focus_block_minutes, break_minutes, max_daily_work_minutes FROM user_profile WHERE user_id = $1',
    [userId],
  );
  return result.rows[0] ?? null;
}

export function dashboardRoutes({ app, db, auth }: RouteDeps) {
  // Everything the Daily Focus Dashboard shows for today, in the user's time zone, in one request.
  app.get('/v1/dashboard/today', { preHandler: auth }, async (request) => {
    return readAsUser(db, request.userId, async (c) => {
      const tz = await findUserTimeZone(c, request.userId);
      const now = Date.now();
      const date = localDateOf(tz, now);
      const from = new Date(localToUtc(tz, date, 0));
      const to = new Date(localToUtc(tz, addDays(date, 1), 0));

      const schedule = await listEffectiveItems(c, request.userId, from, to);
      const nextItem = schedule.find((item) => item.kind === 'work' && item.end_at.getTime() > now) ?? null;
      const goals = await activeGoals(c, request.userId);
      const summary = await todaySummary(c, request.userId, from, to);

      const goalProgressList = [];
      for (const goal of goals) {
        goalProgressList.push({
          id: goal.id,
          title: goal.title,
          goal_type: goal.goal_type,
          progress: await goalProgress(c, request.userId, goal),
        });
      }

      const plannedMinutes = schedule
        .filter((item) => item.kind === 'work')
        .reduce((sum, item) => sum + (item.end_at.getTime() - item.start_at.getTime()) / 60000, 0);

      return {
        date,
        timezone: tz,
        timer: (await findRunningTimer(c, request.userId)) ?? null,
        next_item: nextItem,
        next_goal_title: nextItem?.task_id
          ? await goalTitleOfTask(c, request.userId, nextItem.task_id)
          : null,
        focus_tasks: await focusTasks(c, request.userId),
        schedule,
        goals: goalProgressList,
        summary: { planned_minutes: plannedMinutes, ...summary },
        issues: await todayIssues(c, request.userId, from, to),
        // null until the profile is set up.
        rhythm: await rhythm(c, request.userId),
      };
    });
  });
}
