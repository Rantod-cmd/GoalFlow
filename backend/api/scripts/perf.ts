// Measures the performance targets from the roadmap (H3) against the local test database:
//   GET /v1/dashboard/today p95 < 300 ms, schedule generation (14 days, 200 tasks) < 2 s,
//   sync push of 100 mutations < 2 s. Requests go through the real app and database but not over
//   a network. Run with: pnpm --filter @goalflow/api perf  (Postgres must be running).
import { randomUUID } from 'node:crypto';
import { createGoal, createTask, createTestApp, signedInClient } from '../test/helpers.ts';
import { runMigrations } from '../src/migrate.ts';
import { testEnv } from '../test/env.ts';

const TASKS = 200;

function percentile(values: number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

async function timed<T>(work: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const result = await work();
  return [result, performance.now() - start];
}

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

await runMigrations(testEnv().migrationUrl, () => {});
const t = await createTestApp();
const client = await signedInClient(t);

await client.put('/v1/profile', {
  timezone: 'Asia/Bangkok',
  max_daily_work_minutes: 480,
  focus_block_minutes: 50,
  break_minutes: 10,
});
await client.post('/v1/availability-rules', {
  kind: 'work_window',
  weekdays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
  start_time: '08:00',
  end_time: '20:00',
});
const goal = await createGoal(client, { title: 'Performance goal' });
const tasks: { id: string }[] = [];
for (let i = 0; i < TASKS; i++) {
  tasks.push(
    await createTask(client, {
      goal_id: goal.id,
      title: `Task ${i + 1}`,
      estimated_minutes: 30 + (i % 4) * 30,
      priority: 1 + (i % 5),
    }),
  );
}

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
const range = { range_start: today, range_end: addDays(today, 13) };
const generateTimes: number[] = [];
let lastPlan: { plan: { id: string } } | null = null;
for (let i = 0; i < 5; i++) {
  const [res, ms] = await timed(() => client.post('/v1/schedules/generate', range));
  if (res.statusCode !== 201) throw new Error(`generate failed: ${res.body}`);
  lastPlan = res.json();
  generateTimes.push(ms);
}
await client.post(`/v1/schedules/${lastPlan?.plan.id}/accept`, {});

const dashboardTimes: number[] = [];
for (let i = 0; i < 60; i++) {
  const [res, ms] = await timed(() => client.get('/v1/dashboard/today'));
  if (res.statusCode !== 200) throw new Error(`dashboard failed: ${res.body}`);
  if (i >= 10) dashboardTimes.push(ms); // the first requests warm up caches
}

const mutations = tasks.slice(0, 100).map((task) => ({
  mutation_id: randomUUID(),
  type: 'task.update',
  id: task.id,
  changes: { status: { from: 'todo', to: 'done' } },
}));
const [pushRes, pushMs] = await timed(() =>
  client.post('/v1/sync/push', { device_id: randomUUID(), schema_version: 1, mutations }),
);
if (pushRes.statusCode !== 200) throw new Error(`push failed: ${pushRes.body}`);

const rows = [
  ['GET /v1/dashboard/today p95', percentile(dashboardTimes, 95), 300],
  [`Schedule generation, 14 days, ${TASKS} tasks (worst of 5)`, Math.max(...generateTimes), 2000],
  ['Sync push, 100 mutations', pushMs, 2000],
] as const;
let failed = false;
for (const [name, ms, target] of rows) {
  const ok = ms < target;
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${ms.toFixed(0)} ms (target < ${target} ms)`);
}

await t.app.close();
await t.db.end();
process.exit(failed ? 1 : 0);
