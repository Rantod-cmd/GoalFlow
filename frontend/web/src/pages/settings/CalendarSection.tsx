import { RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Field, fieldError, FormStatus } from '../../components/form.tsx';
import { Button } from '../../components/ui.tsx';
import { api, ApiError, errorMessage, type FieldError } from '../../lib/api.ts';
import { downloadPlanIcs } from '../../lib/download.ts';
import { strings } from '../../strings.ts';

const s = strings.calendar;

type Source = {
  id: string;
  name: string;
  last_synced_at: string | null;
  last_error: string | null;
  event_count: number;
};

// Calendars GoalFlow reads busy times from (by their private iCal address), and the plan export
// for showing GoalFlow's blocks and due dates in a calendar app.
export function CalendarSection() {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldError[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    try {
      setSources((await api.get<{ items: Source[] }>('/v1/calendars')).items);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy('add');
    setError(null);
    setFields([]);
    setNotice(null);
    try {
      const added = await api.post<Source>('/v1/calendars', { name: name.trim(), ics_url: url.trim() });
      setName('');
      setUrl('');
      setNotice(added.last_error ? null : s.added(added.event_count));
      await load();
    } catch (e) {
      if (e instanceof ApiError) setFields(e.fields);
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function refresh(source: Source) {
    setBusy(source.id);
    setError(null);
    try {
      await api.post(`/v1/calendars/${source.id}/refresh`);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function remove(source: Source) {
    if (!window.confirm(s.removeConfirm(source.name))) return;
    setBusy(source.id);
    setError(null);
    try {
      await api.delete(`/v1/calendars/${source.id}`);
      await load();
      document.getElementById('calendar-heading')?.focus();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function exportPlan() {
    setBusy('export');
    setError(null);
    setNotice(null);
    try {
      await downloadPlanIcs();
      setNotice(s.exported);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section id="calendar" className="settings-section" aria-labelledby="calendar-heading">
      <h2 id="calendar-heading" className="section-title" tabIndex={-1}>
        {s.title}
      </h2>
      <p className="muted settings-intro">{s.intro}</p>

      {sources && sources.length > 0 && (
        <ul className="rows calendar-sources">
          {sources.map((source) => (
            <li key={source.id} className="row calendar-row">
              <span className="row-main">
                {source.name}
                <span className={source.last_error ? 'job-status calendar-error' : 'job-status'}>
                  {source.last_error
                    ? (s.errors[source.last_error] ?? s.errors.unreachable)
                    : source.last_synced_at
                      ? s.synced(source.event_count)
                      : s.notSynced}
                </span>
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => void refresh(source)}
                disabled={busy !== null}
                aria-label={s.refresh(source.name)}
                title={s.refresh(source.name)}
              >
                <RefreshCw size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => void remove(source)}
                disabled={busy !== null}
                aria-label={s.remove(source.name)}
                title={s.remove(source.name)}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="settings-form add-form" noValidate aria-label={s.addTitle}>
        <h3 className="subsection-title">{s.addTitle}</h3>
        <div className="form-row">
          <Field label={s.name} error={fieldError(fields, 'name')}>
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="text"
                maxLength={100}
                placeholder={s.namePlaceholder}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
        </div>
        <Field label={s.url} hint={s.urlHint} error={fieldError(fields, 'ics_url')}>
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              type="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          )}
        </Field>
        <div>
          <Button type="submit" disabled={busy !== null || !name.trim() || !url.trim()}>
            {busy === 'add' ? s.adding : s.add}
          </Button>
        </div>
      </form>

      <FormStatus error={error} saved={notice} />

      <div className="settings-form">
        <h3 className="subsection-title">{s.exportTitle}</h3>
        <p className="muted">{s.exportIntro}</p>
        <div>
          <Button onClick={() => void exportPlan()} disabled={busy !== null}>
            {busy === 'export' ? s.exporting : s.export}
          </Button>
        </div>
      </div>
    </section>
  );
}
