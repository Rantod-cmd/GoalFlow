import pg from 'pg';
import { runMigrations } from '../src/migrate.ts';
import { testEnv } from './env.ts';

// Recreates the test database schema from scratch and applies all migrations.
export default async function setup() {
  const { migrationUrl } = testEnv();

  const client = new pg.Client({ connectionString: migrationUrl });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
    // Like a Supabase project: its Data API roles get every new object in public by default.
    // Migration 0012 must take that away again (checked in test/security.test.ts).
    for (const role of ['anon', 'authenticated']) {
      await client.query(
        `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} NOLOGIN; END IF; END $$`,
      );
      await client.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
      await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO ${role}`);
      await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO ${role}`);
      await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO ${role}`);
    }
  } finally {
    await client.end();
  }

  await runMigrations(migrationUrl, () => {});
}
