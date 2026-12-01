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
});

export type Config = {
  databaseUrl: string;
  host: string;
  port: number;
  logLevel: string;
  corsOrigins: string[];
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
