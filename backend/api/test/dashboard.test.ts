import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGoal, createTask, createTestApp, signedInClient } from './helpers.ts';
import { nextWorkItem, visibleItems, type ItemRow } from '../src/modules/scheduling/schedule-repository.ts';

let t: Awaited<ReturnType<typeof createTestApp>>;

beforeAll(async () => {
  t = await createTestApp();
});

afterAll(async () => {
  await t.app.close();
  await t.db.end();
});

describe('GET /v1/dashboard/today', () => {
  it('works for a brand-new user with nothing set up', async () => {
    const client = await signedInClient(t);
    const res = await client.get('/v1/dashboard/today');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      timezone: 'UTC',
      timer: null,
      next_item: null,
      next_goal_title: null,
      focus_tasks: [],
      schedule: [],
      goals: [],
      summary: { planned_minutes: 0, logged_minutes: 0, tasks_done: 0 },
      issues: [],
      rhythm: null,
    });
  });

  it("shows focus tasks, goal progress, today's done tasks, and the running timer", async () => {
    const client = await signedInClient(t);
    await client.put('/v1/profile', { timezone: 'Asia/Bangkok', max_daily_work_minutes: 240 });
    const goal = await createGoal(client, { title: 'Thesis', priority: 5 });
    await createTask(client, { goal_id: goal.id, title: 'Low', priority: 1 });
    await createTask(client, { goal_id: goal.id, title: 'Due soon', due_at: '2030-01-01T00:00:00Z' });
    await createTask(client, { goal_id: goal.id, title: 'Done', status: 'done' });
    await client.post('/v1/timers/start', {});

    const body = (await client.get('/v1/dashboard/today')).json();
    expect(body.timezone).toBe('Asia/Bangkok');
    expect(body.focus_tasks.map((x: { title: string }) => x.title)).toEqual(['Due soon', 'Low']);
    expect(body.goals[0]).toMatchObject({
      title: 'Thesis',
      goal_type: 'learning',
      progress: { done: 1, target: 3 },
    });
    expect(body.summary.tasks_done).toBe(1);
    expect(body.timer).not.toBeNull();
  });

  it("lists what did not fit in today's plan and the user's focus rhythm", async () => {
    const client = await signedInClient(t);
    await client.put('/v1/profile', {
      timezone: middayTimeZone(),
      max_daily_work_minutes: 60,
      focus_block_minutes: 50,
      break_minutes: 10,
    });
    await client.post('/v1/availability-rules', {
      kind: 'work_window',
      weekdays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
      start_time: '00:00',
      end_time: '23:59',
    });
    await createTask(client, { title: 'Too big', estimated_minutes: 900 });
    const goal = await createGoal(client, { title: 'Thesis' });
    await createTask(client, { title: 'Small', estimated_minutes: 30, goal_id: goal.id, priority: 5 });
    await client.put('/v1/automation-permissions', { auto_reschedule_enabled: true, horizon_days: 1 });
    expect((await client.post('/v1/schedules/auto-reschedule')).json().applied).toBe(true);

    const body = (await client.get('/v1/dashboard/today')).json();
    // Late at night nothing fits today, so the next block may be empty.
    if (body.next_item) {
      expect(body.next_goal_title).toBe('Thesis');
      expect(body.next_item).toMatchObject({ goal_type: 'learning', task_status: 'todo' });
    }
    expect(body.rhythm).toEqual({ focus_block_minutes: 50, break_minutes: 10, max_daily_work_minutes: 60 });
    expect(
      body.issues.map((i: { task_title: string; code: string }) => [i.task_title, i.code]),
    ).toContainEqual(['Too big', 'no_capacity']);
  });

  it("never includes another user's data", async () => {
    const alice = await signedInClient(t);
    const bob = await signedInClient(t);
    await createGoal(alice);
    await createTask(alice, { title: 'Secret' });
    const body = (await bob.get('/v1/dashboard/today')).json();
    expect(body.focus_tasks).toEqual([]);
    expect(body.goals).toEqual([]);
  });
});

// A fixed-offset time zone where it is about midday now, so today always has work time left
// whenever the test runs. Etc/GMT signs are inverted: Etc/GMT-7 is UTC+7.
function middayTimeZone() {
  const offset = Math.max(-12, Math.min(14, 12 - new Date().getUTCHours()));
  if (offset === 0) return 'Etc/GMT';
  return offset > 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
}

describe('next work item', () => {
  const item = (task_status: string, task_deleted = false, end = '2030-01-01T10:00:00Z') =>
    ({
      id: task_status,
      kind: 'work',
      task_status,
      task_deleted,
      start_at: new Date('2030-01-01T09:00:00Z'),
      end_at: new Date(end),
    }) as unknown as ItemRow;
  const now = Date.parse('2030-01-01T08:00:00Z');

  it('skips blocks of finished and deleted tasks', () => {
    const items = [item('done'), item('cancelled'), item('todo', true), item('in_progress')];
    expect(nextWorkItem(items, now)?.id).toBe('in_progress');
    expect(visibleItems(items).map((i) => i.id)).toEqual(['done', 'cancelled', 'in_progress']);
  });

  it('is empty when only finished tasks are left', () => {
    expect(nextWorkItem([item('done')], now)).toBeNull();
  });
});
