import type { FieldError } from './rules.ts';

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const AVAILABILITY_KINDS = ['work_window', 'commitment', 'protected_rest'] as const;
export type AvailabilityKind = (typeof AVAILABILITY_KINDS)[number];

export const EXCEPTION_KINDS = ['day_off', 'extra_window', 'block'] as const;
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];

export const SLOT_SIZES = [5, 10, 15, 30] as const;

// Weekdays are stored as a bitmask in the database: mon = 1, tue = 2, wed = 4 ... sun = 64.
export function weekdaysToMask(days: readonly Weekday[]): number {
  return days.reduce((mask, day) => mask | (1 << WEEKDAYS.indexOf(day)), 0);
}

export function maskToWeekdays(mask: number): Weekday[] {
  return WEEKDAYS.filter((_day, i) => (mask & (1 << i)) !== 0);
}

// True for IANA names such as "Asia/Bangkok" or "UTC". Offsets like "+07:00" are refused,
// because they ignore daylight saving changes.
export function isValidTimeZone(name: string): boolean {
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(name)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

type ProfileRuleInput = {
  timezone: string;
  max_daily_work_minutes: number;
  focus_block_minutes: number;
  wake_time?: string | null;
  sleep_time?: string | null;
};

export function profileRuleErrors(profile: ProfileRuleInput): FieldError[] {
  const errors: FieldError[] = [];

  if (!isValidTimeZone(profile.timezone)) {
    errors.push({ path: 'timezone', message: 'Use an IANA time zone name, for example Asia/Bangkok' });
  }
  if (profile.focus_block_minutes > profile.max_daily_work_minutes) {
    errors.push({ path: 'focus_block_minutes', message: 'Must not be longer than max_daily_work_minutes' });
  }
  if (profile.wake_time && profile.sleep_time && profile.wake_time === profile.sleep_time) {
    errors.push({ path: 'sleep_time', message: 'Must differ from wake_time' });
  }

  return errors;
}

type RuleInput = {
  weekdays: readonly string[];
  start_time: string;
  end_time: string;
  valid_from?: string | null;
  valid_to?: string | null;
};

// A window may cross midnight (end before start, e.g. 22:00–02:00), but cannot be zero length.
export function availabilityRuleErrors(rule: RuleInput): FieldError[] {
  const errors: FieldError[] = [];

  if (rule.weekdays.length === 0) {
    errors.push({ path: 'weekdays', message: 'Pick at least one day' });
  }
  if (rule.start_time === rule.end_time) {
    errors.push({ path: 'end_time', message: 'Must differ from start_time' });
  }
  if (rule.valid_from && rule.valid_to && rule.valid_to < rule.valid_from) {
    errors.push({ path: 'valid_to', message: 'Must be on or after valid_from' });
  }

  return errors;
}

type ExceptionInput = {
  kind: string;
  start_time?: string | null;
  end_time?: string | null;
};

// A day off covers the whole day. Other exceptions need a time range.
export function exceptionRuleErrors(exception: ExceptionInput): FieldError[] {
  const errors: FieldError[] = [];

  if (exception.kind === 'day_off') {
    if (exception.start_time || exception.end_time) {
      errors.push({ path: 'start_time', message: 'A day off has no time range' });
    }
    return errors;
  }

  if (!exception.start_time) errors.push({ path: 'start_time', message: 'Required for this kind' });
  if (!exception.end_time) errors.push({ path: 'end_time', message: 'Required for this kind' });
  if (exception.start_time && exception.end_time && exception.start_time === exception.end_time) {
    errors.push({ path: 'end_time', message: 'Must differ from start_time' });
  }

  return errors;
}
