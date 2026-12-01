import { buildExplainPlanMessages, explainPlanJsonSchema, type ExplainPlanContext } from './explain-plan.ts';
import { buildPlanGoalMessages, planGoalJsonSchema, type PlanGoalContext } from './plan-goal.ts';
import type { LlmProvider } from './provider.ts';

export type WorkerOptions = {
  apiUrl: string;
  getAccessToken: () => Promise<string>;
  deviceId: string;
  provider: LlmProvider;
  heartbeatMs?: number;
  generateTimeoutMs?: number;
  log?: (message: string) => void;
};

type ClaimedJob = { id: string; job_type: string };

// The prompt and output shape for each job type.
function promptFor(jobType: string, context: unknown) {
  if (jobType === 'explain_plan') {
    return {
      messages: buildExplainPlanMessages(context as ExplainPlanContext),
      jsonSchema: explainPlanJsonSchema,
    };
  }
  return { messages: buildPlanGoalMessages(context as PlanGoalContext), jsonSchema: planGoalJsonSchema };
}

async function callApi(opts: WorkerOptions, method: string, path: string, body?: object) {
  const res = await fetch(`${opts.apiUrl}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await opts.getAccessToken()}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

// Tells the API whether the local model runtime is usable on this PC.
export async function reportStatus(opts: WorkerOptions): Promise<boolean> {
  const models = await opts.provider.listModels();
  await callApi(opts, 'PUT', '/v1/worker/status', {
    device_id: opts.deviceId,
    local_llm_status: models && models.length > 0 ? 'available' : 'unavailable',
  });
  return models !== null && models.length > 0;
}

// Claims one job (waiting up to waitSeconds for one to appear) and runs it.
// Returns what happened, so a loop or a test can decide what to do next.
export async function processNextJob(
  opts: WorkerOptions,
  waitSeconds = 25,
): Promise<'idle' | 'completed' | 'failed' | 'cancelled'> {
  const claim = await callApi(opts, 'POST', '/v1/worker/claim', {
    device_id: opts.deviceId,
    wait_seconds: waitSeconds,
  });
  if (claim.status === 204) return 'idle';
  if (claim.status !== 200) throw new Error(`claim failed with ${claim.status}`);

  const job = claim.body.job as ClaimedJob;
  const log = opts.log ?? (() => {});
  log(`claimed job ${job.id} (${job.job_type})`);

  const abort = new AbortController();
  const heartbeat = setInterval(async () => {
    try {
      const res = await callApi(opts, 'POST', `/v1/worker/jobs/${job.id}/heartbeat`, {
        device_id: opts.deviceId,
      });
      // Stop only when told to (cancel) or when the job is no longer ours. A temporary error
      // (network, 503) is ignored; the next heartbeat tries again.
      const lost = res.status === 404 || res.status === 409;
      if (lost || (res.status === 200 && res.body.cancel_requested)) abort.abort();
    } catch {
      // A missed heartbeat is fine; the lease simply runs out and the job is retried later.
    }
  }, opts.heartbeatMs ?? 30_000);

  try {
    const context = await callApi(
      opts,
      'GET',
      `/v1/worker/jobs/${job.id}/context?device_id=${opts.deviceId}`,
    );
    if (context.status !== 200) throw new Error(`context failed with ${context.status}`);
    if (context.body.cancelled) {
      log(`job ${job.id} cancelled: its input was deleted`);
      return 'cancelled';
    }

    const prompt = promptFor(context.body.job_type ?? job.job_type, context.body.context);
    const result = await opts.provider.generateJson({
      messages: prompt.messages,
      jsonSchema: prompt.jsonSchema,
      timeoutMs: opts.generateTimeoutMs ?? 180_000,
      signal: abort.signal,
    });

    const done = await callApi(opts, 'POST', `/v1/worker/jobs/${job.id}/complete`, {
      device_id: opts.deviceId,
      output_text: result.text,
      provider: opts.provider.id,
      model: result.model,
    });
    log(`job ${job.id} -> ${done.body?.status ?? done.status}`);
    if (done.body?.status === 'cancelled') return 'cancelled';
    return done.status === 200 && done.body?.status === 'succeeded' ? 'completed' : 'failed';
  } catch (err) {
    if (abort.signal.aborted) {
      log(`job ${job.id} cancelled`);
      return 'cancelled';
    }
    const timedOut = (err as Error).name === 'TimeoutError';
    await callApi(opts, 'POST', `/v1/worker/jobs/${job.id}/fail`, {
      device_id: opts.deviceId,
      error_code: timedOut ? 'timeout' : 'runtime_error',
      retryable: true,
    });
    log(`job ${job.id} failed: ${timedOut ? 'timeout' : 'runtime error'}`);
    return 'failed';
  } finally {
    clearInterval(heartbeat);
  }
}

// Runs until `signal` is aborted: report status, then claim and run jobs one at a time.
export async function runWorker(opts: WorkerOptions, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      const available = await reportStatus(opts);
      if (!available) {
        await new Promise((resolve) => setTimeout(resolve, 30_000));
        continue;
      }
      await processNextJob(opts);
    } catch (err) {
      opts.log?.(`worker error: ${(err as Error).message}`);
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
  }
}
