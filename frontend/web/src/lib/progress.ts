// "3 / 8 tasks", "120 / 600 minutes", "2 / 3 this period".
export function progressText(progress: {
  method: string;
  done: number;
  target: number | null;
  unit: string;
}): string {
  if (progress.target === null) return `${progress.done} ${progress.unit}`;
  const suffix = progress.method === 'frequency' ? 'this period' : progress.unit;
  return `${progress.done} / ${progress.target} ${suffix}`;
}
