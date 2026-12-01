import { useCallback, useEffect, useState } from 'react';
import { FormStatus } from '../../components/form.tsx';
import { Button } from '../../components/ui.tsx';
import { api, ApiError, errorMessage } from '../../lib/api.ts';
import { formatDay, formatMinutes } from '../../lib/time.ts';
import { strings } from '../../strings.ts';

const s = strings.progressSuggestions;

type Suggestion = {
  id: string;
  local_date: string;
  proposed: { value: number; tracked_minutes: number; tasks_done: number };
};

// Days with activity on a frequency goal but no logged session (A7). Nothing is counted until the
// user adds the session.
export function ProgressSuggestions({ goalId, onAccepted }: { goalId: string; onAccepted: () => void }) {
  const [items, setItems] = useState<Suggestion[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const answer = await api.get<{ items: Suggestion[] }>(`/v1/progress-suggestions?goal_id=${goalId}`);
      setItems(answer.items);
    } catch {
      // Suggestions are optional; the goal screen works without them.
      setItems([]);
    }
  }, [goalId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(item: Suggestion, accept: boolean) {
    setBusyId(item.id);
    setError(null);
    try {
      await api.post(`/v1/progress-suggestions/${item.id}/${accept ? 'accept' : 'reject'}`);
      if (accept) onAccepted();
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'stale_suggestion' ? s.stale : errorMessage(e));
    } finally {
      setBusyId(null);
      await load();
    }
  }

  if (items.length === 0 && !error) return null;

  return (
    <div className="progress-suggestions">
      <h4 id="progress-suggestions-heading" className="subsection-title">
        {s.title}
      </h4>
      <ul className="rows">
        {items.map((item) => (
          <li key={item.id} className="row suggestion-row">
            <span className="row-main">
              {formatDay(item.local_date)}
              <span className="job-status">{activityText(item.proposed)}</span>
            </span>
            <Button
              onClick={() => void decide(item, true)}
              disabled={busyId !== null}
              aria-label={`${s.add}: ${formatDay(item.local_date)}`}
            >
              {s.add}
            </Button>
            <Button
              variant="quiet"
              onClick={() => void decide(item, false)}
              disabled={busyId !== null}
              aria-label={`${s.dismiss}: ${formatDay(item.local_date)}`}
            >
              {s.dismiss}
            </Button>
          </li>
        ))}
      </ul>
      <FormStatus error={error} />
    </div>
  );
}

function activityText(p: Suggestion['proposed']) {
  const parts: string[] = [];
  if (p.tracked_minutes > 0) parts.push(s.tracked(formatMinutes(p.tracked_minutes)));
  if (p.tasks_done > 0) parts.push(s.finished(p.tasks_done));
  const activity = parts.join(s.and);
  return s.noSession(activity.charAt(0).toUpperCase() + activity.slice(1));
}
