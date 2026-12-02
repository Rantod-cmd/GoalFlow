import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api.ts';
import { ReviewPage } from '../src/pages/ReviewPage.tsx';

const get = vi.fn();
const post = vi.fn();
vi.mock('../src/lib/api.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/api.ts')>();
  return {
    ...original,
    api: {
      get: (...a: unknown[]) => get(...a),
      post: (...a: unknown[]) => post(...a),
      patch: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    },
  };
});

const jobs = [
  {
    id: 'j1',
    status: 'succeeded',
    input_ref: { goal_id: 'g1' },
    result_id: 'r1',
    waiting_for_desktop: false,
    created_at: '2026-11-29T00:00:00Z',
  },
  {
    id: 'j2',
    status: 'queued',
    input_ref: { goal_id: 'g1' },
    result_id: null,
    waiting_for_desktop: true,
    created_at: '2026-11-29T00:00:00Z',
  },
];

const result = (review_status = 'pending') => ({
  id: 'r1',
  review_status,
  output: {
    clarified_outcome: 'Thesis submitted by March.',
    assumptions: [],
    tasks: [
      { ref: 'a', title: 'Outline', estimated_minutes: 50, priority: 3, depends_on: [] },
      { ref: 'b', title: 'Draft', estimated_minutes: 120, priority: 3, depends_on: ['a'] },
    ],
  },
});

function answerGets(status = 'pending') {
  get.mockImplementation(async (path: string) => {
    if (path === '/v1/ai/jobs') return { items: jobs };
    if (path.startsWith('/v1/goals')) return { items: [{ id: 'g1', title: 'Finish thesis' }] };
    if (path === '/v1/ai/results/r1') return result(status);
    throw new Error(path);
  });
}

function renderReview() {
  render(
    <MemoryRouter>
      <ReviewPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

describe('Review', () => {
  it('says plainly when a job waits for the PC', async () => {
    answerGets();
    renderReview();
    expect(await screen.findByText(/waiting for your pc/i)).toBeInTheDocument();
  });

  it('adds only the tasks the user keeps', async () => {
    answerGets();
    renderReview();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Keep "Draft"' }));
    post.mockResolvedValue({});
    await userEvent.click(screen.getByRole('button', { name: 'Add 1 task to the goal' }));
    expect(post).toHaveBeenCalledWith('/v1/ai/results/r1/accept', { selected_refs: ['a'] });
  });

  it('explains a suggestion that went out of date', async () => {
    answerGets();
    renderReview();
    post.mockRejectedValue(new ApiError(409, 'stale_result', 'stale'));
    await userEvent.click(await screen.findByRole('button', { name: /add 2 tasks/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/goal changed after this suggestion/i);
  });

  it('does not allow changing a decided suggestion', async () => {
    answerGets('accepted');
    renderReview();
    expect(await screen.findByText('Accepted')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Keep "Outline"' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /add/i })).not.toBeInTheDocument();
  });

  it('lets the user dismiss a suggestion that went out of date', async () => {
    answerGets('stale');
    renderReview();
    expect(await screen.findByText(/out of date/i)).toBeInTheDocument();
    post.mockResolvedValue({});
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(post).toHaveBeenCalledWith('/v1/ai/results/r1/reject');
    expect(await screen.findByText('Dismissed. Nothing was added.')).toBeInTheDocument();
  });

  it('can keep tasks with estimates adjusted to the learned pace', async () => {
    get.mockImplementation(async (path: string) => {
      if (path.startsWith('/v1/learning/suggestion'))
        return { factor: { category: null, factor: 1.3, sample_count: 12, confidence: 'medium' } };
      if (path === '/v1/ai/jobs') return { items: jobs };
      if (path.startsWith('/v1/goals')) return { items: [{ id: 'g1', title: 'Finish thesis' }] };
      if (path === '/v1/ai/results/r1') return result();
      throw new Error(path);
    });
    renderReview();
    await userEvent.click(await screen.findByRole('checkbox', { name: /use estimates at my pace/i }));
    expect(screen.getByText('proposed 50 min')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Keep "Draft"' }));
    post.mockResolvedValue({});
    await userEvent.click(screen.getByRole('button', { name: 'Add 1 task to the goal' }));
    // 50 min x 1.3 = 65 min; the dropped task gets no estimate.
    expect(post).toHaveBeenCalledWith('/v1/ai/results/r1/accept', {
      selected_refs: ['a'],
      estimates: { a: 65 },
    });
  });
});
