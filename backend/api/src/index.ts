import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createTokenVerifier, remoteKeys } from './platform/auth.ts';
import { createDb } from './platform/db.ts';

const config = loadConfig();
const db = createDb(config.databaseUrl);
const verifyToken = createTokenVerifier({
  getKey: remoteKeys(config.jwt.jwksUrl),
  issuer: config.jwt.issuer,
  audience: config.jwt.audience,
});

const app = await buildApp({ db, verifyToken, logLevel: config.logLevel, corsOrigins: config.corsOrigins });

async function shutdown() {
  await app.close();
  await db.end();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: config.host, port: config.port });
