import { useEffect, useState } from 'react';
import { Checkbox, FormStatus } from '../../components/form.tsx';
import { Button } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { strings } from '../../strings.ts';

const s = strings.settings;

type Factor = { category: string | null; factor: number; sample_count: number; confidence: string };
type Estimates = { enabled: boolean; overall: Factor | null; categories: Factor[] };

// Learning on/off, what has been learned so far, and a reset.
export function LearningSection({ profileReady }: { profileReady: boolean }) {
  const [data, setData] = useState<Estimates | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    try {
      setData(await api.get<Estimates>('/v1/learning/estimates'));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  useEffect(() => {
    void load();
  }, [profileReady]);

  async function setEnabled(enabled: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.put('/v1/learning/settings', { enabled });
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!window.confirm(s.learningResetConfirm)) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.delete<{ deleted: number }>('/v1/learning');
      setNotice(s.learningResetDone(result.deleted));
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const overall = data?.overall;

  return (
    <section id="learning" className="settings-section" aria-labelledby="learning-heading">
      <h2 id="learning-heading" className="section-title">
        {s.learningTitle}
      </h2>
      <p className="muted settings-intro">{s.learningIntro}</p>
      {data && (
        <div className="settings-form">
          <Checkbox
            label={s.learningOn}
            checked={data.enabled}
            disabled={busy || !profileReady}
            onChange={(checked) => void setEnabled(checked)}
          />
          <p>
            {overall ? s.learningFactor(overall.factor.toFixed(2), overall.sample_count) : s.learningNone}
          </p>
          <FormStatus error={error} saved={notice} />
          {overall && (
            <div>
              <Button variant="quiet" onClick={() => void reset()} disabled={busy}>
                {s.learningReset}
              </Button>
            </div>
          )}
        </div>
      )}
      {!data && <FormStatus error={error} />}
    </section>
  );
}
