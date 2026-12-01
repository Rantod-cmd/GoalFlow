// Manual end-to-end check: signs in to Supabase with a test account and calls the local API.
// Usage: start the API (`pnpm --filter @goalflow/api dev`), then `pnpm --filter @goalflow/api smoke:login`.
// Reads SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SMOKE_EMAIL, SMOKE_PASSWORD, API_URL from backend/api/.env.

const supabaseUrl = process.env.SUPABASE_URL;
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;
const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:3000';

if (!supabaseUrl || !publishableKey || !email || !password) {
  console.error(
    'Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SMOKE_EMAIL, SMOKE_PASSWORD in backend/api/.env',
  );
  process.exit(1);
}

const login = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password }),
});

if (!login.ok) {
  console.error(`Supabase sign-in failed: ${login.status} ${await login.text()}`);
  process.exit(1);
}

const { access_token: accessToken } = (await login.json()) as { access_token: string };
console.log('Supabase sign-in OK');

const me = await fetch(`${apiUrl}/v1/me`, { headers: { authorization: `Bearer ${accessToken}` } });
console.log(`GET /v1/me -> ${me.status}`);
console.log(await me.json());
process.exit(me.ok ? 0 : 1);
