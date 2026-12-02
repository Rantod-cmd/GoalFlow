import { createHash } from 'node:crypto';
import {
  addDays,
  localDateOf,
  localToUtc,
  type FixedItem,
  type SchedulerInput,
  type SchedulerTask,
} from '@goalflow/scheduler';
import type { Weekday } from '@goalflow/domain';
import { maskToWeekdays } from '@goalflow/domain';
import type { DbClient } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import { listEffectiveItems, type ItemRow } from './schedule-repository.ts';

type TaskInputRow = {
  id: string;
  status: string;
  priority: number;
  estimated_minutes: number | null;
  splittable: boolean;
  min_chunk_minutes: number | null;
  due_at: Date | null;
  earliest_start_at: Date | null;
  created_at: Date;
  version: number;
  parent_task_id: string | null;
  depends_on: string[];
  logged_minutes: number;
};

type ProfileInputRow = {
  timezone: string;
  wake_time: string | null;
  sleep_time: string | null;
  max_daily_work_minutes: number;
  focus_block_minutes: number;
  break_minutes: number;
  slot_minutes: number;
  version: number;
};

// Work that already took place, copied into a new plan unchanged.
export type PastWork = { taskId: string | null; start: number; end: number };

export type LoadedInput = {
  input: SchedulerInput;
  fingerprint: string;
  rangeStartAt: Date;
  rangeEndAt: Date;
  currentItems: ItemRow[];
  pastWork: PastWork[];
};

const OPEN = ['todo', 'in_progress'];

// A task with open subtasks is planned through its subtasks, not on its own. Its dependencies
// carry over: a task that waits for the parent waits for all of its open subtasks, and the
// subtasks wait for whatever the parent waits for.
function plannableTasks(rows: TaskInputRow[]) {
  const openSubtasks = new Map<string, string[]>();
  for (const t of rows) {
    if (t.parent_task_id && OPEN.includes(t.status)) {
      openSubtasks.set(t.parent_task_id, [...(openSubtasks.get(t.parent_task_id) ?? []), t.id]);
    }
  }
  const byId = new Map(rows.map((t) => [t.id, t]));
  const viaSubtasks = (id: string) => (openSubtasks.get(id)?.length ?? 0) > 0;
  const expand = (ids: string[]) =>
    ids.flatMap((id) => (viaSubtasks(id) ? (openSubtasks.get(id) ?? []) : [id]));

  const tasks = rows
    .filter((t) => !viaSubtasks(t.id))
    .map((t) => {
      const parent = t.parent_task_id ? byId.get(t.parent_task_id) : undefined;
      const inherited = parent && viaSubtasks(parent.id) ? parent.depends_on : [];
      const direct = t.depends_on.filter((id) => !viaSubtasks(id));
      const derived = expand([...t.depends_on.filter(viaSubtasks), ...inherited]).filter((id) => id !== t.id);
      return { ...t, direct: [...new Set(direct)], derived: [...new Set(derived)] };
    });

  // Direct dependencies never loop (the API refuses loops). Derived ones (through a parent) can, for
  // example when a subtask inherits "wait for A" while A waits for that subtask. A derived
  // dependency that would close a loop is dropped.
  const graph = new Map(tasks.map((t) => [t.id, [...t.direct]]));
  const reaches = (from: string, to: string) => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (id === to) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(graph.get(id) ?? []));
    }
    return false;
  };
  for (const t of tasks) {
    for (const dep of t.derived) {
      if (!reaches(dep, t.id)) graph.get(t.id)?.push(dep);
    }
  }

  return tasks.map((t) => ({ ...t, dependsOn: [...new Set(graph.get(t.id) ?? [])] }));
}

const profileNotConfigured = () =>
  new AppError(
    422,
    'profile_not_configured',
    'Profile not configured',
    'Set up the profile before planning.',
  );

// Collects everything the scheduler needs, plus a fingerprint of it. Accepting a plan later
// recomputes the fingerprint; if anything changed in between, the plan is stale.
export async function loadSchedulerInput(
  c: DbClient,
  userId: string,
  range: { start: string; end: string },
  mode: 'new' | 'reschedule',
  now: number,
): Promise<LoadedInput> {
  const profileResult = await c.query<ProfileInputRow>(
    `SELECT timezone, wake_time, sleep_time, max_daily_work_minutes, focus_block_minutes, break_minutes,
       slot_minutes, version FROM user_profile WHERE user_id = $1`,
    [userId],
  );
  const profile = profileResult.rows[0];
  if (!profile) throw profileNotConfigured();

  const rules = await c.query<{
    id: string;
    version: number;
    kind: 'work_window' | 'commitment' | 'protected_rest';
    weekdays: number;
    start_time: string;
    end_time: string;
    valid_from: string | null;
    valid_to: string | null;
  }>(
    `SELECT id, version, kind, weekdays, start_time, end_time, valid_from, valid_to
     FROM availability_rule WHERE user_id = $1 AND deleted_at IS NULL ORDER BY id`,
    [userId],
  );

  const exceptions = await c.query<{
    id: string;
    version: number;
    on_date: string;
    kind: 'day_off' | 'extra_window' | 'block';
    start_time: string | null;
    end_time: string | null;
  }>(
    `SELECT id, version, on_date, kind, start_time, end_time FROM availability_exception
     WHERE user_id = $1 AND deleted_at IS NULL AND on_date BETWEEN $2 AND $3 ORDER BY id`,
    // From the day before: an exception crossing midnight also affects the first day.
    [userId, addDays(range.start, -1), range.end],
  );

  const tasks = await c.query<TaskInputRow>(
    `SELECT t.id, t.status, t.priority, t.estimated_minutes, t.splittable, t.min_chunk_minutes, t.due_at,
       t.earliest_start_at, t.created_at, t.version, t.parent_task_id,
       COALESCE((SELECT array_agg(d.depends_on_task_id ORDER BY d.depends_on_task_id)
                 FROM task_dependency d JOIN task p ON p.id = d.depends_on_task_id
                 WHERE d.task_id = t.id AND p.deleted_at IS NULL), '{}') AS depends_on,
       COALESCE((SELECT sum(l.duration_minutes) FROM time_log l
                 WHERE l.task_id = t.id AND l.voided_at IS NULL AND l.ended_at IS NOT NULL), 0)::int AS logged_minutes
     FROM task t
     WHERE t.user_id = $1 AND t.deleted_at IS NULL
     ORDER BY t.id`,
    [userId],
  );

  const tz = profile.timezone;
  const rangeStartAt = new Date(localToUtc(tz, range.start, 0));
  const rangeEndAt = new Date(localToUtc(tz, addDays(range.end, 1), 0));

  // Kept items only for tasks the scheduler plans itself (not parents planned through subtasks).
  const plannable = plannableTasks(tasks.rows);
  const openTaskIds = new Set(plannable.filter((t) => OPEN.includes(t.status)).map((t) => t.id));
  const currentItems = await listEffectiveItems(c, userId, rangeStartAt, rangeEndAt);
  // Items kept where they are: locked ones, the block under way, and in reschedule mode all
  // upcoming ones. Only for tasks that are still open; blocks of finished or deleted tasks go.
  const keep = (item: ItemRow) => {
    if (item.kind !== 'work' || item.task_id === null || !openTaskIds.has(item.task_id)) return false;
    const start = item.start_at.getTime();
    const end = item.end_at.getTime();
    if (item.locked) return true;
    if (end <= now) return false;
    if (start <= now) return true;
    return mode === 'reschedule' && start >= rangeStartAt.getTime();
  };
  const kept = currentItems.filter(keep);
  const fixed: (FixedItem & { id: string; version: number })[] = kept.map((item) => ({
    id: item.id,
    version: item.version,
    taskId: item.task_id,
    kind: 'work',
    start: item.start_at.getTime(),
    end: item.end_at.getTime(),
    locked: item.locked,
  }));

  // Other work that already started is not replanned: the part before now stays in the plan as a
  // record and counts toward its day's limit. A block of a finished task cut short ends at now.
  const pastWork: PastWork[] = currentItems
    .filter((item) => item.kind === 'work' && !kept.includes(item) && item.start_at.getTime() < now)
    .map((item) => ({
      taskId: item.task_id,
      start: item.start_at.getTime(),
      end: Math.min(item.end_at.getTime(), now),
    }));
  const usedMinutes: Record<string, number> = {};
  for (const item of pastWork) {
    const day = localDateOf(tz, item.start);
    usedMinutes[day] = (usedMinutes[day] ?? 0) + (item.end - item.start) / 60000;
  }

  // Busy time from the user's calendars. All-day events (birthdays, holidays) do not block work.
  const busy = await c.query<{ starts_at: Date; ends_at: Date }>(
    `SELECT starts_at, ends_at FROM calendar_busy
     WHERE user_id = $1 AND NOT all_day AND ends_at > $2 AND starts_at < $3
     ORDER BY starts_at, ends_at`,
    [userId, rangeStartAt, rangeEndAt],
  );
  const busyIntervals = busy.rows.map((b) => ({ start: b.starts_at.getTime(), end: b.ends_at.getTime() }));

  const schedulerTasks: SchedulerTask[] = plannable.map((t) => ({
    id: t.id,
    status: t.status,
    priority: t.priority,
    estimatedMinutes: t.estimated_minutes,
    loggedMinutes: t.logged_minutes,
    dueAt: t.due_at ? t.due_at.getTime() : null,
    earliestStartAt: t.earliest_start_at ? t.earliest_start_at.getTime() : null,
    dependsOn: t.dependsOn,
    splittable: t.splittable,
    minChunkMinutes: t.min_chunk_minutes,
    createdAt: t.created_at.getTime(),
  }));

  const input: SchedulerInput = {
    timeZone: tz,
    rangeStart: range.start,
    rangeEnd: range.end,
    now,
    profile: {
      maxDailyWorkMinutes: profile.max_daily_work_minutes,
      focusBlockMinutes: profile.focus_block_minutes,
      breakMinutes: profile.break_minutes,
      slotMinutes: profile.slot_minutes,
      wakeTime: profile.wake_time,
      sleepTime: profile.sleep_time,
    },
    rules: rules.rows.map((r) => ({
      kind: r.kind,
      weekdays: maskToWeekdays(r.weekdays) as Weekday[],
      start_time: r.start_time,
      end_time: r.end_time,
      valid_from: r.valid_from,
      valid_to: r.valid_to,
    })),
    exceptions: exceptions.rows.map((e) => ({
      on_date: e.on_date,
      kind: e.kind,
      start_time: e.start_time,
      end_time: e.end_time,
    })),
    tasks: schedulerTasks,
    fixed: fixed.map(({ id: _id, version: _version, ...item }) => item),
    usedMinutes,
    busy: busyIntervals,
  };

  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        range,
        mode,
        profile: profile.version,
        rules: rules.rows.map((r) => [r.id, r.version]),
        exceptions: exceptions.rows.map((e) => [e.id, e.version]),
        tasks: tasks.rows.map((t) => [t.id, t.version, t.logged_minutes, t.depends_on]),
        // All current items, not only the kept ones: which items are kept depends on the clock,
        // and the fingerprint must not change just because time passed.
        current: currentItems.map((item) => [item.id, item.version]),
        // The busy times themselves, not row ids: a calendar refresh that finds the same events
        // must not make an open proposal look out of date.
        busy: busyIntervals.map((b) => [b.start, b.end]),
      }),
    )
    .digest('hex');

  return { input, fingerprint: `sha256:${fingerprint}`, rangeStartAt, rangeEndAt, currentItems, pastWork };
}
