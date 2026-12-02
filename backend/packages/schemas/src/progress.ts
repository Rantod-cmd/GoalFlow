import { z } from 'zod';
import { TASK_STATUSES } from '@goalflow/domain';

const isoDate = z.iso.date();
const isoDateTime = z.iso.datetime({ offset: true });
const note = z.string().trim().max(1000).nullable();

export const progressEntryCreateSchema = z.strictObject({
  id: z.uuid().optional(),
  goal_id: z.uuid(),
  value: z.number().positive().max(100000),
  occurred_at: isoDateTime.optional(),
  task_id: z.uuid().nullable().optional(),
  note: note.optional(),
});
export type ProgressEntryCreate = z.infer<typeof progressEntryCreateSchema>;

export const progressEntryListQuerySchema = z.strictObject({
  goal_id: z.uuid().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  include_voided: z.enum(['true', 'false']).optional(),
});

export const progressSuggestionListQuerySchema = z.strictObject({
  goal_id: z.uuid().optional(),
});

// Accepting a suggestion may change the number of sessions before it is recorded.
export const progressSuggestionAcceptSchema = z.strictObject({
  value: z.number().int().min(1).max(100).optional(),
  note: note.optional(),
});

export const voidSchema = z.strictObject({
  reason: z.string().trim().min(1).max(200),
});

export const timerStartSchema = z.strictObject({
  id: z.uuid().optional(),
  task_id: z.uuid().nullable().optional(),
  goal_id: z.uuid().nullable().optional(),
});

// Stops the running timer. A focus timer that ran out while the app was asleep or closed sends
// its block length, so only that time is recorded, not everything until now.
export const timerStopSchema = z.strictObject({
  max_minutes: z.number().int().min(1).max(1440).optional(),
});

// A finished time log: either start + end, or start + duration.
export const timeLogCreateSchema = z.strictObject({
  id: z.uuid().optional(),
  task_id: z.uuid().nullable().optional(),
  goal_id: z.uuid().nullable().optional(),
  started_at: isoDateTime,
  ended_at: isoDateTime.optional(),
  duration_minutes: z.number().int().min(1).max(1440).optional(),
  entry_method: z.enum(['timer', 'manual']).optional(),
  note: note.optional(),
});
export type TimeLogCreate = z.infer<typeof timeLogCreateSchema>;

export const timeLogListQuerySchema = z.strictObject({
  task_id: z.uuid().optional(),
  goal_id: z.uuid().optional(),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  include_voided: z.enum(['true', 'false']).optional(),
});

// Fields a device may change on a task while offline (Standard set, ADR 0007).
export const syncTaskFieldsSchema = z.strictObject({
  status: z.enum(TASK_STATUSES).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(5000).nullable().optional(),
  priority: z.number().int().min(1).max(5).optional(),
  estimated_minutes: z.number().int().min(1).max(960).nullable().optional(),
  due_at: isoDateTime.nullable().optional(),
});

const fieldChange = z.strictObject({ from: z.unknown(), to: z.unknown() });

export const syncMutationSchema = z.discriminatedUnion('type', [
  z.strictObject({
    mutation_id: z.uuid(),
    type: z.literal('task.update'),
    id: z.uuid(),
    changes: z.record(z.string(), fieldChange),
  }),
  z.strictObject({
    mutation_id: z.uuid(),
    type: z.literal('task.insert'),
    data: z.strictObject({
      id: z.uuid(),
      title: z.string().trim().min(1).max(200),
      goal_id: z.uuid().nullable().optional(),
      estimated_minutes: z.number().int().min(1).max(960).nullable().optional(),
      due_at: isoDateTime.nullable().optional(),
    }),
  }),
  z.strictObject({
    mutation_id: z.uuid(),
    type: z.literal('progress_entry.insert'),
    data: progressEntryCreateSchema.required({ id: true, occurred_at: true }),
  }),
  z.strictObject({
    mutation_id: z.uuid(),
    type: z.literal('progress_entry.void'),
    id: z.uuid(),
    reason: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    mutation_id: z.uuid(),
    type: z.literal('time_log.insert'),
    data: timeLogCreateSchema.required({ id: true }),
  }),
  z.strictObject({
    mutation_id: z.uuid(),
    type: z.literal('time_log.void'),
    id: z.uuid(),
    reason: z.string().trim().min(1).max(200),
  }),
]);
export type SyncMutation = z.infer<typeof syncMutationSchema>;

export const SYNC_SCHEMA_VERSION = 1;

export const syncPushSchema = z.strictObject({
  device_id: z.uuid(),
  schema_version: z.number().int(),
  mutations: z.array(z.unknown()).min(1).max(100),
});

export const syncPullQuerySchema = z.strictObject({
  cursor: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});
