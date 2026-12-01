import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, signedInClient, type Client } from './helpers.ts';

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

describe('profile', () => {
  let ownerToken: string;

  beforeAll(async () => {
    ownerToken = await t.signToken(`sub-profile-owner-${Date.now()}`);
  });

  async function put(body: object, version?: number) {
    const headers: Record<string, string> = { authorization: `Bearer ${ownerToken}` };
    if (version !== undefined) headers['if-match'] = String(version);
    return t.app.inject({ method: 'PUT', url: '/v1/profile', headers, payload: body });
  }

  async function get() {
    return t.app.inject({
      method: 'GET',
      url: '/v1/profile',
      headers: { authorization: `Bearer ${ownerToken}` },
    });
  }

  it('reports a missing profile clearly', async () => {
    const res = await get();
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('profile_not_configured');
  });

  it('creates the profile with defaults on first PUT', async () => {
    const res = await put({ timezone: 'Asia/Bangkok', max_daily_work_minutes: 360, wake_time: '07:00' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      timezone: 'Asia/Bangkok',
      max_daily_work_minutes: 360,
      wake_time: '07:00',
      sleep_time: null,
      focus_block_minutes: 50,
      break_minutes: 5,
      slot_minutes: 15,
      learning_enabled: true,
      version: 1,
    });
  });

  it('requires If-Match once the profile exists', async () => {
    const res = await put({ timezone: 'Asia/Bangkok', max_daily_work_minutes: 300 });
    expect(res.statusCode).toBe(428);
  });

  it('replaces the whole profile with the current version', async () => {
    const res = await put(
      { timezone: 'Europe/London', max_daily_work_minutes: 300, focus_block_minutes: 25 },
      1,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      timezone: 'Europe/London',
      focus_block_minutes: 25,
      wake_time: null,
      version: 2,
    });
  });

  it('refuses a stale version', async () => {
    const res = await put({ timezone: 'Asia/Bangkok', max_daily_work_minutes: 300 }, 1);
    expect(res.statusCode).toBe(409);
    expect(res.json().current.version).toBe(2);
  });

  it('validates timezone, limits, and times', async () => {
    const offset = await put({ timezone: '+07:00', max_daily_work_minutes: 300 }, 2);
    expect(offset.json().errors[0].path).toBe('timezone');

    const tooLong = await put(
      { timezone: 'Asia/Bangkok', max_daily_work_minutes: 30, focus_block_minutes: 50 },
      2,
    );
    expect(tooLong.json().errors[0].path).toBe('focus_block_minutes');

    const badTime = await put({ timezone: 'Asia/Bangkok', max_daily_work_minutes: 300, wake_time: '7am' }, 2);
    expect(badTime.statusCode).toBe(422);

    const overLimit = await put({ timezone: 'Asia/Bangkok', max_daily_work_minutes: 2000 }, 2);
    expect(overLimit.statusCode).toBe(422);

    const badSlot = await put({ timezone: 'Asia/Bangkok', max_daily_work_minutes: 300, slot_minutes: 7 }, 2);
    expect(badSlot.statusCode).toBe(422);
  });

  it('is never visible to another user', async () => {
    expect((await bob.get('/v1/profile')).statusCode).toBe(404);
  });
});

describe('availability rules', () => {
  it('creates, lists, updates, and deletes a rule', async () => {
    const created = await alice.post('/v1/availability-rules', {
      kind: 'work_window',
      weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
      start_time: '09:00',
      end_time: '17:00',
      label: 'Weekdays',
    });
    expect(created.statusCode).toBe(201);
    const rule = created.json();
    expect(rule.weekdays).toEqual(['mon', 'tue', 'wed', 'thu', 'fri']);

    const updated = await alice.patch(
      `/v1/availability-rules/${rule.id}`,
      { weekdays: ['sat'], end_time: '12:00' },
      1,
    );
    expect(updated.json()).toMatchObject({ weekdays: ['sat'], end_time: '12:00', version: 2 });

    const list = await alice.get('/v1/availability-rules');
    expect(list.json().items.map((r: { id: string }) => r.id)).toContain(rule.id);

    expect((await alice.delete(`/v1/availability-rules/${rule.id}`)).statusCode).toBe(200);
    const after = await alice.get('/v1/availability-rules');
    expect(after.json().items.map((r: { id: string }) => r.id)).not.toContain(rule.id);
  });

  it('accepts a window that crosses midnight', async () => {
    const res = await alice.post('/v1/availability-rules', {
      kind: 'protected_rest',
      weekdays: ['fri'],
      start_time: '22:00',
      end_time: '02:00',
    });
    expect(res.statusCode).toBe(201);
  });

  it('validates rules', async () => {
    const noDays = await alice.post('/v1/availability-rules', {
      kind: 'commitment',
      weekdays: [],
      start_time: '09:00',
      end_time: '10:00',
    });
    expect(noDays.json().errors[0].path).toBe('weekdays');

    const badDay = await alice.post('/v1/availability-rules', {
      kind: 'commitment',
      weekdays: ['funday'],
      start_time: '09:00',
      end_time: '10:00',
    });
    expect(badDay.statusCode).toBe(422);

    const rule = (
      await alice.post('/v1/availability-rules', {
        kind: 'commitment',
        weekdays: ['mon'],
        start_time: '09:00',
        end_time: '10:00',
      })
    ).json();
    const zero = await alice.patch(`/v1/availability-rules/${rule.id}`, { end_time: '09:00' }, 1);
    expect(zero.json().errors[0].path).toBe('end_time');
  });

  it('hides rules from other users', async () => {
    const rule = (
      await alice.post('/v1/availability-rules', {
        kind: 'work_window',
        weekdays: ['mon'],
        start_time: '09:00',
        end_time: '12:00',
      })
    ).json();
    expect((await bob.get('/v1/availability-rules')).json().items).toEqual([]);
    expect((await bob.patch(`/v1/availability-rules/${rule.id}`, { label: 'x' }, 1)).statusCode).toBe(404);
    expect((await bob.delete(`/v1/availability-rules/${rule.id}`)).statusCode).toBe(404);
  });
});

describe('availability exceptions', () => {
  it('creates a day off and a block, and filters by date range', async () => {
    const dayOff = await alice.post('/v1/availability-exceptions', {
      on_date: '2026-12-31',
      kind: 'day_off',
    });
    expect(dayOff.statusCode).toBe(201);
    const block = await alice.post('/v1/availability-exceptions', {
      on_date: '2027-01-05',
      kind: 'block',
      start_time: '13:00',
      end_time: '15:00',
      label: 'Dentist',
    });
    expect(block.statusCode).toBe(201);

    const december = await alice.get('/v1/availability-exceptions?from=2026-12-01&to=2026-12-31');
    expect(december.json().items.map((e: { id: string }) => e.id)).toEqual([dayOff.json().id]);
  });

  it('validates time ranges per kind', async () => {
    const dayOffWithTimes = await alice.post('/v1/availability-exceptions', {
      on_date: '2026-12-24',
      kind: 'day_off',
      start_time: '09:00',
      end_time: '10:00',
    });
    expect(dayOffWithTimes.statusCode).toBe(422);

    const blockWithoutTimes = await alice.post('/v1/availability-exceptions', {
      on_date: '2026-12-24',
      kind: 'block',
    });
    expect(blockWithoutTimes.statusCode).toBe(422);
  });

  it('deletes an exception and hides it from other users', async () => {
    const exception = (
      await alice.post('/v1/availability-exceptions', { on_date: '2027-02-01', kind: 'day_off' })
    ).json();
    expect((await bob.delete(`/v1/availability-exceptions/${exception.id}`)).statusCode).toBe(404);
    expect((await bob.get('/v1/availability-exceptions')).json().items).toEqual([]);
    expect((await alice.delete(`/v1/availability-exceptions/${exception.id}`)).statusCode).toBe(200);
  });
});
