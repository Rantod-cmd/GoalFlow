import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { createDb } from '../src/platform/db.ts';
import { testEnv } from './env.ts';

// The client address used for rate limits must come from the trusted proxy, not from a header the
// client can set itself (H1 review).
async function ipSeen(hops: number, forwardedFor: string) {
  const db = createDb(testEnv().apiUrl);
  const app = await buildApp({ db, verifyToken: async () => 'x', trustProxyHops: hops, logLevel: 'silent' });
  app.get('/ip', async (request) => ({ ip: request.ip }));
  const res = await app.inject({
    method: 'GET',
    url: '/ip',
    remoteAddress: '10.0.0.1',
    headers: { 'x-forwarded-for': forwardedFor },
  });
  await app.close();
  await db.end();
  return res.json().ip;
}

describe('trusted proxy', () => {
  it('ignores X-Forwarded-For when no proxy is trusted', async () => {
    expect(await ipSeen(0, '1.2.3.4')).toBe('10.0.0.1');
  });

  it('uses only the address added by the one trusted proxy', async () => {
    // A client sent "6.6.6.6"; the proxy appended the real address 203.0.113.9.
    expect(await ipSeen(1, '6.6.6.6, 203.0.113.9')).toBe('203.0.113.9');
  });
});
