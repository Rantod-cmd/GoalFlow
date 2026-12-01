import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthProvider.tsx';
import { Button } from '../components/ui.tsx';
import { BrandMark } from '../layout/AppShell.tsx';
import type { ScheduleItem } from '../lib/types.ts';
import { strings } from '../strings.ts';
import { Timeline } from './today/Timeline.tsx';

const s = strings.signIn;

// An illustrative day for the sign-in screen, drawn with the real day grid. Decorative only.
const ART_DAY = '2026-01-05';
const artItem = (
  id: string,
  title: string | null,
  from: string,
  to: string,
  goal?: { id: string; type: string },
  status = 'todo',
): ScheduleItem => ({
  id,
  task_id: title ? id : null,
  task_title: title,
  task_status: title ? status : null,
  goal_id: goal?.id ?? null,
  goal_type: goal?.type ?? null,
  kind: title ? 'work' : 'break',
  start_at: `${ART_DAY}T${from}:00Z`,
  end_at: `${ART_DAY}T${to}:00Z`,
  locked: false,
});
const ART_ITEMS = [
  artItem('a', 'Thesis', '09:00', '09:50', { id: 'g1', type: 'project' }, 'done'),
  artItem('b', null, '09:50', '10:00'),
  artItem('c', 'Spanish', '10:00', '10:50', { id: 'g2', type: 'learning' }),
  artItem('d', null, '10:50', '11:00'),
  artItem('e', 'Portfolio', '13:30', '14:20', { id: 'g3', type: 'project' }),
  artItem('f', null, '14:20', '14:30'),
  artItem('g', 'Reading', '14:30', '15:10', { id: 'g4', type: 'habit' }),
];
const ART_NOW = Date.parse(`${ART_DAY}T10:20:00Z`);

// Email and password sign-in, with a switch to create an account.
export function SignInPage() {
  const auth = useAuth();
  const [mode, setMode] = useState<'sign_in' | 'sign_up'>('sign_in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    if (mode === 'sign_in') {
      const ok = await auth.signIn(email.trim(), password);
      if (!ok) setMessage({ tone: 'error', text: s.failed });
    } else {
      const result = await auth.signUp(email.trim(), password);
      if (result === 'failed') setMessage({ tone: 'error', text: s.signUpFailed });
      if (result === 'confirm_email') {
        setMessage({ tone: 'info', text: s.checkEmail });
        setMode('sign_in');
      }
    }
    setBusy(false);
  }

  const signingUp = mode === 'sign_up';

  useEffect(() => {
    document.title = `${signingUp ? s.signUpTitle : s.title} – GoalFlow`;
  }, [signingUp]);

  return (
    <div className="signin">
      <main className="signin-panel">
        <BrandMark />
        <h1 className="signin-title">{signingUp ? s.signUpTitle : s.title}</h1>
        <p className="muted">{s.intro}</p>

        {!auth.configured ? (
          <p className="inline-error" role="alert">
            {s.notConfigured}
          </p>
        ) : (
          <form onSubmit={submit} className="form" noValidate>
            <label className="field">
              <span>{s.email}</span>
              <input
                type="email"
                autoComplete="email"
                required
                aria-invalid={message?.tone === 'error' || undefined}
                aria-describedby={message ? 'signin-message' : undefined}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label className="field">
              <span>{s.password}</span>
              <input
                type="password"
                autoComplete={signingUp ? 'new-password' : 'current-password'}
                required
                minLength={signingUp ? 8 : undefined}
                aria-invalid={message?.tone === 'error' || undefined}
                aria-describedby={
                  [signingUp ? 'password-hint' : '', message ? 'signin-message' : '']
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {signingUp && (
                <span id="password-hint" className="field-hint">
                  {s.passwordHint}
                </span>
              )}
            </label>
            {message && (
              <p
                id="signin-message"
                className={message.tone === 'error' ? 'inline-error' : 'inline-info'}
                role={message.tone === 'error' ? 'alert' : 'status'}
              >
                {message.text}
              </p>
            )}
            <Button variant="primary" type="submit" disabled={busy || !email || !password}>
              {signingUp ? (busy ? s.signUpSubmitting : s.signUpSubmit) : busy ? s.submitting : s.submit}
            </Button>
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setMode(signingUp ? 'sign_in' : 'sign_up');
                setMessage(null);
              }}
            >
              {signingUp ? s.haveAccount : s.createAccount}
            </button>
          </form>
        )}
      </main>
      <div className="signin-art" aria-hidden="true">
        <p className="signin-art-title">{s.artTitle}</p>
        <div className="signin-art-day">
          <Timeline items={ART_ITEMS} timeZone="UTC" now={ART_NOW} activeItemId={null} />
        </div>
      </div>
    </div>
  );
}
