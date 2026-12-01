import { taskRuleErrors, type FieldError } from '@goalflow/domain';
import type { DbClient } from '../../platform/db.ts';
import { validationFailed } from '../../platform/errors.ts';
import { findGoal } from './goal-repository.ts';
import { findMilestone } from './milestone-repository.ts';
import { countSubtasks, findTask } from './task-repository.ts';

export type Placement = {
  goal_id: string | null;
  milestone_id: string | null;
  parent_task_id: string | null;
};

// Checks where a task sits (goal, milestone, parent) and fills in values inherited from the parent.
// Rules: the goal and milestone must exist and belong to the user, the milestone must belong to the goal,
// and subtasks are one level deep and share their parent's goal and milestone.
export async function resolvePlacement(
  c: DbClient,
  userId: string,
  wanted: Placement,
  taskId: string | null,
): Promise<Placement> {
  const errors: FieldError[] = [];
  const placement = { ...wanted };

  if (placement.parent_task_id && placement.parent_task_id === taskId) {
    throw validationFailed([{ path: 'parent_task_id', message: 'A task cannot be its own parent' }]);
  }

  if (placement.parent_task_id) {
    const parent = await findTask(c, userId, placement.parent_task_id);
    if (!parent) {
      throw validationFailed([{ path: 'parent_task_id', message: 'Parent task not found' }]);
    }
    if (parent.parent_task_id) {
      errors.push({ path: 'parent_task_id', message: 'Subtasks cannot have their own subtasks' });
    }
    if (taskId && (await countSubtasks(c, userId, taskId)) > 0) {
      errors.push({ path: 'parent_task_id', message: 'A task with subtasks cannot become a subtask' });
    }
    if (wanted.goal_id && wanted.goal_id !== parent.goal_id) {
      errors.push({ path: 'goal_id', message: "A subtask must be in its parent's goal" });
    }
    placement.goal_id = parent.goal_id;
    placement.milestone_id = parent.milestone_id;
  }

  if (placement.goal_id && !(await findGoal(c, userId, placement.goal_id))) {
    errors.push({ path: 'goal_id', message: 'Goal not found' });
  }

  if (placement.milestone_id) {
    const milestone = await findMilestone(c, userId, placement.milestone_id);
    if (!milestone || milestone.goal_id !== placement.goal_id) {
      errors.push({ path: 'milestone_id', message: 'Milestone not found in this goal' });
    }
  }

  errors.push(...taskRuleErrors(placement));
  if (errors.length > 0) throw validationFailed(errors);
  return placement;
}
