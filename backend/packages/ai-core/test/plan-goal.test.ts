import { describe, expect, it } from 'vitest';
import { buildPlanGoalMessages, validatePlanGoalOutput } from '../src/index.ts';

const task = (ref: string, dependsOn: string[] = [], minutes = 60) => ({
  ref,
  title: `Task ${ref}`,
  estimated_minutes: minutes,
  priority: 3,
  depends_on: dependsOn,
});
const plan = (tasks: object[]) => JSON.stringify({ clarified_outcome: 'Outcome', assumptions: [], tasks });

describe('validatePlanGoalOutput', () => {
  it('accepts a valid plan', () => {
    expect(validatePlanGoalOutput(plan([task('t1'), task('t2', ['t1'])])).ok).toBe(true);
  });

  it('rejects text that is not JSON', () => {
    expect(validatePlanGoalOutput('Sure! Here is your plan')).toMatchObject({ ok: false, stage: 'json' });
  });

  it('rejects oversized output', () => {
    expect(validatePlanGoalOutput('x'.repeat(70_000))).toMatchObject({ ok: false, stage: 'size' });
  });

  it('rejects extra fields and out-of-range estimates', () => {
    const extra = JSON.stringify({
      clarified_outcome: 'x',
      assumptions: [],
      tasks: [task('t1')],
      delete_all: true,
    });
    expect(validatePlanGoalOutput(extra)).toMatchObject({ ok: false, stage: 'schema' });
    expect(validatePlanGoalOutput(plan([task('t1', [], 5000)]))).toMatchObject({
      ok: false,
      stage: 'schema',
    });
  });

  it('rejects unknown refs, duplicates, and loops', () => {
    expect(validatePlanGoalOutput(plan([task('t1', ['t9'])]))).toMatchObject({ stage: 'semantic' });
    expect(validatePlanGoalOutput(plan([task('t1'), task('t1')]))).toMatchObject({ stage: 'semantic' });
    expect(validatePlanGoalOutput(plan([task('t1', ['t2']), task('t2', ['t1'])]))).toMatchObject({
      stage: 'semantic',
      errors: ['dependency cycle'],
    });
  });
});

describe('buildPlanGoalMessages', () => {
  it('passes the goal as data in the user message and skips empty fields', () => {
    const messages = buildPlanGoalMessages({
      goal: { title: 'Learn Spanish', description: null, goal_type: 'learning', target_date: '2027-03-01' },
      existing_task_titles: ['Buy a textbook'],
      max_daily_work_minutes: 120,
    });
    expect(messages[0]?.role).toBe('system');
    expect(messages[1]?.content).toContain('Goal: Learn Spanish');
    expect(messages[1]?.content).toContain('Existing tasks: Buy a textbook');
    expect(messages[1]?.content).not.toContain('Details:');
  });
});
