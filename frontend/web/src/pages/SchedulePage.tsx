import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { FormStatus } from '../components/form.tsx';
import { Button, RetryButton, StateMessage } from '../components/ui.tsx';
import { api, ApiError, errorMessage } from '../lib/api.ts';
import { useAutoReschedule } from '../lib/autoReschedule.ts';
import { addDays, formatDay, formatDayShort, formatMinutes, formatTime, localDate } from '../lib/time.ts';
import type { ScheduleItem } from '../lib/types.ts';
import { strings } from '../strings.ts';
import { CalendarBusyList, type BusyEvent } from './schedule/CalendarBusyList.tsx';
import { PlanExplanation } from './schedule/PlanExplanation.tsx';
import { Timeline } from './today/Timeline.tsx';

const s = strings.schedule;
const DAYS = 7;

type Item = ScheduleItem & { version: number };
type Issue = { task_id: string | null; task_title?: string | null; code: string };
type Proposal = {
  plan: { id: string; status: string };
  items: Item[];
  issues: Issue[];
  diff: { added: string[]; moved: string[]; removed: string[] };
};

// Task titles by id, from the proposal's blocks and issues.
function taskTitles(proposal: Proposal): Record<string, string> {
  const titles: Record<string, string> = {};
  for (const item of proposal.items)
    if (item.task_id && item.task_title) titles[item.task_id] = item.task_title;
  for (const issue of proposal.issues)
    if (issue.task_id && issue.task_title) titles[issue.task_id] = issue.task_title;
  return titles;
}

const workMinutes = (items: Item[]) =>
  items
    .filter((i) => i.kind === 'work')
    .reduce((sum, i) => sum + (Date.parse(i.end_at) - Date.parse(i.start_at)) / 60000, 0);

// The next 7 days: the plan in effect, a way to make a new proposal, and the proposal's review
// (diff, what did not fit, accept or discard). Locking a block keeps it in place on replans.
export function SchedulePage() {
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const [needsProfile, setNeedsProfile] = useState(false);
  const [current, setCurrent] = useState<Item[] | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [calendarBusy, setCalendarBusy] = useState<BusyEvent[]>([]);
  const [loadedFrom, setLoadedFrom] = useState<string | null>(null);

  const today = timeZone ? localDate(now, timeZone) : null;
  const days = today ? Array.from({ length: DAYS }, (_, i) => addDays(today, i)) : [];

  const loadCurrent = useCallback(async (zone: string) => {
    const from = localDate(Date.now(), zone);
    const result = await api.get<{ items: Item[] }>(
      `/v1/schedules?from=${from}&to=${addDays(from, DAYS - 1)}`,
    );
    setCurrent(result.items);
    setLoadedFrom(from);
    // Busy times from the user's calendars are extra information; the page works without them.
    try {
      const busy = await api.get<{ items: BusyEvent[] }>(
        `/v1/calendar/busy?from=${from}&to=${addDays(from, DAYS - 1)}`,
      );
      setCalendarBusy(busy.items);
    } catch {
      setCalendarBusy([]);
    }
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const profile = await api.get<{ timezone: string }>('/v1/profile');
      setTimeZone(profile.timezone);
      setSelectedDay((day) => day ?? localDate(Date.now(), profile.timezone));
      await loadCurrent(profile.timezone);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'profile_not_configured') setNeedsProfile(true);
      else setError(errorMessage(e));
    }
  }, [loadCurrent]);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [load]);

  useAutoReschedule(load);

  // Left open past midnight: load the new 7 days and move the selected day off a past date.
  useEffect(() => {
    if (!timeZone || !today || !loadedFrom || today === loadedFrom) return;
    setSelectedDay((day) => (day && day >= today ? day : today));
    void loadCurrent(timeZone).catch((e) => setError(errorMessage(e)));
  }, [timeZone, today, loadedFrom, loadCurrent]);

  async function generate(mode: 'new' | 'reschedule') {
    if (!today) return;
    setBusy(mode);
    setError(null);
    setNotice(null);
    try {
      setProposal(
        await api.post<Proposal>('/v1/schedules/generate', {
          range_start: today,
          range_end: addDays(today, DAYS - 1),
          mode,
        }),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function accept() {
    if (!proposal || !timeZone) return;
    setBusy('accept');
    setError(null);
    try {
      await api.post(`/v1/schedules/${proposal.plan.id}/accept`);
      setProposal(null);
      setNotice(s.accepted);
      await loadCurrent(timeZone);
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'stale_plan' ? s.stale : errorMessage(e));
      if (e instanceof ApiError && e.code === 'stale_plan') setProposal(null);
    } finally {
      setBusy(null);
    }
  }

  async function reject() {
    if (!proposal) return;
    setBusy('reject');
    try {
      await api.post(`/v1/schedules/${proposal.plan.id}/reject`);
    } catch {
      // A discarded proposal that fails to reject simply expires; nothing to show.
    }
    setProposal(null);
    setBusy(null);
  }

  async function toggleLock(item: Item) {
    if (!timeZone) return;
    setError(null);
    try {
      await api.patch(`/v1/schedule-items/${item.id}`, { locked: !item.locked }, item.version);
    } catch (e) {
      setError(errorMessage(e));
    }
    await loadCurrent(timeZone);
  }

  if (needsProfile) {
    return (
      <div className="page">
        <h1 className="page-title">{s.title}</h1>
        <StateMessage
          action={
            <Link to="/settings" className="link">
              {strings.today.profileMissingAction}
            </Link>
          }
        >
          {s.needsProfile}
        </StateMessage>
      </div>
    );
  }

  if (!timeZone || current === null) {
    return (
      <div className="page">
        <h1 className="page-title">{s.title}</h1>
        {error ? (
          <StateMessage tone="error" action={<RetryButton onClick={() => void load()} />}>
            {error}
          </StateMessage>
        ) : (
          <StateMessage>{strings.status.loading}</StateMessage>
        )}
      </div>
    );
  }

  const shown = proposal ? proposal.items : current;
  const day = selectedDay ?? today ?? days[0] ?? '';
  const dayItems = shown.filter((item) => localDate(item.start_at, timeZone) === day);

  return (
    <div className="page schedule-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{s.title}</h1>
          <p className="muted">{s.rangeLabel(formatDay(days[0] ?? ''), formatDay(days[DAYS - 1] ?? ''))}</p>
        </div>
        <div className="schedule-actions">
          <div className="actions-inline">
            <Button variant="primary" onClick={() => void generate('new')} disabled={busy !== null}>
              {busy === 'new' ? s.generating : s.planWeek}
            </Button>
            <Button
              onClick={() => void generate('reschedule')}
              disabled={busy !== null}
              aria-describedby="fit-missed-hint"
            >
              {busy === 'reschedule' ? s.generating : s.fitMissed}
            </Button>
          </div>
          <p id="fit-missed-hint" className="action-hint">
            {s.fitMissedHint}
          </p>
        </div>
      </div>

      <FormStatus error={error} saved={notice} />

      {proposal && (
        <section className="proposal" aria-labelledby="proposal-heading">
          <div>
            <h2 id="proposal-heading" className="section-title">
              {s.proposalTitle}
            </h2>
            <p>
              {s.diff(proposal.diff.added.length, proposal.diff.moved.length, proposal.diff.removed.length)}
            </p>
            <p className="muted">{s.proposalIntro}</p>
          </div>
          {proposal.issues.length > 0 && (
            <div>
              <h3 className="subsection-title">{s.issuesTitle}</h3>
              <ul className="issues">
                {proposal.issues.map((issue, i) => (
                  <li key={`${issue.task_id}-${issue.code}-${i}`}>
                    <span className="issue-task">{issue.task_title ?? strings.today.untitledTask}</span>
                    <span className="muted">{strings.issues[issue.code] ?? strings.issues.unknown}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="actions-inline">
            <Button variant="primary" onClick={() => void accept()} disabled={busy !== null}>
              {busy === 'accept' ? s.accepting : s.accept}
            </Button>
            <Button variant="quiet" onClick={() => void reject()} disabled={busy !== null}>
              {s.reject}
            </Button>
          </div>
          <PlanExplanation key={proposal.plan.id} planId={proposal.plan.id} titles={taskTitles(proposal)} />
        </section>
      )}

      <div role="group" aria-label={s.daysLabel} className="day-tabs">
        {days.map((d) => {
          const minutes = workMinutes(shown.filter((item) => localDate(item.start_at, timeZone) === d));
          return (
            <button
              key={d}
              type="button"
              className="day-tab"
              aria-pressed={d === day}
              onClick={() => setSelectedDay(d)}
            >
              <span className="day-tab-name">{formatDayShort(d)}</span>
              <span className="day-tab-minutes">{minutes > 0 ? formatMinutes(minutes) : '—'}</span>
            </button>
          );
        })}
      </div>

      <div className="schedule-columns">
        <section className="day" aria-labelledby="schedule-day-heading">
          <h2 id="schedule-day-heading" className="section-title">
            {proposal ? s.proposalTitle : s.current} · {formatDay(day)}
          </h2>
          <Timeline items={dayItems} timeZone={timeZone} now={now} activeItemId={null} />
          {dayItems.length === 0 && (
            <p className="muted day-empty">{shown.length === 0 && !proposal ? s.noPlan : s.dayEmpty}</p>
          )}
          <CalendarBusyList events={calendarBusy} day={day} timeZone={timeZone} />
        </section>

        {!proposal && dayItems.some((i) => i.kind === 'work') && (
          <section aria-labelledby="blocks-heading">
            <h2 id="blocks-heading" className="section-title">
              {s.blocksTitle}
            </h2>
            <ul className="rows">
              {dayItems
                .filter((item) => item.kind === 'work')
                .map((item) => (
                  <li key={item.id} className="row block-row">
                    <span className="row-time">
                      {formatTime(item.start_at, timeZone)}–{formatTime(item.end_at, timeZone)}
                    </span>
                    <span className="row-main">{item.task_title}</span>
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={item.locked}
                        onChange={() => void toggleLock(item)}
                        aria-label={s.lock(item.task_title ?? '')}
                      />
                      <span aria-hidden="true">{s.locked}</span>
                    </label>
                  </li>
                ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
