// Guests, passes, check-in, seats, snacks and hampers.
// Every rule here is the server's job: the screen may help, but the server decides (guide B4).
import type { Guest, GroupKey, Reply, Diet } from '@keynote/shared/types';
import { canServeSnack, freeSeatFor, kitOf, needsReleaseForHamper, seatAllowedFor } from '@keynote/shared/rules';
import { SEAT_BY_ID } from '@keynote/shared/seating';
import { fmtTime } from '@keynote/shared/dates';
import { get, post, patch, del, ApiFailure } from './client';
import { deskAction, refuse, withPendingActions } from '../offline/queue';
import { loadRead } from '../offline/db';
import { useUi } from '../app/store';

/** Event-day actions: safe to retry, never done twice. */
const ONCE = { idempotent: true };

interface RawGuest {
  id: string;
  group: GroupKey;
  name: string;
  role: string | null;
  phone: string | null;
  instagram: string | null;
  followers: number | null;
  diet: Diet;
  reply: Reply;
  pass_code: string;
  seat_id: string | null;
  release_signed_at: string | null;
  checked_in_at: string | null;
  snack_at: string | null;
  hamper: { kit: string | null; issued_at: string | null; by: string | null } | null;
  notes: string | null;
}

const mapGuest = (g: RawGuest): Guest => ({
  id: g.id,
  group: g.group,
  name: g.name,
  role: g.role ?? '',
  phone: g.phone ?? '',
  handle: g.instagram ?? '',
  followers: g.followers ?? 0,
  diet: g.diet,
  reply: g.reply,
  passCode: g.pass_code,
  seatId: g.seat_id ?? undefined,
  releaseSignedAt: g.release_signed_at ?? undefined,
  checkedInAt: g.checked_in_at ?? undefined,
  snackServedAt: g.snack_at ?? undefined,
  hamper: g.hamper?.issued_at ? { kit: (g.hamper.kit ?? g.group) as Guest['group'], at: g.hamper.issued_at, by: g.hamper.by ?? '' } : undefined,
  notes: g.notes ?? '',
} as unknown as Guest);

// GET /guests — unwraps paginated { items } from FastAPI
export const listGuests = () =>
  get<{ items: RawGuest[] } | RawGuest[]>('/guests?per_page=500')
    .then((res) => (Array.isArray(res) ? res : res.items).map(mapGuest))
    .then(withPendingActions);

// POST /guests — the server creates the pass code: W2F, the group in capitals, a three-digit number.
export interface NewGuest { name: string; group: GroupKey; role: string; phone: string; handle: string; diet: Diet; reply: Reply }
export const createGuest = (input: NewGuest, walkIn = false) => post<Guest>('/guests', { ...input, walkIn }, ONCE);

// PATCH /guests/{id}
export const updateGuestNotes = (id: string, notes: string) => patch<Guest>(`/guests/${id}`, { notes });

// POST /guests/{id}/reply — the server removes the seat and parking slot if the guest is no longer confirmed.
export const setReply = (id: string, reply: Reply) => post<Guest>(`/guests/${id}/reply`, { reply });

// Waitlist "Confirm": if the group is already at its target, the server asks for the producer's override.
export const promoteFromWaitlist = (id: string, override = false) => post<Guest>(`/guests/${id}/confirm`, { override });

// DELETE /guests/{id} — founder only, with the password. Never a hard delete.
export const removeGuest = (id: string, password: string) => del<{ id: string }>(`/guests/${id}`, { password });

/** What the QR holds: the signed token from the server. Roles that do not hand out passes get the code only. */
export const passToken = (g: Pick<Guest, 'passToken' | 'passCode'>) => g.passToken ?? g.passCode;

// GET /scan/{token} — offline, the phone finds the pass code in its own copy (the server checks the
// signature when the check-in is sent).
export const scanToken = async (token: string) => {
  try {
    return await get<Guest>(`/scan/${encodeURIComponent(token.trim())}`);
  } catch (e) {
    if (!(e instanceof ApiFailure && e.code === 'offline')) throw e;
    const code = token.trim().split('.')[0].toUpperCase();
    const g = (await loadRead<Guest[]>('/guests'))?.find((x) => x.passCode.toUpperCase() === code);
    if (!g) throw e;
    return g;
  }
};

// POST /guests/{id}/pass/reissue — the old QR stops working.
export const reissuePass = (id: string) => post<Guest>(`/guests/${id}/pass/reissue`);

/* ---------- check-in desk: these work offline too ---------- */

export interface SeatResult { guest: Guest; seatId: string; buffer: boolean }

const now = () => new Date().toISOString();
const me = () => useUi.getState().user?.name ?? 'This phone';

/** The first free seat on this phone's copy, or the same refusal the server gives. */
function localSeat(g: Guest, all: Guest[]) {
  if (g.seatId) return g.seatId;
  const s = freeSeatFor(g, all);
  if (!s) refuse('no_seat_available', 'No free seat. Call the producer.');
  return s.id;
}

// POST /guests/{id}/check-in — the server also allots a seat if the guest has none.
export const checkIn = (id: string) =>
  deskAction<SeatResult>({
    guestId: id,
    method: 'POST',
    path: `/guests/${id}/check-in`,
    label: (g) => `Check in ${g.name}`,
    local: (g, all) => {
      if (g.reply !== 'confirmed') refuse('not_confirmed', 'Not confirmed. Call the producer.');
      if (g.checkedInAt) refuse('already_checked_in', `Already checked in at ${fmtTime(g.checkedInAt)}. Do not scan again.`);
      return { checkedInAt: now(), seatId: localSeat(g, all) };
    },
    result: (g) => ({ guest: g, seatId: g.seatId!, buffer: false }),
  }).then((r) => r.guest);

// DELETE /guests/{id}/check-in — clears the time, keeps the seat.
export const undoCheckIn = (id: string) =>
  deskAction({ guestId: id, method: 'DELETE', path: `/guests/${id}/check-in`, label: (g) => `Undo check-in of ${g.name}`, local: () => ({ checkedInAt: undefined }) });

// POST /guests/{id}/release — a missing release only raises a flag (founder's decision).
export const setRelease = (id: string, signed: boolean) =>
  deskAction({
    guestId: id,
    method: 'POST',
    path: `/guests/${id}/release`,
    body: { signed },
    label: (g) => `${signed ? 'Release signed' : 'Undo release'} for ${g.name}`,
    local: () => ({ releaseSignedAt: signed ? now() : undefined }),
  });

/* ---------- seats ---------- */

export const assignSeat = (guestId: string, seatId: string) =>
  deskAction({
    guestId,
    method: 'POST',
    path: `/seats/${seatId}/assign`,
    body: { guestId },
    label: (g) => `Seat ${seatId} for ${g.name}`,
    local: (g, all) => {
      const seat = SEAT_BY_ID[seatId];
      if (!seat) refuse('seat_not_found', 'That seat does not exist.');
      if (g.reply !== 'confirmed') refuse('not_confirmed', 'Only confirmed guests can be seated.');
      if (!seatAllowedFor(g, seat)) refuse('wrong_zone', "Pick a highlighted seat in the guest's block.");
      if (all.some((x) => x.seatId === seatId && x.id !== g.id)) refuse('seat_taken', `Seat ${seatId} is taken.`);
      return { seatId };
    },
  });

// Allot seat at the desk: first free seat in the guest's zone, else a buffer seat.
export const allotSeat = (guestId: string) =>
  deskAction<SeatResult>({
    guestId,
    method: 'POST',
    path: `/guests/${guestId}/allot-seat`,
    label: (g) => `Allot a seat to ${g.name}`,
    local: (g, all) => {
      if (g.reply !== 'confirmed') refuse('not_confirmed', 'Only confirmed guests can be seated.');
      return { seatId: localSeat(g, all) };
    },
    result: (g) => ({ guest: g, seatId: g.seatId!, buffer: SEAT_BY_ID[g.seatId!]?.zone === 'buf' }),
  });

export const unseat = (guestId: string) =>
  deskAction({ guestId, method: 'DELETE', path: `/guests/${guestId}/seat`, label: (g) => `Free the seat of ${g.name}`, local: () => ({ seatId: undefined }) });

// POST /seats/auto — fills each zone in order with guests who have no seat. Never crew or buffer seats.
export const autoSeatAll = () => post<{ placed: number }>('/seats/auto');

// POST /seats/clear — frees the seats of guests who have not checked in.
export const clearAllSeats = () => post<{ cleared: number }>('/seats/clear');

/* ---------- hospitality and hampers ---------- */

export const serveSnack = (id: string) =>
  deskAction({
    guestId: id,
    method: 'POST',
    path: `/guests/${id}/snack`,
    label: (g) => `Snack for ${g.name}`,
    local: (g) => {
      if (!g.checkedInAt) refuse('not_checked_in', 'Check the guest in first.');
      if (!canServeSnack(g)) refuse('already_served', `Snack already served at ${fmtTime(g.snackServedAt!)}.`);
      return { snackServedAt: now() };
    },
  });

export const undoSnack = (id: string) =>
  deskAction({ guestId: id, method: 'DELETE', path: `/guests/${id}/snack`, label: (g) => `Undo snack for ${g.name}`, local: () => ({ snackServedAt: undefined }) });

// The server checks check-in, one hamper per guest, the influencer release and the kit stock.
// Offline, the phone checks all of these except the stock, which only the server knows.
export const issueHamper = (id: string) =>
  deskAction({
    guestId: id,
    method: 'POST',
    path: `/guests/${id}/hamper`,
    label: (g) => `Hamper for ${g.name}`,
    local: (g) => {
      if (!g.checkedInAt) refuse('not_checked_in', 'Check the guest in first.');
      if (g.hamper) refuse('already_issued', `Already issued at ${fmtTime(g.hamper.issuedAt)} by ${g.hamper.issuedBy}.`);
      if (needsReleaseForHamper(g) && !g.releaseSignedAt) refuse('release_missing', 'Influencers and models sign the recording release before their hamper. Mark the release signed first.');
      return { hamper: { issuedAt: now(), issuedBy: me(), kit: kitOf(g) } };
    },
  });

export const voidHamper = (id: string) =>
  deskAction({ guestId: id, method: 'DELETE', path: `/guests/${id}/hamper`, label: (g) => `Void the hamper of ${g.name}`, local: () => ({ hamper: undefined }) });
