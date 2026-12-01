import { describe, expect, it } from 'vitest';
import { localDateIn, minutesBetween, periodRange, progressPercent } from '../src/index.ts';

describe('periodRange', () => {
  it('returns the day itself', () => {
    expect(periodRange('day', '2026-11-22')).toEqual({ from: '2026-11-22', to: '2026-11-22' });
  });

  it('returns Monday to Sunday for a week', () => {
    expect(periodRange('week', '2026-11-22')).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(periodRange('week', '2026-11-23')).toEqual({ from: '2026-11-23', to: '2026-11-29' });
  });

  it('handles weeks that cross a year', () => {
    expect(periodRange('week', '2027-01-01')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
  });

  it('returns the whole month, including February in a leap year', () => {
    expect(periodRange('month', '2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
});

describe('localDateIn', () => {
  it("uses the profile time zone, not the server's", () => {
    const instant = new Date('2026-11-22T18:30:00Z');
    expect(localDateIn('Asia/Bangkok', instant)).toBe('2026-11-23');
    expect(localDateIn('America/New_York', instant)).toBe('2026-11-22');
  });
});

describe('minutesBetween', () => {
  it('rounds to whole minutes and never goes negative', () => {
    expect(minutesBetween(new Date('2026-01-01T10:00:00Z'), new Date('2026-01-01T10:50:29Z'))).toBe(50);
    expect(minutesBetween(new Date('2026-01-01T10:00:00Z'), new Date('2026-01-01T09:00:00Z'))).toBe(0);
  });
});

describe('progressPercent', () => {
  it('caps at 100 and needs a target', () => {
    expect(progressPercent(2, 4)).toBe(50);
    expect(progressPercent(5, 4)).toBe(100);
    expect(progressPercent(3, null)).toBeNull();
  });
});
