import { ceilToSlot, datesBetween, localDateOf, MINUTE } from './time.ts';
import {
  freeTimeOn,
  subtract,
  type AvailabilityException,
  type AvailabilityRule,
  type Interval,
} from './windows.ts';

export const SCHEDULER_VERSION = 'greedy-1';

export type SchedulerTask = {
  id: string;
  status: string;
  priority: number;
  estimatedMinutes: number | null;
  loggedMinutes: number;
  dueAt: number | null;
  earliestStartAt: number | null;
  dependsOn: string[];
  splittable: boolean;
  minChunkMinutes: number | null;
  createdAt: number;
};

// An item that must stay where it is: pinned by the user, or kept from the current plan.
export type FixedItem = {
  taskId: string | null;
  kind: 'work' | 'break';
  start: number;
  end: number;
  locked: boolean;
};

export type SchedulerInput = {
  timeZone: string;
  rangeStart: string;
  rangeEnd: string;
  now: number;
  profile: {
    maxDailyWorkMinutes: number;
    focusBlockMinutes: number;
    breakMinutes: number;
    slotMinutes: number;
    wakeTime?: string | null;
    sleepTime?: string | null;
  };
  rules: AvailabilityRule[];
  exceptions: AvailabilityException[];
  tasks: SchedulerTask[];
  fixed: FixedItem[];
  // Work minutes already planned earlier on a local date (before now). They count toward that
  // day's limit, so replanning in the afternoon cannot add a second full day of work.
  usedMinutes?: Record<string, number>;
  // Busy time from the user's own calendars (UTC instants). Never planned over.
  busy?: Interval[];
};

export type PlanItem = {
  taskId: string | null;
  kind: 'work' | 'break';
  start: number;
  end: number;
  locked: boolean;
};

export type IssueCode =
  | 'missing_estimate'
  | 'no_capacity'
  | 'deadline_at_risk'
  | 'dependency_blocked'
  | 'too_long_for_focus_block'
  | 'fixed_item_dropped'
  | 'locked_before_dependency';

export type Issue = { taskId: string | null; code: IssueCode; detail: Record<string, unknown> };

export type TraceEntry = {
  taskId: string;
  order: number;
  dueAt: number | null;
  priority: number;
  plannedMinutes: number;
  chunks: number;
};

export type SchedulerResult = { items: PlanItem[]; issues: Issue[]; trace: TraceEntry[] };

const OPEN_STATUSES = ['todo', 'in_progress'];

type DayState = { free: Interval[]; workMinutes: number };

// Plans work for a date range. Hard rules, never broken:
// - work only inside free time (availability minus commitments, rest, blocks, sleep, and the past)
// - at most maxDailyWorkMinutes of work per local day
// - work blocks no longer than focusBlockMinutes, with at least breakMinutes between them
// - a task starts only after every task it depends on has finished
// Missed work never adds hours: what does not fit is reported as an issue instead.
export function schedule(input: SchedulerInput): SchedulerResult {
  const { profile, timeZone } = input;
  const breakMs = profile.breakMinutes * MINUTE;
  const issues: Issue[] = [];
  const items: PlanItem[] = [];

  const days = new Map<string, DayState>();
  const earliest = ceilToSlot(timeZone, input.now, profile.slotMinutes);
  for (const date of datesBetween(input.rangeStart, input.rangeEnd)) {
    const free = freeTimeOn(
      {
        timeZone,
        rules: input.rules,
        exceptions: input.exceptions,
        wakeTime: profile.wakeTime,
        sleepTime: profile.sleepTime,
      },
      date,
    );
    let withoutBusy = free;
    for (const busy of input.busy ?? []) withoutBusy = subtract(withoutBusy, busy);
    // The past is removed only after fixed items are placed, so an item already under way can stay.
    days.set(date, { free: withoutBusy, workMinutes: input.usedMinutes?.[date] ?? 0 });
  }

  const reserve = (start: number, end: number) => {
    for (const day of days.values())
      day.free = subtract(day.free, { start: start - breakMs, end: end + breakMs });
  };

  const candidates = input.tasks.filter((t) => OPEN_STATUSES.includes(t.status));
  const candidateIds = new Set(candidates.map((t) => t.id));
  const taskById = new Map(input.tasks.map((t) => [t.id, t]));

  // Fixed items first. Locked items always stay. Other kept items stay only if they still fit
  // (free time, daily limit, breaks) and still come after their prerequisites. Dropping one item can
  // make another invalid, so this repeats until nothing more is dropped.
  const plannedMinutes = new Map<string, number>();
  const finishedAt = new Map<string, number>();
  let kept = input.fixed.filter((f) => f.kind === 'work').sort((a, b) => a.start - b.start);
  const droppedForOrder: FixedItem[] = [];
  for (;;) {
    const trial = placeFixed(kept);
    const outOfOrder = trial.placed.filter((item) => !item.locked && !afterPrerequisites(item, trial.placed));
    if (outOfOrder.length === 0) {
      for (const item of [...trial.dropped, ...droppedForOrder]) {
        issues.push({
          taskId: item.taskId,
          code: 'fixed_item_dropped',
          detail: { start: item.start, end: item.end },
        });
      }
      commitFixed(trial.placed);
      for (const item of trial.placed.filter((i) => i.locked && !afterPrerequisites(i, trial.placed))) {
        issues.push({ taskId: item.taskId, code: 'locked_before_dependency', detail: { start: item.start } });
      }
      break;
    }
    droppedForOrder.push(...outOfOrder);
    kept = kept.filter((item) => !outOfOrder.includes(item));
  }
  for (const day of days.values()) day.free = subtract(day.free, { start: -Infinity, end: earliest });

  // Tries the fixed items on a copy of the free time; nothing is changed.
  function placeFixed(list: FixedItem[]) {
    const free = new Map([...days].map(([date, day]) => [date, { ...day }]));
    const placed: FixedItem[] = [];
    const dropped: FixedItem[] = [];
    for (const item of list) {
      const day = free.get(localDateOf(timeZone, item.start));
      const minutes = (item.end - item.start) / MINUTE;
      const fits =
        day !== undefined &&
        item.end > input.now &&
        day.free.some((iv) => iv.start <= item.start && iv.end >= item.end) &&
        day.workMinutes + minutes <= profile.maxDailyWorkMinutes;
      if (!item.locked && !fits) {
        dropped.push(item);
        continue;
      }
      if (day) day.workMinutes += minutes;
      for (const d of free.values())
        d.free = subtract(d.free, { start: item.start - breakMs, end: item.end + breakMs });
      placed.push(item);
    }
    return { placed, dropped };
  }

  // A kept item may stay only if every open prerequisite is fully covered by kept items that end
  // before it starts. Otherwise the prerequisite could end up after its dependent.
  function afterPrerequisites(item: FixedItem, placed: FixedItem[]): boolean {
    const task = item.taskId ? taskById.get(item.taskId) : undefined;
    if (!task) return true;
    return task.dependsOn.every((depId) => {
      if (!candidateIds.has(depId)) return true;
      const dep = taskById.get(depId) as SchedulerTask;
      const depItems = placed.filter((p) => p.taskId === depId);
      const covered = depItems.reduce((sum, p) => sum + (p.end - p.start) / MINUTE, 0);
      const needed = dep.estimatedMinutes === null ? Infinity : dep.estimatedMinutes - dep.loggedMinutes;
      return covered >= needed && depItems.every((p) => p.end <= item.start);
    });
  }

  function commitFixed(list: FixedItem[]) {
    for (const item of list) {
      const day = days.get(localDateOf(timeZone, item.start));
      if (day) day.workMinutes += (item.end - item.start) / MINUTE;
      reserve(item.start, item.end);
      items.push({ ...item });
      if (item.taskId) {
        plannedMinutes.set(
          item.taskId,
          (plannedMinutes.get(item.taskId) ?? 0) + (item.end - item.start) / MINUTE,
        );
        finishedAt.set(item.taskId, Math.max(finishedAt.get(item.taskId) ?? 0, item.end));
      }
    }
  }
  const resolved = new Map<string, 'done' | 'failed'>();
  const trace: TraceEntry[] = [];
  const pending = [...candidates];

  while (pending.length > 0) {
    const ready = pending.filter((t) => t.dependsOn.every((d) => !candidateIds.has(d) || resolved.has(d)));
    // Dependencies cannot form loops (the API refuses them); this only guards against bad input.
    const pool = ready.length > 0 ? ready : pending;
    pool.sort(compareTasks);
    const task = pool[0] as SchedulerTask;
    pending.splice(pending.indexOf(task), 1);

    // A prerequisite that is still open but could not be fully planned blocks this task.
    const failedDeps = task.dependsOn.filter((d) => candidateIds.has(d) && resolved.get(d) !== 'done');
    if (failedDeps.length > 0) {
      issues.push({ taskId: task.id, code: 'dependency_blocked', detail: { depends_on: failedDeps } });
      resolved.set(task.id, 'failed');
      continue;
    }

    const outcome = placeTask(task);
    resolved.set(task.id, outcome ? 'done' : 'failed');
  }

  function placeTask(task: SchedulerTask): boolean {
    if (task.estimatedMinutes === null) {
      issues.push({ taskId: task.id, code: 'missing_estimate', detail: {} });
      return false;
    }

    let remaining = task.estimatedMinutes - task.loggedMinutes - (plannedMinutes.get(task.id) ?? 0);
    const order = trace.length + 1;
    let chunks = 0;
    let lastEnd = finishedAt.get(task.id) ?? 0;

    if (!task.splittable && remaining > profile.focusBlockMinutes) {
      issues.push({
        taskId: task.id,
        code: 'too_long_for_focus_block',
        detail: { remaining_minutes: remaining, focus_block_minutes: profile.focusBlockMinutes },
      });
      return false;
    }

    // A minimum chunk longer than a focus block could never be placed, so it is capped at one block.
    const minChunk = Math.max(
      Math.min(task.minChunkMinutes ?? profile.slotMinutes, profile.focusBlockMinutes),
      1,
    );
    const depsEnd = Math.max(0, ...task.dependsOn.map((d) => finishedAt.get(d) ?? 0));
    const notBefore = Math.max(earliest, task.earliestStartAt ?? 0, depsEnd);

    for (const day of days.values()) {
      let placedSomething = true;
      while (remaining > 0 && placedSomething) {
        placedSomething = false;
        const capacity = profile.maxDailyWorkMinutes - day.workMinutes;
        if (capacity <= 0) break;

        for (const window of day.free) {
          const start = ceilToSlot(timeZone, Math.max(window.start, notBefore), profile.slotMinutes);
          const available = (window.end - start) / MINUTE;
          const size = Math.min(remaining, profile.focusBlockMinutes, capacity, Math.floor(available));
          if (size <= 0) continue;
          if (!task.splittable && size < remaining) continue;
          if (size < remaining && size < minChunk) continue;

          const end = start + size * MINUTE;
          items.push({ taskId: task.id, kind: 'work', start, end, locked: false });
          day.workMinutes += size;
          remaining -= size;
          chunks += 1;
          lastEnd = Math.max(lastEnd, end);
          reserve(start, end);
          placedSomething = true;
          break;
        }
      }
      if (remaining <= 0) break;
    }

    const planned = task.estimatedMinutes - task.loggedMinutes - remaining;
    trace.push({
      taskId: task.id,
      order,
      dueAt: task.dueAt,
      priority: task.priority,
      plannedMinutes: planned,
      chunks,
    });
    if (lastEnd > 0) finishedAt.set(task.id, lastEnd);

    if (remaining > 0) {
      issues.push({ taskId: task.id, code: 'no_capacity', detail: { remaining_minutes: remaining } });
      if (task.dueAt !== null)
        issues.push({ taskId: task.id, code: 'deadline_at_risk', detail: { due_at: task.dueAt } });
      return false;
    }
    if (task.dueAt !== null && lastEnd > task.dueAt) {
      issues.push({
        taskId: task.id,
        code: 'deadline_at_risk',
        detail: { due_at: task.dueAt, planned_end: lastEnd },
      });
    }
    return true;
  }

  return { items: withBreaks(items, timeZone, profile.breakMinutes, profile.slotMinutes), issues, trace };
}

// Earliest deadline first, then higher priority, then older, then id (fully deterministic).
function compareTasks(a: SchedulerTask, b: SchedulerTask): number {
  const dueA = a.dueAt ?? Infinity;
  const dueB = b.dueAt ?? Infinity;
  if (dueA !== dueB) return dueA - dueB;
  if (a.priority !== b.priority) return b.priority - a.priority;
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// Adds a break after each work block that is followed closely by another one on the same day.
function withBreaks(
  items: PlanItem[],
  timeZone: string,
  breakMinutes: number,
  slotMinutes: number,
): PlanItem[] {
  const work = items.filter((i) => i.kind === 'work').sort((a, b) => a.start - b.start);
  const result: PlanItem[] = [...work];
  for (let i = 0; i < work.length - 1; i++) {
    const current = work[i] as PlanItem;
    const next = work[i + 1] as PlanItem;
    const gap = (next.start - current.end) / MINUTE;
    const sameDay = localDateOf(timeZone, current.start) === localDateOf(timeZone, next.start);
    if (sameDay && gap >= breakMinutes && gap <= breakMinutes + slotMinutes) {
      result.push({
        taskId: null,
        kind: 'break',
        start: current.end,
        end: current.end + breakMinutes * MINUTE,
        locked: false,
      });
    }
  }
  return result.sort((a, b) => a.start - b.start);
}
