import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { requireUser, type TokenVerifier } from './platform/auth.ts';
import type { Db } from './platform/db.ts';
import { registerErrorHandling } from './platform/errors.ts';
import { identityRoutes } from './modules/identity/routes.ts';
import { goalRoutes } from './modules/goals/goal-routes.ts';
import { milestoneRoutes } from './modules/goals/milestone-routes.ts';
import { taskRoutes } from './modules/goals/task-routes.ts';
import { profileRoutes } from './modules/profile/profile-routes.ts';
import { availabilityRoutes } from './modules/profile/availability-routes.ts';
import { progressRoutes } from './modules/progress/progress-routes.ts';
import { progressSuggestionRoutes } from './modules/progress/progress-suggestion-routes.ts';
import { timeLogRoutes } from './modules/progress/time-log-routes.ts';
import { syncRoutes } from './modules/sync/sync-routes.ts';
import { scheduleRoutes } from './modules/scheduling/schedule-routes.ts';
import { dashboardRoutes } from './modules/dashboard/dashboard-routes.ts';
import { aiRoutes } from './modules/ai/ai-routes.ts';
import { learningRoutes } from './modules/learning/learning-routes.ts';
import { automationRoutes } from './modules/automation/automation-routes.ts';
import { calendarRoutes } from './modules/calendar/calendar-routes.ts';

export type AppDeps = {
  db: Db;
  verifyToken: TokenVerifier;
  logLevel?: string;
  // Browser origins allowed to call the API directly (the desktop app is app://goalflow).
  corsOrigins?: string[];
  // Trusted proxies in front of the API, so request.ip is the client and not the proxy.
  trustProxyHops?: number;
  // Tests only: reads calendar files without the network.
  fetchCalendar?: (url: string) => Promise<string>;
};

// What every route module receives: the app, the database, and the sign-in check.
export type RouteDeps = {
  app: FastifyInstance;
  db: Db;
  auth: ReturnType<typeof requireUser>;
};

export const DEFAULT_CORS_ORIGINS = ['app://goalflow'];

// Builds the API with all modules. Dependencies are passed in so tests can use test keys and a test DB.
export async function buildApp(deps: AppDeps) {
  const app = Fastify({
    // Trust only the nearest N proxies (hop 0 is the one connected to us).
    trustProxy: (_address: string, hop: number) => hop < (deps.trustProxyHops ?? 0),
    logger: {
      level: deps.logLevel ?? 'info',
      redact: ['req.headers.authorization', 'req.headers.cookie'],
    },
  });

  registerErrorHandling(app);
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  await app.register(cors, {
    origin: deps.corsOrigins ?? DEFAULT_CORS_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['authorization', 'content-type', 'if-match', 'idempotency-key'],
    maxAge: 600,
  });

  app.get('/health', async () => ({ ok: true }));

  const routeDeps: RouteDeps = { app, db: deps.db, auth: requireUser(deps.db, deps.verifyToken) };
  identityRoutes(routeDeps);
  goalRoutes(routeDeps);
  milestoneRoutes(routeDeps);
  taskRoutes(routeDeps);
  profileRoutes(routeDeps);
  availabilityRoutes(routeDeps);
  progressRoutes(routeDeps);
  progressSuggestionRoutes(routeDeps);
  timeLogRoutes(routeDeps);
  syncRoutes(routeDeps);
  scheduleRoutes(routeDeps);
  dashboardRoutes(routeDeps);
  aiRoutes(routeDeps);
  learningRoutes(routeDeps);
  automationRoutes(routeDeps);
  calendarRoutes(routeDeps, deps.fetchCalendar);

  return app;
}
