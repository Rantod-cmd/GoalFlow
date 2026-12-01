import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withUserTransaction, type Db } from '../src/platform/db.ts';
import { testEnv } from './env.ts';
import { createUser } from './helpers.ts';

// Cross-account tests (roadmap F10). Each user-owned table gets the same checks:
// user B cannot read, change, delete, or create rows that belong to user A.
// Add every new user-owned table to OWNED_TABLES (parents before children).

const ids = {
  goal: randomUUID(),
  milestone: randomUUID(),
  task1: randomUUID(),
  task2: randomUUID(),
  plan: randomUUID(),
  job: randomUUID(),
};

type OwnedTable = {
  name: string;
  insertFor: (userId: string) => { sql: string; params: unknown[] };
  // null when the API role has no UPDATE / DELETE permission on the table at all.
  updateSql: string | null;
  canDelete: boolean;
};

const OWNED_TABLES: OwnedTable[] = [
  {
    name: 'device',
    insertFor: (userId) => ({
      sql: "INSERT INTO device (user_id, platform, display_name) VALUES ($1, 'windows', 'PC')",
      params: [userId],
    }),
    updateSql: "UPDATE device SET display_name = 'hacked' WHERE user_id = $1",
    canDelete: true,
  },
  {
    name: 'user_profile',
    insertFor: (userId) => ({
      sql: "INSERT INTO user_profile (user_id, timezone, max_daily_work_minutes) VALUES ($1, 'Asia/Bangkok', 360)",
      params: [userId],
    }),
    updateSql: 'UPDATE user_profile SET max_daily_work_minutes = 960 WHERE user_id = $1',
    canDelete: true,
  },
  {
    name: 'goal',
    insertFor: (userId) => ({
      sql: "INSERT INTO goal (id, user_id, title, goal_type, progress_method) VALUES ($1, $2, 'G', 'project', 'task')",
      params: [ids.goal, userId],
    }),
    updateSql: "UPDATE goal SET title = 'hacked' WHERE user_id = $1",
    canDelete: false,
  },
  {
    name: 'milestone',
    insertFor: (userId) => ({
      sql: "INSERT INTO milestone (id, user_id, goal_id, title) VALUES ($1, $2, $3, 'M')",
      params: [ids.milestone, userId, ids.goal],
    }),
    updateSql: "UPDATE milestone SET title = 'hacked' WHERE user_id = $1",
    canDelete: false,
  },
  {
    name: 'task',
    insertFor: (userId) => ({
      sql: "INSERT INTO task (id, user_id, goal_id, title) VALUES ($1, $3, $4, 'T1'), ($2, $3, $4, 'T2')",
      params: [ids.task1, ids.task2, userId, ids.goal],
    }),
    updateSql: "UPDATE task SET status = 'done' WHERE user_id = $1",
    canDelete: false,
  },
  {
    name: 'task_dependency',
    insertFor: (userId) => ({
      sql: 'INSERT INTO task_dependency (user_id, task_id, depends_on_task_id) VALUES ($1, $2, $3)',
      params: [userId, ids.task2, ids.task1],
    }),
    updateSql: null,
    canDelete: true,
  },
  {
    name: 'availability_rule',
    insertFor: (userId) => ({
      sql: "INSERT INTO availability_rule (user_id, kind, weekdays, start_time, end_time) VALUES ($1, 'work_window', 31, '09:00', '17:00')",
      params: [userId],
    }),
    updateSql: "UPDATE availability_rule SET end_time = '23:00' WHERE user_id = $1",
    canDelete: false,
  },
  {
    name: 'availability_exception',
    insertFor: (userId) => ({
      sql: "INSERT INTO availability_exception (user_id, on_date, kind) VALUES ($1, '2026-12-31', 'day_off')",
      params: [userId],
    }),
    updateSql: "UPDATE availability_exception SET kind = 'day_off' WHERE user_id = $1",
    canDelete: false,
  },
  {
    name: 'progress_entry',
    insertFor: (userId) => ({
      sql: `INSERT INTO progress_entry (user_id, goal_id, method, value, unit, occurred_at, local_date)
            VALUES ($1, $2, 'frequency', 1, 'times', now(), current_date)`,
      params: [userId, ids.goal],
    }),
    updateSql: "UPDATE progress_entry SET voided_at = now(), void_reason = 'hacked' WHERE user_id = $1",
    canDelete: false,
  },
  {
    name: 'time_log',
    insertFor: (userId) => ({
      sql: "INSERT INTO time_log (user_id, task_id, started_at, entry_method) VALUES ($1, $2, now(), 'timer')",
      params: [userId, ids.task1],
    }),
    updateSql: "UPDATE time_log SET voided_at = now(), void_reason = 'hacked' WHERE user_id = $1",
    canDelete: false,
  },
  {
    name: 'sync_tombstone',
    insertFor: (userId) => ({
      sql: "INSERT INTO sync_tombstone (user_id, entity, entity_key) VALUES ($1, 'task_dependency', '{}')",
      params: [userId],
    }),
    updateSql: null,
    canDelete: false,
  },
  {
    name: 'sync_mutation',
    insertFor: (userId) => ({
      sql: "INSERT INTO sync_mutation (user_id, mutation_id, device_id, mutation_type, outcome) VALUES ($1, gen_random_uuid(), gen_random_uuid(), 'task.update', 'applied')",
      params: [userId],
    }),
    updateSql: "UPDATE sync_mutation SET outcome = 'rejected' WHERE user_id = $1",
    canDelete: false,
  },
  {
    name: 'schedule_plan',
    insertFor: (userId) => ({
      sql: `INSERT INTO schedule_plan (id, user_id, range_start, range_end, range_start_at, range_end_at, status, mode,
              input_fingerprint, scheduler_version, explanation)
            VALUES ($1, $2, '2030-01-07', '2030-01-07', '2030-01-06T17:00:00Z', '2030-01-07T17:00:00Z',
              'accepted', 'new', 'x', 'test', '{}')`,
      params: [ids.plan, userId],
    }),
    updateSql: "UPDATE schedule_plan SET status = 'rejected' WHERE user_id = $1",
    canDelete: false,
  },
  {
    name: 'schedule_item',
    insertFor: (userId) => ({
      sql: `INSERT INTO schedule_item (user_id, plan_id, task_id, kind, start_at, end_at)
            VALUES ($1, $2, $3, 'work', '2030-01-07T02:00:00Z', '2030-01-07T02:50:00Z')`,
      params: [userId, ids.plan, ids.task1],
    }),
    updateSql: 'UPDATE schedule_item SET locked = true WHERE user_id = $1',
    canDelete: false,
  },
  {
    name: 'schedule_issue',
    insertFor: (userId) => ({
      sql: "INSERT INTO schedule_issue (user_id, plan_id, code) VALUES ($1, $2, 'no_capacity')",
      params: [userId, ids.plan],
    }),
    updateSql: null,
    canDelete: false,
  },
  {
    name: 'ai_job',
    insertFor: (userId) => ({
      sql: `INSERT INTO ai_job (id, user_id, job_type, input_ref, input_fingerprint, idempotency_key)
            VALUES ($1, $2, 'plan_goal', '{}', 'x', gen_random_uuid()::text)`,
      params: [ids.job, userId],
    }),
    updateSql: "UPDATE ai_job SET status = 'cancelled' WHERE user_id = $1",
    canDelete: false,
  },
  {
    name: 'ai_result',
    insertFor: (userId) => ({
      sql: `INSERT INTO ai_result (user_id, job_id, output_schema, output, provider, model)
            VALUES ($1, $2, 'plan_goal.v1', '{}', 'fake', 'm')`,
      params: [userId, ids.job],
    }),
    updateSql: "UPDATE ai_result SET review_status = 'accepted' WHERE user_id = $1",
    canDelete: false,
  },
  {
    name: 'learning_observation',
    insertFor: (userId) => ({
      sql: `INSERT INTO learning_observation (user_id, task_id, estimated_minutes, actual_minutes, completed_at,
              local_hour, weekday)
            VALUES ($1, $2, 60, 90, now(), 9, 'mon')`,
      params: [userId, ids.task1],
    }),
    updateSql: null,
    canDelete: true,
  },
  {
    name: 'automation_permission',
    insertFor: (userId) => ({
      sql: 'INSERT INTO automation_permission (user_id) VALUES ($1)',
      params: [userId],
    }),
    updateSql: 'UPDATE automation_permission SET horizon_days = 3 WHERE user_id = $1',
    canDelete: false,
  },
  {
    name: 'change_audit',
    insertFor: (userId) => ({
      sql: "INSERT INTO change_audit (user_id, actor, entity_type, entity_id, action) VALUES ($1, 'user', 'x', $1, 'y')",
      params: [userId],
    }),
    updateSql: null,
    canDelete: false,
  },
  {
    name: 'progress_suggestion',
    insertFor: (userId) => ({
      sql: `INSERT INTO progress_suggestion (user_id, goal_id, kind, local_date, proposed)
            VALUES ($1, $2, 'missing_session', current_date, '{"value": 1}')`,
      params: [userId, ids.goal],
    }),
    updateSql: "UPDATE progress_suggestion SET status = 'rejected', decided_at = now() WHERE user_id = $1",
    canDelete: false,
  },
];

let db: Db;
let userA: string;
let userB: string;

beforeAll(async () => {
  db = createDb(testEnv().apiUrl);
  userA = await createUser(db);
  userB = await createUser(db);

  for (const table of OWNED_TABLES) {
    const insert = table.insertFor(userA);
    await withUserTransaction(db, userA, (c) => c.query(insert.sql, insert.params));
  }
});

afterAll(async () => {
  await db.end();
});

function asUser<T>(userId: string, work: Parameters<typeof withUserTransaction<T>>[2]) {
  return withUserTransaction(db, userId, work);
}

describe.each(OWNED_TABLES)('$name isolation', (table) => {
  it('owner can read their own rows', async () => {
    const rows = await asUser(userA, (c) =>
      c.query(`SELECT * FROM ${table.name} WHERE user_id = $1`, [userA]),
    );
    expect(rows.rowCount).toBeGreaterThan(0);
  });

  it("another user cannot read the owner's rows", async () => {
    const rows = await asUser(userB, (c) => c.query(`SELECT * FROM ${table.name}`));
    expect(rows.rowCount).toBe(0);
  });

  it("another user cannot update the owner's rows", async () => {
    if (table.updateSql === null) {
      await expect(
        asUser(userB, (c) =>
          c.query(`UPDATE ${table.name} SET user_id = user_id WHERE user_id = $1`, [userA]),
        ),
      ).rejects.toThrow(/permission denied/);
      return;
    }
    const result = await asUser(userB, (c) => c.query(table.updateSql as string, [userA]));
    expect(result.rowCount).toBe(0);
  });

  it("another user cannot delete the owner's rows", async () => {
    const remove = (c: Parameters<Parameters<typeof asUser>[1]>[0]) =>
      c.query(`DELETE FROM ${table.name} WHERE user_id = $1`, [userA]);

    if (!table.canDelete) {
      await expect(asUser(userB, remove)).rejects.toThrow(/permission denied/);
      return;
    }
    const result = await asUser(userB, remove);
    expect(result.rowCount).toBe(0);

    const stillThere = await asUser(userA, (c) => c.query(`SELECT 1 FROM ${table.name}`));
    expect(stillThere.rowCount).toBeGreaterThan(0);
  });

  it('another user cannot create a row owned by the owner', async () => {
    const insert = table.insertFor(userA);
    await expect(asUser(userB, (c) => c.query(insert.sql, insert.params))).rejects.toThrow(
      /row-level security/,
    );
  });

  it('a query without a user context sees nothing', async () => {
    const rows = await db.query(`SELECT * FROM ${table.name}`);
    expect(rows.rowCount).toBe(0);
  });
});

describe("linking to another user's rows", () => {
  // Composite foreign keys (user_id, parent_id) reject these even if application code had a bug.
  it("rejects a milestone under another user's goal", async () => {
    await expect(
      asUser(userB, (c) =>
        c.query("INSERT INTO milestone (user_id, goal_id, title) VALUES ($1, $2, 'x')", [userB, ids.goal]),
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it("rejects a task under another user's goal or parent task", async () => {
    await expect(
      asUser(userB, (c) =>
        c.query("INSERT INTO task (user_id, goal_id, title) VALUES ($1, $2, 'x')", [userB, ids.goal]),
      ),
    ).rejects.toThrow(/foreign key/);
    await expect(
      asUser(userB, (c) =>
        c.query("INSERT INTO task (user_id, parent_task_id, title) VALUES ($1, $2, 'x')", [userB, ids.task1]),
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it("rejects a dependency on another user's task", async () => {
    const own = randomUUID();
    await asUser(userB, (c) =>
      c.query("INSERT INTO task (id, user_id, title) VALUES ($1, $2, 'mine')", [own, userB]),
    );
    await expect(
      asUser(userB, (c) =>
        c.query('INSERT INTO task_dependency (user_id, task_id, depends_on_task_id) VALUES ($1, $2, $3)', [
          userB,
          own,
          ids.task1,
        ]),
      ),
    ).rejects.toThrow(/foreign key/);
  });
});

describe('app_user isolation', () => {
  it('a user only sees their own account row', async () => {
    const rows = await asUser(userB, (c) => c.query<{ id: string }>('SELECT id FROM app_user'));
    expect(rows.rows.map((r) => r.id)).toEqual([userB]);
  });

  it("a user cannot change another user's account", async () => {
    const result = await asUser(userB, (c) =>
      c.query("UPDATE app_user SET status = 'deleted' WHERE id = $1", [userA]),
    );
    expect(result.rowCount).toBe(0);
  });

  it('the API role cannot insert or delete accounts directly', async () => {
    await expect(
      asUser(userB, (c) => c.query("INSERT INTO app_user (auth_subject) VALUES ('forged')")),
    ).rejects.toThrow(/permission denied/);
    await expect(asUser(userB, (c) => c.query('DELETE FROM app_user'))).rejects.toThrow(/permission denied/);
  });
});
