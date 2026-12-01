// Manual end-to-end check of the AI queue with the real local model:
// Supabase sign-in -> register this PC -> create a goal -> queue a job -> run the worker once
// against Ollama -> print the proposal.
// Needs: the API running (`pnpm --filter @goalflow/api dev`), Ollama running, and in backend/api/.env:
// SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SMOKE_EMAIL, SMOKE_PASSWORD. Optional OLLAMA_MODEL.
import { randomUUID } from 'node:crypto';
import { ollamaProvider, processNextJob } from '@goalflow/ai-core';

const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:3000';
const model = process.env.OLLAMA_MODEL ?? 'qwen2.5:3b';
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SMOKE_EMAIL, SMOKE_PASSWORD } = process.env;

if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !SMOKE_EMAIL || !SMOKE_PASSWORD) {
  console.error(
    'Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SMOKE_EMAIL, SMOKE_PASSWORD in backend/api/.env',
  );
  process.exit(1);
}

const login = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: SMOKE_EMAIL, password: SMOKE_PASSWORD }),
});
if (!login.ok) {
  console.error(`Supabase sign-in failed: ${login.status}`);
  process.exit(1);
}
const { access_token: token } = (await login.json()) as { access_token: string };

async function api(method: string, path: string, body?: object) {
  const res = await fetch(`${apiUrl}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

const deviceId = randomUUID();
await api('POST', '/v1/devices', {
  id: deviceId,
  platform: 'windows',
  display_name: 'Smoke test PC',
  local_llm_capable: true,
});
const goal = await api('POST', '/v1/goals', {
  title: process.argv[2] ?? 'Learn basic Spanish for a trip in 3 months',
  goal_type: 'learning',
  progress_method: 'task',
});
const job = await api('POST', '/v1/ai/jobs', { job_type: 'plan_goal', input: { goal_id: goal.body.id } });
console.log(`queued job ${job.body.id} for goal "${goal.body.title}" (model ${model})`);

const started = Date.now();
const outcome = await processNextJob(
  {
    apiUrl,
    getAccessToken: async () => token,
    deviceId,
    provider: ollamaProvider({ model }),
    log: console.log,
  },
  0,
);
console.log(`worker outcome: ${outcome} in ${((Date.now() - started) / 1000).toFixed(1)} s`);

const finished = await api('GET', `/v1/ai/jobs/${job.body.id}`);
if (finished.body.result_id) {
  const result = await api('GET', `/v1/ai/results/${finished.body.result_id}`);
  console.log(`review status: ${result.body.review_status}`);
  for (const t of result.body.output.tasks) {
    console.log(
      `  ${t.ref}  ${t.title}  (${t.estimated_minutes} min, priority ${t.priority}) after [${t.depends_on}]`,
    );
  }
} else {
  console.log(`job status: ${finished.body.status}, error: ${finished.body.error_code}`);
}
process.exit(outcome === 'completed' ? 0 : 1);
