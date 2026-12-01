import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, localDateOf, localToUtc } from '@goalflow/scheduler';
import { withUserTransaction } from '../src/platform/db.ts';
import { createTask, createTestApp, signedInClient, type Client } from './helpers.ts';

let t: Awaited<ReturnType<typeof createTestApp>>;

beforeAll(async () => {
  t = await createTestApp();
});

afterAll(async () => {
  await t.app.close();
  await t.db.end();
});

const TZ = 'Asia/Bangkok';

// Free all day every day, so tests do not depend on the time they run.
async function plannerUser(): Promise<Client> {
  const client = await signedInClient(t);
  await client.put('/v1/profile', {
    timezone: TZ,
    max_daily_work_minutes: 240,
    focus_block_minutes: 50,
    break_minutes: 10,
  });
  await client.post('/v1/availability-rules', {
    kind: 'work_window',
    weekdays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
    start_time: '00:00',
    end_time: '23:59',
  });
  return client;
}

async function allow(client: Client, horizon = 3) {
  const res = await client.put('/v1/automation-permissions', {
    auto_reschedule_enabled: true,
    horizon_days: horizon,
  });
  expect(res.statusCode).toBe(200);
}

async function currentSchedule(client: Client) {
  const today = localDateOf(TZ, Date.now());
  const res = await client.get(`/v1/schedules?from=${addDays(today, -1)}&to=${addDays(today, 7)}`);
  return res.json().items as {
    id: string;
    task_id: string;
    kind: string;
    start_at: string;
    end_at: string;
  }[];
}

const minutesOf = (items: { start_at: string; end_at: string }[]) =>
  items.reduce((sum, i) => sum + (Date.parse(i.end_at) - Date.parse(i.start_at)) / 60000, 0);

describe('automation permissions', () => {
  it('is off by default and does nothing until the user allows it', async () => {
    const client = await plannerUser();
    await createTask(client, { estimated_minutes: 100 });

    const permission = (await client.get('/v1/automation-permissions')).json();
    expect(permission).toMatchObject({ auto_reschedule_enabled: false, horizon_days: 7, granted_at: null });

    const res = await client.post('/v1/schedules/auto-reschedule');
    expect(res.json()).toEqual({ applied: false, reason: 'not_authorized' });
    expect(await currentSchedule(client)).toEqual([]);
  });

  it('records when and how the permission changes, and turning it off stops automation', async () => {
    const client = await plannerUser();
    await allow(client, 5);
    const on = (await client.get('/v1/automation-permissions')).json();
    expect(on).toMatchObject({ auto_reschedule_enabled: true, horizon_days: 5, version: 1 });
    expect(on.granted_at).not.toBeNull();

    const off = (await client.put('/v1/automation-permissions', { auto_reschedule_enabled: false })).json();
    expect(off).toMatchObject({
      auto_reschedule_enabled: false,
      horizon_days: 5,
      granted_at: null,
      version: 2,
    });

    await createTask(client, { estimated_minutes: 50 });
    expect((await client.post('/v1/schedules/auto-reschedule')).json().reason).toBe('not_authorized');

    const events = (await client.get('/v1/audit-events')).json().items;
    expect(events.map((e: { actor: string; entity_type: string }) => [e.actor, e.entity_type])).toEqual([
      ['user', 'automation_permission'],
      ['user', 'automation_permission'],
    ]);
  });

  it('rejects a horizon outside 1 to 28 days', async () => {
    const client = await plannerUser();
    const res = await client.put('/v1/automation-permissions', {
      auto_reschedule_enabled: true,
      horizon_days: 40,
    });
    expect(res.statusCode).toBe(422);
  });
});

describe('automatic rescheduling', () => {
  it('applies a schedule within the hard rules, changes no task, and is quiet when nothing changed', async () => {
    const client = await plannerUser();
    const task = await createTask(client, { estimated_minutes: 100, due_at: '2099-01-01T00:00:00Z' });
    await allow(client);
    const startedAt = Date.now();

    const res = await client.post('/v1/schedules/auto-reschedule');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.applied).toBe(true);
    expect(body.plan).toMatchObject({ origin: 'auto_reschedule', status: 'accepted', mode: 'reschedule' });
    expect(body.diff.added).toEqual([task.id]);

    const items = (await currentSchedule(client)).filter((i) => i.kind === 'work');
    expect(minutesOf(items)).toBe(100);
    for (const item of items) expect(Date.parse(item.start_at)).toBeGreaterThanOrEqual(startedAt - 60_000);

    // The task itself (deadline, estimate, version) is never changed by automation.
    const after = (await client.get(`/v1/tasks/${task.id}`)).json();
    expect(after).toMatchObject({ version: 1, due_at: '2099-01-01T00:00:00.000Z', estimated_minutes: 100 });

    expect((await client.post('/v1/schedules/auto-reschedule')).json()).toEqual({
      applied: false,
      reason: 'no_changes',
    });

    const events = (await client.get('/v1/audit-events')).json().items;
    expect(events[0]).toMatchObject({
      actor: 'auto_reschedule',
      action: 'auto_reschedule',
      entity_id: body.plan.id,
      undone_by: null,
    });
    expect(events[0].after.diff.added).toEqual([task.id]);
  });

  it('replans missed work without adding hours, keeps locked items, and keeps the record of past work', async () => {
    const client = await plannerUser();
    const me = (await client.get('/v1/me')).json();
    const missed = await createTask(client, { title: 'Missed', estimated_minutes: 50 });
    const pinned = await createTask(client, { title: 'Pinned', estimated_minutes: 50 });

    // An accepted plan whose only item for "Missed" ended 20 minutes ago, plus a locked item
    // for "Pinned" two days from now.
    const now = Date.now();
    const today = localDateOf(TZ, now);
    const pastStart = new Date(now - 70 * 60000);
    const pastEnd = new Date(now - 20 * 60000);
    const lockedStart = new Date(localToUtc(TZ, addDays(today, 2), 10 * 60));
    await withUserTransaction(t.db, me.id, async (c) => {
      const plan = await c.query<{ id: string }>(
        `INSERT INTO schedule_plan (user_id, range_start, range_end, range_start_at, range_end_at, status, mode,
           input_fingerprint, scheduler_version, explanation, decided_at)
         VALUES ($1, $2, $3, $4, $5, 'accepted', 'new', 'x', 'test', '{}', now() - interval '1 hour')
         RETURNING id`,
        [
          me.id,
          addDays(today, -1),
          addDays(today, 3),
          new Date(localToUtc(TZ, addDays(today, -1), 0)),
          new Date(localToUtc(TZ, addDays(today, 4), 0)),
        ],
      );
      const planId = plan.rows[0]?.id;
      await c.query(
        `INSERT INTO schedule_item (user_id, plan_id, task_id, kind, start_at, end_at, locked)
         VALUES ($1, $2, $3, 'work', $4, $5, false), ($1, $2, $6, 'work', $7, $8, true)`,
        [
          me.id,
          planId,
          missed.id,
          pastStart,
          pastEnd,
          pinned.id,
          lockedStart,
          new Date(lockedStart.getTime() + 50 * 60000),
        ],
      );
    });

    await allow(client);
    const body = (await client.post('/v1/schedules/auto-reschedule')).json();
    expect(body.applied).toBe(true);

    const items = (await currentSchedule(client)).filter((i) => i.kind === 'work');
    const missedItems = items.filter((i) => i.task_id === missed.id);
    const future = missedItems.filter((i) => Date.parse(i.start_at) >= now);
    expect(minutesOf(future)).toBe(50);
    // The past item is still shown when it falls inside the new plan (today).
    if (localDateOf(TZ, pastStart.getTime()) === today) {
      expect(missedItems.some((i) => Date.parse(i.start_at) === pastStart.getTime())).toBe(true);
    }
    expect(items.filter((i) => i.task_id === pinned.id).map((i) => Date.parse(i.start_at))).toEqual([
      lockedStart.getTime(),
    ]);

    // No local day gets more than the daily limit, counting the past item.
    const perDay = new Map<string, number>();
    for (const item of items) {
      const day = localDateOf(TZ, Date.parse(item.start_at));
      perDay.set(day, (perDay.get(day) ?? 0) + minutesOf([item]));
    }
    for (const total of perDay.values()) expect(total).toBeLessThanOrEqual(240);
  });
});

describe('undo', () => {
  it('restores the previous schedule and does not redo the same change', async () => {
    const client = await plannerUser();
    await createTask(client, { estimated_minutes: 100 });
    await allow(client);
    const applied = (await client.post('/v1/schedules/auto-reschedule')).json();

    const res = await client.post(`/v1/audit-events/${applied.audit_event_id}/undo`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ undone: true, plan_id: applied.plan.id });
    expect(await currentSchedule(client)).toEqual([]);

    expect((await client.post('/v1/schedules/auto-reschedule')).json()).toEqual({
      applied: false,
      reason: 'undone_by_user',
    });
    const again = await client.post(`/v1/audit-events/${applied.audit_event_id}/undo`);
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe('already_undone');

    const events = (await client.get('/v1/audit-events')).json().items;
    const original = events.find((e: { id: string }) => e.id === applied.audit_event_id);
    expect(original.undone_by).toBe(events[0].id);
    expect(events[0]).toMatchObject({ actor: 'user', action: 'undo', undo_of: applied.audit_event_id });
  });

  it('applies again once the data changes after an undo', async () => {
    const client = await plannerUser();
    await createTask(client, { estimated_minutes: 50 });
    await allow(client);
    const applied = (await client.post('/v1/schedules/auto-reschedule')).json();
    await client.post(`/v1/audit-events/${applied.audit_event_id}/undo`);

    await createTask(client, { estimated_minutes: 50 });
    expect((await client.post('/v1/schedules/auto-reschedule')).json().applied).toBe(true);
  });

  it('refuses when an item from the change was edited since', async () => {
    const client = await plannerUser();
    await createTask(client, { estimated_minutes: 50 });
    await allow(client);
    const applied = (await client.post('/v1/schedules/auto-reschedule')).json();
    const item = (await currentSchedule(client)).find((i) => i.kind === 'work');
    expect((await client.patch(`/v1/schedule-items/${item?.id}`, { locked: true }, 1)).statusCode).toBe(200);

    const res = await client.post(`/v1/audit-events/${applied.audit_event_id}/undo`);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('undo_not_possible');
  });

  it('refuses when a newer schedule was applied after the change', async () => {
    const client = await plannerUser();
    await createTask(client, { estimated_minutes: 50 });
    await allow(client);
    const first = (await client.post('/v1/schedules/auto-reschedule')).json();
    await createTask(client, { estimated_minutes: 50 });
    expect((await client.post('/v1/schedules/auto-reschedule')).json().applied).toBe(true);

    const res = await client.post(`/v1/audit-events/${first.audit_event_id}/undo`);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('undo_not_possible');
  });

  it('only undoes automatic changes', async () => {
    const client = await plannerUser();
    await allow(client);
    const event = (await client.get('/v1/audit-events')).json().items[0];
    const res = await client.post(`/v1/audit-events/${event.id}/undo`);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('undo_not_supported');
  });

  it("cannot see or undo another user's changes", async () => {
    const owner = await plannerUser();
    await createTask(owner, { estimated_minutes: 50 });
    await allow(owner);
    const applied = (await owner.post('/v1/schedules/auto-reschedule')).json();

    const other = await plannerUser();
    expect((await other.get('/v1/audit-events')).json().items).toEqual([]);
    expect((await other.post(`/v1/audit-events/${applied.audit_event_id}/undo`)).statusCode).toBe(404);
  });
});
