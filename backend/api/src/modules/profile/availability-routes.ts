import { availabilityRuleErrors, exceptionRuleErrors } from '@goalflow/domain';
import {
  availabilityExceptionCreateSchema,
  availabilityExceptionListQuerySchema,
  availabilityRuleCreateSchema,
  availabilityRuleUpdateSchema,
} from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { conflict, notFound, validationFailed, versionConflict } from '../../platform/errors.ts';
import { idParam, parseInput, requireIfMatch } from '../../platform/http.ts';
import * as availability from './availability-repository.ts';

export function availabilityRoutes({ app, db, auth }: RouteDeps) {
  app.get('/v1/availability-rules', { preHandler: auth }, async (request) => {
    const items = await readAsUser(db, request.userId, (c) => availability.listRules(c, request.userId));
    return { items };
  });

  app.post('/v1/availability-rules', { preHandler: auth }, async (request, reply) => {
    const input = parseInput(availabilityRuleCreateSchema, request.body);
    const ruleErrors = availabilityRuleErrors(input);
    if (ruleErrors.length > 0) throw validationFailed(ruleErrors);

    const result = await withUserTransaction(db, request.userId, async (c) => {
      const inserted = await availability.insertRule(c, request.userId, input);
      if (inserted) return { rule: inserted, created: true };
      const existing = input.id
        ? await availability.findRule(c, request.userId, input.id, { includeDeleted: true })
        : undefined;
      return { rule: existing, created: false };
    });

    if (!result.rule) throw conflict('id_conflict', 'This id cannot be used.');
    reply.status(result.created ? 201 : 200);
    return result.rule;
  });

  app.patch('/v1/availability-rules/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const expectedVersion = requireIfMatch(request);
    const changes = parseInput(availabilityRuleUpdateSchema, request.body);

    return withUserTransaction(db, request.userId, async (c) => {
      const current = await availability.findRule(c, request.userId, id, { forUpdate: true });
      if (!current) throw notFound();
      if (current.version !== expectedVersion) throw versionConflict(current);

      const ruleErrors = availabilityRuleErrors({ ...current, ...changes });
      if (ruleErrors.length > 0) throw validationFailed(ruleErrors);

      const updated = await availability.updateRule(c, request.userId, id, expectedVersion, changes);
      if (!updated) throw versionConflict(current);
      return updated;
    });
  });

  app.delete('/v1/availability-rules/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const rule = await withUserTransaction(db, request.userId, (c) =>
      availability.softDeleteRule(c, request.userId, id),
    );
    if (!rule) throw notFound();
    return rule;
  });

  app.get('/v1/availability-exceptions', { preHandler: auth }, async (request) => {
    const query = parseInput(availabilityExceptionListQuerySchema, request.query);
    const items = await readAsUser(db, request.userId, (c) =>
      availability.listExceptions(c, request.userId, query),
    );
    return { items };
  });

  app.post('/v1/availability-exceptions', { preHandler: auth }, async (request, reply) => {
    const input = parseInput(availabilityExceptionCreateSchema, request.body);
    const ruleErrors = exceptionRuleErrors(input);
    if (ruleErrors.length > 0) throw validationFailed(ruleErrors);

    const result = await withUserTransaction(db, request.userId, async (c) => {
      const inserted = await availability.insertException(c, request.userId, input);
      if (inserted) return { exception: inserted, created: true };
      const existing = input.id ? await availability.findException(c, request.userId, input.id) : undefined;
      return { exception: existing, created: false };
    });

    if (!result.exception) throw conflict('id_conflict', 'This id cannot be used.');
    reply.status(result.created ? 201 : 200);
    return result.exception;
  });

  app.delete('/v1/availability-exceptions/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const exception = await withUserTransaction(db, request.userId, (c) =>
      availability.softDeleteException(c, request.userId, id),
    );
    if (!exception) throw notFound();
    return exception;
  });
}
