import { WEEKDAYS, type Weekday } from '@goalflow/domain';

export const MINUTE = 60_000;

// Offset of `timeZone` from UTC at `instant`, in minutes (Bangkok = +420).
export function tzOffsetMinutes(timeZone: string, instant: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - instant.getTime()) / MINUTE);
}

// The instant of a local wall-clock time. minuteOfDay may be 1440 (midnight at the end of the day).
// Daylight-saving days: a time that happens twice (clocks go back) gives the earlier or the later
// instant, as asked (callers pick whichever keeps their rule on the safe side); a time that does
// not exist (clocks go forward) gives the moment of the jump.
export function localToUtc(
  timeZone: string,
  date: string,
  minuteOfDay: number,
  prefer: 'earlier' | 'later' = 'earlier',
): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const wallClockAsUtc = Date.UTC(y, m - 1, d, 0, minuteOfDay);
  const halfDay = 12 * 60 * MINUTE;
  const offsets = new Set(
    [wallClockAsUtc - halfDay, wallClockAsUtc, wallClockAsUtc + halfDay].map((t) =>
      tzOffsetMinutes(timeZone, new Date(t)),
    ),
  );
  const candidates = [...offsets].map((offset) => wallClockAsUtc - offset * MINUTE);
  const exact = candidates.filter(
    (c) => c + tzOffsetMinutes(timeZone, new Date(c)) * MINUTE === wallClockAsUtc,
  );
  if (exact.length > 0) return prefer === 'earlier' ? Math.min(...exact) : Math.max(...exact);
  return transitionBetween(timeZone, Math.min(...candidates), Math.max(...candidates));
}

// The first minute in [from, to] that already uses the offset in force at `to` (the clock jump).
function transitionBetween(timeZone: string, from: number, to: number): number {
  const target = tzOffsetMinutes(timeZone, new Date(to));
  let low = from;
  let high = to;
  while (high - low > MINUTE) {
    const mid = low + Math.floor((high - low) / 2 / MINUTE) * MINUTE;
    if (tzOffsetMinutes(timeZone, new Date(mid)) === target) high = mid;
    else low = mid;
  }
  return high;
}

// The user's calendar date (YYYY-MM-DD) for an instant.
export function localDateOf(timeZone: string, instant: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(instant));
}

// Minutes since local midnight for an instant.
export function localMinuteOf(timeZone: string, instant: number): number {
  const offset = tzOffsetMinutes(timeZone, new Date(instant));
  const localMs = instant + offset * MINUTE;
  return Math.floor((((localMs / MINUTE) % 1440) + 1440) % 1440);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function datesBetween(from: string, to: string): string[] {
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  return dates;
}

export function weekdayOf(date: string): Weekday {
  const jsDay = new Date(`${date}T00:00:00Z`).getUTCDay();
  return WEEKDAYS[(jsDay + 6) % 7] as Weekday;
}

export function parseTime(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

// Rounds an instant up to the next slot boundary on the user's local clock.
export function ceilToSlot(timeZone: string, instant: number, slotMinutes: number): number {
  const offset = tzOffsetMinutes(timeZone, new Date(instant)) * MINUTE;
  const slot = slotMinutes * MINUTE;
  return Math.ceil((instant + offset) / slot) * slot - offset;
}
