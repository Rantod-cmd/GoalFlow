import { act, render, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api.ts';
import { resetAutoReschedule, runAutoReschedule, useAutoReschedule } from '../src/lib/autoReschedule.ts';
import { useDashboard } from '../src/pages/today/useDashboard.ts';

const get = vi.fn();
const post = vi.fn();
vi.mock('../src/lib/api.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/api.ts')>();
  return {
    ...original,
    api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
  };
});

function Probe({ onApplied }: { onApplied: () => void }) {
  useAutoReschedule(onApplied);
  return null;
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  resetAutoReschedule();
});

describe('Automatic rescheduling', () => {
  it('asks the server at most once every few minutes', async () => {
    post.mockResolvedValue({ applied: false, reason: 'not_authorized' });
    expect(await runAutoReschedule()).toBe(false);
    expect(await runAutoReschedule()).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/v1/schedules/auto-reschedule');
  });

  it('ignores errors quietly', async () => {
    post.mockRejectedValue(new ApiError(0, 'network', 'failed'));
    expect(await runAutoReschedule()).toBe(false);
  });

  it('runs when the page opens and reports a changed plan', async () => {
    post.mockResolvedValue({ applied: true });
    const onApplied = vi.fn();
    render(<Probe onApplied={onApplied} />);
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
  });

  it('runs again when the window regains focus after the wait', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      post.mockResolvedValue({ applied: false, reason: 'no_changes' });
      render(<Probe onApplied={vi.fn()} />);
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1));

      window.dispatchEvent(new Event('focus'));
      expect(post).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(5 * 60_000 + 1000);
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });
      expect(post).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reloads the dashboard when the plan changed', async () => {
    get.mockResolvedValue({});
    post.mockResolvedValue({ applied: true });
    renderHook(() => useDashboard());
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(get).toHaveBeenCalledWith('/v1/dashboard/today');
  });
});
