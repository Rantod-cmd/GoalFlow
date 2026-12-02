import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

describe('goals', () => {
  it('creates a goal with defaults', async () => {
    const goal = await createGoal(alice);
    expect(goal).toMatchObject({ status: 'active', priority: 3, version: 1, deleted_at: null });
    expect(goal.user_id).toBeUndefined();
  });

  it('is idempotent when the client sends the same id twice', async () => {
    const id = randomUUID();
    const first = await alice.post('/v1/goals', {
      id,
      title: 'Run 10 km',
      goal_type: 'habit',
      progress_method: 'task',
    });
    const second = await alice.post('/v1/goals', {
      id,
      title: 'Run 10 km',
      goal_type: 'habit',
      progress_method: 'task',
    });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(200);
    expect(second.json().id).toBe(id);
  });

  it('refuses an id that already belongs to another user, without revealing it', async () => {
    const goal = await createGoal(alice);
    const res = await bob.post('/v1/goals', {
      id: goal.id,
      title: 'Steal',
      goal_type: 'project',
      progress_method: 'task',
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('id_conflict');
  });

  it('validates fields and cross-field rules', async () => {
    const bad = await alice.post('/v1/goals', { title: '', goal_type: 'dream', progress_method: 'task' });
    expect(bad.statusCode).toBe(422);
    const paths = bad.json().errors.map((e: { path: string }) => e.path);
    expect(paths).toEqual(expect.arrayContaining(['title', 'goal_type']));

    const freq = await alice.post('/v1/goals', {
      title: 'Gym',
      goal_type: 'habit',
      progress_method: 'frequency',
    });
    expect(freq.statusCode).toBe(422);

    const dates = await alice.post('/v1/goals', {
      title: 'Thesis',
      goal_type: 'project',
      progress_method: 'milestone',
      start_date: '2026-12-10',
      target_date: '2026-12-01',
    });
    expect(dates.json().errors[0].path).toBe('target_date');
  });

  it('rejects unknown fields such as user_id', async () => {
    const res = await alice.post('/v1/goals', {
      title: 'X',
      goal_type: 'project',
      progress_method: 'task',
      user_id: randomUUID(),
    });
    expect(res.statusCode).toBe(422);
  });

  it('stores frequency goals with period and target', async () => {
    const goal = await createGoal(alice, {
      goal_type: 'habit',
      progress_method: 'frequency',
      frequency_period: 'week',
      progress_target: 3,
    });
    expect(goal).toMatchObject({ frequency_period: 'week', progress_target: 3 });
  });

  it('updates with the current version and refuses a stale one', async () => {
    const goal = await createGoal(alice);

    const ok = await alice.patch(`/v1/goals/${goal.id}`, { title: 'Learn Spanish B1' }, 1);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ title: 'Learn Spanish B1', version: 2 });

    const stale = await alice.patch(`/v1/goals/${goal.id}`, { title: 'Old edit' }, 1);
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe('version_conflict');
    expect(stale.json().current.title).toBe('Learn Spanish B1');
  });

  it('requires If-Match on updates', async () => {
    const goal = await createGoal(alice);
    const res = await alice.patch(`/v1/goals/${goal.id}`, { title: 'No version' });
    expect(res.statusCode).toBe(428);
  });

  it('archives by status change', async () => {
    const goal = await createGoal(alice);
    const res = await alice.patch(`/v1/goals/${goal.id}`, { status: 'archived' }, 1);
    expect(res.json().status).toBe('archived');
    const list = await alice.get('/v1/goals?status=archived');
    expect(list.json().items.map((g: { id: string }) => g.id)).toContain(goal.id);
  });

  it('soft-deletes a goal with its milestones and tasks, and restores them together', async () => {
    const goal = await createGoal(alice);
    const milestone = (await alice.post(`/v1/goals/${goal.id}/milestones`, { title: 'Basics' })).json();
    const task = await createTask(alice, { goal_id: goal.id, milestone_id: milestone.id });
    const removedEarlier = await createTask(alice, { goal_id: goal.id });
    await alice.delete(`/v1/tasks/${removedEarlier.id}`);

    expect((await alice.delete(`/v1/goals/${goal.id}`)).statusCode).toBe(200);
    expect((await alice.get(`/v1/goals/${goal.id}`)).statusCode).toBe(404);
    expect((await alice.get(`/v1/tasks/${task.id}`)).statusCode).toBe(404);

    expect((await alice.post(`/v1/goals/${goal.id}/restore`)).statusCode).toBe(200);
    expect((await alice.get(`/v1/tasks/${task.id}`)).statusCode).toBe(200);
    expect((await alice.get(`/v1/goals/${goal.id}/milestones`)).json().items).toHaveLength(1);
    expect((await alice.get(`/v1/tasks/${removedEarlier.id}`)).statusCode).toBe(404);
  });

  it('pages through the list with a cursor', async () => {
    const carol = await signedInClient(t);
    for (let i = 0; i < 3; i++) await createGoal(carol, { title: `Goal ${i}` });

    const page1 = (await carol.get('/v1/goals?limit=2')).json();
    expect(page1.items).toHaveLength(2);
    const page2 = (await carol.get(`/v1/goals?limit=2&cursor=${page1.next_cursor}`)).json();
    expect(page2.items).toHaveLength(1);
    expect(page2.next_cursor).toBeNull();
  });
});

describe('milestones', () => {
  it('creates, lists, completes, and deletes a milestone', async () => {
    const goal = await createGoal(alice);
    const milestone = (await alice.post(`/v1/goals/${goal.id}/milestones`, { title: 'Chapter 1' })).json();
    expect(milestone.status).toBe('open');

    const done = await alice.patch(`/v1/milestones/${milestone.id}`, { status: 'done' }, 1);
    expect(done.json().completed_at).not.toBeNull();

    const task = await createTask(alice, { goal_id: goal.id, milestone_id: milestone.id });
    await alice.delete(`/v1/milestones/${milestone.id}`);

    const after = (await alice.get(`/v1/tasks/${task.id}`)).json();
    expect(after.milestone_id).toBeNull();
    expect(after.goal_id).toBe(goal.id);
  });
});

describe('cross-account access through the API', () => {
  it("returns 404 for every operation on another user's goal", async () => {
    const goal = await createGoal(alice);
    expect((await bob.get(`/v1/goals/${goal.id}`)).statusCode).toBe(404);
    expect((await bob.patch(`/v1/goals/${goal.id}`, { title: 'x' }, 1)).statusCode).toBe(404);
    expect((await bob.delete(`/v1/goals/${goal.id}`)).statusCode).toBe(404);
    expect((await bob.post(`/v1/goals/${goal.id}/restore`)).statusCode).toBe(404);
    expect((await bob.get(`/v1/goals/${goal.id}/milestones`)).statusCode).toBe(404);
    expect((await bob.post(`/v1/goals/${goal.id}/milestones`, { title: 'x' })).statusCode).toBe(404);
  });

  it("does not list another user's goals", async () => {
    const goal = await createGoal(alice);
    const ids = (await bob.get('/v1/goals?limit=200')).json().items.map((g: { id: string }) => g.id);
    expect(ids).not.toContain(goal.id);
  });

  it("cannot attach a task to another user's goal, milestone, or parent task", async () => {
    const goal = await createGoal(alice);
    const milestone = (await alice.post(`/v1/goals/${goal.id}/milestones`, { title: 'M' })).json();
    const parent = await createTask(alice, { goal_id: goal.id });

    expect((await bob.post('/v1/tasks', { title: 'x', goal_id: goal.id })).statusCode).toBe(422);
    expect((await bob.post('/v1/tasks', { title: 'x', parent_task_id: parent.id })).statusCode).toBe(422);
    const bobGoal = await createGoal(bob);
    expect(
      (await bob.post('/v1/tasks', { title: 'x', goal_id: bobGoal.id, milestone_id: milestone.id }))
        .statusCode,
    ).toBe(422);
  });

  it('a deleted prerequisite drops out of depends_on and does not block later edits', async () => {
    const first = await createTask(alice);
    const second = await createTask(alice);
    const waiting = await createTask(alice);
    await alice.put(`/v1/tasks/${waiting.id}/dependencies`, { depends_on: [first.id] });
    await alice.delete(`/v1/tasks/${first.id}`);

    expect((await alice.get(`/v1/tasks/${waiting.id}`)).json().depends_on).toEqual([]);
    // A screen with old data still sends the deleted id.
    const res = await alice.put(`/v1/tasks/${waiting.id}/dependencies`, {
      depends_on: [first.id, second.id],
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().depends_on).toEqual([second.id]);

    await alice.post(`/v1/tasks/${first.id}/restore`);
    expect((await alice.get(`/v1/tasks/${waiting.id}`)).json().depends_on.sort()).toEqual(
      [first.id, second.id].sort(),
    );
  });

  it("cannot depend on another user's task", async () => {
    const aliceTask = await createTask(alice);
    const bobTask = await createTask(bob);
    const res = await bob.put(`/v1/tasks/${bobTask.id}/dependencies`, { depends_on: [aliceTask.id] });
    expect(res.statusCode).toBe(422);
  });
});
