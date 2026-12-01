import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AccountProvider, useAccount } from '../src/account/AccountProvider.tsx';
import { PendingDeletionPage } from '../src/pages/PendingDeletionPage.tsx';

const get = vi.fn();
const del = vi.fn();
vi.mock('../src/lib/api.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/api.ts')>();
  return {
    ...original,
    api: {
      get: (...a: unknown[]) => get(...a),
      post: vi.fn(),
      put: vi.fn(),
      patch: vi.fn(),
      delete: (...a: unknown[]) => del(...a),
    },
  };
});
vi.mock('../src/auth/AuthProvider.tsx', () => ({ useAuth: () => ({ signOut: vi.fn() }) }));

function Status() {
  const { me } = useAccount();
  return <p>status: {me?.status}</p>;
}

describe('Pending deletion', () => {
  it('shows when the account will be erased and keeps it on request', async () => {
    get.mockResolvedValue({ id: 'u1', status: 'pending_deletion', erase_after: '2027-01-15T10:00:00Z' });
    del.mockResolvedValue({ id: 'u1', status: 'active', erase_after: null });
    render(
      <AccountProvider>
        <PendingDeletionPage eraseAfter="2027-01-15T10:00:00Z" />
        <Status />
      </AccountProvider>,
    );
    expect(screen.getByRole('heading', { name: 'Your account will be deleted' })).toBeInTheDocument();
    expect(screen.getByText(/erased for good on .*15 January/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep my account' }));
    expect(del).toHaveBeenCalledWith('/v1/me/deletion');
    expect(await screen.findByText('status: active')).toBeInTheDocument();
  });
});
