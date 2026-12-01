// Test database URLs. Defaults match docker-compose.yml so `pnpm test` works with no .env.
export function testEnv() {
  return {
    apiUrl:
      process.env.TEST_DATABASE_URL ??
      'postgres://goalflow_api:goalflow_api_dev@127.0.0.1:5432/goalflow_test',
    migrationUrl:
      process.env.TEST_MIGRATION_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5432/goalflow_test',
  };
}
