import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ScheduleItem } from '../src/lib/types.ts';
import { AppearanceSection } from '../src/pages/settings/AppearanceSection.tsx';
import { Timeline } from '../src/pages/today/Timeline.tsx';

const TZ = 'Asia/Bangkok';
const item = (id: string, from: string, to: string, kind: 'work' | 'break' = 'work'): ScheduleItem => ({
  id,
  task_id: kind === 'work' ? `t-${id}` : null,
  task_title: kind === 'work' ? `Task ${id}` : null,
  kind,
  start_at: `2026-11-30T${from}:00+07:00`,
  end_at: `2026-11-30T${to}:00+07:00`,
  locked: id === 'c',
});

describe('Timeline', () => {
  it('lists the day in time order and marks past, current, and breaks', () => {
    const now = Date.parse('2026-11-30T10:20:00+07:00');
    render(
      <Timeline
        items={[
          item('c', '13:00', '13:50'),
          item('a', '09:00', '09:50'),
          item('b', '10:00', '10:50'),
          item('br', '09:50', '10:00', 'break'),
        ]}
        timeZone={TZ}
        now={now}
        activeItemId={null}
      />,
    );
    const rows = within(screen.getByRole('list', { name: 'Day plan' })).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Task a'),
      expect.stringContaining('Break'),
      expect.stringContaining('Task b'),
      expect.stringContaining('Task c'),
    ]);
    expect(rows[0]).toHaveClass('is-past');
    expect(rows[2]).toHaveClass('is-current');
    expect(rows[3]).not.toHaveClass('is-past');
    expect(within(rows[3] as HTMLElement).getByText(', Locked')).toBeInTheDocument();
  });

  it('uses the profile time zone for times', () => {
    render(<Timeline items={[item('a', '09:00', '09:50')]} timeZone="UTC" now={0} activeItemId={null} />);
    expect(screen.getByText('02:00', { selector: '.timeline-time' })).toBeInTheDocument();
  });
});

describe('Appearance', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it('switches between light, dark, and the computer setting, and remembers it', async () => {
    render(<AppearanceSection />);
    await userEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('goalflow.theme')).toBe('dark');

    await userEvent.click(screen.getByRole('radio', { name: 'Same as computer' }));
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem('goalflow.theme')).toBeNull();
  });
});
