import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildExplainPlanMessages, processNextJob, type LlmProvider } from '@goalflow/ai-core';
import { createTask, createTestApp } from './helpers.ts';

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

const WEEK = { range_start: '2030-01-07', range_end: '2030-01-11' };

// Answers with `answer` and remembers the prompt it was given.
function fakeProvider(answer: string) {
  const seen: { prompt: string } = { prompt: '' };
  const provider: LlmProvider = {
    id: 'fake',
    location: 'local',
    listModels: async () => ['fake-model'],
    generateJson: async (request) => {
      seen.prompt = request.messages.map((m) => m.content).join('\n');
      return { text: answer, model: 'fake-model' };
    },
  };
  return { provider, seen };
}

// A signed-in user with a desktop device, a work week, two tasks and a proposed plan.
async function setup() {
  const token = await t.signToken(`sub-${randomUUID()}`);
  const headers = { authorization: `Bearer ${token}` };
  const call = (method: string, url: string, payload?: object, extra: Record<string, string> = {}) =>
    t.app.inject({ method: method as 'GET', url, headers: { ...headers, ...extra }, payload });
  const client = {
    get: (url: string) => call('GET', url),
    post: (url: string, payload?: object) => call('POST', url, payload),
    put: (url: string, payload: object) => call('PUT', url, payload),
    delete: (url: string) => call('DELETE', url),
    patch: (url: string, payload: object, version?: number) =>
      call('PATCH', url, payload, version === undefined ? {} : { 'if-match': String(version) }),
  };
  const deviceId = randomUUID();
  await client.post('/v1/devices', {
    id: deviceId,
    platform: 'windows',
    display_name: 'PC',
    local_llm_capable: true,
  });
  await client.put('/v1/profile', {
    timezone: 'Asia/Bangkok',
    max_daily_work_minutes: 120,
    focus_block_minutes: 50,
    break_minutes: 10,
  });
  await client.post('/v1/availability-rules', {
    kind: 'work_window',
    weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
    start_time: '09:00',
    end_time: '17:00',
  });
  await createTask(client, { title: 'Write chapter 1', estimated_minutes: 100, priority: 4 });
  await createTask(client, { title: 'Huge task', estimated_minutes: 900 });
  const plan = (await client.post('/v1/schedules/generate', WEEK)).json();
  const worker = (provider: LlmProvider) => ({
    apiUrl,
    getAccessToken: async () => token,
    deviceId,
    provider,
    heartbeatMs: 50,
  });
  return { client, plan, worker };
}

async function explain(s: Awaited<ReturnType<typeof setup>>) {
  const res = await s.client.post('/v1/ai/jobs', {
    job_type: 'explain_plan',
    input: { plan_id: s.plan.plan.id },
  });
  expect(res.statusCode).toBe(202);
  return res.json();
}

describe('plan explanations (A6)', () => {
  it('sends only the plan facts to the model and stores notes by task id', async () => {
    const s = await setup();
    const job = await explain(s);
    const { provider, seen } = fakeProvider(
      JSON.stringify({
        summary: 't1 comes first because it has the higher priority. The huge task did not fit.',
        notes: [{ ref: 't1', text: 'Planned first.' }],
      }),
    );
    expect(await processNextJob(s.worker(provider), 0)).toBe('completed');
    expect(seen.prompt).toContain('"Write chapter 1"');
    expect(seen.prompt).toContain('Daily work limit: 120 minutes');

    const done = (await s.client.get(`/v1/ai/jobs/${job.id}`)).json();
    const result = (await s.client.get(`/v1/ai/results/${done.result_id}`)).json();
    expect(result.output_schema).toBe('explain_plan.v1');
    expect(result.review_status).toBe('pending');
    const chapter = s.plan.items.find((i: { task_title: string }) => i.task_title === 'Write chapter 1');
    expect(result.output.notes).toEqual([{ task_id: chapter.task_id, text: 'Planned first.' }]);
    // Refs the model wrote in the text become task titles.
    expect(result.output.summary).toMatch(/^"Write chapter 1" comes first/);

    // An explanation is read, not accepted.
    const accept = await s.client.post(`/v1/ai/results/${done.result_id}/accept`, {});
    expect(accept.statusCode).toBe(409);
    expect(accept.json().code).toBe('not_reviewable');
  });

  it('refuses notes about tasks that are not in the plan and retries', async () => {
    const s = await setup();
    const job = await explain(s);
    const bad = JSON.stringify({ summary: 'Fine.', notes: [{ ref: 't99', text: 'Made up.' }] });
    await processNextJob(s.worker(fakeProvider(bad).provider), 0);
    const after = (await s.client.get(`/v1/ai/jobs/${job.id}`)).json();
    expect(after).toMatchObject({ status: 'queued', error_code: 'invalid_output_semantic', result_id: null });
  });

  it('marks the explanation stale when the plan was edited while it waited', async () => {
    const s = await setup();
    expect((await s.client.post(`/v1/schedules/${s.plan.plan.id}/accept`, {})).statusCode).toBe(200);
    const job = await explain(s);
    const block = s.plan.items.find((i: { kind: string }) => i.kind === 'work');
    const edit = await s.client.patch(`/v1/schedule-items/${block.id}`, { locked: true }, block.version);
    expect(edit.statusCode).toBe(200);
    await processNextJob(s.worker(fakeProvider(JSON.stringify({ summary: 'Ok.', notes: [] })).provider), 0);
    const done = (await s.client.get(`/v1/ai/jobs/${job.id}`)).json();
    expect((await s.client.get(`/v1/ai/results/${done.result_id}`)).json().review_status).toBe('stale');
  });

  it('needs an existing plan of the same user', async () => {
    const s = await setup();
    const other = await setup();
    const res = await s.client.post('/v1/ai/jobs', {
      job_type: 'explain_plan',
      input: { plan_id: other.plan.plan.id },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().errors[0].path).toBe('input.plan_id');
  });

  it('builds a prompt that keeps the daily limit and lists what did not fit', () => {
    const [, user] = buildExplainPlanMessages({
      range_start: '2030-01-07',
      range_end: '2030-01-11',
      max_daily_work_minutes: 120,
      tasks: [{ ref: 't1', title: 'A', order: 1, due_date: null, priority: 3, planned_minutes: 50 }],
      not_planned: [{ ref: 't2', title: 'B', reason: 'there was no room left within the daily work limit' }],
    });
    expect(user?.content).toContain('Not planned or at risk:');
    expect(user?.content).toContain('t2: "B": there was no room left');
  });
});
