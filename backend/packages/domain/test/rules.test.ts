import { describe, expect, it } from 'vitest';
import { completedAtFor, goalRuleErrors, taskRuleErrors, wouldCreateCycle } from '../src/index.ts';

describe('goalRuleErrors', () => {
  it('accepts a simple task-based goal', () => {
    expect(goalRuleErrors({ progress_method: 'task' })).toEqual([]);
  });

  it('requires period and target for frequency goals', () => {
    const paths = goalRuleErrors({ progress_method: 'frequency' }).map((e) => e.path);
    expect(paths).toEqual(['frequency_period', 'progress_target']);
  });

  it('rejects a target date before the start date', () => {
    const errors = goalRuleErrors({
      progress_method: 'task',
      start_date: '2026-12-10',
      target_date: '2026-12-01',
    });
    expect(errors[0]?.path).toBe('target_date');
  });
});

describe('taskRuleErrors', () => {
  it('rejects a milestone without a goal', () => {
    expect(taskRuleErrors({ milestone_id: 'm1' })[0]?.path).toBe('milestone_id');
  });

  it('rejects a minimum chunk larger than the estimate', () => {
    expect(taskRuleErrors({ estimated_minutes: 30, min_chunk_minutes: 45 })[0]?.path).toBe(
      'min_chunk_minutes',
    );
  });
});

describe('wouldCreateCycle', () => {
  const edges = [
    { taskId: 'b', dependsOnId: 'a' },
    { taskId: 'c', dependsOnId: 'b' },
  ];

  it('allows a new dependency that keeps the graph acyclic', () => {
    expect(wouldCreateCycle(edges, 'd', ['c'])).toBe(false);
  });

  it('detects a direct loop', () => {
    expect(wouldCreateCycle(edges, 'a', ['b'])).toBe(true);
  });

  it('detects a longer loop', () => {
    expect(wouldCreateCycle(edges, 'a', ['c'])).toBe(true);
  });

  it('detects a task depending on itself', () => {
    expect(wouldCreateCycle([], 'a', ['a'])).toBe(true);
  });

  it('allows setting the same dependencies again', () => {
    expect(wouldCreateCycle(edges, 'c', ['b'])).toBe(false);
  });
});

describe('completedAtFor', () => {
  it('sets a time when status becomes done', () => {
    expect(completedAtFor('done', null)).toBeInstanceOf(Date);
  });

  it('keeps the original time when already done', () => {
    const earlier = new Date('2026-01-01T00:00:00Z');
    expect(completedAtFor('done', earlier)).toBe(earlier);
  });

  it('clears the time when reopened', () => {
    expect(completedAtFor('todo', new Date())).toBeNull();
  });
});
