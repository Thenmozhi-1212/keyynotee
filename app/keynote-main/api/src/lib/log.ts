// The two logs (guide B8). Neither can be edited from the screens.
// activity_log: friendly events for the live feed ("Anita checked in at Seat C7").
// audit_log: who changed what, with old and new values. Phone numbers are stored masked.
import { maskPhone } from '@keynote/shared/format';
import type { Tx } from '../db';
import type { Actor } from '../http/context';

const PHONE_KEYS = new Set(['phone', 'contact']);

function scrub(v: unknown): unknown {
  if (v == null || typeof v !== 'object') return v;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(scrub);
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>)
      .filter(([k]) => k !== 'password_hash' && k !== 'passwordHash')
      .map(([k, x]) => [k, PHONE_KEYS.has(k) && typeof x === 'string' ? maskPhone(x) : scrub(x)]),
  );
}

export async function audit(tx: Tx, actor: Actor | null, action: string, table: string, recordId: string | null, before: unknown, after: unknown) {
  await tx
    .insertInto('audit_log')
    .values({
      event_id: actor?.eventId ?? null,
      user_id: actor?.userId ?? null,
      action,
      table_name: table,
      record_id: recordId,
      before_json: before === undefined ? null : JSON.stringify(scrub(before)),
      after_json: after === undefined ? null : JSON.stringify(scrub(after)),
      ip: actor?.ip ?? null,
    })
    .execute();
}

export async function activity(tx: Tx, actor: Actor, guestId: string | null, kind: string, note: string | null = null) {
  await tx.insertInto('activity_log').values({ event_id: actor.eventId, guest_id: guestId, kind, by_user: actor.userId, note }).execute();
}
