import {
  timeLogCreateSchema,
  timeLogListQuerySchema,
  timerStartSchema,
  timerStopSchema,
  voidSchema,
} from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { idParam, parseInput } from '../../platform/http.ts';
import { findRunningTimer, listTimeLogs } from './time-log-repository.ts';
import { addTimeLog, startTimer, stopTimer, voidTimeLog } from './time-log-service.ts';

export function timeLogRoutes({ app, db, auth }: RouteDeps) {
  app.get('/v1/timers/current', { preHandler: auth }, async (request) => {
    const running = await readAsUser(db, request.userId, (c) => findRunningTimer(c, request.userId));
    return { timer: running ?? null };
  });

  app.post('/v1/timers/start', { preHandler: auth }, async (request, reply) => {
    const input = parseInput(timerStartSchema, request.body);
    const log = await withUserTransaction(db, request.userId, (c) => startTimer(c, request.userId, input));
    reply.status(201);
    return log;
  });

  app.post('/v1/timers/stop', { preHandler: auth }, async (request) => {
    const { max_minutes } = parseInput(timerStopSchema, request.body ?? {});
    return withUserTransaction(db, request.userId, (c) => stopTimer(c, request.userId, max_minutes));
  });

  app.get('/v1/time-logs', { preHandler: auth }, async (request) => {
    const query = parseInput(timeLogListQuerySchema, request.query);
    const items = await readAsUser(db, request.userId, (c) =>
      listTimeLogs(c, request.userId, {
        taskId: query.task_id,
        goalId: query.goal_id,
        from: query.from,
        to: query.to,
        includeVoided: query.include_voided === 'true',
      }),
    );
    return { items };
  });

  app.post('/v1/time-logs', { preHandler: auth }, async (request, reply) => {
    const input = parseInput(timeLogCreateSchema, request.body);
    const { log, created } = await withUserTransaction(db, request.userId, (c) =>
      addTimeLog(c, request.userId, input, null),
    );
    reply.status(created ? 201 : 200);
    return log;
  });

  app.post('/v1/time-logs/:id/void', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const { reason } = parseInput(voidSchema, request.body);
    return withUserTransaction(db, request.userId, (c) => voidTimeLog(c, request.userId, id, reason));
  });
}
