import { z } from 'zod';

// A calendar to read busy times from: a name and its private iCal address (https:// or webcal://).
export const calendarSourceCreateSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  ics_url: z
    .string()
    .trim()
    .max(2000)
    .regex(/^(https|webcal):\/\//i, "Use the calendar's iCal address (starts with https:// or webcal://)"),
});

export const calendarBusyQuerySchema = z.strictObject({
  from: z.iso.date(),
  to: z.iso.date(),
});
