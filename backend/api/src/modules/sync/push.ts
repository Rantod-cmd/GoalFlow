import { completedAtFor, taskRuleErrors } from '@goalflow/domain';
import { syncMutationSchema, syncTaskFieldsSchema, type SyncMutation } from '@goalflow/schemas';
import { withUserTransaction, type Db, type DbClient } from '../../platform/db.ts';
import { AppError, validationFailed, QUOTA_ERROR_CODE } from '../../platform/errors.ts';
import { resolvePlacement } from '../goals/task-placement.ts';
import * as tasks from '../goals/task-repository.ts';
import { addProgressEntry, voidProgressEntry } from '../progress/progress-service.ts';
import { addTimeLog, voidTimeLog } from '../progress/time-log-service.ts';
import { recordCompletion } from '../learning/learning-service.ts';

export type MutationResult = {
  mutation_id: string | null;
  outcome: 'applied' | 'conflict' | 'rejected' | 'error';
  code?: string;
  errors?: { path: string; message: string }[];
  row?: unknown;
};

// True when the stored value equals the value a device sent. Timestamps are compared as instants.
function sameValue(stored: unknown, sent: unknown): boolean {
  if (stored === null || stored === undefined) return sent === null || sent === undefined;
  if (stored instanceof Date)
    return typeof sent === 'string' && new Date(sent).getTime() === stored.getTime();
  return stored === sent;
}

// Applies a task field change made offline. Each field carries the value the device saw ("from")
// and the new value ("to"). A field changed elsewhere in the meantime is a conflict: nothing is
// applied and the device gets the current task so the user can choose.
async function applyTaskUpdate(
  c: DbClient,
  userId: string,
  m: Extract<SyncMutation, { type: 'task.update' }>,
): Promise<MutationResult> {
  const current = await tasks.findTask(c, userId, m.id, { includeDeleted: true, forUpdate: true });
  if (!current) throw new AppError(404, 'not_found', 'Not found');
  if (current.deleted_at)
    return { mutation_id: m.mutation_id, outcome: 'conflict', code: 'entity_deleted', row: current };

  const wanted = Object.fromEntries(Object.entries(m.changes).map(([field, change]) => [field, change.to]));
  const parsed = syncTaskFieldsSchema.safeParse(wanted);
  if (!parsed.success) {
    throw validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }

  const values: tasks.TaskValues = {};
  for (const [field, change] of Object.entries(m.changes)) {
    const stored = current[field as keyof tasks.TaskRow];
    if (sameValue(stored, change.to)) continue;
    if (!sameValue(stored, change.from)) {
      return { mutation_id: m.mutation_id, outcome: 'conflict', code: 'field_changed', row: current };
    }
    Object.assign(values, { [field]: parsed.data[field as keyof typeof parsed.data] });
  }

  if (Object.keys(values).length === 0)
    return { mutation_id: m.mutation_id, outcome: 'applied', row: current };

  const fieldErrors = taskRuleErrors({ ...current, ...values });
  if (fieldErrors.length > 0) throw validationFailed(fieldErrors);
  if (values.status) values.completed_at = completedAtFor(values.status, current.completed_at);

  await tasks.updateTask(c, userId, m.id, current.version, values);
  if (values.status === 'done' && current.status !== 'done') await recordCompletion(c, userId, m.id);
  return { mutation_id: m.mutation_id, outcome: 'applied', row: await tasks.findTask(c, userId, m.id) };
}

async function applyTaskInsert(
  c: DbClient,
  userId: string,
  m: Extract<SyncMutation, { type: 'task.insert' }>,
): Promise<MutationResult> {
  const existing = await tasks.findTask(c, userId, m.data.id, { includeDeleted: true });
  if (existing) return { mutation_id: m.mutation_id, outcome: 'applied', row: existing };

  const placement = await resolvePlacement(
    c,
    userId,
    { goal_id: m.data.goal_id ?? null, milestone_id: null, parent_task_id: null },
    null,
  );
  const id = await tasks.insertTask(c, userId, m.data.id, { ...m.data, ...placement });
  if (!id) throw new AppError(409, 'id_conflict', 'Conflict');
  return { mutation_id: m.mutation_id, outcome: 'applied', row: await tasks.findTask(c, userId, id) };
}

async function applyMutation(
  c: DbClient,
  userId: string,
  deviceId: string,
  m: SyncMutation,
): Promise<MutationResult> {
  const applied = (row: unknown): MutationResult => ({ mutation_id: m.mutation_id, outcome: 'applied', row });

  switch (m.type) {
    case 'task.update':
      return applyTaskUpdate(c, userId, m);
    case 'task.insert':
      return applyTaskInsert(c, userId, m);
    case 'progress_entry.insert':
      return applied((await addProgressEntry(c, userId, m.data, deviceId)).entry);
    case 'progress_entry.void':
      return applied(await voidProgressEntry(c, userId, m.id, m.reason));
    case 'time_log.insert':
      return applied((await addTimeLog(c, userId, m.data, deviceId)).log);
    case 'time_log.void':
      return applied(await voidTimeLog(c, userId, m.id, m.reason));
  }
}

function isConstraintError(err: unknown): boolean {
  const code = (err as { code?: string }).code;
  return typeof code === 'string' && (code.startsWith('23') || code === QUOTA_ERROR_CODE);
}

// Id of a mutation for its result, also when the mutation itself is invalid.
function mutationIdOf(raw: unknown): string | null {
  const id = (raw as { mutation_id?: unknown })?.mutation_id;
  return typeof id === 'string' ? id : null;
}

// Processes one mutation inside the batch transaction, behind its own savepoint. The mutation id
// is recorded with the change, so a retry returns the stored result instead of applying it again.
// An unexpected error undoes only this mutation and is not recorded: the device retries it later.
async function processOne(
  c: DbClient,
  userId: string,
  deviceId: string,
  raw: unknown,
): Promise<MutationResult> {
  const parsed = syncMutationSchema.safeParse(raw);
  if (!parsed.success) {
    return { mutation_id: mutationIdOf(raw), outcome: 'rejected', code: 'invalid_mutation' };
  }
  const m = parsed.data;

  await c.query('SAVEPOINT mutation');
  try {
    const claimed = await c.query(
      `INSERT INTO sync_mutation (user_id, mutation_id, device_id, mutation_type, outcome)
       VALUES ($1, $2, $3, $4, 'pending') ON CONFLICT DO NOTHING RETURNING mutation_id`,
      [userId, m.mutation_id, deviceId, m.type],
    );
    if (claimed.rowCount === 0) {
      const stored = await c.query<{ response: MutationResult }>(
        'SELECT response FROM sync_mutation WHERE user_id = $1 AND mutation_id = $2',
        [userId, m.mutation_id],
      );
      await c.query('RELEASE SAVEPOINT mutation');
      return stored.rows[0]?.response as MutationResult;
    }

    let result: MutationResult;
    await c.query('SAVEPOINT apply_mutation');
    try {
      result = await applyMutation(c, userId, deviceId, m);
      await c.query('RELEASE SAVEPOINT apply_mutation');
    } catch (err) {
      if (!(err instanceof AppError) && !isConstraintError(err)) throw err;
      await c.query('ROLLBACK TO SAVEPOINT apply_mutation');
      result =
        err instanceof AppError
          ? { mutation_id: m.mutation_id, outcome: 'rejected', code: err.code, errors: err.extra.errors }
          : { mutation_id: m.mutation_id, outcome: 'rejected', code: 'constraint_violation' };
    }

    await c.query(
      'UPDATE sync_mutation SET outcome = $3, response = $4 WHERE user_id = $1 AND mutation_id = $2',
      [userId, m.mutation_id, result.outcome, JSON.stringify(result)],
    );
    await c.query('RELEASE SAVEPOINT mutation');
    return result;
  } catch {
    await c.query('ROLLBACK TO SAVEPOINT mutation');
    await c.query('RELEASE SAVEPOINT mutation');
    return { mutation_id: m.mutation_id, outcome: 'error', code: 'retry_later' };
  }
}

// Processes a device's mutations in order, in one transaction (one per mutation was too slow for
// the 100-mutation target, H3). Each mutation still succeeds or fails on its own. After an
// unexpected error, later mutations may depend on the failed one (for example a time log for a
// task that was not created), so they are returned unprocessed and the device retries them in
// order. If the transaction itself fails, nothing was recorded and every mutation is retried.
export async function processBatch(
  db: Db,
  userId: string,
  deviceId: string,
  raws: unknown[],
): Promise<MutationResult[]> {
  try {
    return await withUserTransaction(db, userId, async (c) => {
      const results: MutationResult[] = [];
      let stopped = false;
      for (const raw of raws) {
        if (stopped) {
          results.push({ mutation_id: mutationIdOf(raw), outcome: 'error', code: 'not_processed' });
          continue;
        }
        const result = await processOne(c, userId, deviceId, raw);
        results.push(result);
        if (result.outcome === 'error') stopped = true;
      }
      return results;
    });
  } catch {
    return raws.map((raw) => ({ mutation_id: mutationIdOf(raw), outcome: 'error', code: 'retry_later' }));
  }
}
