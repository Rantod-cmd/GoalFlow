import { Sparkles } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { CellProgress } from '../../components/CellProgress.tsx';
import { goalTone } from '../../components/icons.tsx';
import { Field, fieldError, FormStatus } from '../../components/form.tsx';
import { PaceSuggestion } from '../../components/PaceSuggestion.tsx';
import { Button } from '../../components/ui.tsx';
import { api, ApiError, errorMessage, type FieldError } from '../../lib/api.ts';
import { useAnnounce } from '../../lib/announce.ts';
import { usePace } from '../../lib/pace.ts';
import { progressText } from '../../lib/progress.ts';
import { useProfileTimeZone } from '../../lib/profile.ts';
import { formatDay, zonedInstant } from '../../lib/time.ts';
import { strings } from '../../strings.ts';
import { ProgressSuggestions } from './ProgressSuggestions.tsx';
import { TaskOutline } from './TaskOutline.tsx';
import type { Goal, Milestone, Progress, Task } from './types.ts';

const g = strings.goals;

type Props = { goal: Goal; onChanged: () => void; onDeleted: () => void };

// One goal: its progress, manual progress logging (time and frequency goals), and its tasks.
export function GoalDetail({ goal, onChanged, onDeleted }: Props) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [error, setError] = useState<string | null>(null);
  const timeZone = useProfileTimeZone();

  const load = useCallback(async () => {
    try {
      const [p, t, m] = await Promise.all([
        api.get<Progress>(`/v1/goals/${goal.id}/progress`),
        api.get<{ items: Task[] }>(`/v1/tasks?goal_id=${goal.id}&limit=200`),
        api.get<{ items: Milestone[] }>(`/v1/goals/${goal.id}/milestones`),
      ]);
      setProgress(p);
      setTasks(t.items);
      setMilestones(m.items);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [goal.id]);

  useEffect(() => {
    setTasks(null);
    setProgress(null);
    void load();
  }, [load]);

  async function setGoalStatus(status: string) {
    setError(null);
    try {
      await api.patch(`/v1/goals/${goal.id}`, { status }, goal.version);
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
      onChanged();
    }
  }

  async function deleteGoal() {
    if (!window.confirm(g.deleteGoalConfirm)) return;
    try {
      await api.delete(`/v1/goals/${goal.id}`);
      onDeleted();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  // Reload suggestions when logged progress or finished tasks change.
  const progressKey = `${progress?.done ?? ''}-${tasks?.filter((t) => t.status === 'done').length ?? ''}`;

  return (
    <article className="goal-detail" aria-labelledby="goal-heading">
      <header className="goal-detail-header">
        <h2 id="goal-heading" className="goal-detail-title">
          {goal.title}
        </h2>
        <p className="muted">
          {g.types[goal.goal_type]} · {g.methods[goal.progress_method]} · {g.statuses[goal.status]}
          {goal.target_date && ` · ${g.due(formatDay(goal.target_date))}`}
        </p>
      </header>

      <section aria-labelledby="progress-heading">
        <h3 id="progress-heading" className="section-title">
          {g.progressTitle}
        </h3>
        {progress ? (
          <div className="goal">
            <span className="goal-title">{progress.percent === null ? '—' : `${progress.percent}%`}</span>
            <CellProgress
              percent={progress.percent}
              label={`${goal.title} progress`}
              tone={goalTone(goal.id)}
            />
            <span className="goal-value">{progressText(progress)}</span>
          </div>
        ) : (
          <p className="muted">{strings.status.loading}</p>
        )}
        {(goal.progress_method === 'time' || goal.progress_method === 'frequency') && (
          <LogProgress goal={goal} onLogged={load} />
        )}
        {goal.progress_method === 'frequency' && (
          <ProgressSuggestions key={progressKey} goalId={goal.id} onAccepted={load} />
        )}
      </section>

      <section aria-labelledby="tasks-heading">
        <h3 id="tasks-heading" className="section-title" tabIndex={-1}>
          {g.tasksTitle}
        </h3>
        {tasks === null ? (
          <p className="muted">{strings.status.loading}</p>
        ) : (
          <TaskOutline
            goalId={goal.id}
            tasks={tasks}
            milestones={milestones}
            timeZone={timeZone}
            onChanged={load}
            onError={setError}
          />
        )}
        <AddTask goalId={goal.id} milestones={milestones} timeZone={timeZone} onAdded={load} />
        <AddMilestone goalId={goal.id} onAdded={load} />
        <SuggestTasks goalId={goal.id} />
      </section>

      <FormStatus error={error} />

      <div className="actions-inline goal-actions">
        {goal.status === 'completed' ? (
          <Button onClick={() => void setGoalStatus('active')}>{g.reopen}</Button>
        ) : (
          <Button onClick={() => void setGoalStatus('completed')}>{g.complete}</Button>
        )}
        <Button variant="quiet" onClick={() => void deleteGoal()}>
          {g.deleteGoal}
        </Button>
      </div>
    </article>
  );
}

// Asks the local AI (on the user's PC) to propose tasks. The result is reviewed on the Review screen.
function SuggestTasks({ goalId }: { goalId: string }) {
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useAnnounce(asked ? strings.review.suggested : null);

  async function ask() {
    setBusy(true);
    setError(null);
    try {
      await api.post('/v1/ai/jobs', { job_type: 'plan_goal', input: { goal_id: goalId } });
      setAsked(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="suggest">
      {asked ? (
        <p className="form-saved">
          {strings.review.suggested} <Link to="/review">{strings.review.goToReview}</Link>
        </p>
      ) : (
        <Button
          variant="quiet"
          icon={<Sparkles size={18} aria-hidden="true" />}
          onClick={() => void ask()}
          disabled={busy}
        >
          {busy ? strings.review.suggesting : strings.review.suggest}
        </Button>
      )}
      <FormStatus error={error} />
    </div>
  );
}

// Creates a milestone (a checkpoint the goal's tasks can be grouped under).
function AddMilestone({ goalId, onAdded }: { goalId: string; onAdded: () => void }) {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post(`/v1/goals/${goalId}/milestones`, {
        id: crypto.randomUUID(),
        title: title.trim(),
        target_date: date || null,
      });
      setTitle('');
      setDate('');
      onAdded();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="milestone-form add-form" noValidate aria-label={g.addMilestone}>
      <Field label={g.milestoneTitle}>
        {({ id }) => (
          <input
            id={id}
            type="text"
            maxLength={200}
            placeholder={g.milestoneTitlePlaceholder}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
      </Field>
      <Field label={g.targetDate} optional>
        {({ id }) => <input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
      </Field>
      <Button type="submit" disabled={busy || !title.trim()}>
        {busy ? strings.common.adding : g.addMilestone}
      </Button>
      <FormStatus error={error} />
    </form>
  );
}

function AddTask({
  goalId,
  milestones,
  timeZone,
  onAdded,
}: {
  goalId: string;
  milestones: Milestone[];
  timeZone: string;
  onAdded: () => void;
}) {
  const [milestoneId, setMilestoneId] = useState('');
  const [title, setTitle] = useState('');
  const [estimate, setEstimate] = useState('50');
  const [due, setDue] = useState('');
  const [priority, setPriority] = useState('3');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldError[]>([]);
  const pace = usePace();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFields([]);
    try {
      await api.post('/v1/tasks', {
        id: crypto.randomUUID(),
        goal_id: goalId,
        milestone_id: milestoneId || null,
        title: title.trim(),
        estimated_minutes: estimate ? Number(estimate) : null,
        priority: Number(priority),
        // A due date means "by the end of that day" in the profile time zone.
        due_at: due ? zonedInstant(due, '23:59', timeZone) : null,
      });
      setTitle('');
      onAdded();
    } catch (e) {
      if (e instanceof ApiError) setFields(e.fields);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="settings-form add-form" noValidate aria-label={g.addTask}>
      <Field label={g.taskTitle} error={fieldError(fields, 'title')}>
        {({ id, describedBy, invalid }) => (
          <input
            id={id}
            type="text"
            required
            maxLength={200}
            placeholder={g.taskTitlePlaceholder}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
      </Field>
      <div className="form-row">
        <Field label={g.estimate} hint={g.estimateHint} error={fieldError(fields, 'estimated_minutes')}>
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              type="number"
              min={1}
              max={6000}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              value={estimate}
              onChange={(e) => setEstimate(e.target.value)}
            />
          )}
        </Field>
        <Field label={g.dueDate} optional error={fieldError(fields, 'due_at')}>
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              type="date"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          )}
        </Field>
        <Field label={g.priority}>
          {({ id }) => (
            <select id={id} value={priority} onChange={(e) => setPriority(e.target.value)}>
              {Object.entries(g.priorities)
                .reverse()
                .map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
            </select>
          )}
        </Field>
        {milestones.length > 0 && (
          <Field label={g.milestoneFor}>
            {({ id }) => (
              <select id={id} value={milestoneId} onChange={(e) => setMilestoneId(e.target.value)}>
                <option value="">{g.noMilestone}</option>
                {milestones.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
      </div>
      <PaceSuggestion minutes={Number(estimate)} pace={pace} onUse={(m) => setEstimate(String(m))} />
      <FormStatus error={error} />
      <div>
        <Button type="submit" disabled={busy || !title.trim()}>
          {busy ? strings.common.adding : g.addTask}
        </Button>
      </div>
    </form>
  );
}

function LogProgress({ goal, onLogged }: { goal: Goal; onLogged: () => void }) {
  const isTime = goal.progress_method === 'time';
  const [value, setValue] = useState(isTime ? '30' : '1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await api.post('/v1/progress-entries', {
        id: crypto.randomUUID(),
        goal_id: goal.id,
        value: Number(value),
      });
      setSaved(g.logged);
      onLogged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="log-form" noValidate aria-label={g.logTitle}>
      <Field label={isTime ? g.logMinutes : g.logSessions}>
        {({ id }) => (
          <input id={id} type="number" min={1} value={value} onChange={(e) => setValue(e.target.value)} />
        )}
      </Field>
      <Button type="submit" disabled={busy || !(Number(value) > 0)}>
        {g.log}
      </Button>
      <FormStatus error={error} saved={saved} />
    </form>
  );
}
