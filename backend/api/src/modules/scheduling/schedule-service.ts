import { MAX_PLAN_DAYS } from '@goalflow/schemas';
import { addDays, localDateOf, schedule, SCHEDULER_VERSION } from '@goalflow/scheduler';
import type { DbClient } from '../../platform/db.ts';
import { AppError, conflict, notFound, validationFailed } from '../../platform/errors.ts';
import { loadSchedulerInput } from './schedule-input.ts';
import * as repo from './schedule-repository.ts';

type Range = { start: string; end: string };

const MAX_PROPOSAL_AGE_MS = 60 * 60 * 1000;

function checkRange(range: Range) {
  if (range.end < range.start) {
    throw validationFailed([{ path: 'range_end', message: 'Must be on or after range_start' }]);
  }
  if (range.end > addDays(range.start, MAX_PLAN_DAYS - 1)) {
    throw validationFailed([{ path: 'range_end', message: `A plan covers at most ${MAX_PLAN_DAYS} days` }]);
  }
}

type Interval = { start: number; end: number };

// What would change if the proposal replaced the current schedule, per task.
export function diffPlans(
  current: repo.ItemRow[],
  proposed: { taskId: string | null; kind: string; start: number; end: number }[],
) {
  const key = (list: Interval[]) =>
    list
      .map((i) => `${i.start}-${i.end}`)
      .sort()
      .join(',');
  const byTask = (items: { taskId: string | null; start: number; end: number }[]) => {
    const map = new Map<string, Interval[]>();
    for (const item of items) {
      if (!item.taskId) continue;
      map.set(item.taskId, [...(map.get(item.taskId) ?? []), { start: item.start, end: item.end }]);
    }
    return map;
  };

  const before = byTask(
    current
      .filter((i) => i.kind === 'work')
      .map((i) => ({ taskId: i.task_id, start: i.start_at.getTime(), end: i.end_at.getTime() })),
  );
  const after = byTask(proposed.filter((i) => i.kind === 'work'));

  const added: string[] = [];
  const moved: string[] = [];
  const removed: string[] = [];
  for (const [taskId, intervals] of after) {
    const old = before.get(taskId);
    if (!old) added.push(taskId);
    else if (key(old) !== key(intervals)) moved.push(taskId);
  }
  for (const taskId of before.keys()) if (!after.has(taskId)) removed.push(taskId);

  return { added, moved, removed };
}

// Runs the scheduler for a range. Work that already ended is copied into the new items unchanged,
// so a plan made in the afternoon keeps the record of the morning.
export async function computePlan(
  c: DbClient,
  userId: string,
  range: Range,
  mode: 'new' | 'reschedule',
  now: number,
) {
  const loaded = await loadSchedulerInput(c, userId, range, mode, now);
  const result = schedule(loaded.input);
  const pastWork: repo.NewItem[] = loaded.currentItems
    .filter((i) => i.kind === 'work' && !i.locked && i.end_at.getTime() <= now)
    .map((i) => ({
      taskId: i.task_id,
      kind: 'work',
      start: i.start_at.getTime(),
      end: i.end_at.getTime(),
      locked: false,
    }));
  const items = [...pastWork, ...result.items].sort((a, b) => a.start - b.start);
  return { loaded, result, items, diff: diffPlans(loaded.currentItems, items) };
}

type Computed = Awaited<ReturnType<typeof computePlan>>;

// Stores a computed plan as a proposal with its items and issues.
export async function savePlan(
  c: DbClient,
  userId: string,
  range: Range,
  mode: 'new' | 'reschedule',
  origin: 'scheduler' | 'auto_reschedule',
  computed: Computed,
) {
  const { loaded, result } = computed;
  const plan = await repo.insertPlan(c, userId, {
    range_start: range.start,
    range_end: range.end,
    range_start_at: loaded.rangeStartAt,
    range_end_at: loaded.rangeEndAt,
    mode,
    origin,
    input_fingerprint: loaded.fingerprint,
    scheduler_version: SCHEDULER_VERSION,
    explanation: {
      trace: result.trace.map((t) => ({
        task_id: t.taskId,
        order: t.order,
        due_at: t.dueAt === null ? null : new Date(t.dueAt).toISOString(),
        priority: t.priority,
        planned_minutes: t.plannedMinutes,
        chunks: t.chunks,
      })),
      rule: 'earliest_deadline_then_priority',
    },
  });
  await repo.insertItems(c, userId, plan.id, computed.items);
  await repo.insertIssues(
    c,
    userId,
    plan.id,
    result.issues.map((i) => ({ task_id: i.taskId, code: i.code, detail: i.detail })),
  );
  return plan;
}

// Builds a proposed plan. Nothing in the current schedule changes until the user accepts it.
export async function generatePlan(c: DbClient, userId: string, range: Range, mode: 'new' | 'reschedule') {
  checkRange(range);
  const computed = await computePlan(c, userId, range, mode, Date.now());
  const plan = await savePlan(c, userId, range, mode, 'scheduler', computed);
  return {
    plan,
    items: await repo.listPlanItems(c, userId, plan.id),
    issues: await repo.listPlanIssues(c, userId, plan.id),
    diff: computed.diff,
  };
}

// Makes an accepted plan the current schedule; older overlapping plans become history.
export async function applyPlan(c: DbClient, userId: string, planId: string) {
  const accepted = await repo.setPlanStatus(c, userId, planId, 'accepted');
  await repo.supersedeOverlapping(c, userId, accepted);
  return accepted;
}

export async function getPlanDetail(c: DbClient, userId: string, planId: string) {
  const plan = await repo.findPlan(c, userId, planId);
  if (!plan) throw notFound();
  return {
    plan,
    items: await repo.listPlanItems(c, userId, plan.id),
    issues: await repo.listPlanIssues(c, userId, plan.id),
  };
}

// Accepts a proposal, but only if nothing it was built from has changed since.
export async function acceptPlan(c: DbClient, userId: string, planId: string) {
  const plan = await repo.findPlan(c, userId, planId, true);
  if (!plan) throw notFound();
  if (plan.status !== 'proposed') throw conflict('plan_not_proposed', `This plan is already ${plan.status}.`);
  // Work planned for the time that has passed since would now be in the past.
  if (Date.now() - plan.created_at.getTime() > MAX_PROPOSAL_AGE_MS) {
    throw conflict('stale_plan', 'This plan is more than an hour old. Generate a new one.');
  }

  const now = Date.now();
  const loaded = await loadSchedulerInput(
    c,
    userId,
    { start: plan.range_start, end: plan.range_end },
    plan.mode as 'new' | 'reschedule',
    now,
  );
  if (loaded.fingerprint !== plan.input_fingerprint) {
    throw conflict(
      'stale_plan',
      'Your tasks or settings changed after this plan was made. Generate a new one.',
    );
  }

  return applyPlan(c, userId, plan.id);
}

export async function rejectPlan(c: DbClient, userId: string, planId: string) {
  const plan = await repo.findPlan(c, userId, planId, true);
  if (!plan) throw notFound();
  if (plan.status !== 'proposed') throw conflict('plan_not_proposed', `This plan is already ${plan.status}.`);
  return repo.setPlanStatus(c, userId, plan.id, 'rejected');
}

type ItemChange = { start_at?: string; locked?: boolean; allow_over_limit?: boolean };

// Manual edit of a scheduled item: move it (same length) or lock it in place.
// Moving work beyond the daily limit needs allow_over_limit and is marked over_limit.
export async function updateItem(
  c: DbClient,
  userId: string,
  itemId: string,
  expectedVersion: number,
  change: ItemChange,
) {
  const item = await repo.findItem(c, userId, itemId);
  if (!item || !['accepted', 'superseded'].includes(item.plan_status)) throw notFound();
  // Only items currently in effect can be edited; items hidden by a newer plan are history.
  const effective = await repo.listEffectiveItems(c, userId, item.start_at, item.end_at);
  if (!effective.some((e) => e.id === item.id)) throw notFound();
  if (item.version !== expectedVersion) {
    throw new AppError(409, 'version_conflict', 'Version conflict', 'The item was changed elsewhere.', {
      current: item,
    });
  }

  const duration = item.end_at.getTime() - item.start_at.getTime();
  const start = change.start_at ? new Date(change.start_at) : item.start_at;
  const end = new Date(start.getTime() + duration);
  // Moving an item outside its own plan would hide it or let it reappear under another plan.
  if (start < item.plan_range_start_at || end > item.plan_range_end_at) {
    throw validationFailed([{ path: 'start_at', message: 'Must stay within the dates of its plan' }]);
  }
  if (change.start_at && (await repo.newerPlanCovers(c, userId, item.plan_decided_at, start))) {
    throw validationFailed([{ path: 'start_at', message: 'A newer plan covers that time' }]);
  }
  let overLimit = item.over_limit;

  if (change.start_at) {
    const tzResult = await c.query<{ timezone: string; max_daily_work_minutes: number }>(
      'SELECT timezone, max_daily_work_minutes FROM user_profile WHERE user_id = $1',
      [userId],
    );
    const profile = tzResult.rows[0];
    if (!profile) throw new AppError(422, 'profile_not_configured', 'Profile not configured');

    const others = (
      await repo.listEffectiveItems(
        c,
        userId,
        new Date(start.getTime() - 86_400_000),
        new Date(end.getTime() + 86_400_000),
      )
    ).filter((other) => other.id !== item.id);

    if (others.some((o) => o.start_at < end && o.end_at > start)) {
      throw validationFailed([{ path: 'start_at', message: 'Overlaps another scheduled item' }]);
    }

    if (item.kind === 'work') {
      const day = localDateOf(profile.timezone, start.getTime());
      const dayWork = others
        .filter((o) => o.kind === 'work' && localDateOf(profile.timezone, o.start_at.getTime()) === day)
        .reduce((sum, o) => sum + (o.end_at.getTime() - o.start_at.getTime()) / 60000, 0);
      overLimit = dayWork + duration / 60000 > profile.max_daily_work_minutes;
      if (overLimit && !change.allow_over_limit) {
        throw new AppError(
          422,
          'over_daily_limit',
          'Over the daily work limit',
          'Send allow_over_limit to place it anyway.',
        );
      }
    }
  }

  await repo.updateItem(c, userId, item.id, {
    start_at: start,
    end_at: end,
    locked: change.locked ?? item.locked,
    over_limit: overLimit,
  });
  return repo.findItem(c, userId, item.id);
}
