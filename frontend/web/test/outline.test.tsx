import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api.ts';
import { GoalsPage } from '../src/pages/GoalsPage.tsx';

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
const put = vi.fn();
vi.mock('../src/lib/api.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/api.ts')>();
  return {
    ...original,
    api: {
      get: (...a: unknown[]) => get(...a),
      post: (...a: unknown[]) => post(...a),
      patch: (...a: unknown[]) => patch(...a),
      put: (...a: unknown[]) => put(...a),
      delete: vi.fn(),
    },
  };
});

const goal = {
  id: 'g1',
  title: 'Finish thesis',
  goal_type: 'project',
  status: 'active',
  priority: 3,
  target_date: null,
  progress_method: 'task',
  progress_target: null,
  frequency_period: null,
  version: 1,
};

const task = (id: string, title: string, extra: object = {}) => ({
  id,
  goal_id: 'g1',
  milestone_id: null,
  parent_task_id: null,
  title,
  status: 'todo',
  priority: 3,
  estimated_minutes: 50,
  due_at: null,
  depends_on: [],
  version: 3,
  ...extra,
});

const tasks = [
  task('outline', 'Outline chapter', { milestone_id: 'm1' }),
  task('draft', 'Draft chapter', { milestone_id: 'm1', depends_on: ['outline'] }),
  task('intro', 'Introduction', { milestone_id: 'm1', parent_task_id: 'draft' }),
  task('notes', 'Literature notes'),
];

const milestones = [
  {
    id: 'm1',
    title: 'First draft done',
    target_date: '2026-12-15',
    status: 'open',
    sort_order: 1,
    version: 2,
  },
];

beforeEach(() => {
  for (const fn of [get, post, patch, put]) fn.mockReset();
  get.mockImplementation(async (path: string) => {
    if (path.startsWith('/v1/goals?')) return { items: [goal] };
    if (path === '/v1/goals/g1/progress')
      return { method: 'task', done: 0, target: 3, unit: 'tasks', percent: 0 };
    if (path.startsWith('/v1/tasks?goal_id=g1')) return { items: tasks };
    if (path === '/v1/goals/g1/milestones') return { items: milestones };
    throw new Error(path);
  });
});

function renderGoal() {
  render(
    <MemoryRouter initialEntries={['/goals/g1']}>
      <Routes>
        <Route path="/goals/:goalId" element={<GoalsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Goal outline', () => {
  it('groups tasks under milestones, indents subtasks, and shows what a task waits for', async () => {
    renderGoal();
    const heading = await screen.findByRole('heading', { name: 'First draft done' });
    const group = heading.closest('section') as HTMLElement;
    expect(within(group).getByText('Outline chapter')).toBeInTheDocument();
    expect(within(group).getByText('After: Outline chapter')).toBeInTheDocument();
    expect(within(group).getByText('Introduction').closest('.outline-subtasks')).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'No milestone' })).toBeInTheDocument();
  });

  it('makes a task wait for another one from its details', async () => {
    renderGoal();
    await userEvent.click(await screen.findByRole('button', { name: 'Details for "Literature notes"' }));
    put.mockResolvedValue({});
    await userEvent.click(screen.getByRole('checkbox', { name: 'Outline chapter' }));
    expect(put).toHaveBeenCalledWith('/v1/tasks/notes/dependencies', { depends_on: ['outline'] });
  });

  it('explains a dependency loop instead of saving it', async () => {
    renderGoal();
    await userEvent.click(await screen.findByRole('button', { name: 'Details for "Outline chapter"' }));
    put.mockRejectedValue(
      new ApiError(422, 'validation_failed', 'Invalid', [
        { path: 'depends_on', message: 'This would create a dependency loop' },
      ]),
    );
    await userEvent.click(screen.getByRole('checkbox', { name: 'Draft chapter' }));
    expect(
      await screen.findByText('That would make tasks wait for each other in a loop.'),
    ).toBeInTheDocument();
  });

  it('adds a subtask under its parent', async () => {
    renderGoal();
    await userEvent.click(await screen.findByRole('button', { name: 'Details for "Draft chapter"' }));
    post.mockResolvedValue({});
    await userEvent.type(screen.getByLabelText('Subtask'), 'Method section');
    await userEvent.click(screen.getByRole('button', { name: 'Add subtask' }));
    expect(post).toHaveBeenCalledWith(
      '/v1/tasks',
      expect.objectContaining({ goal_id: 'g1', parent_task_id: 'draft', title: 'Method section' }),
    );
  });

  it('moves a task to a milestone and marks a milestone reached', async () => {
    renderGoal();
    await userEvent.click(await screen.findByRole('button', { name: 'Details for "Literature notes"' }));
    patch.mockResolvedValue({});
    const details = screen
      .getByRole('button', { name: 'Details for "Literature notes"' })
      .closest('li') as HTMLElement;
    await userEvent.selectOptions(within(details).getByLabelText('Milestone'), 'm1');
    expect(patch).toHaveBeenCalledWith('/v1/tasks/notes', { milestone_id: 'm1' }, 3);

    await userEvent.click(screen.getByRole('checkbox', { name: 'Reached: First draft done' }));
    expect(patch).toHaveBeenCalledWith('/v1/milestones/m1', { status: 'done' }, 2);
  });

  it('creates a milestone', async () => {
    renderGoal();
    post.mockResolvedValue({});
    const form = await screen.findByRole('form', { name: 'Add milestone' });
    await userEvent.type(within(form).getByLabelText('Milestone'), 'Submitted');
    await userEvent.click(within(form).getByRole('button', { name: 'Add milestone' }));
    expect(post).toHaveBeenCalledWith(
      '/v1/goals/g1/milestones',
      expect.objectContaining({ title: 'Submitted' }),
    );
  });
});
