import { useState } from 'react';
import { useAccount, type Me } from '../../account/AccountProvider.tsx';
import { FormStatus } from '../../components/form.tsx';
import { Button } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { downloadMyData } from '../../lib/download.ts';
import { strings } from '../../strings.ts';

const s = strings.settings;

// The user's data: download a copy, or delete the account (erased after 30 days unless cancelled).
export function DataSection() {
  const { setMe } = useAccount();
  const [busy, setBusy] = useState<'export' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function exportData() {
    setBusy('export');
    setError(null);
    setNotice(null);
    try {
      await downloadMyData();
      setNotice(s.dataExported);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function deleteAccount() {
    if (!window.confirm(s.deleteAccountConfirm)) return;
    setBusy('delete');
    setError(null);
    try {
      setMe(await api.post<Me>('/v1/me/deletion'));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  }

  return (
    <section id="data" className="settings-section" aria-labelledby="data-heading">
      <h2 id="data-heading" className="section-title">
        {s.dataTitle}
      </h2>
      <p className="muted settings-intro">{s.dataIntro}</p>
      <div className="settings-form">
        <div>
          <Button onClick={() => void exportData()} disabled={busy !== null}>
            {busy === 'export' ? s.exporting : s.exportData}
          </Button>
        </div>
        <FormStatus error={error} saved={notice} />
        <h3 className="subsection-title">{s.deleteAccountTitle}</h3>
        <p className="muted">{s.deleteAccountIntro}</p>
        <div>
          <Button
            variant="quiet"
            className="btn-danger"
            onClick={() => void deleteAccount()}
            disabled={busy !== null}
          >
            {s.deleteAccount}
          </Button>
        </div>
      </div>
    </section>
  );
}
