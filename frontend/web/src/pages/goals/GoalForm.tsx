import { useState, type FormEvent } from 'react';
import { Field, fieldError, FormStatus } from '../../components/form.tsx';
import { Button } from '../../components/ui.tsx';
import { api, ApiError, errorMessage, type FieldError } from '../../lib/api.ts';
import { strings } from '../../strings.ts';
import type { Goal } from './types.ts';

const g = strings.goals;

// Creates a goal. The progress target is asked for only when the method needs one.
export function GoalForm({ onCreated, onCancel }: { onCreated: (goal: Goal) => void; onCancel: () => void }) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState('project');
  const [method, setMethod] = useState('task');
  const [target, setTarget] = useState('');
  const [period, setPeriod] = useState('week');
  const [targetDate, setTargetDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldError[]>([]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFields([]);
    // Time goals are entered in hours but stored in minutes.
    const progressTarget =
      method === 'time' && target
        ? Number(target) * 60
        : method === 'frequency' && target
          ? Number(target)
          : null;
    try {
      const goal = await api.post<Goal>('/v1/goals', {
        id: crypto.randomUUID(),
        title: title.trim(),
        goal_type: type,
        progress_method: method,
        progress_target: progressTarget,
        frequency_period: method === 'frequency' ? period : null,
        target_date: targetDate || null,
      });
      onCreated(goal);
    } catch (e) {
      if (e instanceof ApiError) setFields(e.fields);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="settings-form add-form" noValidate aria-label={g.newGoal}>
      <Field label={g.goalTitle} error={fieldError(fields, 'title')}>
        {({ id, describedBy, invalid }) => (
          <input
            id={id}
            type="text"
            required
            maxLength={200}
            placeholder={g.goalTitlePlaceholder}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
      </Field>
      <div className="form-row">
        <Field label={g.type}>
          {({ id }) => (
            <select id={id} value={type} onChange={(e) => setType(e.target.value)}>
              {Object.entries(g.types).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={g.method}>
          {({ id }) => (
            <select id={id} value={method} onChange={(e) => setMethod(e.target.value)}>
              {Object.entries(g.methods).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={g.targetDate} optional error={fieldError(fields, 'target_date')}>
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              type="date"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
            />
          )}
        </Field>
      </div>
      {(method === 'time' || method === 'frequency') && (
        <div className="form-row">
          <Field
            label={g.target}
            optional={method === 'time'}
            hint={method === 'time' ? g.targetHoursHint : g.targetCountHint}
            error={fieldError(fields, 'progress_target')}
          >
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="number"
                min={1}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            )}
          </Field>
          {method === 'frequency' && (
            <Field label={g.period} error={fieldError(fields, 'frequency_period')}>
              {({ id }) => (
                <select id={id} value={period} onChange={(e) => setPeriod(e.target.value)}>
                  {Object.entries(g.periods).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
        </div>
      )}
      <FormStatus error={error} />
      <div className="actions-inline">
        <Button variant="primary" type="submit" disabled={busy || !title.trim()}>
          {busy ? g.creating : g.create}
        </Button>
        <Button variant="quiet" type="button" onClick={onCancel}>
          {strings.common.cancel}
        </Button>
      </div>
    </form>
  );
}
