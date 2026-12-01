import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAsUser } from '../src/platform/db.ts';
import { createGoal, createTask, createTestApp, signedInClient, type Client } from './helpers.ts';

// Regression tests for the independent review (2026-11-22).

let t: Awaited<ReturnType<typeof createTestApp>>;
let alice: Client;

beforeAll(async () => {
  t = await createTestApp();
  alice = await signedInClient(t);
});

afterAll(async () => {
  await t.app.close();
  await t.db.end();
});

describe('concurrent writes from two devices', () => {
  it('editing a goal while adding progress to it never deadlocks', async () => {
    const goal = await createGoal(alice, {
      goal_type: 'habit',
      progress_method: 'frequency',
      frequency_period: 'week',
      progress_target: 100,
    });

    const requests = [];
    for (let i = 0; i < 10; i++) {
      requests.push(alice.patch(`/v1/goals/${goal.id}`, { priority: (i % 5) + 1 }, i + 1));
      requests.push(alice.post('/v1/progress-entries', { goal_id: goal.id, value: 1 }));
    }
    const responses = await Promise.all(requests);

    const codes = responses.map((r) => r.statusCode);
    expect(codes.filter((code) => code >= 500)).toEqual([]);
    expect((await alice.get(`/v1/goals/${goal.id}/progress`)).json().done).toBe(10);
  });

  it('two tasks cannot become subtasks of each other at the same time', async () => {
    const a = await createTask(alice, { title: 'A' });
    const b = await createTask(alice, { title: 'B' });

    const [first, second] = await Promise.all([
      alice.patch(`/v1/tasks/${a.id}`, { parent_task_id: b.id }, 1),
      alice.patch(`/v1/tasks/${b.id}`, { parent_task_id: a.id }, 1),
    ]);

    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 422]);
  });
});

describe('busy user', () => {
  it('a write that waits too long for the user lock fails with 503 instead of hanging', async () => {
    const me = (await alice.get('/v1/me')).json();
    const blocker = await t.db.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query("SELECT pg_advisory_xact_lock(hashtext('change_feed:' || $1))", [me.id]);

      const started = Date.now();
      const res = await alice.post('/v1/tasks', { title: 'Blocked' });
      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe('retry_later');
      expect(Date.now() - started).toBeLessThan(10000);

      expect((await alice.get('/v1/me')).statusCode).toBe(200);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
  });
});

describe('read-only snapshot', () => {
  it('GET requests and sync pull read from one snapshot', async () => {
    const me = (await alice.get('/v1/me')).json();
    const level = await readAsUser(t.db, me.id, async (c) => {
      const result = await c.query<{ transaction_isolation: string }>('SHOW transaction_isolation');
      return result.rows[0]?.transaction_isolation;
    });
    expect(level).toBe('repeatable read');
  });
});

describe('input the database used to reject with a 500', () => {
  it('a task cannot be its own parent', async () => {
    const task = await createTask(alice);
    const res = await alice.patch(`/v1/tasks/${task.id}`, { parent_task_id: task.id }, 1);
    expect(res.statusCode).toBe(422);
    expect(res.json().errors[0].path).toBe('parent_task_id');
  });

  it('a time log duration must match its start and end', async () => {
    const res = await alice.post('/v1/time-logs', {
      started_at: '2026-11-20T10:00:00Z',
      ended_at: '2026-11-20T10:10:00Z',
      duration_minutes: 600,
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().errors[0].path).toBe('duration_minutes');
  });
});
