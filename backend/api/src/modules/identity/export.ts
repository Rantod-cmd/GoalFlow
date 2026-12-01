import type { DbClient } from '../../platform/db.ts';

// Exports every row the user owns. The table list comes from the database (every table with a
// user_id column), so a new table is included without changing this code. Row-level security
// also limits each query to the user.
export async function exportUserData(c: DbClient, userId: string) {
  const tables = await c.query<{ table_name: string }>(
    `SELECT DISTINCT table_name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'user_id'
     ORDER BY table_name`,
  );
  const account = await c.query(
    'SELECT id, status, locale, created_at, deletion_requested_at FROM app_user WHERE id = $1',
    [userId],
  );

  const data: Record<string, unknown[]> = {};
  for (const { table_name: table } of tables.rows) {
    // The name comes from the catalog, not from the request; it is still quoted.
    const quoted = `"${table.replace(/"/g, '""')}"`;
    const rows = await c.query(`SELECT * FROM ${quoted} WHERE user_id = $1`, [userId]);
    data[table] = rows.rows;
  }

  return {
    format: 'goalflow-export',
    version: 1,
    exported_at: new Date().toISOString(),
    account: account.rows[0] ?? null,
    data,
  };
}
