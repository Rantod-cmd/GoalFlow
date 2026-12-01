import type { Dashboard } from '../lib/types.ts';

// Synthetic sample data for the development-only preview screen. Not real user data.
export function previewDashboard(): Dashboard {
  const tz = 'Asia/Bangkok';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
  // Times are placed around the current moment so the preview always shows a block under way.
  const base = Math.floor(Date.now() / 300_000) * 300_000;
  const at = (minutes: number) => new Date(base + minutes * 60_000).toISOString();
  const work = (
    id: string,
    title: string,
    from: number,
    to: number,
    goal: { id: string; type: string },
    status = 'todo',
  ) => ({
    id,
    task_id: `t-${id}`,
    task_title: title,
    task_status: status,
    goal_id: goal.id,
    goal_type: goal.type,
    kind: 'work' as const,
    start_at: at(from),
    end_at: at(to),
    locked: false,
  });
  const rest = (id: string, from: number, to: number) => ({
    id,
    task_id: null,
    task_title: null,
    kind: 'break' as const,
    start_at: at(from),
    end_at: at(to),
    locked: false,
  });
  const thesis = { id: 'g1', type: 'project' };
  const spanish = { id: 'g2', type: 'learning' };
  const portfolio = { id: 'g3', type: 'project' };
  const schedule = [
    work('a', 'Draft chapter 2 introduction', -110, -60, thesis, 'done'),
    rest('b', -60, -50),
    work('c', 'Spanish listening practice', -20, 30, spanish),
    rest('d', 30, 40),
    work('e', 'Fix portfolio navigation', 40, 90, portfolio),
    rest('f', 90, 100),
    work('g', 'Read two papers on spaced repetition', 100, 140, thesis),
  ];
  return {
    date: today,
    timezone: tz,
    timer: null,
    next_item: schedule[2] ?? null,
    next_goal_title: 'Spanish B1',
    focus_tasks: [
      {
        id: 't1',
        title: 'Draft chapter 2 introduction',
        status: 'in_progress',
        due_at: at(300),
        estimated_minutes: 100,
        goal_id: 'g1',
      },
      {
        id: 't2',
        title: 'Spanish listening practice',
        status: 'todo',
        due_at: null,
        estimated_minutes: 50,
        goal_id: 'g2',
      },
      {
        id: 't3',
        title: 'Fix portfolio navigation',
        status: 'todo',
        due_at: null,
        estimated_minutes: 50,
        goal_id: 'g3',
      },
    ],
    schedule,
    goals: [
      {
        id: 'g1',
        title: 'Finish thesis',
        goal_type: 'project',
        progress: { method: 'task', done: 5, target: 12, unit: 'tasks', percent: 42, period: null },
      },
      {
        id: 'g2',
        title: 'Spanish B1',
        goal_type: 'learning',
        progress: { method: 'frequency', done: 3, target: 5, unit: 'sessions', percent: 60, period: null },
      },
      {
        id: 'g3',
        title: 'Portfolio site',
        goal_type: 'project',
        progress: { method: 'milestone', done: 1, target: 5, unit: 'milestones', percent: 20, period: null },
      },
    ],
    summary: { planned_minutes: 190, logged_minutes: 50, tasks_done: 1 },
    issues: [{ task_id: 't9', task_title: 'Write literature notes', code: 'no_capacity' }],
    rhythm: { focus_block_minutes: 50, break_minutes: 10, max_daily_work_minutes: 240 },
  };
}
