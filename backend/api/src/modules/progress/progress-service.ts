import {
  localDateIn,
  MANUAL_PROGRESS_METHODS,
  periodRange,
  progressPercent,
  type ProgressSummary,
} from '@goalflow/domain';
import type { ProgressEntryCreate } from '@goalflow/schemas';
import type { DbClient } from '../../platform/db.ts';
import { conflict, notFound, validationFailed } from '../../platform/errors.ts';
import { findGoal, type GoalRow } from '../goals/goal-repository.ts';
import { findTask } from '../goals/task-repository.ts';
import * as repo from './progress-repository.ts';

const MAX_FUTURE_MS = 24 * 60 * 60 * 1000;

// Adds a confirmed progress entry. Used by the REST endpoint and by offline sync.
// Sending the same id again returns the stored entry instead of adding a second one.
export async function addProgressEntry(
  c: DbClient,
  userId: string,
  input: ProgressEntryCreate,
  deviceId: string | null,
): Promise<{ entry: repo.ProgressEntryRow; created: boolean }> {
  if (input.id) {
    const existing = await repo.findProgressEntry(c, userId, input.id);
    if (existing) return { entry: existing, created: false };
  }

  const goal = await findGoal(c, userId, input.goal_id);
  if (!goal) throw validationFailed([{ path: 'goal_id', message: 'Goal not found' }]);

  if (!(MANUAL_PROGRESS_METHODS as readonly string[]).includes(goal.progress_method)) {
    throw validationFailed([
      {
        path: 'goal_id',
        message: `This goal tracks progress by ${goal.progress_method}; complete ${goal.progress_method}s instead`,
      },
    ]);
  }

  if (input.task_id) {
    const task = await findTask(c, userId, input.task_id);
    if (!task || task.goal_id !== goal.id) {
      throw validationFailed([{ path: 'task_id', message: 'Task not found in this goal' }]);
    }
  }

  const occurredAt = input.occurred_at ? new Date(input.occurred_at) : new Date();
  if (occurredAt.getTime() > Date.now() + MAX_FUTURE_MS) {
    throw validationFailed([{ path: 'occurred_at', message: 'Cannot be more than one day in the future' }]);
  }

  const timeZone = await repo.findUserTimeZone(c, userId);
  const entry = await repo.insertProgressEntry(c, userId, {
    id: input.id ?? null,
    goal_id: goal.id,
    method: goal.progress_method,
    value: input.value,
    unit: goal.progress_method === 'time' ? 'minutes' : 'times',
    task_id: input.task_id ?? null,
    occurred_at: occurredAt,
    local_date: localDateIn(timeZone, occurredAt),
    note: input.note ?? null,
    device_id: deviceId,
  });

  if (!entry) throw conflict('id_conflict', 'This id cannot be used.');
  return { entry, created: true };
}

// Voids an entry. Voiding twice is harmless and returns the already-voided entry.
export async function voidProgressEntry(c: DbClient, userId: string, id: string, reason: string) {
  const voided = await repo.voidProgressEntry(c, userId, id, reason);
  if (voided) return voided;
  const existing = await repo.findProgressEntry(c, userId, id);
  if (!existing) throw notFound();
  return existing;
}

// Progress for one goal, calculated from its tracking method.
export async function goalProgress(c: DbClient, userId: string, goal: GoalRow): Promise<ProgressSummary> {
  const target = goal.progress_target;

  if (goal.progress_method === 'task') {
    const { done, total } = await repo.countTasksForProgress(c, userId, goal.id);
    return {
      method: 'task',
      done,
      target: total,
      unit: 'tasks',
      percent: progressPercent(done, total),
      period: null,
    };
  }

  if (goal.progress_method === 'milestone') {
    const { done, total } = await repo.countMilestonesForProgress(c, userId, goal.id);
    return {
      method: 'milestone',
      done,
      target: total,
      unit: 'milestones',
      percent: progressPercent(done, total),
      period: null,
    };
  }

  if (goal.progress_method === 'time') {
    const minutes = await repo.sumMinutesForGoal(c, userId, goal.id);
    return {
      method: 'time',
      done: minutes,
      target,
      unit: 'minutes',
      percent: progressPercent(minutes, target),
      period: null,
    };
  }

  const timeZone = await repo.findUserTimeZone(c, userId);
  const period = periodRange(
    (goal.frequency_period ?? 'week') as 'day' | 'week' | 'month',
    localDateIn(timeZone, new Date()),
  );
  const count = await repo.sumFrequencyInRange(c, userId, goal.id, period.from, period.to);
  return {
    method: 'frequency',
    done: count,
    target,
    unit: 'times',
    percent: progressPercent(count, target),
    period,
  };
}

export async function findGoalOrThrow(c: DbClient, userId: string, goalId: string) {
  const goal = await findGoal(c, userId, goalId);
  if (!goal) throw notFound();
  return goal;
}
