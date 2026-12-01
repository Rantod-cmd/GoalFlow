// Shapes returned by GET /v1/dashboard/today (dates arrive as ISO strings).

export type ScheduleItem = {
  id: string;
  task_id: string | null;
  task_title: string | null;
  task_status?: string | null;
  goal_id?: string | null;
  goal_type?: string | null;
  kind: 'work' | 'break';
  start_at: string;
  end_at: string;
  locked: boolean;
};

export type RunningTimer = {
  id: string;
  task_id: string | null;
  goal_id: string | null;
  started_at: string;
};

export type FocusTask = {
  id: string;
  title: string;
  status: string;
  due_at: string | null;
  estimated_minutes: number | null;
  goal_id: string | null;
};

export type GoalProgress = {
  id: string;
  title: string;
  goal_type?: string;
  progress: {
    method: 'task' | 'milestone' | 'time' | 'frequency';
    done: number;
    target: number | null;
    unit: string;
    percent: number | null;
    period: { start: string; end: string } | null;
  };
};

export type ScheduleIssue = {
  task_id: string | null;
  task_title: string | null;
  code: string;
};

export type Dashboard = {
  date: string;
  timezone: string;
  timer: RunningTimer | null;
  next_item: ScheduleItem | null;
  next_goal_title: string | null;
  focus_tasks: FocusTask[];
  schedule: ScheduleItem[];
  goals: GoalProgress[];
  summary: { planned_minutes: number; logged_minutes: number; tasks_done: number };
  issues: ScheduleIssue[];
  rhythm: { focus_block_minutes: number; break_minutes: number; max_daily_work_minutes: number } | null;
};
