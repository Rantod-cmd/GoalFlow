import { Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Field, fieldError, FormStatus, WeekdayPicker } from '../../components/form.tsx';
import { Button } from '../../components/ui.tsx';
import { api, ApiError, errorMessage, type FieldError } from '../../lib/api.ts';
import { focusHeading } from '../../lib/focus.ts';
import { formatDay, localDate } from '../../lib/time.ts';
import { strings } from '../../strings.ts';

const s = strings.settings;

type Rule = {
  id: string;
  kind: string;
  weekdays: string[];
  start_time: string;
  end_time: string;
  version: number;
};

type Exception = {
  id: string;
  on_date: string;
  kind: string;
  start_time: string | null;
  end_time: string | null;
};

function DeleteButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="icon-btn" onClick={onClick} aria-label={label} title={label}>
      <Trash2 size={16} aria-hidden="true" />
    </button>
  );
}

// Recurring weekly windows: when the user can work, and what is never planned over.
export function AvailabilitySection() {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [kind, setKind] = useState('work_window');
  const [days, setDays] = useState<string[]>(['mon', 'tue', 'wed', 'thu', 'fri']);
  const [from, setFrom] = useState('09:00');
  const [to, setTo] = useState('17:00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldError[]>([]);

  async function load() {
    try {
      setRules((await api.get<{ items: Rule[] }>('/v1/availability-rules')).items);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function add(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setFields([]);
    if (days.length === 0) {
      setFields([{ path: 'weekdays', message: s.pickDay }]);
      return;
    }
    setBusy(true);
    try {
      await api.post('/v1/availability-rules', { kind, weekdays: days, start_time: from, end_time: to });
      await load();
    } catch (e) {
      if (e instanceof ApiError) setFields(e.fields);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setError(null);
    try {
      await api.delete(`/v1/availability-rules/${id}`);
      await load();
      focusHeading('availability-heading');
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section id="availability" className="settings-section" aria-labelledby="availability-heading">
      <h2 id="availability-heading" className="section-title" tabIndex={-1}>
        {s.availabilityTitle}
      </h2>
      <p className="muted settings-intro">{s.availabilityIntro}</p>

      {rules === null ? (
        <p className="muted">{strings.status.loading}</p>
      ) : rules.length === 0 ? (
        <p className="muted">{s.availabilityEmpty}</p>
      ) : (
        <ul className="rows">
          {rules.map((rule) => (
            <li key={rule.id} className="row">
              <span className={`kind-mark kind-${rule.kind}`} aria-hidden="true" />
              <span className="row-main">{s.kinds[rule.kind]}</span>
              <span>{rule.weekdays.map((d) => strings.weekdays[d]).join(' ')}</span>
              <span className="row-time">
                {rule.start_time}–{rule.end_time}
              </span>
              <DeleteButton
                label={`${strings.common.delete} ${s.kinds[rule.kind]} ${rule.weekdays
                  .map((d) => strings.weekdays[d])
                  .join(' ')} ${rule.start_time}–${rule.end_time}`}
                onClick={() => remove(rule.id)}
              />
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="settings-form add-form" noValidate>
        <div className="form-row">
          <Field label={s.kind}>
            {({ id }) => (
              <select id={id} value={kind} onChange={(e) => setKind(e.target.value)}>
                {Object.entries(s.kinds).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={s.from} error={fieldError(fields, 'start_time')}>
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="time"
                required
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            )}
          </Field>
          <Field label={s.to} error={fieldError(fields, 'end_time')}>
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="time"
                required
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            )}
          </Field>
        </div>
        <WeekdayPicker
          legend={s.days}
          value={days}
          onChange={setDays}
          error={fieldError(fields, 'weekdays')}
        />
        <FormStatus error={error} />
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? strings.common.adding : s.addWindow}
          </Button>
        </div>
      </form>
    </section>
  );
}

// One-off changes to single dates: days off, extra work time, busy blocks. "Today" is the date in
// the profile time zone.
export function ExceptionsSection({ timeZone }: { timeZone: string }) {
  const today = localDate(Date.now(), timeZone);
  const [items, setItems] = useState<Exception[] | null>(null);
  const [date, setDate] = useState(today);
  const [kind, setKind] = useState('day_off');
  const [from, setFrom] = useState('09:00');
  const [to, setTo] = useState('12:00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldError[]>([]);

  async function load() {
    try {
      setItems((await api.get<{ items: Exception[] }>(`/v1/availability-exceptions?from=${today}`)).items);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  useEffect(() => {
    void load();
    // Load once; `today` does not change while the page is open.
  }, []);

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFields([]);
    const times = kind === 'day_off' ? {} : { start_time: from, end_time: to };
    try {
      await api.post('/v1/availability-exceptions', { on_date: date, kind, ...times });
      await load();
    } catch (e) {
      if (e instanceof ApiError) setFields(e.fields);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setError(null);
    try {
      await api.delete(`/v1/availability-exceptions/${id}`);
      await load();
      focusHeading('exceptions-heading');
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section id="exceptions" className="settings-section" aria-labelledby="exceptions-heading">
      <h2 id="exceptions-heading" className="section-title" tabIndex={-1}>
        {s.exceptionsTitle}
      </h2>
      <p className="muted settings-intro">{s.exceptionsIntro}</p>

      {items === null ? (
        <p className="muted">{strings.status.loading}</p>
      ) : items.length === 0 ? (
        <p className="muted">{s.exceptionsEmpty}</p>
      ) : (
        <ul className="rows">
          {items.map((item) => (
            <li key={item.id} className="row">
              <span className={`kind-mark kind-${item.kind}`} aria-hidden="true" />
              <span className="row-main">{formatDay(item.on_date)}</span>
              <span>{s.exceptionKinds[item.kind]}</span>
              <span className="row-time">
                {item.start_time ? `${item.start_time}–${item.end_time}` : s.allDay}
              </span>
              <DeleteButton
                label={`${strings.common.delete} ${s.exceptionKinds[item.kind]} ${item.on_date}`}
                onClick={() => remove(item.id)}
              />
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="settings-form add-form" noValidate>
        <div className="form-row">
          <Field label={s.date} error={fieldError(fields, 'on_date')}>
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="date"
                min={today}
                required
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            )}
          </Field>
          <Field label={s.kind}>
            {({ id }) => (
              <select id={id} value={kind} onChange={(e) => setKind(e.target.value)}>
                {Object.entries(s.exceptionKinds).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {kind !== 'day_off' && (
            <>
              <Field label={s.from} error={fieldError(fields, 'start_time')}>
                {({ id, describedBy, invalid }) => (
                  <input
                    id={id}
                    type="time"
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                )}
              </Field>
              <Field label={s.to} error={fieldError(fields, 'end_time')}>
                {({ id, describedBy, invalid }) => (
                  <input
                    id={id}
                    type="time"
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                )}
              </Field>
            </>
          )}
        </div>
        <FormStatus error={error} />
        <div>
          <Button type="submit" disabled={busy}>
            {busy ? strings.common.adding : s.addChange}
          </Button>
        </div>
      </form>
    </section>
  );
}
