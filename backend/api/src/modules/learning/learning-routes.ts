import { suggestedEstimate } from '@goalflow/domain';
import { z } from 'zod';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import { parseInput } from '../../platform/http.ts';
import { factorFor, listFactors, listObservations } from './learning-service.ts';

const settingsSchema = z.strictObject({ enabled: z.boolean() });
const suggestionQuerySchema = z.strictObject({
  estimated_minutes: z.coerce.number().int().min(1).max(960),
  category: z.string().trim().max(50).optional(),
});

export function learningRoutes({ app, db, auth }: RouteDeps) {
  // Raw observations the suggestions are based on (LEARN-004: inspectable).
  app.get('/v1/learning/observations', { preHandler: auth }, async (request) => {
    const items = await readAsUser(db, request.userId, (c) => listObservations(c, request.userId));
    return { items };
  });

  app.get('/v1/learning/estimates', { preHandler: auth }, async (request) => {
    return readAsUser(db, request.userId, async (c) => {
      const enabled = await c.query<{ learning_enabled: boolean }>(
        'SELECT learning_enabled FROM user_profile WHERE user_id = $1',
        [request.userId],
      );
      return {
        enabled: enabled.rows[0]?.learning_enabled ?? false,
        ...(await listFactors(c, request.userId)),
      };
    });
  });

  // A suggested estimate for a new task. Only a suggestion: nothing is changed (LEARN-007).
  app.get('/v1/learning/suggestion', { preHandler: auth }, async (request) => {
    const query = parseInput(suggestionQuerySchema, request.query);
    return readAsUser(db, request.userId, async (c) => {
      const factor = await factorFor(c, request.userId, query.category ?? null);
      return {
        estimated_minutes: query.estimated_minutes,
        suggested_minutes: factor ? suggestedEstimate(query.estimated_minutes, factor) : null,
        factor,
      };
    });
  });

  // Turning learning off stops new observations and suggestions; existing data is kept until
  // the user resets it (Q6, proposed).
  // The profile version is not changed: this switch is saved on its own, and a bump would make
  // the rhythm form on the same screen fail with a version conflict on its next save.
  app.put('/v1/learning/settings', { preHandler: auth }, async (request) => {
    const input = parseInput(settingsSchema, request.body);
    return withUserTransaction(db, request.userId, async (c) => {
      const result = await c.query(
        'UPDATE user_profile SET learning_enabled = $2 WHERE user_id = $1 RETURNING learning_enabled',
        [request.userId, input.enabled],
      );
      if (result.rowCount === 0) {
        throw new AppError(
          422,
          'profile_not_configured',
          'Profile not configured',
          'Set up the profile first.',
        );
      }
      return { enabled: input.enabled };
    });
  });

  // Deletes every observation (reset learning).
  app.delete('/v1/learning', { preHandler: auth }, async (request) => {
    const result = await withUserTransaction(db, request.userId, (c) =>
      c.query('DELETE FROM learning_observation WHERE user_id = $1', [request.userId]),
    );
    return { deleted: result.rowCount ?? 0 };
  });
}
