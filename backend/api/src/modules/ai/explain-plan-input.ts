import { createHash } from 'node:crypto';
import type { ExplainPlanContext } from '@goalflow/ai-core';
import type { DbClient } from '../../platform/db.ts';
import { findPlan, listPlanIssues, listPlanItems } from '../scheduling/schedule-repository.ts';

type TraceEntry = {
  task_id: string;
  order: number;
  due_at: string | null;
  priority: number;
  planned_minutes: number;
};

// Short reasons for the model, one per scheduler issue code. The exact wording shown to the user
// comes from the app, not from here.
const ISSUE_FACTS: Record<string, string> = {
  missing_estimate: 'it has no time estimate, so it cannot be planned',
  no_capacity: 'there was no room left within the daily work limit',
  deadline_at_risk: 'it may not finish before its deadline',
  dependency_blocked: 'it waits for a task that is not planned yet',
  too_long_for_focus_block: 'it is longer than one focus block and is set to not split',
  fixed_item_dropped: 'an earlier planned block no longer fits',
  locked_before_dependency: 'a pinned block comes before a task it depends on',
};

// Fingerprint of what an explanation describes: the plan's blocks and issues. A manual edit
// changes it, so an explanation of the old version is marked stale.
export async function explainPlanFingerprint(
  c: DbClient,
  userId: string,
  planId: string,
): Promise<string | null> {
  const plan = await findPlan(c, userId, planId);
  if (!plan) return null;
  const items = await listPlanItems(c, userId, planId);
  const issues = await listPlanIssues(c, userId, planId);
  const data = JSON.stringify({
    plan: plan.id,
    items: items.map((i) => [i.id, i.version]),
    issues: issues.map((i) => [i.task_id, i.code]),
  });
  return `sha256:${createHash('sha256').update(data).digest('hex')}`;
}

// The plan's facts for the model, with short refs (t1, t2, ...) in placement order instead of ids.
// `taskIdByRef` lets the API turn the model's notes back into task ids.
export async function explainPlanContext(
  c: DbClient,
  userId: string,
  planId: string,
): Promise<{ context: ExplainPlanContext; taskIdByRef: Map<string, string> } | null> {
  const plan = await findPlan(c, userId, planId);
  if (!plan) return null;
  const items = await listPlanItems(c, userId, planId);
  const issues = await listPlanIssues(c, userId, planId);
  const profile = await c.query<{ max_daily_work_minutes: number }>(
    'SELECT max_daily_work_minutes FROM user_profile WHERE user_id = $1',
    [userId],
  );

  const titleById = new Map<string, string>();
  for (const item of items) if (item.task_id && item.task_title) titleById.set(item.task_id, item.task_title);
  for (const issue of issues)
    if (issue.task_id && issue.task_title) titleById.set(issue.task_id, issue.task_title);

  const trace = ((plan.explanation as { trace?: TraceEntry[] } | null)?.trace ?? [])
    .filter((t) => t.planned_minutes > 0 && titleById.has(t.task_id))
    .sort((a, b) => a.order - b.order);

  const refById = new Map<string, string>();
  const taskIdByRef = new Map<string, string>();
  const refFor = (taskId: string) => {
    let ref = refById.get(taskId);
    if (!ref) {
      ref = `t${refById.size + 1}`;
      refById.set(taskId, ref);
      taskIdByRef.set(ref, taskId);
    }
    return ref;
  };

  const tasks = trace.map((t) => ({
    ref: refFor(t.task_id),
    title: titleById.get(t.task_id) as string,
    order: t.order,
    due_date: t.due_at ? t.due_at.slice(0, 10) : null,
    priority: t.priority,
    planned_minutes: t.planned_minutes,
  }));
  const notPlanned = issues.map((issue) => ({
    ref: issue.task_id && titleById.has(issue.task_id) ? refFor(issue.task_id) : null,
    title: issue.task_id ? (titleById.get(issue.task_id) ?? null) : null,
    reason: ISSUE_FACTS[issue.code] ?? 'it could not be planned',
  }));

  return {
    context: {
      range_start: plan.range_start,
      range_end: plan.range_end,
      max_daily_work_minutes: profile.rows[0]?.max_daily_work_minutes ?? null,
      tasks,
      not_planned: notPlanned,
    },
    taskIdByRef,
  };
}
