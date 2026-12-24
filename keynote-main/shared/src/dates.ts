// All dates and times are shown in India time (Asia/Kolkata, UTC+05:30, no daylight saving).
// Records store full ISO date-times in UTC; never "minutes since midnight".
// Never format a date by hand in a component: use these helpers.

const IST_OFFSET_MIN = 330;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pad = (n: number) => String(n).padStart(2, '0');

/** Calendar date (YYYY-MM-DD) and minute of the day in India time for an instant. */
export function istParts(d: Date): { ymd: string; min: number } {
  const s = new Date(d.getTime() + IST_OFFSET_MIN * 60000);
  return {
    ymd: `${s.getUTCFullYear()}-${pad(s.getUTCMonth() + 1)}-${pad(s.getUTCDate())}`,
    min: s.getUTCHours() * 60 + s.getUTCMinutes(),
  };
}

/** The instant for a local India date and minute of the day. */
export function istInstant(ymd: string, min: number): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + (min - IST_OFFSET_MIN) * 60000);
}

export const istIso = (ymd: string, min: number) => istInstant(ymd, min).toISOString();

/** "16:35" → 995 */
export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** 995 → "4:35 PM" */
export function fmtMin(min: number): string {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  const ap = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${pad(m)} ${ap}`;
}

/** ISO date-time → "4:35 PM" in India time */
export const fmtTime = (iso: string) => fmtMin(istParts(new Date(iso)).min);

/** "HH:MM" → "4:35 PM" */
export const fmtHHMM = (hhmm: string) => fmtMin(toMin(hhmm));

const parseYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const ymdOf = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

export function addDays(ymd: string, n: number): string {
  const d = parseYmd(ymd);
  d.setUTCDate(d.getUTCDate() + n);
  return ymdOf(d);
}

/** Whole days from b to a (a minus b). */
export const dayDiff = (a: string, b: string) => Math.round((parseYmd(a).getTime() - parseYmd(b).getTime()) / 86400000);

/** "2026-11-14" → "Sat 14 Nov" */
export function fmtDate(ymd: string): string {
  const d = parseYmd(ymd);
  return `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
}

/** The current moment the app works with: the real clock, or the rehearsal clock in training mode. */
export interface Now { date: string; min: number; sim: boolean; at: Date }

export function clockNow(eventDate: string, sim: { on: boolean; min: number }): Now {
  if (sim.on) return { date: eventDate, min: sim.min, sim: true, at: istInstant(eventDate, sim.min) };
  const at = new Date();
  const p = istParts(at);
  return { date: p.ymd, min: p.min, sim: false, at };
}
