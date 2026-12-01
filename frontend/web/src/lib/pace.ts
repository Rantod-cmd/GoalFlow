import { suggestedEstimate, type EstimateFactor } from '@goalflow/domain';
import { useEffect, useState } from 'react';
import { api } from './api.ts';

export type Pace = EstimateFactor;

// The user's learned pace (actual time / estimate), loaded once. null while loading, when learning
// is off, when there is no data yet, or when the request fails: the suggestion is optional.
export function usePace(): Pace | null {
  const [pace, setPace] = useState<Pace | null>(null);

  useEffect(() => {
    let active = true;
    // The factor does not depend on the minutes; any valid value returns it.
    api
      .get<{ factor: Pace | null }>('/v1/learning/suggestion?estimated_minutes=60')
      .then((answer) => {
        if (active) setPace(answer.factor);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return pace;
}

// The estimate adjusted to the user's pace, or null when there is nothing different to suggest.
export function paceEstimate(minutes: number, pace: Pace | null): number | null {
  if (!pace || !(minutes > 0)) return null;
  const suggested = suggestedEstimate(minutes, pace);
  return suggested === minutes ? null : suggested;
}
