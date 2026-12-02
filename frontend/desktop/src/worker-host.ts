import { ollamaProvider, runWorker } from '@goalflow/ai-core';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';

// running = signed in and the local model answers; no_local_ai = Ollama or the model is missing.
export type WorkerState = 'signed_out' | 'starting' | 'running' | 'no_local_ai' | 'error';

type Options = {
  apiUrl: string;
  model: string;
  dataFolder: string;
  onState: (state: WorkerState) => void;
};

// The account a token belongs to (the `sub` claim), used only to keep one device id per account on
// this PC. The token is not verified here; the API verifies it on every call.
export function accountOf(token: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

// A stable random id for this PC and account, kept in the app's data folder. Not a secret.
function deviceIdFor(folder: string, account: string): string {
  const file = join(folder, 'devices.json');
  let ids: Record<string, string> = {};
  if (existsSync(file)) {
    try {
      ids = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      ids = {};
    }
  }
  const existing = ids[account];
  if (existing) return existing;
  const created = randomUUID();
  writeFileSync(file, JSON.stringify({ ...ids, [account]: created }));
  return created;
}

// How long to wait before registration attempt `attempt + 1`: 5 s, doubling, at most 5 minutes.
export function registrationRetryDelay(attempt: number): number {
  return Math.min(5_000 * 2 ** attempt, 300_000);
}

// Waits `ms`, or less if `signal` is aborted first.
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

// Runs the local AI worker (A3) while someone is signed in: registers this PC as a device, then
// claims queued jobs and runs them on Ollama. A failed registration (no network, API down) is
// retried with a growing delay until it works, the account changes, or the app quits. The page
// hands over a fresh access token whenever Supabase refreshes it; the token is kept only in memory.
export function createWorkerHost(options: Options) {
  let token: string | null = null;
  let account: string | null = null;
  let stop: AbortController | null = null;

  async function registerDevice(deviceId: string): Promise<boolean> {
    const response = await fetch(`${options.apiUrl}/v1/devices`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        id: deviceId,
        platform: 'windows',
        display_name: hostname().slice(0, 100) || 'Windows PC',
        local_llm_capable: true,
      }),
    }).catch(() => null);
    return response !== null && response.ok;
  }

  async function start(forAccount: string) {
    stop?.abort();
    const controller = new AbortController();
    stop = controller;
    options.onState('starting');

    const deviceId = deviceIdFor(options.dataFolder, forAccount);
    for (let attempt = 0; ; attempt++) {
      const registered = await registerDevice(deviceId);
      if (controller.signal.aborted) return;
      if (registered) break;
      options.onState('error');
      await sleep(registrationRetryDelay(attempt), controller.signal);
      if (controller.signal.aborted) return;
    }

    const provider = ollamaProvider({ model: options.model });
    const check = async () => {
      if (controller.signal.aborted) return;
      const models = await provider.listModels();
      const ready =
        models !== null &&
        models.some((name) => name === options.model || name.startsWith(`${options.model}:`));
      options.onState(ready ? 'running' : 'no_local_ai');
    };
    await check();
    const timer = setInterval(() => void check(), 30_000);
    controller.signal.addEventListener('abort', () => clearInterval(timer));

    void runWorker(
      { apiUrl: options.apiUrl, deviceId, getAccessToken: async () => token ?? '', provider },
      controller.signal,
    );
  }

  return {
    setAccessToken(next: string | null) {
      token = next;
      const nextAccount = next ? accountOf(next) : null;
      if (!nextAccount) {
        stop?.abort();
        stop = null;
        account = null;
        options.onState('signed_out');
        return;
      }
      if (nextAccount !== account) {
        account = nextAccount;
        void start(nextAccount);
      }
    },
    shutdown() {
      stop?.abort();
    },
  };
}
