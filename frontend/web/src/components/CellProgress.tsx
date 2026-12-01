// Progress as a rounded bar. The colour follows the goal's tone when one is given.
export function CellProgress({
  percent,
  label,
  tone,
}: {
  percent: number | null;
  label: string;
  tone?: string;
}) {
  const value = Math.max(0, Math.min(100, percent ?? 0));
  return (
    <span
      className={`progress${tone ? ` tone-${tone}` : ''}`}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-label={label}
    >
      <span className="progress-fill" style={{ width: `${value}%` }} />
    </span>
  );
}
