import { z } from 'zod';
import { USER_STATUSES } from '@goalflow/domain';

// Error body shared by every endpoint (RFC 9457 problem+json).
export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.string(),
  detail: z.string().optional(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  current: z.unknown().optional(),
});
export type Problem = z.infer<typeof problemSchema>;

export const meResponseSchema = z.object({
  id: z.uuid(),
  status: z.enum(USER_STATUSES),
  locale: z.string(),
  created_at: z.iso.datetime({ offset: true }),
  // When an account waiting for deletion will be erased; null for an active account.
  erase_after: z.iso.datetime({ offset: true }).nullable(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export * from './goals.ts';
export * from './profile.ts';
export * from './progress.ts';
export * from './schedule.ts';
export * from './ai.ts';
export * from './calendar.ts';
