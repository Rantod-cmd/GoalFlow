import type { FastifyRequest } from 'fastify';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { ensureAppUser, type Db } from './db.ts';
import { AppError, unauthenticated } from './errors.ts';

export type TokenVerifier = (token: string) => Promise<string>;

declare module 'fastify' {
  interface FastifyRequest {
    userId: string;
    accountStatus: string;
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

const PENDING_DELETION_ROUTES = ['/v1/me', '/v1/me/export', '/v1/me/deletion'];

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

    const user = await ensureAppUser(db, subject);
    request.userId = user.id;
    request.accountStatus = user.status;

    // An account waiting for deletion can only see itself, export its data, or cancel the deletion.
    const path = request.routeOptions.url ?? '';
    if (user.status !== 'active' && !PENDING_DELETION_ROUTES.includes(path)) {
      throw new AppError(
        403,
        'account_pending_deletion',
        'Account scheduled for deletion',
        'Cancel the deletion to use GoalFlow again.',
      );
    }
  };
}
