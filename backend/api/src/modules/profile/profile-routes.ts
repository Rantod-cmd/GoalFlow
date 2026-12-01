import { profileRuleErrors } from '@goalflow/domain';
import { profilePutSchema } from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { AppError, conflict, validationFailed, versionConflict } from '../../platform/errors.ts';
import { parseInput, requireIfMatch } from '../../platform/http.ts';
import * as profiles from './profile-repository.ts';

const profileNotConfigured = () =>
  new AppError(
    404,
    'profile_not_configured',
    'Profile not configured',
    'Set up the profile with PUT /v1/profile.',
  );

export function profileRoutes({ app, db, auth }: RouteDeps) {
  app.get('/v1/profile', { preHandler: auth }, async (request) => {
    const profile = await readAsUser(db, request.userId, (c) => profiles.findProfile(c, request.userId));
    if (!profile) throw profileNotConfigured();
    return profile;
  });

  // Creates the profile the first time (no If-Match needed), then replaces it with version checks.
  app.put('/v1/profile', { preHandler: auth }, async (request, reply) => {
    const input = parseInput(profilePutSchema, request.body);
    const full = profiles.withDefaults(input);
    const ruleErrors = profileRuleErrors(full);
    if (ruleErrors.length > 0) throw validationFailed(ruleErrors);

    return withUserTransaction(db, request.userId, async (c) => {
      const current = await profiles.findProfile(c, request.userId, true);

      if (!current) {
        const created = await profiles.insertProfile(c, request.userId, full);
        if (!created) throw conflict('version_conflict', 'The profile was just created on another device.');
        reply.status(201);
        return created;
      }

      const expectedVersion = requireIfMatch(request);
      if (current.version !== expectedVersion) throw versionConflict(current);
      const updated = await profiles.replaceProfile(c, request.userId, expectedVersion, full);
      if (!updated) throw versionConflict(current);
      return updated;
    });
  });
}
