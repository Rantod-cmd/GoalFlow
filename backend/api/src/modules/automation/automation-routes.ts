import { auditListQuerySchema, automationPermissionSchema } from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { decodeCursor, DEFAULT_PAGE_SIZE, encodeCursor, idParam, parseInput } from '../../platform/http.ts';
import * as service from './automation-service.ts';

export function automationRoutes({ app, db, auth }: RouteDeps) {
  app.get('/v1/automation-permissions', { preHandler: auth }, async (request) => {
    return readAsUser(db, request.userId, (c) => service.getPermission(c, request.userId));
  });

  app.put('/v1/automation-permissions', { preHandler: auth }, async (request) => {
    const input = parseInput(automationPermissionSchema, request.body);
    return withUserTransaction(db, request.userId, (c) => service.setPermission(c, request.userId, input));
  });

  // Clients call this when the app opens or the schedule may be out of date (for example after
  // missed work). Does nothing unless the user allowed automatic rescheduling.
  app.post('/v1/schedules/auto-reschedule', { preHandler: auth }, async (request) => {
    return withUserTransaction(db, request.userId, (c) => service.autoReschedule(c, request.userId));
  });

  app.get('/v1/audit-events', { preHandler: auth }, async (request) => {
    const query = parseInput(auditListQuerySchema, request.query);
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const page = await readAsUser(db, request.userId, (c) =>
      service.listAudit(c, request.userId, limit, decodeCursor(query.cursor)),
    );
    const last = page.rows[page.rows.length - 1];
    return { items: page.rows, next_cursor: page.hasMore && last ? encodeCursor(last) : null };
  });

  app.post('/v1/audit-events/:id/undo', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    return withUserTransaction(db, request.userId, (c) => service.undoAudit(c, request.userId, id));
  });
}
