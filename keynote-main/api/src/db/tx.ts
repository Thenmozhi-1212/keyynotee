import type { Db, Tx } from './index';

const DEADLOCK = 1213;
const LOCK_WAIT = 1205;

/**
 * Run a rule inside one database transaction. All of it is saved, or none of it.
 * If MySQL picks this transaction as a deadlock victim, run it again (it never ran halfway).
 */
export async function inTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction().execute(fn);
    } catch (e) {
      const errno = (e as { errno?: number }).errno;
      if ((errno === DEADLOCK || errno === LOCK_WAIT) && attempt < 3) continue;
      throw e;
    }
  }
}

/** MySQL duplicate-key error: a UNIQUE rule in the database refused the row. */
export const isDuplicate = (e: unknown) => (e as { errno?: number }).errno === 1062;
