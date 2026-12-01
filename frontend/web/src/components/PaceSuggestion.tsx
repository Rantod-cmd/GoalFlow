import { paceEstimate, type Pace } from '../lib/pace.ts';
import { formatMinutes } from '../lib/time.ts';
import { strings } from '../strings.ts';

// A one-line estimate suggestion from behavior learning (L3). The user applies it; nothing changes
// on its own.
export function PaceSuggestion({
  minutes,
  pace,
  onUse,
}: {
  minutes: number;
  pace: Pace | null;
  onUse: (minutes: number) => void;
}) {
  const suggested = paceEstimate(minutes, pace);
  if (!pace || suggested === null) return null;
  return (
    <p className="pace-suggestion">
      <span>{strings.pace.hint(pace.factor.toFixed(2), pace.sample_count, formatMinutes(suggested))}</span>
      <button type="button" className="link-btn" onClick={() => onUse(suggested)}>
        {strings.pace.use(formatMinutes(suggested))}
      </button>
    </p>
  );
}
