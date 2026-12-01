import { addDays, localDateOf } from '@goalflow/scheduler';
import type { DbClient } from '../../platform/db.ts';
import { AppError, conflict, notFound } from '../../platform/errors.ts';
import type { Cursor } from '../../platform/http.ts';
import * as repo from '../scheduling/schedule-repository.ts';
import { applyPlan, computePlan, diffPlans, savePlan } from '../scheduling/schedule-service.ts';

export type Permission = {
  auto_reschedule_enabled: boolean;
  horizon_days: number;
  granted_at: Date | null;
  version: number;
};

// Automatic rescheduling is off until the user turns it on (Q10).
const DEFAULT_PERMISSION: Permission = {
  auto_reschedule_enabled: false,
  horizon_days: 7,
  granted_at: null,
  version: 0,
};

const PERMISSION_COLUMNS = 'auto_reschedule_enabled, horizon_days, granted_at, version';

export async function getPermission(c: DbClient, userId: string): Promise<Permission> {
  const result = await c.query<Permission>(
    `SELECT ${PERMISSION_COLUMNS} FROM automation_permission WHERE user_id = $1`,
    [userId],
  );
  return result.rows[0] ?? DEFAULT_PERMISSION;
}

type AuditInput = {
  actor: 'user' | 'auto_reschedule';
  entityType: string;
  entityId: string;
  action: string;
  before: unknown;
  after: unknown;
  reasonCode?: string;
  undoOf?: string;
};

async function writeAudit(c: DbClient, userId: string, entry: AuditInput) {
  const result = await c.query<{ id: string }>(
    `INSERT INTO change_audit (user_id, actor, entity_type, entity_id, action, before, after, reason_code, undo_of)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      userId,
      entry.actor,
      entry.entityType,
      entry.entityId,
      entry.action,
      JSON.stringify(entry.before),
      JSON.stringify(entry.after),
      entry.reasonCode ?? null,
      entry.undoOf ?? null,
    ],
  );
  return result.rows[0]?.id as string;
}

// Sets the permission. Every change is recorded in the audit trail.
export async function setPermission(
  c: DbClient,
  userId: string,
  input: { auto_reschedule_enabled: boolean; horizon_days?: number | undefined },
) {
  const before = await getPermission(c, userId);
  const result = await c.query<Permission>(
    `INSERT INTO automation_permission (user_id, auto_reschedule_enabled, horizon_days, granted_at)
     VALUES ($1, $2::boolean, COALESCE($3::int, 7), CASE WHEN $2::boolean THEN now() END)
     ON CONFLICT (user_id) DO UPDATE SET
       auto_reschedule_enabled = EXCLUDED.auto_reschedule_enabled,
       horizon_days = COALESCE($3::int, automation_permission.horizon_days),
       granted_at = CASE WHEN NOT EXCLUDED.auto_reschedule_enabled THEN NULL
                         ELSE COALESCE(automation_permission.granted_at, now()) END,
       version = automation_permission.version + 1,
       updated_at = now()
     RETURNING ${PERMISSION_COLUMNS}`,
    [userId, input.auto_reschedule_enabled, input.horizon_days ?? null],
  );
  const after = result.rows[0] as Permission;
  await writeAudit(c, userId, {
    actor: 'user',
    entityType: 'automation_permission',
    entityId: userId,
    action: 'update',
    before,
    after,
  });
  return after;
}

const summary = (items: { task_id: string | null; start_at: Date; end_at: Date }[]) =>
  items.map((i) => ({ task_id: i.task_id, start_at: i.start_at, end_at: i.end_at }));

// Reschedules the next horizon_days automatically, only if the user allowed it. Uses the same
// scheduler and hard rules as a manual reschedule: locked items stay, kept items stay, no extra
// hours, nothing in the past, tasks and deadlines are never changed. The change is applied at once
// and recorded in the audit trail so the user can review and undo it.
export async function autoReschedule(c: DbClient, userId: string) {
  const permission = await getPermission(c, userId);
  if (!permission.auto_reschedule_enabled) return { applied: false, reason: 'not_authorized' };

  const profile = await c.query<{ timezone: string }>(
    'SELECT timezone FROM user_profile WHERE user_id = $1',
    [userId],
  );
  const tz = profile.rows[0]?.timezone;
  if (!tz) {
    throw new AppError(422, 'profile_not_configured', 'Profile not configured', 'Set up the profile first.');
  }

  const now = Date.now();
  const today = localDateOf(tz, now);
  const range = { start: today, end: addDays(today, permission.horizon_days - 1) };
  const computed = await computePlan(c, userId, range, 'reschedule', now);

  // The user undid an automatic change made from exactly this data: do not redo it.
  const undone = await c.query(
    `SELECT 1 FROM schedule_plan WHERE user_id = $1 AND origin = 'auto_reschedule' AND status = 'undone'
       AND input_fingerprint = $2 LIMIT 1`,
    [userId, computed.loaded.fingerprint],
  );
  if ((undone.rowCount ?? 0) > 0) return { applied: false, reason: 'undone_by_user' };

  const futureBefore = computed.loaded.currentItems.filter(
    (i) => i.kind === 'work' && i.end_at.getTime() > now,
  );
  const futureAfter = computed.items.filter((i) => i.kind === 'work' && i.end > now);
  const diff = diffPlans(futureBefore, futureAfter);
  if (diff.added.length + diff.moved.length + diff.removed.length === 0) {
    return { applied: false, reason: 'no_changes' };
  }

  const saved = await savePlan(c, userId, range, 'reschedule', 'auto_reschedule', computed);
  const plan = await applyPlan(c, userId, saved.id);
  const issues = await repo.listPlanIssues(c, userId, plan.id);
  const auditId = await writeAudit(c, userId, {
    actor: 'auto_reschedule',
    entityType: 'schedule_plan',
    entityId: plan.id,
    action: 'auto_reschedule',
    before: { items: summary(futureBefore) },
    after: {
      items: futureAfter.map((i) => ({
        task_id: i.taskId,
        start_at: new Date(i.start),
        end_at: new Date(i.end),
      })),
      diff,
      issues: issues.map((i) => ({ task_id: i.task_id, code: i.code })),
    },
    reasonCode: 'schedule_out_of_date',
  });
  return { applied: true, plan, audit_event_id: auditId, diff, issues };
}

export type AuditRow = {
  id: string;
  actor: string;
  entity_type: string;
  entity_id: string;
  action: string;
  before: unknown;
  after: unknown;
  reason_code: string | null;
  undo_of: string | null;
  undone_by: string | null;
  created_at: Date;
};

// Newest first. undone_by is the id of the undo event, if this change was undone.
export async function listAudit(c: DbClient, userId: string, limit: number, cursor: Cursor | null) {
  const params: unknown[] = [userId, limit + 1];
  let after = '';
  if (cursor) {
    params.push(cursor.createdAt, cursor.id);
    after = 'AND (a.created_at, a.id) < ($3::timestamptz, $4::uuid)';
  }
  const result = await c.query<AuditRow>(
    `SELECT a.id, a.actor, a.entity_type, a.entity_id, a.action, a.before, a.after, a.reason_code, a.undo_of,
       u.id AS undone_by, a.created_at
     FROM change_audit a
     LEFT JOIN change_audit u ON u.user_id = a.user_id AND u.undo_of = a.id
     WHERE a.user_id = $1 ${after}
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT $2`,
    params,
  );
  return { rows: result.rows.slice(0, limit), hasMore: result.rows.length > limit };
}

// Undoes an automatic reschedule: the plan it applied stops taking effect, so the schedule from
// before comes back. Refused when later changes depend on it.
export async function undoAudit(c: DbClient, userId: string, eventId: string) {
  const found = await c.query<{
    id: string;
    actor: string;
    action: string;
    entity_id: string;
    before: unknown;
    after: unknown;
  }>('SELECT id, actor, action, entity_id, before, after FROM change_audit WHERE user_id = $1 AND id = $2', [
    userId,
    eventId,
  ]);
  const event = found.rows[0];
  if (!event) throw notFound();
  if (event.actor !== 'auto_reschedule' || event.action !== 'auto_reschedule') {
    throw conflict('undo_not_supported', 'Only automatic changes can be undone.');
  }
  const already = await c.query('SELECT 1 FROM change_audit WHERE user_id = $1 AND undo_of = $2', [
    userId,
    eventId,
  ]);
  if ((already.rowCount ?? 0) > 0) throw conflict('already_undone', 'This change was already undone.');

  const plan = await repo.findPlan(c, userId, event.entity_id, true);
  if (!plan || !['accepted', 'superseded'].includes(plan.status)) {
    throw conflict('already_undone', 'This change was already undone.');
  }
  const newer = await c.query(
    `SELECT 1 FROM schedule_plan WHERE user_id = $1 AND status IN ('accepted', 'superseded')
       AND decided_at > $2 AND range_start_at < $4 AND range_end_at > $3 LIMIT 1`,
    [userId, plan.decided_at, plan.range_start_at, plan.range_end_at],
  );
  if ((newer.rowCount ?? 0) > 0) {
    throw conflict('undo_not_possible', 'A newer schedule was applied after this change.');
  }
  const edited = await c.query(
    'SELECT 1 FROM schedule_item WHERE user_id = $1 AND plan_id = $2 AND version > 1 LIMIT 1',
    [userId, plan.id],
  );
  if ((edited.rowCount ?? 0) > 0) {
    throw conflict('undo_not_possible', 'Items from this change were edited since.');
  }

  await repo.markPlanUndone(c, userId, plan.id);
  const undoId = await writeAudit(c, userId, {
    actor: 'user',
    entityType: 'schedule_plan',
    entityId: plan.id,
    action: 'undo',
    before: event.after,
    after: event.before,
    undoOf: event.id,
  });
  return { undone: true, audit_event_id: undoId, plan_id: plan.id };
}
