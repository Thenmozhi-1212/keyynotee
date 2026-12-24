// Every business rule as a plain function with no screen code, so it can be tested alone
// and the server can repeat it. Rules marked (server) are re-checked by the backend.
import type {
  Guest, Task, ZoneKey, KitKey, HamperKit, RunOfShowItem, GroupKey, BudgetLine, Vendor, Seat,
} from './types';
import { addDays, dayDiff, toMin, type Now } from './dates';
import { GROUP_KEYS } from './constants';
import { SEATS } from './seating';

/* ---------- tasks and dates ---------- */

/** Due date = event date minus task.daysBefore days. */
export const dueDate = (eventDate: string, t: Pick<Task, 'daysBefore'>) => addDays(eventDate, -t.daysBefore);

/** daysBefore above 0: "T-n"; equal to 0: "Event day"; below 0: "T+n" */
export const tLabel = (daysBefore: number) =>
  daysBefore > 0 ? `T-${daysBefore}` : daysBefore === 0 ? 'Event day' : `T+${-daysBefore}`;

/** Not Done and the due date is before today. */
export const isOverdue = (eventDate: string, t: Task, today: string) => t.status !== 'Done' && dueDate(eventDate, t) < today;

/** Event date minus today, in whole days (India time). */
export const daysToEvent = (eventDate: string, today: string) => dayDiff(eventDate, today);

export const bookByDate = (eventDate: string, v: Pick<Vendor, 'daysBefore'>) => addDays(eventDate, -v.daysBefore);

/* ---------- guests and seats ---------- */

/** A model sits in the influencer zone; everyone else sits with their group. */
export const guestZone = (g: Pick<Guest, 'role' | 'group'>): ZoneKey => (g.role === 'Model' ? 'inf' : g.group);

/** (server) First seat in the zone with no guest; otherwise the first free buffer seat; otherwise none. */
export function firstFreeSeat(zone: ZoneKey, taken: Set<string>): Seat | undefined {
  return SEATS.find((s) => s.zone === zone && !taken.has(s.id)) ?? SEATS.find((s) => s.zone === 'buf' && !taken.has(s.id));
}

/** (server) First seat in the guest's zone with no guest; otherwise the first free buffer seat; otherwise none. */
export function freeSeatFor(g: Pick<Guest, 'role' | 'group'>, guests: Pick<Guest, 'seatId'>[]): Seat | undefined {
  return firstFreeSeat(guestZone(g), new Set(guests.map((x) => x.seatId).filter((s): s is string => !!s)));
}

/** (server) A guest may sit in their own zone, or in a buffer seat. Crew seats are never for guests. */
export const seatAllowedFor = (g: Pick<Guest, 'role' | 'group'>, seat: Pick<Seat, 'zone'>) => seat.zone === guestZone(g) || seat.zone === 'buf';

/** (server) Influencers and models must have a signed release before their hamper is issued. */
export const needsReleaseForHamper = (g: Pick<Guest, 'role' | 'group'>) => kitOf(g) === 'inf';

export const canCheckIn = (g: Guest) => g.reply === 'confirmed' && !g.checkedInAt;
export const canServeSnack = (g: Guest) => !!g.checkedInAt && !g.snackServedAt;
export const canIssueHamper = (g: Guest) => !!g.checkedInAt && !g.hamper;

/* ---------- hampers and food ---------- */

/** Influencer kit if the group is inf or the role is Model; otherwise the guest's group. */
export const kitOf = (g: Pick<Guest, 'group' | 'role'>): KitKey => (g.group === 'inf' || g.role === 'Model' ? 'inf' : g.group);

export const kitNeed = (kit: KitKey, guests: Guest[]) => guests.filter((g) => g.reply === 'confirmed' && kitOf(g) === kit).length;
export const kitIssued = (kit: KitKey, guests: Guest[]) => guests.filter((g) => g.hamper && g.hamper.kit === kit).length;
/** Received minus issued. */
export const kitStock = (k: HamperKit, guests: Guest[]) => k.received - kitIssued(k.key, guests);
/** Stock is less than (need minus issued). */
export const kitIsShort = (k: HamperKit, guests: Guest[]) => kitStock(k, guests) < kitNeed(k.key, guests) - kitIssued(k.key, guests);

/** Confirmed guests plus team members, times 1.1, rounded up. */
export const snackPortions = (confirmed: number, team: number) => Math.ceil((confirmed + team) * 1.1);

/* ---------- budget ---------- */

export const budgetLeft = (b: BudgetLine) => (b.planned ?? 0) - (b.paid ?? 0);
export const budgetPerGuest = (totalPlanned: number, confirmed: number) => (confirmed && totalPlanned ? Math.round(totalPlanned / confirmed) : null);

/* ---------- run of show ---------- */

export type ShowStatus = 'scheduled' | 'done' | 'live' | 'later';

/** Before the event date: scheduled; after: done; on the day, by the clock: done, live, or upcoming. */
export function showStatus(item: RunOfShowItem, eventDate: string, now: Now): ShowStatus {
  if (now.date < eventDate) return 'scheduled';
  if (now.date > eventDate) return 'done';
  const st = toMin(item.start);
  const en = st + item.minutes;
  if (now.min >= en) return 'done';
  if (now.min >= st) return 'live';
  return 'later';
}

export function currentCue(items: RunOfShowItem[], eventDate: string, now: Now) {
  if (now.date !== eventDate) return { cur: null, next: items[0] ?? null, onDay: false };
  let cur: RunOfShowItem | null = null;
  let next: RunOfShowItem | null = null;
  for (const a of items) {
    const st = toMin(a.start);
    const en = st + a.minutes;
    if (now.min >= st && now.min < en) cur = a;
    else if (now.min < st && !next) next = a;
  }
  return { cur, next, onDay: true };
}

/** Rows that overlap the previous one, or leave a gap after it. */
export function scheduleProblems(items: RunOfShowItem[]) {
  const out: { item: RunOfShowItem; kind: 'overlap' | 'gap'; minutes: number }[] = [];
  for (let i = 1; i < items.length; i++) {
    const prevEnd = toMin(items[i - 1].start) + items[i - 1].minutes;
    const st = toMin(items[i].start);
    if (st < prevEnd) out.push({ item: items[i], kind: 'overlap', minutes: prevEnd - st });
    else if (st > prevEnd) out.push({ item: items[i], kind: 'gap', minutes: st - prevEnd });
  }
  return out;
}

/* ---------- invitations ---------- */

export function replyFunnel(group: GroupKey, guests: Guest[]) {
  const all = guests.filter((g) => g.group === group);
  return {
    invited: all.length,
    confirmed: all.filter((g) => g.reply === 'confirmed').length,
    declined: all.filter((g) => g.reply === 'declined').length,
    pending: all.filter((g) => g.reply === 'pending').length,
    waitlist: all.filter((g) => g.reply === 'waitlist').length,
  };
}

/** Target divided by the expected turn-up rate. */
export const invitationsNeeded = (target: number, rate: number) => Math.ceil(target / rate);

/** Influencer score: content fit 3, local audience 2, consistency 2, reach for their size 2, professionalism 1. Invite at 7+. */
export const shouldInvite = (score: number) => score >= 7;

/* ---------- divisions ---------- */

export function readiness(divisionId: string, tasks: Task[]) {
  const ts = tasks.filter((t) => t.divisionId === divisionId);
  return { total: ts.length, done: ts.filter((t) => t.status === 'Done').length };
}

/* ---------- parking ---------- */

export const parkingSlotFree = (slot: string, taken: string[], twoWheelerCount: number, cap: number) =>
  slot === '2W' ? twoWheelerCount < cap : !taken.includes(slot);

/* ---------- the numbers on the Overview ---------- */

export function guestStats(guests: Guest[]) {
  const conf = guests.filter((g) => g.reply === 'confirmed');
  const by = Object.fromEntries(
    GROUP_KEYS.map((k) => [k, { ...replyFunnel(k, guests), seated: conf.filter((g) => g.group === k && g.seatId).length }]),
  ) as Record<GroupKey, ReturnType<typeof replyFunnel> & { seated: number }>;
  return {
    by,
    confirmed: conf.length,
    checked: conf.filter((g) => g.checkedInAt).length,
    seated: conf.filter((g) => g.seatId).length,
    snack: guests.filter((g) => g.snackServedAt).length,
    hamper: guests.filter((g) => g.hamper).length,
    release: conf.filter((g) => g.releaseSignedAt).length,
    stillToReply: guests.filter((g) => g.reply === 'pending' || g.reply === 'waitlist').length,
  };
}

export function taskStats(tasks: Task[], eventDate: string, today: string) {
  return {
    done: tasks.filter((t) => t.status === 'Done').length,
    overdue: tasks.filter((t) => isOverdue(eventDate, t, today)).length,
    blocked: tasks.filter((t) => t.status === 'Blocked').length,
  };
}
