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
  } finally {
    await client.end();
  }

  await runMigrations(migrationUrl, () => {});
}
