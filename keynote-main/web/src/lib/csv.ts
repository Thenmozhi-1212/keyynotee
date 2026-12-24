// Reading a spreadsheet saved as CSV (Excel, Google Sheets, Numbers). Handles quoted cells,
// commas and line breaks inside quotes, and the byte-order mark Excel adds.

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') row.push(cell), (cell = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** Header words people use, mapped to the guest fields the server expects. */
const HEADERS: Record<string, string> = {
  name: 'name', 'full name': 'name', group: 'group', type: 'group', role: 'role', phone: 'phone', mobile: 'phone', whatsapp: 'phone',
  handle: 'handle', instagram: 'handle', diet: 'diet', food: 'diet', reply: 'reply', rsvp: 'reply', status: 'reply',
};

/** Rows as objects keyed by guest field. The first row must be the headings. */
export function csvToGuests(text: string): { rows: Record<string, string>[]; unknownHeaders: string[] } {
  const [head = [], ...body] = parseCsv(text);
  const keys = head.map((h) => HEADERS[h.trim().toLowerCase()]);
  return {
    rows: body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()]).filter(([k]) => k))),
    unknownHeaders: head.filter((_, i) => !keys[i]).map((h) => h.trim()).filter(Boolean),
  };
}

export const GUEST_TEMPLATE = 'Name,Group,Role,Phone,Instagram,Diet,Reply\r\nAnita Raman,Influencer,Food creator,+91 98765 43210,@anita.eats,Veg,pending\r\n';
