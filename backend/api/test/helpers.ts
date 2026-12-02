import { randomUUID } from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { buildApp } from '../src/app.ts';
import { createTokenVerifier } from '../src/platform/auth.ts';
import { createDb, ensureAppUser, type Db } from '../src/platform/db.ts';
import { testEnv } from './env.ts';

export const ISSUER = 'https://test-project.supabase.co/auth/v1';
export const AUDIENCE = 'authenticated';

// A fake identity provider: signs tokens with a key that only the test app trusts.
export async function createTestAuth() {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'ES256' };
  const getKey = createLocalJWKSet({ keys: [jwk] });

  async function signToken(
    subject: string,
    opts: { audience?: string; issuer?: string; expiresIn?: string; key?: CryptoKey } = {},
  ) {
    return new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
      .setSubject(subject)
      .setIssuer(opts.issuer ?? ISSUER)
      .setAudience(opts.audience ?? AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(opts.expiresIn ?? '1h')
      .sign(opts.key ?? privateKey);
  }

  return { getKey, signToken };
}

export async function createTestApp(extra: { fetchCalendar?: (url: string) => Promise<string> } = {}) {
  const db = createDb(testEnv().apiUrl);
  const auth = await createTestAuth();
  const verifyToken = createTokenVerifier({ getKey: auth.getKey, issuer: ISSUER, audience: AUDIENCE });
  const app = await buildApp({ db, verifyToken, logLevel: 'silent', ...extra });
  return { app, db, ...auth };
}

// Creates a user with a random auth subject and returns its app user id.
export async function createUser(db: Db): Promise<string> {
  return (await ensureAppUser(db, `test|${randomUUID()}`)).id;
}

type TestApp = Awaited<ReturnType<typeof createTestApp>>;

// An HTTP client signed in as a brand-new user.
export async function signedInClient(t: TestApp) {
  const token = await t.signToken(`sub-${randomUUID()}`);
  const headers = { authorization: `Bearer ${token}` };

  return {
    get: (url: string) => t.app.inject({ method: 'GET', url, headers }),
    post: (url: string, payload?: object) => t.app.inject({ method: 'POST', url, headers, payload }),
    put: (url: string, payload: object) => t.app.inject({ method: 'PUT', url, headers, payload }),
    delete: (url: string) => t.app.inject({ method: 'DELETE', url, headers }),
    patch: (url: string, payload: object, version?: number) =>
      t.app.inject({
        method: 'PATCH',
        url,
        headers: version === undefined ? headers : { ...headers, 'if-match': String(version) },
        payload,
      }),
  };
}

export type Client = Awaited<ReturnType<typeof signedInClient>>;

export async function createGoal(client: Client, fields: object = {}) {
  const res = await client.post('/v1/goals', {
    title: 'Learn Spanish',
    goal_type: 'learning',
    progress_method: 'task',
    ...fields,
  });
  if (res.statusCode !== 201) throw new Error(`createGoal failed: ${res.body}`);
  return res.json();
}

export async function createTask(client: Client, fields: object = {}) {
  const res = await client.post('/v1/tasks', { title: 'Read chapter 1', ...fields });
  if (res.statusCode !== 201) throw new Error(`createTask failed: ${res.body}`);
  return res.json();
}
