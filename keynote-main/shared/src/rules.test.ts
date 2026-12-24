// Every rule from guide A9 with a normal case and an edge case.
import { describe, expect, it } from 'vitest';
import type { Guest, HamperKit, RunOfShowItem, Task } from './types';
import { seatZone, SEATS } from './seating';
import {
  dueDate, tLabel, isOverdue, daysToEvent, guestZone, freeSeatFor, canCheckIn, canServeSnack, canIssueHamper, kitOf,
  kitNeed, kitStock, kitIsShort, snackPortions, showStatus, budgetLeft, budgetPerGuest, bookByDate, parkingSlotFree,
  replyFunnel, readiness, invitationsNeeded, shouldInvite, seatAllowedFor, needsReleaseForHamper, scheduleProblems,
} from './rules';
import { maskPhone } from './format';
import { canOpen, seesFullPhones } from './permissions';

const EV = '2026-11-14';
const task = (p: Partial<Task>): Task => ({ id: 't', title: 'T', area: 'ven', daysBefore: 7, status: 'To do', priority: 'Medium', divisionId: 'lead', ...p });
const guest = (p: Partial<Guest>): Guest => ({ id: Math.random().toString(), group: 'inf', role: 'Food creator', name: 'A', phone: '', reply: 'confirmed', passCode: 'W2F-INF-001', diet: 'Veg', ...p });

describe('dates and tasks', () => {
  it('counts due dates back from the event, across a month end', () => {
    expect(dueDate(EV, { daysBefore: 21 })).toBe('2026-10-24');
    expect(dueDate(EV, { daysBefore: -3 })).toBe('2026-11-17');
    expect(dueDate('2026-03-02', { daysBefore: 2 })).toBe('2026-02-28');
  });
  it('labels T-minus', () => {
    expect([tLabel(21), tLabel(0), tLabel(-3)]).toEqual(['T-21', 'Event day', 'T+3']);
  });
  it('a Done task is never overdue, even after its due date', () => {
    expect(isOverdue(EV, task({ daysBefore: 21 }), '2026-11-01')).toBe(true);
    expect(isOverdue(EV, task({ daysBefore: 21, status: 'Done' }), '2026-11-01')).toBe(false);
    expect(isOverdue(EV, task({ daysBefore: 21 }), '2026-10-24')).toBe(false); // due today is not overdue
  });
  it('days to event', () => {
    expect([daysToEvent(EV, '2026-11-13'), daysToEvent(EV, EV), daysToEvent(EV, '2026-11-16')]).toEqual([1, 0, -2]);
  });
  it('book-by date and readiness', () => {
    expect(bookByDate(EV, { daysBefore: 10 })).toBe('2026-11-04');
    expect(readiness('lead', [task({ status: 'Done' }), task({}), task({ divisionId: 'reg' })])).toEqual({ total: 2, done: 1 });
  });
});

describe('seats', () => {
  it('zones follow the hall plan', () => {
    expect(seatZone(6, 2)).toBe('buf'); // G2
    expect(seatZone(6, 1)).toBe('int'); // G1
    expect([seatZone(0, 3), seatZone(0, 13), seatZone(0, 4), seatZone(5, 12), seatZone(6, 4)]).toEqual(['biz', 'biz', 'inf', 'inf', 'int']);
    expect([seatZone(0, 1), seatZone(4, 1), seatZone(0, 14), seatZone(1, 15), seatZone(4, 15)]).toEqual(['fam', 'crew', 'fam', 'buf', 'crew']);
  });
  it('has 120 seats with the planned count in each zone', () => {
    const n = (z: string) => SEATS.filter((s) => s.zone === z).length;
    expect([SEATS.length, n('inf'), n('int'), n('biz'), n('fam'), n('crew'), n('buf')]).toEqual([120, 54, 20, 16, 10, 12, 8]);
  });
  it('a model sits with the influencers', () => {
    expect(guestZone({ group: 'biz', role: 'Model' })).toBe('inf');
    expect(guestZone({ group: 'biz', role: 'Restaurant owner' })).toBe('biz');
  });
  it('picks the first free seat in the zone, then a buffer seat, then none', () => {
    const fam = guest({ group: 'fam', role: '' });
    const famSeats = SEATS.filter((s) => s.zone === 'fam');
    expect(freeSeatFor(fam, [])?.id).toBe(famSeats[0].id);
    const full = famSeats.map((s) => guest({ seatId: s.id }));
    expect(freeSeatFor(fam, full)?.zone).toBe('buf');
    const allTaken = SEATS.filter((s) => s.zone === 'fam' || s.zone === 'buf').map((s) => guest({ seatId: s.id }));
    expect(freeSeatFor(fam, allTaken)).toBeUndefined();
  });
  it('guests may use their zone or a buffer seat, never crew', () => {
    const g = guest({ group: 'int' });
    expect([seatAllowedFor(g, { zone: 'int' }), seatAllowedFor(g, { zone: 'buf' }), seatAllowedFor(g, { zone: 'crew' }), seatAllowedFor(g, { zone: 'inf' })]).toEqual([true, true, false, false]);
  });
});

describe('desk rules', () => {
  it('check-in, snack and hamper conditions', () => {
    expect(canCheckIn(guest({}))).toBe(true);
    expect(canCheckIn(guest({ reply: 'waitlist' }))).toBe(false);
    expect(canCheckIn(guest({ checkedInAt: 'x' }))).toBe(false);
    expect(canServeSnack(guest({}))).toBe(false);
    expect(canServeSnack(guest({ checkedInAt: 'x' }))).toBe(true);
    expect(canServeSnack(guest({ checkedInAt: 'x', snackServedAt: 'y' }))).toBe(false);
    expect(canIssueHamper(guest({ checkedInAt: 'x', hamper: { issuedAt: 'y', issuedBy: 'z', kit: 'inf' } }))).toBe(false);
  });
  it('kits: models get the influencer kit; influencers need a release first', () => {
    expect([kitOf({ group: 'biz', role: 'Model' }), kitOf({ group: 'int', role: '' }), kitOf({ group: 'inf', role: '' })]).toEqual(['inf', 'int', 'inf']);
    expect(needsReleaseForHamper({ group: 'biz', role: 'Model' })).toBe(true);
    expect(needsReleaseForHamper({ group: 'fam', role: '' })).toBe(false);
  });
  it('stock is received minus issued; short when stock is below need minus issued', () => {
    const kit: HamperKit = { key: 'int', label: 'Intern kit', group: 'int', perUnit: '', ordered: 24, received: 3, packed: 0 };
    const gs = [guest({ group: 'int', hamper: { issuedAt: 'x', issuedBy: 'y', kit: 'int' } }), guest({ group: 'int' }), guest({ group: 'int' }), guest({ group: 'int', reply: 'declined' })];
    expect(kitNeed('int', gs)).toBe(3);
    expect(kitStock(kit, gs)).toBe(2);
    expect(kitIsShort(kit, gs)).toBe(false);
    expect(kitIsShort({ ...kit, received: 2 }, gs)).toBe(true);
  });
  it('snack portions: confirmed plus team, plus 10 percent, rounded up', () => {
    expect(snackPortions(100, 51)).toBe(167);
    expect(snackPortions(0, 0)).toBe(0);
  });
});

describe('run of show', () => {
  const row: RunOfShowItem = { id: 'r', start: '16:00', minutes: 30, segment: 'Doors', who: '', note: '', kind: 'guest' };
  const at = (date: string, min: number) => ({ date, min, sim: false, at: new Date() });
  it('is scheduled before the day, done after, and follows the clock on the day', () => {
    expect(showStatus(row, EV, at('2026-11-13', 16 * 60 + 10))).toBe('scheduled');
    expect(showStatus(row, EV, at('2026-11-15', 0))).toBe('done');
    expect([15 * 60 + 59, 16 * 60, 16 * 60 + 29, 16 * 60 + 30].map((m) => showStatus(row, EV, at(EV, m)))).toEqual(['later', 'live', 'live', 'done']);
  });
  it('finds overlaps and gaps', () => {
    const p = scheduleProblems([row, { ...row, id: 'b', start: '16:25' }, { ...row, id: 'c', start: '17:05' }]);
    expect(p.map((x) => [x.kind, x.minutes])).toEqual([['overlap', 5], ['gap', 10]]);
  });
});

describe('money, invitations, parking', () => {
  it('budget', () => {
    expect(budgetLeft({ id: 'b', category: '', planned: 95000, paid: 20000, note: '' })).toBe(75000);
    expect(budgetLeft({ id: 'b', category: '', planned: null, paid: null, note: '' })).toBe(0);
    expect(budgetPerGuest(95000, 100)).toBe(950);
    expect(budgetPerGuest(95000, 0)).toBeNull();
  });
  it('replies and invitations', () => {
    const f = replyFunnel('inf', [guest({}), guest({ reply: 'waitlist' }), guest({ reply: 'declined' }), guest({ group: 'biz' })]);
    expect(f).toEqual({ invited: 3, confirmed: 1, declined: 1, pending: 0, waitlist: 1 });
    expect(invitationsNeeded(50, 0.75)).toBe(67);
    expect([shouldInvite(7), shouldInvite(6)]).toEqual([true, false]);
  });
  it('parking: the two-wheeler bay is free below 80', () => {
    expect(parkingSlotFree('A01', ['A02'], 0, 80)).toBe(true);
    expect(parkingSlotFree('A02', ['A02'], 0, 80)).toBe(false);
    expect([parkingSlotFree('2W', [], 79, 80), parkingSlotFree('2W', [], 80, 80)]).toEqual([true, false]);
  });
});

describe('privacy and roles', () => {
  it('masks the last five digits', () => {
    expect(maskPhone('+91 98765 43210')).toBe('+91 98765 •••••');
    expect(maskPhone('')).toBe('');
  });
  it('who sees what', () => {
    expect([canOpen('producer', 'setup'), canOpen('founder', 'setup'), canOpen('desk', 'budget'), canOpen('vendor', 'guests'), canOpen('volunteer', 'people')]).toEqual([false, true, false, false, true]);
    expect([seesFullPhones('desk'), seesFullPhones('volunteer'), seesFullPhones('vendor')]).toEqual([true, false, false]);
  });
});
