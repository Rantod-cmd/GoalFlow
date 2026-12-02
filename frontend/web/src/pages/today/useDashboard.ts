import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../lib/api.ts';
import { useAutoReschedule } from '../../lib/autoReschedule.ts';
import type { Dashboard } from '../../lib/types.ts';
import { strings } from '../../strings.ts';

const REFRESH_MS = 60_000;

// Loads today's dashboard, refreshes it every minute and when the window regains focus.
// Keeps showing the last good data if a refresh fails.
export function useDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const next = await api.get<Dashboard>('/v1/dashboard/today');
      setData(next);
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setError(strings.errors.sessionExpired);
      else if (e instanceof ApiError && e.code === 'network') setError(strings.errors.network);
      else setError(strings.errors.server);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), REFRESH_MS);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  useAutoReschedule(load);

  return { data, error, loading, reload: load };
}
