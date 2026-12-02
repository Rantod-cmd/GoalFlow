import { formatTime, localDate } from '../../lib/time.ts';
import { strings } from '../../strings.ts';

const s = strings.calendar;

export type BusyEvent = {
  starts_at: string;
  ends_at: string;
  title: string;
  all_day: boolean;
  calendar: string;
};

// Events from the user's calendars on one day, shown next to the plan so it is clear why some
// times have no work.
export function CalendarBusyList({
  events,
  day,
  timeZone,
}: {
  events: BusyEvent[];
  day: string;
  timeZone: string;
}) {
  const onDay = events.filter((e) => localDate(e.starts_at, timeZone) === day);
  if (onDay.length === 0) return null;
  return (
    <div className="calendar-busy">
      <h3 className="subsection-title">{s.busyTitle}</h3>
      <ul className="rows">
        {onDay.map((event) => (
          <li key={`${event.starts_at}-${event.title}`} className="row calendar-busy-row">
            <span className="row-time">
              {event.all_day
                ? s.allDay
                : `${formatTime(event.starts_at, timeZone)}–${formatTime(event.ends_at, timeZone)}`}
            </span>
            <span className="row-main">
              {event.title}
              <span className="job-status">{event.calendar}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
