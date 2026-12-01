import type { MilestoneCreate, MilestoneUpdate } from '@goalflow/schemas';
import type { DbClient } from '../../platform/db.ts';
import { updateSet } from '../../platform/http.ts';

export type MilestoneRow = {
  id: string;
  goal_id: string;
  title: string;
  description: string | null;
  target_date: string | null;
  status: string;
  sort_order: number;
  completed_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
};

const COLUMNS = `id, goal_id, title, description, target_date, status, sort_order, completed_at,
  version, created_at, updated_at, deleted_at`;

export async function listMilestones(c: DbClient, userId: string, goalId: string): Promise<MilestoneRow[]> {
  const result = await c.query<MilestoneRow>(
    `SELECT ${COLUMNS} FROM milestone
     WHERE user_id = $1 AND goal_id = $2 AND deleted_at IS NULL
     ORDER BY sort_order, created_at, id`,
    [userId, goalId],
  );
  return result.rows;
}

export async function findMilestone(
  c: DbClient,
  userId: string,
  id: string,
  opts: { forUpdate?: boolean } = {},
): Promise<MilestoneRow | undefined> {
  const lock = opts.forUpdate ? 'FOR UPDATE' : '';
  const result = await c.query<MilestoneRow>(
    `SELECT ${COLUMNS} FROM milestone WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL ${lock}`,
    [userId, id],
  );
  return result.rows[0];
}

export async function insertMilestone(
  c: DbClient,
  userId: string,
  goalId: string,
  input: MilestoneCreate,
  completedAt: Date | null,
): Promise<MilestoneRow | undefined> {
  const result = await c.query<MilestoneRow>(
    `INSERT INTO milestone (id, user_id, goal_id, title, description, target_date, status, sort_order, completed_at)
     VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, COALESCE($7, 'open'), COALESCE($8, 0), $9)
     ON CONFLICT (id) DO NOTHING
     RETURNING ${COLUMNS}`,
    [
      input.id ?? null,
      userId,
      goalId,
      input.title,
      input.description ?? null,
      input.target_date ?? null,
      input.status ?? null,
      input.sort_order ?? null,
      completedAt,
    ],
  );
  return result.rows[0];
}

export async function updateMilestone(
  c: DbClient,
  userId: string,
  id: string,
  expectedVersion: number,
  changes: MilestoneUpdate & { completed_at?: Date | null },
): Promise<MilestoneRow | undefined> {
  const set = updateSet(changes, 4);
  const result = await c.query<MilestoneRow>(
    `UPDATE milestone SET ${set.sql}${set.sql ? ', ' : ''}version = version + 1
     WHERE user_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
     RETURNING ${COLUMNS}`,
    [userId, id, expectedVersion, ...set.values],
  );
  return result.rows[0];
}

// Soft-deletes a milestone. Its tasks stay under the goal and simply lose the milestone link.
export async function softDeleteMilestone(
  c: DbClient,
  userId: string,
  id: string,
): Promise<MilestoneRow | undefined> {
  const result = await c.query<MilestoneRow>(
    `UPDATE milestone SET deleted_at = now(), version = version + 1
     WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING ${COLUMNS}`,
    [userId, id],
  );
  if (!result.rows[0]) return undefined;

  await c.query(
    `UPDATE task SET milestone_id = NULL, version = version + 1
     WHERE user_id = $1 AND milestone_id = $2`,
    [userId, id],
  );
  return result.rows[0];
}
