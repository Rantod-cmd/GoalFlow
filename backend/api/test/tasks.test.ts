import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGoal, createTask, createTestApp, signedInClient, type Client } from './helpers.ts';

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

describe('tasks', () => {
  it('creates an inbox task with only a title', async () => {
    const task = await createTask(alice);
    expect(task).toMatchObject({
      goal_id: null,
      status: 'todo',
      priority: 3,
      origin: 'user',
      splittable: true,
      depends_on: [],
      version: 1,
    });
  });

  it('sets completed_at when done and clears it when reopened', async () => {
    const task = await createTask(alice);
    const done = (await alice.patch(`/v1/tasks/${task.id}`, { status: 'done' }, 1)).json();
    expect(done.completed_at).not.toBeNull();
    const reopened = (await alice.patch(`/v1/tasks/${task.id}`, { status: 'todo' }, 2)).json();
    expect(reopened.completed_at).toBeNull();
  });

  it('validates estimates and chunk sizes', async () => {
    expect((await alice.post('/v1/tasks', { title: 'x', estimated_minutes: 2000 })).statusCode).toBe(422);
    const res = await alice.post('/v1/tasks', { title: 'x', estimated_minutes: 30, min_chunk_minutes: 45 });
    expect(res.json().errors[0].path).toBe('min_chunk_minutes');
  });

  it('refuses a milestone from a different goal', async () => {
    const goalA = await createGoal(alice);
    const goalB = await createGoal(alice);
    const milestoneB = (await alice.post(`/v1/goals/${goalB.id}/milestones`, { title: 'B1' })).json();
    const res = await alice.post('/v1/tasks', { title: 'x', goal_id: goalA.id, milestone_id: milestoneB.id });
    expect(res.statusCode).toBe(422);
    expect(res.json().errors[0].path).toBe('milestone_id');
  });

  it('filters by goal and status', async () => {
    const goal = await createGoal(alice);
    const task = await createTask(alice, { goal_id: goal.id, status: 'in_progress' });
    await createTask(alice, { goal_id: goal.id });

    const res = await alice.get(`/v1/tasks?goal_id=${goal.id}&status=in_progress`);
    expect(res.json().items.map((x: { id: string }) => x.id)).toEqual([task.id]);
  });
});

describe('subtasks', () => {
  it("inherit the parent's goal and milestone", async () => {
    const goal = await createGoal(alice);
    const milestone = (await alice.post(`/v1/goals/${goal.id}/milestones`, { title: 'M' })).json();
    const parent = await createTask(alice, { goal_id: goal.id, milestone_id: milestone.id });
    const child = await createTask(alice, { parent_task_id: parent.id });
    expect(child).toMatchObject({ goal_id: goal.id, milestone_id: milestone.id });
  });

  it('are only one level deep', async () => {
    const parent = await createTask(alice);
    const child = await createTask(alice, { parent_task_id: parent.id });
    const res = await alice.post('/v1/tasks', { title: 'grandchild', parent_task_id: child.id });
    expect(res.statusCode).toBe(422);

    const reparent = await alice.patch(`/v1/tasks/${parent.id}`, { parent_task_id: child.id }, 1);
    expect(reparent.statusCode).toBe(422);
  });

  it('move with their parent to another goal', async () => {
    const goalA = await createGoal(alice);
    const goalB = await createGoal(alice);
    const parent = await createTask(alice, { goal_id: goalA.id });
    const child = await createTask(alice, { parent_task_id: parent.id });

    const moved = await alice.patch(`/v1/tasks/${parent.id}`, { goal_id: goalB.id }, 1);
    expect(moved.statusCode).toBe(200);
    expect((await alice.get(`/v1/tasks/${child.id}`)).json().goal_id).toBe(goalB.id);
  });

  it('are deleted and restored with their parent', async () => {
    const parent = await createTask(alice);
    const child = await createTask(alice, { parent_task_id: parent.id });

    await alice.delete(`/v1/tasks/${parent.id}`);
    expect((await alice.get(`/v1/tasks/${child.id}`)).statusCode).toBe(404);

    await alice.post(`/v1/tasks/${parent.id}/restore`);
    expect((await alice.get(`/v1/tasks/${child.id}`)).statusCode).toBe(200);
  });

  it('cannot be restored while the parent is deleted', async () => {
    const parent = await createTask(alice);
    const child = await createTask(alice, { parent_task_id: parent.id });
    await alice.delete(`/v1/tasks/${child.id}`);
    await alice.delete(`/v1/tasks/${parent.id}`);

    const res = await alice.post(`/v1/tasks/${child.id}/restore`);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('parent_deleted');
  });
});

describe('dependencies', () => {
  it('stores and replaces the list of prerequisites', async () => {
    const a = await createTask(alice, { title: 'A' });
    const b = await createTask(alice, { title: 'B' });
    const c = await createTask(alice, { title: 'C' });

    const set = await alice.put(`/v1/tasks/${c.id}/dependencies`, { depends_on: [a.id, b.id, a.id] });
    expect(set.statusCode).toBe(200);
    expect(set.json().depends_on.sort()).toEqual([a.id, b.id].sort());

    const replaced = await alice.put(`/v1/tasks/${c.id}/dependencies`, { depends_on: [b.id] });
    expect(replaced.json().depends_on).toEqual([b.id]);
  });

  it('refuses loops', async () => {
    const a = await createTask(alice, { title: 'A' });
    const b = await createTask(alice, { title: 'B' });
    const c = await createTask(alice, { title: 'C' });
    await alice.put(`/v1/tasks/${b.id}/dependencies`, { depends_on: [a.id] });
    await alice.put(`/v1/tasks/${c.id}/dependencies`, { depends_on: [b.id] });

    const loop = await alice.put(`/v1/tasks/${a.id}/dependencies`, { depends_on: [c.id] });
    expect(loop.statusCode).toBe(422);
    expect(loop.json().errors[0].message).toMatch(/loop/);

    const self = await alice.put(`/v1/tasks/${a.id}/dependencies`, { depends_on: [a.id] });
    expect(self.statusCode).toBe(422);
  });

  it('refuses unknown tasks and ignores deleted ones', async () => {
    const a = await createTask(alice);
    const gone = await createTask(alice);
    await alice.delete(`/v1/tasks/${gone.id}`);
    const unknown = await alice.put(`/v1/tasks/${a.id}/dependencies`, { depends_on: [randomUUID()] });
    expect(unknown.statusCode).toBe(422);
    const deleted = await alice.put(`/v1/tasks/${a.id}/dependencies`, { depends_on: [gone.id] });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json().depends_on).toEqual([]);
  });
});
