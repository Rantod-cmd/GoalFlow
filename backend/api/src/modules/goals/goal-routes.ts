import { goalRuleErrors } from '@goalflow/domain';
import { goalCreateSchema, goalListQuerySchema, goalUpdateSchema } from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { conflict, notFound, validationFailed, versionConflict } from '../../platform/errors.ts';
import { decodeCursor, encodeCursor, idParam, parseInput, requireIfMatch } from '../../platform/http.ts';
import * as goals from './goal-repository.ts';

export function goalRoutes({ app, db, auth }: RouteDeps) {
  app.get('/v1/goals', { preHandler: auth }, async (request) => {
    const query = parseInput(goalListQuerySchema, request.query);
    const limit = query.limit ?? 100;
    const items = await readAsUser(db, request.userId, (c) =>
      goals.listGoals(c, request.userId, {
        status: query.status,
        includeDeleted: query.include_deleted === 'true',
        limit,
        cursor: decodeCursor(query.cursor),
      }),
    );
    const last = items[items.length - 1];
    return { items, next_cursor: items.length === limit && last ? encodeCursor(last) : null };
  });

  // Creating with a client-chosen id is idempotent: sending the same id again returns the stored goal.
  app.post('/v1/goals', { preHandler: auth }, async (request, reply) => {
    const input = parseInput(goalCreateSchema, request.body);
    const ruleErrors = goalRuleErrors(input);
    if (ruleErrors.length > 0) throw validationFailed(ruleErrors);

    const { goal, created } = await withUserTransaction(db, request.userId, async (c) => {
      const inserted = await goals.insertGoal(c, request.userId, input);
      if (inserted) return { goal: inserted, created: true };
      const existing = input.id
        ? await goals.findGoal(c, request.userId, input.id, { includeDeleted: true })
        : undefined;
      return { goal: existing, created: false };
    });

    if (!goal) throw conflict('id_conflict', 'This id cannot be used.');
    reply.status(created ? 201 : 200);
    return goal;
  });

  app.get('/v1/goals/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const goal = await readAsUser(db, request.userId, (c) => goals.findGoal(c, request.userId, id));
    if (!goal) throw notFound();
    return goal;
  });

  app.patch('/v1/goals/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const expectedVersion = requireIfMatch(request);
    const changes = parseInput(goalUpdateSchema, request.body);

    return withUserTransaction(db, request.userId, async (c) => {
      const current = await goals.findGoal(c, request.userId, id, { forUpdate: true });
      if (!current) throw notFound();
      if (current.version !== expectedVersion) throw versionConflict(current);

      const ruleErrors = goalRuleErrors({ ...current, ...changes });
      if (ruleErrors.length > 0) throw validationFailed(ruleErrors);

      const updated = await goals.updateGoal(c, request.userId, id, expectedVersion, changes);
      if (!updated) throw versionConflict(current);
      return updated;
    });
  });

  app.delete('/v1/goals/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const goal = await withUserTransaction(db, request.userId, (c) =>
      goals.softDeleteGoal(c, request.userId, id),
    );
    if (!goal) throw notFound();
    return goal;
  });

  app.post('/v1/goals/:id/restore', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    return withUserTransaction(db, request.userId, async (c) => {
      const goal = await goals.findGoal(c, request.userId, id, { includeDeleted: true, forUpdate: true });
      if (!goal) throw notFound();
      if (!goal.deleted_at) return goal;
      return goals.restoreGoal(c, request.userId, goal);
    });
  });
}
