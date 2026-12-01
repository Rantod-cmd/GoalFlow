import * as SQLite from 'expo-sqlite';

export type Task = {
  id: string;
  title: string;
  status: string;
  version: number;
};

export type OutboxEntry = {
  mutation_id: string;
  payload: string;
  state: 'pending' | 'conflict' | 'failed';
  last_error: string | null;
};

export const db = SQLite.openDatabaseSync('spike-s2.db');

// Creates local tables on first launch.
export async function setupDatabase() {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      version INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS outbox (
      mutation_id TEXT PRIMARY KEY NOT NULL,
      created_at INTEGER NOT NULL,
      payload TEXT NOT NULL,
      state TEXT NOT NULL,
      last_error TEXT
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS timer (
      id INTEGER PRIMARY KEY NOT NULL,
      kind TEXT NOT NULL,
      ends_at INTEGER NOT NULL,
      notification_id TEXT
    );
  `);
}

export async function getMeta(key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key);
  return row ? row.value : null;
}

export async function setMeta(key: string, value: string) {
  await db.runAsync('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', key, value);
}

export async function listTasks(): Promise<Task[]> {
  return db.getAllAsync<Task>('SELECT * FROM tasks ORDER BY id');
}

export async function listOutbox(): Promise<OutboxEntry[]> {
  return db.getAllAsync<OutboxEntry>('SELECT mutation_id, payload, state, last_error FROM outbox ORDER BY created_at');
}

export async function upsertTask(task: Task) {
  await db.runAsync(
    'INSERT OR REPLACE INTO tasks (id, title, status, version) VALUES (?, ?, ?, ?)',
    task.id,
    task.title,
    task.status,
    task.version,
  );
}
