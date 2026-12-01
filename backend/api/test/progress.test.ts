import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withUserTransaction } from '../src/platform/db.ts';
import { createGoal, createTask, createTestApp, signedInClient, type Client } from './helpers.ts';

let t: Awaited<ReturnType<typeof createTestApp>>;
let alice: Client;
let bob: Client;

beforeAll(async () => {
  t = await createTestApp();
  alice = await signedInClient(t);
  bob = await signedInClient(t);
});

afterAll(async () => {
  await t.app.close();
  await t.db.end();
});

const habit = {
  goal_type: 'habit',
  progress_method: 'frequency',
  frequency_period: 'week',
  progress_target: 3,
};

describe('progress entries', () => {
  it('adds an entry for a frequency goal and computes this week', async () => {
    const goal = await createGoal(alice, habit);
    const res = await alice.post('/v1/progress-entries', { goal_id: goal.id, value: 1 });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ method: 'frequency', unit: 'times', value: 1, voided_at: null });

    await alice.post('/v1/progress-entries', { goal_id: goal.id, value: 1 });
    const progress = (await alice.get(`/v1/goals/${goal.id}/progress`)).json();
    expect(progress).toMatchObject({ method: 'frequency', done: 2, target: 3, percent: 67, unit: 'times' });
    expect(progress.period.from <= progress.period.to).toBe(true);
  });

  it("computes local_date in the profile's time zone", async () => {
    const carol = await signedInClient(t);
    await carol.put('/v1/profile', { timezone: 'Asia/Bangkok', max_daily_work_minutes: 360 });
    const goal = await createGoal(carol, habit);
    const entry = (
      await carol.post('/v1/progress-entries', {
        goal_id: goal.id,
        value: 1,
        occurred_at: '2026-11-20T18:30:00Z',
      })
    ).json();
    expect(entry.local_date).toBe('2026-11-21');
  });

  it('is idempotent by id', async () => {
    const goal = await createGoal(alice, habit);
    const id = randomUUID();
    const first = await alice.post('/v1/progress-entries', { id, goal_id: goal.id, value: 1 });
    const second = await alice.post('/v1/progress-entries', { id, goal_id: goal.id, value: 1 });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(200);
    const list = (await alice.get(`/v1/progress-entries?goal_id=${goal.id}`)).json().items;
    expect(list).toHaveLength(1);
  });

  it('refuses manual entries for task- and milestone-based goals', async () => {
    const goal = await createGoal(alice, { progress_method: 'task' });
    const res = await alice.post('/v1/progress-entries', { goal_id: goal.id, value: 1 });
    expect(res.statusCode).toBe(422);
    expect(res.json().errors[0].path).toBe('goal_id');
  });

  it('voids an entry instead of deleting it, and voided entries stop counting', async () => {
    const goal = await createGoal(alice, habit);
    const entry = (await alice.post('/v1/progress-entries', { goal_id: goal.id, value: 1 })).json();

    expect((await alice.post(`/v1/progress-entries/${entry.id}/void`, {})).statusCode).toBe(422);
    const voided = await alice.post(`/v1/progress-entries/${entry.id}/void`, { reason: 'Logged twice' });
    expect(voided.json()).toMatchObject({ void_reason: 'Logged twice' });
    expect(voided.json().voided_at).not.toBeNull();

    const again = await alice.post(`/v1/progress-entries/${entry.id}/void`, { reason: 'Again' });
    expect(again.json().void_reason).toBe('Logged twice');

    expect((await alice.get(`/v1/goals/${goal.id}/progress`)).json().done).toBe(0);
    const withVoided = (
      await alice.get(`/v1/progress-entries?goal_id=${goal.id}&include_voided=true`)
    ).json();
    expect(withVoided.items).toHaveLength(1);
  });

  it('there is no endpoint to edit or delete an entry', async () => {
    const goal = await createGoal(alice, habit);
    const entry = (await alice.post('/v1/progress-entries', { goal_id: goal.id, value: 1 })).json();
    expect((await alice.patch(`/v1/progress-entries/${entry.id}`, { value: 5 }, 1)).statusCode).toBe(404);
    expect((await alice.delete(`/v1/progress-entries/${entry.id}`)).statusCode).toBe(404);
  });

  it("cannot add or void entries on another user's goal", async () => {
    const goal = await createGoal(alice, habit);
    expect((await bob.post('/v1/progress-entries', { goal_id: goal.id, value: 1 })).statusCode).toBe(422);
    const entry = (await alice.post('/v1/progress-entries', { goal_id: goal.id, value: 1 })).json();
    expect((await bob.post(`/v1/progress-entries/${entry.id}/void`, { reason: 'x' })).statusCode).toBe(404);
    expect((await bob.get(`/v1/goals/${goal.id}/progress`)).statusCode).toBe(404);
  });
});

describe('derived progress', () => {
  it('task method counts top-level tasks, ignoring cancelled and subtasks', async () => {
    const goal = await createGoal(alice, { progress_method: 'task' });
    const done = await createTask(alice, { goal_id: goal.id, status: 'done' });
    await createTask(alice, { goal_id: goal.id });
    await createTask(alice, { goal_id: goal.id, status: 'cancelled' });
    await createTask(alice, { parent_task_id: done.id });

    const progress = (await alice.get(`/v1/goals/${goal.id}/progress`)).json();
    expect(progress).toMatchObject({ done: 1, target: 2, percent: 50, unit: 'tasks' });
  });

  it('milestone method counts milestones', async () => {
    const goal = await createGoal(alice, { progress_method: 'milestone' });
    await alice.post(`/v1/goals/${goal.id}/milestones`, { title: 'A', status: 'done' });
    await alice.post(`/v1/goals/${goal.id}/milestones`, { title: 'B' });
    const progress = (await alice.get(`/v1/goals/${goal.id}/progress`)).json();
    expect(progress).toMatchObject({ done: 1, target: 2, percent: 50 });
  });

  it('time method adds time logs and manual time entries', async () => {
    const goal = await createGoal(alice, { progress_method: 'time', progress_target: 600 });
    const task = await createTask(alice, { goal_id: goal.id });
    await alice.post('/v1/time-logs', {
      task_id: task.id,
      started_at: '2026-11-20T09:00:00Z',
      duration_minutes: 50,
    });
    await alice.post('/v1/progress-entries', { goal_id: goal.id, value: 10 });

    const progress = (await alice.get(`/v1/goals/${goal.id}/progress`)).json();
    expect(progress).toMatchObject({ done: 60, target: 600, percent: 10, unit: 'minutes' });
  });
});

describe('database guards for confirmed records', () => {
  it('the API role cannot change the value of an entry, even with direct SQL', async () => {
    const goal = await createGoal(alice, habit);
    const entry = (await alice.post('/v1/progress-entries', { goal_id: goal.id, value: 1 })).json();
    const me = (await alice.get('/v1/me')).json();

    await expect(
      withUserTransaction(t.db, me.id, (c) =>
        c.query('UPDATE progress_entry SET value = 99 WHERE id = $1', [entry.id]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('a voided entry cannot be un-voided', async () => {
    const goal = await createGoal(alice, habit);
    const entry = (await alice.post('/v1/progress-entries', { goal_id: goal.id, value: 1 })).json();
    await alice.post(`/v1/progress-entries/${entry.id}/void`, { reason: 'mistake' });
    const me = (await alice.get('/v1/me')).json();

    await expect(
      withUserTransaction(t.db, me.id, (c) =>
        c.query('UPDATE progress_entry SET voided_at = NULL, void_reason = NULL WHERE id = $1', [entry.id]),
      ),
    ).rejects.toThrow(/voided records cannot be changed/);
  });
});
