const { z } = require("zod");

const taskSchema = z
  .object({
    ref: z.string().min(1).max(10),
    title: z.string().min(1).max(200),
    estimated_minutes: z.number().int().min(5).max(960),
    priority: z.number().int().min(1).max(5),
    depends_on: z.array(z.string()).max(10),
  })
  .strict();

const planSchema = z
  .object({
    clarified_outcome: z.string().min(1).max(500),
    assumptions: z.array(z.string().max(300)).max(10),
    tasks: z.array(taskSchema).min(1).max(30),
  })
  .strict();

// JSON Schema sent to Ollama so the model is constrained to this shape.
const planJsonSchema = {
  type: "object",
  properties: {
    clarified_outcome: { type: "string" },
    assumptions: { type: "array", items: { type: "string" } },
    tasks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          ref: { type: "string" },
          title: { type: "string" },
          estimated_minutes: { type: "integer" },
          priority: { type: "integer" },
          depends_on: { type: "array", items: { type: "string" } },
        },
        required: ["ref", "title", "estimated_minutes", "priority", "depends_on"],
      },
    },
  },
  required: ["clarified_outcome", "assumptions", "tasks"],
};

// Checks things a JSON schema cannot: unknown refs and dependency cycles.
function checkSemantics(plan) {
  const errors = [];
  const refs = new Set(plan.tasks.map((t) => t.ref));

  if (refs.size !== plan.tasks.length) {
    errors.push("duplicate task ref");
  }

  for (const task of plan.tasks) {
    for (const dep of task.depends_on) {
      if (!refs.has(dep)) errors.push(`task ${task.ref} depends on unknown ref ${dep}`);
      if (dep === task.ref) errors.push(`task ${task.ref} depends on itself`);
    }
  }

  if (hasCycle(plan.tasks)) {
    errors.push("dependency cycle");
  }

  return errors;
}

function hasCycle(tasks) {
  const deps = new Map(tasks.map((t) => [t.ref, t.depends_on]));
  const state = new Map();

  function visit(ref) {
    if (state.get(ref) === "visiting") return true;
    if (state.get(ref) === "done") return false;
    state.set(ref, "visiting");
    for (const dep of deps.get(ref) || []) {
      if (visit(dep)) return true;
    }
    state.set(ref, "done");
    return false;
  }

  return tasks.some((t) => visit(t.ref));
}

// Validates raw model text. Returns { ok, plan } or { ok: false, stage, errors }.
function validatePlan(rawText) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, stage: "json", errors: ["not valid JSON"] };
  }

  const result = planSchema.safeParse(parsed);
  if (!result.success) {
    const errors = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    return { ok: false, stage: "schema", errors };
  }

  const semanticErrors = checkSemantics(result.data);
  if (semanticErrors.length > 0) {
    return { ok: false, stage: "semantic", errors: semanticErrors };
  }

  return { ok: true, plan: result.data };
}

module.exports = { planJsonSchema, validatePlan };
