import { describe, expect, it } from 'vitest';
import {
  availabilityRuleErrors,
  exceptionRuleErrors,
  isValidTimeZone,
  maskToWeekdays,
  profileRuleErrors,
  weekdaysToMask,
} from '../src/index.ts';

describe('weekday bitmask', () => {
  it('converts both ways', () => {
    expect(weekdaysToMask(['mon', 'wed', 'sun'])).toBe(1 + 4 + 64);
    expect(maskToWeekdays(1 + 4 + 64)).toEqual(['mon', 'wed', 'sun']);
    expect(maskToWeekdays(weekdaysToMask(['fri', 'tue']))).toEqual(['tue', 'fri']);
  });
});

describe('isValidTimeZone', () => {
  it('accepts IANA names', () => {
    expect(isValidTimeZone('Asia/Bangkok')).toBe(true);
    expect(isValidTimeZone('America/Argentina/Buenos_Aires')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
  });

  it('refuses offsets and made-up names', () => {
    expect(isValidTimeZone('+07:00')).toBe(false);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });
});

describe('profileRuleErrors', () => {
  const base = { timezone: 'Asia/Bangkok', max_daily_work_minutes: 360, focus_block_minutes: 50 };

  it('accepts a normal profile', () => {
    expect(profileRuleErrors(base)).toEqual([]);
  });

  it('refuses a focus block longer than the daily limit', () => {
    expect(profileRuleErrors({ ...base, max_daily_work_minutes: 30 })[0]?.path).toBe('focus_block_minutes');
  });

  it('refuses equal wake and sleep times', () => {
    expect(profileRuleErrors({ ...base, wake_time: '07:00', sleep_time: '07:00' })[0]?.path).toBe(
      'sleep_time',
    );
  });
});

describe('availabilityRuleErrors', () => {
  it('accepts a window that crosses midnight', () => {
    expect(availabilityRuleErrors({ weekdays: ['fri'], start_time: '22:00', end_time: '02:00' })).toEqual([]);
  });

  it('refuses no days, zero length, and reversed validity', () => {
    const paths = availabilityRuleErrors({
      weekdays: [],
      start_time: '09:00',
      end_time: '09:00',
      valid_from: '2026-12-01',
      valid_to: '2026-11-01',
    }).map((e) => e.path);
    expect(paths).toEqual(['weekdays', 'end_time', 'valid_to']);
  });
});

describe('exceptionRuleErrors', () => {
  it('accepts a day off without times', () => {
    expect(exceptionRuleErrors({ kind: 'day_off' })).toEqual([]);
  });

  it('refuses a day off with times', () => {
    expect(exceptionRuleErrors({ kind: 'day_off', start_time: '09:00', end_time: '10:00' })).toHaveLength(1);
  });

  it('requires times for blocks and extra windows', () => {
    expect(exceptionRuleErrors({ kind: 'block' }).map((e) => e.path)).toEqual(['start_time', 'end_time']);
  });
});
