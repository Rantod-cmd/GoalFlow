import { fakeRequest, isPreviewMode } from '../dev/fake-api.ts';
import { strings } from '../strings.ts';
import { desktop } from './desktop.ts';
import { supabase } from './supabase.ts';

// The built desktop app runs at app://goalflow and calls the API by its full address. In a browser
// and during development, /v1 on the same origin is used (Vite forwards it to the API).
const API_URL =
  (import.meta.env.VITE_API_URL as string | undefined) ||
  (window.location.protocol === 'app:' ? (desktop?.apiUrl ?? '') : '');

export type FieldError = { path: string; message: string };

// An API error with the problem+json `code` (for example `version_conflict`), or `network` when the
// server could not be reached. `fields` holds per-field validation messages.
export class ApiError extends Error {
  status: number;
  code: string;
  fields: FieldError[];

  constructor(status: number, code: string, message: string, fields: FieldError[] = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

async function accessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

// Calls the GoalFlow API as the signed-in user and returns the parsed JSON body.
// `version` is sent as If-Match for updates that need optimistic locking.
export async function apiRequest<T>(
  method: string,
  path: string,
  body?: unknown,
  version?: number,
): Promise<T> {
  if (isPreviewMode) return (await fakeRequest(method, path, body)) as T;
  const token = await accessToken();
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (version !== undefined) headers['if-match'] = String(version);

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network', 'Network request failed');
  }

  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.code ?? 'unknown',
      data?.detail ?? data?.title ?? 'Request failed',
      data?.errors ?? [],
    );
  }
  return data as T;
}

// Downloads a non-JSON response (for example an .ics file) as text.
export async function apiText(path: string): Promise<string> {
  if (isPreviewMode) return (await fakeRequest('GET', path, undefined)) as string;
  const token = await accessToken();
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  } catch {
    throw new ApiError(0, 'network', 'Network request failed');
  }
  if (!response.ok) throw new ApiError(response.status, 'unknown', 'Request failed');
  return response.text();
}

export const api = {
  get: <T>(path: string) => apiRequest<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => apiRequest<T>('POST', path, body),
  put: <T>(path: string, body: unknown, version?: number) => apiRequest<T>('PUT', path, body, version),
  patch: <T>(path: string, body: unknown, version: number) => apiRequest<T>('PATCH', path, body, version),
  delete: <T>(path: string) => apiRequest<T>('DELETE', path),
};

// A sentence the user can act on, for any error thrown by the API client.
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'network') return strings.errors.network;
    if (e.status === 401) return strings.errors.sessionExpired;
    if (e.code === 'version_conflict') return strings.errors.versionConflict;
    if (e.status === 422 && e.fields.length > 0) return strings.errors.checkFields;
    if (e.status < 500) return e.message;
  }
  return strings.errors.server;
}
