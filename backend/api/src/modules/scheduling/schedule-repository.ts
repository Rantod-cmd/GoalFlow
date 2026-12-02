import type { DbClient } from '../../platform/db.ts';

export type PlanRow = {
  id: string;
  range_start: string;
  range_end: string;
  range_start_at: Date;
  range_end_at: Date;
  status: string;
  mode: string;
  origin: string;
  input_fingerprint: string;
  scheduler_version: string;
  explanation: unknown;
  created_at: Date;
  decided_at: Date | null;
};

export type ItemRow = {
  id: string;
  plan_id: string;
  task_id: string | null;
  task_title: string | null;
  task_status: string | null;
  task_deleted: boolean;
  goal_id: string | null;
  goal_type: string | null;
  kind: 'work' | 'break';
  start_at: Date;
  end_at: Date;
  locked: boolean;
  over_limit: boolean;
  version: number;
};

export type IssueRow = {
  task_id: string | null;
  task_title?: string | null;
  code: string;
  detail: Record<string, unknown>;
};

const PLAN_COLUMNS = `id, range_start, range_end, range_start_at, range_end_at, status, mode, origin,
  input_fingerprint, scheduler_version, explanation, created_at, decided_at`;

// Task status and goal type come along so the apps can show a goal icon and real completion.
const ITEM_COLUMNS = `si.id, si.plan_id, si.task_id, t.title AS task_title, t.status AS task_status,
  COALESCE(t.deleted_at IS NOT NULL, false) AS task_deleted, t.goal_id,
  (SELECT g.goal_type FROM goal g WHERE g.id = t.goal_id AND g.user_id = si.user_id) AS goal_type,
  si.kind, si.start_at, si.end_at, si.locked, si.over_limit, si.version`;

// Items currently in effect between two instants. When accepted plans overlap, each moment
// belongs to the most recently accepted plan that covers it.
export async function listEffectiveItems(
  c: DbClient,
  userId: string,
  from: Date,
  to: Date,
): Promise<ItemRow[]> {
  const result = await c.query<ItemRow>(
    `SELECT ${ITEM_COLUMNS}
     FROM schedule_item si
     JOIN schedule_plan p ON p.id = si.plan_id AND p.user_id = si.user_id
     LEFT JOIN task t ON t.id = si.task_id AND t.user_id = si.user_id
     WHERE si.user_id = $1 AND p.status IN ('accepted', 'superseded')
       AND si.start_at < $3 AND si.end_at > $2
       AND NOT EXISTS (
         SELECT 1 FROM schedule_plan newer
         WHERE newer.user_id = $1 AND newer.status IN ('accepted', 'superseded')
           AND newer.decided_at > p.decided_at
           AND newer.range_start_at <= si.start_at AND newer.range_end_at > si.start_at)
     ORDER BY si.start_at, si.id`,
    [userId, from, to],
  );
  return result.rows;
}

// Items to show the user: blocks of deleted tasks are left out.
export function visibleItems(items: ItemRow[]): ItemRow[] {
  return items.filter((item) => !item.task_deleted);
}

// The next work block that has not ended, for a task that is still open.
export function nextWorkItem(items: ItemRow[], now: number): ItemRow | null {
  return (
    items.find(
      (item) =>
        item.kind === 'work' &&
        item.end_at.getTime() > now &&
        !item.task_deleted &&
        (item.task_status === 'todo' || item.task_status === 'in_progress'),
    ) ?? null
  );
}

export async function findPlan(
  c: DbClient,
  userId: string,
  id: string,
  forUpdate = false,
): Promise<PlanRow | undefined> {
  const result = await c.query<PlanRow>(
    `SELECT ${PLAN_COLUMNS} FROM schedule_plan WHERE user_id = $1 AND id = $2 ${forUpdate ? 'FOR UPDATE' : ''}`,
    [userId, id],
  );
  return result.rows[0];
}

export async function listPlanItems(c: DbClient, userId: string, planId: string): Promise<ItemRow[]> {
  const result = await c.query<ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM schedule_item si
     LEFT JOIN task t ON t.id = si.task_id AND t.user_id = si.user_id
     WHERE si.user_id = $1 AND si.plan_id = $2 ORDER BY si.start_at, si.id`,
    [userId, planId],
  );
  return result.rows;
}

export async function listPlanIssues(c: DbClient, userId: string, planId: string): Promise<IssueRow[]> {
  const result = await c.query<IssueRow>(
    `SELECT i.task_id, t.title AS task_title, i.code, i.detail
     FROM schedule_issue i LEFT JOIN task t ON t.id = i.task_id AND t.user_id = i.user_id
     WHERE i.user_id = $1 AND i.plan_id = $2 ORDER BY i.code, i.task_id`,
    [userId, planId],
  );
  return result.rows;
}

export type NewPlan = {
  range_start: string;
  range_end: string;
  range_start_at: Date;
  range_end_at: Date;
  mode: string;
  origin: string;
  input_fingerprint: string;
  scheduler_version: string;
  explanation: unknown;
};

export async function insertPlan(c: DbClient, userId: string, plan: NewPlan): Promise<PlanRow> {
  const result = await c.query<PlanRow>(
    `INSERT INTO schedule_plan (user_id, range_start, range_end, range_start_at, range_end_at, status, mode, origin,
       input_fingerprint, scheduler_version, explanation)
     VALUES ($1, $2, $3, $4, $5, 'proposed', $6, $7, $8, $9, $10)
     RETURNING ${PLAN_COLUMNS}`,
    [
      userId,
      plan.range_start,
      plan.range_end,
      plan.range_start_at,
      plan.range_end_at,
      plan.mode,
      plan.origin,
      plan.input_fingerprint,
      plan.scheduler_version,
      JSON.stringify(plan.explanation),
    ],
  );
  return result.rows[0] as PlanRow;
}

export type NewItem = {
  taskId: string | null;
  kind: 'work' | 'break';
  start: number;
  end: number;
  locked: boolean;
};

export async function insertItems(c: DbClient, userId: string, planId: string, items: NewItem[]) {
  for (const item of items) {
    await c.query(
      `INSERT INTO schedule_item (user_id, plan_id, task_id, kind, start_at, end_at, locked)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [userId, planId, item.taskId, item.kind, new Date(item.start), new Date(item.end), item.locked],
    );
  }
}

export async function insertIssues(c: DbClient, userId: string, planId: string, issues: IssueRow[]) {
  for (const issue of issues) {
    await c.query(
      'INSERT INTO schedule_issue (user_id, plan_id, task_id, code, detail) VALUES ($1, $2, $3, $4, $5)',
      [userId, planId, issue.task_id, issue.code, JSON.stringify(issue.detail)],
    );
  }
}

export async function setPlanStatus(
  c: DbClient,
  userId: string,
  id: string,
  status: string,
): Promise<PlanRow> {
  const result = await c.query<PlanRow>(
    `UPDATE schedule_plan SET status = $3, decided_at = now() WHERE user_id = $1 AND id = $2 RETURNING ${PLAN_COLUMNS}`,
    [userId, id, status],
  );
  return result.rows[0] as PlanRow;
}

// An undone plan keeps its decided_at (when it was applied) as history but no longer takes effect.
export async function markPlanUndone(c: DbClient, userId: string, id: string) {
  await c.query("UPDATE schedule_plan SET status = 'undone' WHERE user_id = $1 AND id = $2", [userId, id]);
}

// Older accepted plans that overlap a newly accepted one are marked superseded (kept as history).
export async function supersedeOverlapping(c: DbClient, userId: string, plan: PlanRow) {
  await c.query(
    `UPDATE schedule_plan SET status = 'superseded'
     WHERE user_id = $1 AND id <> $2 AND status = 'accepted'
       AND range_start_at < $4 AND range_end_at > $3`,
    [userId, plan.id, plan.range_start_at, plan.range_end_at],
  );
}

export type EditableItem = ItemRow & {
  plan_status: string;
  plan_range_start_at: Date;
  plan_range_end_at: Date;
  plan_decided_at: Date;
};

export async function findItem(c: DbClient, userId: string, id: string): Promise<EditableItem | undefined> {
  const result = await c.query<EditableItem>(
    `SELECT ${ITEM_COLUMNS}, p.status AS plan_status, p.range_start_at AS plan_range_start_at,
       p.range_end_at AS plan_range_end_at, p.decided_at AS plan_decided_at
     FROM schedule_item si
     JOIN schedule_plan p ON p.id = si.plan_id AND p.user_id = si.user_id
     LEFT JOIN task t ON t.id = si.task_id AND t.user_id = si.user_id
     WHERE si.user_id = $1 AND si.id = $2
     FOR UPDATE OF si`,
    [userId, id],
  );
  return result.rows[0];
}

export async function updateItem(
  c: DbClient,
  userId: string,
  id: string,
  values: { start_at: Date; end_at: Date; locked: boolean; over_limit: boolean },
) {
  await c.query(
    `UPDATE schedule_item SET start_at = $3, end_at = $4, locked = $5, over_limit = $6, version = version + 1
     WHERE user_id = $1 AND id = $2`,
    [userId, id, values.start_at, values.end_at, values.locked, values.over_limit],
  );
}

// True if a plan accepted after `acceptedAt` covers the instant, which would hide an item placed there.
export async function newerPlanCovers(
  c: DbClient,
  userId: string,
  acceptedAt: Date,
  at: Date,
): Promise<boolean> {
  const result = await c.query(
    `SELECT 1 FROM schedule_plan
     WHERE user_id = $1 AND status IN ('accepted', 'superseded') AND decided_at > $2
       AND range_start_at <= $3 AND range_end_at > $3
     LIMIT 1`,
    [userId, acceptedAt, at],
  );
  return (result.rowCount ?? 0) > 0;
}
