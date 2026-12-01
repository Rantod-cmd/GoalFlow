import { z } from 'zod';
import { MAX_OUTPUT_BYTES, type ValidationStage } from './plan-goal.ts';

export const EXPLAIN_PLAN_SCHEMA_VERSION = 'explain_plan.v1';

// The facts of one schedule plan, as given to the model. Every fact comes from the deterministic
// scheduler; the model only rewords them (A6).
export type ExplainPlanContext = {
  range_start: string;
  range_end: string;
  max_daily_work_minutes: number | null;
  tasks: {
    ref: string;
    title: string;
    order: number;
    due_date: string | null;
    priority: number;
    planned_minutes: number;
  }[];
  not_planned: { ref: string | null; title: string | null; reason: string }[];
};

const explainPlanOutputSchema = z.strictObject({
  summary: z.string().trim().min(1).max(600),
  notes: z
    .array(z.strictObject({ ref: z.string().min(1).max(10), text: z.string().trim().min(1).max(300) }))
    .max(30),
});
export type ExplainPlanOutput = z.infer<typeof explainPlanOutputSchema>;

export const explainPlanJsonSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    notes: {
      type: 'array',
      items: {
        type: 'object',
        properties: { ref: { type: 'string' }, text: { type: 'string' } },
        required: ['ref', 'text'],
      },
    },
  },
  required: ['summary', 'notes'],
} as const;

const SYSTEM_PROMPT = [
  'You explain a weekly work plan to its owner in plain, friendly words.',
  'Return only JSON that matches the given schema.',
  'summary: two to four short sentences about how the plan was ordered and what did not fit.',
  'notes: at most one short sentence per task ref, only where it helps.',
  'In the text, name tasks by their title. Never write refs like t1 in the text; refs go only in the ref field.',
  'Use only the facts given. Do not add tasks, times, dates or advice that are not in the facts.',
  'Never suggest working longer than the daily limit.',
  'Write in the same language as the task titles.',
].join(' ');

// Builds the chat messages for a plan explanation. Task titles are user text and are passed as
// data inside the user message.
export function buildExplainPlanMessages(context: ExplainPlanContext) {
  const lines = [
    `Plan: ${context.range_start} to ${context.range_end}.`,
    'Order rule: earliest deadline first, then higher priority.',
    context.max_daily_work_minutes ? `Daily work limit: ${context.max_daily_work_minutes} minutes.` : null,
    'Planned tasks, in the order they were placed:',
    ...context.tasks.map(
      (t) =>
        `- ${t.ref}: "${t.title}", priority ${t.priority} of 5, ` +
        `${t.due_date ? `due ${t.due_date}, ` : 'no deadline, '}${t.planned_minutes} minutes planned`,
    ),
    context.not_planned.length > 0 ? 'Not planned or at risk:' : 'Everything fitted.',
    ...context.not_planned.map(
      (n) => `- ${n.ref ? `${n.ref}: "${n.title}"` : 'A planned block'}: ${n.reason}`,
    ),
  ].filter((line): line is string => line !== null);

  return [
    { role: 'system' as const, content: SYSTEM_PROMPT },
    { role: 'user' as const, content: lines.join('\n') },
  ];
}

export type ExplainPlanValidation =
  { ok: true; output: ExplainPlanOutput } | { ok: false; stage: ValidationStage; errors: string[] };

// Checks the model's explanation: size, JSON, shape, and that every note is about a task in the
// plan. Model output is untrusted input (CLAUDE.md rule 8).
export function validateExplainPlanOutput(raw: unknown, knownRefs: string[]): ExplainPlanValidation {
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
  if (new TextEncoder().encode(text).length > MAX_OUTPUT_BYTES) {
    return { ok: false, stage: 'size', errors: ['output too large'] };
  }
  let parsed: unknown;
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return { ok: false, stage: 'json', errors: ['not valid JSON'] };
  }
  const result = explainPlanOutputSchema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      stage: 'schema',
      errors: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  }
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const note of result.data.notes) {
    if (!knownRefs.includes(note.ref)) errors.push(`note for unknown ref ${note.ref}`);
    if (seen.has(note.ref)) errors.push(`two notes for ${note.ref}`);
    seen.add(note.ref);
  }
  if (errors.length > 0) return { ok: false, stage: 'semantic', errors };
  return { ok: true, output: result.data };
}

// Small models sometimes still write refs ("t1") in the text. Replaces each known ref with the
// task's title so the user never sees an internal ref.
export function replaceRefsWithTitles(text: string, titleByRef: Map<string, string>): string {
  return text.replace(/\bt\d{1,3}\b/g, (ref) => {
    const title = titleByRef.get(ref);
    return title ? `"${title}"` : ref;
  });
}
