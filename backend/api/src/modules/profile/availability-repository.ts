import { maskToWeekdays, weekdaysToMask, type Weekday } from '@goalflow/domain';
import type { AvailabilityExceptionCreate, AvailabilityRuleCreate } from '@goalflow/schemas';
import type { DbClient } from '../../platform/db.ts';
import { updateSet } from '../../platform/http.ts';

type RuleDbRow = {
  id: string;
  kind: string;
  weekdays: number;
  start_time: string;
  end_time: string;
  valid_from: string | null;
  valid_to: string | null;
  label: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
};

export type RuleRow = Omit<RuleDbRow, 'weekdays'> & { weekdays: Weekday[] };

export type RuleValues = {
  kind?: string;
  weekdays?: Weekday[];
  start_time?: string;
  end_time?: string;
  valid_from?: string | null;
  valid_to?: string | null;
  label?: string | null;
};

const RULE_COLUMNS = `id, kind, weekdays, start_time, end_time, valid_from, valid_to, label,
  version, created_at, updated_at, deleted_at`;

// The API uses day names; the database stores a bitmask.
function toRule(row: RuleDbRow): RuleRow {
  return { ...row, weekdays: maskToWeekdays(row.weekdays) };
}

function toDbValues(values: RuleValues): Record<string, unknown> {
  const { weekdays, ...rest } = values;
  return weekdays === undefined ? rest : { ...rest, weekdays: weekdaysToMask(weekdays) };
}

export async function listRules(c: DbClient, userId: string): Promise<RuleRow[]> {
  const result = await c.query<RuleDbRow>(
    `SELECT ${RULE_COLUMNS} FROM availability_rule
     WHERE user_id = $1 AND deleted_at IS NULL ORDER BY start_time, created_at, id`,
    [userId],
  );
  return result.rows.map(toRule);
}

export async function findRule(
  c: DbClient,
  userId: string,
  id: string,
  opts: { includeDeleted?: boolean; forUpdate?: boolean } = {},
): Promise<RuleRow | undefined> {
  const deleted = opts.includeDeleted ? '' : 'AND deleted_at IS NULL';
  const result = await c.query<RuleDbRow>(
    `SELECT ${RULE_COLUMNS} FROM availability_rule
     WHERE user_id = $1 AND id = $2 ${deleted} ${opts.forUpdate ? 'FOR UPDATE' : ''}`,
    [userId, id],
  );
  return result.rows[0] ? toRule(result.rows[0]) : undefined;
}

export async function insertRule(
  c: DbClient,
  userId: string,
  input: AvailabilityRuleCreate,
): Promise<RuleRow | undefined> {
  const result = await c.query<RuleDbRow>(
    `INSERT INTO availability_rule (id, user_id, kind, weekdays, start_time, end_time, valid_from, valid_to, label)
     VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (id) DO NOTHING
     RETURNING ${RULE_COLUMNS}`,
    [
      input.id ?? null,
      userId,
      input.kind,
      weekdaysToMask(input.weekdays),
      input.start_time,
      input.end_time,
      input.valid_from ?? null,
      input.valid_to ?? null,
      input.label ?? null,
    ],
  );
  return result.rows[0] ? toRule(result.rows[0]) : undefined;
}

export async function updateRule(
  c: DbClient,
  userId: string,
  id: string,
  expectedVersion: number,
  changes: RuleValues,
): Promise<RuleRow | undefined> {
  const set = updateSet(toDbValues(changes), 4);
  const result = await c.query<RuleDbRow>(
    `UPDATE availability_rule SET ${set.sql}${set.sql ? ', ' : ''}version = version + 1
     WHERE user_id = $1 AND id = $2 AND version = $3 AND deleted_at IS NULL
     RETURNING ${RULE_COLUMNS}`,
    [userId, id, expectedVersion, ...set.values],
  );
  return result.rows[0] ? toRule(result.rows[0]) : undefined;
}

export async function softDeleteRule(c: DbClient, userId: string, id: string): Promise<RuleRow | undefined> {
  const result = await c.query<RuleDbRow>(
    `UPDATE availability_rule SET deleted_at = now(), version = version + 1
     WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING ${RULE_COLUMNS}`,
    [userId, id],
  );
  return result.rows[0] ? toRule(result.rows[0]) : undefined;
}

export type ExceptionRow = {
  id: string;
  on_date: string;
  kind: string;
  start_time: string | null;
  end_time: string | null;
  label: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
};

const EXCEPTION_COLUMNS = `id, on_date, kind, start_time, end_time, label, version, created_at, updated_at, deleted_at`;

export async function listExceptions(
  c: DbClient,
  userId: string,
  range: { from?: string; to?: string },
): Promise<ExceptionRow[]> {
  const params: unknown[] = [userId];
  const where = ['user_id = $1', 'deleted_at IS NULL'];
  if (range.from) {
    params.push(range.from);
    where.push(`on_date >= $${params.length}`);
  }
  if (range.to) {
    params.push(range.to);
    where.push(`on_date <= $${params.length}`);
  }
  const result = await c.query<ExceptionRow>(
    `SELECT ${EXCEPTION_COLUMNS} FROM availability_exception
     WHERE ${where.join(' AND ')} ORDER BY on_date, start_time NULLS FIRST, id LIMIT 500`,
    params,
  );
  return result.rows;
}

export async function findException(
  c: DbClient,
  userId: string,
  id: string,
): Promise<ExceptionRow | undefined> {
  const result = await c.query<ExceptionRow>(
    `SELECT ${EXCEPTION_COLUMNS} FROM availability_exception WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [userId, id],
  );
  return result.rows[0];
}

export async function insertException(
  c: DbClient,
  userId: string,
  input: AvailabilityExceptionCreate,
): Promise<ExceptionRow | undefined> {
  const result = await c.query<ExceptionRow>(
    `INSERT INTO availability_exception (id, user_id, on_date, kind, start_time, end_time, label)
     VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7)
     ON CONFLICT (id) DO NOTHING
     RETURNING ${EXCEPTION_COLUMNS}`,
    [
      input.id ?? null,
      userId,
      input.on_date,
      input.kind,
      input.start_time ?? null,
      input.end_time ?? null,
      input.label ?? null,
    ],
  );
  return result.rows[0];
}

export async function softDeleteException(
  c: DbClient,
  userId: string,
  id: string,
): Promise<ExceptionRow | undefined> {
  const result = await c.query<ExceptionRow>(
    `UPDATE availability_exception SET deleted_at = now(), version = version + 1
     WHERE user_id = $1 AND id = $2 AND deleted_at IS NULL RETURNING ${EXCEPTION_COLUMNS}`,
    [userId, id],
  );
  return result.rows[0];
}
