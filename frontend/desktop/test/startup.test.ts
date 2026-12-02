import { describe, expect, it } from 'vitest';
import { existingApiAction, MAX_API_RESTARTS, shouldRestartApi } from '../src/local-server.ts';
import { registrationRetryDelay } from '../src/worker-host.ts';

describe('device registration retry', () => {
  it('starts at 5 seconds and doubles', () => {
    expect([0, 1, 2, 3, 4, 5].map(registrationRetryDelay)).toEqual([
      5_000, 10_000, 20_000, 40_000, 80_000, 160_000,
    ]);
  });

  it('never waits more than 5 minutes', () => {
    expect(registrationRetryDelay(6)).toBe(300_000);
    expect(registrationRetryDelay(50)).toBe(300_000);
  });
});

describe('local mode: API already running at startup', () => {
  it('starts a new API when nothing answers', () => {
    expect(existingApiAction(false, null, 'GoalFlow.exe')).toBe('start');
    expect(existingApiAction(false, 'GoalFlow.exe', 'GoalFlow.exe')).toBe('start');
  });

  it('replaces an API left over from an earlier run of this app', () => {
    expect(existingApiAction(true, 'GoalFlow.exe', 'GoalFlow.exe')).toBe('replace');
    expect(existingApiAction(true, 'goalflow.EXE', 'GoalFlow.exe')).toBe('replace');
  });

  it('never uses an API this app did not start', () => {
    expect(existingApiAction(true, null, 'GoalFlow.exe')).toBe('foreign');
    expect(existingApiAction(true, 'node.exe', 'GoalFlow.exe')).toBe('foreign');
  });
});

describe('local mode: API restarts', () => {
  it('restarts a crashed API a limited number of times', () => {
    expect(MAX_API_RESTARTS).toBe(3);
    expect(shouldRestartApi(false, 0)).toBe(true);
    expect(shouldRestartApi(false, 2)).toBe(true);
    expect(shouldRestartApi(false, 3)).toBe(false);
  });

  it('does not restart while the app is stopping it', () => {
    expect(shouldRestartApi(true, 0)).toBe(false);
  });
});
