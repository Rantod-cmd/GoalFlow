import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GoalsPage } from '../src/pages/GoalsPage.tsx';

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
vi.mock('../src/lib/api.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/api.ts')>();
  return {
    ...original,
    api: {
      get: (...a: unknown[]) => get(...a),
      post: (...a: unknown[]) => post(...a),
      patch: (...a: unknown[]) => patch(...a),
      put: vi.fn(),
      delete: vi.fn(),
    },
  };
});

const thesis = {
  id: 'g1',
  title: 'Finish thesis',
  goal_type: 'project',
  status: 'active',
  priority: 3,
  target_date: null,
  progress_method: 'task',
  progress_target: null,
  frequency_period: null,
  version: 2,
};

const task = {
  id: 't1',
  goal_id: 'g1',
  milestone_id: null,
  parent_task_id: null,
  depends_on: [],
  title: 'Outline chapter 3',
  status: 'todo',
  priority: 3,
  estimated_minutes: 50,
  due_at: null,
  version: 4,
};

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/goals" element={<GoalsPage />} />
        <Route path="/goals/:goalId" element={<GoalsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  patch.mockReset();
});

describe('Goals', () => {
  it('opens the new-goal form when there are no goals and creates one', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.startsWith('/v1/goals?')) return { items: [] };
      throw new Error(path);
    });
    post.mockResolvedValue({ ...thesis, id: 'new' });
    renderAt('/goals');

    await userEvent.type(await screen.findByLabelText('Goal'), 'Run a 10K');
    await userEvent.selectOptions(screen.getByLabelText('Track progress by'), 'frequency');
    await userEvent.type(screen.getByLabelText(/^target$/i), '3');
    await userEvent.click(screen.getByRole('button', { name: /create goal/i }));

    expect(post).toHaveBeenCalledWith(
      '/v1/goals',
      expect.objectContaining({
        title: 'Run a 10K',
        progress_method: 'frequency',
        progress_target: 3,
        frequency_period: 'week',
      }),
    );
  });

  it('marks a task done with its version and reloads', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.startsWith('/v1/goals?')) return { items: [thesis] };
      if (path === '/v1/goals/g1/progress')
        return { method: 'task', done: 0, target: 1, unit: 'tasks', percent: 0 };
      if (path === '/v1/goals/g1/milestones') return { items: [] };
      if (path.startsWith('/v1/tasks?goal_id=g1')) return { items: [task] };
      throw new Error(path);
    });
    patch.mockResolvedValue({ ...task, status: 'done' });
    renderAt('/goals/g1');

    await userEvent.click(await screen.findByRole('checkbox', { name: 'Done: Outline chapter 3' }));
    expect(patch).toHaveBeenCalledWith('/v1/tasks/t1', { status: 'done' }, 4);
    await waitFor(() =>
      expect(get.mock.calls.filter(([p]) => p === '/v1/goals/g1/progress')).toHaveLength(2),
    );
  });

  it('shows a task without an estimate as not plannable yet', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.startsWith('/v1/goals?')) return { items: [thesis] };
      if (path === '/v1/goals/g1/progress')
        return { method: 'task', done: 0, target: 1, unit: 'tasks', percent: 0 };
      if (path === '/v1/goals/g1/milestones') return { items: [] };
      if (path.startsWith('/v1/tasks?goal_id=g1')) return { items: [{ ...task, estimated_minutes: null }] };
      throw new Error(path);
    });
    renderAt('/goals/g1');
    expect(await screen.findByText('No estimate')).toBeInTheDocument();
  });

  it('suggests an estimate at the learned pace and applies it only when asked', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.startsWith('/v1/goals?')) return { items: [thesis] };
      if (path === '/v1/goals/g1/progress')
        return { method: 'task', done: 0, target: 0, unit: 'tasks', percent: null };
      if (path === '/v1/goals/g1/milestones') return { items: [] };
      if (path.startsWith('/v1/tasks?goal_id=g1')) return { items: [] };
      if (path.startsWith('/v1/learning/suggestion'))
        return { factor: { category: null, factor: 1.3, sample_count: 8, confidence: 'medium' } };
      throw new Error(path);
    });
    post.mockResolvedValue({});
    renderAt('/goals/g1');

    // Default estimate 50 min x 1.3 = 65 min.
    expect(await screen.findByText(/about 1\.30× the estimate \(8 finished tasks\)/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Task'), 'Write intro');
    await userEvent.click(screen.getByRole('button', { name: 'Use 1 h 05' }));
    expect(post).not.toHaveBeenCalled();
    expect(screen.getAllByLabelText('Estimate (minutes)')[0]).toHaveValue(65);

    await userEvent.click(screen.getByRole('button', { name: 'Add task' }));
    expect(post).toHaveBeenCalledWith('/v1/tasks', expect.objectContaining({ estimated_minutes: 65 }));
  });

  it('saves a due date as the end of that day in the profile time zone', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.startsWith('/v1/goals?')) return { items: [thesis] };
      if (path === '/v1/goals/g1/progress')
        return { method: 'task', done: 0, target: 0, unit: 'tasks', percent: null };
      if (path === '/v1/goals/g1/milestones') return { items: [] };
      if (path.startsWith('/v1/tasks?goal_id=g1')) return { items: [] };
      if (path === '/v1/profile') return { timezone: 'Asia/Bangkok' };
      throw new Error(path);
    });
    post.mockResolvedValue({});
    renderAt('/goals/g1');
    await userEvent.type(await screen.findByLabelText('Task'), 'Write intro');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/v1/profile'));
    await userEvent.type(screen.getByLabelText(/^Due/), '2026-12-15');
    await userEvent.click(screen.getByRole('button', { name: 'Add task' }));
    expect(post).toHaveBeenCalledWith(
      '/v1/tasks',
      expect.objectContaining({ due_at: '2026-12-15T16:59:00.000Z' }),
    );
  });

  it('shows no pace suggestion when learning has nothing to offer', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.startsWith('/v1/goals?')) return { items: [thesis] };
      if (path === '/v1/goals/g1/progress')
        return { method: 'task', done: 0, target: 0, unit: 'tasks', percent: null };
      if (path === '/v1/goals/g1/milestones') return { items: [] };
      if (path.startsWith('/v1/tasks?goal_id=g1')) return { items: [] };
      if (path.startsWith('/v1/learning/suggestion')) return { factor: null };
      throw new Error(path);
    });
    renderAt('/goals/g1');
    expect(await screen.findByLabelText('Task')).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringContaining('/v1/learning/suggestion')));
    expect(screen.queryByRole('button', { name: /^use /i })).not.toBeInTheDocument();
  });

  it('offers a missed session for a frequency goal and adds it only when accepted', async () => {
    const habit = { ...thesis, progress_method: 'frequency', progress_target: 3, frequency_period: 'week' };
    let suggestions = [
      { id: 's1', local_date: '2026-11-28', proposed: { value: 1, tracked_minutes: 30, tasks_done: 0 } },
    ];
    get.mockImplementation(async (path: string) => {
      if (path.startsWith('/v1/goals?')) return { items: [habit] };
      if (path === '/v1/goals/g1/progress')
        return { method: 'frequency', done: 0, target: 3, unit: 'times', percent: 0 };
      if (path === '/v1/goals/g1/milestones') return { items: [] };
      if (path.startsWith('/v1/tasks?goal_id=g1')) return { items: [] };
      if (path.startsWith('/v1/learning/suggestion')) return { factor: null };
      if (path === '/v1/progress-suggestions?goal_id=g1') return { items: suggestions };
      throw new Error(path);
    });
    post.mockImplementation(async () => {
      suggestions = [];
      return {};
    });
    renderAt('/goals/g1');

    expect(await screen.findByText('You tracked 30 min but logged no session.')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /^Add 1 session: / }));
    expect(post).toHaveBeenCalledWith('/v1/progress-suggestions/s1/accept');
    await waitFor(() => expect(screen.queryByText(/logged no session/)).not.toBeInTheDocument());
  });
});
