// The copy kept on this phone (IndexedDB, through Dexie), so the desk keeps working if the hall Wi-Fi drops
// (guide A10, B6). Three tables:
//   reads     the last answer for each list the desk needs (guests, event, team ...), used while offline
//   queue     desk actions saved while offline, sent in order to POST /sync when the connection returns
//   problems  actions the server refused during sync, shown under "Needs your attention" until dismissed
import Dexie, { type Table } from 'dexie';
import type { Guest } from '@keynote/shared/types';

export interface CachedRead {
  path: string;
  data: unknown;
  at: number;
}

export interface QueuedAction {
  seq?: number;
  /** Sent as the Idempotency-Key, so the server never does it twice even if it saw the first try. */
  operationId: string;
  method: 'POST' | 'DELETE';
  path: string;
  body?: unknown;
  guestId: string;
  /** What the person did, in words: "Check in Anita Raman". */
  label: string;
  /** How the guest looks on this phone after the action, until the server answers. */
  patch: Partial<Guest>;
  at: number;
}

export interface Problem {
  operationId: string;
  label: string;
  message: string;
  at: number;
}

class OfflineDb extends Dexie {
  reads!: Table<CachedRead, string>;
  queue!: Table<QueuedAction, number>;
  problems!: Table<Problem, string>;
  constructor() {
    super('keynote-offline');
    this.version(1).stores({ reads: 'path', queue: '++seq, operationId', problems: 'operationId' });
  }
}

export const offlineDb = new OfflineDb();

export async function saveRead(path: string, data: unknown) {
  try {
    await offlineDb.reads.put({ path, data, at: Date.now() });
  } catch {
    /* storage full or blocked: the app still works online */
  }
}

export async function loadRead<T>(path: string): Promise<T | undefined> {
  try {
    return (await offlineDb.reads.get(path))?.data as T | undefined;
  } catch {
    return undefined;
  }
}

/** Signing out removes the guest list and any saved actions from this phone (personal data). */
export async function clearOfflineData() {
  try {
    await Promise.all([offlineDb.reads.clear(), offlineDb.queue.clear(), offlineDb.problems.clear()]);
  } catch {
    /* nothing stored */
  }
}
