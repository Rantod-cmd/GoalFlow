# GoalFlow

Personal planning app for Windows: turn goals into realistic plans, do the next useful thing, and
track progress without overworking.

Hard scheduling rules (daily work limit, breaks, availability, dependencies) are enforced by a
deterministic scheduler. An optional local AI model on your PC only proposes things (task
breakdowns, plain-words explanations); nothing is applied without you.

> Status: the **Windows desktop app** works on one PC. A mobile app and a hosted server are
> planned but not finished, so they are not described here.

## Repository layout

| Path | Content |
|---|---|
| `backend/api` | API server (Fastify), SQL migrations, tests |
| `backend/packages/*` | Shared rules, request schemas, the scheduler, and the local AI library |
| `backend/db/init`, `backend/docker-compose.yml` | Local Postgres setup |
| `frontend/web` | The app's screens (React + Vite) |
| `frontend/desktop` | Windows app (Electron) and installer |
| `frontend/packages/tokens` | Design tokens (colours, spacing, type) |
| `frontend/assets`, `frontend/scripts` | Logo source and icon builder |
| `frontend/spikes` | Early experiments, not part of the app |

## What you need

- Windows 10 or 11
- [Node.js 22 or newer](https://nodejs.org) and [pnpm](https://pnpm.io): `npm install -g pnpm`
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (needs WSL 2:
  run `wsl --install` as administrator, then restart). In Docker Desktop turn on
  Settings → General → "Start Docker Desktop when you sign in".
- A free [Supabase](https://supabase.com) project, used only for signing in. In the project use
  asymmetric JWT signing keys (Project Settings → JWT Keys).
- Optional, for AI suggestions: [Ollama](https://ollama.com) with a small model,
  for example `ollama pull qwen2.5:3b`.

## Set up

Packages are not stored in this repository. Install them yourself:

```powershell
git clone https://github.com/Rantod-cmd/GoalFlow.git
cd GoalFlow
pnpm install
```

Add your Supabase details (these are public values; never put the `service_role` or secret key
in these files):

```powershell
copy backend\.env.example backend\api\.env                 # set SUPABASE_URL
copy frontend\web\.env.example frontend\web\.env.local     # set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY
```

## Build and install the desktop app

```powershell
pnpm --filter @goalflow/desktop dist
```

This writes `frontend/desktop/release/GoalFlow-Setup-<version>.exe`. Run it to install GoalFlow.
The installer is not code-signed, so Windows SmartScreen shows a warning: choose "More info",
then "Run anyway".

Open GoalFlow from the Start menu. With Docker Desktop running, the app starts its database,
prepares it, and starts its local server by itself; closing the app stops the server. Your data
stays in Postgres on this PC; only signing in uses Supabase. App settings live in
`%APPDATA%\GoalFlow`.

## Run from source (development)

```powershell
pnpm db:up                                   # Postgres 17 on 127.0.0.1:5432
pnpm db:migrate
pnpm --filter @goalflow/api dev              # API on http://127.0.0.1:3000
pnpm --filter @goalflow/web dev              # second terminal: http://127.0.0.1:5173
pnpm --filter @goalflow/desktop dev          # third terminal: the desktop window on the dev server
```

Add `?preview` to a development URL (for example http://127.0.0.1:5173/settings?preview) to see
the screens with sample data, without signing in.

## Checks

| Command | Does |
|---|---|
| `pnpm test` | All tests (needs Postgres running) |
| `pnpm lint` / `pnpm format` | ESLint / Prettier |
| `pnpm typecheck` | TypeScript check for every package |
| `pnpm --filter @goalflow/api perf` | Speed check of planning, Today and sync |
| `pnpm db:down` | Stop Postgres (data is kept) |
