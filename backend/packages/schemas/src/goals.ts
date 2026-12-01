import { z } from 'zod';
import {
  FREQUENCY_PERIODS,
  GOAL_STATUSES,
  GOAL_TYPES,
  MAX_DEPENDENCIES_PER_TASK,
  MAX_TASK_MINUTES,
  MILESTONE_STATUSES,
  PROGRESS_METHODS,
  TASK_STATUSES,
} from '@goalflow/domain';

const title = z.string().trim().min(1).max(200);
const description = z.string().max(5000).nullable();
const priority = z.number().int().min(1).max(5);
const isoDate = z.iso.date();
const isoDateTime = z.iso.datetime({ offset: true });

export const goalCreateSchema = z.strictObject({
  id: z.uuid().optional(),
  title,
  description: description.optional(),
  goal_type: z.enum(GOAL_TYPES),
  status: z.enum(GOAL_STATUSES).optional(),
  priority: priority.optional(),
  start_date: isoDate.nullable().optional(),
  target_date: isoDate.nullable().optional(),
  progress_method: z.enum(PROGRESS_METHODS),
  progress_target: z.number().positive().nullable().optional(),
  frequency_period: z.enum(FREQUENCY_PERIODS).nullable().optional(),
});
export type GoalCreate = z.infer<typeof goalCreateSchema>;

export const goalUpdateSchema = goalCreateSchema.omit({ id: true }).partial();
export type GoalUpdate = z.infer<typeof goalUpdateSchema>;

export const goalListQuerySchema = z.strictObject({
  status: z.enum(GOAL_STATUSES).optional(),
  include_deleted: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().optional(),
});

export const milestoneCreateSchema = z.strictObject({
  id: z.uuid().optional(),
  title,
  description: description.optional(),
  target_date: isoDate.nullable().optional(),
  status: z.enum(MILESTONE_STATUSES).optional(),
  sort_order: z.number().int().optional(),
});
export type MilestoneCreate = z.infer<typeof milestoneCreateSchema>;

export const milestoneUpdateSchema = milestoneCreateSchema.omit({ id: true }).partial();
export type MilestoneUpdate = z.infer<typeof milestoneUpdateSchema>;

export const taskCreateSchema = z.strictObject({
  id: z.uuid().optional(),
  goal_id: z.uuid().nullable().optional(),
  milestone_id: z.uuid().nullable().optional(),
  parent_task_id: z.uuid().nullable().optional(),
  title,
  description: description.optional(),
  category: z.string().trim().max(50).nullable().optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: priority.optional(),
  estimated_minutes: z.number().int().min(1).max(MAX_TASK_MINUTES).nullable().optional(),
  splittable: z.boolean().optional(),
  min_chunk_minutes: z.number().int().min(5).max(MAX_TASK_MINUTES).nullable().optional(),
  earliest_start_at: isoDateTime.nullable().optional(),
  due_at: isoDateTime.nullable().optional(),
});
export type TaskCreate = z.infer<typeof taskCreateSchema>;

export const taskUpdateSchema = taskCreateSchema.omit({ id: true }).partial();
export type TaskUpdate = z.infer<typeof taskUpdateSchema>;

export const taskListQuerySchema = z.strictObject({
  goal_id: z.uuid().optional(),
  status: z.enum(TASK_STATUSES).optional(),
  due_before: isoDateTime.optional(),
  include_deleted: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().optional(),
});

export const taskDependenciesSchema = z.strictObject({
  depends_on: z.array(z.uuid()).max(MAX_DEPENDENCIES_PER_TASK),
});
