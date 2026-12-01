import { randomUUID } from 'node:crypto';
import {
  EXPLAIN_PLAN_SCHEMA_VERSION,
  PLAN_GOAL_SCHEMA_VERSION,
  replaceRefsWithTitles,
  validateExplainPlanOutput,
  validatePlanGoalOutput,
} from '@goalflow/ai-core';
import type { AiJobCreate } from '@goalflow/schemas';
import type { DbClient } from '../../platform/db.ts';
import { AppError, conflict, notFound, validationFailed } from '../../platform/errors.ts';
import { insertTask, replaceDependencies } from '../goals/task-repository.ts';
import * as repo from './ai-repository.ts';
import { explainPlanContext, explainPlanFingerprint } from './explain-plan-input.ts';
import { planGoalContext, planGoalFingerprint } from './plan-goal-input.ts';

const MAX_ACTIVE_JOBS = 20;
const RETRY_DELAYS_MINUTES = [1, 5, 30];
// Invalid model output is retried once, then the job fails (06_AI_ENGINE_AND_SCHEDULING.md §3.3).
const MAX_INVALID_OUTPUT_ATTEMPTS = 2;

// Fingerprint of a job's input, or null when the input no longer exists.
function fingerprintFor(c: DbClient, userId: string, jobType: string, inputRef: repo.JobRow['input_ref']) {
  if (jobType === 'explain_plan') return explainPlanFingerprint(c, userId, inputRef.plan_id as string);
  return planGoalFingerprint(c, userId, inputRef.goal_id as string);
}

// Queues a job for the desktop model. The same Idempotency-Key returns the same job.
export async function createJob(
  c: DbClient,
  userId: string,
  request: AiJobCreate,
  idempotencyKey: string | undefined,
) {
  const key = idempotencyKey ?? randomUUID();
  const existing = await repo.findJobByKey(c, userId, key);
  if (existing) return { job: existing, created: false };

  await repo.sweepJobs(c, userId);
  if ((await repo.countActiveJobs(c, userId)) >= MAX_ACTIVE_JOBS) {
    throw new AppError(
      429,
      'too_many_jobs',
      'Too many AI jobs waiting',
      'Wait for some to finish or cancel them.',
    );
  }

  const fingerprint = await fingerprintFor(c, userId, request.job_type, request.input);
  if (!fingerprint) {
    const path = request.job_type === 'explain_plan' ? 'input.plan_id' : 'input.goal_id';
    throw validationFailed([
      { path, message: request.job_type === 'explain_plan' ? 'Plan not found' : 'Goal not found' },
    ]);
  }

  const id = await repo.insertJob(c, userId, {
    job_type: request.job_type,
    input_ref: request.input,
    input_fingerprint: fingerprint,
    idempotency_key: key,
  });
  return { job: (await repo.findJob(c, userId, id as string)) as repo.JobRow, created: true };
}

export async function listJobs(c: DbClient, userId: string) {
  await repo.sweepJobs(c, userId);
  return repo.listJobs(c, userId);
}

export async function cancelJob(c: DbClient, userId: string, jobId: string) {
  const job = await repo.findJob(c, userId, jobId, true);
  if (!job) throw notFound();
  if (job.status === 'queued') {
    await repo.setJobState(c, userId, jobId, { status: 'cancelled', finished: true });
  } else if (
    (job.status === 'claimed' || job.status === 'running') &&
    job.lease_expires_at &&
    job.lease_expires_at.getTime() < Date.now()
  ) {
    // The worker is gone (lease ran out), so nobody will see a cancel request: cancel now.
    await repo.setJobState(c, userId, jobId, { status: 'cancelled', finished: true });
  } else if (job.status === 'claimed' || job.status === 'running') {
    // The worker sees this on its next heartbeat and stops; late output is thrown away.
    await repo.setJobState(c, userId, jobId, { status: job.status, cancel_requested: true });
  }
  return repo.findJob(c, userId, jobId);
}

// The worker may only use devices the user registered as able to run a local model.
export async function requireWorkerDevice(c: DbClient, userId: string, deviceId: string) {
  const result = await c.query(
    `UPDATE device SET last_seen_at = now()
     WHERE user_id = $1 AND id = $2 AND revoked_at IS NULL AND local_llm_capable = true RETURNING id`,
    [userId, deviceId],
  );
  if (result.rowCount === 0) {
    throw new AppError(
      403,
      'device_not_allowed',
      'Device not allowed',
      'Register this device as able to run a local model.',
    );
  }
}

export async function claimNext(c: DbClient, userId: string, deviceId: string) {
  await requireWorkerDevice(c, userId, deviceId);
  await repo.sweepJobs(c, userId);
  const id = await repo.claimJob(c, userId, deviceId);
  return id ? repo.findJob(c, userId, id) : undefined;
}

// Loads a job held by this device. Another device holding it means this one lost its lease.
async function heldJob(c: DbClient, userId: string, jobId: string, deviceId: string) {
  await requireWorkerDevice(c, userId, deviceId);
  const job = await repo.findJob(c, userId, jobId, true);
  if (!job) throw notFound();
  if (job.lease_device_id !== deviceId) throw conflict('lease_lost', 'Another device took over this job.');
  return job;
}

export async function heartbeat(c: DbClient, userId: string, jobId: string, deviceId: string) {
  const job = await heldJob(c, userId, jobId, deviceId);
  if (job.status !== 'claimed' && job.status !== 'running') {
    return { status: job.status, cancel_requested: true };
  }
  if (!job.cancel_requested) await repo.extendLease(c, userId, jobId);
  return { status: 'running', cancel_requested: job.cancel_requested };
}

export async function jobContext(c: DbClient, userId: string, jobId: string, deviceId: string) {
  const job = await heldJob(c, userId, jobId, deviceId);
  const context =
    job.job_type === 'explain_plan'
      ? (await explainPlanContext(c, userId, job.input_ref.plan_id as string))?.context
      : await planGoalContext(c, userId, job.input_ref.goal_id as string);
  if (!context) {
    // Returned, not thrown: throwing would roll back the cancellation.
    await repo.setJobState(c, userId, jobId, {
      status: 'cancelled',
      error_code: 'input_deleted',
      finished: true,
    });
    return { job_type: job.job_type, context: null, cancelled: true };
  }
  return { job_type: job.job_type, context, cancelled: false };
}

// Stores the worker's answer as a proposal after validation. Nothing is applied to the user's
// data here; the user reviews and accepts the proposal separately.
export async function completeJob(
  c: DbClient,
  userId: string,
  jobId: string,
  deviceId: string,
  output: { text: string; provider: string; model: string },
) {
  const job = await heldJob(c, userId, jobId, deviceId);

  if (job.status === 'succeeded') return { status: 'succeeded', result_id: job.result_id };
  if (job.status !== 'claimed' && job.status !== 'running') return { status: job.status, result_id: null };
  if (job.cancel_requested) {
    await repo.setJobState(c, userId, jobId, { status: 'cancelled', finished: true });
    return { status: 'cancelled', result_id: null };
  }

  const validation = await validateOutput(c, userId, job, output.text);
  if (!validation.ok) {
    const giveUp = job.attempts >= MAX_INVALID_OUTPUT_ATTEMPTS;
    await repo.setJobState(c, userId, jobId, {
      status: giveUp ? 'failed' : 'queued',
      error_code: `invalid_output_${validation.stage}`,
      lease_expires_at: null,
      finished: giveUp,
    });
    return { status: giveUp ? 'failed' : 'queued', result_id: null, errors: validation.errors.slice(0, 5) };
  }

  const fingerprint = await fingerprintFor(c, userId, job.job_type, job.input_ref);
  const stale = fingerprint !== job.input_fingerprint;
  const result = await repo.insertResult(c, userId, {
    job_id: jobId,
    output_schema: validation.schema,
    output: validation.output,
    review_status: stale ? 'stale' : 'pending',
    provider: output.provider,
    model: output.model,
  });
  await repo.setJobState(c, userId, jobId, { status: 'succeeded', lease_expires_at: null, finished: true });
  return { status: 'succeeded', result_id: result.id };
}

// Validates the model's answer for the job's type. For a plan explanation the notes are turned from
// short refs back into task ids, so the stored result never depends on the prompt's refs.
async function validateOutput(c: DbClient, userId: string, job: repo.JobRow, text: string) {
  if (job.job_type !== 'explain_plan') {
    const v = validatePlanGoalOutput(text);
    return v.ok ? { ok: true as const, schema: PLAN_GOAL_SCHEMA_VERSION, output: v.output as object } : v;
  }
  const facts = await explainPlanContext(c, userId, job.input_ref.plan_id as string);
  const refs = facts ? [...facts.taskIdByRef.keys()] : [];
  const v = validateExplainPlanOutput(text, refs);
  if (!v.ok) return v;
  const titles = new Map<string, string>();
  for (const t of facts?.context.tasks ?? []) titles.set(t.ref, t.title);
  for (const n of facts?.context.not_planned ?? []) if (n.ref && n.title) titles.set(n.ref, n.title);
  const output = {
    summary: replaceRefsWithTitles(v.output.summary, titles),
    notes: v.output.notes.map((n) => ({
      task_id: facts?.taskIdByRef.get(n.ref) as string,
      text: replaceRefsWithTitles(n.text, titles),
    })),
  };
  return { ok: true as const, schema: EXPLAIN_PLAN_SCHEMA_VERSION, output: output as object };
}

export async function failJob(
  c: DbClient,
  userId: string,
  jobId: string,
  deviceId: string,
  failure: { error_code: string; retryable: boolean },
) {
  const job = await heldJob(c, userId, jobId, deviceId);
  if (job.status !== 'claimed' && job.status !== 'running') return { status: job.status };

  if (failure.retryable && job.attempts < job.max_attempts && !job.cancel_requested) {
    const delay = RETRY_DELAYS_MINUTES[Math.min(job.attempts - 1, RETRY_DELAYS_MINUTES.length - 1)] ?? 30;
    await repo.setJobState(c, userId, jobId, {
      status: 'queued',
      error_code: failure.error_code,
      available_at: new Date(Date.now() + delay * 60_000),
      lease_expires_at: null,
    });
    return { status: 'queued' };
  }

  const status = job.cancel_requested ? 'cancelled' : 'failed';
  await repo.setJobState(c, userId, jobId, { status, error_code: failure.error_code, finished: true });
  return { status };
}

// Turns the selected proposed tasks into real tasks (origin = ai_accepted). Refused if the goal or
// its tasks changed since the job was queued: stale output is never applied blindly.
export async function acceptResult(
  c: DbClient,
  userId: string,
  resultId: string,
  selectedRefs: string[] | undefined,
  estimates: Record<string, number> = {},
) {
  const result = await repo.findResult(c, userId, resultId, true);
  if (!result) throw notFound();
  // Explanations are read, not accepted.
  if (result.output_schema !== PLAN_GOAL_SCHEMA_VERSION)
    throw conflict('not_reviewable', 'This result has nothing to accept.');
  if (result.review_status === 'stale')
    throw conflict('stale_result', 'The goal changed after this suggestion was made.');
  if (result.review_status !== 'pending')
    throw conflict('already_decided', `This suggestion was ${result.review_status}.`);

  const job = (await repo.findJob(c, userId, result.job_id)) as repo.JobRow;
  const fingerprint = await planGoalFingerprint(c, userId, job.input_ref.goal_id as string);
  if (!fingerprint) throw conflict('input_deleted', 'The goal for this suggestion was deleted.');
  if (fingerprint !== job.input_fingerprint) {
    // Returned, not thrown, so the stale mark is saved. The route turns it into a 409.
    await repo.setReviewStatus(c, userId, resultId, 'stale');
    return { stale: true as const };
  }

  const allRefs = result.output.tasks.map((t) => t.ref);
  const selected = selectedRefs ? [...new Set(selectedRefs)] : allRefs;
  const unknown = selected.filter((ref) => !allRefs.includes(ref));
  if (unknown.length > 0)
    throw validationFailed([{ path: 'selected_refs', message: `Unknown refs: ${unknown.join(', ')}` }]);
  if (selected.length === 0)
    throw validationFailed([{ path: 'selected_refs', message: 'Select at least one task' }]);
  const notKept = Object.keys(estimates).filter((ref) => !selected.includes(ref));
  if (notKept.length > 0)
    throw validationFailed([{ path: 'estimates', message: `Not selected: ${notKept.join(', ')}` }]);

  const idByRef = new Map<string, string>();
  for (const proposed of result.output.tasks.filter((t) => selected.includes(t.ref))) {
    const id = (await insertTask(c, userId, null, {
      goal_id: job.input_ref.goal_id as string,
      title: proposed.title,
      estimated_minutes: estimates[proposed.ref] ?? proposed.estimated_minutes,
      priority: proposed.priority,
      origin: 'ai_accepted',
      ai_result_id: result.id,
    })) as string;
    idByRef.set(proposed.ref, id);
  }

  for (const proposed of result.output.tasks) {
    const taskId = idByRef.get(proposed.ref);
    if (!taskId) continue;
    const deps = proposed.depends_on
      .map((ref) => idByRef.get(ref))
      .filter((id): id is string => id !== undefined);
    if (deps.length > 0) await replaceDependencies(c, userId, taskId, deps);
  }

  const status = selected.length === allRefs.length ? 'accepted' : 'partially_accepted';
  return {
    result: await repo.setReviewStatus(c, userId, resultId, status),
    created_task_ids: [...idByRef.values()],
  };
}

export async function rejectResult(c: DbClient, userId: string, resultId: string) {
  const result = await repo.findResult(c, userId, resultId, true);
  if (!result) throw notFound();
  if (result.review_status !== 'pending' && result.review_status !== 'stale') {
    throw conflict('already_decided', `This suggestion was ${result.review_status}.`);
  }
  return repo.setReviewStatus(c, userId, resultId, 'rejected');
}
