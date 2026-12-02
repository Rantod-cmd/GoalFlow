import { scheduleGenerateSchema, scheduleItemUpdateSchema, scheduleListQuerySchema } from '@goalflow/schemas';
import { addDays, localToUtc } from '@goalflow/scheduler';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { idParam, parseInput, requireIfMatch } from '../../platform/http.ts';
import { findUserTimeZone } from '../progress/progress-repository.ts';
import { listEffectiveItems, visibleItems } from './schedule-repository.ts';
import * as service from './schedule-service.ts';

export function scheduleRoutes({ app, db, auth }: RouteDeps) {
  // Creates a proposed plan with items, issues, and a diff against the current schedule.
  app.post(
    '/v1/schedules/generate',
    { preHandler: auth, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const input = parseInput(scheduleGenerateSchema, request.body);
      const result = await withUserTransaction(db, request.userId, (c) =>
        service.generatePlan(
          c,
          request.userId,
          { start: input.range_start, end: input.range_end },
          input.mode ?? 'new',
        ),
      );
      reply.status(201);
      return result;
    },
  );

  // The schedule currently in effect for a date range (accepted plans only).
  app.get('/v1/schedules', { preHandler: auth }, async (request) => {
    const query = parseInput(scheduleListQuerySchema, request.query);
    return readAsUser(db, request.userId, async (c) => {
      const tz = await findUserTimeZone(c, request.userId);
      const from = new Date(localToUtc(tz, query.from, 0));
      const to = new Date(localToUtc(tz, addDays(query.to, 1), 0));
      return { items: visibleItems(await listEffectiveItems(c, request.userId, from, to)) };
    });
  });

  app.get('/v1/schedules/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    return readAsUser(db, request.userId, (c) => service.getPlanDetail(c, request.userId, id));
  });

  app.post('/v1/schedules/:id/accept', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    return withUserTransaction(db, request.userId, (c) => service.acceptPlan(c, request.userId, id));
  });

  app.post('/v1/schedules/:id/reject', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    return withUserTransaction(db, request.userId, (c) => service.rejectPlan(c, request.userId, id));
  });

  app.patch('/v1/schedule-items/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const expectedVersion = requireIfMatch(request);
    const change = parseInput(scheduleItemUpdateSchema, request.body);
    return withUserTransaction(db, request.userId, (c) =>
      service.updateItem(c, request.userId, id, expectedVersion, change),
    );
  });
}
