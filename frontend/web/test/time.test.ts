import { describe, expect, it } from 'vitest';
import { formatCountdown, formatMinutes, zonedInstant } from '../src/lib/time.ts';

describe('formatting', () => {
  it('formats minutes and countdowns', () => {
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(150)).toBe('2 h 30');
    expect(formatMinutes(240)).toBe('4 h');
    expect(formatCountdown(50 * 60_000)).toBe('50:00');
    expect(formatCountdown(61_500)).toBe('01:02');
    expect(formatCountdown(-5000)).toBe('00:00');
  });
});

describe('zonedInstant', () => {
  it('turns a wall-clock time in the profile time zone into an instant', () => {
    expect(zonedInstant('2026-12-15', '23:59', 'Asia/Bangkok')).toBe('2026-12-15T16:59:00.000Z');
    expect(zonedInstant('2026-12-15', '23:59', 'America/New_York')).toBe('2026-12-16T04:59:00.000Z');
    expect(zonedInstant('2026-07-01', '23:59', 'America/New_York')).toBe('2026-07-02T03:59:00.000Z');
    expect(zonedInstant('2026-12-15', '23:59', 'UTC')).toBe('2026-12-15T23:59:00.000Z');
  });
});
