import { z } from 'zod';

const isoDate = z.iso.date();

export const MAX_PLAN_DAYS = 28;

export const scheduleGenerateSchema = z.strictObject({
  range_start: isoDate,
  range_end: isoDate,
  // new: plan from scratch (only locked items stay). reschedule: keep the current plan's future
  // items where they are and only place what is missing.
  mode: z.enum(['new', 'reschedule']).optional(),
});

export const scheduleListQuerySchema = z.strictObject({
  from: isoDate,
  to: isoDate,
});

// Explicit permission for automatic rescheduling (PLAN-011). Off by default (Q10).
export const automationPermissionSchema = z.strictObject({
  auto_reschedule_enabled: z.boolean(),
  horizon_days: z.number().int().min(1).max(MAX_PLAN_DAYS).optional(),
});

export const auditListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().optional(),
});

export const scheduleItemUpdateSchema = z.strictObject({
  start_at: z.iso.datetime({ offset: true }).optional(),
  locked: z.boolean().optional(),
  // The user may knowingly place work beyond the daily limit (Q4, proposed). The scheduler never does.
  allow_over_limit: z.boolean().optional(),
});
