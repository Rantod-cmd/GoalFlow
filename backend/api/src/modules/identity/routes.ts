import type { MeResponse } from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction, type DbClient } from '../../platform/db.ts';
import { notFound } from '../../platform/errors.ts';
import { exportUserData } from './export.ts';

export const DELETION_GRACE_DAYS = 30;

type AppUserRow = {
  id: string;
  status: MeResponse['status'];
  locale: string;
  created_at: Date;
  deletion_requested_at: Date | null;
};

async function loadMe(c: DbClient, userId: string): Promise<MeResponse> {
  const result = await c.query<AppUserRow>(
    'SELECT id, status, locale, created_at, deletion_requested_at FROM app_user WHERE id = $1',
    [userId],
  );
  const user = result.rows[0];
  if (!user) throw notFound();
  const eraseAfter = user.deletion_requested_at
    ? new Date(user.deletion_requested_at.getTime() + DELETION_GRACE_DAYS * 86_400_000).toISOString()
    : null;
  return {
    id: user.id,
    status: user.status,
    locale: user.locale,
    created_at: user.created_at.toISOString(),
    erase_after: eraseAfter,
  };
}

export function identityRoutes({ app, db, auth }: RouteDeps) {
  // Returns the signed-in user's account.
  app.get('/v1/me', { preHandler: auth }, async (request) => {
    return readAsUser(db, request.userId, (c) => loadMe(c, request.userId));
  });

  // Everything stored for the user, as one JSON file (also allowed while deletion is pending).
  app.get(
    '/v1/me/export',
    { preHandler: auth, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const data = await readAsUser(db, request.userId, (c) => exportUserData(c, request.userId));
      const day = new Date().toISOString().slice(0, 10);
      reply.header('content-disposition', `attachment; filename="goalflow-export-${day}.json"`);
      return data;
    },
  );

  // Schedules the account for deletion. It is hidden at once and erased after the grace period
  // unless the user cancels (Q5, 2026-12-01).
  app.post('/v1/me/deletion', { preHandler: auth }, async (request) => {
    return withUserTransaction(db, request.userId, async (c) => {
      await c.query(
        `UPDATE app_user SET status = 'pending_deletion', deletion_requested_at = now(), updated_at = now()
         WHERE id = $1 AND status = 'active'`,
        [request.userId],
      );
      return loadMe(c, request.userId);
    });
  });

  // Cancels a scheduled deletion; the account works again with all its data.
  app.delete('/v1/me/deletion', { preHandler: auth }, async (request) => {
    return withUserTransaction(db, request.userId, async (c) => {
      await c.query(
        `UPDATE app_user SET status = 'active', deletion_requested_at = NULL, updated_at = now()
         WHERE id = $1 AND status = 'pending_deletion'`,
        [request.userId],
      );
      return loadMe(c, request.userId);
    });
  });
}
