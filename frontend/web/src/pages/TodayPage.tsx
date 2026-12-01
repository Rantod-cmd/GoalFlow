import { AlertCircle, BarChart3, CalendarDays, ListTodo } from 'lucide-react';
import { Link } from 'react-router';
import { Card, RetryButton, StateMessage } from '../components/ui.tsx';
import { formatDay, formatMinutes, formatShortDate, minuteOfDay } from '../lib/time.ts';
import type { Dashboard } from '../lib/types.ts';
import { strings } from '../strings.ts';
import { GoalList } from './today/GoalList.tsx';
import { NextBlock } from './today/NextBlock.tsx';
import { Timeline } from './today/Timeline.tsx';
import { useDashboard } from './today/useDashboard.ts';
import { useFocusTimer } from './today/useFocusTimer.ts';

const t = strings.today;
const ICON = { size: 15, strokeWidth: 2, 'aria-hidden': true } as const;

// The Daily Focus Dashboard: a board of cards. The next block (dark card) with Start focus, today's
// numbers, today's plan, one card per goal, open tasks, and what did not fit.
export function TodayPage() {
  const { data, error, loading, reload } = useDashboard();

  if (loading && !data) {
    return (
      <div className="page">
        <StateMessage>{strings.status.loading}</StateMessage>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="page">
        <StateMessage tone="error" action={<RetryButton onClick={reload} />}>
          {error ?? strings.errors.server}
        </StateMessage>
      </div>
    );
  }
  return <TodayView data={data} error={error} reload={reload} />;
}

export function TodayView({
  data,
  error,
  reload,
}: {
  data: Dashboard;
  error: string | null;
  reload: () => void;
}) {
  const rhythm = data.rhythm;
  const timer = useFocusTimer({
    timer: data.timer,
    focusMinutes: rhythm?.focus_block_minutes ?? 50,
    breakMinutes: rhythm?.break_minutes ?? 10,
    onChanged: reload,
  });
  const now = timer.now;
  const hour = Math.floor(minuteOfDay(now, data.timezone) / 60);

  return (
    <div className="page today">
      <header className="page-head">
        <div>
          <h1 className="page-title">{t.greeting(hour)}</h1>
          <p className="muted">{formatDay(data.date)}</p>
        </div>
      </header>

      {error && (
        <div className="banner" role="alert">
          <span>{error}</span>
          <RetryButton onClick={reload} />
        </div>
      )}

      {!rhythm && (
        <StateMessage
          title={t.profileMissingTitle}
          action={
            <Link to="/settings" className="btn btn-primary">
              <span>{t.profileMissingAction}</span>
            </Link>
          }
        >
          {t.profileMissing}
        </StateMessage>
      )}

      <div className="board">
        <div className="board-col">
          <NextBlock
            nextItem={data.next_item}
            goalTitle={data.next_goal_title}
            hasPlan={data.schedule.some((item) => item.kind === 'work')}
            timeZone={data.timezone}
            breakMinutes={rhythm?.break_minutes ?? 10}
            timer={timer}
          />

          <Card
            className="card-sofar"
            icon={<BarChart3 {...ICON} />}
            title={t.soFar}
            headingId="sofar-heading"
          >
            <dl className="stats">
              <div>
                <dt>{t.planned}</dt>
                <dd>
                  {formatMinutes(data.summary.planned_minutes)}
                  {rhythm && (
                    <span className="stat-sub">
                      {t.ofLimit(formatMinutes(rhythm.max_daily_work_minutes))}
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt>{t.focused}</dt>
                <dd>{formatMinutes(data.summary.logged_minutes)}</dd>
              </div>
              <div>
                <dt>{t.done}</dt>
                <dd>{data.summary.tasks_done}</dd>
              </div>
            </dl>
          </Card>
        </div>

        <div className="board-col">
          <Card
            className="card-plan"
            icon={<CalendarDays {...ICON} />}
            title={t.dayTitle}
            headingId="day-heading"
          >
            <Timeline
              items={data.schedule}
              timeZone={data.timezone}
              now={now}
              activeItemId={timer.phase.kind === 'focus' ? (data.next_item?.id ?? null) : null}
            />
            {data.schedule.length === 0 && <p className="muted">{t.dayEmpty}</p>}
          </Card>

          <Card
            className="card-open"
            icon={<ListTodo {...ICON} />}
            title={t.alsoOpen}
            headingId="open-heading"
          >
            {data.focus_tasks.length === 0 ? (
              <p className="muted">{t.alsoOpenEmpty}</p>
            ) : (
              <ul className="tasks">
                {data.focus_tasks.map((task) => (
                  <li key={task.id}>
                    <span>{task.title}</span>
                    {task.due_at && (
                      <span className="muted">{t.due(formatShortDate(task.due_at, data.timezone))}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="board-col">
          <GoalList goals={data.goals} />

          <Card
            className="card-fit"
            icon={<AlertCircle {...ICON} />}
            title={t.didntFit}
            headingId="fit-heading"
          >
            {data.issues.length === 0 ? (
              <p className="muted">{t.allFits}</p>
            ) : (
              <ul className="issues">
                {data.issues.map((issue, i) => (
                  <li key={`${issue.task_id}-${issue.code}-${i}`}>
                    <span className="issue-task">{issue.task_title ?? t.untitledTask}</span>
                    <span className="muted">{strings.issues[issue.code] ?? strings.issues.unknown}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
