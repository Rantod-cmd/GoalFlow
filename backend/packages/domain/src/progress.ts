// Progress entries can only be added by hand for these methods. Task and milestone progress
// comes from completing tasks and milestones, so there is nothing separate to record.
export const MANUAL_PROGRESS_METHODS = ['time', 'frequency'] as const;

export const TIME_ENTRY_METHODS = ['timer', 'manual'] as const;
export type TimeEntryMethod = (typeof TIME_ENTRY_METHODS)[number];

export type DateRange = { from: string; to: string };

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// The calendar period that contains `localDate` (YYYY-MM-DD). Weeks start on Monday.
export function periodRange(period: 'day' | 'week' | 'month', localDate: string): DateRange {
  const date = new Date(`${localDate}T00:00:00Z`);

  if (period === 'day') return { from: localDate, to: localDate };

  if (period === 'week') {
    const daysSinceMonday = (date.getUTCDay() + 6) % 7;
    const monday = new Date(date);
    monday.setUTCDate(date.getUTCDate() - daysSinceMonday);
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    return { from: toIsoDate(monday), to: toIsoDate(sunday) };
  }

  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  return { from: toIsoDate(first), to: toIsoDate(last) };
}

// The user's calendar date for an instant, in their profile time zone.
export function localDateIn(timeZone: string, instant: Date): string {
  // The en-CA locale formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

// Whole minutes between two instants, rounded to the nearest minute.
export function minutesBetween(start: Date, end: Date): number {
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
}

export type ProgressSummary = {
  method: string;
  done: number;
  target: number | null;
  unit: 'tasks' | 'milestones' | 'minutes' | 'times';
  percent: number | null;
  period: DateRange | null;
};

// Percent of target reached, capped at 100. Null when there is no target to compare with.
export function progressPercent(done: number, target: number | null): number | null {
  if (!target || target <= 0) return null;
  return Math.min(100, Math.round((done / target) * 100));
}
