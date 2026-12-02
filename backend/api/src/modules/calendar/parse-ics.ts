import ICAL from 'ical.js';
import { localToUtc } from '@goalflow/scheduler';

export type BusyEvent = { start: number; end: number; title: string; allDay: boolean };

const MAX_EVENTS = 5000;
const MAX_OCCURRENCES_PER_EVENT = 1000;
// A daily meeting that started years ago has thousands of past occurrences before the window.
const MAX_STEPS_PER_EVENT = 50_000;

// An iCal time as a UTC instant. Dates without a time zone ("floating" times and all-day dates)
// are read in the user's own time zone, not the server's.
function toInstant(time: ICAL.Time, userTimeZone: string): number {
  const zone = time.zone?.tzid;
  const date = `${time.year}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}`;
  const minute = time.isDate ? 0 : time.hour * 60 + time.minute;
  if (zone && zone !== 'floating' && (zone === 'UTC' || ICAL.TimezoneService.has(zone))) {
    return time.toJSDate().getTime();
  }
  // A named zone the file does not describe (no VTIMEZONE) shows up as floating with its name in
  // `timezone`: use it if it is a known zone. Otherwise (and for all-day dates) the user's zone.
  const named = time.isDate ? undefined : (time as unknown as { timezone?: string }).timezone;
  return localToUtc(named && isKnownTimeZone(named) ? named : userTimeZone, date, minute);
}

function isKnownTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function isFree(event: ICAL.Event): boolean {
  const status = String(event.component.getFirstPropertyValue('status') ?? '').toUpperCase();
  const transp = String(event.component.getFirstPropertyValue('transp') ?? '').toUpperCase();
  return status === 'CANCELLED' || transp === 'TRANSPARENT';
}

// Reads the busy times between `from` and `to` from an iCal file: single events, repeating events
// (with their moved or cancelled occurrences), all-day events (flagged). Free and cancelled events
// are skipped. Event titles are cut to 200 characters.
export function parseBusy(text: string, from: number, to: number, userTimeZone: string): BusyEvent[] {
  const root = new ICAL.Component(ICAL.parse(text));
  for (const zone of root.getAllSubcomponents('vtimezone')) {
    ICAL.TimezoneService.register(new ICAL.Timezone(zone));
  }

  const masters = new Map<string, ICAL.Event>();
  const overrides: ICAL.Event[] = [];
  for (const component of root.getAllSubcomponents('vevent')) {
    const event = new ICAL.Event(component);
    if (event.isRecurrenceException()) overrides.push(event);
    else masters.set(event.uid, event);
  }
  for (const override of overrides) masters.get(override.uid)?.relateException(override);

  const busy: BusyEvent[] = [];
  const add = (event: ICAL.Event, start: ICAL.Time, end: ICAL.Time) => {
    if (isFree(event)) return;
    const s = toInstant(start, userTimeZone);
    const e = toInstant(end, userTimeZone);
    if (e <= s || e <= from || s >= to) return;
    busy.push({ start: s, end: e, title: (event.summary || 'Busy').slice(0, 200), allDay: start.isDate });
  };

  for (const event of masters.values()) {
    if (busy.length >= MAX_EVENTS) break;
    if (!event.startDate) continue;
    if (!event.isRecurring()) {
      add(event, event.startDate, event.endDate ?? event.startDate);
      continue;
    }
    const iterator = event.iterator();
    const durationMs =
      (event.endDate ? toInstant(event.endDate, userTimeZone) : 0) - toInstant(event.startDate, userTimeZone);
    let added = 0;
    for (let step = 0; step < MAX_STEPS_PER_EVENT && added < MAX_OCCURRENCES_PER_EVENT; step++) {
      const next = iterator.next();
      if (!next) break;
      const startsAt = toInstant(next, userTimeZone);
      if (startsAt >= to) break;
      if (startsAt + Math.max(durationMs, 0) <= from) continue;
      const details = event.getOccurrenceDetails(next);
      add(details.item, details.startDate, details.endDate);
      added += 1;
    }
  }
  return busy.slice(0, MAX_EVENTS);
}
