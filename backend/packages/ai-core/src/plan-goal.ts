import { z } from 'zod';

export const PLAN_GOAL_SCHEMA_VERSION = 'plan_goal.v1';
export const MAX_OUTPUT_BYTES = 64 * 1024;

const planTaskSchema = z.strictObject({
  ref: z.string().min(1).max(10),
  title: z.string().trim().min(1).max(200),
  estimated_minutes: z.number().int().min(5).max(960),
  priority: z.number().int().min(1).max(5),
  depends_on: z.array(z.string()).max(10),
});

export const planGoalOutputSchema = z.strictObject({
  clarified_outcome: z.string().trim().min(1).max(500),
  assumptions: z.array(z.string().max(300)).max(10),
  tasks: z.array(planTaskSchema).min(1).max(30),
});
export type PlanGoalOutput = z.infer<typeof planGoalOutputSchema>;

// JSON Schema given to the model so its output is constrained to this shape.
export const planGoalJsonSchema = {
  type: 'object',
  properties: {
    clarified_outcome: { type: 'string' },
    assumptions: { type: 'array', items: { type: 'string' } },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ref: { type: 'string' },
          title: { type: 'string' },
          estimated_minutes: { type: 'integer' },
          priority: { type: 'integer' },
          depends_on: { type: 'array', items: { type: 'string' } },
        },
        required: ['ref', 'title', 'estimated_minutes', 'priority', 'depends_on'],
      },
    },
  },
  required: ['clarified_outcome', 'assumptions', 'tasks'],
} as const;

export type PlanGoalContext = {
  goal: { title: string; description: string | null; goal_type: string; target_date: string | null };
  existing_task_titles: string[];
  max_daily_work_minutes: number | null;
};

const SYSTEM_PROMPT = [
  'You help a user break a personal goal into tasks.',
  'Return only JSON that matches the given schema.',
  'estimated_minutes must be a realistic integer between 5 and 960.',
  'priority is 1 (low) to 5 (high).',
  'depends_on lists refs of tasks that must finish first.',
  'Use short refs like t1, t2. Write titles in the same language as the goal.',
  'Do not repeat tasks the user already has.',
  'Do not invent facts about the user. Put uncertain points in assumptions.',
].join(' ');

// Builds the chat messages for a goal breakdown. User text is passed as data inside the user
// message; the model has no tools, and its answer is validated before anything is saved.
export function buildPlanGoalMessages(context: PlanGoalContext) {
  const lines = [
    `Goal: ${context.goal.title}`,
    `Type: ${context.goal.goal_type}`,
    context.goal.description ? `Details: ${context.goal.description}` : null,
    context.goal.target_date ? `Target date: ${context.goal.target_date}` : null,
    context.max_daily_work_minutes
      ? `The user works at most ${context.max_daily_work_minutes} minutes per day.`
      : null,
    context.existing_task_titles.length > 0
      ? `Existing tasks: ${context.existing_task_titles.join('; ')}`
      : null,
  ].filter((line): line is string => line !== null);

  return [
    { role: 'system' as const, content: SYSTEM_PROMPT },
    { role: 'user' as const, content: lines.join('\n') },
  ];
}

export type ValidationStage = 'size' | 'json' | 'schema' | 'semantic';

export type ValidationResult =
  { ok: true; output: PlanGoalOutput } | { ok: false; stage: ValidationStage; errors: string[] };

function hasCycle(tasks: PlanGoalOutput['tasks']): boolean {
  const deps = new Map(tasks.map((t) => [t.ref, t.depends_on]));
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (ref: string): boolean => {
    if (state.get(ref) === 'visiting') return true;
    if (state.get(ref) === 'done') return false;
    state.set(ref, 'visiting');
    for (const dep of deps.get(ref) ?? []) if (visit(dep)) return true;
    state.set(ref, 'done');
    return false;
  };
  return tasks.some((t) => visit(t.ref));
}

// Checks model output in four steps: size, JSON, schema, and meaning (refs and dependency loops).
// Model output is untrusted input (CLAUDE.md rule 8).
export function validatePlanGoalOutput(raw: unknown): ValidationResult {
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

  const result = planGoalOutputSchema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      stage: 'schema',
      errors: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    };
  }

  const errors: string[] = [];
  const refs = new Set(result.data.tasks.map((t) => t.ref));
  if (refs.size !== result.data.tasks.length) errors.push('duplicate task ref');
  for (const task of result.data.tasks) {
    for (const dep of task.depends_on) {
      if (!refs.has(dep)) errors.push(`task ${task.ref} depends on unknown ref ${dep}`);
    }
  }
  if (errors.length === 0 && hasCycle(result.data.tasks)) errors.push('dependency cycle');
  if (errors.length > 0) return { ok: false, stage: 'semantic', errors };

  return { ok: true, output: result.data };
}
