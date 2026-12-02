import { completedAtFor, taskRuleErrors, wouldCreateCycle } from '@goalflow/domain';
import {
  taskCreateSchema,
  taskDependenciesSchema,
  taskListQuerySchema,
  taskUpdateSchema,
} from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { conflict, notFound, validationFailed, versionConflict } from '../../platform/errors.ts';
import { decodeCursor, encodeCursor, idParam, parseInput, requireIfMatch } from '../../platform/http.ts';
import { findGoal } from './goal-repository.ts';
import { resolvePlacement } from './task-placement.ts';
import * as tasks from './task-repository.ts';
import { recordCompletion } from '../learning/learning-service.ts';

export function taskRoutes({ app, db, auth }: RouteDeps) {
  app.get('/v1/tasks', { preHandler: auth }, async (request) => {
    const query = parseInput(taskListQuerySchema, request.query);
    const limit = query.limit ?? 100;
    const items = await readAsUser(db, request.userId, (c) =>
      tasks.listTasks(c, request.userId, {
        goalId: query.goal_id,
        status: query.status,
        dueBefore: query.due_before,
        includeDeleted: query.include_deleted === 'true',
        limit,
        cursor: decodeCursor(query.cursor),
      }),
    );
    const last = items[items.length - 1];
    return { items, next_cursor: items.length === limit && last ? encodeCursor(last) : null };
  });

  // Creating with a client-chosen id is idempotent: sending the same id again returns the stored task.
  app.post('/v1/tasks', { preHandler: auth }, async (request, reply) => {
    const input = parseInput(taskCreateSchema, request.body);
    const fieldErrors = taskRuleErrors(input);
    if (fieldErrors.length > 0) throw validationFailed(fieldErrors);

    const result = await withUserTransaction(db, request.userId, async (c) => {
      if (input.id) {
        const existing = await tasks.findTask(c, request.userId, input.id, { includeDeleted: true });
        if (existing) return { task: existing, created: false };
      }

      const placement = await resolvePlacement(
        c,
        request.userId,
        {
          goal_id: input.goal_id ?? null,
          milestone_id: input.milestone_id ?? null,
          parent_task_id: input.parent_task_id ?? null,
        },
        null,
      );
      const { id, ...values } = input;
      const newId = await tasks.insertTask(c, request.userId, id ?? null, {
        ...values,
        ...placement,
        completed_at: completedAtFor(input.status ?? 'todo', null),
      });
      if (!newId) return { task: undefined, created: false };
      if (input.status === 'done') await recordCompletion(c, request.userId, newId);
      return { task: await tasks.findTask(c, request.userId, newId), created: true };
    });

    if (!result.task) throw conflict('id_conflict', 'This id cannot be used.');
    reply.status(result.created ? 201 : 200);
    return result.task;
  });

  app.get('/v1/tasks/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const task = await readAsUser(db, request.userId, (c) => tasks.findTask(c, request.userId, id));
    if (!task) throw notFound();
    return task;
  });

  app.patch('/v1/tasks/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const expectedVersion = requireIfMatch(request);
    const changes = parseInput(taskUpdateSchema, request.body);

    return withUserTransaction(db, request.userId, async (c) => {
      const current = await tasks.findTask(c, request.userId, id, { forUpdate: true });
      if (!current) throw notFound();
      if (current.version !== expectedVersion) throw versionConflict(current);

      const values: tasks.TaskValues = { ...changes };
      const movesPlacement = 'goal_id' in changes || 'milestone_id' in changes || 'parent_task_id' in changes;

      if (movesPlacement) {
        // Moving to another goal drops the old milestone unless a new one is given.
        const goalChanged = 'goal_id' in changes && changes.goal_id !== current.goal_id;
        const placement = await resolvePlacement(
          c,
          request.userId,
          {
            goal_id: 'goal_id' in changes ? (changes.goal_id ?? null) : current.goal_id,
            milestone_id:
              'milestone_id' in changes
                ? (changes.milestone_id ?? null)
                : goalChanged
                  ? null
                  : current.milestone_id,
            parent_task_id:
              'parent_task_id' in changes ? (changes.parent_task_id ?? null) : current.parent_task_id,
          },
          id,
        );
        Object.assign(values, placement);
      }

      const merged = { ...current, ...values };
      const fieldErrors = taskRuleErrors(merged);
      if (fieldErrors.length > 0) throw validationFailed(fieldErrors);

      if (changes.status) values.completed_at = completedAtFor(changes.status, current.completed_at);

      const updated = await tasks.updateTask(c, request.userId, id, expectedVersion, values);
      if (!updated) throw versionConflict(current);

      if (changes.status === 'done' && current.status !== 'done')
        await recordCompletion(c, request.userId, id);
      const task = (await tasks.findTask(c, request.userId, id)) as tasks.TaskRow;
      if (movesPlacement) await tasks.moveSubtasksWithParent(c, request.userId, task);
      return task;
    });
  });

  app.delete('/v1/tasks/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    return withUserTransaction(db, request.userId, async (c) => {
      const deleted = await tasks.softDeleteTask(c, request.userId, id);
      if (!deleted) throw notFound();
      return tasks.findTask(c, request.userId, id, { includeDeleted: true });
    });
  });

  app.post('/v1/tasks/:id/restore', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    return withUserTransaction(db, request.userId, async (c) => {
      const task = await tasks.findTask(c, request.userId, id, { includeDeleted: true, forUpdate: true });
      if (!task) throw notFound();
      if (!task.deleted_at) return task;

      if (task.goal_id && !(await findGoal(c, request.userId, task.goal_id))) {
        throw conflict('parent_deleted', 'Restore the goal first.');
      }
      if (task.parent_task_id && !(await tasks.findTask(c, request.userId, task.parent_task_id))) {
        throw conflict('parent_deleted', 'Restore the parent task first.');
      }

      await tasks.restoreTask(c, request.userId, task);
      return tasks.findTask(c, request.userId, id);
    });
  });

  // Replaces the full list of tasks this task waits for. Refuses changes that would create a loop.
  app.put('/v1/tasks/:id/dependencies', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const input = parseInput(taskDependenciesSchema, request.body);
    const requested = [...new Set(input.depends_on)];

    // withUserTransaction runs one write per user at a time, so two requests cannot build a loop together.
    return withUserTransaction(db, request.userId, async (c) => {
      const task = await tasks.findTask(c, request.userId, id);
      if (!task) throw notFound();

      // A deleted task in the list (sent by a screen with old data) is ignored, not an error.
      const states = requested.length > 0 ? await tasks.findTaskStates(c, request.userId, requested) : [];
      if (states.length !== requested.length) {
        throw validationFailed([{ path: 'depends_on', message: 'One or more tasks not found' }]);
      }
      const dependsOn = states.filter((s) => !s.deleted).map((s) => s.id);

      const edges = await tasks.listDependencyEdges(c, request.userId);
      if (wouldCreateCycle(edges, id, dependsOn)) {
        throw validationFailed([{ path: 'depends_on', message: 'This would create a dependency loop' }]);
      }

      await tasks.replaceDependencies(c, request.userId, id, dependsOn);
      return tasks.findTask(c, request.userId, id);
    });
  });
}
