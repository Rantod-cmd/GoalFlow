import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testEnv } from './env.ts';

const NOT_USER_OWNED = ['schema_migrations'];

let owner: pg.Client;

beforeAll(async () => {
  owner = new pg.Client({ connectionString: testEnv().migrationUrl });
  await owner.connect();
});

afterAll(async () => {
  await owner.end();
});

describe('database security setup', () => {
  // Guards against a future migration adding a table without RLS.
  it('every user-owned table has row-level security enabled and forced', async () => {
    const result = await owner.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
    `);

    const tables = result.rows.filter((r) => !NOT_USER_OWNED.includes(r.relname));
    expect(tables.length).toBeGreaterThan(0);

    const unprotected = tables
      .filter((r) => !r.relrowsecurity || !r.relforcerowsecurity)
      .map((r) => r.relname);
    expect(unprotected).toEqual([]);
  });

  it('the API role is not a superuser and cannot bypass RLS', async () => {
    const apiUser = new URL(testEnv().apiUrl).username;
    const result = await owner.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1',
      [apiUser],
    );
    expect(result.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('the API role cannot read the migrations table', async () => {
    const api = new pg.Client({ connectionString: testEnv().apiUrl });
    await api.connect();
    try {
      await expect(api.query('SELECT * FROM schema_migrations')).rejects.toThrow(/permission denied/);
    } finally {
      await api.end();
    }
  });
});
