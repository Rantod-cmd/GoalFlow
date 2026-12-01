const statusEl = document.getElementById("status");
const modelEl = document.getElementById("model");
const goalEl = document.getElementById("goal");
const runEl = document.getElementById("run");
const outputEl = document.getElementById("output");

// Fills the model list, or shows a setup hint when Ollama is not running.
async function loadModels() {
  const models = await window.goalflow.listModels();
  if (models === null) {
    statusEl.textContent = "Ollama is not running on 127.0.0.1:11434. Install and start Ollama.";
    runEl.disabled = true;
    return;
  }
  if (models.length === 0) {
    statusEl.textContent = "Ollama is running but has no models. Run: ollama pull <model>";
    runEl.disabled = true;
    return;
  }
  statusEl.textContent = `Ollama ready, ${models.length} model(s).`;
  for (const name of models) {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    modelEl.appendChild(option);
  }
}

runEl.addEventListener("click", async () => {
  runEl.disabled = true;
  outputEl.textContent = "Generating…";
  try {
    const result = await window.goalflow.planGoal(modelEl.value, goalEl.value);
    outputEl.textContent = JSON.stringify(result, null, 2);
  } catch (err) {
    outputEl.textContent = `Error: ${err.message}`;
  } finally {
    runEl.disabled = false;
  }
});

loadModels();
