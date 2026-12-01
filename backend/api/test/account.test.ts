import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runRetention } from '../src/modules/identity/retention.ts';
import { createDb, type Db } from '../src/platform/db.ts';
import { testEnv } from './env.ts';
import { createGoal, createTask, createTestApp, signedInClient } from './helpers.ts';

let t: Awaited<ReturnType<typeof createTestApp>>;
// The owner role, used only to move dates into the past (the API role cannot).
let owner: Db;

beforeAll(async () => {
  t = await createTestApp();
  owner = createDb(testEnv().migrationUrl);
});

afterAll(async () => {
  await t.app.close();
  await t.db.end();
  await owner.end();
});

async function makeDeletionOld(userId: string) {
  await owner.query("UPDATE app_user SET deletion_requested_at = now() - interval '31 days' WHERE id = $1", [
    userId,
  ]);
}

// Every row in every table with a user_id column that belongs to the user.
async function rowsOwnedBy(userId: string) {
  const tables = await owner.query<{ table_name: string }>(
    `SELECT DISTINCT table_name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'user_id'`,
  );
  let total = 0;
  for (const { table_name } of tables.rows) {
    const r = await owner.query(`SELECT count(*)::int AS n FROM "${table_name}" WHERE user_id = $1`, [
      userId,
    ]);
    total += r.rows[0].n;
  }
  const user = await owner.query('SELECT count(*)::int AS n FROM app_user WHERE id = $1', [userId]);
  return total + user.rows[0].n;
}

describe('data export', () => {
  it("exports the user's own rows from every table, and nobody else's", async () => {
    const alice = await signedInClient(t);
    const bob = await signedInClient(t);
    const goal = await createGoal(alice, { title: 'Alice goal' });
    await createTask(alice, { goal_id: goal.id, title: 'Alice task' });
    await createGoal(bob, { title: 'Bob goal' });

    const res = await alice.get('/v1/me/export');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="goalflow-export-/);
    const body = res.json();
    expect(body).toMatchObject({ format: 'goalflow-export', version: 1 });
    expect(body.data.goal.map((g: { title: string }) => g.title)).toEqual(['Alice goal']);
    expect(body.data.task.map((x: { title: string }) => x.title)).toEqual(['Alice task']);
    expect(Object.keys(body.data)).toEqual(expect.arrayContaining(['progress_entry', 'time_log', 'ai_job']));
  });
});

describe('account deletion', () => {
  it('hides the account at once, allows export and cancel, and blocks everything else', async () => {
    const alice = await signedInClient(t);
    await createGoal(alice);

    const scheduled = await alice.post('/v1/me/deletion', {});
    expect(scheduled.statusCode).toBe(200);
    expect(scheduled.json().status).toBe('pending_deletion');
    const eraseAfter = Date.parse(scheduled.json().erase_after);
    expect(eraseAfter - Date.now()).toBeGreaterThan(29 * 86_400_000);

    const blocked = await alice.get('/v1/goals');
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().code).toBe('account_pending_deletion');
    expect((await alice.get('/v1/me')).json().status).toBe('pending_deletion');
    expect((await alice.get('/v1/me/export')).statusCode).toBe(200);

    const cancelled = await alice.delete('/v1/me/deletion');
    expect(cancelled.json()).toMatchObject({ status: 'active', erase_after: null });
    expect((await alice.get('/v1/goals')).json().items).toHaveLength(1);
  });

  it('erases every row of an account only after 30 days', async () => {
    const alice = await signedInClient(t);
    const bob = await signedInClient(t);
    const goal = await createGoal(alice);
    await createTask(alice, { goal_id: goal.id });
    await createGoal(bob);
    const aliceId = (await alice.get('/v1/me')).json().id;
    const bobId = (await bob.get('/v1/me')).json().id;

    await alice.post('/v1/me/deletion', {});
    await runRetention(t.db);
    expect(await rowsOwnedBy(aliceId)).toBeGreaterThan(0);

    await makeDeletionOld(aliceId);
    const deleted: string[] = [];
    const result = await runRetention(t.db, async (subject) => {
      deleted.push(subject);
    });
    expect(result.erasedAccounts).toBeGreaterThanOrEqual(1);
    expect(deleted.length).toBeGreaterThanOrEqual(1);
    expect(await rowsOwnedBy(aliceId)).toBe(0);
    expect(await rowsOwnedBy(bobId)).toBeGreaterThan(0);
  });

  it('cannot erase an active account even if asked directly', async () => {
    const alice = await signedInClient(t);
    const id = (await alice.get('/v1/me')).json().id;
    const r = await t.db.query('SELECT erase_account($1) AS erased', [id]);
    expect(r.rows[0].erased).toBe(false);
    expect(await rowsOwnedBy(id)).toBeGreaterThan(0);
  });

  it('erases finished AI jobs after 30 days and keeps recent ones', async () => {
    const alice = await signedInClient(t);
    const goal = await createGoal(alice);
    const job = (
      await alice.post('/v1/ai/jobs', { job_type: 'plan_goal', input: { goal_id: goal.id } })
    ).json();
    await alice.post(`/v1/ai/jobs/${job.id}/cancel`, {});
    await runRetention(t.db);
    expect((await alice.get(`/v1/ai/jobs/${job.id}`)).statusCode).toBe(200);

    await owner.query("UPDATE ai_job SET finished_at = now() - interval '31 days' WHERE id = $1", [job.id]);
    await runRetention(t.db);
    expect((await alice.get(`/v1/ai/jobs/${job.id}`)).statusCode).toBe(404);
  });
});
