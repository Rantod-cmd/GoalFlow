import type { MeResponse } from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser } from '../../platform/db.ts';
import { notFound } from '../../platform/errors.ts';

type AppUserRow = { id: string; status: MeResponse['status']; locale: string; created_at: Date };

export function identityRoutes({ app, db, auth }: RouteDeps) {
  // Returns the signed-in user's account.
  app.get('/v1/me', { preHandler: auth }, async (request): Promise<MeResponse> => {
    const user = await readAsUser(db, request.userId, async (client) => {
      const result = await client.query<AppUserRow>(
        'SELECT id, status, locale, created_at FROM app_user WHERE id = $1',
        [request.userId],
      );
      return result.rows[0];
    });

    if (!user) throw notFound();

    return {
      id: user.id,
      status: user.status,
      locale: user.locale,
      created_at: user.created_at.toISOString(),
    };
  });
}
