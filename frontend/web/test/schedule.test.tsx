import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api.ts';
import { SchedulePage } from '../src/pages/SchedulePage.tsx';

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

const TZ = 'Asia/Bangkok';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const block = (id: string, title: string, from: string, to: string, locked = false) => ({
  id,
  task_id: `t-${id}`,
  task_title: title,
  kind: 'work',
  start_at: new Date(`${today}T${from}:00+07:00`).toISOString(),
  end_at: new Date(`${today}T${to}:00+07:00`).toISOString(),
  locked,
  version: 2,
});

const proposal = {
  plan: { id: 'p1', status: 'proposed' },
  items: [block('n1', 'Outline chapter 3', '09:00', '09:50')],
  issues: [{ task_id: 't9', task_title: 'Write literature notes', code: 'no_capacity' }],
  diff: { added: ['t-n1'], moved: [], removed: [] },
};

function answerGets(current: unknown[]) {
  get.mockImplementation(async (path: string) => {
    if (path === '/v1/profile') return { timezone: TZ };
    if (path.startsWith('/v1/schedules?')) return { items: current };
    throw new Error(path);
  });
}

function renderSchedule() {
  render(
    <MemoryRouter>
      <SchedulePage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  patch.mockReset();
});

describe('Schedule', () => {
  it('proposes a plan for the next 7 days and applies it only on accept', async () => {
    answerGets([]);
    renderSchedule();
    post.mockResolvedValueOnce(proposal);

    await userEvent.click(await screen.findByRole('button', { name: /plan the next 7 days/i }));
    expect(post).toHaveBeenCalledWith(
      '/v1/schedules/generate',
      expect.objectContaining({ range_start: today, mode: 'new' }),
    );
    expect(await screen.findByText('1 task added, 0 moved, 0 removed')).toBeInTheDocument();
    expect(screen.getByText('Write literature notes')).toBeInTheDocument();

    post.mockResolvedValueOnce({ id: 'p1', status: 'accepted' });
    await userEvent.click(screen.getByRole('button', { name: /accept plan/i }));
    expect(post).toHaveBeenLastCalledWith('/v1/schedules/p1/accept');
    expect(await screen.findByText('Plan accepted.')).toBeInTheDocument();
  });

  it('explains a stale proposal instead of applying it', async () => {
    answerGets([]);
    renderSchedule();
    post.mockResolvedValueOnce(proposal);
    await userEvent.click(await screen.findByRole('button', { name: /plan the next 7 days/i }));
    post.mockRejectedValueOnce(new ApiError(409, 'stale_plan', 'stale'));
    await userEvent.click(await screen.findByRole('button', { name: /accept plan/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/changed since this plan was made/i);
    expect(screen.queryByRole('button', { name: /accept plan/i })).not.toBeInTheDocument();
  });

  it('loads the new 7 days when the page stays open past midnight', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // 23:59:30 in Bangkok.
      vi.setSystemTime(new Date('2026-12-02T16:59:30Z'));
      answerGets([]);
      renderSchedule();
      await waitFor(() => expect(get).toHaveBeenCalledWith('/v1/schedules?from=2026-12-02&to=2026-12-08'));
      await act(async () => {
        vi.advanceTimersByTime(61_000);
      });
      await waitFor(() => expect(get).toHaveBeenCalledWith('/v1/schedules?from=2026-12-03&to=2026-12-09'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('locks a planned block with its version', async () => {
    answerGets([block('b1', 'Draft chapter 2', '09:00', '09:50')]);
    renderSchedule();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Locked: Draft chapter 2' }));
    expect(patch).toHaveBeenCalledWith('/v1/schedule-items/b1', { locked: true }, 2);
  });

  it('sends people without a profile to Settings', async () => {
    get.mockRejectedValue(new ApiError(404, 'profile_not_configured', 'Profile not configured'));
    renderSchedule();
    expect(await screen.findByRole('link', { name: /open settings/i })).toHaveAttribute('href', '/settings');
  });

  it('asks the PC to explain a proposal and shows its words next to the exact facts', async () => {
    let jobs: unknown[] = [];
    get.mockImplementation(async (path: string) => {
      if (path === '/v1/profile') return { timezone: TZ };
      if (path.startsWith('/v1/schedules?')) return { items: [] };
      if (path === '/v1/ai/jobs') return { items: jobs };
      if (path === '/v1/ai/results/r1')
        return {
          review_status: 'pending',
          output: { summary: 'Deadlines first.', notes: [{ task_id: 't9', text: 'No room this week.' }] },
        };
      throw new Error(path);
    });
    renderSchedule();
    post.mockResolvedValueOnce(proposal);
    await userEvent.click(await screen.findByRole('button', { name: /plan the next 7 days/i }));

    const job = {
      id: 'j1',
      job_type: 'explain_plan',
      status: 'succeeded',
      input_ref: { plan_id: 'p1' },
      result_id: 'r1',
      waiting_for_desktop: false,
    };
    const queued = { ...job, status: 'queued', result_id: null, waiting_for_desktop: true };
    post.mockImplementationOnce(async () => {
      jobs = [queued];
      return queued;
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Explain with AI' }));
    expect(post).toHaveBeenLastCalledWith('/v1/ai/jobs', {
      job_type: 'explain_plan',
      input: { plan_id: 'p1' },
    });
    expect(await screen.findByText(/waiting for your pc/i)).toBeInTheDocument();
  });

  it('shows an explanation already written for the proposal', async () => {
    get.mockImplementation(async (path: string) => {
      if (path === '/v1/profile') return { timezone: TZ };
      if (path.startsWith('/v1/schedules?')) return { items: [] };
      if (path === '/v1/ai/jobs')
        return {
          items: [
            {
              id: 'j1',
              job_type: 'explain_plan',
              status: 'succeeded',
              input_ref: { plan_id: 'p1' },
              result_id: 'r1',
            },
          ],
        };
      if (path === '/v1/ai/results/r1')
        return {
          review_status: 'pending',
          output: { summary: 'Deadlines first.', notes: [{ task_id: 't9', text: 'No room this week.' }] },
        };
      throw new Error(path);
    });
    renderSchedule();
    post.mockResolvedValueOnce(proposal);
    await userEvent.click(await screen.findByRole('button', { name: /plan the next 7 days/i }));
    expect(await screen.findByText('Deadlines first.')).toBeInTheDocument();
    expect(screen.getByText('No room this week.')).toBeInTheDocument();
    expect(screen.getByText(/written by the ai on your pc/i)).toBeInTheDocument();
    // The exact scheduler facts stay visible.
    expect(screen.getByText('No room left today within your daily limit.')).toBeInTheDocument();
  });
});
