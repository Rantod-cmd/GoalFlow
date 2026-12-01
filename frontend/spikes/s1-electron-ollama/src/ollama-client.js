const { planJsonSchema, validatePlan } = require("./plan-schema");

const OLLAMA_URL = process.env.OLLAMA_URL || "http://127.0.0.1:11434";

const SYSTEM_PROMPT = [
  "You help a user break a personal goal into tasks.",
  "Return only JSON that matches the given schema.",
  "estimated_minutes must be a realistic integer between 5 and 960.",
  "priority is 1 (low) to 5 (high).",
  "depends_on lists refs of tasks that must finish first.",
  "Use short refs like t1, t2. Write titles in the same language as the goal.",
  "Do not invent facts about the user. Put uncertain points in assumptions.",
].join(" ");

// Lists models installed in the local Ollama runtime, or null if Ollama is not reachable.
async function listModels() {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const body = await res.json();
    return body.models.map((m) => m.name);
  } catch {
    return null;
  }
}

// Asks the model for a goal plan and validates the answer.
async function planGoal({ model, goalText, timeoutMs = 120000 }) {
  const started = Date.now();

  try {
    return await requestPlan({ model, goalText, timeoutMs, started });
  } catch (err) {
    const stage = err.name === "TimeoutError" ? "timeout" : "network";
    return { ok: false, stage, errors: [err.message], ms: Date.now() - started };
  }
}

async function requestPlan({ model, goalText, timeoutMs, started }) {
  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model,
      stream: false,
      format: planJsonSchema,
      // num_predict caps output length so a looping model fails fast instead of hanging.
      options: { temperature: 0.2, num_predict: 2000 },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: `Goal: ${goalText}` },
      ],
    }),
  });

  if (!res.ok) {
    return { ok: false, stage: "http", errors: [`Ollama returned ${res.status}`], ms: Date.now() - started };
  }

  const body = await res.json();
  const validation = validatePlan(body.message.content);
  return { ...validation, ms: Date.now() - started };
}

module.exports = { listModels, planGoal };
