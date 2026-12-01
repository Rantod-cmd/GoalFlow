const test = require("node:test");
const assert = require("node:assert");
const { validatePlan } = require("../src/plan-schema");

function plan(tasks) {
  return JSON.stringify({ clarified_outcome: "Outcome", assumptions: [], tasks });
}

function task(ref, dependsOn = [], minutes = 60) {
  return { ref, title: `Task ${ref}`, estimated_minutes: minutes, priority: 3, depends_on: dependsOn };
}

test("accepts a valid plan", () => {
  const result = validatePlan(plan([task("t1"), task("t2", ["t1"])]));
  assert.equal(result.ok, true);
});

test("rejects text that is not JSON", () => {
  const result = validatePlan("Sure! Here is your plan:");
  assert.equal(result.stage, "json");
});

test("rejects estimates outside 5..960 minutes", () => {
  const result = validatePlan(plan([task("t1", [], 2000)]));
  assert.equal(result.stage, "schema");
});

test("rejects unknown fields", () => {
  const raw = JSON.stringify({ clarified_outcome: "x", assumptions: [], tasks: [task("t1")], delete_all: true });
  assert.equal(validatePlan(raw).stage, "schema");
});

test("rejects dependency on unknown ref", () => {
  const result = validatePlan(plan([task("t1", ["t9"])]));
  assert.equal(result.stage, "semantic");
});

test("rejects dependency cycle", () => {
  const result = validatePlan(plan([task("t1", ["t2"]), task("t2", ["t1"])]));
  assert.equal(result.stage, "semantic");
  assert.ok(result.errors.includes("dependency cycle"));
});
