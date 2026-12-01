import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { WEEKDAYS } from '@goalflow/domain';
import {
  addDays,
  localDateOf,
  localMinuteOf,
  localToUtc,
  schedule,
  weekdayOf,
  type SchedulerInput,
  type SchedulerResult,
  type SchedulerTask,
} from '../src/index.ts';

// Property tests (roadmap S-2): random profiles, availability, blocks, and tasks.
// Every generated plan must keep the hard rules from AI_ENGINE_SPEC.md §10.

// Bangkok (no DST), plus New York and London over two weeks that include a clock change.
const ZONES = [
  { tz: 'Asia/Bangkok', start: '2026-11-30' },
  { tz: 'America/New_York', start: '2027-03-08' },
  { tz: 'Europe/London', start: '2027-10-25' },
];

const timeArb = fc.integer({ min: 0, max: 47 }).map((half) => half * 30);
const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// Work windows and commitments stay within one day, which keeps the independent checks simple.
const windowArb = fc
  .tuple(timeArb, timeArb, fc.subarray([...WEEKDAYS], { minLength: 1 }))
  .filter(([a, b]) => a !== b)
  .map(([a, b, weekdays]) => ({ start: Math.min(a, b), end: Math.max(a, b), weekdays }));

// Blocks may cross midnight, and may start the day before the plan range.
const blockArb = fc
  .tuple(fc.integer({ min: -1, max: 13 }), timeArb, timeArb)
  .filter(([, a, b]) => a !== b)
  .map(([dayOffset, start, end]) => ({ dayOffset, start, end }));

const scenarioArb = fc.record({
  zone: fc.constantFrom(...ZONES),
  maxDaily: fc.integer({ min: 30, max: 600 }),
  focus: fc.integer({ min: 15, max: 120 }),
  breakMinutes: fc.integer({ min: 1, max: 30 }),
  slot: fc.constantFrom(5, 10, 15, 30),
  work: fc.array(windowArb, { minLength: 1, maxLength: 4 }),
  commitments: fc.array(windowArb, { maxLength: 3 }),
  blocks: fc.array(blockArb, { maxLength: 4 }),
  nowOffsetMinutes: fc.integer({ min: 0, max: 3 * 1440 }),
  tasks: fc.array(
    fc.record({
      estimate: fc.option(fc.integer({ min: 5, max: 600 }), { freq: 8 }),
      logged: fc.integer({ min: 0, max: 60 }),
      priority: fc.integer({ min: 1, max: 5 }),
      dueDay: fc.option(fc.integer({ min: 0, max: 13 })),
      splittable: fc.boolean(),
      minChunk: fc.option(fc.integer({ min: 5, max: 60 })),
      deps: fc.array(fc.nat(), { maxLength: 3 }),
      status: fc.constantFrom('todo', 'todo', 'todo', 'in_progress', 'done', 'cancelled'),
    }),
    { maxLength: 12 },
  ),
});

type Scenario = typeof scenarioArb extends fc.Arbitrary<infer T> ? T : never;

function buildInput(s: Scenario): SchedulerInput {
  const TZ = s.zone.tz;
  const RANGE_START = s.zone.start;
  const tasks: SchedulerTask[] = s.tasks.map((t, i) => ({
    id: `t${i}`,
    status: t.status,
    priority: t.priority,
    estimatedMinutes: t.estimate,
    loggedMinutes: t.logged,
    dueAt: t.dueDay === null ? null : localToUtc(TZ, RANGE_START, t.dueDay * 1440 + 17 * 60),
    earliestStartAt: null,
    // Only earlier tasks, so dependencies never loop (the API guarantees this too).
    dependsOn: i === 0 ? [] : [...new Set(t.deps.map((d) => `t${d % i}`))],
    splittable: t.splittable,
    minChunkMinutes: t.minChunk,
    createdAt: i,
  }));

  return {
    timeZone: TZ,
    rangeStart: RANGE_START,
    rangeEnd: addDays(RANGE_START, 13),
    now: localToUtc(TZ, RANGE_START, s.nowOffsetMinutes),
    profile: {
      maxDailyWorkMinutes: s.maxDaily,
      focusBlockMinutes: s.focus,
      breakMinutes: s.breakMinutes,
      slotMinutes: s.slot,
    },
    rules: [
      ...s.work.map((w) => ({
        kind: 'work_window' as const,
        weekdays: w.weekdays,
        start_time: hhmm(w.start),
        end_time: hhmm(w.end),
      })),
      ...s.commitments.map((c) => ({
        kind: 'commitment' as const,
        weekdays: c.weekdays,
        start_time: hhmm(c.start),
        end_time: hhmm(c.end),
      })),
    ],
    exceptions: s.blocks.map((b) => ({
      on_date: addDays(RANGE_START, b.dayOffset),
      kind: 'block' as const,
      start_time: hhmm(b.start),
      end_time: hhmm(b.end),
    })),
    tasks,
    fixed: [],
  };
}

const minutes = (item: { start: number; end: number }) => (item.end - item.start) / 60000;

// Work windows of one weekday, with touching or overlapping windows joined (06:00–06:30 + 06:30–07:00).
function mergedWindows(windows: Scenario['work'], weekday: string) {
  const sorted = windows
    .filter((w) => w.weekdays.includes(weekday as never))
    .sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  for (const w of sorted) {
    const last = merged[merged.length - 1];
    if (last && w.start <= last.end) last.end = Math.max(last.end, w.end);
    else merged.push({ start: w.start, end: w.end });
  }
  return merged;
}

// Blocks as absolute instants; a block whose end is before its start runs into the next day.
function blockInstants(s: Scenario) {
  return s.blocks.map((b) => {
    const date = addDays(s.zone.start, b.dayOffset);
    return {
      start: localToUtc(s.zone.tz, date, b.start),
      end: localToUtc(s.zone.tz, date, b.end > b.start ? b.end : 1440 + b.end),
    };
  });
}

function checkPlan(s: Scenario, input: SchedulerInput, result: SchedulerResult) {
  const TZ = s.zone.tz;
  const work = result.items.filter((i) => i.kind === 'work');
  const blocks = blockInstants(s);

  // No item in the past, except a kept item already under way.
  for (const item of result.items) {
    const underWay = input.fixed.some(
      (f) => f.start === item.start && f.end === item.end && f.end > input.now,
    );
    if (!underWay) expect(item.start).toBeGreaterThanOrEqual(input.now);
  }

  // Daily work limit, including work already done earlier that day.
  const perDay = new Map<string, number>(Object.entries(input.usedMinutes ?? {}));
  for (const item of work) {
    const day = localDateOf(TZ, item.start);
    perDay.set(day, (perDay.get(day) ?? 0) + minutes(item));
  }
  for (const total of perDay.values()) expect(total).toBeLessThanOrEqual(s.maxDaily);

  // Focus block length and no overlaps; at least a break between work blocks.
  const sorted = [...work].sort((a, b) => a.start - b.start);
  for (const item of sorted) expect(minutes(item)).toBeLessThanOrEqual(s.focus);
  for (let i = 1; i < sorted.length; i++) {
    expect(sorted[i]!.start - sorted[i - 1]!.end).toBeGreaterThanOrEqual(s.breakMinutes * 60000);
  }

  // Inside a work window, outside every commitment and block (checked independently).
  for (const item of work) {
    const weekday = weekdayOf(localDateOf(TZ, item.start));
    const start = localMinuteOf(TZ, item.start);
    const end = start + minutes(item);
    expect(mergedWindows(s.work, weekday).some((w) => w.start <= start && end <= w.end)).toBe(true);
    expect(s.commitments.some((c) => c.weekdays.includes(weekday) && start < c.end && c.start < end)).toBe(
      false,
    );
    expect(blocks.some((b) => item.start < b.end && b.start < item.end)).toBe(false);
  }

  // Dependencies come first.
  const endOf = new Map<string, number>();
  for (const item of work) endOf.set(item.taskId!, Math.max(endOf.get(item.taskId!) ?? 0, item.end));
  for (const task of input.tasks) {
    const firstStart = Math.min(...work.filter((i) => i.taskId === task.id).map((i) => i.start));
    for (const dep of task.dependsOn) {
      if (endOf.has(dep) && Number.isFinite(firstStart))
        expect(firstStart).toBeGreaterThanOrEqual(endOf.get(dep)!);
    }
  }

  // Every open task is either fully planned or has an issue explaining why not.
  for (const task of input.tasks.filter((t) => t.status === 'todo' || t.status === 'in_progress')) {
    const planned = work.filter((i) => i.taskId === task.id).reduce((sum, i) => sum + minutes(i), 0);
    const needed = Math.max(0, (task.estimatedMinutes ?? 0) - task.loggedMinutes);
    const explained = result.issues.some((i) => i.taskId === task.id);
    expect(task.estimatedMinutes !== null && planned === needed ? true : explained).toBe(true);
  }

  // Closed tasks are never planned.
  for (const task of input.tasks.filter((t) => t.status === 'done' || t.status === 'cancelled')) {
    expect(work.some((i) => i.taskId === task.id)).toBe(false);
  }
}

describe('scheduler invariants', () => {
  it('holds every hard rule for random inputs', () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const input = buildInput(s);
        checkPlan(s, input, schedule(input));
      }),
      { numRuns: 300 },
    );
  }, 120_000);

  it('still holds every rule when replanning with the previous plan kept', () => {
    fc.assert(
      fc.property(scenarioArb, fc.integer({ min: 0, max: 600 }), (s, laterMinutes) => {
        const first = buildInput(s);
        const now = first.now + laterMinutes * 60000;
        const firstWork = schedule(first).items.filter((i) => i.kind === 'work');
        // Items under way stay; items already over count toward their day's limit.
        const kept = firstWork.filter((i) => i.end > now).map((i) => ({ ...i, locked: false }));
        const usedMinutes: Record<string, number> = {};
        for (const i of firstWork.filter((w) => w.end <= now)) {
          const day = localDateOf(s.zone.tz, i.start);
          usedMinutes[day] = (usedMinutes[day] ?? 0) + minutes(i);
        }
        const second = { ...first, now, fixed: kept, usedMinutes };
        checkPlan(s, second, schedule(second));
      }),
      { numRuns: 200 },
    );
  }, 120_000);

  it('never plans more work per day when tasks are missed (no automatic overtime)', () => {
    fc.assert(
      fc.property(scenarioArb, fc.integer({ min: 1, max: 5 }), (s, extraTasks) => {
        const busier = buildInput({
          ...s,
          tasks: [
            ...s.tasks,
            ...Array.from({ length: extraTasks }, () => ({
              estimate: 600,
              logged: 0,
              priority: 5,
              dueDay: 0,
              splittable: true,
              minChunk: null,
              deps: [],
              status: 'todo' as const,
            })),
          ],
        });
        const TZ = s.zone.tz;
        const perDay = new Map<string, number>();
        for (const item of schedule(busier).items.filter((i) => i.kind === 'work')) {
          const day = localDateOf(TZ, item.start);
          perDay.set(day, (perDay.get(day) ?? 0) + minutes(item));
        }
        for (const total of perDay.values()) expect(total).toBeLessThanOrEqual(s.maxDaily);
      }),
      { numRuns: 100 },
    );
  }, 120_000);
});
