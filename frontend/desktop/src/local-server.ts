import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { basename, join } from 'node:path';

// Local mode (owner decision 2026-12-01): until the cloud API is hosted, the installed app runs
// the GoalFlow API on this PC. The database is Postgres in Docker Desktop; sign-in still uses
// Supabase. Everything listens on 127.0.0.1 only.

export type LocalServerOptions = {
  resourcesDir: string; // folder with dist/, migrations/, docker-compose.yml, db/
  apiUrl: string; // for example http://127.0.0.1:3000
  supabaseUrl: string;
  databaseUrl: string; // restricted role, row-level security applies
  migrationDatabaseUrl: string; // owner role, used only to run migrations
  stateFile: string; // remembers the process id of the API this app started
  log: (message: string) => void;
  onStep: (step: string) => void; // short status text for the startup window
  onApiFailed: () => void; // the API stopped and could not be restarted
};

export type LocalServerResult = { ok: true } | { ok: false; reason: 'docker' | 'database' | 'api' | 'port' };

// What to do when the app starts and something already answers on the API port.
// start: nothing answers. replace: an API left over from an earlier run of this app (after a crash
// or an update), so possibly an older version: stop it and start a fresh one with migrations.
// foreign: something else answers. It is never used, because its version cannot be checked.
export type ExistingApiAction = 'start' | 'replace' | 'foreign';

// The /health endpoint reports no version, so an API is only trusted if this app started it: its
// process id is the one remembered and that process runs this app's program.
export function existingApiAction(
  healthy: boolean,
  recordedProcessName: string | null,
  ourProcessName: string,
): ExistingApiAction {
  if (!healthy) return 'start';
  if (recordedProcessName && recordedProcessName.toLowerCase() === ourProcessName.toLowerCase()) {
    return 'replace';
  }
  return 'foreign';
}

// After the API stops on its own it is restarted at most this many times per app run.
export const MAX_API_RESTARTS = 3;

export function shouldRestartApi(stopping: boolean, restartsSoFar: number): boolean {
  return !stopping && restartsSoFar < MAX_API_RESTARTS;
}

let apiProcess: ChildProcess | null = null;
let stopping = false;
let restarts = 0;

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

function readRecordedPid(stateFile: string): number | null {
  try {
    const pid = JSON.parse(readFileSync(stateFile, 'utf8')).pid;
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

// The program name of a running process (for example GoalFlow.exe), or null if it is not running.
function processName(pid: number): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'tasklist',
      ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
      { timeout: 10_000, windowsHide: true },
      (err, stdout) => {
        const match = err ? null : /^"([^"]+)","(\d+)"/.exec(stdout.trim());
        resolve(match && Number(match[2]) === pid ? (match[1] ?? null) : null);
      },
    );
  });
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

// Starts the API process. If it stops on its own later, it is restarted a few times, then
// onApiFailed is called.
function spawnApi(opts: LocalServerOptions) {
  const port = new URL(opts.apiUrl).port || '3000';
  const child = spawn(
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
  apiProcess = child;
  if (child.pid) writeFileSync(opts.stateFile, JSON.stringify({ pid: child.pid }));

  child.once('exit', (code) => {
    opts.log(`local API stopped (${code ?? 'signal'})`);
    if (apiProcess === child) apiProcess = null;
    rmSync(opts.stateFile, { force: true });
    if (shouldRestartApi(stopping, restarts)) {
      restarts++;
      opts.log(`restarting local API (${restarts} of ${MAX_API_RESTARTS})`);
      setTimeout(() => {
        if (!stopping) spawnApi(opts);
      }, 2000);
    } else if (!stopping) {
      opts.onApiFailed();
    }
  });
}

// Stops an API that an earlier run of this app left behind, so this version starts fresh.
async function stopLeftoverApi(opts: LocalServerOptions, pid: number): Promise<boolean> {
  opts.onStep('Stopping an old GoalFlow server');
  try {
    process.kill(pid);
  } catch {
    // The process has already stopped.
  }
  rmSync(opts.stateFile, { force: true });
  return waitFor(async () => !(await apiHealthy(opts.apiUrl)), 10);
}

// Makes sure the database and this version of the API are running, with migrations applied.
export async function ensureLocalServer(opts: LocalServerOptions): Promise<LocalServerResult> {
  stopping = false;
  restarts = 0;

  const healthy = await apiHealthy(opts.apiUrl);
  const pid = healthy ? readRecordedPid(opts.stateFile) : null;
  const recordedPid = pid === process.pid ? null : pid;
  const recordedName = recordedPid ? await processName(recordedPid) : null;
  const action = existingApiAction(healthy, recordedName, basename(process.execPath));
  if (action === 'foreign') return { ok: false, reason: 'port' };
  if (action === 'replace' && recordedPid && !(await stopLeftoverApi(opts, recordedPid))) {
    return { ok: false, reason: 'port' };
  }

  if (!(await portOpen(5432))) {
    opts.onStep('Starting the database (Docker Desktop)');
    if (!(await startDatabase(opts))) return { ok: false, reason: 'docker' };
    if (!(await waitFor(() => portOpen(5432), 60))) return { ok: false, reason: 'docker' };
  }

  // Postgres accepts connections a moment before it is ready; retry migrations a few times.
  opts.onStep('Preparing the database');
  let migrated = false;
  for (let i = 0; i < 10 && !migrated; i++) {
    migrated = await runMigrations(opts);
    if (!migrated) await wait(2000);
  }
  if (!migrated) return { ok: false, reason: 'database' };
  // The app was closed while it was starting; do not leave a server behind.
  if (stopping) return { ok: false, reason: 'api' };

  opts.onStep('Starting the GoalFlow server');
  spawnApi(opts);
  if (await waitFor(() => apiHealthy(opts.apiUrl), 30)) return { ok: true };

  stopLocalServer();
  return { ok: false, reason: 'api' };
}

export function stopLocalServer() {
  stopping = true;
  apiProcess?.kill();
  apiProcess = null;
}
