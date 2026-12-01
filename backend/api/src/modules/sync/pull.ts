import type { DbClient } from '../../platform/db.ts';

// Tables a mobile device keeps offline (Standard set, ADR 0007). Availability stays online-only.
const SYNCED_TABLES = [
  'goal',
  'milestone',
  'task',
  'task_dependency',
  'progress_entry',
  'time_log',
  'user_profile',
] as const;

export type Change =
  | { seq: number; entity: string; row: Record<string, unknown> }
  | { seq: number; entity: string; deleted: true; key: Record<string, unknown> };

// Returns changes after `cursor` in change_seq order. Soft-deleted rows arrive with deleted_at set;
// hard-deleted rows arrive as { deleted: true, key }.
export async function pullChanges(c: DbClient, userId: string, cursor: number, limit: number) {
  const changes: Change[] = [];

  for (const table of SYNCED_TABLES) {
    const result = await c.query<{ seq: number; row: Record<string, unknown> }>(
      `SELECT change_seq AS seq, to_jsonb(t) - 'user_id' - 'change_seq' AS row
       FROM ${table} t WHERE user_id = $1 AND change_seq > $2
       ORDER BY change_seq LIMIT $3`,
      [userId, cursor, limit + 1],
    );
    for (const r of result.rows) changes.push({ seq: r.seq, entity: table, row: r.row });
  }

  const tombstones = await c.query<{ seq: number; entity: string; key: Record<string, unknown> }>(
    `SELECT change_seq AS seq, entity, entity_key AS key FROM sync_tombstone
     WHERE user_id = $1 AND change_seq > $2 ORDER BY change_seq LIMIT $3`,
    [userId, cursor, limit + 1],
  );
  for (const t of tombstones.rows) changes.push({ seq: t.seq, entity: t.entity, deleted: true, key: t.key });

  // Each table returned up to limit + 1 changes, so the first `limit` of the merged list are exact,
  // and anything beyond them means there is more to pull.
  changes.sort((a, b) => a.seq - b.seq);
  const page = changes.slice(0, limit);
  const hasMore = changes.length > limit;
  const last = page[page.length - 1];

  return { changes: page, next_cursor: last ? last.seq : cursor, has_more: hasMore };
}
