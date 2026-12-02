import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api.ts';
import { CalendarSection } from '../src/pages/settings/CalendarSection.tsx';

const get = vi.fn();
const post = vi.fn();
const del = vi.fn();
vi.mock('../src/lib/api.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/api.ts')>();
  return {
    ...original,
    apiText: vi.fn(async () => 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'),
    api: {
      get: (...a: unknown[]) => get(...a),
      post: (...a: unknown[]) => post(...a),
      put: vi.fn(),
      patch: vi.fn(),
      delete: (...a: unknown[]) => del(...a),
    },
  };
});

let sources: object[] = [];

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  del.mockReset();
  sources = [
    { id: 'c1', name: 'Work', last_synced_at: '2026-12-01T00:00:00Z', last_error: null, event_count: 23 },
    {
      id: 'c2',
      name: 'Personal',
      last_synced_at: '2026-12-01T00:00:00Z',
      last_error: 'unreachable',
      event_count: 4,
    },
  ];
  get.mockImplementation(async (path: string) => {
    if (path === '/v1/calendars') return { items: sources };
    throw new Error(path);
  });
});

describe('Calendar settings', () => {
  it('lists calendars with their state, including a calendar that could not be read', async () => {
    render(<CalendarSection />);
    expect(await screen.findByText(/23 events in the next 60 days/)).toBeInTheDocument();
    expect(screen.getByText(/could not read this calendar/i)).toBeInTheDocument();
  });

  it('adds a calendar by its iCal address and shows field errors from the API', async () => {
    render(<CalendarSection />);
    await screen.findByText('Work');
    post.mockRejectedValueOnce(
      new ApiError(422, 'validation_failed', 'Invalid', [
        { path: 'ics_url', message: 'Use the iCal address' },
      ]),
    );
    await userEvent.type(screen.getByLabelText('Name'), 'School');
    await userEvent.type(screen.getByLabelText('Private iCal address'), 'ftp://x');
    await userEvent.click(screen.getByRole('button', { name: 'Add calendar' }));
    expect(await screen.findByText('Use the iCal address')).toBeInTheDocument();

    post.mockResolvedValueOnce({
      id: 'c3',
      name: 'School',
      last_synced_at: 'x',
      last_error: null,
      event_count: 5,
    });
    await userEvent.clear(screen.getByLabelText('Private iCal address'));
    await userEvent.type(
      screen.getByLabelText('Private iCal address'),
      'webcal://calendar.example.com/a.ics',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add calendar' }));
    expect(post).toHaveBeenLastCalledWith('/v1/calendars', {
      name: 'School',
      ics_url: 'webcal://calendar.example.com/a.ics',
    });
    expect(await screen.findByText(/calendar added\. 5 events/i)).toBeInTheDocument();
  });

  it('removes a calendar only after confirming', async () => {
    render(<CalendarSection />);
    const remove = await screen.findByRole('button', { name: 'Remove "Work"' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    await userEvent.click(remove);
    expect(del).not.toHaveBeenCalled();
    confirm.mockReturnValueOnce(true);
    del.mockResolvedValue({});
    await userEvent.click(remove);
    await waitFor(() => expect(del).toHaveBeenCalledWith('/v1/calendars/c1'));
    confirm.mockRestore();
  });

  it('downloads the plan as an .ics file', async () => {
    render(<CalendarSection />);
    await screen.findByText('Work');
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await userEvent.click(screen.getByRole('button', { name: 'Download plan for calendar (.ics)' }));
    expect(await screen.findByText(/calendar file downloaded/i)).toBeInTheDocument();
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });
});
