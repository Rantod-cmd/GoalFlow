import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGoal, createTask, createTestApp, signedInClient, type Client } from './helpers.ts';

let t: Awaited<ReturnType<typeof createTestApp>>;

beforeAll(async () => {
  t = await createTestApp();
});

afterAll(async () => {
  await t.app.close();
  await t.db.end();
});

type Result = { mutation_id: string; outcome: string; code?: string; row?: Record<string, unknown> };

async function push(client: Client, mutations: object[], deviceId = randomUUID()): Promise<Result[]> {
  const res = await client.post('/v1/sync/push', { device_id: deviceId, schema_version: 1, mutations });
  if (res.statusCode !== 200) throw new Error(`push failed: ${res.body}`);
  return res.json().results;
}

async function pullAll(client: Client, cursor = 0) {
  const res = (await client.get(`/v1/sync/pull?cursor=${cursor}&limit=1000`)).json();
  return res as {
    changes: { seq: number; entity: string; row?: { id?: string }; deleted?: boolean }[];
    next_cursor: number;
  };
}

function statusChange(taskId: string, from: string, to: string) {
  return { mutation_id: randomUUID(), type: 'task.update', id: taskId, changes: { status: { from, to } } };
}

describe('sync pull', () => {
  it('returns changes after the cursor in order, without user_id', async () => {
    const alice = await signedInClient(t);
    const goal = await createGoal(alice);
    const task = await createTask(alice, { goal_id: goal.id });

    const all = await pullAll(alice);
    expect(all.changes.map((c) => c.entity)).toEqual(['goal', 'task']);
    expect(all.changes[0]?.row).not.toHaveProperty('user_id');
    const seqs = all.changes.map((c) => c.seq);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);

    await alice.patch(`/v1/tasks/${task.id}`, { title: 'Renamed' }, 1);
    const delta = await pullAll(alice, all.next_cursor);
    expect(delta.changes).toHaveLength(1);
    expect(delta.changes[0]?.row?.id).toBe(task.id);
  });

  it('pages with has_more', async () => {
    const alice = await signedInClient(t);
    for (let i = 0; i < 3; i++) await createTask(alice, { title: `T${i}` });
    const page1 = (await alice.get('/v1/sync/pull?cursor=0&limit=2')).json();
    expect(page1.changes).toHaveLength(2);
    expect(page1.has_more).toBe(true);
    const page2 = (await alice.get(`/v1/sync/pull?cursor=${page1.next_cursor}&limit=2`)).json();
    expect(page2.changes).toHaveLength(1);
    expect(page2.has_more).toBe(false);
  });

  it('reports removed dependencies as deletions', async () => {
    const alice = await signedInClient(t);
    const a = await createTask(alice);
    const b = await createTask(alice);
    await alice.put(`/v1/tasks/${b.id}/dependencies`, { depends_on: [a.id] });
    const before = await pullAll(alice);
    await alice.put(`/v1/tasks/${b.id}/dependencies`, { depends_on: [] });

    const after = await pullAll(alice, before.next_cursor);
    expect(after.changes.some((c) => c.entity === 'task_dependency' && c.deleted)).toBe(true);
  });

  it("never returns another user's changes", async () => {
    const alice = await signedInClient(t);
    const bob = await signedInClient(t);
    await createGoal(alice);
    expect((await pullAll(bob)).changes).toEqual([]);
  });
});

describe('sync push', () => {
  it('applies an offline status change and returns the canonical row', async () => {
    const alice = await signedInClient(t);
    const task = await createTask(alice);
    const [result] = await push(alice, [statusChange(task.id, 'todo', 'done')]);
    expect(result).toMatchObject({ outcome: 'applied' });
    expect(result?.row).toMatchObject({ status: 'done', version: 2 });
    expect(result?.row?.completed_at).not.toBeNull();
  });

  it('applies a replayed mutation only once', async () => {
    const alice = await signedInClient(t);
    const goal = await createGoal(alice, {
      goal_type: 'habit',
      progress_method: 'frequency',
      frequency_period: 'week',
      progress_target: 3,
    });
    const mutation = {
      mutation_id: randomUUID(),
      type: 'progress_entry.insert',
      data: { id: randomUUID(), goal_id: goal.id, value: 1, occurred_at: new Date().toISOString() },
    };

    const first = await push(alice, [mutation]);
    const second = await push(alice, [mutation]);
    expect(second).toEqual(first);
    expect((await alice.get(`/v1/goals/${goal.id}/progress`)).json().done).toBe(1);
  });

  // Example 1 (DATABASE_SCHEMA.md §5): same task edited on two devices.
  it('merges edits to different fields, and reports a conflict on the same field', async () => {
    const alice = await signedInClient(t);
    const task = await createTask(alice);

    await alice.patch(`/v1/tasks/${task.id}`, { title: 'Renamed on desktop' }, 1);
    const [merged] = await push(alice, [statusChange(task.id, 'todo', 'done')]);
    expect(merged?.outcome).toBe('applied');
    expect(merged?.row).toMatchObject({ title: 'Renamed on desktop', status: 'done' });

    const other = await createTask(alice);
    await alice.patch(`/v1/tasks/${other.id}`, { status: 'skipped' }, 1);
    const [conflict] = await push(alice, [statusChange(other.id, 'todo', 'done')]);
    expect(conflict).toMatchObject({ outcome: 'conflict', code: 'field_changed' });
    expect(conflict?.row).toMatchObject({ status: 'skipped' });
  });

  it('treats the same change made on two devices as applied, not a conflict', async () => {
    const alice = await signedInClient(t);
    const task = await createTask(alice);
    await alice.patch(`/v1/tasks/${task.id}`, { status: 'done' }, 1);
    const [result] = await push(alice, [statusChange(task.id, 'todo', 'done')]);
    expect(result?.outcome).toBe('applied');
  });

  // Example 2: progress added offline on two devices.
  it('keeps progress entries added offline on two devices', async () => {
    const alice = await signedInClient(t);
    const goal = await createGoal(alice, {
      goal_type: 'habit',
      progress_method: 'frequency',
      frequency_period: 'week',
      progress_target: 3,
    });
    const entry = () => ({
      mutation_id: randomUUID(),
      type: 'progress_entry.insert',
      data: { id: randomUUID(), goal_id: goal.id, value: 1, occurred_at: new Date().toISOString() },
    });

    await push(alice, [entry()], randomUUID());
    await push(alice, [entry()], randomUUID());
    expect((await alice.get(`/v1/goals/${goal.id}/progress`)).json().done).toBe(2);
  });

  // Example 3: task deleted on one device while another edits it.
  it('reports entity_deleted when editing a task deleted elsewhere', async () => {
    const alice = await signedInClient(t);
    const task = await createTask(alice);
    await alice.delete(`/v1/tasks/${task.id}`);
    const [result] = await push(alice, [statusChange(task.id, 'todo', 'done')]);
    expect(result).toMatchObject({ outcome: 'conflict', code: 'entity_deleted' });
  });

  it('records a quick-add task and an offline time log', async () => {
    const alice = await signedInClient(t);
    const taskId = randomUUID();
    const results = await push(alice, [
      { mutation_id: randomUUID(), type: 'task.insert', data: { id: taskId, title: 'Buy notebook' } },
      {
        mutation_id: randomUUID(),
        type: 'time_log.insert',
        data: {
          id: randomUUID(),
          task_id: taskId,
          started_at: '2026-11-20T09:00:00Z',
          ended_at: '2026-11-20T09:50:00Z',
          entry_method: 'timer',
        },
      },
    ]);
    expect(results.map((r) => r.outcome)).toEqual(['applied', 'applied']);
    expect(results[1]?.row).toMatchObject({ task_id: taskId, duration_minutes: 50, entry_method: 'timer' });
  });

  it('rejects invalid mutations with a reason and keeps processing the rest', async () => {
    const alice = await signedInClient(t);
    const task = await createTask(alice);
    const results = await push(alice, [
      { mutation_id: randomUUID(), type: 'goal.delete', id: randomUUID() },
      {
        mutation_id: randomUUID(),
        type: 'task.update',
        id: task.id,
        changes: { goal_id: { from: null, to: randomUUID() } },
      },
      statusChange(task.id, 'todo', 'in_progress'),
    ]);
    expect(results.map((r) => r.outcome)).toEqual(['rejected', 'rejected', 'applied']);
    expect(results[0]?.code).toBe('invalid_mutation');
  });

  it("cannot change another user's task", async () => {
    const alice = await signedInClient(t);
    const bob = await signedInClient(t);
    const task = await createTask(alice);
    const [result] = await push(bob, [statusChange(task.id, 'todo', 'done')]);
    expect(result).toMatchObject({ outcome: 'rejected', code: 'not_found' });
    expect((await alice.get(`/v1/tasks/${task.id}`)).json().status).toBe('todo');
  });

  it('refuses an unknown sync version', async () => {
    const alice = await signedInClient(t);
    const res = await alice.post('/v1/sync/push', {
      device_id: randomUUID(),
      schema_version: 99,
      mutations: [statusChange(randomUUID(), 'todo', 'done')],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('unsupported_schema_version');
  });
});
