import type { FastifyError, FastifyInstance } from 'fastify';
import type { Problem } from '@goalflow/schemas';

type FieldError = { path: string; message: string };

// An expected error that becomes a problem+json response.
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly title: string,
    detail?: string,
    readonly extra: { errors?: FieldError[]; current?: unknown } = {},
  ) {
    super(detail ?? title);
  }
}

export const unauthenticated = (detail?: string) =>
  new AppError(401, 'unauthenticated', 'Authentication required', detail);

export const notFound = () => new AppError(404, 'not_found', 'Not found');

export const validationFailed = (errors: FieldError[]) =>
  new AppError(422, 'validation_failed', 'Validation failed', undefined, { errors });

export const versionConflict = (current: unknown) =>
  new AppError(409, 'version_conflict', 'Version conflict', 'The item was changed on another device.', {
    current,
  });

export const conflict = (code: string, detail: string) => new AppError(409, code, 'Conflict', detail);

// Raised by the per-user row quota trigger (migration 0012).
export const QUOTA_ERROR_CODE = 'GFQ01';

// Postgres error code (SQLSTATE) when the error came from the database driver.
function pgErrorCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
}

// Lock wait timed out (55P03), statement timed out (57014), or no free pool connection in time.
function isBusyError(err: unknown): boolean {
  const code = pgErrorCode(err);
  if (code === '55P03' || code === '57014') return true;
  return err instanceof Error && err.message.includes('timeout exceeded when trying to connect');
}

function problem(status: number, code: string, title: string, detail?: string): Problem {
  return { type: `https://goalflow.app/errors/${code}`, title, status, code, detail };
}

// Turns every error into problem+json. Unexpected errors are logged and hidden from the client.
export function registerErrorHandling(app: FastifyInstance) {
  app.setErrorHandler((err: FastifyError, request, reply) => {
    let body: Problem;

    if (err instanceof AppError) {
      body = {
        ...problem(err.status, err.code, err.title, err.message === err.title ? undefined : err.message),
        ...err.extra,
      };
    } else if (err.validation) {
      body = problem(422, 'validation_failed', 'Validation failed', err.message);
    } else if (isBusyError(err)) {
      request.log.warn({ code: pgErrorCode(err) }, 'database busy');
      reply.header('retry-after', '2');
      body = problem(
        503,
        'retry_later',
        'Busy, try again',
        'The request waited too long. Try again shortly.',
      );
    } else if (pgErrorCode(err) === QUOTA_ERROR_CODE) {
      body = problem(
        422,
        'quota_exceeded',
        'Limit reached',
        'You have reached the maximum number of these items.',
      );
    } else if (pgErrorCode(err) === '23505') {
      body = problem(409, 'conflict', 'Conflict', 'The item already exists.');
    } else if (pgErrorCode(err)?.startsWith('23')) {
      // A database rule caught input that the API checks missed. Still the client's input, so 4xx.
      request.log.warn({ code: pgErrorCode(err) }, 'database constraint rejected input');
      body = problem(422, 'constraint_violation', 'Invalid data');
    } else if (err.statusCode === 429) {
      body = problem(429, 'rate_limited', 'Too many requests');
    } else if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      body = problem(err.statusCode, 'bad_request', 'Bad request');
    } else {
      request.log.error({ err }, 'unhandled error');
      body = problem(500, 'internal_error', 'Something went wrong');
    }

    reply.status(body.status).type('application/problem+json').send(body);
  });

  app.setNotFoundHandler((_request, reply) => {
    reply
      .status(404)
      .type('application/problem+json')
      .send(problem(404, 'not_found', 'Not found'));
  });
}
