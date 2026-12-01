import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { connect } from 'node:net';
import { join } from 'node:path';

// Local mode (owner decision 2026-12-01): until the cloud API is hosted, the installed app runs
// the GoalFlow API on this PC. The database is Postgres in Docker Desktop; sign-in still uses
// Supabase. Everything listens on 127.0.0.1 only.

export type LocalServerOptions = {
  resourcesDir: string; // folder with dist/, migrations/, docker-compose.yml, db/
  apiUrl: string; // for example http://127.0.0.1:3000
  supabaseUrl: string;
  databaseUrl: string; // restricted role, row-level security applies
  migrationDatabaseUrl: string; // owner role, used only to run migrations
  log: (message: string) => void;
};

export type LocalServerResult = { ok: true } | { ok: false; reason: 'docker' | 'database' | 'api' };

let apiProcess: ChildProcess | null = null;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.setTimeout(1000);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => resolve(false));
  });
}

async function apiHealthy(apiUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${apiUrl}/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

// Waits until `check` is true, trying every second for up to `seconds`.
async function waitFor(check: () => Promise<boolean>, seconds: number): Promise<boolean> {
  for (let i = 0; i < seconds; i++) {
    if (await check()) return true;
    await wait(1000);
  }
  return false;
}

// Runs a bundled script with the Electron binary acting as plain Node.js.
function nodeEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  return { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...extra };
}

function runMigrations(opts: LocalServerOptions): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [join(opts.resourcesDir, 'dist', 'migrate.mjs')],
      { env: nodeEnv({ MIGRATION_DATABASE_URL: opts.migrationDatabaseUrl }), timeout: 60_000 },
      (err) => resolve(!err),
    );
  });
}

// Starts Postgres with Docker Compose (same project name as development, so the same data).
function startDatabase(opts: LocalServerOptions): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      'docker',
      ['compose', '-f', join(opts.resourcesDir, 'docker-compose.yml'), 'up', '-d', 'postgres'],
      { timeout: 120_000, windowsHide: true },
      (err) => resolve(!err),
    );
  });
}

// Makes sure the database and the API are running. Reuses an API that is already running (for
// example during development).
export async function ensureLocalServer(opts: LocalServerOptions): Promise<LocalServerResult> {
  if (await apiHealthy(opts.apiUrl)) return { ok: true };

  if (!(await portOpen(5432))) {
    opts.log('starting the database');
    if (!(await startDatabase(opts))) return { ok: false, reason: 'docker' };
    if (!(await waitFor(() => portOpen(5432), 60))) return { ok: false, reason: 'docker' };
  }

  // Postgres accepts connections a moment before it is ready; retry migrations a few times.
  let migrated = false;
  for (let i = 0; i < 10 && !migrated; i++) {
    migrated = await runMigrations(opts);
    if (!migrated) await wait(2000);
  }
  if (!migrated) return { ok: false, reason: 'database' };

  const port = new URL(opts.apiUrl).port || '3000';
  apiProcess = spawn(
    process.execPath,
    ['--enable-source-maps', join(opts.resourcesDir, 'dist', 'index.mjs')],
    {
      env: nodeEnv({
        DATABASE_URL: opts.databaseUrl,
        SUPABASE_URL: opts.supabaseUrl,
        HOST: '127.0.0.1',
        PORT: port,
        LOG_LEVEL: 'warn',
      }),
      stdio: 'ignore',
      windowsHide: true,
    },
  );
  apiProcess.once('exit', (code) => {
    opts.log(`local API stopped (${code ?? 'signal'})`);
    apiProcess = null;
  });

  return (await waitFor(() => apiHealthy(opts.apiUrl), 30)) ? { ok: true } : { ok: false, reason: 'api' };
}

export function stopLocalServer() {
  apiProcess?.kill();
  apiProcess = null;
}
