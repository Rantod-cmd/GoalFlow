import { Sparkles } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { FormStatus } from '../../components/form.tsx';
import { Button } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { strings } from '../../strings.ts';

const s = strings.schedule;
const ACTIVE = ['queued', 'claimed', 'running'];
const REFRESH_MS = 5_000;

type Job = {
  id: string;
  job_type: string;
  status: string;
  input_ref: { plan_id?: string };
  result_id: string | null;
  waiting_for_desktop: boolean;
};

type Explanation = {
  review_status: string;
  output: { summary: string; notes: { task_id: string; text: string }[] };
};

// An optional plain-words explanation of a plan, written by the local AI from the plan's facts (A6).
// The exact list of what did not fit stays on screen; nothing in the plan changes.
export function PlanExplanation({ planId, titles }: { planId: string; titles: Record<string, string> }) {
  const [job, setJob] = useState<Job | null>(null);
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const jobs = await api.get<{ items: Job[] }>('/v1/ai/jobs');
      const latest =
        jobs.items.find((j) => j.job_type === 'explain_plan' && j.input_ref.plan_id === planId) ?? null;
      setJob(latest);
      if (latest?.result_id) setExplanation(await api.get<Explanation>(`/v1/ai/results/${latest.result_id}`));
    } catch {
      // The explanation is optional; the plan can be reviewed without it.
    }
  }, [planId]);

  useEffect(() => {
    void load();
  }, [load]);

  const waiting = job !== null && ACTIVE.includes(job.status);
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [waiting, load]);

  async function ask() {
    setBusy(true);
    setError(null);
    try {
      setJob(await api.post<Job>('/v1/ai/jobs', { job_type: 'explain_plan', input: { plan_id: planId } }));
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (explanation) {
    return (
      <div className="plan-explanation">
        <h3 className="subsection-title">{s.explainTitle}</h3>
        <p>{explanation.output.summary}</p>
        {explanation.output.notes.length > 0 && (
          <ul className="issues">
            {explanation.output.notes.map((note) => (
              <li key={note.task_id}>
                <span className="issue-task">{titles[note.task_id] ?? strings.today.untitledTask}</span>
                <span className="muted">{note.text}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="muted">{explanation.review_status === 'stale' ? s.explainStale : s.explainNote}</p>
      </div>
    );
  }

  const failed = job !== null && !waiting && !job.result_id;
  return (
    <div className="plan-explanation">
      {waiting ? (
        <p className="muted" role="status">
          {job.status === 'queued' && job.waiting_for_desktop
            ? strings.review.statuses.waiting
            : s.explaining}
        </p>
      ) : (
        <Button
          variant="quiet"
          icon={<Sparkles size={18} aria-hidden="true" />}
          onClick={() => void ask()}
          disabled={busy}
        >
          {failed ? s.explainAgain : s.explain}
        </Button>
      )}
      {failed && <p className="muted">{s.explainFailed}</p>}
      <FormStatus error={error} />
    </div>
  );
}
