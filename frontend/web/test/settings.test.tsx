import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountProvider } from '../src/account/AccountProvider.tsx';
import { ApiError } from '../src/lib/api.ts';
import { SettingsPage } from '../src/pages/SettingsPage.tsx';

const get = vi.fn();
const put = vi.fn();
const post = vi.fn();
vi.mock('../src/lib/api.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/api.ts')>();
  return {
    ...original,
    api: {
      get: (...a: unknown[]) => get(...a),
      put: (...a: unknown[]) => put(...a),
      post: (...a: unknown[]) => post(...a),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  };
});

const savedProfile = {
  timezone: 'Asia/Bangkok',
  max_daily_work_minutes: 300,
  wake_time: null,
  sleep_time: null,
  focus_block_minutes: 50,
  break_minutes: 10,
  slot_minutes: 15,
  learning_enabled: true,
  version: 1,
};

function answerGets(profileMissing: boolean) {
  get.mockImplementation(async (path: string) => {
    if (path === '/v1/profile') {
      if (profileMissing) throw new ApiError(404, 'profile_not_configured', 'Profile not configured');
      return savedProfile;
    }
    if (path === '/v1/availability-rules') return { items: [] };
    if (path.startsWith('/v1/availability-exceptions')) return { items: [] };
    if (path === '/v1/learning/estimates') return { enabled: true, overall: null, categories: [] };
    if (path === '/v1/automation-permissions') return { auto_reschedule_enabled: false, horizon_days: 7 };
    if (path.startsWith('/v1/audit-events')) return { items: [] };
    if (path === '/v1/me') return { id: 'u1', status: 'active', erase_after: null };
    if (path === '/v1/calendars') return { items: [] };
    if (path === '/v1/me/export') return { format: 'goalflow-export', version: 1, data: {} };
    throw new Error(path);
  });
}

function renderSettings() {
  render(
    <MemoryRouter>
      <AccountProvider>
        <SettingsPage />
      </AccountProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  get.mockReset();
  put.mockReset();
  post.mockReset();
});

describe('Settings', () => {
  it('creates the profile on first save and then shows the other sections', async () => {
    answerGets(true);
    put.mockResolvedValue(savedProfile);
    renderSettings();

    const limit = await screen.findByLabelText(/daily work limit/i);
    expect(screen.queryByRole('heading', { name: /weekly availability/i })).not.toBeInTheDocument();

    await userEvent.clear(limit);
    await userEvent.type(limit, '5');
    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    expect(put).toHaveBeenCalledWith(
      '/v1/profile',
      expect.objectContaining({ max_daily_work_minutes: 300, focus_block_minutes: 50 }),
      undefined,
    );
    expect(await screen.findByText(/profile saved/i)).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /weekly availability/i })).toBeInTheDocument();
  });

  it('sends the version when updating and shows field errors from the server', async () => {
    answerGets(false);
    put.mockRejectedValue(
      new ApiError(422, 'validation_failed', 'Invalid', [
        { path: 'focus_block_minutes', message: 'Must not be longer than max_daily_work_minutes' },
      ]),
    );
    renderSettings();
    await screen.findByRole('heading', { name: /weekly availability/i });

    await userEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/v1/profile', expect.any(Object), 1));
    expect(await screen.findByText('Must not be longer than max_daily_work_minutes')).toBeInTheDocument();
    expect(screen.getByLabelText(/focus block/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('asks for at least one day before adding a weekly window', async () => {
    answerGets(false);
    renderSettings();
    await screen.findByRole('heading', { name: /weekly availability/i });

    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) {
      await userEvent.click(screen.getByRole('checkbox', { name: day }));
    }
    await userEvent.click(screen.getByRole('button', { name: /add window/i }));
    expect(screen.getByText('Pick at least one day.')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('schedules account deletion only after the user confirms', async () => {
    answerGets(false);
    renderSettings();
    const button = await screen.findByRole('button', { name: 'Delete my account' });

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    await userEvent.click(button);
    expect(post).not.toHaveBeenCalled();

    confirm.mockReturnValueOnce(true);
    post.mockResolvedValue({ id: 'u1', status: 'pending_deletion', erase_after: '2027-01-01T00:00:00Z' });
    await userEvent.click(button);
    expect(post).toHaveBeenCalledWith('/v1/me/deletion');
    confirm.mockRestore();
  });

  it('downloads the export as a JSON file', async () => {
    answerGets(false);
    renderSettings();
    const button = await screen.findByRole('button', { name: 'Download my data' });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await userEvent.click(button);
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(get).toHaveBeenCalledWith('/v1/me/export');
    expect(await screen.findByText(/downloaded as a json file/i)).toBeInTheDocument();
    click.mockRestore();
  });
});
