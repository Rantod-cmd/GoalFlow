import { progressSuggestionAcceptSchema, progressSuggestionListQuerySchema } from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { withUserTransaction } from '../../platform/db.ts';
import { conflict } from '../../platform/errors.ts';
import { idParam, parseInput } from '../../platform/http.ts';
import { acceptSuggestion, listPendingSuggestions, rejectSuggestion } from './progress-suggestion-service.ts';

// Rule-based progress suggestions (A7). Nothing counts as progress until the user accepts it.
export function progressSuggestionRoutes({ app, db, auth }: RouteDeps) {
  // Writes as well as reads: it creates new suggestions and closes outdated ones first.
  app.get('/v1/progress-suggestions', { preHandler: auth }, async (request) => {
    const query = parseInput(progressSuggestionListQuerySchema, request.query);
    const items = await withUserTransaction(db, request.userId, (c) =>
      listPendingSuggestions(c, request.userId, query.goal_id),
    );
    return { items };
  });

  app.post('/v1/progress-suggestions/:id/accept', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const input = parseInput(progressSuggestionAcceptSchema, request.body ?? {});
    const outcome = await withUserTransaction(db, request.userId, (c) =>
      acceptSuggestion(c, request.userId, id, input),
    );
    if ('closed' in outcome) {
      throw conflict(
        'stale_suggestion',
        'This suggestion no longer applies: a session was logged or the goal changed.',
      );
    }
    return outcome;
  });

  app.post('/v1/progress-suggestions/:id/reject', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    return withUserTransaction(db, request.userId, (c) => rejectSuggestion(c, request.userId, id));
  });
}
