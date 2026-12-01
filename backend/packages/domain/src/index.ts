export const GOAL_TYPES = ['project', 'habit', 'learning', 'long_term'] as const;
export type GoalType = (typeof GOAL_TYPES)[number];

export const GOAL_STATUSES = ['active', 'paused', 'completed', 'archived'] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export const PROGRESS_METHODS = ['task', 'time', 'frequency', 'milestone'] as const;
export type ProgressMethod = (typeof PROGRESS_METHODS)[number];

export const FREQUENCY_PERIODS = ['day', 'week', 'month'] as const;
export type FrequencyPeriod = (typeof FREQUENCY_PERIODS)[number];

export const MILESTONE_STATUSES = ['open', 'done', 'cancelled'] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

export const TASK_STATUSES = ['todo', 'in_progress', 'done', 'skipped', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const USER_STATUSES = ['active', 'pending_deletion', 'deleted'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const DEVICE_PLATFORMS = ['windows', 'android', 'ios', 'web'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

export const DEFAULT_FOCUS_BLOCK_MINUTES = 50;
export const DEFAULT_BREAK_MINUTES = 5;

export const MAX_TASK_MINUTES = 960;
export const MAX_DEPENDENCIES_PER_TASK = 50;

export * from './rules.ts';
export * from './availability.ts';
export * from './progress.ts';
export * from './learning.ts';
