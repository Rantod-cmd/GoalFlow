import { z } from 'zod';
import { AVAILABILITY_KINDS, EXCEPTION_KINDS, SLOT_SIZES, WEEKDAYS } from '@goalflow/domain';

const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
const isoDate = z.iso.date();
const label = z.string().trim().max(100).nullable();

// PUT replaces the whole profile, so only the two fields without a sensible default are required.
export const profilePutSchema = z.strictObject({
  timezone: z.string().min(1).max(64),
  max_daily_work_minutes: z.number().int().min(15).max(960),
  wake_time: timeOfDay.nullable().optional(),
  sleep_time: timeOfDay.nullable().optional(),
  focus_block_minutes: z.number().int().min(5).max(240).optional(),
  break_minutes: z.number().int().min(1).max(120).optional(),
  slot_minutes: z
    .number()
    .int()
    .refine((v) => (SLOT_SIZES as readonly number[]).includes(v), 'Must be 5, 10, 15, or 30')
    .optional(),
  learning_enabled: z.boolean().optional(),
});
export type ProfilePut = z.infer<typeof profilePutSchema>;

export const availabilityRuleCreateSchema = z.strictObject({
  id: z.uuid().optional(),
  kind: z.enum(AVAILABILITY_KINDS),
  weekdays: z.array(z.enum(WEEKDAYS)).max(7),
  start_time: timeOfDay,
  end_time: timeOfDay,
  valid_from: isoDate.nullable().optional(),
  valid_to: isoDate.nullable().optional(),
  label: label.optional(),
});
export type AvailabilityRuleCreate = z.infer<typeof availabilityRuleCreateSchema>;

export const availabilityRuleUpdateSchema = availabilityRuleCreateSchema.omit({ id: true }).partial();
export type AvailabilityRuleUpdate = z.infer<typeof availabilityRuleUpdateSchema>;

export const availabilityExceptionCreateSchema = z.strictObject({
  id: z.uuid().optional(),
  on_date: isoDate,
  kind: z.enum(EXCEPTION_KINDS),
  start_time: timeOfDay.nullable().optional(),
  end_time: timeOfDay.nullable().optional(),
  label: label.optional(),
});
export type AvailabilityExceptionCreate = z.infer<typeof availabilityExceptionCreateSchema>;

export const availabilityExceptionListQuerySchema = z.strictObject({
  from: isoDate.optional(),
  to: isoDate.optional(),
});
