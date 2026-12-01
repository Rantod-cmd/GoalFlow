import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { AppError, validationFailed } from './errors.ts';

// Validates input with a Zod schema. Invalid input becomes a 422 with one error per field.
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    throw validationFailed(
      result.error.issues.map((issue) => ({
        path: issue.path.join('.') || '(body)',
        message: issue.message,
      })),
    );
  }
  return result.data;
}

// Reads the expected version from the If-Match header. Updates without it are refused,
// so a client can never overwrite a change it has not seen.
export function requireIfMatch(request: FastifyRequest): number {
  const raw = request.headers['if-match'];
  const version = Number(String(raw ?? '').replace(/"/g, ''));
  if (!raw || !Number.isInteger(version) || version < 1) {
    throw new AppError(428, 'precondition_required', 'If-Match header required', 'Send the current version.');
  }
  return version;
}

export function idParam(request: FastifyRequest): string {
  const { id } = request.params as { id: string };
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(id)) throw new AppError(404, 'not_found', 'Not found');
  return id;
}

export const DEFAULT_PAGE_SIZE = 100;

export type Cursor = { createdAt: string; id: string };

export function encodeCursor(row: { created_at: Date; id: string }): string {
  return Buffer.from(`${row.created_at.toISOString()}|${row.id}`).toString('base64url');
}

export function decodeCursor(cursor: string | undefined): Cursor | null {
  if (!cursor) return null;
  const [createdAt, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (!createdAt || !id || Number.isNaN(Date.parse(createdAt))) {
    throw validationFailed([{ path: 'cursor', message: 'Invalid cursor' }]);
  }
  return { createdAt, id };
}

// Builds "col = $n" pairs for an UPDATE. Keys must come from a strict Zod schema,
// never straight from the request, because they become column names.
export function updateSet(changes: Record<string, unknown>, firstParam: number) {
  const keys = Object.keys(changes);
  return {
    sql: keys.map((key, i) => `${key} = $${firstParam + i}`).join(', '),
    values: keys.map((key) => changes[key]),
  };
}
