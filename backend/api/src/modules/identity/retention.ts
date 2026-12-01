import type { Db } from '../../platform/db.ts';

export type DeleteAuthUser = (authSubject: string) => Promise<void>;

// Erases accounts whose deletion grace period is over, and AI jobs finished more than 30 days ago.
// The database functions only erase rows that qualify, so this cannot erase an active account.
// When `deleteAuthUser` is given, the sign-in account at the auth provider is removed first.
export async function runRetention(db: Db, deleteAuthUser?: DeleteAuthUser, log?: (msg: string) => void) {
  const due = await db.query<{ id: string; auth_subject: string }>(
    'SELECT id, auth_subject FROM accounts_due_for_erasure()',
  );
  let erased = 0;
  for (const account of due.rows) {
    if (deleteAuthUser) {
      try {
        await deleteAuthUser(account.auth_subject);
      } catch {
        // The app data is still erased. A later sign-in with the old login starts an empty account.
        log?.('could not delete a sign-in account at the auth provider');
      }
    }
    const result = await db.query<{ erased: boolean }>('SELECT erase_account($1) AS erased', [account.id]);
    if (result.rows[0]?.erased) erased += 1;
  }
  const jobs = await db.query<{ count: number }>('SELECT purge_finished_ai_jobs() AS count');
  return { erasedAccounts: erased, purgedAiJobs: jobs.rows[0]?.count ?? 0 };
}

// Deletes a user from Supabase Auth with the server-only secret key (never shipped in an app).
export function supabaseAuthDeleter(supabaseUrl: string, secretKey: string): DeleteAuthUser {
  return async (subject) => {
    const res = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(subject)}`, {
      method: 'DELETE',
      headers: { apikey: secretKey, authorization: `Bearer ${secretKey}` },
    });
    if (!res.ok && res.status !== 404) throw new Error(`auth delete failed with ${res.status}`);
  };
}
