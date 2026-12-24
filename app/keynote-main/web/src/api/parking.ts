import type { ParkingAssignment, ParkingZone } from '@keynote/shared/types';
import { get, post, del } from './client';

export const slotsOf = (z: { count: number; prefix: string }) => Array.from({ length: z.count }, (_, i) => z.prefix + String(i + 1).padStart(2, '0'));

// GET /parking — the zones are a working layout kept on the server, not in code.
export const listParking = () => get<ParkingAssignment[]>('/parking');
export const listParkingZones = () => get<ParkingZone[]>('/parking/zones');

// POST /parking/assign — one vehicle per slot (the two-wheeler bay holds 80); a person holds one slot.
export const assignSlot = (a: ParkingAssignment) => post<ParkingAssignment[]>('/parking/assign', a, { idempotent: true });

// "Assign next free" gives the first free guest car slot.
export const assignNextFreeGuestSlot = (guestId: string) =>
  post<ParkingAssignment[]>('/parking/assign-next', { guestId }, { idempotent: true }).then((all) => all.find((p) => p.ownerKind === 'guest' && p.ownerId === guestId)!);

// DELETE /parking/{slot}
export const freeSlot = (slot: string, ownerKind: string, ownerId: string) =>
  del<ParkingAssignment[]>(`/parking/${encodeURIComponent(slot)}?ownerKind=${ownerKind}&ownerId=${encodeURIComponent(ownerId)}`);
