import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withUserTransaction } from '../src/platform/db.ts';
import { testEnv } from './env.ts';
import { createGoal, createTask, createTestApp, signedInClient, type Client } from './helpers.ts';

let t: Awaited<ReturnType<typeof createTestApp>>;

beforeAll(async () => {
  t = await createTestApp();
});

afterAll(async () => {
  await t.app.close();
  await t.db.end();
});

describe('focus timer', () => {
  let alice: Client;

  beforeAll(async () => {
    alice = await signedInClient(t);
  });

  it('starts, shows as current, and stops with a duration', async () => {
    const goal = await createGoal(alice);
    const task = await createTask(alice, { goal_id: goal.id });

    const started = await alice.post('/v1/timers/start', { task_id: task.id });
    expect(started.statusCode).toBe(201);
    expect(started.json()).toMatchObject({
      task_id: task.id,
      goal_id: goal.id,
      entry_method: 'timer',
      ended_at: null,
    });

    const current = (await alice.get('/v1/timers/current')).json();
    expect(current.timer.id).toBe(started.json().id);

    const stopped = await alice.post('/v1/timers/stop');
    expect(stopped.statusCode).toBe(200);
    expect(stopped.json().ended_at).not.toBeNull();
    expect(stopped.json().duration_minutes).toBe(0);

    expect((await alice.get('/v1/timers/current')).json().timer).toBeNull();
  });

  it('allows only one running timer', async () => {
    await alice.post('/v1/timers/start', {});
    const second = await alice.post('/v1/timers/start', {});
    expect(second.statusCode).toBe(409);
    expect(second.json().code).toBe('timer_running');
    await alice.post('/v1/timers/stop');
  });

  it('reports when there is nothing to stop', async () => {
    const res = await alice.post('/v1/timers/stop');
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('no_running_timer');
  });

  it('a timer stopped after its focus block ran out records only the block', async () => {
    const started = (await alice.post('/v1/timers/start', {})).json();
    const owner = new pg.Client({ connectionString: testEnv().migrationUrl });
    await owner.connect();
    await owner.query("UPDATE time_log SET started_at = now() - interval '3 hours' WHERE id = $1", [
      started.id,
    ]);
    await owner.end();
    const stopped = await alice.post('/v1/timers/stop', { max_minutes: 50 });
    expect(stopped.statusCode).toBe(200);
    expect(stopped.json().duration_minutes).toBe(50);
    expect(Date.parse(stopped.json().ended_at) - Date.parse(stopped.json().started_at)).toBe(50 * 60_000);
  });

  it('a finished log cannot be changed, even with direct SQL', async () => {
    await alice.post('/v1/timers/start', {});
    const log = (await alice.post('/v1/timers/stop')).json();
    const me = (await alice.get('/v1/me')).json();

    await expect(
      withUserTransaction(t.db, me.id, (c) =>
        c.query(
          "UPDATE time_log SET ended_at = ended_at + interval '3 hours', duration_minutes = 180 WHERE id = $1",
          [log.id],
        ),
      ),
    ).rejects.toThrow(/finished time log cannot be changed/);
  });
});

describe('manual time logs', () => {
  let alice: Client;
  let bob: Client;

  beforeAll(async () => {
    alice = await signedInClient(t);
    bob = await signedInClient(t);
  });

  it('accepts start + duration or start + end', async () => {
    const a = await alice.post('/v1/time-logs', { started_at: '2026-11-20T09:00:00Z', duration_minutes: 50 });
    expect(a.json()).toMatchObject({ duration_minutes: 50, entry_method: 'manual' });
    expect(new Date(a.json().ended_at).toISOString()).toBe('2026-11-20T09:50:00.000Z');

    const b = await alice.post('/v1/time-logs', {
      started_at: '2026-11-20T10:00:00Z',
      ended_at: '2026-11-20T10:25:00Z',
    });
    expect(b.json().duration_minutes).toBe(25);
  });

  it('validates times', async () => {
    const noEnd = await alice.post('/v1/time-logs', { started_at: '2026-11-20T09:00:00Z' });
    expect(noEnd.json().errors[0].path).toBe('ended_at');

    const backwards = await alice.post('/v1/time-logs', {
      started_at: '2026-11-20T10:00:00Z',
      ended_at: '2026-11-20T09:00:00Z',
    });
    expect(backwards.statusCode).toBe(422);

    const future = await alice.post('/v1/time-logs', {
      started_at: '2099-01-01T00:00:00Z',
      duration_minutes: 10,
    });
    expect(future.statusCode).toBe(422);
  });

  it('voids a log and hides it from other users', async () => {
    const log = (
      await alice.post('/v1/time-logs', { started_at: '2026-11-20T09:00:00Z', duration_minutes: 5 })
    ).json();
    expect((await bob.post(`/v1/time-logs/${log.id}/void`, { reason: 'x' })).statusCode).toBe(404);
    expect((await bob.get('/v1/time-logs')).json().items).toEqual([]);

    const voided = await alice.post(`/v1/time-logs/${log.id}/void`, { reason: 'Wrong day' });
    expect(voided.json().void_reason).toBe('Wrong day');
    const ids = (await alice.get('/v1/time-logs')).json().items.map((l: { id: string }) => l.id);
    expect(ids).not.toContain(log.id);
  });

  it("cannot log time on another user's task", async () => {
    const task = await createTask(alice);
    const res = await bob.post('/v1/time-logs', {
      task_id: task.id,
      started_at: '2026-11-20T09:00:00Z',
      duration_minutes: 5,
    });
    expect(res.statusCode).toBe(422);
  });
});
