import { SYNC_SCHEMA_VERSION, syncPullQuerySchema, syncPushSchema } from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import { parseInput } from '../../platform/http.ts';
import { pullChanges } from './pull.ts';
import { processBatch } from './push.ts';

export function syncRoutes({ app, db, auth }: RouteDeps) {
  // Uploads offline changes. Mutations run in the order sent; each gets its own result.
  app.post('/v1/sync/push', { preHandler: auth }, async (request) => {
    const body = parseInput(syncPushSchema, request.body);
    if (body.schema_version !== SYNC_SCHEMA_VERSION) {
      throw new AppError(400, 'unsupported_schema_version', 'Unsupported sync version', 'Update the app.');
    }

    const results = await processBatch(db, request.userId, body.device_id, body.mutations);
    return { results };
  });

  app.get('/v1/sync/pull', { preHandler: auth }, async (request) => {
    const query = parseInput(syncPullQuerySchema, request.query);
    return readAsUser(db, request.userId, (c) =>
      pullChanges(c, request.userId, query.cursor ?? 0, query.limit ?? 500),
    );
  });
}
