import { z } from 'zod';
import { DEVICE_PLATFORMS, MAX_TASK_MINUTES } from '@goalflow/domain';

export const AI_JOB_TYPES = ['plan_goal', 'explain_plan'] as const;

export const aiJobCreateSchema = z.discriminatedUnion('job_type', [
  z.strictObject({ job_type: z.literal('plan_goal'), input: z.strictObject({ goal_id: z.uuid() }) }),
  // A6: a plain-words explanation of a schedule plan by the local model.
  z.strictObject({ job_type: z.literal('explain_plan'), input: z.strictObject({ plan_id: z.uuid() }) }),
]);
export type AiJobCreate = z.infer<typeof aiJobCreateSchema>;

export const aiResultAcceptSchema = z.strictObject({
  // Refs of the proposed tasks to keep. Omit to accept all of them.
  selected_refs: z.array(z.string().min(1).max(10)).max(30).optional(),
  // The user's own estimate for some kept tasks (ref -> minutes), for example the one adjusted to
  // their learned pace (L3). Tasks not listed keep the proposed estimate.
  estimates: z
    .record(z.string().min(1).max(10), z.number().int().min(1).max(MAX_TASK_MINUTES))
    .refine((value) => Object.keys(value).length <= 30, 'Too many estimates')
    .optional(),
});

export const deviceRegisterSchema = z.strictObject({
  id: z.uuid(),
  platform: z.enum(DEVICE_PLATFORMS),
  display_name: z.string().trim().min(1).max(100),
  local_llm_capable: z.boolean().optional(),
});

export const workerDeviceSchema = z.strictObject({ device_id: z.uuid() });

export const workerClaimSchema = z.strictObject({
  device_id: z.uuid(),
  wait_seconds: z.number().int().min(0).max(25).optional(),
});

export const workerStatusSchema = z.strictObject({
  device_id: z.uuid(),
  local_llm_status: z.enum(['available', 'unavailable']),
});

export const workerCompleteSchema = z.strictObject({
  device_id: z.uuid(),
  output_text: z.string().max(200_000),
  provider: z.string().min(1).max(50),
  model: z.string().min(1).max(100),
});

export const workerFailSchema = z.strictObject({
  device_id: z.uuid(),
  error_code: z.enum(['timeout', 'runtime_error', 'model_unavailable']),
  retryable: z.boolean(),
});
