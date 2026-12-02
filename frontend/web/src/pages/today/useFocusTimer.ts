import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../lib/api.ts';
import type { RunningTimer } from '../../lib/types.ts';
import { strings } from '../../strings.ts';

// Focus and break timers (ADR 0011). The user always presses Start; when a timer ends the app only
// alerts. A focus block is a running time log on the server; a break lives only on this device.
export type Phase =
  | { kind: 'idle' }
  | { kind: 'focus'; endsAt: number }
  | { kind: 'focus_done' }
  | { kind: 'break'; endsAt: number }
  | { kind: 'break_done' };

const BREAK_KEY = 'goalflow.breakEndsAt';

function readSavedBreak(): number | null {
  try {
    const value = Number(localStorage.getItem(BREAK_KEY));
    return value > Date.now() ? value : null;
  } catch {
    return null;
  }
}

function saveBreak(endsAt: number | null) {
  try {
    if (endsAt === null) localStorage.removeItem(BREAK_KEY);
    else localStorage.setItem(BREAK_KEY, String(endsAt));
  } catch {
    // Storage can be unavailable; the break still runs for this session.
  }
}

function notify(title: string, body: string) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  new Notification(title, { body });
}

function askNotificationPermission() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    void Notification.requestPermission();
  }
}

type Options = {
  timer: RunningTimer | null;
  focusMinutes: number;
  breakMinutes: number;
  onChanged: () => void;
};

export function useFocusTimer({ timer, focusMinutes, breakMinutes, onChanged }: Options) {
  const [phase, setPhase] = useState<Phase>(() => {
    const savedBreak = readSavedBreak();
    return savedBreak ? { kind: 'break', endsAt: savedBreak } : { kind: 'idle' };
  });
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A focus block running on the server (started here or on another device) drives the phase.
  useEffect(() => {
    if (timer) {
      setPhase({ kind: 'focus', endsAt: Date.parse(timer.started_at) + focusMinutes * 60_000 });
    } else {
      setPhase((current) => (current.kind === 'focus' ? { kind: 'idle' } : current));
    }
  }, [timer, focusMinutes]);

  // Stops the running focus block. maxMinutes caps the recorded time when the countdown ran out,
  // so a block stopped late (app closed or asleep) does not count extra time.
  const stopOnServer = useCallback(
    async (maxMinutes?: number) => {
      try {
        await api.post('/v1/timers/stop', maxMinutes ? { max_minutes: maxMinutes } : {});
      } catch (e) {
        // Already stopped elsewhere is fine; anything else is shown.
        if (!(e instanceof ApiError && (e.status === 404 || e.status === 409))) {
          setError(
            e instanceof ApiError && e.code === 'network' ? strings.errors.network : strings.errors.server,
          );
        }
      }
      onChanged();
    },
    [onChanged],
  );

  // One clock for every countdown; also notices when a timer ends. Without a running timer it
  // still ticks every 30 s so the timeline and greeting keep up with the time.
  useEffect(() => {
    const running = phase.kind === 'focus' || phase.kind === 'break';
    const id = window.setInterval(() => setNow(Date.now()), running ? 1000 : 30_000);
    return () => window.clearInterval(id);
  }, [phase.kind]);

  useEffect(() => {
    if (phase.kind === 'focus' && now >= phase.endsAt) {
      setPhase({ kind: 'focus_done' });
      notify(strings.today.notifyFocusDone, strings.today.notifyFocusDoneBody);
      void stopOnServer(focusMinutes);
    }
    if (phase.kind === 'break' && now >= phase.endsAt) {
      saveBreak(null);
      setPhase({ kind: 'break_done' });
      notify(strings.today.notifyBreakDone, strings.today.notifyBreakDoneBody);
    }
  }, [now, phase, stopOnServer, focusMinutes]);

  async function startFocus(taskId: string | null) {
    askNotificationPermission();
    setBusy(true);
    setError(null);
    try {
      saveBreak(null);
      const log = await api.post<RunningTimer>('/v1/timers/start', { task_id: taskId });
      setNow(Date.now());
      setPhase({ kind: 'focus', endsAt: Date.parse(log.started_at) + focusMinutes * 60_000 });
      onChanged();
    } catch (e) {
      // A timer already running (started on another device) is picked up by the reload.
      if (e instanceof ApiError && e.status === 409) onChanged();
      else
        setError(
          e instanceof ApiError && e.code === 'network' ? strings.errors.network : strings.errors.server,
        );
    } finally {
      setBusy(false);
    }
  }

  async function stopFocus() {
    setBusy(true);
    setPhase({ kind: 'idle' });
    await stopOnServer();
    setBusy(false);
  }

  function startBreak() {
    const endsAt = Date.now() + breakMinutes * 60_000;
    saveBreak(endsAt);
    setNow(Date.now());
    setPhase({ kind: 'break', endsAt });
  }

  function skipBreak() {
    saveBreak(null);
    setPhase({ kind: 'idle' });
  }

  return { phase, now, busy, error, startFocus, stopFocus, startBreak, skipBreak };
}
