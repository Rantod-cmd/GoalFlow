import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withUserTransaction, type Db } from '../src/platform/db.ts';
import { testEnv } from './env.ts';
import { createGoal, createTestApp, createUser, signedInClient } from './helpers.ts';

let owner: Db;
let t: Awaited<ReturnType<typeof createTestApp>>;

beforeAll(async () => {
  owner = createDb(testEnv().migrationUrl);
  t = await createTestApp();
});

afterAll(async () => {
  await owner.end();
  await t.app.close();
  await t.db.end();
});

describe('Supabase Data API roles (migration 0012)', () => {
  it('have no access to any table, sequence or function in public', async () => {
    for (const role of ['anon', 'authenticated']) {
      const tables = await owner.query<{ name: string }>(
        `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'S')
           AND (has_table_privilege($1, c.oid, 'SELECT') OR has_table_privilege($1, c.oid, 'INSERT')
             OR has_table_privilege($1, c.oid, 'UPDATE') OR has_table_privilege($1, c.oid, 'DELETE'))`,
        [role],
      );
      expect(
        tables.rows.map((r) => r.name),
        `${role} tables`,
      ).toEqual([]);

      const functions = await owner.query<{ name: string }>(
        `SELECT p.proname AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND has_function_privilege($1, p.oid, 'EXECUTE')`,
        [role],
      );
      expect(
        functions.rows.map((r) => r.name),
        `${role} functions`,
      ).toEqual([]);
    }
  });

  it('do not get access to objects created later', async () => {
    await owner.query(
      'CREATE TABLE later_table (id int); CREATE FUNCTION later_fn() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$',
    );
    try {
      const r = await owner.query(
        `SELECT has_table_privilege('anon', 'later_table', 'SELECT') AS t,
                has_function_privilege('anon', 'later_fn()', 'EXECUTE') AS f`,
      );
      expect(r.rows[0]).toEqual({ t: false, f: false });
    } finally {
      await owner.query('DROP TABLE later_table; DROP FUNCTION later_fn()');
    }
  });

  it('cannot change the migration log', async () => {
    const r = await owner.query(`SELECT has_table_privilege('anon', 'schema_migrations', 'INSERT') AS ok`);
    expect(r.rows[0].ok).toBe(false);
  });
});

describe('row quotas', () => {
  it('stop a user at the limit with 422 quota_exceeded, without affecting others', async () => {
    const userId = await createUser(t.db);
    // Fill up to the limit (200 availability rules) directly, then ask the API for one more.
    await withUserTransaction(t.db, userId, (c) =>
      c.query(
        `INSERT INTO availability_rule (user_id, kind, weekdays, start_time, end_time)
         SELECT $1, 'work_window', 1, '09:00', '10:00' FROM generate_series(1, 200)`,
        [userId],
      ),
    );
    const count = await owner.query('SELECT count(*)::int AS n FROM availability_rule WHERE user_id = $1', [
      userId,
    ]);
    expect(count.rows[0].n).toBe(200);

    const blocked = await withUserTransaction(t.db, userId, (c) =>
      c.query(
        `INSERT INTO availability_rule (user_id, kind, weekdays, start_time, end_time)
         VALUES ($1, 'work_window', 1, '11:00', '12:00')`,
        [userId],
      ),
    ).catch((err: { code?: string }) => err.code);
    expect(blocked).toBe('GFQ01');

    const other = await signedInClient(t);
    expect((await createGoal(other)).id).toBeTruthy();
  });

  it('returns quota_exceeded from the API', async () => {
    const client = await signedInClient(t);
    const id = (await client.get('/v1/me')).json().id;
    await owner.query(
      `INSERT INTO goal (user_id, title, goal_type, progress_method)
       SELECT $1, 'G' || i, 'project', 'task' FROM generate_series(1, 1000) AS i`,
      [id],
    );
    const res = await client.post('/v1/goals', {
      title: 'One more',
      goal_type: 'project',
      progress_method: 'task',
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('quota_exceeded');
  });
});
