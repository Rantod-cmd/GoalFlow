import { z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  SUPABASE_URL: z.url(),
  SUPABASE_JWT_AUDIENCE: z.string().default('authenticated'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  // Comma-separated extra browser origins allowed to call the API (app://goalflow is always allowed).
  CORS_ORIGINS: z.string().default(''),
  // Server-only Supabase secret key, used only to remove sign-in accounts after deletion.
  // Optional; without it the app data is still erased. Never put it in an app.
  SUPABASE_SECRET_KEY: z.string().optional(),
  // Set to true behind a trusted proxy (Fly.io) so rate limits use the real client address.
  TRUST_PROXY: z.enum(['true', 'false']).default('false'),
});

export type Config = {
  databaseUrl: string;
  host: string;
  port: number;
  logLevel: string;
  corsOrigins: string[];
  supabaseUrl: string;
  supabaseSecretKey: string | null;
  trustProxy: boolean;
  jwt: { jwksUrl: string; issuer: string; audience: string };
};

// Reads and validates environment variables. Fails fast with a clear message.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const fields = result.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid or missing environment variables: ${fields}`);
  }

  const e = result.data;
  const supabaseUrl = e.SUPABASE_URL.replace(/\/$/, '');
  return {
    databaseUrl: e.DATABASE_URL,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    supabaseUrl,
    supabaseSecretKey: e.SUPABASE_SECRET_KEY || null,
    trustProxy: e.TRUST_PROXY === 'true',
    corsOrigins: [
      'app://goalflow',
      ...e.CORS_ORIGINS.split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ],
    jwt: {
      jwksUrl: `${supabaseUrl}/auth/v1/.well-known/jwks.json`,
      issuer: `${supabaseUrl}/auth/v1`,
      audience: e.SUPABASE_JWT_AUDIENCE,
    },
  };
}
