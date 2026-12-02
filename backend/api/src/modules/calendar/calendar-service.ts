import type { Db, DbClient } from '../../platform/db.ts';
import { withUserTransaction } from '../../platform/db.ts';
import { notFound } from '../../platform/errors.ts';
import { findUserTimeZone } from '../progress/progress-repository.ts';
import { CalendarFetchError, fetchIcs } from './fetch-ics.ts';
import { parseBusy } from './parse-ics.ts';

// How far ahead (and back) busy times are kept.
const PAST_MS = 24 * 60 * 60 * 1000;
const AHEAD_MS = 60 * 24 * 60 * 60 * 1000;

export type CalendarSourceRow = {
  id: string;
  name: string;
  last_synced_at: Date | null;
  last_error: string | null;
  event_count: number;
  created_at: Date;
};

// Never includes ics_url: the private address is not sent back to any client.
const SOURCE_COLUMNS = 'id, name, last_synced_at, last_error, event_count, created_at';

export async function listSources(c: DbClient, userId: string) {
  const result = await c.query<CalendarSourceRow>(
    `SELECT ${SOURCE_COLUMNS} FROM calendar_source WHERE user_id = $1 ORDER BY created_at`,
    [userId],
  );
  return result.rows;
}

export async function findSource(c: DbClient, userId: string, id: string) {
  const result = await c.query<CalendarSourceRow>(
    `SELECT ${SOURCE_COLUMNS} FROM calendar_source WHERE user_id = $1 AND id = $2`,
    [userId, id],
  );
  return result.rows[0];
}

// Reads one calendar and replaces its busy times. The download happens outside any database
// transaction, so a slow calendar server never holds a database connection.
export type CalendarFetcher = (url: string) => Promise<string>;

export async function refreshSource(
  db: Db,
  userId: string,
  sourceId: string,
  fetchCalendar: CalendarFetcher = fetchIcs,
): Promise<CalendarSourceRow> {
  const source = await withUserTransaction(db, userId, async (c) => {
    const row = await c.query<{ ics_url: string }>(
      'SELECT ics_url FROM calendar_source WHERE user_id = $1 AND id = $2',
      [userId, sourceId],
    );
    if (!row.rows[0]) throw notFound();
    return { url: row.rows[0].ics_url, timeZone: await findUserTimeZone(c, userId) };
  });

  const now = Date.now();
  let events: ReturnType<typeof parseBusy> | null = null;
  let error: string | null = null;
  try {
    events = parseBusy(await fetchCalendar(source.url), now - PAST_MS, now + AHEAD_MS, source.timeZone);
  } catch (err) {
    error = err instanceof CalendarFetchError ? err.code : 'not_calendar';
  }

  return withUserTransaction(db, userId, async (c) => {
    if (events) {
      // A failed refresh keeps the busy times from the last good one.
      await c.query('DELETE FROM calendar_busy WHERE user_id = $1 AND source_id = $2', [userId, sourceId]);
      if (events.length > 0) {
        await c.query(
          `INSERT INTO calendar_busy (user_id, source_id, starts_at, ends_at, title, all_day)
           SELECT $1, $2, s, e, t, a
           FROM unnest($3::timestamptz[], $4::timestamptz[], $5::text[], $6::boolean[]) AS x(s, e, t, a)`,
          [
            userId,
            sourceId,
            events.map((ev) => new Date(ev.start)),
            events.map((ev) => new Date(ev.end)),
            events.map((ev) => ev.title),
            events.map((ev) => ev.allDay),
          ],
        );
      }
    }
    await c.query(
      `UPDATE calendar_source
       SET last_synced_at = now(), last_error = $3,
           event_count = COALESCE($4, event_count), version = version + 1, updated_at = now()
       WHERE user_id = $1 AND id = $2`,
      [userId, sourceId, error, events ? events.length : null],
    );
    const row = await findSource(c, userId, sourceId);
    if (!row) throw notFound();
    return row;
  });
}

// Background refresh: every calendar not read in the last 15 minutes, one at a time.
export async function refreshDueSources(db: Db, log?: (message: string) => void) {
  const due = await db.query<{ user_id: string; source_id: string }>(
    'SELECT user_id, source_id FROM calendar_sources_due()',
  );
  for (const { user_id, source_id } of due.rows) {
    try {
      await refreshSource(db, user_id, source_id);
    } catch {
      log?.('calendar refresh failed');
    }
  }
  return due.rows.length;
}
