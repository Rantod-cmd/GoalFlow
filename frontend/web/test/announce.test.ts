import { afterEach, describe, expect, it, vi } from 'vitest';
import { announce } from '../src/lib/announce.ts';

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('announce', () => {
  it('puts the message in the always-present live region, also when repeated', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="live-status" role="status"></div>';
    const region = document.getElementById('live-status') as HTMLElement;

    announce('Saved.');
    expect(region.textContent).toBe('');
    vi.advanceTimersByTime(60);
    expect(region.textContent).toBe('Saved.');

    announce('Saved.');
    expect(region.textContent).toBe('');
    vi.advanceTimersByTime(60);
    expect(region.textContent).toBe('Saved.');
  });

  it('does nothing when the page has no live region', () => {
    expect(() => announce('Saved.')).not.toThrow();
  });
});
