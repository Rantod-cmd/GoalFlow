import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localToUtc } from '@goalflow/scheduler';
import { buildPlanIcs } from '../src/modules/calendar/export-ics.ts';
import {
  CalendarFetchError,
  fetchIcs,
  isPrivateAddress,
  normalizeCalendarUrl,
} from '../src/modules/calendar/fetch-ics.ts';
import { parseBusy } from '../src/modules/calendar/parse-ics.ts';
import { createTask, createTestApp, signedInClient, type Client } from './helpers.ts';

const TZ = 'Asia/Bangkok';
const at = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return localToUtc(TZ, date, h * 60 + m);
};

function ics(...events: string[]) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', ...events, 'END:VCALENDAR'].join('\r\n');
}

describe('reading busy times from iCal', () => {
  const from = at('2030-01-01', '00:00');
  const to = at('2030-02-01', '00:00');

  it('reads single events in their own time zone, skips free and cancelled ones, flags all-day', () => {
    const text = ics(
      'BEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Team meeting\r\nDTSTART:20300107T020000Z\r\nDTEND:20300107T030000Z\r\nEND:VEVENT',
      'BEGIN:VEVENT\r\nUID:b\r\nSUMMARY:Lunch (free)\r\nTRANSP:TRANSPARENT\r\nDTSTART:20300107T050000Z\r\nDTEND:20300107T060000Z\r\nEND:VEVENT',
      'BEGIN:VEVENT\r\nUID:c\r\nSUMMARY:Cancelled\r\nSTATUS:CANCELLED\r\nDTSTART:20300107T070000Z\r\nDTEND:20300107T080000Z\r\nEND:VEVENT',
      'BEGIN:VEVENT\r\nUID:d\r\nSUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20300108\r\nDTEND;VALUE=DATE:20300109\r\nEND:VEVENT',
      'BEGIN:VEVENT\r\nUID:e\r\nSUMMARY:Floating\r\nDTSTART:20300109T090000\r\nDTEND:20300109T100000\r\nEND:VEVENT',
      'BEGIN:VEVENT\r\nUID:f\r\nSUMMARY:Named zone\r\nDTSTART;TZID=Asia/Tokyo:20300110T100000\r\nDTEND;TZID=Asia/Tokyo:20300110T110000\r\nEND:VEVENT',
    );
    const busy = parseBusy(text, from, to, TZ);
    expect(busy.map((b) => b.title).sort()).toEqual(['Floating', 'Holiday', 'Named zone', 'Team meeting']);
    const meeting = busy.find((b) => b.title === 'Team meeting');
    expect(meeting).toMatchObject({
      start: at('2030-01-07', '09:00'),
      end: at('2030-01-07', '10:00'),
      allDay: false,
    });
    expect(busy.find((b) => b.title === 'Holiday')).toMatchObject({
      allDay: true,
      start: at('2030-01-08', '00:00'),
    });
    // A time without a zone is the user's own local time.
    expect(busy.find((b) => b.title === 'Floating')?.start).toBe(at('2030-01-09', '09:00'));
    // 10:00 in Tokyo is 08:00 in Bangkok.
    expect(busy.find((b) => b.title === 'Named zone')?.start).toBe(at('2030-01-10', '08:00'));
  });

  it('expands repeating events with moved and cancelled occurrences, also when they started long ago', () => {
    const text = ics(
      [
        'BEGIN:VEVENT',
        'UID:weekly',
        'SUMMARY:Class',
        'DTSTART:20150105T020000Z',
        'DTEND:20150105T040000Z',
        'RRULE:FREQ=DAILY',
        'EXDATE:20300108T020000Z',
        'END:VEVENT',
      ].join('\r\n'),
      [
        'BEGIN:VEVENT',
        'UID:weekly',
        'RECURRENCE-ID:20300109T020000Z',
        'SUMMARY:Class (moved)',
        'DTSTART:20300109T060000Z',
        'DTEND:20300109T080000Z',
        'END:VEVENT',
      ].join('\r\n'),
    );
    const busy = parseBusy(text, at('2030-01-07', '00:00'), at('2030-01-11', '00:00'), TZ);
    expect(busy.map((b) => [b.title, b.start])).toEqual([
      ['Class', at('2030-01-07', '09:00')],
      ['Class (moved)', at('2030-01-09', '13:00')],
      ['Class', at('2030-01-10', '09:00')],
    ]);
  });
});

describe('plan export as iCal', () => {
  it('writes blocks and due dates with stable ids, escaped text and folded lines', () => {
    const text = buildPlanIcs(
      [
        {
          id: 'i1',
          title: 'Write intro, part 1; draft',
          start: new Date('2030-01-07T02:00:00Z'),
          end: new Date('2030-01-07T02:50:00Z'),
        },
      ],
      [{ taskId: 't1', title: 'A'.repeat(100), dueDate: '2030-01-09' }],
      new Date('2030-01-01T00:00:00Z'),
    );
    expect(text).toContain('UID:block-i1@goalflow');
    expect(text).toContain('DTSTART:20300107T020000Z');
    expect(text).toContain('SUMMARY:Focus: Write intro\\, part 1\\; draft');
    expect(text).toContain('DTSTART;VALUE=DATE:20300109');
    expect(text).toContain('DTEND;VALUE=DATE:20300110');
    expect(text.split('\r\n').every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
    // The exported file can be read back.
    expect(parseBusy(text, Date.parse('2030-01-01'), Date.parse('2030-02-01'), TZ)).toHaveLength(1);
  });
});

describe('calendar address safety', () => {
  it('accepts https and webcal, refuses others', () => {
    expect(normalizeCalendarUrl('webcal://calendar.example.com/a.ics').protocol).toBe('https:');
    expect(() => normalizeCalendarUrl('http://calendar.example.com/a.ics')).toThrow(CalendarFetchError);
    expect(() => normalizeCalendarUrl('file:///etc/passwd')).toThrow(CalendarFetchError);
    expect(() => normalizeCalendarUrl('https://user:pw@example.com/a.ics')).toThrow(CalendarFetchError);
  });

  it('knows private and local addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      'fd00::1',
      '::ffff:10.0.0.1',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '142.250.1.1', '2001:4860:4860::8888']) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });

  it('refuses to read a calendar on a private address', async () => {
    await expect(fetchIcs('https://127.0.0.1/cal.ics')).rejects.toMatchObject({ code: 'blocked_address' });
    await expect(fetchIcs('https://169.254.169.254/latest/meta-data')).rejects.toMatchObject({
      code: 'blocked_address',
    });
  });
});

describe('calendar API', () => {
  let t: Awaited<ReturnType<typeof createTestApp>>;
  const files = new Map<string, string>();

  beforeAll(async () => {
    t = await createTestApp({
      fetchCalendar: async (url) => {
        const text = files.get(url);
        if (!text) throw new CalendarFetchError('unreachable');
        return text;
      },
    });
  });

  afterAll(async () => {
    await t.app.close();
    await t.db.end();
  });

  async function plannerUser(): Promise<Client> {
    const client = await signedInClient(t);
    await client.put('/v1/profile', {
      timezone: TZ,
      max_daily_work_minutes: 240,
      focus_block_minutes: 50,
      break_minutes: 10,
    });
    await client.post('/v1/availability-rules', {
      kind: 'work_window',
      weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
      start_time: '09:00',
      end_time: '17:00',
    });
    return client;
  }

  it('adds a calendar, never returns its private address, and plans around its events', async () => {
    const client = await plannerUser();
    // A meeting every weekday 09:00-12:00 Bangkok time, for the next weeks.
    files.set(
      'https://calendar.example.com/private-abc/basic.ics',
      ics(
        'BEGIN:VEVENT\r\nUID:m\r\nSUMMARY:Morning meetings\r\nDTSTART:20260105T020000Z\r\nDTEND:20260105T050000Z\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR\r\nEND:VEVENT',
      ),
    );
    const added = await client.post('/v1/calendars', {
      name: 'Work',
      ics_url: 'webcal://calendar.example.com/private-abc/basic.ics',
    });
    expect(added.statusCode).toBe(201);
    expect(added.json()).toMatchObject({ name: 'Work', last_error: null });
    expect(added.json().event_count).toBeGreaterThan(10);
    expect(JSON.stringify(added.json())).not.toContain('private-abc');
    expect(JSON.stringify((await client.get('/v1/calendars')).json())).not.toContain('private-abc');

    await createTask(client, { title: 'Write report', estimated_minutes: 100 });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
    const end = new Date(Date.parse(`${today}T00:00:00Z`) + 13 * 86_400_000).toISOString().slice(0, 10);
    const plan = (await client.post('/v1/schedules/generate', { range_start: today, range_end: end })).json();
    const work = plan.items.filter((i: { kind: string }) => i.kind === 'work');
    expect(work.length).toBeGreaterThan(0);
    for (const block of work) {
      const hour = Number(
        new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(
          new Date(block.start_at),
        ),
      );
      expect(hour, block.start_at).toBeGreaterThanOrEqual(12);
    }

    const busy = await client.get(`/v1/calendar/busy?from=${today}&to=${end}`);
    expect(busy.json().items[0]).toMatchObject({
      title: 'Morning meetings',
      calendar: 'Work',
      all_day: false,
    });
  });

  it('keeps the last good busy times when a refresh fails, and reports why', async () => {
    const client = await plannerUser();
    files.set(
      'https://calendar.example.com/b.ics',
      ics(
        'BEGIN:VEVENT\r\nUID:x\r\nSUMMARY:Dentist\r\nDTSTART:20300107T020000Z\r\nDTEND:20300107T030000Z\r\nEND:VEVENT',
      ),
    );
    const source = (
      await client.post('/v1/calendars', { name: 'Personal', ics_url: 'https://calendar.example.com/b.ics' })
    ).json();
    files.delete('https://calendar.example.com/b.ics');
    const refreshed = (await client.post(`/v1/calendars/${source.id}/refresh`, {})).json();
    expect(refreshed).toMatchObject({ last_error: 'unreachable', event_count: source.event_count });
  });

  it('validates the address and keeps calendars private to their owner', async () => {
    const alice = await plannerUser();
    const bob = await signedInClient(t);
    expect((await alice.post('/v1/calendars', { name: 'X', ics_url: 'ftp://x/y.ics' })).statusCode).toBe(422);
    files.set('https://calendar.example.com/c.ics', ics());
    const source = (
      await alice.post('/v1/calendars', { name: 'Empty', ics_url: 'https://calendar.example.com/c.ics' })
    ).json();
    expect((await bob.get('/v1/calendars')).json().items).toEqual([]);
    expect((await bob.post(`/v1/calendars/${source.id}/refresh`, {})).statusCode).toBe(404);
    expect((await bob.delete(`/v1/calendars/${source.id}`)).statusCode).toBe(404);
    expect((await alice.delete(`/v1/calendars/${source.id}`)).statusCode).toBe(200);
  });

  it('exports the accepted plan as an iCal file', async () => {
    const client = await plannerUser();
    await createTask(client, {
      title: 'Prepare slides',
      estimated_minutes: 50,
      due_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
    const end = new Date(Date.parse(`${today}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
    const plan = (await client.post('/v1/schedules/generate', { range_start: today, range_end: end })).json();
    await client.post(`/v1/schedules/${plan.plan.id}/accept`, {});

    const res = await client.get('/v1/calendar/plan.ics');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/calendar');
    expect(res.headers['content-disposition']).toContain('goalflow-plan.ics');
    expect(res.body).toContain('SUMMARY:Focus: Prepare slides');
    expect(res.body).toContain('SUMMARY:Due: Prepare slides');
  });
});
