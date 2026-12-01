// Shapes returned by the goals, tasks, and progress endpoints.

export type Goal = {
  id: string;
  title: string;
  goal_type: string;
  status: string;
  priority: number;
  target_date: string | null;
  progress_method: 'task' | 'milestone' | 'time' | 'frequency';
  progress_target: number | null;
  frequency_period: string | null;
  version: number;
};

export type Task = {
  id: string;
  goal_id: string | null;
  milestone_id: string | null;
  parent_task_id: string | null;
  title: string;
  status: string;
  priority: number;
  estimated_minutes: number | null;
  due_at: string | null;
  depends_on: string[];
  version: number;
};

export type Milestone = {
  id: string;
  title: string;
  target_date: string | null;
  status: string;
  sort_order: number;
  version: number;
};

export type Progress = {
  method: string;
  done: number;
  target: number | null;
  unit: string;
  percent: number | null;
};
