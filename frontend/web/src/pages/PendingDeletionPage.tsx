import { useState } from 'react';
import { useAccount, type Me } from '../account/AccountProvider.tsx';
import { useAuth } from '../auth/AuthProvider.tsx';
import { FormStatus } from '../components/form.tsx';
import { Button } from '../components/ui.tsx';
import { BrandMark } from '../layout/AppShell.tsx';
import { api, errorMessage } from '../lib/api.ts';
import { downloadMyData } from '../lib/download.ts';
import { COMPUTER_TIME_ZONE } from '../lib/profile.ts';
import { formatDay, localDate } from '../lib/time.ts';
import { strings } from '../strings.ts';

const s = strings.account;

// Shown instead of the app while the account waits to be erased: keep it, download a copy, or leave.
export function PendingDeletionPage({ eraseAfter }: { eraseAfter: string | null }) {
  const { setMe } = useAccount();
  const { signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function keep() {
    setBusy(true);
    setError(null);
    try {
      setMe(await api.delete<Me>('/v1/me/deletion'));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  async function download() {
    setError(null);
    try {
      await downloadMyData();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  // The API does not serve the profile to an account waiting for deletion, so the computer's
  // time zone is used for the date.
  const day = eraseAfter ? formatDay(localDate(eraseAfter, COMPUTER_TIME_ZONE)) : '';
  return (
    <div className="signin is-single">
      <main className="signin-panel">
        <BrandMark />
        <h1 className="signin-title">{s.pendingTitle}</h1>
        <p>{s.pendingBody(day)}</p>
        <FormStatus error={error} />
        <Button variant="primary" onClick={() => void keep()} disabled={busy}>
          {s.keep}
        </Button>
        <Button onClick={() => void download()}>{s.download}</Button>
        <button type="button" className="link-btn" onClick={() => void signOut()}>
          {strings.nav.signOut}
        </button>
      </main>
    </div>
  );
}
