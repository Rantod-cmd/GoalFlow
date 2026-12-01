// Runs fixed goals against one or more models and reports validity rate and latency.
// Usage: node src/bench.js <model> [model2 ...]   (env RUNS=3 by default)
const fs = require("node:fs");
const path = require("node:path");
const { listModels, planGoal } = require("./ollama-client");

const GOALS = [
  "Learn basic Spanish for a trip in 3 months",
  "Finish my bachelor thesis on solar panel efficiency by June",
  "Run a 10 km race without stopping",
  "Build a personal portfolio website",
  "Read 12 books this year",
  "เรียนเขียนโปรแกรม Python พื้นฐานให้จบใน 2 เดือน",
  "ลดน้ำหนัก 5 กิโลภายใน 3 เดือน",
];

const RUNS = Number(process.env.RUNS || 3);

async function benchModel(model) {
  const rows = [];
  for (const goal of GOALS) {
    for (let i = 0; i < RUNS; i++) {
      const result = await planGoal({ model, goalText: goal });
      rows.push({ goal, ok: result.ok, stage: result.stage || null, ms: result.ms, taskCount: result.ok ? result.plan.tasks.length : 0 });
      process.stdout.write(result.ok ? "." : "x");
    }
  }
  process.stdout.write("\n");
  return rows;
}

function summarize(model, rows) {
  const valid = rows.filter((r) => r.ok).length;
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const p90 = times[Math.floor(times.length * 0.9)];
  const failures = {};
  for (const r of rows.filter((r) => !r.ok)) failures[r.stage] = (failures[r.stage] || 0) + 1;

  return {
    model,
    runs: rows.length,
    validPercent: Math.round((valid / rows.length) * 100),
    medianSeconds: (median / 1000).toFixed(1),
    p90Seconds: (p90 / 1000).toFixed(1),
    failures,
  };
}

async function main() {
  const models = process.argv.slice(2);
  const installed = await listModels();

  if (installed === null) {
    console.error("Ollama is not reachable at 127.0.0.1:11434. Install and start Ollama first.");
    process.exit(1);
  }
  if (models.length === 0) {
    console.error(`Pass at least one model. Installed: ${installed.join(", ") || "(none)"}`);
    process.exit(1);
  }

  const summaries = [];
  const allRows = {};
  for (const model of models) {
    console.log(`Model ${model}: ${GOALS.length} goals x ${RUNS} runs`);
    const rows = await benchModel(model);
    allRows[model] = rows;
    summaries.push(summarize(model, rows));
  }

  console.table(summaries);

  const outDir = path.join(__dirname, "..", "results");
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `bench-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify({ summaries, rows: allRows }, null, 2));
  console.log(`Saved ${file}`);
}

main();
