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

## Desktop app on one PC (local mode, current)

Until the cloud API is hosted, the Windows app runs everything it needs on the same PC:

1. Install Docker Desktop and turn on "Start Docker Desktop when you sign in" (Settings → General).
2. Build the installer once: `pnpm --filter @goalflow/desktop dist`, then run
   `frontend/desktop/release/GoalFlow-Setup-<version>.exe`.
3. Open GoalFlow. It starts the database (Docker), applies migrations, starts the API on
   127.0.0.1:3000, and stops the API again when you close the app. If Docker is not running, it
   says so.

Sign-in uses the Supabase project from `frontend/web/.env.local`; all other data stays in
Postgres on this PC (Docker volume). Local mode is chosen automatically when the app is built with
a local API address (the default); a build with `GOALFLOW_API_URL` set to the hosted API, as in the
release workflow, does not start anything locally.

## Production and releases

The API runs on Fly.io (Singapore) with Supabase Postgres and Supabase Auth. The Windows app is
published as GitHub Releases and updates itself from there.

### One-time setup (owner)

1. **Supabase.**
   - Run once in the SQL editor, with a strong password of your own:

     ```sql
     CREATE ROLE goalflow_app NOLOGIN;
     CREATE ROLE goalflow_api LOGIN PASSWORD '<strong password>' IN ROLE goalflow_app;
     ```

     The API connects as `goalflow_api` (row-level security applies). Migrations connect as the
     Supabase `postgres` user, from the deploy workflow only.
   - Project Settings → Data API: turn the Data API **off**. GoalFlow does not use it; migration
     0012 also removes every grant to `anon` and `authenticated`, as a second line of defence.
   - Project Settings → JWT Keys: use asymmetric signing keys (see "Supabase" above).

2. **Fly.io app.** Install `flyctl`, then from the repository root:

   ```powershell
   fly auth login
   fly apps create goalflow-api
   fly secrets set --config backend/fly.toml `
     DATABASE_URL="postgres://goalflow_api.<project-ref>:<password>@<pooler-host>:5432/postgres" `
     SUPABASE_URL="https://<project-ref>.supabase.co" `
     SUPABASE_SECRET_KEY="<optional: Supabase secret key, removes sign-ins of erased accounts>"
   ```

   Use the Supabase **session pooler** connection string (Project Settings → Database). The API
   never receives the database owner password.

3. **First deploy (by hand).** Run the migrations, then deploy:

   ```powershell
   $env:MIGRATION_DATABASE_URL = "postgres://postgres.<project-ref>:<db-password>@<pooler-host>:5432/postgres"
   pnpm --filter @goalflow/api build
   node backend/api/dist/migrate.mjs
   Remove-Item Env:MIGRATION_DATABASE_URL
   fly deploy . --config backend/fly.toml --dockerfile backend/Dockerfile
   ```

4. **Automatic deploys.** In GitHub: Settings → Environments → New environment `production`.
   Add required reviewers (you), and two environment secrets: `FLY_API_TOKEN`
   (`fly tokens create deploy --config backend/fly.toml`) and `MIGRATION_DATABASE_URL`. After that,
   every push to `main` that passes CI waits for your approval, runs the migrations, and deploys
   (`.github/workflows/deploy-api.yml`). Pull requests and forks never deploy.

5. **Desktop release settings.** Add repository variables (public values only): `GOALFLOW_API_URL`
   (for example `https://goalflow-api.fly.dev`), `VITE_SUPABASE_URL`,
   `VITE_SUPABASE_PUBLISHABLE_KEY`.

6. **Protect releases.** Settings → Rules → Rulesets: add a tag ruleset for `v*` so only you can
   create or move version tags, and a branch ruleset for `main` (no force pushes, CI must pass).
   Installed apps install every new release automatically, so only you must be able to publish one.

7. **GitHub token scope.** Pushing workflow files needs the `workflow` scope:
   `gh auth refresh -h github.com -s workflow`.

### Releasing a new Windows version

1. Raise `version` in `frontend/desktop/package.json` (for example `0.2.0`) and commit.
2. Tag and push: `git tag v0.2.0` then `git push origin main --tags`.
3. `.github/workflows/release-desktop.yml` builds the installer and publishes the release.
   Installed apps download it in the background and install it when they are closed.

The installer is not code-signed, so Windows SmartScreen shows a warning on first install
("More info" → "Run anyway"). Without signing, the app trusts any release published in this
repository, which is why step 6 (protected tags) matters. Signing the installer later also lets
the updater check the publisher.

### Data retention

- Deleting an account (Settings → Your data) hides it at once and erases all its data after
  30 days, unless the user signs in and keeps it. With `SUPABASE_SECRET_KEY` set, the sign-in is
  removed too.
- AI jobs and their results are erased 30 days after they finish.
- Users can download all their data as JSON at any time.
- The API runs this cleanup every hour; at least one machine always runs (`min_machines_running`).

### Backups and restore

Supabase takes daily database backups (plan dependent). To check a restore: create a new Supabase
project from a backup, point a test deploy's `DATABASE_URL` at it, and confirm sign-in and the
Today screen. Keep the migration history (`schema_migrations`) with the data; never edit
production tables by hand — add a migration instead.
