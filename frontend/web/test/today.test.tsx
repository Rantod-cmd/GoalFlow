import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { previewDashboard } from '../src/dev/preview-data.ts';
import { TodayView } from '../src/pages/TodayPage.tsx';

const post = vi.fn();
vi.mock('../src/lib/api.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/api.ts')>();
  return { ...original, api: { get: vi.fn(), post: (...args: unknown[]) => post(...args) } };
});

function renderToday(data = previewDashboard(), reload = vi.fn()) {
  render(
    <MemoryRouter>
      <TodayView data={data} error={null} reload={reload} />
    </MemoryRouter>,
  );
  return { reload };
}

beforeEach(() => {
  post.mockReset();
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Today', () => {
  it('shows the next block, the day plan, goals, and what did not fit', () => {
    renderToday();
    expect(screen.getByRole('heading', { name: 'Next block' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start focus/i })).toBeEnabled();
    expect(screen.getByRole('list', { name: 'Day plan' })).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'Finish thesis progress' })).toHaveAttribute(
      'aria-valuenow',
      '42',
    );
    expect(screen.getByText('Write literature notes')).toBeInTheDocument();
    expect(screen.getByText('No room left today within your daily limit.')).toBeInTheDocument();
  });

  it('starts a focus block for the next task and counts down', async () => {
    const data = previewDashboard();
    post.mockResolvedValue({
      id: 'log',
      task_id: data.next_item?.task_id,
      goal_id: null,
      started_at: new Date().toISOString(),
    });
    const { reload } = renderToday(data);

    await userEvent.click(screen.getByRole('button', { name: /start focus/i }));

    expect(post).toHaveBeenCalledWith('/v1/timers/start', { task_id: data.next_item?.task_id });
    expect(screen.getByRole('timer')).toHaveTextContent(/^(50:00|49:5\d)$/);
    expect(screen.getByRole('button', { name: /stop focus/i })).toBeInTheDocument();
    expect(reload).toHaveBeenCalled();
  });

  it('ends a focus block with an alert to take a break, and never starts the break by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const data = previewDashboard();
    data.timer = {
      id: 'log',
      task_id: 't-c',
      goal_id: null,
      started_at: new Date(Date.now() - 49 * 60_000 - 58_000).toISOString(),
    };
    post.mockResolvedValue({});
    renderToday(data);

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });

    expect(screen.getByText(/focus block done/i)).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/v1/timers/stop', { max_minutes: 50 });
    expect(screen.getByRole('button', { name: /start 10-minute break/i })).toBeInTheDocument();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });

  it('runs a break the user starts and asks them to press Start afterwards', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const data = previewDashboard();
    data.timer = {
      id: 'log',
      task_id: 't-c',
      goal_id: null,
      started_at: new Date(Date.now() - 50 * 60_000 - 1000).toISOString(),
    };
    post.mockResolvedValue({});
    renderToday(data);
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    await act(async () => {
      screen.getByRole('button', { name: /start 10-minute break/i }).click();
    });
    expect(screen.getByRole('timer')).toHaveTextContent('10:00');

    await act(async () => {
      vi.advanceTimersByTime(10 * 60_000 + 1000);
    });
    expect(screen.getByText(/break over/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start focus/i })).toBeInTheDocument();
  });

  it('keeps the clock moving while no timer runs', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-02T11:59:50Z'));
    const data = { ...previewDashboard(), timezone: 'UTC' };
    renderToday(data);
    expect(screen.getByRole('heading', { name: 'Good morning' })).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(31_000);
    });
    expect(screen.getByRole('heading', { name: 'Good afternoon' })).toBeInTheDocument();
  });

  it('shows a clear message when starting fails offline', async () => {
    const { ApiError } = await import('../src/lib/api.ts');
    post.mockRejectedValue(new ApiError(0, 'network', 'failed'));
    renderToday();
    await userEvent.click(screen.getByRole('button', { name: /start focus/i }));
    expect(screen.getByRole('alert')).toHaveTextContent("Can't reach GoalFlow");
  });

  it('explains empty days and a missing profile', () => {
    const data = previewDashboard();
    data.schedule = [];
    data.next_item = null;
    data.issues = [];
    data.goals = [];
    data.rhythm = null;
    renderToday(data);
    expect(screen.getByText('Set up your profile first')).toBeInTheDocument();
    expect(screen.getByText(/nothing is planned for today/i)).toBeInTheDocument();
    expect(screen.getByText('Nothing planned today')).toBeInTheDocument();
    expect(screen.getByText(/everything planned for today fits/i)).toBeInTheDocument();
  });
});
