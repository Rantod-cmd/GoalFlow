import type { DbClient } from '../../platform/db.ts';
import { DEFAULT_PAGE_SIZE, updateSet, type Cursor } from '../../platform/http.ts';

export type TaskRow = {
  id: string;
  goal_id: string | null;
  milestone_id: string | null;
  parent_task_id: string | null;
  title: string;
  description: string | null;
  category: string | null;
  status: string;
  priority: number;
  estimated_minutes: number | null;
  splittable: boolean;
  min_chunk_minutes: number | null;
  earliest_start_at: Date | null;
  due_at: Date | null;
  origin: string;
  completed_at: Date | null;
  ai_result_id: string | null;
  depends_on: string[];
  version: number;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
};

export type TaskValues = {
  goal_id?: string | null;
  milestone_id?: string | null;
  parent_task_id?: string | null;
  title?: string;
  description?: string | null;
  category?: string | null;
  status?: string;
  priority?: number;
  estimated_minutes?: number | null;
  splittable?: boolean;
  min_chunk_minutes?: number | null;
  earliest_start_at?: string | null;
  due_at?: string | null;
  completed_at?: Date | null;
  origin?: 'user' | 'ai_accepted';
  ai_result_id?: string | null;
};

const COLUMNS = `t.id, t.goal_id, t.milestone_id, t.parent_task_id, t.title, t.description, t.category, t.status,
  t.priority, t.estimated_minutes, t.splittable, t.min_chunk_minutes, t.earliest_start_at, t.due_at, t.origin,
  t.completed_at, t.ai_result_id, t.version, t.created_at, t.updated_at, t.deleted_at,
  COALESCE((SELECT array_agg(d.depends_on_task_id ORDER BY d.depends_on_task_id)
            FROM task_dependency d JOIN task p ON p.id = d.depends_on_task_id
            WHERE d.task_id = t.id AND p.deleted_at IS NULL), '{}') AS depends_on`;

export async function listTasks(
  c: DbClient,
  userId: string,
  opts: {
    goalId?: string;
    status?: string;
    dueBefore?: string;
    includeDeleted: boolean;
    limit?: number;
    cursor: Cursor | null;
  },
): Promise<TaskRow[]> {
  const params: unknown[] = [userId];
  const where = ['t.user_id = $1'];

  if (!opts.includeDeleted) where.push('t.deleted_at IS NULL');
  if (opts.goalId) {
    params.push(opts.goalId);
    where.push(`t.goal_id = $${params.length}`);
  }
  if (opts.status) {
    params.push(opts.status);
    where.push(`t.status = $${params.length}`);
  }
  if (opts.dueBefore) {
    params.push(opts.dueBefore);
    where.push(`t.due_at < $${params.length}`);
  }
  if (opts.cursor) {
    params.push(opts.cursor.createdAt, opts.cursor.id);
    where.push(`(t.created_at, t.id) > ($${params.length - 1}, $${params.length})`);
  }
  params.push(opts.limit ?? DEFAULT_PAGE_SIZE);

  const result = await c.query<TaskRow>(
    `SELECT ${COLUMNS} FROM task t WHERE ${where.join(' AND ')}
     ORDER BY t.created_at, t.id LIMIT $${params.length}`,
    params,
  );
  return result.rows;
}

export async function findTask(
  c: DbClient,
  userId: string,
  id: string,
  opts: { includeDeleted?: boolean; forUpdate?: boolean } = {},
): Promise<TaskRow | undefined> {
  const deleted = opts.includeDeleted ? '' : 'AND t.deleted_at IS NULL';
  const lock = opts.forUpdate ? 'FOR UPDATE OF t' : '';
  const result = await c.query<TaskRow>(
    `SELECT ${COLUMNS} FROM task t WHERE t.user_id = $1 AND t.id = $2 ${deleted} ${lock}`,
    [userId, id],
  );
  return result.rows[0];
}

export async function countSubtasks(c: DbClient, userId: string, taskId: string): Promise<number> {
  const result = await c.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM task WHERE user_id = $1 AND parent_task_id = $2 AND deleted_at IS NULL',
    [userId, taskId],
  );
  return result.rows[0]?.count ?? 0;
}

export async function insertTask(
  c: DbClient,
  userId: string,
  id: string | null,
  values: TaskValues & { title: string },
): Promise<string | undefined> {
  const result = await c.query<{ id: string }>(
    `INSERT INTO task (id, user_id, goal_id, milestone_id, parent_task_id, title, description, category, status,
       priority, estimated_minutes, splittable, min_chunk_minutes, earliest_start_at, due_at, completed_at, origin, ai_result_id)
     VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, COALESCE($9, 'todo'),
       COALESCE($10, 3), $11, COALESCE($12, true), $13, $14, $15, $16, COALESCE($17, 'user'), $18)
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [
      id,
      userId,
      values.goal_id ?? null,
      values.milestone_id ?? null,
      values.parent_task_id ?? null,
      values.title,
      values.description ?? null,
      values.category ?? null,
      values.status ?? null,
      values.priority ?? null,
      values.estimated_minutes ?? null,
      values.splittable ?? null,
      values.min_chunk_minutes ?? null,
      values.earliest_start_at ?? null,
      values.due_at ?? null,
      values.completed_at ?? null,
      values.origin ?? null,
      values.ai_result_id ?? null,
    ],
  );
  return result.rows[0]?.id;
}

export async function updateTask(
  c: DbClient,
  userId: string,
  id: string,
  expectedVersion: number,
  changes: TaskValues,
): Promise<boolean> {
  const set = updateSet(changes, 4);
  const result = await c.query(
    `UPDATE task SET ${set.sql}${set.sql ? ', ' : ''}version = version + 1
     WHERE user_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL`,
    [userId, id, expectedVersion, ...set.values],
  );
  return result.rowCount === 1;
}

// Keeps subtasks in the same goal and milestone as their parent after the parent moves.
export async function moveSubtasksWithParent(c: DbClient, userId: string, parent: TaskRow) {
  await c.query(
    `UPDATE task SET goal_id = $3, milestone_id = $4, version = version + 1
     WHERE user_id = $1 AND parent_task_id = $2
       AND (goal_id IS DISTINCT FROM $3 OR milestone_id IS DISTINCT FROM $4)`,
    [userId, parent.id, parent.goal_id, parent.milestone_id],
  );
}

// Soft-deletes a task and its subtasks with one shared timestamp (see softDeleteGoal).
export async function softDeleteTask(c: DbClient, userId: string, id: string): Promise<boolean> {
  const result = await c.query(
    `UPDATE task SET deleted_at = now(), version = version + 1
     WHERE user_id = $1 AND (id = $2 OR parent_task_id = $2) AND deleted_at IS NULL`,
    [userId, id],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function restoreTask(c: DbClient, userId: string, task: TaskRow) {
  await c.query(
    `UPDATE task SET deleted_at = NULL, version = version + 1
     WHERE user_id = $1 AND (id = $2 OR parent_task_id = $2) AND deleted_at = $3`,
    [userId, task.id, task.deleted_at],
  );
}

export async function listDependencyEdges(c: DbClient, userId: string) {
  const result = await c.query<{ taskId: string; dependsOnId: string }>(
    'SELECT task_id AS "taskId", depends_on_task_id AS "dependsOnId" FROM task_dependency WHERE user_id = $1',
    [userId],
  );
  return result.rows;
}

// Of the given ids, which tasks exist and which of those are deleted.
export async function findTaskStates(c: DbClient, userId: string, ids: string[]) {
  const result = await c.query<{ id: string; deleted: boolean }>(
    'SELECT id, deleted_at IS NOT NULL AS deleted FROM task WHERE user_id = $1 AND id = ANY($2::uuid[])',
    [userId, ids],
  );
  return result.rows;
}

// Links to deleted tasks are kept, so restoring a deleted prerequisite brings its link back.
export async function replaceDependencies(c: DbClient, userId: string, taskId: string, dependsOn: string[]) {
  await c.query(
    `DELETE FROM task_dependency d USING task p
     WHERE d.user_id = $1 AND d.task_id = $2 AND p.id = d.depends_on_task_id AND p.deleted_at IS NULL`,
    [userId, taskId],
  );
  for (const dependsOnId of dependsOn) {
    await c.query('INSERT INTO task_dependency (user_id, task_id, depends_on_task_id) VALUES ($1, $2, $3)', [
      userId,
      taskId,
      dependsOnId,
    ]);
  }
}
