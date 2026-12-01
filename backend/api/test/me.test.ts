import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateKeyPair } from 'jose';
import { meResponseSchema } from '@goalflow/schemas';
import { createTestApp } from './helpers.ts';

let t: Awaited<ReturnType<typeof createTestApp>>;

beforeAll(async () => {
  t = await createTestApp();
});

afterAll(async () => {
  await t.app.close();
  await t.db.end();
});

async function getMe(token?: string) {
  return t.app.inject({
    method: 'GET',
    url: '/v1/me',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

describe('GET /v1/me authentication', () => {
  it('rejects a request without a token', async () => {
    const res = await getMe();
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json().code).toBe('unauthenticated');
  });

  it('rejects a token signed by an unknown key', async () => {
    const other = await generateKeyPair('ES256');
    const token = await t.signToken('user-x', { key: other.privateKey });
    expect((await getMe(token)).statusCode).toBe(401);
  });

  it('rejects an expired token', async () => {
    const token = await t.signToken('user-x', { expiresIn: '-10m' });
    expect((await getMe(token)).statusCode).toBe(401);
  });

  it('rejects a token for another audience or issuer', async () => {
    expect((await getMe(await t.signToken('user-x', { audience: 'other' }))).statusCode).toBe(401);
    expect((await getMe(await t.signToken('user-x', { issuer: 'https://evil.example' }))).statusCode).toBe(
      401,
    );
  });

  it('rejects a malformed token', async () => {
    expect((await getMe('not-a-jwt')).statusCode).toBe(401);
  });
});

describe('GET /v1/me account', () => {
  it('creates the user on first sign-in and returns the same user afterwards', async () => {
    const token = await t.signToken(`sub-${randomUUID()}`);

    const first = await getMe(token);
    const second = await getMe(token);

    expect(first.statusCode).toBe(200);
    const body = meResponseSchema.parse(first.json());
    expect(body.status).toBe('active');
    expect(body.locale).toBe('en');
    expect(second.json().id).toBe(body.id);
  });

  it('gives different subjects different accounts', async () => {
    const a = await getMe(await t.signToken(`sub-${randomUUID()}`));
    const b = await getMe(await t.signToken(`sub-${randomUUID()}`));
    expect(a.json().id).not.toBe(b.json().id);
  });
});

describe('error format', () => {
  it('returns problem+json for unknown routes', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/v1/does-not-exist' });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('not_found');
  });

  it('reports health', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/health' });
    expect(res.json()).toEqual({ ok: true });
  });
});
