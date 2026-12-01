// Behavior learning (AI_ENGINE_SPEC.md §7). Simple, explainable statistics: how much longer or
// shorter tasks take than estimated, per category. No model, no hidden data.

export const LEARNING_WINDOW = 20;

export type Observation = { category: string | null; estimated_minutes: number; actual_minutes: number };

export type EstimateFactor = {
  category: string | null;
  factor: number;
  sample_count: number;
  confidence: 'low' | 'medium' | 'high';
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

export function confidenceFor(sampleCount: number): EstimateFactor['confidence'] {
  if (sampleCount >= 15) return 'high';
  if (sampleCount >= 5) return 'medium';
  return 'low';
}

// Median of actual / estimated over the most recent observations (newest first in `observations`).
// A median ignores the odd task that went wildly over or under.
export function estimateFactor(category: string | null, observations: Observation[]): EstimateFactor | null {
  const recent = observations.slice(0, LEARNING_WINDOW);
  if (recent.length === 0) return null;
  const factor = median(recent.map((o) => o.actual_minutes / o.estimated_minutes));
  return {
    category,
    factor: Math.round(factor * 100) / 100,
    sample_count: recent.length,
    confidence: confidenceFor(recent.length),
  };
}

// A suggestion only, never applied automatically (LEARN-007). Rounded to 5 minutes.
export function suggestedEstimate(estimatedMinutes: number, factor: EstimateFactor): number {
  return Math.max(5, Math.round((estimatedMinutes * factor.factor) / 5) * 5);
}
