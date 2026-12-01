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

const habit = {
  goal_type: 'habit',
  progress_method: 'frequency',
  frequency_period: 'week',
  progress_target: 3,
};

// Tracks 30 minutes on the goal, ending one minute ago.
async function trackTime(client: Client, goalId: string) {
  const started = new Date(Date.now() - 31 * 60_000).toISOString();
  const res = await client.post('/v1/time-logs', {
    goal_id: goalId,
    started_at: started,
    duration_minutes: 30,
  });
  if (res.statusCode !== 201) throw new Error(res.body);
}

async function pending(client: Client, goalId: string) {
  return (await client.get(`/v1/progress-suggestions?goal_id=${goalId}`)).json().items;
}

describe('progress suggestions', () => {
  it('suggests one session for a day with tracked time and no session, once', async () => {
    const goal = await createGoal(alice, habit);
    expect(await pending(alice, goal.id)).toEqual([]);

    await trackTime(alice, goal.id);
    const items = await pending(alice, goal.id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'missing_session', status: 'pending' });
    expect(items[0].proposed).toMatchObject({ value: 1, tracked_minutes: 30, tasks_done: 0 });

    expect(await pending(alice, goal.id)).toHaveLength(1);
    // A suggestion never counts as progress on its own.
    expect((await alice.get(`/v1/goals/${goal.id}/progress`)).json().done).toBe(0);
  });

  it('counts a finished task as activity', async () => {
    const goal = await createGoal(alice, habit);
    const task = await createTask(alice, { goal_id: goal.id });
    await alice.patch(`/v1/tasks/${task.id}`, { status: 'done' }, task.version);
    const items = await pending(alice, goal.id);
    expect(items).toHaveLength(1);
    expect(items[0].proposed.tasks_done).toBe(1);
  });

  it('accepting adds a confirmed entry linked to the suggestion, with the value the user chose', async () => {
    const goal = await createGoal(alice, habit);
    await trackTime(alice, goal.id);
    const [suggestion] = await pending(alice, goal.id);

    const res = await alice.post(`/v1/progress-suggestions/${suggestion.id}/accept`, { value: 2 });
    expect(res.statusCode).toBe(200);
    expect(res.json().suggestion).toMatchObject({ status: 'accepted' });
    expect(res.json().entry).toMatchObject({
      value: 2,
      entry_source: 'accepted_suggestion',
      suggestion_id: suggestion.id,
      local_date: suggestion.local_date,
    });
    expect((await alice.get(`/v1/goals/${goal.id}/progress`)).json().done).toBe(2);

    const again = await alice.post(`/v1/progress-suggestions/${suggestion.id}/accept`, {});
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe('already_decided');
    expect(await pending(alice, goal.id)).toEqual([]);
  });

  it('a rejected suggestion is not suggested again', async () => {
    const goal = await createGoal(alice, habit);
    await trackTime(alice, goal.id);
    const [suggestion] = await pending(alice, goal.id);
    const res = await alice.post(`/v1/progress-suggestions/${suggestion.id}/reject`, {});
    expect(res.json().status).toBe('rejected');
    await trackTime(alice, goal.id);
    expect(await pending(alice, goal.id)).toEqual([]);
  });

  it('closes a suggestion when the user logs the session themselves, and refuses to double it', async () => {
    const goal = await createGoal(alice, habit);
    await trackTime(alice, goal.id);
    const [suggestion] = await pending(alice, goal.id);
    await alice.post('/v1/progress-entries', { goal_id: goal.id, value: 1 });

    const res = await alice.post(`/v1/progress-suggestions/${suggestion.id}/accept`, {});
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('stale_suggestion');
    expect((await alice.get(`/v1/goals/${goal.id}/progress`)).json().done).toBe(1);
    expect(await pending(alice, goal.id)).toEqual([]);
  });

  it('makes no suggestions for goals that are not frequency goals', async () => {
    const goal = await createGoal(alice, { progress_method: 'time', progress_target: 600 });
    await trackTime(alice, goal.id);
    expect(await pending(alice, goal.id)).toEqual([]);
  });

  it('validates the accepted value', async () => {
    const goal = await createGoal(alice, habit);
    await trackTime(alice, goal.id);
    const [suggestion] = await pending(alice, goal.id);
    const res = await alice.post(`/v1/progress-suggestions/${suggestion.id}/accept`, { value: 0 });
    expect(res.statusCode).toBe(422);
  });

  it("cannot see, accept, or reject another user's suggestions", async () => {
    const goal = await createGoal(alice, habit);
    await trackTime(alice, goal.id);
    const [suggestion] = await pending(alice, goal.id);

    expect((await bob.get('/v1/progress-suggestions')).json().items).toEqual([]);
    expect((await bob.post(`/v1/progress-suggestions/${suggestion.id}/accept`, {})).statusCode).toBe(404);
    expect((await bob.post(`/v1/progress-suggestions/${suggestion.id}/reject`, {})).statusCode).toBe(404);
    expect(await pending(alice, goal.id)).toHaveLength(1);
  });
});
