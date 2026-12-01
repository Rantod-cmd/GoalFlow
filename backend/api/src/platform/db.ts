import pg from 'pg';

export type Db = pg.Pool;
export type DbClient = pg.PoolClient;

// Return SQL dates as 'YYYY-MM-DD' and times as 'HH:MM' strings (no timezone shift),
// and bigint/numeric as numbers.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);
pg.types.setTypeParser(pg.types.builtins.TIME, (value) => value.slice(0, 5));
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value) => Number(value));

// Time limits so one busy user cannot hold connections forever and block everyone else.
// A request that hits a limit fails with 503 and can be retried.
export const DB_LIMITS = {
  connectTimeoutMs: 5000,
  lockTimeout: '5s',
  statementTimeout: '15s',
};

export function createDb(connectionString: string): Db {
  return new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: DB_LIMITS.connectTimeoutMs });
}

// Runs work inside a transaction scoped to one user. RLS policies read app.user_id,
// so every query in `work` can only see and change that user's rows.
//
// Write transactions (the default) first take the user's change-feed lock, the same lock the
// change_seq triggers use. Taking it before any row lock keeps lock order the same everywhere
// (no deadlocks), and it runs one write at a time per user, which also prevents races such as
// two devices re-parenting tasks into a loop.
//
// readOnly: one snapshot for the whole transaction and no lock, for GET requests and sync pull.
export async function withUserTransaction<T>(
  db: Db,
  userId: string,
  work: (client: DbClient) => Promise<T>,
  opts: { readOnly?: boolean } = {},
): Promise<T> {
  const client = await db.connect();
  try {
    await client.query(opts.readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
    await client.query(
      `SELECT set_config('app.user_id', $1, true),
              set_config('lock_timeout', $2, true),
              set_config('statement_timeout', $3, true)`,
      [userId, DB_LIMITS.lockTimeout, DB_LIMITS.statementTimeout],
    );
    if (!opts.readOnly) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('change_feed:' || $1))", [userId]);
    }
    const result = await work(client);
    await client.query('COMMIT');
    client.release();
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
      client.release();
    } catch {
      // The connection is broken; destroy it instead of returning it to the pool.
      client.release(true);
    }
    throw err;
  }
}

// Read-only variant of withUserTransaction.
export function readAsUser<T>(db: Db, userId: string, work: (client: DbClient) => Promise<T>): Promise<T> {
  return withUserTransaction(db, userId, work, { readOnly: true });
}

// Returns the app user id for an auth provider subject, creating the user on first sign-in.
export type AppUserState = { id: string; status: string; deletion_requested_at: Date | null };

// Finds or creates the app user for a sign-in subject, with its account status.
export async function ensureAppUser(db: Db, authSubject: string): Promise<AppUserState> {
  const result = await db.query<AppUserState>(
    'SELECT id, status, deletion_requested_at FROM ensure_app_user_status($1)',
    [authSubject],
  );
  const user = result.rows[0];
  if (!user) throw new Error('ensure_app_user_status returned no row');
  return user;
}
