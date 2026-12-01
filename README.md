# GoalFlow

Personal AI-assisted productivity system: goals → realistic plans → progress, with a Windows
desktop app (Electron), an Android/iOS app (React Native + Expo, planned), and a cloud API
(TypeScript + PostgreSQL + Supabase Auth).

Hard scheduling rules (daily work limit, breaks, availability, dependencies) are enforced by a
deterministic scheduler. The local AI model on the user's PC only proposes things (task breakdowns,
plain-words explanations); every AI answer is validated and nothing is applied without the user.

## Repository layout

| Path | Content |
|---|---|
| `backend/api` | Cloud API (Fastify modular monolith), SQL migrations, tests |
| `backend/packages/domain` | Shared domain constants and rules (no I/O), used by the API and the web app |
| `backend/packages/schemas` | Shared Zod schemas for API requests and responses |
| `backend/packages/scheduler` | Deterministic scheduler with property-based tests |
| `backend/packages/ai-core` | Local LLM provider (Ollama), prompts, output validation, desktop worker library |
| `backend/db/init` | Local-only Postgres setup (roles, test database) |
| `backend/docker-compose.yml` | Local Postgres 17 |
| `frontend/web` | Desktop UI (React + Vite), also runs in a browser for development |
| `frontend/desktop` | Electron shell, local AI worker, Windows installer |
| `frontend/packages/tokens` | Design tokens shared by the desktop and mobile UIs |
| `frontend/assets` | Brand source images |
| `frontend/scripts` | Build helpers (app icons from the logo) |
| `frontend/spikes` | Throwaway early experiments (Electron + Ollama, Expo offline) |

The repository is one pnpm workspace; the root holds shared tooling (TypeScript, ESLint,
Prettier, CI).

## Development setup (Windows)

Requirements: Node.js 22+, pnpm, Docker Desktop (with WSL 2). Optional: Ollama for the local AI.

```powershell
winget install OpenJS.NodeJS.LTS
npm install -g pnpm
winget install Docker.DockerDesktop     # needs WSL 2: run `wsl --install` as admin, then reboot
```

First run:

```powershell
pnpm install
pnpm db:up                                       # starts Postgres 17 on 127.0.0.1:5432
copy backend\.env.example backend\api\.env       # then set SUPABASE_URL
pnpm db:migrate
pnpm test
pnpm --filter @goalflow/api dev                  # API on http://127.0.0.1:3000
```

Desktop UI (second terminal, API running):

```powershell
copy frontend\web\.env.example frontend\web\.env.local   # set the Supabase URL and publishable key
pnpm --filter @goalflow/web dev                          # http://127.0.0.1:5173, forwards /v1 to the API
```

Desktop app (Electron, `frontend/desktop`):

```powershell
pnpm --filter @goalflow/desktop dev     # window on the Vite dev server (start the web dev server first)
pnpm --filter @goalflow/web build
pnpm --filter @goalflow/desktop start   # window on the built app (app://goalflow), like the installed app
```

Windows installer: `pnpm --filter @goalflow/desktop dist` builds the web app, bundles the desktop
app, and writes `frontend/desktop/release/GoalFlow-Setup-<version>.exe` (NSIS, per-user install,
choice of folder, desktop and Start menu shortcuts). The installer is not code-signed yet, so
Windows SmartScreen shows a warning; choose "More info" then "Run anyway". Until a hosted API
exists, the installed app talks to the API at `GOALFLOW_API_URL` as it was at build time (default:
the local API on 127.0.0.1:3000, which must be running). App data lives in `%APPDATA%\GoalFlow`.

Build settings (environment variables when running `build`/`start`/`dist`): `GOALFLOW_API_URL`
(default `http://127.0.0.1:3000`), `GOALFLOW_SUPABASE_URL` (default: from
`frontend/web/.env.local`), `GOALFLOW_OLLAMA_MODEL` (default `qwen2.5:3b`). While signed in, the
desktop app runs the local AI worker: it registers the PC as a device and runs queued AI jobs
("Suggest tasks", "Explain with AI") on Ollama.

Add `?preview` to any URL (for example http://127.0.0.1:5173/settings?preview) to use synthetic
data without signing in (development builds only).

Useful commands:

| Command | Does |
|---|---|
| `pnpm lint` / `pnpm format` | ESLint / Prettier |
| `pnpm typecheck` | TypeScript check for all packages |
| `pnpm test` | All tests (API tests need Postgres running) |
| `pnpm db:down` | Stop Postgres (data kept in the Docker volume) |

### Supabase

The API verifies Supabase access tokens with the project's public keys
(`<SUPABASE_URL>/auth/v1/.well-known/jwks.json`). The project must use **asymmetric JWT signing
keys** (Supabase dashboard → Project Settings → JWT Keys). No Supabase secret is needed by the
API. Never put the `service_role` key in any app or in git.

### Database roles

- Migrations run as the owner role (`MIGRATION_DATABASE_URL`).
- The API runs as `goalflow_api` (`DATABASE_URL`): not a superuser, no `BYPASSRLS`. Row-level
  security limits every query to the signed-in user.
- Every new user-owned table must enable and force RLS, and be added to
  `backend/api/test/isolation.test.ts`. `rls.test.ts` fails if a table has no RLS.
