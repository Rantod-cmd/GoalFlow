import { localDateIn } from '@goalflow/domain';
import type { DbClient } from '../../platform/db.ts';
import { conflict, notFound } from '../../platform/errors.ts';
import { findUserTimeZone, insertProgressEntry } from './progress-repository.ts';

// How many local days back (including today) the rules look for activity. Older pending
// suggestions expire.
export const SUGGESTION_DAYS = 7;

export type ProgressSuggestionRow = {
  id: string;
  goal_id: string;
  kind: string;
  local_date: string;
  proposed: { value: number; occurred_at: string; tracked_minutes: number; tasks_done: number };
  status: string;
  resulting_entry_id: string | null;
  decided_at: Date | null;
  version: number;
  created_at: Date;
};

const COLUMNS = `id, goal_id, kind, local_date, proposed, status, resulting_entry_id, decided_at, version, created_at`;

// Rule "missing_session": on a day the user tracked time or finished a task for an active
// frequency goal but logged no session for it, suggest one session. Existing suggestions
// (including rejected ones) are never created again.
async function createMissingSessionSuggestions(c: DbClient, userId: string, timeZone: string, today: string) {
  await c.query(
    `WITH activity AS (
       SELECT l.goal_id, (l.started_at AT TIME ZONE $2)::date AS local_date,
              sum(l.duration_minutes)::int AS minutes, 0 AS tasks, max(l.ended_at) AS last_at
       FROM time_log l
       WHERE l.user_id = $1 AND l.goal_id IS NOT NULL AND l.voided_at IS NULL AND l.ended_at IS NOT NULL
         AND l.duration_minutes > 0 AND l.started_at >= now() - interval '9 days'
       GROUP BY 1, 2
       UNION ALL
       SELECT t.goal_id, (t.completed_at AT TIME ZONE $2)::date, 0, count(*)::int, max(t.completed_at)
       FROM task t
       WHERE t.user_id = $1 AND t.status = 'done' AND t.deleted_at IS NULL
         AND t.completed_at >= now() - interval '9 days'
       GROUP BY 1, 2
     )
     INSERT INTO progress_suggestion (user_id, goal_id, kind, local_date, proposed)
     SELECT $1, a.goal_id, 'missing_session', a.local_date,
            jsonb_build_object('value', 1, 'occurred_at', max(a.last_at),
                               'tracked_minutes', sum(a.minutes), 'tasks_done', sum(a.tasks))
     FROM activity a
     JOIN goal g ON g.user_id = $1 AND g.id = a.goal_id AND g.deleted_at IS NULL
       AND g.status = 'active' AND g.progress_method = 'frequency'
     WHERE a.local_date BETWEEN $3::date - ($4::int - 1) AND $3::date
       AND NOT EXISTS (
         SELECT 1 FROM progress_entry e
         WHERE e.user_id = $1 AND e.goal_id = a.goal_id AND e.local_date = a.local_date AND e.voided_at IS NULL)
     GROUP BY a.goal_id, a.local_date
     ON CONFLICT (user_id, goal_id, kind, local_date) DO NOTHING`,
    [userId, timeZone, today, SUGGESTION_DAYS],
  );
}

// Pending suggestions that no longer make sense are closed: too old (expired), or the user has
// since logged a session that day, or the goal stopped being an active frequency goal (stale).
async function closeOutdatedSuggestions(c: DbClient, userId: string, today: string) {
  await c.query(
    `UPDATE progress_suggestion SET status = 'expired', decided_at = now(), version = version + 1, updated_at = now()
     WHERE user_id = $1 AND status = 'pending' AND local_date < $2::date - ($3::int - 1)`,
    [userId, today, SUGGESTION_DAYS],
  );
  await c.query(
    `UPDATE progress_suggestion s SET status = 'stale', decided_at = now(), version = version + 1, updated_at = now()
     WHERE s.user_id = $1 AND s.status = 'pending' AND (
       EXISTS (SELECT 1 FROM progress_entry e WHERE e.user_id = $1 AND e.goal_id = s.goal_id
               AND e.local_date = s.local_date AND e.voided_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM goal g WHERE g.user_id = $1 AND g.id = s.goal_id AND g.deleted_at IS NULL
                      AND g.status = 'active' AND g.progress_method = 'frequency'))`,
    [userId],
  );
}

// Brings suggestions up to date, then returns the pending ones (newest day first).
export async function listPendingSuggestions(c: DbClient, userId: string, goalId?: string) {
  const timeZone = await findUserTimeZone(c, userId);
  const today = localDateIn(timeZone, new Date());
  await closeOutdatedSuggestions(c, userId, today);
  await createMissingSessionSuggestions(c, userId, timeZone, today);

  const params: unknown[] = [userId];
  let goalFilter = '';
  if (goalId) {
    params.push(goalId);
    goalFilter = 'AND goal_id = $2';
  }
  const result = await c.query<ProgressSuggestionRow>(
    `SELECT ${COLUMNS} FROM progress_suggestion
     WHERE user_id = $1 AND status = 'pending' ${goalFilter}
     ORDER BY local_date DESC, created_at DESC LIMIT 100`,
    params,
  );
  return result.rows;
}

async function lockSuggestion(c: DbClient, userId: string, id: string) {
  const result = await c.query<ProgressSuggestionRow>(
    `SELECT ${COLUMNS} FROM progress_suggestion WHERE user_id = $1 AND id = $2 FOR UPDATE`,
    [userId, id],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  if (row.status !== 'pending') throw conflict('already_decided', `This suggestion was ${row.status}.`);
  return row;
}

async function decide(
  c: DbClient,
  userId: string,
  id: string,
  status: string,
  entryId: string | null = null,
) {
  const result = await c.query<ProgressSuggestionRow>(
    `UPDATE progress_suggestion
     SET status = $3, resulting_entry_id = $4, decided_at = now(), version = version + 1, updated_at = now()
     WHERE user_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
    [userId, id, status, entryId],
  );
  return result.rows[0] as ProgressSuggestionRow;
}

// Accepting adds a normal, confirmed progress entry for that day. It is refused when the day
// already has a session or the goal changed, so a suggestion never doubles what the user logged.
export async function acceptSuggestion(
  c: DbClient,
  userId: string,
  id: string,
  input: { value?: number; note?: string | null },
) {
  const suggestion = await lockSuggestion(c, userId, id);
  const timeZone = await findUserTimeZone(c, userId);
  await closeOutdatedSuggestions(c, userId, localDateIn(timeZone, new Date()));
  const current = await c.query<{ status: string }>(
    'SELECT status FROM progress_suggestion WHERE user_id = $1 AND id = $2',
    [userId, id],
  );
  if (current.rows[0]?.status !== 'pending') {
    // Returned, not thrown, so the closed status is saved. The route turns it into a 409.
    return { closed: current.rows[0]?.status ?? 'stale' };
  }

  const entry = await insertProgressEntry(c, userId, {
    id: null,
    goal_id: suggestion.goal_id,
    method: 'frequency',
    value: input.value ?? suggestion.proposed.value,
    unit: 'times',
    task_id: null,
    occurred_at: new Date(suggestion.proposed.occurred_at),
    local_date: suggestion.local_date,
    note: input.note ?? null,
    device_id: null,
    suggestion_id: suggestion.id,
  });
  if (!entry) throw conflict('id_conflict', 'Could not record this entry.');
  return { suggestion: await decide(c, userId, id, 'accepted', entry.id), entry };
}

export async function rejectSuggestion(c: DbClient, userId: string, id: string) {
  await lockSuggestion(c, userId, id);
  return decide(c, userId, id, 'rejected');
}
