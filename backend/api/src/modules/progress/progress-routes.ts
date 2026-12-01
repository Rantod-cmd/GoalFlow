import { progressEntryCreateSchema, progressEntryListQuerySchema, voidSchema } from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { idParam, parseInput } from '../../platform/http.ts';
import { listProgressEntries } from './progress-repository.ts';
import { addProgressEntry, findGoalOrThrow, goalProgress, voidProgressEntry } from './progress-service.ts';

export function progressRoutes({ app, db, auth }: RouteDeps) {
  app.get('/v1/progress-entries', { preHandler: auth }, async (request) => {
    const query = parseInput(progressEntryListQuerySchema, request.query);
    const items = await readAsUser(db, request.userId, (c) =>
      listProgressEntries(c, request.userId, {
        goalId: query.goal_id,
        from: query.from,
        to: query.to,
        includeVoided: query.include_voided === 'true',
      }),
    );
    return { items };
  });

  app.post('/v1/progress-entries', { preHandler: auth }, async (request, reply) => {
    const input = parseInput(progressEntryCreateSchema, request.body);
    const { entry, created } = await withUserTransaction(db, request.userId, (c) =>
      addProgressEntry(c, request.userId, input, null),
    );
    reply.status(created ? 201 : 200);
    return entry;
  });

  // Entries are never edited or deleted. A wrong entry is voided and a new one is added.
  app.post('/v1/progress-entries/:id/void', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const { reason } = parseInput(voidSchema, request.body);
    return withUserTransaction(db, request.userId, (c) => voidProgressEntry(c, request.userId, id, reason));
  });

  app.get('/v1/goals/:id/progress', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    return readAsUser(db, request.userId, async (c) => {
      const goal = await findGoalOrThrow(c, request.userId, id);
      return goalProgress(c, request.userId, goal);
    });
  });
}
