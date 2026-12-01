import { useId, type ReactNode } from 'react';
import { useAnnounce } from '../lib/announce.ts';
import type { FieldError } from '../lib/api.ts';
import { strings } from '../strings.ts';

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

// The message for one field from an API validation error, if any.
export function fieldError(errors: FieldError[], path: string): string | undefined {
  return errors.find((e) => e.path === path)?.message;
}

type FieldProps = {
  label: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  children: (props: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
};

// A labelled form control with an optional hint and error message linked for screen readers.
export function Field({ label, hint, error, optional, children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field${error ? ' has-error' : ''}`}>
      <label htmlFor={id}>
        {label}
        {optional && <span className="field-optional"> ({strings.common.optional})</span>}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {hint && (
        <span id={hintId} className="field-hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={errorId} className="field-error">
          {error}
        </span>
      )}
    </div>
  );
}

// A checkbox drawn as a ruled square, with its label to the right.
export function Checkbox({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="checkbox">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

// Seven day toggles in one row (Mon to Sun).
export function WeekdayPicker({
  legend,
  value,
  onChange,
  error,
}: {
  legend: string;
  value: string[];
  onChange: (days: string[]) => void;
  error?: string;
}) {
  const errorId = useId();
  const toggle = (day: string) =>
    onChange(
      value.includes(day)
        ? value.filter((d) => d !== day)
        : WEEKDAYS.filter((d) => value.includes(d) || d === day),
    );
  return (
    <fieldset
      className={`weekdays${error ? ' has-error' : ''}`}
      aria-describedby={error ? errorId : undefined}
      aria-invalid={error ? true : undefined}
    >
      <legend>{legend}</legend>
      <div className="weekday-row">
        {WEEKDAYS.map((day) => (
          <label key={day} className="weekday">
            <input type="checkbox" checked={value.includes(day)} onChange={() => toggle(day)} />
            <span>{strings.weekdays[day]}</span>
          </label>
        ))}
      </div>
      {error && (
        <span id={errorId} className="field-error" role="alert">
          {error}
        </span>
      )}
    </fieldset>
  );
}

// A small status line under a form: saved, or the error.
export function FormStatus({ error, saved }: { error: string | null; saved?: string | null }) {
  useAnnounce(error ? null : saved);
  if (error) {
    return (
      <p className="inline-error" role="alert">
        {error}
      </p>
    );
  }
  if (saved) {
    return <p className="form-saved">{saved}</p>;
  }
  return null;
}
