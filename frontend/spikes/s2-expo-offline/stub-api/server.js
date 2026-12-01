// Throwaway stub of the sync API for spike S2. No auth, in-memory data. LAN testing only.
const http = require("node:http");

const PORT = Number(process.env.PORT || 4000);

let changeSeq = 0;
const tasks = new Map();
const processedMutations = new Map();

function nextSeq() {
  changeSeq += 1;
  return changeSeq;
}

function seed() {
  const titles = ["Read chapter 3", "Write thesis intro", "Run 5 km", "Practice Spanish", "Plan next week"];
  titles.forEach((title, i) => {
    const id = `task-${i + 1}`;
    tasks.set(id, { id, title, status: "todo", version: 1, change_seq: nextSeq() });
  });
}

// Applies one mutation with compare-and-set on the status field (see 05_SECURITY_AND_SYNC.md §5.3).
function applyMutation(m) {
  if (processedMutations.has(m.mutation_id)) {
    return processedMutations.get(m.mutation_id);
  }

  let result;
  const task = tasks.get(m.id);
  const change = m.changes && m.changes.status;

  if (m.entity !== "task" || m.op !== "update" || !change) {
    result = { mutation_id: m.mutation_id, outcome: "rejected", code: "unsupported" };
  } else if (!task) {
    result = { mutation_id: m.mutation_id, outcome: "rejected", code: "not_found" };
  } else if (task.status === change.to) {
    result = { mutation_id: m.mutation_id, outcome: "applied", row: task };
  } else if (task.status === change.from) {
    task.status = change.to;
    task.version += 1;
    task.change_seq = nextSeq();
    result = { mutation_id: m.mutation_id, outcome: "applied", row: task };
  } else {
    result = { mutation_id: m.mutation_id, outcome: "conflict", code: "field_changed", row: task };
  }

  processedMutations.set(m.mutation_id, result);
  return result;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
  });
}

function send(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === "GET" && url.pathname === "/sync/pull") {
    const cursor = Number(url.searchParams.get("cursor") || 0);
    const changes = [...tasks.values()].filter((t) => t.change_seq > cursor).sort((a, b) => a.change_seq - b.change_seq);
    return send(res, 200, { changes, next_cursor: changeSeq });
  }

  if (req.method === "POST" && url.pathname === "/sync/push") {
    const body = await readJson(req);
    const results = (body.mutations || []).map(applyMutation);
    return send(res, 200, { results });
  }

  // Simulates an edit from another device, to create conflicts on purpose.
  if (req.method === "POST" && url.pathname === "/admin/set-status") {
    const body = await readJson(req);
    const task = tasks.get(body.id);
    if (!task) return send(res, 404, { error: "not_found" });
    task.status = body.status;
    task.version += 1;
    task.change_seq = nextSeq();
    return send(res, 200, task);
  }

  if (req.method === "GET" && url.pathname === "/health") {
    return send(res, 200, { ok: true });
  }

  send(res, 404, { error: "not_found" });
}

function createServer() {
  seed();
  return http.createServer((req, res) => {
    handle(req, res).catch(() => send(res, 400, { error: "bad_request" }));
  });
}

if (require.main === module) {
  createServer().listen(PORT, "0.0.0.0", () => {
    console.log(`Stub sync API on http://0.0.0.0:${PORT}`);
  });
}

module.exports = { createServer };
