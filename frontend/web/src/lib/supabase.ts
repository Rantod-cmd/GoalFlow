import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { desktop } from './desktop.ts';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

// The Supabase client used only for signing in and out. Null when the app is not configured.
// The publishable key is public by design; privileged keys never belong in the app.
// In the desktop app the session is kept encrypted by the desktop shell, not in localStorage.
export const supabase: SupabaseClient | null =
  url && key ? createClient(url, key, desktop ? { auth: { storage: desktop.storage } } : undefined) : null;
