import type { Weekday } from '@goalflow/domain';
import { addDays, localToUtc, parseTime, weekdayOf } from './time.ts';

export type Interval = { start: number; end: number };

export type AvailabilityRule = {
  kind: 'work_window' | 'commitment' | 'protected_rest';
  weekdays: Weekday[];
  start_time: string;
  end_time: string;
  valid_from?: string | null;
  valid_to?: string | null;
};

export type AvailabilityException = {
  on_date: string;
  kind: 'day_off' | 'extra_window' | 'block';
  start_time?: string | null;
  end_time?: string | null;
};

// Removes `cut` from every interval in `list`. Returns a new sorted list.
export function subtract(list: Interval[], cut: Interval): Interval[] {
  const result: Interval[] = [];
  for (const iv of list) {
    if (cut.end <= iv.start || cut.start >= iv.end) {
      result.push(iv);
      continue;
    }
    if (cut.start > iv.start) result.push({ start: iv.start, end: cut.start });
    if (cut.end < iv.end) result.push({ start: cut.end, end: iv.end });
  }
  return result;
}

function merge(list: Interval[]): Interval[] {
  const sorted = [...list].sort((a, b) => a.start - b.start);
  const result: Interval[] = [];
  for (const iv of sorted) {
    const last = result[result.length - 1];
    if (last && iv.start <= last.end) last.end = Math.max(last.end, iv.end);
    else result.push({ ...iv });
  }
  return result;
}

function ruleAppliesOn(rule: AvailabilityRule, date: string): boolean {
  if (!rule.weekdays.includes(weekdayOf(date))) return false;
  if (rule.valid_from && date < rule.valid_from) return false;
  if (rule.valid_to && date > rule.valid_to) return false;
  return true;
}

type SpanKind = 'free' | 'blocked';

// The instants from `start` to `endMinute` on a local date. On the day clocks go back, a time can
// happen twice: free time takes the narrower span and blocked time the wider one, so the rules
// always err on the safe side.
function span(timeZone: string, date: string, start: number, endMinute: number, kind: SpanKind): Interval {
  return {
    start: localToUtc(timeZone, date, start, kind === 'free' ? 'later' : 'earlier'),
    end: localToUtc(timeZone, date, endMinute, kind === 'free' ? 'earlier' : 'later'),
  };
}

// The instants a rule covers on `date`. A rule that crosses midnight (end before start) runs
// from start on `date` until end on the next day; the part belonging to the previous day's rule
// is added by looking at `date - 1`.
function ruleIntervals(timeZone: string, rule: AvailabilityRule, date: string): Interval[] {
  const start = parseTime(rule.start_time);
  const end = parseTime(rule.end_time);
  const result: Interval[] = [];

  if (ruleAppliesOn(rule, date)) {
    const endMinute = end > start ? end : 1440 + end;
    result.push(span(timeZone, date, start, endMinute, rule.kind === 'work_window' ? 'free' : 'blocked'));
  }
  return result;
}

function rulesOfKind(timeZone: string, rules: AvailabilityRule[], kinds: string[], date: string): Interval[] {
  const result: Interval[] = [];
  for (const rule of rules) {
    if (!kinds.includes(rule.kind)) continue;
    result.push(...ruleIntervals(timeZone, rule, date), ...ruleIntervals(timeZone, rule, addDays(date, -1)));
  }
  return result;
}

export type DayInput = {
  timeZone: string;
  rules: AvailabilityRule[];
  exceptions: AvailabilityException[];
  wakeTime?: string | null;
  sleepTime?: string | null;
};

// Free time on one local date: work windows (plus extra windows) minus commitments, protected
// rest, blocks, and sleep. Clipped to the date itself.
export function freeTimeOn(input: DayInput, date: string): Interval[] {
  const { timeZone } = input;
  const dayStart = localToUtc(timeZone, date, 0);
  const dayEnd = localToUtc(timeZone, date, 1440);
  const exceptions = input.exceptions.filter((e) => e.on_date === date);
  // Exceptions from the day before matter too: a block from 22:00 to 03:00 also covers this morning.
  const nearby = input.exceptions.filter((e) => e.on_date === date || e.on_date === addDays(date, -1));

  if (exceptions.some((e) => e.kind === 'day_off')) return [];

  let free = rulesOfKind(timeZone, input.rules, ['work_window'], date);
  for (const e of nearby) {
    if (e.kind === 'extra_window' && e.start_time && e.end_time) {
      free.push(exceptionInterval(timeZone, e.on_date, e.start_time, e.end_time, 'free'));
    }
  }
  free = merge(free)
    .map((iv) => ({ start: Math.max(iv.start, dayStart), end: Math.min(iv.end, dayEnd) }))
    .filter((iv) => iv.end > iv.start);

  const blocked = rulesOfKind(timeZone, input.rules, ['commitment', 'protected_rest'], date);
  for (const e of nearby) {
    if (e.kind === 'block' && e.start_time && e.end_time) {
      blocked.push(exceptionInterval(timeZone, e.on_date, e.start_time, e.end_time, 'blocked'));
    }
  }
  if (input.sleepTime && input.wakeTime) {
    blocked.push(...sleepIntervals(timeZone, date, input.sleepTime, input.wakeTime));
  }

  for (const cut of blocked) free = subtract(free, cut);
  return free;
}

function exceptionInterval(
  timeZone: string,
  date: string,
  startTime: string,
  endTime: string,
  kind: SpanKind,
): Interval {
  const start = parseTime(startTime);
  const end = parseTime(endTime);
  const endMinute = end > start ? end : 1440 + end;
  return span(timeZone, date, start, endMinute, kind);
}

// Sleep from sleepTime to wakeTime, for the night before `date` and the night after it.
function sleepIntervals(timeZone: string, date: string, sleepTime: string, wakeTime: string): Interval[] {
  const sleep = parseTime(sleepTime);
  const wake = parseTime(wakeTime);
  const result: Interval[] = [];
  for (const night of [addDays(date, -1), date]) {
    const wakeMinute = wake > sleep ? wake : 1440 + wake;
    result.push(span(timeZone, night, sleep, wakeMinute, 'blocked'));
  }
  return result;
}
