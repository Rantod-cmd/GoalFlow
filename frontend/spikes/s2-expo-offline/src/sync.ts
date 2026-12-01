import * as Crypto from 'expo-crypto';
import { db, getMeta, setMeta, upsertTask, Task } from './db';

export const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://192.168.1.10:4000';

type PushResult = {
  mutation_id: string;
  outcome: 'applied' | 'conflict' | 'rejected';
  code?: string;
  row?: Task;
};

// Changes a task status locally and queues the change for the server.
export async function changeTaskStatus(task: Task, newStatus: string) {
  const mutation = {
    mutation_id: Crypto.randomUUID(),
    entity: 'task',
    op: 'update',
    id: task.id,
    base_version: task.version,
    changes: { status: { from: task.status, to: newStatus } },
  };

  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE tasks SET status = ? WHERE id = ?', newStatus, task.id);
    await db.runAsync(
      'INSERT INTO outbox (mutation_id, created_at, payload, state) VALUES (?, ?, ?, ?)',
      mutation.mutation_id,
      Date.now(),
      JSON.stringify(mutation),
      'pending',
    );
  });
}

async function getDeviceId(): Promise<string> {
  let id = await getMeta('device_id');
  if (!id) {
    id = Crypto.randomUUID();
    await setMeta('device_id', id);
  }
  return id;
}

// Sends pending mutations. Entries leave the outbox only after the server answers for them.
async function pushOutbox() {
  const pending = await db.getAllAsync<{ mutation_id: string; payload: string }>(
    "SELECT mutation_id, payload FROM outbox WHERE state = 'pending' ORDER BY created_at",
  );
  if (pending.length === 0) return;

  const res = await fetch(`${API_URL}/sync/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device_id: await getDeviceId(),
      mutations: pending.map((p) => JSON.parse(p.payload)),
    }),
  });
  if (!res.ok) throw new Error(`push failed with ${res.status}`);

  const { results } = (await res.json()) as { results: PushResult[] };

  for (const result of results) {
    if (result.outcome === 'applied') {
      await db.runAsync('DELETE FROM outbox WHERE mutation_id = ?', result.mutation_id);
      if (result.row) await upsertTask(result.row);
    } else if (result.outcome === 'conflict') {
      await db.runAsync(
        "UPDATE outbox SET state = 'conflict', last_error = ? WHERE mutation_id = ?",
        `Server value is "${result.row?.status}"`,
        result.mutation_id,
      );
      if (result.row) await upsertTask(result.row);
    } else {
      await db.runAsync(
        "UPDATE outbox SET state = 'failed', last_error = ? WHERE mutation_id = ?",
        result.code || 'rejected',
        result.mutation_id,
      );
    }
  }
}

// Downloads rows changed since the last cursor. Rows with local pending edits keep the local status.
async function pull() {
  const cursor = (await getMeta('cursor')) || '0';
  const res = await fetch(`${API_URL}/sync/pull?cursor=${cursor}`);
  if (!res.ok) throw new Error(`pull failed with ${res.status}`);

  const { changes, next_cursor } = (await res.json()) as { changes: Task[]; next_cursor: number };
  const pendingIds = await pendingTaskIds();

  for (const row of changes) {
    if (!pendingIds.has(row.id)) await upsertTask(row);
  }
  await setMeta('cursor', String(next_cursor));
}

async function pendingTaskIds(): Promise<Set<string>> {
  const rows = await db.getAllAsync<{ payload: string }>("SELECT payload FROM outbox WHERE state = 'pending'");
  return new Set(rows.map((r) => JSON.parse(r.payload).id));
}

// One sync round: push first, then pull.
export async function syncNow() {
  await pushOutbox();
  await pull();
}

// User keeps their own value after a conflict: queue a new change based on the server value.
export async function resolveKeepMine(mutationId: string, currentTask: Task, myStatus: string) {
  await db.runAsync('DELETE FROM outbox WHERE mutation_id = ?', mutationId);
  if (currentTask.status !== myStatus) {
    await changeTaskStatus(currentTask, myStatus);
  }
}

// User accepts the server value after a conflict.
export async function resolveUseServer(mutationId: string) {
  await db.runAsync('DELETE FROM outbox WHERE mutation_id = ?', mutationId);
}
