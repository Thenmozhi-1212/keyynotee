// The offline queue for the desk (guide B6).
// 1. A desk action goes to the server with a new operationId as its Idempotency-Key.
// 2. If there is no connection, the phone checks the same rules on its own copy (shared/rules.ts),
//    shows the result at once, and saves the action here: "Saved on this phone, will sync".
// 3. When the connection returns, the saved actions go to POST /sync in order. The server runs each
//    with the normal rules; a repeated operationId returns the first answer, so nothing happens twice.
// 4. Anything the server refuses (say, another desk checked the guest in first) goes to
//    "Needs your attention". It is never dropped silently.
import type { Guest } from '@keynote/shared/types';
import { ApiFailure, call, post } from '../api/client';
import { queryClient } from '../app/queryClient';
import { useUi } from '../app/store';
import { offlineDb, loadRead, saveRead, type QueuedAction } from './db';

export interface DeskAction<T> {
  guestId: string;
  method: 'POST' | 'DELETE';
  path: string;
  body?: unknown;
  label: (g: Guest) => string;
  /** The change on this phone if the server cannot be reached. Throws an ApiFailure if a rule blocks it. */
  local: (g: Guest, all: Guest[]) => Partial<Guest>;
  /** Shapes the offline result like the server's answer. */
  result?: (g: Guest) => T;
}

/** Refuse an action on this phone with the same code and words as the server. */
export function refuse(code: string, message: string): never {
  throw new ApiFailure({ code, message }, 409);
}

const cachedGuests = async () => queryClient.getQueryData<Guest[]>(['guests']) ?? (await loadRead<Guest[]>('/guests')) ?? [];

/** Show a guest's new state everywhere on this phone: the screens and the stored copy. */
async function patchGuestLocally(guestId: string, patch: Partial<Guest>) {
  const update = (list: Guest[] | undefined) => list?.map((g) => (g.id === guestId ? { ...g, ...patch } : g));
  queryClient.setQueryData<Guest[]>(['guests'], update);
  const kept = await loadRead<Guest[]>('/guests');
  if (kept) await saveRead('/guests', update(kept));
}

export async function deskAction<T = Guest>(a: DeskAction<T>): Promise<T> {
  const operationId = crypto.randomUUID();
  try {
    return await call<T>(a.method, a.path, a.body ?? {}, { key: operationId });
  } catch (e) {
    if (!(e instanceof ApiFailure && e.code === 'offline')) throw e;
    const all = await cachedGuests();
    const g = all.find((x) => x.id === a.guestId);
    if (!g) throw e;
    const patch = a.local(g, all);
    const item: QueuedAction = { operationId, method: a.method, path: a.path, body: a.body, guestId: a.guestId, label: a.label(g), patch, at: Date.now() };
    await offlineDb.queue.add(item);
    await patchGuestLocally(a.guestId, patch);
    await refreshCounts();
    const after = { ...g, ...patch };
    return (a.result ? a.result(after) : after) as T;
  }
}

/** Saved actions are laid over a fresh guest list, so the screen keeps showing them until they are sent. */
export async function withPendingActions(guests: Guest[]): Promise<Guest[]> {
  const queued = await offlineDb.queue.orderBy('seq').toArray().catch(() => [] as QueuedAction[]);
  if (!queued.length) return guests;
  const byId = new Map(guests.map((g) => [g.id, g]));
  for (const q of queued) {
    const g = byId.get(q.guestId);
    if (g) byId.set(q.guestId, { ...g, ...q.patch });
  }
  return guests.map((g) => byId.get(g.id)!);
}

export async function refreshCounts() {
  try {
    const [pending, problems] = await Promise.all([offlineDb.queue.count(), offlineDb.problems.toArray().then((p) => p.sort((a, b) => a.at - b.at))]);
    useUi.getState().setQueue(pending, problems);
  } catch {
    /* storage blocked */
  }
}

export async function dismissProblem(operationId: string) {
  await offlineDb.problems.delete(operationId);
  await refreshCounts();
}

interface SyncResult { operationId: string; ok: boolean; status: number; code?: string; message?: string }

let syncing = false;

/** Send the saved actions, in the order they were made. Safe to call often. */
export async function syncNow() {
  if (syncing) return;
  const queued = await offlineDb.queue.orderBy('seq').toArray().catch(() => [] as QueuedAction[]);
  if (!queued.length) return;
  syncing = true;
  useUi.getState().setNet('syncing');
  try {
    const { results } = await post<{ results: SyncResult[] }>('/sync', {
      operations: queued.map((q) => ({ operationId: q.operationId, method: q.method, path: q.path, body: q.body ?? {} })),
    });
    for (const r of results) {
      const q = queued.find((x) => x.operationId === r.operationId);
      if (!q) continue;
      await offlineDb.queue.delete(q.seq!);
      if (!r.ok) await offlineDb.problems.put({ operationId: q.operationId, label: q.label, message: r.message ?? 'The server refused this.', at: Date.now() });
    }
    useUi.getState().setNet('online');
    await Promise.all(['guests', 'hampers', 'activity'].map((k) => queryClient.invalidateQueries({ queryKey: [k] })));
  } catch {
    /* still offline: try again later */
  } finally {
    syncing = false;
    await refreshCounts();
    if (useUi.getState().net === 'syncing') useUi.getState().setNet('online');
  }
}

/** Start watching for the connection to come back. Called once, after sign-in. */
export function startOfflineSync() {
  void refreshCounts();
  const tick = () => void syncNow();
  window.addEventListener('online', tick);
  const timer = setInterval(tick, 15_000);
  tick();
  return () => {
    window.removeEventListener('online', tick);
    clearInterval(timer);
  };
}
