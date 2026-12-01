const test = require("node:test");
const assert = require("node:assert");
const { createServer } = require("./server");

async function withServer(run) {
  const server = createServer().listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(base);
  } finally {
    server.close();
  }
}

async function push(base, mutations) {
  const res = await fetch(`${base}/sync/push`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ device_id: "test", mutations }),
  });
  return (await res.json()).results;
}

function statusChange(mutationId, id, from, to) {
  return { mutation_id: mutationId, entity: "task", op: "update", id, changes: { status: { from, to } } };
}

test("replaying the same mutation applies it only once", async () => {
  await withServer(async (base) => {
    const m = statusChange("m1", "task-1", "todo", "done");
    const first = await push(base, [m]);
    const second = await push(base, [m]);
    assert.equal(first[0].outcome, "applied");
    assert.deepEqual(second[0], first[0]);
    assert.equal(first[0].row.version, 2);
  });
});

test("status changed elsewhere returns a conflict with the server row", async () => {
  await withServer(async (base) => {
    await fetch(`${base}/admin/set-status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "task-2", status: "skipped" }),
    });
    const [result] = await push(base, [statusChange("m2", "task-2", "todo", "done")]);
    assert.equal(result.outcome, "conflict");
    assert.equal(result.row.status, "skipped");
  });
});

test("same change made on two devices is not a conflict", async () => {
  await withServer(async (base) => {
    await push(base, [statusChange("a", "task-3", "todo", "done")]);
    const [result] = await push(base, [statusChange("b", "task-3", "todo", "done")]);
    assert.equal(result.outcome, "applied");
  });
});

test("pull returns only rows after the cursor", async () => {
  await withServer(async (base) => {
    const all = await (await fetch(`${base}/sync/pull?cursor=0`)).json();
    await push(base, [statusChange("m3", "task-4", "todo", "done")]);
    const delta = await (await fetch(`${base}/sync/pull?cursor=${all.next_cursor}`)).json();
    assert.equal(delta.changes.length, 1);
    assert.equal(delta.changes[0].id, "task-4");
  });
});
