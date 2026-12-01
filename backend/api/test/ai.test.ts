import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processNextJob, type LlmProvider } from '@goalflow/ai-core';
import { withUserTransaction } from '../src/platform/db.ts';
import { createGoal, createTestApp } from './helpers.ts';

let t: Awaited<ReturnType<typeof createTestApp>>;
let apiUrl: string;

beforeAll(async () => {
  t = await createTestApp();
  await t.app.listen({ host: '127.0.0.1', port: 0 });
  apiUrl = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await t.app.close();
  await t.db.end();
});

const VALID_PLAN = JSON.stringify({
  clarified_outcome: 'Hold a basic conversation in Spanish',
  assumptions: ['30 minutes per day'],
  tasks: [
    { ref: 't1', title: 'Learn greetings', estimated_minutes: 30, priority: 4, depends_on: [] },
    { ref: 't2', title: 'Learn numbers', estimated_minutes: 45, priority: 3, depends_on: ['t1'] },
    { ref: 't3', title: 'Practice dialogues', estimated_minutes: 60, priority: 3, depends_on: ['t2'] },
  ],
});

function fakeProvider(answer: string | (() => Promise<string>)): LlmProvider {
  return {
    id: 'fake',
    location: 'local',
    listModels: async () => ['fake-model'],
    generateJson: async () => ({
      text: typeof answer === 'string' ? answer : await answer(),
      model: 'fake-model',
    }),
  };
}

// A signed-in user with a registered desktop device and one goal.
async function setup() {
  const token = await t.signToken(`sub-${randomUUID()}`);
  const headers = { authorization: `Bearer ${token}` };
  const call = (method: string, url: string, payload?: object, extra: Record<string, string> = {}) =>
    t.app.inject({ method: method as 'GET', url, headers: { ...headers, ...extra }, payload });

  const deviceId = randomUUID();
  await call('POST', '/v1/devices', {
    id: deviceId,
    platform: 'windows',
    display_name: 'Desktop',
    local_llm_capable: true,
  });

  const client = {
    get: (url: string) => call('GET', url),
    post: (url: string, payload?: object) => call('POST', url, payload),
    put: (url: string, payload: object) => call('PUT', url, payload),
    delete: (url: string) => call('DELETE', url),
    patch: (url: string, payload: object, version?: number) =>
      call('PATCH', url, payload, version === undefined ? {} : { 'if-match': String(version) }),
  };
  const goal = await createGoal(client, { title: 'Learn Spanish' });

  const worker = (provider: LlmProvider, id = deviceId) => ({
    apiUrl,
    getAccessToken: async () => token,
    deviceId: id,
    provider,
    heartbeatMs: 50,
  });

  return { call, client, deviceId, goal, worker };
}

async function queueJob(s: Awaited<ReturnType<typeof setup>>) {
  const res = await s.call('POST', '/v1/ai/jobs', { job_type: 'plan_goal', input: { goal_id: s.goal.id } });
  expect(res.statusCode).toBe(202);
  return res.json();
}

describe('AI job queue', () => {
  it('queues a job that waits for the desktop, idempotent by key', async () => {
    const s = await setup();
    const first = await s.call(
      'POST',
      '/v1/ai/jobs',
      { job_type: 'plan_goal', input: { goal_id: s.goal.id } },
      {
        'idempotency-key': 'k1',
      },
    );
    const second = await s.call(
      'POST',
      '/v1/ai/jobs',
      { job_type: 'plan_goal', input: { goal_id: s.goal.id } },
      {
        'idempotency-key': 'k1',
      },
    );
    expect(first.statusCode).toBe(202);
    expect(first.json()).toMatchObject({
      status: 'queued',
      route: 'local',
      waiting_for_desktop: true,
      attempts: 0,
    });
    expect(first.json().input_ref).toEqual({ goal_id: s.goal.id });
    expect(second.statusCode).toBe(200);
    expect(second.json().id).toBe(first.json().id);
  });

  it('runs end to end: worker claims, model answers, user accepts selected tasks', async () => {
    const s = await setup();
    const job = await queueJob(s);

    expect(await processNextJob(s.worker(fakeProvider(VALID_PLAN)), 0)).toBe('completed');

    const done = (await s.client.get(`/v1/ai/jobs/${job.id}`)).json();
    expect(done).toMatchObject({ status: 'succeeded', attempts: 1 });
    const result = (await s.client.get(`/v1/ai/results/${done.result_id}`)).json();
    expect(result).toMatchObject({ review_status: 'pending', provider: 'fake', model: 'fake-model' });

    const accepted = await s.client.post(`/v1/ai/results/${done.result_id}/accept`, {
      selected_refs: ['t1', 't2'],
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().result.review_status).toBe('partially_accepted');

    const tasks = (await s.client.get(`/v1/tasks?goal_id=${s.goal.id}`)).json().items;
    expect(tasks.map((x: { title: string }) => x.title).sort()).toEqual(['Learn greetings', 'Learn numbers']);
    expect(
      tasks.every(
        (x: { origin: string; ai_result_id: string }) =>
          x.origin === 'ai_accepted' && x.ai_result_id === done.result_id,
      ),
    ).toBe(true);
    const numbers = tasks.find((x: { title: string }) => x.title === 'Learn numbers');
    const greetings = tasks.find((x: { title: string }) => x.title === 'Learn greetings');
    expect(numbers.depends_on).toEqual([greetings.id]);

    expect((await s.client.post(`/v1/ai/results/${done.result_id}/accept`, {})).json().code).toBe(
      'already_decided',
    );
  });

  it('uses the estimates the user chose for kept tasks and refuses estimates for dropped ones', async () => {
    const s = await setup();
    const job = await queueJob(s);
    await processNextJob(s.worker(fakeProvider(VALID_PLAN)), 0);
    const done = (await s.client.get(`/v1/ai/jobs/${job.id}`)).json();
    const proposed = (await s.client.get(`/v1/ai/results/${done.result_id}`)).json().output.tasks;

    const dropped = await s.client.post(`/v1/ai/results/${done.result_id}/accept`, {
      selected_refs: ['t1'],
      estimates: { t2: 40 },
    });
    expect(dropped.statusCode).toBe(422);
    expect(dropped.json().errors[0].path).toBe('estimates');

    const accepted = await s.client.post(`/v1/ai/results/${done.result_id}/accept`, {
      selected_refs: ['t1', 't2'],
      estimates: { t1: 65 },
    });
    expect(accepted.statusCode).toBe(200);
    const tasks = (await s.client.get(`/v1/tasks?goal_id=${s.goal.id}`)).json().items;
    const byTitle = (ref: string) =>
      tasks.find(
        (x: { title: string }) => x.title === proposed.find((p: { ref: string }) => p.ref === ref).title,
      );
    expect(byTitle('t1').estimated_minutes).toBe(65);
    expect(byTitle('t2').estimated_minutes).toBe(
      proposed.find((p: { ref: string }) => p.ref === 't2').estimated_minutes,
    );
  });

  it('retries invalid model output once, then fails', async () => {
    const s = await setup();
    const job = await queueJob(s);
    const worker = s.worker(fakeProvider('Sure! Here is your plan.'));

    expect(await processNextJob(worker, 0)).toBe('failed');
    expect((await s.client.get(`/v1/ai/jobs/${job.id}`)).json()).toMatchObject({
      status: 'queued',
      error_code: 'invalid_output_json',
    });

    expect(await processNextJob(worker, 0)).toBe('failed');
    expect((await s.client.get(`/v1/ai/jobs/${job.id}`)).json()).toMatchObject({
      status: 'failed',
      attempts: 2,
    });
  });

  it('marks output stale if the goal changed while the model was working', async () => {
    const s = await setup();
    const job = await queueJob(s);
    const provider = fakeProvider(async () => {
      await s.client.patch(`/v1/goals/${s.goal.id}`, { title: 'Learn Spanish B2' }, 1);
      return VALID_PLAN;
    });

    expect(await processNextJob(s.worker(provider), 0)).toBe('completed');
    const done = (await s.client.get(`/v1/ai/jobs/${job.id}`)).json();
    expect((await s.client.get(`/v1/ai/results/${done.result_id}`)).json().review_status).toBe('stale');
    expect((await s.client.post(`/v1/ai/results/${done.result_id}/accept`, {})).json().code).toBe(
      'stale_result',
    );
  });

  it('refuses to accept if the goal changed after the result arrived, and remembers it is stale', async () => {
    const s = await setup();
    const job = await queueJob(s);
    await processNextJob(s.worker(fakeProvider(VALID_PLAN)), 0);
    const done = (await s.client.get(`/v1/ai/jobs/${job.id}`)).json();

    await s.client.post('/v1/tasks', { title: 'Added by hand', goal_id: s.goal.id });
    const res = await s.client.post(`/v1/ai/results/${done.result_id}/accept`, {});
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('stale_result');
    expect((await s.client.get(`/v1/ai/results/${done.result_id}`)).json().review_status).toBe('stale');
  });

  it('cancels a queued job at once, and a running job at its next heartbeat', async () => {
    const s = await setup();
    const queued = await queueJob(s);
    expect((await s.client.post(`/v1/ai/jobs/${queued.id}/cancel`)).json().status).toBe('cancelled');

    const running = await queueJob(s);
    const slowProvider = fakeProvider(async () => {
      await s.client.post(`/v1/ai/jobs/${running.id}/cancel`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      return VALID_PLAN;
    });
    expect(await processNextJob(s.worker(slowProvider), 0)).toBe('cancelled');
    const final = (await s.client.get(`/v1/ai/jobs/${running.id}`)).json();
    expect(final.status).toBe('cancelled');
    expect(final.result_id).toBeNull();
  });

  it('hands a job to another device when the first one stops sending heartbeats', async () => {
    const s = await setup();
    const job = await queueJob(s);
    const otherDevice = randomUUID();
    await s.call('POST', '/v1/devices', {
      id: otherDevice,
      platform: 'windows',
      display_name: 'Laptop',
      local_llm_capable: true,
    });

    const claim = await s.call('POST', '/v1/worker/claim', { device_id: s.deviceId, wait_seconds: 0 });
    expect(claim.json().job.id).toBe(job.id);
    expect(
      (await s.call('POST', `/v1/worker/jobs/${job.id}/heartbeat`, { device_id: otherDevice })).json().code,
    ).toBe('lease_lost');

    const me = (await s.client.get('/v1/me')).json();
    await withUserTransaction(t.db, me.id, (c) =>
      c.query("UPDATE ai_job SET lease_expires_at = now() - interval '1 minute' WHERE id = $1", [job.id]),
    );

    const reclaim = await s.call('POST', '/v1/worker/claim', { device_id: otherDevice, wait_seconds: 0 });
    expect(reclaim.json().job).toMatchObject({ id: job.id, attempts: 2, lease_device_id: otherDevice });

    const late = await s.call('POST', `/v1/worker/jobs/${job.id}/complete`, {
      device_id: s.deviceId,
      output_text: VALID_PLAN,
      provider: 'fake',
      model: 'm',
    });
    expect(late.json().code).toBe('lease_lost');
  });

  it('backs off after a retryable failure', async () => {
    const s = await setup();
    const job = await queueJob(s);
    const broken = fakeProvider(async () => {
      throw new Error('runtime crashed');
    });

    expect(await processNextJob(s.worker(broken), 0)).toBe('failed');
    const after = (await s.client.get(`/v1/ai/jobs/${job.id}`)).json();
    expect(after).toMatchObject({ status: 'queued', error_code: 'runtime_error' });
    expect(new Date(after.available_at).getTime()).toBeGreaterThan(Date.now());
    expect(await processNextJob(s.worker(fakeProvider(VALID_PLAN)), 0)).toBe('idle');
  });

  it('cancels the job if its goal was deleted before it ran', async () => {
    const s = await setup();
    const job = await queueJob(s);
    await s.client.delete(`/v1/goals/${s.goal.id}`);
    expect(await processNextJob(s.worker(fakeProvider(VALID_PLAN)), 0)).toBe('cancelled');
    expect((await s.client.get(`/v1/ai/jobs/${job.id}`)).json()).toMatchObject({
      status: 'cancelled',
      error_code: 'input_deleted',
    });
  });

  it('limits how many jobs can wait at once', async () => {
    const s = await setup();
    for (let i = 0; i < 20; i++) await queueJob(s);
    const res = await s.call('POST', '/v1/ai/jobs', { job_type: 'plan_goal', input: { goal_id: s.goal.id } });
    expect(res.statusCode).toBe(429);
    expect(res.json().code).toBe('too_many_jobs');
  });
});

describe('worker devices', () => {
  it('only registered, capable, non-revoked devices may act as workers', async () => {
    const s = await setup();
    const unknown = await s.call('POST', '/v1/worker/claim', { device_id: randomUUID(), wait_seconds: 0 });
    expect(unknown.json().code).toBe('device_not_allowed');

    const phone = randomUUID();
    await s.call('POST', '/v1/devices', { id: phone, platform: 'android', display_name: 'Phone' });
    expect((await s.call('POST', '/v1/worker/claim', { device_id: phone, wait_seconds: 0 })).statusCode).toBe(
      403,
    );

    await s.client.delete(`/v1/devices/${s.deviceId}`);
    expect(
      (await s.call('POST', '/v1/worker/claim', { device_id: s.deviceId, wait_seconds: 0 })).statusCode,
    ).toBe(403);
  });

  it('reports the desktop as available once its worker checks in', async () => {
    const s = await setup();
    await s.call('PUT', '/v1/worker/status', { device_id: s.deviceId, local_llm_status: 'available' });
    const job = await queueJob(s);
    expect(job.waiting_for_desktop).toBe(false);
  });
});

describe('cross-account', () => {
  it("cannot see, cancel, claim, or accept another user's jobs", async () => {
    const alice = await setup();
    const bob = await setup();
    const job = await queueJob(alice);

    expect((await bob.client.get(`/v1/ai/jobs/${job.id}`)).statusCode).toBe(404);
    expect((await bob.client.post(`/v1/ai/jobs/${job.id}/cancel`)).statusCode).toBe(404);
    expect(await processNextJob(bob.worker(fakeProvider(VALID_PLAN)), 0)).toBe('idle');
    expect(
      (await bob.call('POST', `/v1/worker/jobs/${job.id}/heartbeat`, { device_id: bob.deviceId })).statusCode,
    ).toBe(404);

    await processNextJob(alice.worker(fakeProvider(VALID_PLAN)), 0);
    const done = (await alice.client.get(`/v1/ai/jobs/${job.id}`)).json();
    expect((await bob.client.get(`/v1/ai/results/${done.result_id}`)).statusCode).toBe(404);
    expect((await bob.client.post(`/v1/ai/results/${done.result_id}/accept`, {})).statusCode).toBe(404);
  });

  it("cannot queue a job for another user's goal", async () => {
    const alice = await setup();
    const bob = await setup();
    const res = await bob.call('POST', '/v1/ai/jobs', {
      job_type: 'plan_goal',
      input: { goal_id: alice.goal.id },
    });
    expect(res.statusCode).toBe(422);
  });
});

describe('review fixes (2026-11-29)', () => {
  it('a job cancelled while its worker is gone does not stay stuck as running', async () => {
    const s = await setup();
    const job = await queueJob(s);
    await s.call('POST', '/v1/worker/claim', { device_id: s.deviceId, wait_seconds: 0 });
    await s.client.post(`/v1/ai/jobs/${job.id}/cancel`);

    const me = (await s.client.get('/v1/me')).json();
    await withUserTransaction(t.db, me.id, (c) =>
      c.query("UPDATE ai_job SET lease_expires_at = now() - interval '1 minute' WHERE id = $1", [job.id]),
    );

    const listed = (await s.client.get('/v1/ai/jobs'))
      .json()
      .items.find((j: { id: string }) => j.id === job.id);
    expect(listed.status).toBe('cancelled');
  });

  it('cancelling a running job whose lease already ran out cancels it at once', async () => {
    const s = await setup();
    const job = await queueJob(s);
    await s.call('POST', '/v1/worker/claim', { device_id: s.deviceId, wait_seconds: 0 });
    const me = (await s.client.get('/v1/me')).json();
    await withUserTransaction(t.db, me.id, (c) =>
      c.query("UPDATE ai_job SET lease_expires_at = now() - interval '1 minute' WHERE id = $1", [job.id]),
    );
    expect((await s.client.post(`/v1/ai/jobs/${job.id}/cancel`)).json().status).toBe('cancelled');
  });
});
