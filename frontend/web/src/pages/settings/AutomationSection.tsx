import { useEffect, useState } from 'react';
import { Checkbox, Field, FormStatus } from '../../components/form.tsx';
import { Button } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { strings } from '../../strings.ts';

const s = strings.settings;

type Permission = { auto_reschedule_enabled: boolean; horizon_days: number };

type AuditEvent = {
  id: string;
  actor: string;
  action: string;
  after: { diff?: { added: string[]; moved: string[]; removed: string[] } } | null;
  undone_by: string | null;
  created_at: string;
};

const HORIZONS = [1, 3, 7, 14, 28];

// The explicit permission for automatic rescheduling (off by default) and the list of automatic
// changes, each with Undo.
export function AutomationSection() {
  const [permission, setPermission] = useState<Permission | null>(null);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      setPermission(await api.get<Permission>('/v1/automation-permissions'));
      const audit = await api.get<{ items: AuditEvent[] }>('/v1/audit-events?limit=50');
      setEvents(audit.items.filter((e) => e.actor === 'auto_reschedule').slice(0, 10));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function save(next: Permission) {
    setBusy(true);
    setError(null);
    try {
      setPermission(await api.put<Permission>('/v1/automation-permissions', next));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function undo(id: string) {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/v1/audit-events/${id}/undo`);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="automation" className="settings-section" aria-labelledby="automation-heading">
      <h2 id="automation-heading" className="section-title">
        {s.automationTitle}
      </h2>
      <p className="muted settings-intro">{s.automationIntro}</p>
      {permission && (
        <div className="settings-form">
          <Checkbox
            label={s.automationOn}
            checked={permission.auto_reschedule_enabled}
            disabled={busy}
            onChange={(checked) => void save({ ...permission, auto_reschedule_enabled: checked })}
          />
          {permission.auto_reschedule_enabled && (
            <div className="form-row">
              <Field label={s.horizon}>
                {({ id }) => (
                  <select
                    id={id}
                    value={permission.horizon_days}
                    disabled={busy}
                    onChange={(e) => void save({ ...permission, horizon_days: Number(e.target.value) })}
                  >
                    {HORIZONS.map((days) => (
                      <option key={days} value={days}>
                        {days}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
          )}
        </div>
      )}
      <FormStatus error={error} />

      <h3 className="subsection-title">{s.recentChanges}</h3>
      {events.length === 0 ? (
        <p className="muted">{s.recentEmpty}</p>
      ) : (
        <ul className="rows">
          {events.map((event) => {
            const diff = event.after?.diff ?? { added: [], moved: [], removed: [] };
            return (
              <li key={event.id} className="row">
                <span className="row-main">
                  {new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(
                    new Date(event.created_at),
                  )}
                </span>
                <span>{s.changeSummary(diff.added.length, diff.moved.length, diff.removed.length)}</span>
                {event.undone_by ? (
                  <span className="muted">{s.undone}</span>
                ) : (
                  <Button variant="secondary" onClick={() => void undo(event.id)} disabled={busy}>
                    {s.undo}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
