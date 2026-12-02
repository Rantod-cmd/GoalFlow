import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createTask, createTestApp, signedInClient, type Client } from './helpers.ts';
import { testEnv } from './env.ts';
import { withUserTransaction } from '../src/platform/db.ts';
import { computePlan } from '../src/modules/scheduling/schedule-service.ts';

let t: Awaited<ReturnType<typeof createTestApp>>;

beforeAll(async () => {
  t = await createTestApp();
});

afterAll(async () => {
  await t.app.close();
  await t.db.end();
});

// A fixed future week (Mon 2030-01-07 to Fri 2030-01-11) so results do not depend on today's date.
const WEEK = { range_start: '2030-01-07', range_end: '2030-01-11' };

async function plannerUser(maxDailyMinutes = 240): Promise<Client> {
  const client = await signedInClient(t);
  await client.put('/v1/profile', {
    timezone: 'Asia/Bangkok',
    max_daily_work_minutes: maxDailyMinutes,
    focus_block_minutes: 50,
    break_minutes: 10,
  });
  await client.post('/v1/availability-rules', {
    kind: 'work_window',
    weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
    start_time: '09:00',
    end_time: '17:00',
  });
  return client;
}

async function generate(client: Client, mode?: 'new' | 'reschedule') {
  const res = await client.post('/v1/schedules/generate', { ...WEEK, ...(mode ? { mode } : {}) });
  if (res.statusCode !== 201) throw new Error(`generate failed: ${res.body}`);
  return res.json();
}

type Item = { id: string; kind: string; start_at: string; task_title: string; locked: boolean };
const workItems = (items: Item[]) => items.filter((i) => i.kind === 'work');

describe('schedule plans', () => {
  it('needs a profile first', async () => {
    const client = await signedInClient(t);
    const res = await client.post('/v1/schedules/generate', WEEK);
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('profile_not_configured');
  });

  it('proposes a plan without changing the current schedule, then applies it on accept', async () => {
    const client = await plannerUser();
    await createTask(client, { title: 'Write intro', estimated_minutes: 100 });

    const proposal = await generate(client);
    expect(proposal.plan.status).toBe('proposed');
    expect(workItems(proposal.items)).toHaveLength(2);
    expect(proposal.items.map((i: { kind: string }) => i.kind)).toEqual(['work', 'break', 'work']);
    expect(proposal.items[0].start_at).toBe('2030-01-07T02:00:00.000Z');
    expect(proposal.diff.added).toHaveLength(1);

    const before = await client.get(`/v1/schedules?from=${WEEK.range_start}&to=${WEEK.range_end}`);
    expect(before.json().items).toEqual([]);

    expect((await client.post(`/v1/schedules/${proposal.plan.id}/accept`)).json().status).toBe('accepted');
    const after = (await client.get(`/v1/schedules?from=${WEEK.range_start}&to=${WEEK.range_end}`)).json();
    expect(workItems(after.items)).toHaveLength(2);
    expect(after.items[0].task_title).toBe('Write intro');
  });

  it('refuses to accept a plan made from data that changed since', async () => {
    const client = await plannerUser();
    const task = await createTask(client, { estimated_minutes: 50 });
    const proposal = await generate(client);

    await client.patch(`/v1/tasks/${task.id}`, { estimated_minutes: 120 }, 1);
    const res = await client.post(`/v1/schedules/${proposal.plan.id}/accept`);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('stale_plan');
  });

  it('can be rejected, and a decided plan cannot be decided again', async () => {
    const client = await plannerUser();
    await createTask(client, { estimated_minutes: 50 });
    const proposal = await generate(client);

    expect((await client.post(`/v1/schedules/${proposal.plan.id}/reject`)).json().status).toBe('rejected');
    const again = await client.post(`/v1/schedules/${proposal.plan.id}/accept`);
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe('plan_not_proposed');
  });

  it('reports tasks that cannot be planned', async () => {
    const client = await plannerUser();
    const noEstimate = await createTask(client, { title: 'Unknown size' });
    const proposal = await generate(client);
    expect(proposal.issues).toContainEqual(
      expect.objectContaining({
        task_id: noEstimate.id,
        task_title: 'Unknown size',
        code: 'missing_estimate',
      }),
    );
  });
});

describe('rescheduling', () => {
  it('keeps already planned work in place and only adds what is new', async () => {
    const client = await plannerUser();
    await createTask(client, { title: 'First', estimated_minutes: 50, priority: 1 });
    const first = await generate(client);
    await client.post(`/v1/schedules/${first.plan.id}/accept`);

    await createTask(client, { title: 'Urgent', estimated_minutes: 50, priority: 5 });
    const second = await generate(client, 'reschedule');

    expect(second.diff.moved).toEqual([]);
    expect(second.diff.added).toHaveLength(1);
    const firstItem = workItems(first.items)[0]!;
    expect(workItems(second.items).map((i: { start_at: string }) => i.start_at)).toContain(
      firstItem.start_at,
    );
  });

  it('a fresh plan may reorder, but locked items never move', async () => {
    const client = await plannerUser();
    await createTask(client, { title: 'Pinned', estimated_minutes: 50, priority: 1 });
    const first = await generate(client);
    await client.post(`/v1/schedules/${first.plan.id}/accept`);
    const item = workItems(first.items)[0]!;
    await client.patch(`/v1/schedule-items/${item.id}`, { locked: true }, 1);

    await createTask(client, {
      title: 'Urgent',
      estimated_minutes: 50,
      priority: 5,
      due_at: '2030-01-07T05:00:00Z',
    });
    const fresh = await generate(client, 'new');
    const pinned = workItems(fresh.items).find((i) => i.task_title === 'Pinned')!;
    expect(pinned.start_at).toBe(item.start_at);
    expect(pinned.locked).toBe(true);
  });
});

describe('manual edits', () => {
  it('moves an item, refuses overlaps, and needs explicit consent to go over the daily limit', async () => {
    const client = await plannerUser();
    await createTask(client, { title: 'Long', estimated_minutes: 240 });
    await createTask(client, { title: 'Extra', estimated_minutes: 50 });
    const plan = await generate(client);
    await client.post(`/v1/schedules/${plan.plan.id}/accept`);

    const items = workItems(plan.items) as { id: string; start_at: string; task_title: string }[];
    const monday = items.filter((i) => i.start_at < '2030-01-07T17:00:00Z');
    const extra = items.find((i) => i.task_title === 'Extra')!;

    const overlap = await client.patch(
      `/v1/schedule-items/${extra.id}`,
      { start_at: monday[0]!.start_at },
      1,
    );
    expect(overlap.statusCode).toBe(422);

    const lateMonday = '2030-01-07T09:00:00Z';
    const overLimit = await client.patch(`/v1/schedule-items/${extra.id}`, { start_at: lateMonday }, 1);
    expect(overLimit.json().code).toBe('over_daily_limit');

    const allowed = await client.patch(
      `/v1/schedule-items/${extra.id}`,
      { start_at: lateMonday, allow_over_limit: true },
      1,
    );
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toMatchObject({ over_limit: true, version: 2 });
  });
});

describe('cross-account', () => {
  it("cannot see or decide another user's plans", async () => {
    const alice = await plannerUser();
    const bob = await plannerUser();
    await createTask(alice, { estimated_minutes: 50 });
    const proposal = await generate(alice);

    expect((await bob.get(`/v1/schedules/${proposal.plan.id}`)).statusCode).toBe(404);
    expect((await bob.post(`/v1/schedules/${proposal.plan.id}/accept`)).statusCode).toBe(404);
    expect(
      (await bob.patch(`/v1/schedule-items/${proposal.items[0].id}`, { locked: true }, 1)).statusCode,
    ).toBe(404);

    await alice.post(`/v1/schedules/${proposal.plan.id}/accept`);
    expect(
      (await bob.get(`/v1/schedules?from=${WEEK.range_start}&to=${WEEK.range_end}`)).json().items,
    ).toEqual([]);
  });
});

describe('review fixes (2026-11-29)', () => {
  it('a task waiting for a parent waits for all its open subtasks; subtasks inherit the parent prerequisites', async () => {
    const client = await plannerUser();
    const first = await createTask(client, { title: 'A', estimated_minutes: 50, priority: 1 });
    const parent = await createTask(client, { title: 'P', priority: 1 });
    await client.put(`/v1/tasks/${parent.id}/dependencies`, { depends_on: [first.id] });
    await createTask(client, { title: 'S1', parent_task_id: parent.id, estimated_minutes: 50, priority: 5 });
    await createTask(client, { title: 'S2', parent_task_id: parent.id, estimated_minutes: 50, priority: 5 });
    const after = await createTask(client, { title: 'B', estimated_minutes: 50, priority: 5 });
    await client.put(`/v1/tasks/${after.id}/dependencies`, { depends_on: [parent.id] });

    const plan = await generate(client);
    const startOf = (title: string) => workItems(plan.items).find((i) => i.task_title === title)!.start_at;
    expect(workItems(plan.items).some((i) => i.task_title === 'P')).toBe(false);
    expect(startOf('S1') > startOf('A')).toBe(true);
    expect(startOf('S2') > startOf('A')).toBe(true);
    expect(startOf('B') > startOf('S1') && startOf('B') > startOf('S2')).toBe(true);
  });

  it('respects a block from the evening before the plan starts that runs past midnight', async () => {
    const client = await plannerUser();
    await client.post('/v1/availability-rules', {
      kind: 'work_window',
      weekdays: ['mon'],
      start_time: '00:00',
      end_time: '04:00',
    });
    await client.post('/v1/availability-exceptions', {
      on_date: '2030-01-06',
      kind: 'block',
      start_time: '22:00',
      end_time: '03:00',
    });
    await createTask(client, { estimated_minutes: 50 });
    const plan = await generate(client);
    // 03:00 Bangkok on Monday 2030-01-07 = 2030-01-06T20:00Z.
    expect(workItems(plan.items)[0]!.start_at).toBe('2030-01-06T20:00:00.000Z');
  });

  it('refuses to accept a proposal more than an hour old', async () => {
    const client = await plannerUser();
    await createTask(client, { estimated_minutes: 50 });
    const plan = await generate(client);

    const owner = new pg.Client({ connectionString: testEnv().migrationUrl });
    await owner.connect();
    await owner.query("UPDATE schedule_plan SET created_at = now() - interval '2 hours' WHERE id = $1", [
      plan.plan.id,
    ]);
    await owner.end();

    const res = await client.post(`/v1/schedules/${plan.plan.id}/accept`);
    expect(res.json().code).toBe('stale_plan');
  });

  it('only lets current items be edited, and keeps them inside their plan dates', async () => {
    const client = await plannerUser();
    await createTask(client, { title: 'Old', estimated_minutes: 50 });
    const first = await generate(client);
    await client.post(`/v1/schedules/${first.plan.id}/accept`);
    const second = await generate(client, 'new');
    await client.post(`/v1/schedules/${second.plan.id}/accept`);

    const hidden = workItems(first.items)[0]!;
    expect((await client.patch(`/v1/schedule-items/${hidden.id}`, { locked: true }, 1)).statusCode).toBe(404);

    const current = workItems(second.items)[0]!;
    const outside = await client.patch(
      `/v1/schedule-items/${current.id}`,
      { start_at: '2030-02-01T02:00:00Z' },
      1,
    );
    expect(outside.statusCode).toBe(422);
  });
});

describe('review fixes, round 2 (2026-11-29)', () => {
  it('drops an inherited dependency that would create a loop instead of blocking both tasks', async () => {
    const client = await plannerUser();
    const parent = await createTask(client, { title: 'P' });
    const sub = await createTask(client, { title: 'S1', parent_task_id: parent.id, estimated_minutes: 50 });
    const other = await createTask(client, { title: 'A', estimated_minutes: 50 });
    await client.put(`/v1/tasks/${other.id}/dependencies`, { depends_on: [sub.id] });
    await client.put(`/v1/tasks/${parent.id}/dependencies`, { depends_on: [other.id] });

    const plan = await generate(client);
    expect(plan.issues.filter((i: { code: string }) => i.code === 'dependency_blocked')).toEqual([]);
    const startOf = (title: string) => workItems(plan.items).find((i) => i.task_title === title)!.start_at;
    expect(startOf('A') > startOf('S1')).toBe(true);
  });

  it('does not let an item be moved to where a newer plan hides it', async () => {
    const client = await plannerUser();
    await createTask(client, { title: 'Week task', estimated_minutes: 50 });
    const week = await generate(client);
    await client.post(`/v1/schedules/${week.plan.id}/accept`);

    const wednesday = await client.post('/v1/schedules/generate', {
      range_start: '2030-01-09',
      range_end: '2030-01-09',
      mode: 'new',
    });
    await client.post(`/v1/schedules/${wednesday.json().plan.id}/accept`);

    const monday = workItems(week.items)[0]!;
    const res = await client.patch(
      `/v1/schedule-items/${monday.id}`,
      { start_at: '2030-01-09T09:00:00Z' },
      1,
    );
    expect(res.statusCode).toBe(422);
    expect(res.json().errors[0].message).toMatch(/newer plan/);
  });

  it('planning again during a running block keeps that block and the daily limit', async () => {
    const client = await plannerUser(120);
    await createTask(client, { title: 'Long', estimated_minutes: 400 });
    const first = await generate(client);
    await client.post(`/v1/schedules/${first.plan.id}/accept`);
    const me = (await client.get('/v1/me')).json();

    // 09:20 Bangkok on Monday, inside the 09:00-09:50 block.
    const now = Date.parse('2030-01-07T02:20:00Z');
    const { items } = await withUserTransaction(t.db, me.id, (c) =>
      computePlan(c, me.id, { start: WEEK.range_start, end: WEEK.range_end }, 'new', now),
    );
    const monday = items.filter((i) => i.kind === 'work' && i.start < Date.parse('2030-01-07T17:00:00Z'));
    expect(monday[0]).toMatchObject({
      start: Date.parse('2030-01-07T02:00:00Z'),
      end: Date.parse('2030-01-07T02:50:00Z'),
    });
    const minutes = monday.reduce((sum, i) => sum + (i.end - i.start) / 60000, 0);
    expect(minutes).toBeLessThanOrEqual(120);
  });

  it('a locked block of a finished task is not kept in the next plan', async () => {
    const client = await plannerUser();
    const task = await createTask(client, { title: 'Pinned', estimated_minutes: 50 });
    const first = await generate(client);
    await client.post(`/v1/schedules/${first.plan.id}/accept`);
    await client.patch(`/v1/schedule-items/${workItems(first.items)[0]!.id}`, { locked: true }, 1);
    await client.patch(`/v1/tasks/${task.id}`, { status: 'done' }, 1);

    const fresh = await generate(client, 'new');
    expect(workItems(fresh.items).filter((i) => i.task_title === 'Pinned')).toEqual([]);
  });
});
