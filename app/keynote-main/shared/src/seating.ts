// The hall: 8 rows (A to H) by 15 columns = 120 seats. Aisles sit before columns 4 and 13.
import type { Seat, ZoneKey } from './types';

export const ROWS = 'ABCDEFGH'.split('');
export const COLS = 15;
export const AISLE_BEFORE = [4, 13];

/**
 * Zone of a seat. r is the row index (A = 0), c the column (1 to 15).
 * col 3 or 13: business aisle seats; cols 4–12: influencers in rows A–F, interns in G–H;
 * cols 1–2: friends A–D, crew E–F, then intern (col 1) or buffer (col 2) for G–H;
 * cols 14–15: friends row A, buffer B–D, crew E–H.
 */
export function seatZone(r: number, c: number): ZoneKey {
  if (c === 3 || c === 13) return 'biz';
  if (c >= 4 && c <= 12) return r <= 5 ? 'inf' : 'int';
  if (c <= 2) {
    if (r <= 3) return 'fam';
    if (r <= 5) return 'crew';
    return c === 1 ? 'int' : 'buf';
  }
  if (r === 0) return 'fam';
  if (r <= 3) return 'buf';
  return 'crew';
}

export const SEATS: Seat[] = ROWS.flatMap((row, r) =>
  Array.from({ length: COLS }, (_, i) => ({ id: row + (i + 1), row, col: i + 1, zone: seatZone(r, i + 1) })),
);
export const SEAT_BY_ID: Record<string, Seat> = Object.fromEntries(SEATS.map((s) => [s.id, s]));
