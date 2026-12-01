import { CalendarDays, Cpu, House, LogOut, Settings, Sparkles, Target, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { useAuth } from '../auth/AuthProvider.tsx';
import { useAnnounce } from '../lib/announce.ts';
import { desktop, type WorkerState } from '../lib/desktop.ts';
import { strings } from '../strings.ts';

const NAV = [
  { to: '/', label: strings.nav.today, end: true, Icon: House },
  { to: '/goals', label: strings.nav.goals, end: false, Icon: Target },
  { to: '/schedule', label: strings.nav.schedule, end: false, Icon: CalendarDays },
  { to: '/review', label: strings.nav.review, end: false, Icon: Sparkles },
];

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

// The desktop app's local AI worker state. Shown only inside the desktop app.
function LocalAiStatus() {
  const [state, setState] = useState<WorkerState | null>(null);
  useEffect(() => {
    if (!desktop) return;
    void desktop.getWorkerState().then(setState);
    return desktop.onWorkerState(setState);
  }, []);
  if (!state || state === 'signed_out') return null;
  const hint = state === 'no_local_ai' ? strings.localAi.no_local_aiHint : undefined;
  return (
    <span className={`local-ai local-ai-${state}`} role="status" title={hint}>
      <Cpu size={16} aria-hidden="true" />
      {strings.localAi[state]}
    </span>
  );
}

export function BrandMark() {
  return (
    <span className="brand">
      <img className="brand-mark" src="/logo-mark.png" alt="" width={32} height={32} />
      {strings.appName}
    </span>
  );
}

// The signed-in frame: top bar with the wordmark, main navigation, connection state, and sign out.
// The page name for the window title, from the first part of the path.
function pageName(pathname: string): string {
  const section = pathname.split('/')[1] ?? '';
  const names: Record<string, string> = {
    '': strings.nav.today,
    goals: strings.nav.goals,
    schedule: strings.nav.schedule,
    review: strings.nav.review,
    settings: strings.nav.settings,
  };
  return names[section] ?? strings.nav.today;
}

// Sets the window title for each page and, after the user moves to another page, puts keyboard
// focus at the start of the new content so screen readers read it.
function usePageChange() {
  const { pathname } = useLocation();
  const section = pathname.split('/')[1] ?? '';
  const first = useRef(true);
  useEffect(() => {
    document.title = `${pageName(pathname)} – GoalFlow`;
  }, [pathname]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    document.getElementById('main')?.focus();
  }, [section]);
}

export function AppShell() {
  const { signOut, session } = useAuth();
  const online = useOnline();
  usePageChange();
  useAnnounce(online ? null : strings.status.offline);

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        {strings.nav.skip}
      </a>
      <header className="topbar">
        <BrandMark />
        <nav aria-label={strings.nav.label}>
          <ul className="tabs">
            {NAV.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end} className="tab">
                  <item.Icon size={17} strokeWidth={2} aria-hidden="true" />
                  <span className="tab-label">{item.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="topbar-end">
          <LocalAiStatus />
          {!online && (
            <span className="offline" title={strings.status.offlineDetail}>
              <WifiOff size={16} aria-hidden="true" />
              {strings.status.offline}
            </span>
          )}
          <NavLink
            to="/settings"
            className="icon-btn round"
            aria-label={strings.nav.settings}
            title={strings.nav.settings}
          >
            <Settings size={18} aria-hidden="true" />
          </NavLink>
          <span className="avatar" title={session?.user.email ?? ''} aria-hidden="true">
            {(session?.user.email ?? 'G').slice(0, 1).toUpperCase()}
          </span>
          <span className="visually-hidden">{session?.user.email}</span>
          <button
            className="icon-btn round"
            onClick={() => void signOut()}
            aria-label={strings.nav.signOut}
            title={strings.nav.signOut}
          >
            <LogOut size={18} aria-hidden="true" />
          </button>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
