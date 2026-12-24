// The one door between the screens and the server. Every call goes to `${VITE_API_URL}/api/v1/...`
// with the session cookie. In development Vite forwards /api to the API on port 3000.
import type { ApiError } from '@keynote/shared/types';
import { loadRead, saveRead } from '../offline/db';
import { useUi } from '../app/store';

const BASE = (import.meta.env.VITE_API_URL ?? '') + '/api/v1';

export class ApiFailure extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;
  constructor(e: ApiError, status: number) {
    super(e.message);
    this.code = e.code;
    this.status = status;
    this.details = e.details;
  }
}

/** Called when the server says the session has ended (401), so the app can show the sign-in page. */
let onSignedOut: (() => void) | null = null;
export const whenSignedOut = (fn: () => void) => {
  onSignedOut = fn;
};

/** Changes from the event-day screens carry an Idempotency-Key, so a retry never does the action twice. */
export interface CallOptions {
  idempotent?: boolean;
  /** A key made in advance, for actions that may be queued offline and sent again later. */
  key?: string;
}

const OFFLINE_MESSAGE = 'No connection to the server. Check the Wi-Fi and try again.';
const offline = () => {
  useUi.getState().setNet('offline');
  return new ApiFailure({ code: 'offline', message: OFFLINE_MESSAGE }, 0);
};

export async function call<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, opts: CallOptions = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (method !== 'GET') headers['x-keynote-csrf'] = '1';
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (opts.key || opts.idempotent) headers['idempotency-key'] = opts.key ?? crypto.randomUUID();
  let res: Response;
  try {
    res = await fetch(BASE + path, { method, headers, credentials: 'include', body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw offline();
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  // The Wi-Fi works but the server cannot be reached (the web server answers for it): treat as offline.
  if ([502, 503, 504].includes(res.status) && !(data && typeof data === 'object' && 'code' in data)) throw offline();
  if (useUi.getState().net === 'offline') useUi.getState().setNet('online');
  if (!res.ok) {
    if (res.status === 401 && path !== '/auth/login') onSignedOut?.();
    const e = (data ?? {}) as Partial<ApiError>;
    throw new ApiFailure({ code: e.code ?? 'server_error', message: e.message ?? 'Something went wrong. Try again in a moment.', details: e.details }, res.status);
  }
  return data as T;
}

/** Lists the desk needs while offline. Their last answer is kept on this phone. */
const KEPT_OFFLINE = new Set(['/auth/me', '/event', '/divisions', '/guests', '/team', '/run-of-show', '/tasks', '/issues', '/hampers/kits', '/production/stage']);

export async function get<T>(path: string): Promise<T> {
  try {
    const data = await call<T>('GET', path);
    if (KEPT_OFFLINE.has(path)) void saveRead(path, data);
    return data;
  } catch (e) {
    if (e instanceof ApiFailure && e.code === 'offline' && KEPT_OFFLINE.has(path)) {
      const kept = await loadRead<T>(path);
      if (kept !== undefined) return kept;
    }
    throw e;
  }
}
export const post = <T>(path: string, body: unknown = {}, opts?: CallOptions) => call<T>('POST', path, body, opts);
export const patch = <T>(path: string, body: unknown) => call<T>('PATCH', path, body);
export const del = <T>(path: string, body?: unknown, opts?: CallOptions) => call<T>('DELETE', path, body, opts);

/** The address of a server-made file (CSV export), opened by the browser so it downloads. */
export const fileUrl = (path: string) => BASE + path;

/** Message for any error, never a stack trace or "500 error". */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiFailure) return e.message;
  return 'Something went wrong. Check the connection and try again.';
}
