import { completedAtFor } from '@goalflow/domain';
import { milestoneCreateSchema, milestoneUpdateSchema } from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { conflict, notFound, versionConflict } from '../../platform/errors.ts';
import { idParam, parseInput, requireIfMatch } from '../../platform/http.ts';
import { findGoal } from './goal-repository.ts';
import * as milestones from './milestone-repository.ts';

export function milestoneRoutes({ app, db, auth }: RouteDeps) {
  app.get('/v1/goals/:id/milestones', { preHandler: auth }, async (request) => {
    const goalId = idParam(request);
    return readAsUser(db, request.userId, async (c) => {
      const goal = await findGoal(c, request.userId, goalId);
      if (!goal) throw notFound();
      return { items: await milestones.listMilestones(c, request.userId, goalId) };
    });
  });

  app.post('/v1/goals/:id/milestones', { preHandler: auth }, async (request, reply) => {
    const goalId = idParam(request);
    const input = parseInput(milestoneCreateSchema, request.body);

    const result = await withUserTransaction(db, request.userId, async (c) => {
      const goal = await findGoal(c, request.userId, goalId);
      if (!goal) throw notFound();

      const completedAt = completedAtFor(input.status ?? 'open', null);
      const inserted = await milestones.insertMilestone(c, request.userId, goalId, input, completedAt);
      if (inserted) return { milestone: inserted, created: true };
      const existing = input.id ? await milestones.findMilestone(c, request.userId, input.id) : undefined;
      return { milestone: existing, created: false };
    });

    if (!result.milestone) throw conflict('id_conflict', 'This id cannot be used.');
    reply.status(result.created ? 201 : 200);
    return result.milestone;
  });

  app.patch('/v1/milestones/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const expectedVersion = requireIfMatch(request);
    const changes = parseInput(milestoneUpdateSchema, request.body);

    return withUserTransaction(db, request.userId, async (c) => {
      const current = await milestones.findMilestone(c, request.userId, id, { forUpdate: true });
      if (!current) throw notFound();
      if (current.version !== expectedVersion) throw versionConflict(current);

      const fullChanges = changes.status
        ? { ...changes, completed_at: completedAtFor(changes.status, current.completed_at) }
        : changes;
      const updated = await milestones.updateMilestone(c, request.userId, id, expectedVersion, fullChanges);
      if (!updated) throw versionConflict(current);
      return updated;
    });
  });

  app.delete('/v1/milestones/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const milestone = await withUserTransaction(db, request.userId, (c) =>
      milestones.softDeleteMilestone(c, request.userId, id),
    );
    if (!milestone) throw notFound();
    return milestone;
  });
}
