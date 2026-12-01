// Bundles the Electron main process and preload script into dist/.
// Build-time settings come from environment variables (see frontend/desktop/README.md).
import { build } from 'esbuild';
import { existsSync, readFileSync } from 'node:fs';

// For local development, fall back to the web app's .env.local for the Supabase URL.
function webEnv(name) {
  const file = new URL('../../web/.env.local', import.meta.url);
  if (!existsSync(file)) return undefined;
  const line = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1).trim() : undefined;
}

const apiUrl = process.env.GOALFLOW_API_URL ?? 'http://127.0.0.1:3000';
const supabaseUrl =
  process.env.GOALFLOW_SUPABASE_URL ?? webEnv('VITE_SUPABASE_URL') ?? 'https://invalid.supabase.co';
const model = process.env.GOALFLOW_OLLAMA_MODEL ?? 'qwen2.5:3b';
// Local mode: with a local API address, the installed app starts the API and database itself.
// The default database logins are the local development ones (Postgres listens on 127.0.0.1 only).
const localServer = apiUrl.startsWith('http://127.0.0.1') && process.env.GOALFLOW_LOCAL_SERVER !== 'false';
const localDatabaseUrl =
  process.env.GOALFLOW_LOCAL_DATABASE_URL ??
  'postgres://goalflow_api:goalflow_api_dev@127.0.0.1:5432/goalflow';
const localMigrationUrl =
  process.env.GOALFLOW_LOCAL_MIGRATION_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5432/goalflow';

const shared = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'] };

await build({
  ...shared,
  entryPoints: ['src/main.ts'],
  outfile: 'dist/main.cjs',
  define: {
    __API_URL__: JSON.stringify(apiUrl),
    __SUPABASE_URL__: JSON.stringify(supabaseUrl),
    __OLLAMA_MODEL__: JSON.stringify(model),
    __LOCAL_SERVER__: JSON.stringify(localServer),
    __LOCAL_DATABASE_URL__: JSON.stringify(localDatabaseUrl),
    __LOCAL_MIGRATION_DATABASE_URL__: JSON.stringify(localMigrationUrl),
  },
});
await build({
  ...shared,
  entryPoints: ['src/preload.ts'],
  outfile: 'dist/preload.cjs',
  define: { __API_URL__: JSON.stringify(apiUrl) },
});
console.log(`built desktop (API ${apiUrl}${localServer ? ', starts it locally' : ''}, model ${model})`);
