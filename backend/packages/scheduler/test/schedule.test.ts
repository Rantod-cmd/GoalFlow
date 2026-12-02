import { describe, expect, it } from 'vitest';
import {
  localToUtc,
  schedule,
  tzOffsetMinutes,
  type SchedulerInput,
  type SchedulerTask,
} from '../src/index.ts';

const TZ = 'Asia/Bangkok';
const at = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return localToUtc(TZ, date, h * 60 + m);
};
const hhmm = (instant: number) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(instant));

function task(id: string, fields: Partial<SchedulerTask> = {}): SchedulerTask {
  return {
    id,
    status: 'todo',
    priority: 3,
    estimatedMinutes: 50,
    loggedMinutes: 0,
    dueAt: null,
    earliestStartAt: null,
    dependsOn: [],
    splittable: true,
    minChunkMinutes: null,
    createdAt: 0,
    ...fields,
  };
}

// Monday 2026-11-30, workdays 09:00–17:00, 50-minute focus, 10-minute break, 4 h per day.
function input(overrides: Partial<SchedulerInput> = {}): SchedulerInput {
  return {
    timeZone: TZ,
    rangeStart: '2026-11-30',
    rangeEnd: '2026-12-06',
    now: at('2026-11-30', '08:00'),
    profile: { maxDailyWorkMinutes: 240, focusBlockMinutes: 50, breakMinutes: 10, slotMinutes: 15 },
    rules: [
      {
        kind: 'work_window',
        weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
        start_time: '09:00',
        end_time: '17:00',
      },
    ],
    exceptions: [],
    tasks: [],
    fixed: [],
    ...overrides,
  };
}

const work = (r: ReturnType<typeof schedule>) => r.items.filter((i) => i.kind === 'work');

describe('time zone helpers', () => {
  it('converts local time to UTC, including a daylight-saving day', () => {
    expect(new Date(localToUtc('Asia/Bangkok', '2026-11-30', 9 * 60)).toISOString()).toBe(
      '2026-11-30T02:00:00.000Z',
    );
    // London moves to summer time on 2027-03-28 at 01:00 UTC.
    expect(new Date(localToUtc('Europe/London', '2027-03-28', 9 * 60)).toISOString()).toBe(
      '2027-03-28T08:00:00.000Z',
    );
    expect(tzOffsetMinutes('Europe/London', new Date('2027-03-27T12:00:00Z'))).toBe(0);
  });

  // Review finding: on the spring-forward day 02:30 does not exist in New York (clocks jump
  // 02:00 -> 03:00). It must map to 03:00 EDT, never to 01:30 EST.
  it('maps a time skipped by daylight saving to the moment after the jump', () => {
    expect(new Date(localToUtc('America/New_York', '2027-03-14', 150)).toISOString()).toBe(
      '2027-03-14T07:00:00.000Z',
    );
    expect(new Date(localToUtc('Europe/London', '2027-03-28', 90)).toISOString()).toBe(
      '2027-03-28T01:00:00.000Z',
    );
  });

  it('maps a time that happens twice (clocks go back) to the first one', () => {
    // 01:30 happens twice in New York on 2027-11-07; the first is still EDT (UTC-4).
    expect(new Date(localToUtc('America/New_York', '2027-11-07', 90)).toISOString()).toBe(
      '2027-11-07T05:30:00.000Z',
    );
  });
});

describe('schedule', () => {
  it('places a task at the start of the first work window', () => {
    const result = schedule(input({ tasks: [task('a')] }));
    expect(work(result).map((i) => [hhmm(i.start), hhmm(i.end)])).toEqual([['09:00', '09:50']]);
    expect(result.issues).toEqual([]);
  });

  it('splits long tasks into focus blocks with breaks between them', () => {
    const result = schedule(input({ tasks: [task('a', { estimatedMinutes: 120 })] }));
    expect(result.items.map((i) => `${i.kind} ${hhmm(i.start)}-${hhmm(i.end)}`)).toEqual([
      'work 09:00-09:50',
      'break 09:50-10:00',
      'work 10:00-10:50',
      'break 10:50-11:00',
      'work 11:00-11:20',
    ]);
  });

  it('still plans a task whose minimum chunk is longer than a focus block', () => {
    const result = schedule(input({ tasks: [task('a', { estimatedMinutes: 120, minChunkMinutes: 60 })] }));
    const minutes = work(result).reduce((sum, i) => sum + (i.end - i.start) / 60000, 0);
    expect(minutes).toBe(120);
    expect(result.issues).toEqual([]);
  });

  it('never exceeds the daily limit; the rest moves to the next day', () => {
    const result = schedule(input({ tasks: [task('a', { estimatedMinutes: 300 })] }));
    const monday = work(result).filter((i) => i.start < at('2026-12-01', '00:00'));
    const mondayMinutes = monday.reduce((sum, i) => sum + (i.end - i.start) / 60000, 0);
    expect(mondayMinutes).toBe(240);
    expect(work(result).some((i) => i.start >= at('2026-12-01', '09:00'))).toBe(true);
  });

  it('never plans over busy time from a calendar, and keeps breaks around it', () => {
    const meeting = { start: at('2026-11-30', '09:30'), end: at('2026-11-30', '11:00') };
    const result = schedule(
      input({ rangeEnd: '2026-11-30', busy: [meeting], tasks: [task('a', { estimatedMinutes: 100 })] }),
    );
    const blocks = work(result);
    expect(blocks.every((b) => b.end <= meeting.start || b.start >= meeting.end)).toBe(true);
    expect(blocks.map((i) => [hhmm(i.start), hhmm(i.end)])).toEqual([
      ['09:00', '09:30'],
      ['11:00', '11:50'],
      ['12:00', '12:20'],
    ]);
  });

  it('reports what cannot fit instead of adding hours', () => {
    const result = schedule(input({ rangeEnd: '2026-11-30', tasks: [task('a', { estimatedMinutes: 600 })] }));
    expect(result.issues).toContainEqual({
      taskId: 'a',
      code: 'no_capacity',
      detail: { remaining_minutes: 360 },
    });
  });

  it('puts earlier deadlines first, then higher priority', () => {
    const result = schedule(
      input({
        tasks: [
          task('low', { priority: 1 }),
          task('high', { priority: 5 }),
          task('due', { dueAt: at('2026-12-02', '17:00') }),
        ],
      }),
    );
    expect(result.trace.map((t) => t.taskId)).toEqual(['due', 'high', 'low']);
  });

  it('starts a task only after its prerequisites finish', () => {
    const result = schedule(
      input({ tasks: [task('b', { dependsOn: ['a'], priority: 5 }), task('a', { priority: 1 })] }),
    );
    const a = work(result).find((i) => i.taskId === 'a');
    const b = work(result).find((i) => i.taskId === 'b');
    expect(b!.start).toBeGreaterThanOrEqual(a!.end);
  });

  it('blocks dependents of a task that cannot be planned', () => {
    const result = schedule(
      input({ tasks: [task('a', { estimatedMinutes: null }), task('b', { dependsOn: ['a'] })] }),
    );
    expect(result.issues.map((i) => [i.taskId, i.code])).toEqual([
      ['a', 'missing_estimate'],
      ['b', 'dependency_blocked'],
    ]);
  });

  it('ignores prerequisites that are already done', () => {
    const result = schedule(
      input({ tasks: [task('a', { status: 'done' }), task('b', { dependsOn: ['a'] })] }),
    );
    expect(work(result).map((i) => i.taskId)).toEqual(['b']);
  });

  it('keeps commitments, protected rest, sleep, blocks, and days off free', () => {
    const result = schedule(
      input({
        rangeEnd: '2026-12-01',
        rules: [
          { kind: 'work_window', weekdays: ['mon', 'tue'], start_time: '06:00', end_time: '23:00' },
          { kind: 'commitment', weekdays: ['mon'], start_time: '09:00', end_time: '12:00' },
          { kind: 'protected_rest', weekdays: ['mon'], start_time: '12:00', end_time: '13:00' },
        ],
        exceptions: [{ on_date: '2026-12-01', kind: 'day_off' }],
        profile: {
          maxDailyWorkMinutes: 240,
          focusBlockMinutes: 50,
          breakMinutes: 10,
          slotMinutes: 15,
          wakeTime: '08:00',
          sleepTime: '22:00',
        },
        tasks: [task('a', { estimatedMinutes: 60 })],
      }),
    );
    expect(work(result).map((i) => [hhmm(i.start), hhmm(i.end)])).toEqual([
      ['08:00', '08:50'],
      ['13:00', '13:10'],
    ]);
  });

  it('never plans in the past', () => {
    const result = schedule(input({ now: at('2026-11-30', '10:07'), tasks: [task('a')] }));
    expect(hhmm(work(result)[0]!.start)).toBe('10:15');
  });

  it('subtracts time already logged', () => {
    const result = schedule(input({ tasks: [task('a', { estimatedMinutes: 60, loggedMinutes: 45 })] }));
    expect(work(result).map((i) => (i.end - i.start) / 60000)).toEqual([15]);
  });

  it('refuses a task that cannot be split and is longer than a focus block', () => {
    const result = schedule(input({ tasks: [task('a', { estimatedMinutes: 90, splittable: false })] }));
    expect(result.issues[0]?.code).toBe('too_long_for_focus_block');
  });

  it('flags a deadline that the plan misses', () => {
    const result = schedule(
      input({ tasks: [task('a', { estimatedMinutes: 300, dueAt: at('2026-11-30', '12:00') })] }),
    );
    expect(result.issues.map((i) => i.code)).toContain('deadline_at_risk');
  });

  it('keeps fixed items and plans around them; drops kept items that no longer fit', () => {
    const result = schedule(
      input({
        tasks: [task('a'), task('b')],
        fixed: [
          {
            taskId: 'a',
            kind: 'work',
            start: at('2026-11-30', '09:00'),
            end: at('2026-11-30', '09:50'),
            locked: false,
          },
          {
            taskId: 'x',
            kind: 'work',
            start: at('2026-11-30', '18:00'),
            end: at('2026-11-30', '18:30'),
            locked: false,
          },
        ],
      }),
    );
    expect(work(result).map((i) => [i.taskId, hhmm(i.start)])).toEqual([
      ['a', '09:00'],
      ['b', '10:00'],
    ]);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ taskId: 'x', code: 'fixed_item_dropped' }),
    );
  });

  // Review finding: a block crossing midnight must also block the next morning, even when the
  // block belongs to the day before the plan starts.
  it('respects a block from the previous evening that runs past midnight', () => {
    const result = schedule(
      input({
        rangeStart: '2026-12-01',
        rangeEnd: '2026-12-01',
        now: at('2026-11-30', '12:00'),
        rules: [{ kind: 'work_window', weekdays: ['tue'], start_time: '00:00', end_time: '04:00' }],
        exceptions: [{ on_date: '2026-11-30', kind: 'block', start_time: '22:00', end_time: '03:00' }],
        tasks: [task('a')],
      }),
    );
    expect(work(result).map((i) => hhmm(i.start))).toEqual(['03:00']);
  });

  // Review finding: kept items must still come after their prerequisites.
  it('drops a kept item that would run before the rest of its prerequisite', () => {
    const result = schedule(
      input({
        tasks: [task('a', { estimatedMinutes: 120 }), task('b', { dependsOn: ['a'], estimatedMinutes: 60 })],
        fixed: [
          {
            taskId: 'a',
            kind: 'work',
            start: at('2026-11-30', '09:00'),
            end: at('2026-11-30', '10:00'),
            locked: false,
          },
          {
            taskId: 'b',
            kind: 'work',
            start: at('2026-11-30', '10:15'),
            end: at('2026-11-30', '11:15'),
            locked: false,
          },
        ],
      }),
    );
    const aEnd = Math.max(
      ...work(result)
        .filter((i) => i.taskId === 'a')
        .map((i) => i.end),
    );
    const bStart = Math.min(
      ...work(result)
        .filter((i) => i.taskId === 'b')
        .map((i) => i.start),
    );
    expect(bStart).toBeGreaterThanOrEqual(aEnd);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ taskId: 'b', code: 'fixed_item_dropped' }),
    );
  });

  it('keeps a kept item whose prerequisite is fully planned before it', () => {
    const result = schedule(
      input({
        tasks: [task('a', { estimatedMinutes: 50 }), task('b', { dependsOn: ['a'], estimatedMinutes: 50 })],
        fixed: [
          {
            taskId: 'a',
            kind: 'work',
            start: at('2026-11-30', '09:00'),
            end: at('2026-11-30', '09:50'),
            locked: false,
          },
          {
            taskId: 'b',
            kind: 'work',
            start: at('2026-11-30', '10:00'),
            end: at('2026-11-30', '10:50'),
            locked: false,
          },
        ],
      }),
    );
    expect(result.issues).toEqual([]);
    expect(work(result).map((i) => hhmm(i.start))).toEqual(['09:00', '10:00']);
  });

  it('keeps an item already under way and drops a finished one', () => {
    const keptItem = (start: string, end: string) => ({
      taskId: 'a',
      kind: 'work' as const,
      start: at('2026-11-30', start),
      end: at('2026-11-30', end),
      locked: false,
    });
    const result = schedule(
      input({
        now: at('2026-11-30', '10:20'),
        tasks: [task('a', { estimatedMinutes: 100 })],
        fixed: [keptItem('09:00', '09:50'), keptItem('10:00', '10:50')],
      }),
    );
    expect(work(result).map((i) => [hhmm(i.start), hhmm(i.end)])).toEqual([
      ['10:00', '10:50'],
      ['11:00', '11:50'],
    ]);
    expect(result.issues.map((i) => i.code)).toEqual(['fixed_item_dropped']);
  });

  it('counts work planned earlier in the day toward the daily limit', () => {
    const result = schedule(
      input({
        now: at('2026-11-30', '13:00'),
        usedMinutes: { '2026-11-30': 200 },
        tasks: [task('a', { estimatedMinutes: 100 })],
      }),
    );
    expect(work(result).map((i) => [hhmm(i.start), hhmm(i.end)])).toEqual([
      ['13:00', '13:40'],
      ['09:00', '09:50'],
      ['10:00', '10:10'],
    ]);
  });

  it('gives the same result for the same input', () => {
    const tasks = [
      task('a', { estimatedMinutes: 200 }),
      task('b', { priority: 5 }),
      task('c', { dueAt: at('2026-12-01', '10:00') }),
    ];
    expect(schedule(input({ tasks }))).toEqual(schedule(input({ tasks })));
  });
});
