import { describe, expect, it } from 'vitest';
import { confidenceFor, estimateFactor, suggestedEstimate } from '../src/index.ts';

const obs = (estimated: number, actual: number) => ({
  category: 'writing',
  estimated_minutes: estimated,
  actual_minutes: actual,
});

describe('estimateFactor', () => {
  it('is the median ratio of actual to estimated time', () => {
    const factor = estimateFactor('writing', [obs(60, 90), obs(30, 30), obs(60, 120)]);
    expect(factor).toEqual({ category: 'writing', factor: 1.5, sample_count: 3, confidence: 'low' });
  });

  it('ignores one extreme task thanks to the median', () => {
    const factor = estimateFactor('writing', [obs(60, 60), obs(60, 66), obs(60, 600)]);
    expect(factor?.factor).toBe(1.1);
  });

  it('uses only the 20 most recent observations', () => {
    const recent = Array.from({ length: 20 }, () => obs(60, 60));
    const old = Array.from({ length: 30 }, () => obs(60, 180));
    expect(estimateFactor('writing', [...recent, ...old])).toMatchObject({
      factor: 1,
      sample_count: 20,
      confidence: 'high',
    });
  });

  it('returns null without observations', () => {
    expect(estimateFactor(null, [])).toBeNull();
  });
});

describe('confidence and suggestions', () => {
  it('grows with sample count', () => {
    expect([confidenceFor(4), confidenceFor(5), confidenceFor(15)]).toEqual(['low', 'medium', 'high']);
  });

  it('rounds suggestions to 5 minutes and never below 5', () => {
    const factor = { category: null, factor: 1.3, sample_count: 10, confidence: 'medium' as const };
    expect(suggestedEstimate(60, factor)).toBe(80);
    expect(suggestedEstimate(2, { ...factor, factor: 0.5 })).toBe(5);
  });
});
