import {
  aiJobCreateSchema,
  aiResultAcceptSchema,
  deviceRegisterSchema,
  workerClaimSchema,
  workerCompleteSchema,
  workerDeviceSchema,
  workerFailSchema,
  workerStatusSchema,
} from '@goalflow/schemas';
import type { RouteDeps } from '../../app.ts';
import { readAsUser, withUserTransaction } from '../../platform/db.ts';
import { conflict, notFound } from '../../platform/errors.ts';
import { idParam, parseInput } from '../../platform/http.ts';
import * as repo from './ai-repository.ts';
import * as service from './ai-service.ts';

const POLL_INTERVAL_MS = 1000;

export function aiRoutes({ app, db, auth }: RouteDeps) {
  // Devices

  app.post('/v1/devices', { preHandler: auth }, async (request, reply) => {
    const input = parseInput(deviceRegisterSchema, request.body);
    const result = await withUserTransaction(db, request.userId, async (c) => {
      const updated = await c.query(
        `UPDATE device SET display_name = $3, local_llm_capable = $4, last_seen_at = now()
         WHERE user_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING *`,
        [request.userId, input.id, input.display_name, input.local_llm_capable ?? false],
      );
      if (updated.rows[0]) return { device: updated.rows[0], created: false };
      const inserted = await c.query(
        `INSERT INTO device (id, user_id, platform, display_name, local_llm_capable, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, now()) ON CONFLICT (id) DO NOTHING RETURNING *`,
        [input.id, request.userId, input.platform, input.display_name, input.local_llm_capable ?? false],
      );
      return { device: inserted.rows[0], created: true };
    });
    if (!result.device) throw conflict('id_conflict', 'This device id cannot be used.');
    reply.status(result.created ? 201 : 200);
    const { user_id: _userId, ...device } = result.device;
    return device;
  });

  app.get('/v1/devices', { preHandler: auth }, async (request) => {
    const rows = await readAsUser(db, request.userId, (c) =>
      c.query(
        `SELECT id, platform, display_name, local_llm_capable, local_llm_status, last_seen_at, revoked_at, created_at
         FROM device WHERE user_id = $1 ORDER BY created_at`,
        [request.userId],
      ),
    );
    return { items: rows.rows };
  });

  app.delete('/v1/devices/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const result = await withUserTransaction(db, request.userId, (c) =>
      c.query(
        'UPDATE device SET revoked_at = now() WHERE user_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING id',
        [request.userId, id],
      ),
    );
    if (result.rowCount === 0) throw notFound();
    return { id, revoked: true };
  });

  // Jobs and results (user)

  app.post('/v1/ai/jobs', { preHandler: auth }, async (request, reply) => {
    const input = parseInput(aiJobCreateSchema, request.body);
    const key = request.headers['idempotency-key'];
    const { job, created } = await withUserTransaction(db, request.userId, (c) =>
      service.createJob(c, request.userId, input, typeof key === 'string' ? key.slice(0, 100) : undefined),
    );
    reply.status(created ? 202 : 200);
    return job;
  });

  app.get('/v1/ai/jobs', { preHandler: auth }, async (request) => {
    const items = await withUserTransaction(db, request.userId, (c) => service.listJobs(c, request.userId));
    return { items };
  });

  app.get('/v1/ai/jobs/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const job = await readAsUser(db, request.userId, (c) => repo.findJob(c, request.userId, id));
    if (!job) throw notFound();
    return job;
  });

  app.post('/v1/ai/jobs/:id/cancel', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    return withUserTransaction(db, request.userId, (c) => service.cancelJob(c, request.userId, id));
  });

  app.get('/v1/ai/results/:id', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const result = await readAsUser(db, request.userId, (c) => repo.findResult(c, request.userId, id));
    if (!result) throw notFound();
    return result;
  });

  app.post('/v1/ai/results/:id/accept', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const input = parseInput(aiResultAcceptSchema, request.body);
    const outcome = await withUserTransaction(db, request.userId, (c) =>
      service.acceptResult(c, request.userId, id, input.selected_refs, input.estimates),
    );
    if ('stale' in outcome)
      throw conflict('stale_result', 'The goal changed after this suggestion was made.');
    return outcome;
  });

  app.post('/v1/ai/results/:id/reject', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    return withUserTransaction(db, request.userId, (c) => service.rejectResult(c, request.userId, id));
  });

  // Desktop worker. Outbound calls only; the cloud never connects to the user's PC.

  app.put('/v1/worker/status', { preHandler: auth }, async (request) => {
    const input = parseInput(workerStatusSchema, request.body);
    return withUserTransaction(db, request.userId, async (c) => {
      await service.requireWorkerDevice(c, request.userId, input.device_id);
      await c.query('UPDATE device SET local_llm_status = $3 WHERE user_id = $1 AND id = $2', [
        request.userId,
        input.device_id,
        input.local_llm_status,
      ]);
      return { ok: true };
    });
  });

  // Long poll: keeps checking for up to wait_seconds. Each check is a short transaction, so a
  // waiting worker does not hold a database connection or the user's write lock.
  app.post('/v1/worker/claim', { preHandler: auth }, async (request, reply) => {
    const input = parseInput(workerClaimSchema, request.body);
    const deadline = Date.now() + (input.wait_seconds ?? 25) * 1000;

    for (;;) {
      const job = await withUserTransaction(db, request.userId, (c) =>
        service.claimNext(c, request.userId, input.device_id),
      );
      if (job) return { job, lease_expires_at: job.lease_expires_at };
      if (Date.now() + POLL_INTERVAL_MS > deadline) break;
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    reply.status(204);
    return null;
  });

  app.post('/v1/worker/jobs/:id/heartbeat', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const input = parseInput(workerDeviceSchema, request.body);
    return withUserTransaction(db, request.userId, (c) =>
      service.heartbeat(c, request.userId, id, input.device_id),
    );
  });

  app.get('/v1/worker/jobs/:id/context', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const input = parseInput(workerDeviceSchema, request.query);
    return withUserTransaction(db, request.userId, (c) =>
      service.jobContext(c, request.userId, id, input.device_id),
    );
  });

  app.post('/v1/worker/jobs/:id/complete', { preHandler: auth, bodyLimit: 256 * 1024 }, async (request) => {
    const id = idParam(request);
    const input = parseInput(workerCompleteSchema, request.body);
    return withUserTransaction(db, request.userId, (c) =>
      service.completeJob(c, request.userId, id, input.device_id, {
        text: input.output_text,
        provider: input.provider,
        model: input.model,
      }),
    );
  });

  app.post('/v1/worker/jobs/:id/fail', { preHandler: auth }, async (request) => {
    const id = idParam(request);
    const input = parseInput(workerFailSchema, request.body);
    return withUserTransaction(db, request.userId, (c) =>
      service.failJob(c, request.userId, id, input.device_id, input),
    );
  });
}
