import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createTokenVerifier, remoteKeys } from './platform/auth.ts';
import { createDb } from './platform/db.ts';
import { runRetention, supabaseAuthDeleter } from './modules/identity/retention.ts';
import { refreshDueSources } from './modules/calendar/calendar-service.ts';

const config = loadConfig();
const db = createDb(config.databaseUrl);
const verifyToken = createTokenVerifier({
  getKey: remoteKeys(config.jwt.jwksUrl),
  issuer: config.jwt.issuer,
  audience: config.jwt.audience,
});

const app = await buildApp({
  db,
  verifyToken,
  logLevel: config.logLevel,
  corsOrigins: config.corsOrigins,
  trustProxyHops: config.trustProxyHops,
});

// Account erasure and data retention, once at start and then every hour.
const RETENTION_INTERVAL_MS = 60 * 60 * 1000;
const deleteAuthUser = config.supabaseSecretKey
  ? supabaseAuthDeleter(config.supabaseUrl, config.supabaseSecretKey)
  : undefined;
async function retention() {
  try {
    const result = await runRetention(db, deleteAuthUser, (msg) => app.log.warn(msg));
    if (result.erasedAccounts > 0 || result.purgedAiJobs > 0) app.log.info(result, 'retention run');
  } catch (err) {
    app.log.error({ err }, 'retention run failed');
  }
}
const retentionTimer = setInterval(() => void retention(), RETENTION_INTERVAL_MS);
retentionTimer.unref();
void retention();

// Calendars are read again when they are 15 minutes old; checked every 5 minutes.
const CALENDAR_INTERVAL_MS = 5 * 60 * 1000;
const calendarTimer = setInterval(() => {
  refreshDueSources(db, (msg) => app.log.warn(msg)).catch((err) =>
    app.log.error({ err }, 'calendar refresh failed'),
  );
}, CALENDAR_INTERVAL_MS);
calendarTimer.unref();

async function shutdown() {
  clearInterval(retentionTimer);
  clearInterval(calendarTimer);
  await app.close();
  await db.end();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ host: config.host, port: config.port });
