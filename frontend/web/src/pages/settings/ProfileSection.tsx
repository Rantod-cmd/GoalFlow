import { useEffect, useState, type FormEvent } from 'react';
import { Field, fieldError, FormStatus } from '../../components/form.tsx';
import { Button } from '../../components/ui.tsx';
import { api, ApiError, errorMessage, type FieldError } from '../../lib/api.ts';
import { strings } from '../../strings.ts';

export type Profile = {
  timezone: string;
  max_daily_work_minutes: number;
  wake_time: string | null;
  sleep_time: string | null;
  focus_block_minutes: number;
  break_minutes: number;
  slot_minutes: number;
  learning_enabled: boolean;
  version: number;
};

const s = strings.settings;
const SLOT_SIZES = [5, 10, 15, 30];

function allTimeZones(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  return intl.supportedValuesOf ? intl.supportedValuesOf('timeZone') : ['UTC'];
}

// The form's values as text, the way the inputs hold them.
type Draft = {
  timezone: string;
  hours: string;
  focus: string;
  breakMinutes: string;
  wake: string;
  sleep: string;
  slot: string;
};

function toDraft(profile: Profile | null): Draft {
  return {
    timezone: profile?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    hours: String((profile?.max_daily_work_minutes ?? 240) / 60),
    focus: String(profile?.focus_block_minutes ?? 50),
    breakMinutes: String(profile?.break_minutes ?? 10),
    wake: profile?.wake_time ?? '',
    sleep: profile?.sleep_time ?? '',
    slot: String(profile?.slot_minutes ?? 15),
  };
}

// Time zone, daily limit, focus/break lengths, sleep hours. Creates the profile on first save.
export function ProfileSection({ onSaved }: { onSaved: (profile: Profile) => void }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [draft, setDraft] = useState<Draft>(() => toDraft(null));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<FieldError[]>([]);
  const [saved, setSaved] = useState<string | null>(null);

  async function load() {
    try {
      const current = await api.get<Profile>('/v1/profile');
      setProfile(current);
      setDraft(toDraft(current));
      onSaved(current);
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'profile_not_configured')) setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // Load once when the section opens.
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setFields([]);
    setSaved(null);
    const body = {
      timezone: draft.timezone,
      max_daily_work_minutes: Math.round(Number(draft.hours) * 60),
      focus_block_minutes: Number(draft.focus),
      break_minutes: Number(draft.breakMinutes),
      wake_time: draft.wake || null,
      sleep_time: draft.sleep || null,
      slot_minutes: Number(draft.slot),
      learning_enabled: profile?.learning_enabled ?? true,
    };
    try {
      const next = await api.put<Profile>('/v1/profile', body, profile?.version);
      setSaved(profile ? strings.common.saved : s.profileCreated);
      setProfile(next);
      setDraft(toDraft(next));
      onSaved(next);
    } catch (e) {
      if (e instanceof ApiError) setFields(e.fields);
      setError(errorMessage(e));
      if (e instanceof ApiError && e.code === 'version_conflict') void load();
    } finally {
      setSaving(false);
    }
  }

  const set = (key: keyof Draft) => (value: string) => setDraft((d) => ({ ...d, [key]: value }));
  const dailyLimitError = fieldError(fields, 'max_daily_work_minutes');

  return (
    <section id="rhythm" className="settings-section" aria-labelledby="rhythm-heading">
      <h2 id="rhythm-heading" className="section-title">
        {s.profileTitle}
      </h2>
      <p className="muted settings-intro">{s.profileIntro}</p>
      {loading ? (
        <p className="muted">{strings.status.loading}</p>
      ) : (
        <form onSubmit={save} className="settings-form" noValidate>
          <Field label={s.timezone} hint={s.timezoneHint} error={fieldError(fields, 'timezone')}>
            {({ id, describedBy, invalid }) => (
              <select
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={draft.timezone}
                onChange={(e) => set('timezone')(e.target.value)}
              >
                {allTimeZones().map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="form-row">
            <Field label={s.dailyLimit} hint={s.dailyLimitHint} error={dailyLimitError}>
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  type="number"
                  min={0.25}
                  max={16}
                  step={0.25}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  value={draft.hours}
                  onChange={(e) => set('hours')(e.target.value)}
                />
              )}
            </Field>
            <Field label={s.focusBlock} error={fieldError(fields, 'focus_block_minutes')}>
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  type="number"
                  min={5}
                  max={240}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  value={draft.focus}
                  onChange={(e) => set('focus')(e.target.value)}
                />
              )}
            </Field>
            <Field label={s.breakLength} error={fieldError(fields, 'break_minutes')}>
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  type="number"
                  min={1}
                  max={120}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  value={draft.breakMinutes}
                  onChange={(e) => set('breakMinutes')(e.target.value)}
                />
              )}
            </Field>
          </div>
          <div className="form-row">
            <Field label={s.wakeTime} optional error={fieldError(fields, 'wake_time')}>
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  type="time"
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  value={draft.wake}
                  onChange={(e) => set('wake')(e.target.value)}
                />
              )}
            </Field>
            <Field label={s.sleepTime} optional hint={s.sleepHint} error={fieldError(fields, 'sleep_time')}>
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  type="time"
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  value={draft.sleep}
                  onChange={(e) => set('sleep')(e.target.value)}
                />
              )}
            </Field>
            <Field label={s.slotSize}>
              {({ id, describedBy }) => (
                <select
                  id={id}
                  aria-describedby={describedBy}
                  value={draft.slot}
                  onChange={(e) => set('slot')(e.target.value)}
                >
                  {SLOT_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <FormStatus error={error} saved={saved} />
          <div>
            <Button variant="primary" type="submit" disabled={saving}>
              {saving ? strings.common.saving : strings.common.save}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
