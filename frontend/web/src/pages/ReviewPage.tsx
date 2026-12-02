import { useCallback, useEffect, useState } from 'react';
import { Checkbox, FormStatus } from '../components/form.tsx';
import { Button, RetryButton, StateMessage } from '../components/ui.tsx';
import { api, ApiError, errorMessage } from '../lib/api.ts';
import { paceEstimate, usePace, type Pace } from '../lib/pace.ts';
import { formatMinutes } from '../lib/time.ts';
import { strings } from '../strings.ts';

const r = strings.review;
const ACTIVE = ['queued', 'claimed', 'running'];
const REFRESH_MS = 15_000;

type Job = {
  id: string;
  job_type: string;
  status: string;
  input_ref: { goal_id: string };
  result_id: string | null;
  waiting_for_desktop: boolean;
  created_at: string;
};

type ProposedTask = {
  ref: string;
  title: string;
  estimated_minutes: number;
  priority: number;
  depends_on: string[];
};

type Result = {
  id: string;
  review_status: string;
  output: { clarified_outcome: string; assumptions: string[]; tasks: ProposedTask[] };
};

// AI suggestions: the queue of jobs (with their honest status) and the review of a finished one.
export function ReviewPage() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [goalTitles, setGoalTitles] = useState<Record<string, string>>({});
  const [openResultId, setOpenResultId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [jobList, goals] = await Promise.all([
        api.get<{ items: Job[] }>('/v1/ai/jobs'),
        api.get<{ items: { id: string; title: string }[] }>('/v1/goals?limit=200'),
      ]);
      // Plan explanations are shown on the Schedule screen; only task suggestions are reviewed here.
      const reviewable = jobList.items.filter((j) => j.job_type !== 'explain_plan');
      setJobs(reviewable);
      // Open the newest finished suggestion so there is something to review right away.
      setOpenResultId((open) => open ?? reviewable.find((j) => j.result_id)?.result_id ?? null);
      setGoalTitles(Object.fromEntries(goals.items.map((g) => [g.id, g.title])));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load]);

  async function cancel(job: Job) {
    try {
      await api.post(`/v1/ai/jobs/${job.id}/cancel`);
    } catch (e) {
      setError(errorMessage(e));
    }
    await load();
  }

  const statusText = (job: Job) =>
    job.status === 'queued' && job.waiting_for_desktop
      ? r.statuses.waiting
      : (r.statuses[job.status] ?? job.status);

  return (
    <div className="page review-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{r.title}</h1>
          <p className="muted">{r.intro}</p>
        </div>
      </div>

      {error && !jobs && (
        <StateMessage tone="error" action={<RetryButton onClick={() => void load()} />}>
          {error}
        </StateMessage>
      )}

      {jobs && (
        <div className="review-layout">
          <section aria-labelledby="jobs-heading">
            <h2 id="jobs-heading" className="section-title">
              {r.jobsLabel}
            </h2>
            {jobs.length === 0 ? (
              <p className="muted">{r.empty}</p>
            ) : (
              <ul className="rows">
                {jobs.map((job) => (
                  <li key={job.id} className="row job-row">
                    <span className="row-main">
                      {r.planGoal(goalTitles[job.input_ref.goal_id] ?? r.unknownGoal)}
                      <span className={`job-status job-${job.status}`}>{statusText(job)}</span>
                    </span>
                    {job.result_id ? (
                      <Button
                        variant={openResultId === job.result_id ? 'primary' : 'secondary'}
                        onClick={() => setOpenResultId(job.result_id)}
                        aria-pressed={openResultId === job.result_id}
                        aria-label={`${r.open}: ${r.planGoal(goalTitles[job.input_ref.goal_id] ?? r.unknownGoal)}`}
                      >
                        {r.open}
                      </Button>
                    ) : ACTIVE.includes(job.status) ? (
                      <Button variant="quiet" onClick={() => void cancel(job)}>
                        {r.cancel}
                      </Button>
                    ) : (
                      <span />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {openResultId && <ResultReview key={openResultId} resultId={openResultId} onDone={load} />}
        </div>
      )}
    </div>
  );
}

// One AI suggestion: what it understood, its assumptions, and the tasks to keep.
function ResultReview({ resultId, onDone }: { resultId: string; onDone: () => void }) {
  const [result, setResult] = useState<Result | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pace = usePace();
  const [atMyPace, setAtMyPace] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await api.get<Result>(`/v1/ai/results/${resultId}`);
      setResult(next);
      setSelected(next.output.tasks.map((t) => t.ref));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [resultId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(accept: boolean) {
    setBusy(true);
    setError(null);
    try {
      if (accept) {
        const body = atMyPace
          ? { selected_refs: selected, estimates: paceEstimates(result?.output.tasks ?? [], selected, pace) }
          : { selected_refs: selected };
        await api.post(`/v1/ai/results/${resultId}/accept`, body);
      } else await api.post(`/v1/ai/results/${resultId}/reject`);
      setNotice(accept ? r.accepted : result?.review_status === 'stale' ? r.dismissed : r.rejected);
      await load();
      onDone();
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'stale_result' ? r.stale : errorMessage(e));
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (!result) return <FormStatus error={error} />;

  const pending = result.review_status === 'pending';
  const titleOf = (ref: string) => result.output.tasks.find((t) => t.ref === ref)?.title ?? ref;
  const canUsePace =
    pending && result.output.tasks.some((t) => paceEstimate(t.estimated_minutes, pace) !== null);
  const shownMinutes = (task: ProposedTask) =>
    (atMyPace && paceEstimate(task.estimated_minutes, pace)) || task.estimated_minutes;

  return (
    <section className="result" aria-labelledby="result-heading">
      <h2 id="result-heading" className="section-title">
        {r.outcome}
      </h2>
      <p className="result-outcome">{result.output.clarified_outcome}</p>

      {result.output.assumptions.length > 0 && (
        <>
          <h3 className="subsection-title">{r.assumptions}</h3>
          <ul className="assumptions">
            {result.output.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </>
      )}

      <h3 className="subsection-title">{r.proposedTasks}</h3>
      <ul className="rows">
        {result.output.tasks.map((task) => (
          <li key={task.ref} className="row proposed-row">
            <label className="checkbox">
              <input
                type="checkbox"
                checked={selected.includes(task.ref)}
                disabled={!pending}
                onChange={(e) =>
                  setSelected((list) =>
                    e.target.checked ? [...list, task.ref] : list.filter((x) => x !== task.ref),
                  )
                }
                aria-label={r.keep(task.title)}
              />
            </label>
            <span className="row-main">
              {task.title}
              {task.depends_on.length > 0 && (
                <span className="job-status">{r.after(task.depends_on.map(titleOf).join(', '))}</span>
              )}
            </span>
            <span className="muted">
              {formatMinutes(shownMinutes(task))}
              {shownMinutes(task) !== task.estimated_minutes && (
                <span className="estimate-was">{r.proposedWas(formatMinutes(task.estimated_minutes))}</span>
              )}
            </span>
          </li>
        ))}
      </ul>

      {canUsePace && pace && (
        <Checkbox label={r.usePace(pace.factor.toFixed(2))} checked={atMyPace} onChange={setAtMyPace} />
      )}

      <FormStatus error={error} saved={notice} />

      {pending ? (
        <div className="actions-inline">
          <Button
            variant="primary"
            onClick={() => void decide(true)}
            disabled={busy || selected.length === 0}
          >
            {r.acceptSelected(selected.length)}
          </Button>
          <Button variant="quiet" onClick={() => void decide(false)} disabled={busy}>
            {r.rejectAll}
          </Button>
        </div>
      ) : (
        <>
          <p className="muted">{r.reviewed[result.review_status] ?? result.review_status}</p>
          {result.review_status === 'stale' && (
            <div className="actions-inline">
              <Button variant="quiet" onClick={() => void decide(false)} disabled={busy}>
                {r.dismiss}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// Estimates adjusted to the user's pace for the kept tasks that would change.
function paceEstimates(tasks: ProposedTask[], selected: string[], pace: Pace | null) {
  const estimates: Record<string, number> = {};
  for (const task of tasks) {
    const adjusted = paceEstimate(task.estimated_minutes, pace);
    if (selected.includes(task.ref) && adjusted !== null) estimates[task.ref] = adjusted;
  }
  return estimates;
}
