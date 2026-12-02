import { useEffect } from 'react';
import { api } from './api.ts';

const MIN_GAP_MS = 5 * 60_000;
let lastRun = 0;

// Asks the server to move missed work when the user allowed automatic rescheduling. The server
// decides whether it is allowed. At most once every 5 minutes; errors are ignored.
// Returns true when the plan changed.
export async function runAutoReschedule(): Promise<boolean> {
  const now = Date.now();
  if (now - lastRun < MIN_GAP_MS) return false;
  lastRun = now;
  try {
    const result = await api.post<{ applied?: boolean }>('/v1/schedules/auto-reschedule');
    return result?.applied === true;
  } catch {
    return false;
  }
}

// For tests: forget the last run so the next call goes to the server.
export function resetAutoReschedule() {
  lastRun = 0;
}

// Runs automatic rescheduling when the page opens and when the window regains focus, and calls
// onApplied when the plan changed.
export function useAutoReschedule(onApplied: () => void) {
  useEffect(() => {
    let active = true;
    const run = async () => {
      if ((await runAutoReschedule()) && active) onApplied();
    };
    void run();
    const onFocus = () => void run();
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
    };
  }, [onApplied]);
}
