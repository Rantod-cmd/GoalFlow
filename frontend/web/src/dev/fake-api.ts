import { previewDashboard } from './preview-data.ts';

// Development only: an in-memory stand-in for the API, used when the app is opened with ?preview.
// It lets every screen be seen and clicked without signing in. All data is synthetic.

export const isPreviewMode =
  import.meta.env.DEV && new URLSearchParams(window.location.search).has('preview');

type Row = Record<string, unknown> & { id: string; version: number };

let nextId = 1;
const newId = () => `preview-${nextId++}`;

const state = {
  calendars: [
    {
      id: 'cal1',
      version: 1,
      name: 'Work',
      last_synced_at: new Date().toISOString(),
      last_error: null,
      event_count: 23,
    },
    {
      id: 'cal2',
      version: 1,
      name: 'Personal',
      last_synced_at: new Date().toISOString(),
      last_error: 'unreachable',
      event_count: 4,
    },
  ] as Row[],
  me: { id: 'preview-user', status: 'active', erase_after: null as string | null },
  profile: {
    timezone: 'Asia/Bangkok',
    max_daily_work_minutes: 240,
    wake_time: '07:00',
    sleep_time: '23:00',
    focus_block_minutes: 50,
    break_minutes: 10,
    slot_minutes: 15,
    learning_enabled: true,
    version: 3,
  } as Row | (Record<string, unknown> & { version: number }),
  rules: [
    {
      id: newId(),
      kind: 'work_window',
      weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
      start_time: '09:00',
      end_time: '17:00',
      version: 1,
    },
    {
      id: newId(),
      kind: 'protected_rest',
      weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'],
      start_time: '12:00',
      end_time: '13:00',
      version: 1,
    },
    {
      id: newId(),
      kind: 'work_window',
      weekdays: ['sat'],
      start_time: '10:00',
      end_time: '12:00',
      version: 1,
    },
  ] as Row[],
  exceptions: [
    { id: newId(), on_date: '2026-12-10', kind: 'day_off', start_time: null, end_time: null, version: 1 },
  ] as Row[],
  permission: { auto_reschedule_enabled: false, horizon_days: 7, granted_at: null, version: 0 },
  audit: [] as Row[],
  goals: [
    goal('g1', 'Finish thesis', 'project', 'task', null, null, '2027-03-31'),
    goal('g2', 'Spanish B1', 'learning', 'frequency', 5, 'week', null),
    goal('g3', 'Portfolio site', 'project', 'task', null, null, null),
  ] as Row[],
  tasks: [
    task('g1', 'Outline chapter 3', 'todo', 50, { id: 'tk-outline', milestone_id: 'm1' }),
    task('g1', 'Draft chapter 2', 'in_progress', 100, {
      id: 'tk-draft',
      milestone_id: 'm1',
      depends_on: ['tk-outline'],
    }),
    task('g1', 'Introduction', 'done', 40, { parent_task_id: 'tk-draft', milestone_id: 'm1' }),
    task('g1', 'Method section', 'todo', 60, { parent_task_id: 'tk-draft', milestone_id: 'm1' }),
    task('g1', 'Proofread the thesis', 'todo', 120, { milestone_id: 'm2', depends_on: ['tk-draft'] }),
    task('g1', 'Write literature notes', 'todo', 90),
    task('g1', 'Collect survey results', 'done', 120),
    task('g3', 'Fix portfolio navigation', 'todo', 50),
    task('g3', 'Write case study copy', 'todo', null),
  ] as Row[],
  entries: [] as Row[],
  progressSuggestions: [
    {
      id: 'ps1',
      version: 1,
      goal_id: 'g2',
      local_date: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
      proposed: { value: 1, tracked_minutes: 35, tasks_done: 1 },
    },
  ] as Row[],
  milestones: [
    {
      id: 'm1',
      goal_id: 'g1',
      title: 'First draft done',
      target_date: '2026-12-15',
      status: 'open',
      sort_order: 1,
      version: 1,
    },
    {
      id: 'm2',
      goal_id: 'g1',
      title: 'Submitted',
      target_date: '2027-03-31',
      status: 'open',
      sort_order: 2,
      version: 1,
    },
  ] as Row[],
  schedule: [] as Row[],
  proposal: [] as Row[],
  jobs: [
    {
      id: 'job-1',
      status: 'succeeded',
      input_ref: { goal_id: 'g3' },
      result_id: 'result-1',
      waiting_for_desktop: false,
      created_at: '2026-11-28T09:00:00Z',
      version: 1,
    },
    {
      id: 'job-2',
      status: 'queued',
      input_ref: { goal_id: 'g1' },
      result_id: null,
      waiting_for_desktop: true,
      created_at: '2026-11-29T08:00:00Z',
      version: 1,
    },
  ] as Row[],
  result: {
    id: 'result-1',
    review_status: 'pending',
    output: {
      clarified_outcome: 'A portfolio site with three case studies, live on a custom domain.',
      assumptions: ['Design and content are written by you.', 'Hosting is already chosen.'],
      tasks: [
        {
          ref: 't1',
          title: 'Pick the three projects to feature',
          estimated_minutes: 30,
          priority: 4,
          depends_on: [],
        },
        {
          ref: 't2',
          title: 'Write the first case study',
          estimated_minutes: 120,
          priority: 4,
          depends_on: ['t1'],
        },
        {
          ref: 't3',
          title: 'Write the second case study',
          estimated_minutes: 120,
          priority: 3,
          depends_on: ['t1'],
        },
        { ref: 't4', title: 'Set up the custom domain', estimated_minutes: 45, priority: 2, depends_on: [] },
      ],
    },
  },
};
state.schedule = previewDashboard().schedule.map((item) => ({ ...item, version: 1 }));

function goal(
  id: string,
  title: string,
  goal_type: string,
  progress_method: string,
  progress_target: number | null,
  frequency_period: string | null,
  target_date: string | null,
): Row {
  return {
    id,
    title,
    goal_type,
    status: 'active',
    priority: 3,
    progress_method,
    progress_target,
    frequency_period,
    target_date,
    version: 1,
  };
}

function task(
  goal_id: string,
  title: string,
  status: string,
  estimated_minutes: number | null,
  extra: { id?: string; milestone_id?: string; parent_task_id?: string; depends_on?: string[] } = {},
): Row {
  return {
    id: extra.id ?? newId(),
    goal_id,
    milestone_id: extra.milestone_id ?? null,
    parent_task_id: extra.parent_task_id ?? null,
    depends_on: extra.depends_on ?? [],
    title,
    status,
    priority: 3,
    estimated_minutes,
    due_at: null,
    version: 1,
  };
}

// Today's sample blocks repeated on the next two days, as a proposed plan.
function proposalItems(): Row[] {
  const today = previewDashboard().schedule;
  const rows: Row[] = [];
  for (let day = 0; day < 3; day++) {
    for (const item of today) {
      const shift = day * 86_400_000;
      rows.push({
        ...item,
        id: `${item.id}-${day}`,
        start_at: new Date(Date.parse(item.start_at) + shift).toISOString(),
        end_at: new Date(Date.parse(item.end_at) + shift).toISOString(),
        version: 1,
      });
    }
  }
  return rows;
}

function progressOf(g: Row) {
  if (g.progress_method === 'frequency' || g.progress_method === 'time') {
    const done = state.entries.filter((e) => e.goal_id === g.id).reduce((sum, e) => sum + Number(e.value), 0);
    const target = (g.progress_target as number | null) ?? null;
    const percent = target ? Math.min(100, Math.round((done / target) * 100)) : null;
    return {
      method: g.progress_method,
      done,
      target,
      unit: g.progress_method === 'time' ? 'minutes' : 'sessions',
      percent,
    };
  }
  const counted = state.tasks.filter((t) => t.goal_id === g.id && t.status !== 'cancelled');
  const done = counted.filter((t) => t.status === 'done').length;
  const percent = counted.length ? Math.round((done / counted.length) * 100) : null;
  return { method: 'task', done, target: counted.length, unit: 'tasks', percent };
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 120));

// Answers one request like the real API would, for the routes the screens use.
export async function fakeRequest(method: string, path: string, body?: unknown): Promise<unknown> {
  await pause();
  const [route] = path.split('?');
  const input = (body ?? {}) as Record<string, unknown>;

  if (method === 'GET' && route === '/v1/dashboard/today') return previewDashboard();
  if (method === 'POST' && route === '/v1/timers/start') {
    return {
      id: newId(),
      task_id: input.task_id ?? null,
      goal_id: null,
      started_at: new Date().toISOString(),
    };
  }
  if (method === 'POST' && route === '/v1/timers/stop') return {};

  if (route === '/v1/calendars' && method === 'GET') return { items: state.calendars };
  if (route === '/v1/calendars' && method === 'POST') {
    const source = {
      id: newId(),
      version: 1,
      name: input.name,
      last_synced_at: new Date().toISOString(),
      last_error: null,
      event_count: 12,
    };
    state.calendars.push(source as Row);
    return source;
  }
  if (route?.startsWith('/v1/calendars/')) {
    const found = state.calendars.find((c) => route.includes(c.id));
    if (route.endsWith('/refresh')) return found;
    state.calendars = state.calendars.filter((c) => c !== found);
    return { deleted: true };
  }
  if (route === '/v1/calendar/busy') {
    const today = new Date();
    const at = (h: number, m: number) => {
      const d = new Date(today);
      d.setHours(h, m, 0, 0);
      return d.toISOString();
    };
    return {
      items: [
        {
          starts_at: at(14, 0),
          ends_at: at(15, 0),
          title: 'Supervisor meeting',
          all_day: false,
          calendar: 'Work',
        },
      ],
    };
  }
  if (route === '/v1/calendar/plan.ics') return ['BEGIN:VCALENDAR', 'END:VCALENDAR', ''].join('\r\n');
  if (route === '/v1/me') return state.me;
  if (route === '/v1/me/export') return { format: 'goalflow-export', version: 1, data: { goal: [] } };
  if (route === '/v1/me/deletion') {
    const pending = method === 'POST';
    state.me = {
      ...state.me,
      status: pending ? 'pending_deletion' : 'active',
      erase_after: pending ? new Date(Date.now() + 30 * 86_400_000).toISOString() : null,
    };
    return state.me;
  }
  if (route === '/v1/profile') {
    if (method === 'PUT') state.profile = { ...state.profile, ...input, version: state.profile.version + 1 };
    return state.profile;
  }

  if (route === '/v1/availability-rules') {
    if (method === 'POST') state.rules.push({ id: newId(), version: 1, ...input } as Row);
    return { items: state.rules };
  }
  if (route?.startsWith('/v1/availability-rules/') && method === 'DELETE') {
    state.rules = state.rules.filter((r) => !route.endsWith(r.id));
    return {};
  }

  if (route === '/v1/availability-exceptions') {
    if (method === 'POST')
      state.exceptions.push({ id: newId(), version: 1, start_time: null, end_time: null, ...input } as Row);
    return { items: state.exceptions };
  }
  if (route?.startsWith('/v1/availability-exceptions/') && method === 'DELETE') {
    state.exceptions = state.exceptions.filter((r) => !route.endsWith(r.id));
    return {};
  }

  if (route === '/v1/learning/estimates') {
    return {
      enabled: state.profile.learning_enabled,
      overall: { category: null, factor: 1.3, sample_count: 12, confidence: 'medium' },
      categories: [],
    };
  }
  if (route === '/v1/learning/suggestion') {
    const factor = state.profile.learning_enabled
      ? { category: null, factor: 1.3, sample_count: 12, confidence: 'medium' }
      : null;
    return { estimated_minutes: 60, suggested_minutes: factor ? 80 : null, factor };
  }
  if (route === '/v1/learning/settings') {
    state.profile = { ...state.profile, learning_enabled: input.enabled };
    return { enabled: input.enabled };
  }
  if (route === '/v1/learning' && method === 'DELETE') return { deleted: 12 };

  if (route === '/v1/automation-permissions') {
    if (method === 'PUT')
      state.permission = { ...state.permission, ...input, version: state.permission.version + 1 };
    return state.permission;
  }
  if (route === '/v1/audit-events') return { items: state.audit, next_cursor: null };

  if (route === '/v1/goals') {
    if (method === 'POST') {
      const created = { id: newId(), status: 'active', priority: 3, version: 1, ...input } as Row;
      state.goals.push(created);
      return created;
    }
    return { items: state.goals, next_cursor: null };
  }
  const goalMatch = route?.match(/^\/v1\/goals\/([^/]+)(\/progress)?$/);
  if (goalMatch) {
    const found = state.goals.find((g) => g.id === goalMatch[1]);
    if (!found) throw new Error('not found');
    if (goalMatch[2]) return progressOf(found);
    if (method === 'PATCH') Object.assign(found, input, { version: found.version + 1 });
    if (method === 'DELETE') state.goals = state.goals.filter((g) => g !== found);
    return found;
  }

  const milestoneList = route?.match(/^\/v1\/goals\/([^/]+)\/milestones$/);
  if (milestoneList) {
    if (method === 'POST') {
      const created = {
        id: newId(),
        goal_id: milestoneList[1],
        status: 'open',
        sort_order: 9,
        target_date: null,
        version: 1,
        ...input,
      } as Row;
      state.milestones.push(created);
      return created;
    }
    return { items: state.milestones.filter((m) => m.goal_id === milestoneList[1]) };
  }
  const milestoneMatch = route?.match(/^\/v1\/milestones\/([^/]+)$/);
  if (milestoneMatch) {
    const found = state.milestones.find((m) => m.id === milestoneMatch[1]);
    if (!found) throw new Error('not found');
    if (method === 'PATCH') Object.assign(found, input, { version: found.version + 1 });
    if (method === 'DELETE') {
      state.milestones = state.milestones.filter((m) => m !== found);
      for (const t of state.tasks) if (t.milestone_id === found.id) t.milestone_id = null;
    }
    return found;
  }
  const depsMatch = route?.match(/^\/v1\/tasks\/([^/]+)\/dependencies$/);
  if (depsMatch) {
    const found = state.tasks.find((t) => t.id === depsMatch[1]);
    if (found) Object.assign(found, { depends_on: input.depends_on, version: found.version + 1 });
    return found;
  }

  if (route === '/v1/tasks') {
    if (method === 'POST') {
      const created = {
        id: newId(),
        status: 'todo',
        parent_task_id: null,
        milestone_id: null,
        depends_on: [],
        version: 1,
        ...input,
      } as Row;
      state.tasks.push(created);
      return created;
    }
    const goalId = new URLSearchParams(path.split('?')[1]).get('goal_id');
    return { items: state.tasks.filter((t) => !goalId || t.goal_id === goalId), next_cursor: null };
  }
  const taskMatch = route?.match(/^\/v1\/tasks\/([^/]+)$/);
  if (taskMatch) {
    const found = state.tasks.find((t) => t.id === taskMatch[1]);
    if (!found) throw new Error('not found');
    if (method === 'PATCH') Object.assign(found, input, { version: found.version + 1 });
    if (method === 'DELETE') state.tasks = state.tasks.filter((t) => t !== found);
    return found;
  }

  if (route === '/v1/progress-suggestions') {
    const goalId = new URLSearchParams(path.split('?')[1]).get('goal_id');
    return { items: state.progressSuggestions.filter((x) => !goalId || x.goal_id === goalId) };
  }
  if (route?.startsWith('/v1/progress-suggestions/')) {
    const found = state.progressSuggestions.find((x) => route.includes(x.id));
    if (!found) throw new Error('not found');
    state.progressSuggestions = state.progressSuggestions.filter((x) => x !== found);
    if (route.endsWith('/accept'))
      state.entries.push({ id: newId(), version: 1, goal_id: found.goal_id, value: 1 } as Row);
    return {};
  }
  if (route === '/v1/progress-entries' && method === 'POST') {
    const created = { version: 1, ...input } as Row;
    state.entries.push(created);
    return created;
  }

  if (route === '/v1/schedules' && method === 'GET') return { items: state.schedule };
  if (route === '/v1/schedules/auto-reschedule') return { applied: false, reason: 'not_authorized' };
  if (route === '/v1/schedules/generate') {
    state.proposal = proposalItems();
    return {
      plan: { id: 'preview-plan', status: 'proposed' },
      items: state.proposal,
      issues: [{ task_id: 't9', task_title: 'Write literature notes', code: 'no_capacity' }],
      diff: { added: ['t-a', 't-c', 't-e'], moved: [], removed: [] },
    };
  }
  if (route === '/v1/schedules/preview-plan/accept') {
    state.schedule = state.proposal;
    return { id: 'preview-plan', status: 'accepted' };
  }
  if (route === '/v1/schedules/preview-plan/reject') return { id: 'preview-plan', status: 'rejected' };
  const itemMatch = route?.match(/^\/v1\/schedule-items\/([^/]+)$/);
  if (itemMatch && method === 'PATCH') {
    const found = state.schedule.find((i) => i.id === itemMatch[1]);
    if (found) Object.assign(found, input, { version: found.version + 1 });
    return found;
  }

  if (route === '/v1/ai/jobs') {
    if (method === 'POST' && input.job_type === 'explain_plan') {
      // The preview answers at once, as if the PC had already written the explanation.
      const job = {
        id: newId(),
        version: 1,
        job_type: 'explain_plan',
        status: 'succeeded',
        input_ref: input.input as { plan_id: string },
        result_id: 'preview-explain',
        waiting_for_desktop: false,
        created_at: new Date().toISOString(),
      };
      state.jobs.unshift(job as (typeof state.jobs)[number]);
      return job;
    }
    if (method === 'POST') {
      const job = {
        id: newId(),
        status: 'queued',
        input_ref: { goal_id: (input.input as { goal_id: string }).goal_id },
        result_id: null,
        waiting_for_desktop: true,
        created_at: new Date().toISOString(),
        version: 1,
      };
      state.jobs.unshift(job);
      return job;
    }
    return { items: state.jobs };
  }
  const cancelMatch = route?.match(/^\/v1\/ai\/jobs\/([^/]+)\/cancel$/);
  if (cancelMatch) {
    const job = state.jobs.find((j) => j.id === cancelMatch[1]);
    if (job) job.status = 'cancelled';
    return job;
  }
  if (route === '/v1/ai/results/preview-explain') {
    return {
      review_status: 'pending',
      output: {
        summary:
          'Tasks with the nearest deadline come first, then the ones you marked as more important. Your four-hour daily limit fills up by Thursday, so the literature notes did not fit this week.',
        notes: [{ task_id: 't9', text: 'Needs about an hour and a half more room than this week has.' }],
      },
    };
  }
  const resultMatch = route?.match(/^\/v1\/ai\/results\/([^/]+)(\/accept|\/reject)?$/);
  if (resultMatch) {
    if (resultMatch[2] === '/accept') state.result.review_status = 'accepted';
    if (resultMatch[2] === '/reject') state.result.review_status = 'rejected';
    return state.result;
  }

  throw new Error(`Preview API has no answer for ${method} ${route}`);
}
