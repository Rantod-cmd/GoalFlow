import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTask, createTestApp, signedInClient, type Client } from './helpers.ts';

let t: Awaited<ReturnType<typeof createTestApp>>;

beforeAll(async () => {
  t = await createTestApp();
});

afterAll(async () => {
  await t.app.close();
  await t.db.end();
});

async function learner(): Promise<Client> {
  const client = await signedInClient(t);
  await client.put('/v1/profile', { timezone: 'Asia/Bangkok', max_daily_work_minutes: 360 });
  return client;
}

// Creates a task with an estimate, logs time on it, and marks it done.
async function finishTask(client: Client, estimate: number, actual: number, category?: string) {
  const task = await createTask(client, { estimated_minutes: estimate, ...(category ? { category } : {}) });
  await client.post('/v1/time-logs', {
    task_id: task.id,
    started_at: '2026-11-20T02:00:00Z',
    duration_minutes: actual,
  });
  await client.patch(`/v1/tasks/${task.id}`, { status: 'done' }, 1);
  return task;
}

describe('behavior learning', () => {
  it('learns from a finished task with time logged and suggests better estimates', async () => {
    const client = await learner();
    await finishTask(client, 60, 90, 'writing');

    const observations = (await client.get('/v1/learning/observations')).json().items;
    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({ category: 'writing', estimated_minutes: 60, actual_minutes: 90 });

    const estimates = (await client.get('/v1/learning/estimates')).json();
    expect(estimates.enabled).toBe(true);
    expect(estimates.overall).toMatchObject({ factor: 1.5, sample_count: 1, confidence: 'low' });

    const suggestion = (await client.get('/v1/learning/suggestion?estimated_minutes=40')).json();
    expect(suggestion).toMatchObject({ estimated_minutes: 40, suggested_minutes: 60 });
  });

  it('only learns from tasks that have both an estimate and tracked time', async () => {
    const client = await learner();
    const noTime = await createTask(client, { estimated_minutes: 30 });
    await client.patch(`/v1/tasks/${noTime.id}`, { status: 'done' }, 1);
    expect((await client.get('/v1/learning/observations')).json().items).toEqual([]);
  });

  it('records a task once, even if it is reopened and finished again', async () => {
    const client = await learner();
    const task = await finishTask(client, 30, 45);
    await client.patch(`/v1/tasks/${task.id}`, { status: 'todo' }, 2);
    await client.patch(`/v1/tasks/${task.id}`, { status: 'done' }, 3);
    expect((await client.get('/v1/learning/observations')).json().items).toHaveLength(1);
  });

  it('learns from tasks finished offline through sync', async () => {
    const client = await learner();
    const task = await createTask(client, { estimated_minutes: 20 });
    await client.post('/v1/time-logs', {
      task_id: task.id,
      started_at: '2026-11-20T02:00:00Z',
      duration_minutes: 30,
    });
    await client.post('/v1/sync/push', {
      device_id: randomUUID(),
      schema_version: 1,
      mutations: [
        {
          mutation_id: randomUUID(),
          type: 'task.update',
          id: task.id,
          changes: { status: { from: 'todo', to: 'done' } },
        },
      ],
    });
    expect((await client.get('/v1/learning/observations')).json().items).toHaveLength(1);
  });

  it('switching learning does not change the profile version', async () => {
    const client = await learner();
    const before = (await client.get('/v1/profile')).json().version;
    await client.put('/v1/learning/settings', { enabled: false });
    const after = (await client.get('/v1/profile')).json();
    expect(after.learning_enabled).toBe(false);
    expect(after.version).toBe(before);
  });

  it('when disabled: stops learning and suggesting, keeps old data until reset', async () => {
    const client = await learner();
    await finishTask(client, 60, 60);

    expect((await client.put('/v1/learning/settings', { enabled: false })).json()).toEqual({
      enabled: false,
    });
    await finishTask(client, 60, 120);

    expect((await client.get('/v1/learning/observations')).json().items).toHaveLength(1);
    expect(
      (await client.get('/v1/learning/suggestion?estimated_minutes=60')).json().suggested_minutes,
    ).toBeNull();
    expect((await client.get('/v1/learning/estimates')).json().enabled).toBe(false);

    expect((await client.delete('/v1/learning')).json()).toEqual({ deleted: 1 });
    expect((await client.get('/v1/learning/observations')).json().items).toEqual([]);
  });

  it('never changes the task estimate by itself', async () => {
    const client = await learner();
    const task = await finishTask(client, 60, 120);
    expect((await client.get(`/v1/tasks/${task.id}`)).json().estimated_minutes).toBe(60);
  });

  it("never shows another user's observations", async () => {
    const alice = await learner();
    const bob = await learner();
    await finishTask(alice, 60, 90);
    expect((await bob.get('/v1/learning/observations')).json().items).toEqual([]);
    expect((await bob.get('/v1/learning/estimates')).json().overall).toBeNull();
  });
});
