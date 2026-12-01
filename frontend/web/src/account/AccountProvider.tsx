import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api.ts';

export type Me = { id: string; status: string; erase_after: string | null };

type AccountState = { me: Me | null; reload: () => Promise<void>; setMe: (me: Me) => void };

const AccountContext = createContext<AccountState | null>(null);

// The signed-in account (mainly whether it is waiting for deletion), loaded once after sign-in.
export function AccountProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);

  const reload = useCallback(async () => {
    try {
      setMe(await api.get<Me>('/v1/me'));
    } catch {
      // Without the account the app still works; pages show their own errors.
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return <AccountContext.Provider value={{ me, reload, setMe }}>{children}</AccountContext.Provider>;
}

export function useAccount(): AccountState {
  const account = useContext(AccountContext);
  if (!account) throw new Error('useAccount must be used inside AccountProvider');
  return account;
}
