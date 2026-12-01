import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { desktop } from '../lib/desktop.ts';
import { supabase } from '../lib/supabase.ts';

type AuthState = {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  signIn: (email: string, password: string) => Promise<boolean>;
  signUp: (email: string, password: string) => Promise<'signed_in' | 'confirm_email' | 'failed'>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

// Keeps the Supabase session and exposes sign-in, sign-up, and sign-out to the app.
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(supabase !== null);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
      desktop?.setAccessToken(data.session?.access_token ?? null);
    });
    // The desktop app's AI worker needs the current token; refreshed tokens are passed on too.
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      desktop?.setAccessToken(next?.access_token ?? null);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const value: AuthState = {
    configured: supabase !== null,
    loading,
    session,
    async signIn(email, password) {
      if (!supabase) return false;
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      return !error;
    },
    async signUp(email, password) {
      if (!supabase) return 'failed';
      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) return 'failed';
      return data.session ? 'signed_in' : 'confirm_email';
    },
    async signOut() {
      await supabase?.auth.signOut();
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('useAuth must be used inside AuthProvider');
  return auth;
}
