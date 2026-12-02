import { ChevronDown, ChevronRight, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { CellProgress } from '../../components/CellProgress.tsx';
import { Checkbox, Field, FormStatus } from '../../components/form.tsx';
import { PaceSuggestion } from '../../components/PaceSuggestion.tsx';
import { Button } from '../../components/ui.tsx';
import { api, ApiError, errorMessage } from '../../lib/api.ts';
import { focusHeading } from '../../lib/focus.ts';
import { usePace } from '../../lib/pace.ts';
import { formatDateShort, formatMinutes, formatShortDate } from '../../lib/time.ts';
import { strings } from '../../strings.ts';
import type { Milestone, Task } from './types.ts';

const g = strings.goals;
const OPEN = ['todo', 'in_progress'];

type Props = {
  goalId: string;
  tasks: Task[];
  milestones: Milestone[];
  timeZone: string;
  onChanged: () => void | Promise<void>;
  onError: (message: string) => void;
};

const byOpenFirst = (a: Task, b: Task) => Number(!OPEN.includes(a.status)) - Number(!OPEN.includes(b.status));

// The goal's work as an outline: each milestone with its tasks, subtasks indented under their
// task, and "After: …" lines for dependencies. A task's details (milestone, what it waits for,
// subtasks) open in place under its row.
export function TaskOutline({ goalId, tasks, milestones, timeZone, onChanged, onError }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const topLevel = tasks.filter((t) => !t.parent_task_id);
  const subtasksOf = (id: string) => tasks.filter((t) => t.parent_task_id === id);
  const titleById = new Map(tasks.map((t) => [t.id, t.title]));

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
    } catch (e) {
      onError(errorMessage(e));
    }
    await onChanged();
  }

  const setDone = (task: Task, done: boolean) =>
    run(() => api.patch(`/v1/tasks/${task.id}`, { status: done ? 'done' : 'todo' }, task.version));
  const remove = async (task: Task) => {
    await run(() => api.delete(`/v1/tasks/${task.id}`));
    focusHeading('tasks-heading');
  };

  const groups: { milestone: Milestone | null; tasks: Task[] }[] = [
    ...milestones.map((m) => ({ milestone: m, tasks: topLevel.filter((t) => t.milestone_id === m.id) })),
    { milestone: null, tasks: topLevel.filter((t) => !t.milestone_id) },
  ].filter((group) => group.milestone || group.tasks.length > 0);

  if (topLevel.length === 0 && milestones.length === 0) return <p className="muted">{g.tasksEmpty}</p>;

  return (
    <div className="outline">
      {groups.map((group) => (
        <section key={group.milestone?.id ?? 'none'} className="outline-group">
          {group.milestone ? (
            <MilestoneHeader milestone={group.milestone} tasks={group.tasks} run={run} />
          ) : (
            milestones.length > 0 && <h4 className="milestone-head milestone-none">{g.noMilestone}</h4>
          )}
          {group.tasks.length === 0 ? (
            <p className="muted outline-empty">{g.milestoneEmpty}</p>
          ) : (
            <ul className="rows">
              {[...group.tasks].sort(byOpenFirst).map((task) => {
                const subtasks = subtasksOf(task.id);
                const after = task.depends_on.map((id) => titleById.get(id) ?? g.otherTask);
                const expanded = openId === task.id;
                return (
                  <li key={task.id} className="outline-item">
                    <TaskLine
                      task={task}
                      timeZone={timeZone}
                      onToggle={(done) => void setDone(task, done)}
                      onDelete={() => void remove(task)}
                      expanded={expanded}
                      onExpand={() => setOpenId(expanded ? null : task.id)}
                      after={after.length > 0 ? g.after(after.join(', ')) : undefined}
                    />
                    {subtasks.length > 0 && (
                      <ul className="outline-subtasks">
                        {[...subtasks].sort(byOpenFirst).map((sub) => (
                          <li key={sub.id}>
                            <TaskLine
                              task={sub}
                              timeZone={timeZone}
                              onToggle={(done) => void setDone(sub, done)}
                              onDelete={() => void remove(sub)}
                            />
                          </li>
                        ))}
                      </ul>
                    )}
                    {expanded && (
                      <TaskDetails
                        goalId={goalId}
                        task={task}
                        tasks={topLevel}
                        milestones={milestones}
                        hasSubtasks={subtasks.length > 0}
                        run={run}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

function MilestoneHeader({
  milestone,
  tasks,
  run,
}: {
  milestone: Milestone;
  tasks: Task[];
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const counted = tasks.filter((t) => t.status !== 'cancelled');
  const done = counted.filter((t) => t.status === 'done').length;
  const percent = counted.length > 0 ? Math.round((done / counted.length) * 100) : null;
  const reached = milestone.status === 'done';

  function remove() {
    if (!window.confirm(g.deleteMilestoneConfirm)) return;
    void run(() => api.delete(`/v1/milestones/${milestone.id}`)).then(() => focusHeading('tasks-heading'));
  }

  return (
    <div className={`milestone-head${reached ? ' is-reached' : ''}`}>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={reached}
          onChange={(e) =>
            void run(() =>
              api.patch(
                `/v1/milestones/${milestone.id}`,
                { status: e.target.checked ? 'done' : 'open' },
                milestone.version,
              ),
            )
          }
          aria-label={g.reachedLabel(milestone.title)}
        />
      </label>
      <h4 className="milestone-title">{milestone.title}</h4>
      <span className="milestone-date">
        {milestone.target_date ? formatDateShort(milestone.target_date) : ''}
      </span>
      <span className="milestone-cells">
        <CellProgress percent={percent} label={`${milestone.title} progress`} />
      </span>
      <button
        type="button"
        className="icon-btn"
        onClick={remove}
        aria-label={g.deleteMilestone(milestone.title)}
        title={g.deleteMilestone(milestone.title)}
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

function TaskLine({
  task,
  timeZone,
  onToggle,
  onDelete,
  expanded,
  onExpand,
  after,
}: {
  task: Task;
  timeZone: string;
  onToggle: (done: boolean) => void;
  onDelete: () => void;
  expanded?: boolean;
  onExpand?: () => void;
  after?: string;
}) {
  const done = task.status === 'done';
  return (
    <div className={`row task-row${done ? ' is-done' : ''}`}>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={done}
          onChange={(e) => onToggle(e.target.checked)}
          aria-label={g.doneLabel(task.title)}
        />
      </label>
      <span className="task-main">
        {onExpand ? (
          <button
            type="button"
            className="task-expand"
            onClick={onExpand}
            aria-expanded={expanded}
            aria-label={g.details(task.title)}
          >
            {expanded ? (
              <ChevronDown size={16} aria-hidden="true" />
            ) : (
              <ChevronRight size={16} aria-hidden="true" />
            )}
            <span className="row-main task-title">{task.title}</span>
          </button>
        ) : (
          <span className="row-main task-title">{task.title}</span>
        )}
        {after && <span className="task-after">{after}</span>}
      </span>
      <span className="muted">
        {task.estimated_minutes ? formatMinutes(task.estimated_minutes) : g.noEstimate}
      </span>
      <span className="muted">{task.due_at ? formatShortDate(task.due_at, timeZone) : ''}</span>
      <button
        type="button"
        className="icon-btn"
        onClick={onDelete}
        aria-label={g.deleteTask(task.title)}
        title={g.deleteTask(task.title)}
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

// Milestone, dependencies, and subtasks of one top-level task. Changes are saved right away.
function TaskDetails({
  goalId,
  task,
  tasks,
  milestones,
  hasSubtasks,
  run,
}: {
  goalId: string;
  task: Task;
  tasks: Task[];
  milestones: Milestone[];
  hasSubtasks: boolean;
  run: (action: () => Promise<unknown>) => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const candidates = tasks.filter((t) => t.id !== task.id);
  const candidateIds = new Set(candidates.map((t) => t.id));

  // The boxes stay disabled until the reload brings the saved list, so quick ticks do not
  // overwrite each other. Ids that are not candidates (deleted tasks in older data) are dropped.
  async function setWaitsFor(id: string, waits: boolean) {
    setError(null);
    setSaving(true);
    const kept = task.depends_on.filter((d) => d !== id && candidateIds.has(d));
    const next = waits ? [...kept, id] : kept;
    try {
      await api.put(`/v1/tasks/${task.id}/dependencies`, { depends_on: next });
    } catch (e) {
      const loop = e instanceof ApiError && e.fields.some((f) => f.message.includes('loop'));
      setError(loop ? g.loop : errorMessage(e));
    }
    await run(async () => {});
    setSaving(false);
  }

  return (
    <div className="task-details">
      {milestones.length > 0 && (
        <Field label={g.milestoneFor}>
          {({ id }) => (
            <select
              id={id}
              value={task.milestone_id ?? ''}
              onChange={(e) =>
                void run(() =>
                  api.patch(`/v1/tasks/${task.id}`, { milestone_id: e.target.value || null }, task.version),
                )
              }
            >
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

      <fieldset className="waits-for">
        <legend>{g.waitsFor}</legend>
        <span className="field-hint">{g.waitsForHint}</span>
        {candidates.length === 0 ? (
          <p className="muted">{g.waitsForNone}</p>
        ) : (
          candidates.map((other) => (
            <Checkbox
              key={other.id}
              label={other.title}
              checked={task.depends_on.includes(other.id)}
              disabled={saving}
              onChange={(checked) => void setWaitsFor(other.id, checked)}
            />
          ))
        )}
      </fieldset>

      <AddSubtask
        goalId={goalId}
        parent={task}
        hasSubtasks={hasSubtasks}
        onAdded={() => run(async () => {})}
      />
      <FormStatus error={error} />
    </div>
  );
}

function AddSubtask({
  goalId,
  parent,
  hasSubtasks,
  onAdded,
}: {
  goalId: string;
  parent: Task;
  hasSubtasks: boolean;
  onAdded: () => void;
}) {
  const [title, setTitle] = useState('');
  const [estimate, setEstimate] = useState('30');
  const pace = usePace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/v1/tasks', {
        id: crypto.randomUUID(),
        goal_id: goalId,
        parent_task_id: parent.id,
        title: title.trim(),
        estimated_minutes: estimate ? Number(estimate) : null,
      });
      setTitle('');
      onAdded();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="subtask-form" noValidate aria-label={g.addSubtask}>
      <Field label={g.subtaskTitle} hint={hasSubtasks ? undefined : g.subtaskHint}>
        {({ id, describedBy }) => (
          <input
            id={id}
            type="text"
            maxLength={200}
            aria-describedby={describedBy}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
      </Field>
      <Field label={g.estimate}>
        {({ id }) => (
          <input
            id={id}
            type="number"
            min={1}
            max={6000}
            value={estimate}
            onChange={(e) => setEstimate(e.target.value)}
          />
        )}
      </Field>
      <Button type="submit" disabled={busy || !title.trim()}>
        {busy ? strings.common.adding : g.addSubtask}
      </Button>
      <PaceSuggestion minutes={Number(estimate)} pace={pace} onUse={(m) => setEstimate(String(m))} />
      <FormStatus error={error} />
    </form>
  );
}
