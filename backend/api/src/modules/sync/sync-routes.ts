import { SYNC_SCHEMA_VERSION, syncPullQuerySchema, syncPushSchema } from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import { parseInput } from '../../platform/http.ts';
import { pullChanges } from './pull.ts';
import { processMutation, type MutationResult } from './push.ts';

export function syncRoutes({ app, db, auth }: RouteDeps) {
  // Uploads offline changes. Mutations run in the order sent; each gets its own result.
  app.post('/v1/sync/push', { preHandler: auth }, async (request) => {
    const body = parseInput(syncPushSchema, request.body);
    if (body.schema_version !== SYNC_SCHEMA_VERSION) {
      throw new AppError(400, 'unsupported_schema_version', 'Unsupported sync version', 'Update the app.');
    }

    // After an unexpected error, later mutations may depend on the failed one (for example a time
    // log for a task that was not created). They are returned unprocessed so the device retries
    // them in order, instead of getting a permanent rejection.
    const results: MutationResult[] = [];
    let stopped = false;
    for (const mutation of body.mutations) {
      if (stopped) {
        const id = (mutation as { mutation_id?: unknown })?.mutation_id;
        results.push({
          mutation_id: typeof id === 'string' ? id : null,
          outcome: 'error',
          code: 'not_processed',
        });
        continue;
      }
      const result = await processMutation(db, request.userId, body.device_id, mutation);
      results.push(result);
      if (result.outcome === 'error') stopped = true;
    }
    return { results };
  });

  app.get('/v1/sync/pull', { preHandler: auth }, async (request) => {
    const query = parseInput(syncPullQuerySchema, request.query);
    return readAsUser(db, request.userId, (c) =>
      pullChanges(c, request.userId, query.cursor ?? 0, query.limit ?? 500),
    );
  });
}
