import type { GoalCreate, GoalUpdate } from '@goalflow/schemas';
import type { DbClient } from '../../platform/db.ts';
import { DEFAULT_PAGE_SIZE, updateSet, type Cursor } from '../../platform/http.ts';

export type GoalRow = {
  id: string;
  title: string;
  description: string | null;
  goal_type: string;
  status: string;
  priority: number;
  start_date: string | null;
  target_date: string | null;
  progress_method: string;
  progress_target: number | null;
  frequency_period: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
};

const COLUMNS = `id, title, description, goal_type, status, priority, start_date, target_date,
  progress_method, progress_target, frequency_period, version, created_at, updated_at, deleted_at`;

export async function listGoals(
  c: DbClient,
  userId: string,
  opts: { status?: string; includeDeleted: boolean; limit?: number; cursor: Cursor | null },
): Promise<GoalRow[]> {
  const params: unknown[] = [userId];
  const where = ['user_id = $1'];

  if (!opts.includeDeleted) where.push('deleted_at IS NULL');
  if (opts.status) {
    params.push(opts.status);
    where.push(`status = $${params.length}`);
  }
  if (opts.cursor) {
    params.push(opts.cursor.createdAt, opts.cursor.id);
    where.push(`(created_at, id) > ($${params.length - 1}, $${params.length})`);
  }
  params.push(opts.limit ?? DEFAULT_PAGE_SIZE);

  const result = await c.query<GoalRow>(
    `SELECT ${COLUMNS} FROM goal WHERE ${where.join(' AND ')} ORDER BY created_at, id LIMIT $${params.length}`,
    params,
  );
  return result.rows;
}

export async function findGoal(
  c: DbClient,
  userId: string,
  id: string,
  opts: { includeDeleted?: boolean; forUpdate?: boolean } = {},
): Promise<GoalRow | undefined> {
  const deleted = opts.includeDeleted ? '' : 'AND deleted_at IS NULL';
  const lock = opts.forUpdate ? 'FOR UPDATE' : '';
  const result = await c.query<GoalRow>(
    `SELECT ${COLUMNS} FROM goal WHERE user_id = $1 AND id = $2 ${deleted} ${lock}`,
    [userId, id],
  );
  return result.rows[0];
}

// Inserts a goal. Returns undefined if the id already exists (the caller decides what that means).
export async function insertGoal(
  c: DbClient,
  userId: string,
  input: GoalCreate,
): Promise<GoalRow | undefined> {
  const result = await c.query<GoalRow>(
    `INSERT INTO goal (id, user_id, title, description, goal_type, status, priority, start_date, target_date,
       progress_method, progress_target, frequency_period)
     VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, COALESCE($6, 'active'), COALESCE($7, 3), $8, $9,
       $10, $11, $12)
     ON CONFLICT (id) DO NOTHING
     RETURNING ${COLUMNS}`,
    [
      input.id ?? null,
      userId,
      input.title,
      input.description ?? null,
      input.goal_type,
      input.status ?? null,
      input.priority ?? null,
      input.start_date ?? null,
      input.target_date ?? null,
      input.progress_method,
      input.progress_target ?? null,
      input.frequency_period ?? null,
    ],
  );
  return result.rows[0];
}

// Applies changes only if the stored version still matches. Returns undefined on a version mismatch.
export async function updateGoal(
  c: DbClient,
  userId: string,
  id: string,
  expectedVersion: number,
  changes: GoalUpdate,
): Promise<GoalRow | undefined> {
  const set = updateSet(changes, 4);
  const result = await c.query<GoalRow>(
    `UPDATE goal SET ${set.sql}${set.sql ? ', ' : ''}version = version + 1
     WHERE user_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
     RETURNING ${COLUMNS}`,
    [userId, id, expectedVersion, ...set.values],
  );
  return result.rows[0];
}

// Soft-deletes a goal with its milestones and tasks. They share one timestamp (now() is fixed per
// transaction), which lets restore bring back exactly the items removed together.
export async function softDeleteGoal(c: DbClient, userId: string, id: string): Promise<GoalRow | undefined> {
  const result = await c.query<GoalRow>(
    `UPDATE goal SET deleted_at = now(), version = version + 1
     WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING ${COLUMNS}`,
    [userId, id],
  );
  if (!result.rows[0]) return undefined;

  await c.query(
    `UPDATE milestone SET deleted_at = now(), version = version + 1
     WHERE user_id = $1 AND goal_id = $2 AND deleted_at IS NULL`,
    [userId, id],
  );
  await c.query(
    `UPDATE task SET deleted_at = now(), version = version + 1
     WHERE user_id = $1 AND goal_id = $2 AND deleted_at IS NULL`,
    [userId, id],
  );
  return result.rows[0];
}

export async function restoreGoal(c: DbClient, userId: string, goal: GoalRow): Promise<GoalRow> {
  await c.query(
    `UPDATE milestone SET deleted_at = NULL, version = version + 1
     WHERE user_id = $1 AND goal_id = $2 AND deleted_at = $3`,
    [userId, goal.id, goal.deleted_at],
  );
  await c.query(
    `UPDATE task SET deleted_at = NULL, version = version + 1
     WHERE user_id = $1 AND goal_id = $2 AND deleted_at = $3`,
    [userId, goal.id, goal.deleted_at],
  );
  const result = await c.query<GoalRow>(
    `UPDATE goal SET deleted_at = NULL, version = version + 1
     WHERE user_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
    [userId, goal.id],
  );
  return result.rows[0] as GoalRow;
}
