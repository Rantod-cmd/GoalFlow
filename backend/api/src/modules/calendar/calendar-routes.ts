import { calendarBusyQuerySchema, calendarSourceCreateSchema } from '@goalflow/schemas';
import { localDateOf, localToUtc } from '@goalflow/scheduler';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { notFound, validationFailed } from '../../platform/errors.ts';
import { idParam, parseInput } from '../../platform/http.ts';
import { findUserTimeZone } from '../progress/progress-repository.ts';
import { listEffectiveItems, visibleItems } from '../scheduling/schedule-repository.ts';
import { listSources, refreshSource, type CalendarFetcher } from './calendar-service.ts';
import { buildPlanIcs } from './export-ics.ts';
import { CalendarFetchError, fetchIcs, normalizeCalendarUrl } from './fetch-ics.ts';

const EXPORT_DAYS = 60;

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Calendar connection: read busy times from the user's calendars (iCal addresses), and export the
// plan as an iCal file to import into a calendar app.
// `fetchCalendar` is replaced only in tests (the real one refuses local addresses).
export function calendarRoutes({ app, db, auth }: RouteDeps, fetchCalendar: CalendarFetcher = fetchIcs) {
  app.get('/v1/calendars', { preHandler: auth }, async (request) => {
    const items = await readAsUser(db, request.userId, (c) => listSources(c, request.userId));
    return { items };
  });

  // Adds a calendar and reads it at once. A calendar that cannot be read is still saved, with the
  // reason in last_error, so the user can see what went wrong.
  app.post(
    '/v1/calendars',
    { preHandler: auth, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const input = parseInput(calendarSourceCreateSchema, request.body);
      let url: string;
      try {
        url = normalizeCalendarUrl(input.ics_url).toString();
      } catch (err) {
        if (err instanceof CalendarFetchError) {
          throw validationFailed([
            { path: 'ics_url', message: 'This is not a valid https or webcal address.' },
          ]);
        }
        throw err;
      }
      const id = await withUserTransaction(db, request.userId, async (c) => {
        const result = await c.query<{ id: string }>(
          'INSERT INTO calendar_source (user_id, name, ics_url) VALUES ($1, $2, $3) RETURNING id',
          [request.userId, input.name, url],
        );
        return result.rows[0]?.id as string;
      });
      reply.status(201);
      return refreshSource(db, request.userId, id, fetchCalendar);
    },
  );

  app.post(
    '/v1/calendars/:id/refresh',
    { preHandler: auth, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request) => refreshSource(db, request.userId, idParam(request), fetchCalendar),
  );

  app.delete('/v1/calendars/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const result = await withUserTransaction(db, request.userId, (c) =>
      c.query('DELETE FROM calendar_source WHERE user_id = $1 AND id = $2', [request.userId, id]),
    );
    if (result.rowCount === 0) throw notFound();
    return { id, deleted: true };
  });

  // Busy times between two local dates, for showing them next to the plan.
  app.get('/v1/calendar/busy', { preHandler: auth }, async (request) => {
    const query = parseInput(calendarBusyQuerySchema, request.query);
    return readAsUser(db, request.userId, async (c) => {
      const tz = await findUserTimeZone(c, request.userId);
      const from = new Date(localToUtc(tz, query.from, 0));
      const to = new Date(localToUtc(tz, addDays(query.to, 1), 0));
      const result = await c.query(
        `SELECT b.starts_at, b.ends_at, b.title, b.all_day, s.name AS calendar
         FROM calendar_busy b JOIN calendar_source s ON s.id = b.source_id AND s.user_id = b.user_id
         WHERE b.user_id = $1 AND b.ends_at > $2 AND b.starts_at < $3
         ORDER BY b.starts_at LIMIT 2000`,
        [request.userId, from, to],
      );
      return { items: result.rows };
    });
  });

  // The planned focus blocks for the next 60 days and open tasks' due dates, as an iCal file.
  app.get(
    '/v1/calendar/plan.ics',
    { preHandler: auth, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const ics = await readAsUser(db, request.userId, async (c) => {
        const tz = await findUserTimeZone(c, request.userId);
        const today = localDateOf(tz, Date.now());
        const from = new Date(localToUtc(tz, today, 0));
        const to = new Date(localToUtc(tz, addDays(today, EXPORT_DAYS), 0));
        const items = visibleItems(await listEffectiveItems(c, request.userId, from, to));
        const dues = await c.query<{ id: string; title: string; due_at: Date }>(
          `SELECT id, title, due_at FROM task
           WHERE user_id = $1 AND deleted_at IS NULL AND due_at IS NOT NULL AND due_at >= $2
             AND status IN ('todo', 'in_progress')
           ORDER BY due_at LIMIT 2000`,
          [request.userId, from],
        );
        return buildPlanIcs(
          items
            .filter((i) => i.kind === 'work')
            .map((i) => ({ id: i.id, title: i.task_title ?? 'Focus', start: i.start_at, end: i.end_at })),
          dues.rows.map((t) => ({
            taskId: t.id,
            title: t.title,
            dueDate: localDateOf(tz, t.due_at.getTime()),
          })),
        );
      });
      reply
        .type('text/calendar; charset=utf-8')
        .header('content-disposition', 'attachment; filename="goalflow-plan.ics"');
      return ics;
    },
  );
}
