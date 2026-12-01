import { DEFAULT_BREAK_MINUTES, DEFAULT_FOCUS_BLOCK_MINUTES } from '@goalflow/domain';
import type { ProfilePut } from '@goalflow/schemas';
import type { DbClient } from '../../platform/db.ts';

export type ProfileRow = {
  timezone: string;
  wake_time: string | null;
  sleep_time: string | null;
  max_daily_work_minutes: number;
  focus_block_minutes: number;
  break_minutes: number;
  slot_minutes: number;
  learning_enabled: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
};

const COLUMNS = `timezone, wake_time, sleep_time, max_daily_work_minutes, focus_block_minutes, break_minutes,
  slot_minutes, learning_enabled, version, created_at, updated_at`;

// Fills in defaults for fields a PUT may leave out.
export function withDefaults(input: ProfilePut) {
  return {
    timezone: input.timezone,
    max_daily_work_minutes: input.max_daily_work_minutes,
    wake_time: input.wake_time ?? null,
    sleep_time: input.sleep_time ?? null,
    focus_block_minutes: input.focus_block_minutes ?? DEFAULT_FOCUS_BLOCK_MINUTES,
    break_minutes: input.break_minutes ?? DEFAULT_BREAK_MINUTES,
    slot_minutes: input.slot_minutes ?? 15,
    learning_enabled: input.learning_enabled ?? true,
  };
}

type FullProfile = ReturnType<typeof withDefaults>;

export async function findProfile(
  c: DbClient,
  userId: string,
  forUpdate = false,
): Promise<ProfileRow | undefined> {
  const result = await c.query<ProfileRow>(
    `SELECT ${COLUMNS} FROM user_profile WHERE user_id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`,
    [userId],
  );
  return result.rows[0];
}

const VALUE_ORDER = [
  'timezone',
  'max_daily_work_minutes',
  'wake_time',
  'sleep_time',
  'focus_block_minutes',
  'break_minutes',
  'slot_minutes',
  'learning_enabled',
] as const;

// Returns undefined if another request created the profile first.
export async function insertProfile(
  c: DbClient,
  userId: string,
  p: FullProfile,
): Promise<ProfileRow | undefined> {
  const result = await c.query<ProfileRow>(
    `INSERT INTO user_profile (user_id, ${VALUE_ORDER.join(', ')})
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (user_id) DO NOTHING
     RETURNING ${COLUMNS}`,
    [userId, ...VALUE_ORDER.map((key) => p[key])],
  );
  return result.rows[0];
}

export async function replaceProfile(
  c: DbClient,
  userId: string,
  expectedVersion: number,
  p: FullProfile,
): Promise<ProfileRow | undefined> {
  const set = VALUE_ORDER.map((key, i) => `${key} = $${i + 3}`).join(', ');
  const result = await c.query<ProfileRow>(
    `UPDATE user_profile SET ${set}, version = version + 1
     WHERE user_id = $1 AND version = $2
     RETURNING ${COLUMNS}`,
    [userId, expectedVersion, ...VALUE_ORDER.map((key) => p[key])],
  );
  return result.rows[0];
}
