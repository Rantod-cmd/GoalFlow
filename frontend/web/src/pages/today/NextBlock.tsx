import { Clock, Coffee, Play, Square } from 'lucide-react';
import { Button } from '../../components/ui.tsx';
import { useAnnounce } from '../../lib/announce.ts';
import { formatCountdown, formatTime } from '../../lib/time.ts';
import type { ScheduleItem } from '../../lib/types.ts';
import { strings } from '../../strings.ts';
import type { useFocusTimer } from './useFocusTimer.ts';

type Props = {
  nextItem: ScheduleItem | null;
  goalTitle: string | null;
  hasPlan: boolean;
  timeZone: string;
  breakMinutes: number;
  timer: ReturnType<typeof useFocusTimer>;
};

const ICON = { size: 18, strokeWidth: 2, 'aria-hidden': true } as const;

// The left column of Today: the next block or the running countdown, with the one action that matters.
export function NextBlock({ nextItem, goalTitle, hasPlan, timeZone, breakMinutes, timer }: Props) {
  const { phase, now, busy } = timer;
  const t = strings.today;
  useAnnounce(phase.kind === 'focus_done' ? t.focusDone : phase.kind === 'break_done' ? t.breakDone : null);

  if (phase.kind === 'focus' || phase.kind === 'break') {
    const isFocus = phase.kind === 'focus';
    return (
      <section className="card card-next" aria-labelledby="next-heading">
        <h2 id="next-heading" className="chip">
          <Clock size={15} aria-hidden="true" />
          {isFocus ? t.focusRunning : t.breakRunning}
        </h2>
        <p className="numeral" role="timer" aria-live="off">
          {formatCountdown(phase.endsAt - now)}
        </p>
        <p className="next-title">{isFocus ? (nextItem?.task_title ?? t.focusTitle) : t.breakTitle}</p>
        <p className="next-meta">{t.timeLeft}</p>
        <div className="actions">
          {isFocus ? (
            <Button onClick={timer.stopFocus} disabled={busy} icon={<Square {...ICON} />}>
              {t.stopFocus}
            </Button>
          ) : (
            <Button onClick={timer.skipBreak}>{t.skipBreak}</Button>
          )}
        </div>
      </section>
    );
  }

  if (phase.kind === 'focus_done') {
    return (
      <section className="card card-next" aria-labelledby="next-heading">
        <h2 id="next-heading" className="chip">
          <Clock size={15} aria-hidden="true" />
          {t.focusTitle}
        </h2>
        <p className="next-message">{t.focusDone}</p>
        <div className="actions">
          <Button variant="primary" onClick={timer.startBreak} icon={<Coffee {...ICON} />}>
            {t.startBreak(breakMinutes)}
          </Button>
          <Button variant="quiet" onClick={timer.skipBreak}>
            {t.skipBreak}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className="card card-next" aria-labelledby="next-heading">
      <h2 id="next-heading" className="chip">
        <Clock size={15} aria-hidden="true" />
        {t.next}
      </h2>
      {phase.kind === 'break_done' && <p className="next-message">{t.breakDone}</p>}
      {nextItem ? (
        <>
          <p className="numeral">{formatTime(nextItem.start_at, timeZone)}</p>
          <p className="next-title">{nextItem.task_title}</p>
          {goalTitle && <p className="next-goal">{goalTitle}</p>}
          <p className="next-meta">
            {formatTime(nextItem.start_at, timeZone)}–{formatTime(nextItem.end_at, timeZone)}
          </p>
        </>
      ) : (
        <>
          <p className="next-title">{hasPlan ? t.nothingNext : t.nothingPlanned}</p>
          <p className="next-meta">{hasPlan ? t.nothingNextDetail : t.nothingPlannedDetail}</p>
        </>
      )}
      <div className="actions">
        <Button
          variant="primary"
          onClick={() => timer.startFocus(nextItem?.task_id ?? null)}
          disabled={busy}
          icon={<Play {...ICON} />}
        >
          {busy ? t.starting : t.startFocus}
        </Button>
      </div>
      {timer.error && (
        <p className="inline-error" role="alert">
          {timer.error}
        </p>
      )}
    </section>
  );
}
