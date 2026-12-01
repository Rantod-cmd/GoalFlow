import type { FastifyRequest } from 'fastify';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { ensureAppUser, type Db } from './db.ts';
import { unauthenticated } from './errors.ts';

export type TokenVerifier = (token: string) => Promise<string>;

declare module 'fastify' {
  interface FastifyRequest {
    userId: string;
  }
}

export function remoteKeys(jwksUrl: string): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(jwksUrl));
}

// Verifies a Supabase access token and returns its subject (the auth provider user id).
export function createTokenVerifier(opts: {
  getKey: JWTVerifyGetKey;
  issuer: string;
  audience: string;
}): TokenVerifier {
  return async (token) => {
    const { payload } = await jwtVerify(token, opts.getKey, {
      issuer: opts.issuer,
      audience: opts.audience,
      clockTolerance: 60,
    });
    if (!payload.sub) throw new Error('token has no subject');
    return payload.sub;
  };
}

// Route pre-handler: requires a valid bearer token and sets request.userId from it.
// The user id never comes from the request body or URL.
export function requireUser(db: Db, verifyToken: TokenVerifier) {
  return async (request: FastifyRequest) => {
    const header = request.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw unauthenticated('Missing bearer token');
    }

    let subject: string;
    try {
      subject = await verifyToken(header.slice('Bearer '.length));
    } catch {
      throw unauthenticated('Invalid or expired token');
    }

    request.userId = await ensureAppUser(db, subject);
  };
}
