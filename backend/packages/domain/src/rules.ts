export type FieldError = { path: string; message: string };

type GoalRuleInput = {
  progress_method: string;
  progress_target?: number | null;
  frequency_period?: string | null;
  start_date?: string | null;
  target_date?: string | null;
};

// Rules that involve more than one goal field. Single-field limits live in the request schemas.
export function goalRuleErrors(goal: GoalRuleInput): FieldError[] {
  const errors: FieldError[] = [];

  if (goal.progress_method === 'frequency') {
    if (!goal.frequency_period) {
      errors.push({ path: 'frequency_period', message: 'Required when progress_method is frequency' });
    }
    if (!goal.progress_target) {
      errors.push({ path: 'progress_target', message: 'Required when progress_method is frequency' });
    }
  }

  if (goal.start_date && goal.target_date && goal.target_date < goal.start_date) {
    errors.push({ path: 'target_date', message: 'Must be on or after start_date' });
  }

  return errors;
}

type TaskRuleInput = {
  goal_id?: string | null;
  milestone_id?: string | null;
  estimated_minutes?: number | null;
  min_chunk_minutes?: number | null;
};

export function taskRuleErrors(task: TaskRuleInput): FieldError[] {
  const errors: FieldError[] = [];

  if (task.milestone_id && !task.goal_id) {
    errors.push({ path: 'milestone_id', message: 'A task with a milestone must belong to a goal' });
  }

  if (task.min_chunk_minutes && task.estimated_minutes && task.min_chunk_minutes > task.estimated_minutes) {
    errors.push({ path: 'min_chunk_minutes', message: 'Must not be larger than estimated_minutes' });
  }

  return errors;
}

export type DependencyEdge = { taskId: string; dependsOnId: string };

// True if making `taskId` depend on `dependsOnIds` would create a loop.
// A loop exists when `taskId` can already be reached by following dependencies from one of them.
export function wouldCreateCycle(
  existing: DependencyEdge[],
  taskId: string,
  dependsOnIds: string[],
): boolean {
  const next = new Map<string, string[]>();
  for (const edge of existing) {
    if (edge.taskId === taskId) continue;
    const list = next.get(edge.taskId) ?? [];
    list.push(edge.dependsOnId);
    next.set(edge.taskId, list);
  }

  const seen = new Set<string>();
  const stack = [...dependsOnIds];

  while (stack.length > 0) {
    const current = stack.pop() as string;
    if (current === taskId) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(next.get(current) ?? []));
  }

  return false;
}

// completed_at follows the status: set when work becomes done, cleared when it is reopened.
export function completedAtFor(newStatus: string, previous: Date | null, doneStatus = 'done'): Date | null {
  if (newStatus !== doneStatus) return null;
  return previous ?? new Date();
}
