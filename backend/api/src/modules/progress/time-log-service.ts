import { minutesBetween } from '@goalflow/domain';
import type { TimeLogCreate } from '@goalflow/schemas';
import type { DbClient } from '../../platform/db.ts';
import { AppError, conflict, notFound, validationFailed } from '../../platform/errors.ts';
import { findGoal } from '../goals/goal-repository.ts';
import { findTask } from '../goals/task-repository.ts';
import * as repo from './time-log-repository.ts';

const MAX_LOG_MINUTES = 1440;

// A time log may point at a task, a goal, or neither (a general focus session).
// When a task is given, the goal is taken from the task.
async function resolveTarget(
  c: DbClient,
  userId: string,
  taskId: string | null | undefined,
  goalId: string | null | undefined,
): Promise<{ task_id: string | null; goal_id: string | null }> {
  if (taskId) {
    const task = await findTask(c, userId, taskId);
    if (!task) throw validationFailed([{ path: 'task_id', message: 'Task not found' }]);
    if (goalId && goalId !== task.goal_id) {
      throw validationFailed([{ path: 'goal_id', message: "Must match the task's goal" }]);
    }
    return { task_id: task.id, goal_id: task.goal_id };
  }

  if (goalId && !(await findGoal(c, userId, goalId))) {
    throw validationFailed([{ path: 'goal_id', message: 'Goal not found' }]);
  }
  return { task_id: null, goal_id: goalId ?? null };
}

const timerRunning = (current: repo.TimeLogRow) =>
  new AppError(409, 'timer_running', 'A timer is already running', 'Stop it before starting another.', {
    current,
  });

// Starts a focus timer (ADR 0011). Only one timer can run at a time.
export async function startTimer(
  c: DbClient,
  userId: string,
  input: { id?: string; task_id?: string | null; goal_id?: string | null },
) {
  const running = await repo.findRunningTimer(c, userId);
  if (running) throw timerRunning(running);

  const target = await resolveTarget(c, userId, input.task_id, input.goal_id);
  try {
    const log = await repo.insertTimeLog(c, userId, {
      id: input.id ?? null,
      ...target,
      started_at: new Date(),
      ended_at: null,
      duration_minutes: null,
      entry_method: 'timer',
      note: null,
      device_id: null,
    });
    if (!log) throw conflict('id_conflict', 'This id cannot be used.');
    return log;
  } catch (err) {
    // Another request started a timer at the same moment (unique index on running timers).
    if ((err as { code?: string }).code === '23505') {
      throw conflict('timer_running', 'A timer is already running.');
    }
    throw err;
  }
}

export async function stopTimer(c: DbClient, userId: string, maxMinutes?: number) {
  const running = await repo.findRunningTimer(c, userId, true);
  if (!running) throw new AppError(404, 'no_running_timer', 'No timer is running');
  return (await repo.stopTimer(c, userId, running.id, maxMinutes ?? 1440)) as repo.TimeLogRow;
}

// Adds a finished time log, typed in by hand or recorded offline. Same id again returns the stored log.
export async function addTimeLog(c: DbClient, userId: string, input: TimeLogCreate, deviceId: string | null) {
  if (input.id) {
    const existing = await repo.findTimeLog(c, userId, input.id);
    if (existing) return { log: existing, created: false };
  }

  const startedAt = new Date(input.started_at);
  let endedAt: Date;
  if (input.ended_at) {
    endedAt = new Date(input.ended_at);
  } else if (input.duration_minutes) {
    endedAt = new Date(startedAt.getTime() + input.duration_minutes * 60000);
  } else {
    throw validationFailed([{ path: 'ended_at', message: 'Give ended_at or duration_minutes' }]);
  }

  if (endedAt < startedAt) {
    throw validationFailed([{ path: 'ended_at', message: 'Must be after started_at' }]);
  }
  if (endedAt.getTime() > Date.now() + 5 * 60000) {
    throw validationFailed([{ path: 'ended_at', message: 'Cannot be in the future' }]);
  }
  const measured = minutesBetween(startedAt, endedAt);
  // A logged duration can never claim more (or less) time than its start and end allow.
  if (input.ended_at && input.duration_minutes && Math.abs(input.duration_minutes - measured) > 1) {
    throw validationFailed([{ path: 'duration_minutes', message: 'Does not match started_at and ended_at' }]);
  }
  const duration = input.duration_minutes ?? measured;
  if (duration > MAX_LOG_MINUTES) {
    throw validationFailed([{ path: 'duration_minutes', message: 'A single log cannot exceed 24 hours' }]);
  }

  const target = await resolveTarget(c, userId, input.task_id, input.goal_id);
  const log = await repo.insertTimeLog(c, userId, {
    id: input.id ?? null,
    ...target,
    started_at: startedAt,
    ended_at: endedAt,
    duration_minutes: duration,
    entry_method: input.entry_method ?? 'manual',
    note: input.note ?? null,
    device_id: deviceId,
  });
  if (!log) throw conflict('id_conflict', 'This id cannot be used.');
  return { log, created: true };
}

export async function voidTimeLog(c: DbClient, userId: string, id: string, reason: string) {
  const voided = await repo.voidTimeLog(c, userId, id, reason);
  if (voided) return voided;
  const existing = await repo.findTimeLog(c, userId, id);
  if (!existing) throw notFound();
  return existing;
}
