import { describe, expect, it } from 'vitest';
import { formatCountdown, formatMinutes } from '../src/lib/time.ts';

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
