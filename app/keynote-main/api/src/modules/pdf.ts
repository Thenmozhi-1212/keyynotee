// Printable PDFs (guide B9), made by the server so everyone prints the same thing. Each one carries
// "Confidential - event use only", needs the producer or founder, and writes an audit row.
// Print the guest list and seating chart the evening before and again 2 hours before doors open.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { z } from 'zod';
import { GROUPS, ZONE_LABEL } from '@keynote/shared/constants';
import { fmtDate, fmtHHMM, fmtTime, istParts } from '@keynote/shared/dates';
import { guestStats, kitIsShort, kitNeed, kitStock } from '@keynote/shared/rules';
import { ROWS, COLS, AISLE_BEFORE, SEATS } from '@keynote/shared/seating';
import type { Guest, ZoneKey } from '@keynote/shared/types';
import { inTx } from '../db/tx';
import { parse } from '../http/errors';
import { PLANNERS } from '../http/roles';
import { audit } from '../lib/log';
import { guestRows, toEvent, toGuest, toKit, toMember, toShowItem, toVendor } from './dto';
import { viewOf } from './common';

type Doc = PDFKit.PDFDocument;
const INK = '#141414';
const MUTED = '#6B6B63';
const LINE = '#D8D8D0';
/** Seat-zone colours from the design tokens (light theme), so print matches the screen. */
const ZONE_FILL: Record<ZoneKey, string> = { inf: '#F2C94C', int: '#7AA7E8', biz: '#B49AE6', fam: '#6CC3B5', crew: '#C9C9C1', buf: '#FFFFFF' };
/** "Rs 1,00,000": Helvetica in PDFs has no rupee sign. */
const rs = (n: number | null) => (n == null ? 'To quote' : 'Rs ' + n.toLocaleString('en-IN'));

/** Render a document to a buffer and send it as a download with a clear name. */
async function send(reply: FastifyReply, name: string, layout: 'portrait' | 'landscape', draw: (doc: Doc) => Promise<void> | void) {
  const doc = new PDFDocument({ size: 'A4', layout, margin: 36, bufferPages: true, info: { Title: `Keynote ${name}` } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))));
  await draw(doc);
  // footer on every page
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // the footer sits below the margin; without this PDFKit starts a new page
    const y = doc.page.height - 26;
    doc.fontSize(7).fillColor(MUTED).text(`Confidential - event use only · printed ${fmtTime(new Date().toISOString())}, ${fmtDate(istParts(new Date()).ymd)} · page ${i + 1} of ${range.count}`, 36, y, { width: doc.page.width - 72, align: 'center', lineBreak: false });
  }
  doc.end();
  const pdf = await done;
  return reply
    .header('content-type', 'application/pdf')
    .header('content-disposition', `attachment; filename="keynote-${name}-${istParts(new Date()).ymd}.pdf"`)
    .send(pdf);
}

function heading(doc: Doc, title: string, sub: string) {
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(16).text(title, { lineGap: 2 });
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(sub);
  doc.moveDown(0.8);
}

/** A simple table that starts a new page (and repeats the header) when it runs out of room. */
function table(doc: Doc, cols: { label: string; width: number; align?: 'left' | 'right' }[], rows: (string | number | null | undefined)[][]) {
  const x0 = doc.page.margins.left;
  const bottom = () => doc.page.height - doc.page.margins.bottom - 20;
  const header = () => {
    let x = x0;
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED);
    cols.forEach((c) => {
      doc.text(c.label, x, y, { width: c.width - 6, align: c.align ?? 'left', lineBreak: false });
      x += c.width;
    });
    doc.x = x0;
    doc.y = y + 10;
    doc.moveTo(x0, doc.y).lineTo(x0 + cols.reduce((a, c) => a + c.width, 0), doc.y).strokeColor(LINE).lineWidth(0.5).stroke();
    doc.moveDown(0.3);
  };
  header();
  doc.font('Helvetica').fontSize(8.5).fillColor(INK);
  for (const r of rows) {
    const h = Math.max(...r.map((v, i) => doc.heightOfString(String(v ?? ''), { width: cols[i].width - 6 }))) + 4;
    if (doc.y + h > bottom()) {
      doc.addPage();
      header();
      doc.font('Helvetica').fontSize(8.5).fillColor(INK);
    }
    const y = doc.y;
    let x = x0;
    r.forEach((v, i) => {
      doc.text(String(v ?? ''), x, y, { width: cols[i].width - 6, align: cols[i].align ?? 'left' });
      x += cols[i].width;
    });
    doc.y = y + h;
    doc.x = x0;
  }
  doc.moveDown(0.6);
}

/** Draw a QR code as squares, so the PDF needs no images. */
function qr(doc: Doc, text: string, x: number, y: number, size: number) {
  const m = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
  const cell = size / (m.size + 2);
  doc.rect(x, y, size, size).fill('#FFFFFF');
  doc.fillColor('#000000');
  for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.get(r, c)) doc.rect(x + (c + 1) * cell, y + (r + 1) * cell, cell, cell).fill();
}

export function registerPdf(app: FastifyInstance) {
  const load = async (req: FastifyRequest) => {
    const view = viewOf(app, req);
    const ev = toEvent(await app.db.selectFrom('events').selectAll().where('id', '=', req.actor.eventId).executeTakeFirstOrThrow());
    const guests = (await guestRows(app.db, req.actor.eventId).orderBy('g.sort').execute()).map((r) => toGuest(r, view));
    return { view, ev, guests, sub: `${ev.name} · ${fmtDate(ev.date)} · ${ev.venue}` };
  };
  const logged = (req: FastifyRequest, what: string, rows: number) => inTx(app.db, (tx) => audit(tx, req.actor, `export.${what}`, 'events', req.actor.eventId, undefined, { rows, format: 'pdf' }));

  // Passes, 6 per A4 page, for guests without phones. ?group=inf|int|biz|fam to print one group.
  app.get('/exports/passes.pdf', { config: { roles: PLANNERS } }, async (req, reply) => {
    const { group } = parse(z.object({ group: z.enum(['inf', 'int', 'biz', 'fam']).optional() }), req.query);
    const { ev, guests } = await load(req);
    const list = guests.filter((g) => g.reply === 'confirmed' && (!group || g.group === group));
    await logged(req, 'passes', list.length);
    return send(reply, 'passes', 'portrait', (doc) => {
      const W = (doc.page.width - 72) / 2;
      const H = (doc.page.height - 72 - 20) / 3;
      list.forEach((g, i) => {
        if (i && i % 6 === 0) doc.addPage();
        const x = 36 + (i % 2) * W;
        const y = 36 + Math.floor((i % 6) / 2) * H;
        doc.roundedRect(x + 4, y + 4, W - 8, H - 8, 8).lineWidth(0.6).dash(3, { space: 3 }).strokeColor(LINE).stroke().undash();
        doc.font('Helvetica-Bold').fontSize(9).fillColor(MUTED).text(ev.name.toUpperCase(), x + 18, y + 18, { width: W - 36 });
        doc.font('Helvetica').fontSize(8).text(`${fmtDate(ev.date)} · doors 4:00 PM · ${ev.venue}`, { width: W - 36 });
        qr(doc, g.passToken ?? g.passCode, x + 18, y + 50, 120);
        const tx = x + 150;
        doc.font('Helvetica-Bold').fontSize(13).fillColor(INK).text(g.name, tx, y + 56, { width: W - 168 });
        doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(GROUPS[g.group].label, { width: W - 168 });
        doc.moveDown(0.6).font('Helvetica-Bold').fontSize(18).fillColor(INK).text(g.seatId ? `Seat ${g.seatId}` : 'Seat at the desk', { width: W - 168 });
        doc.font('Courier').fontSize(10).text(g.passCode, { width: W - 168 });
        doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text('Show this pass at the desk. One person, one entry.', x + 18, y + H - 30, { width: W - 36 });
      });
      if (!list.length) doc.font('Helvetica').fontSize(11).text('No confirmed guests to print.');
    });
  });

  // Seating chart: the hall map with zone colours, then a seat-by-seat table.
  app.get('/exports/seating.pdf', { config: { roles: PLANNERS } }, async (req, reply) => {
    const { ev, guests, sub } = await load(req);
    const bySeat = new Map(guests.filter((g) => g.seatId).map((g) => [g.seatId!, g]));
    await logged(req, 'seating', bySeat.size);
    return send(reply, 'seating-chart', 'landscape', (doc) => {
      heading(doc, 'Seating chart', `${sub} · ${bySeat.size} of ${ev.hallSeats} seats taken · screen and stage at the top`);
      const gap = 14;
      const cw = (doc.page.width - 72 - 30 - gap * AISLE_BEFORE.length) / COLS;
      const ch = 34;
      const top = doc.y + 18;
      doc.rect(36 + 30, top - 18, doc.page.width - 102, 10).fill('#141414');
      doc.fillColor('#FFFFFF').fontSize(7).text('SCREEN AND STAGE', 36 + 30, top - 16.5, { width: doc.page.width - 102, align: 'center' });
      ROWS.forEach((row, r) => {
        const y = top + 6 + r * (ch + 4);
        doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(9).text(row, 36, y + ch / 2 - 5, { width: 20 });
        for (let c = 1; c <= COLS; c++) {
          const s = SEATS[r * COLS + c - 1];
          const x = 36 + 30 + (c - 1) * cw + AISLE_BEFORE.filter((a) => c >= a).length * gap;
          const g = bySeat.get(s.id);
          doc.roundedRect(x + 1, y, cw - 2, ch, 3).fillAndStroke(ZONE_FILL[s.zone], s.zone === 'buf' ? '#999990' : ZONE_FILL[s.zone]);
          doc.fillColor(INK).font('Helvetica-Bold').fontSize(6.5).text(s.id, x + 3, y + 3, { width: cw - 6, lineBreak: false });
          if (g) doc.font('Helvetica').fontSize(6).text(g.name.split(' ')[0], x + 3, y + 13, { width: cw - 6, height: 18, ellipsis: true });
          if (g?.checkedInAt) doc.circle(x + cw - 7, y + 6, 2.5).fill('#17794E');
        }
      });
      doc.y = top + 6 + ROWS.length * (ch + 4) + 10;
      doc.x = 36;
      let lx = 36;
      (Object.keys(ZONE_FILL) as ZoneKey[]).forEach((z) => {
        doc.rect(lx, doc.y, 9, 9).fillAndStroke(ZONE_FILL[z], '#999990');
        doc.fillColor(INK).font('Helvetica').fontSize(8).text(ZONE_LABEL[z], lx + 13, doc.y + 1, { lineBreak: false });
        lx += 13 + doc.widthOfString(ZONE_LABEL[z]) + 16;
      });
      doc.circle(lx + 4, doc.y + 4.5, 2.5).fill('#17794E');
      doc.fillColor(INK).text('checked in', lx + 11, doc.y + 1, { lineBreak: false });
      doc.addPage({ layout: 'portrait' });
      heading(doc, 'Seat by seat', sub);
      table(
        doc,
        [{ label: 'Seat', width: 50 }, { label: 'Zone', width: 130 }, { label: 'Guest', width: 170 }, { label: 'Group', width: 95 }, { label: 'Pass code', width: 78 }],
        SEATS.filter((s) => bySeat.has(s.id)).map((s) => {
          const g = bySeat.get(s.id)!;
          return [s.id, ZONE_LABEL[s.zone], g.name, GROUPS[g.group].short, g.passCode];
        }),
      );
    });
  });

  // Guest list: name, group, reply, seat, full phone. The gate copy if the network fails.
  app.get('/exports/guests.pdf', { config: { roles: PLANNERS } }, async (req, reply) => {
    const { guests, sub } = await load(req);
    const order: Record<string, number> = { confirmed: 0, waitlist: 1, pending: 2, declined: 3 };
    const list = [...guests].sort((a, b) => order[a.reply] - order[b.reply] || a.name.localeCompare(b.name));
    await logged(req, 'guests', list.length);
    return send(reply, 'guest-list', 'portrait', (doc) => {
      heading(doc, 'Guest list', `${sub} · ${guests.filter((g) => g.reply === 'confirmed').length} confirmed of ${guests.length} invited`);
      table(
        doc,
        [{ label: '', width: 18 }, { label: 'Name', width: 140 }, { label: 'Group', width: 70 }, { label: 'Reply', width: 62 }, { label: 'Seat', width: 38 }, { label: 'Phone', width: 100 }, { label: 'Pass code', width: 95 }],
        list.map((g) => ['[ ]', g.name, GROUPS[g.group].short, g.reply, g.seatId, g.phone, g.passCode]),
      );
    });
  });

  // Call sheet: run of show and vendors, then one page per division with lead, deputy, call time and phones.
  app.get('/exports/call-sheet.pdf', { config: { roles: PLANNERS } }, async (req, reply) => {
    const { view, sub } = await load(req);
    const ev = req.actor.eventId;
    const [divisions, team, show, vendors] = await Promise.all([
      app.db.selectFrom('divisions').selectAll().where('event_id', '=', ev).orderBy('sort').execute(),
      app.db.selectFrom('team_members').selectAll().where('event_id', '=', ev).orderBy('sort').execute(),
      app.db.selectFrom('run_of_show_items').selectAll().where('event_id', '=', ev).orderBy('start_at').execute(),
      app.db.selectFrom('vendors').selectAll().where('event_id', '=', ev).orderBy('sort').execute(),
    ]);
    const people = team.map((t) => toMember(t, view));
    await logged(req, 'call_sheet', people.length);
    return send(reply, 'call-sheet', 'portrait', (doc) => {
      heading(doc, 'Call sheet', sub);
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Run of show');
      doc.moveDown(0.3);
      table(doc, [{ label: 'Time', width: 50 }, { label: 'Min', width: 30, align: 'right' }, { label: 'Segment', width: 270 }, { label: 'Who', width: 173 }], show.map(toShowItem).map((s) => [fmtHHMM(s.start), s.minutes, s.segment, s.who]));
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Vendors');
      doc.moveDown(0.3);
      table(doc, [{ label: 'Category', width: 130 }, { label: 'Vendor', width: 170 }, { label: 'Contact', width: 110 }, { label: 'Status', width: 113 }], vendors.map(toVendor).map((v) => [v.category, v.name, v.contact || '-', v.status]));
      for (const d of divisions) {
        doc.addPage();
        const members = people.filter((p) => p.divisionId === d.id);
        heading(doc, d.name, `Call time ${fmtHHMM(d.call_time)} · ${members.length} people · ${sub}`);
        table(
          doc,
          [{ label: 'Name', width: 140 }, { label: 'Role', width: 170 }, { label: '', width: 50 }, { label: 'Type', width: 50 }, { label: 'Phone', width: 113 }],
          members.map((m) => [m.name, m.role, m.isLead ? 'Lead' : m.isDeputy ? 'Deputy' : '', m.kind, m.phone]),
        );
      }
    });
  });

  // After-event summary: attendance, no-shows, hampers, snacks, issues, budget.
  app.get('/exports/summary.pdf', { config: { roles: PLANNERS } }, async (req, reply) => {
    const { guests, sub } = await load(req);
    const ev = req.actor.eventId;
    const [kits, issues, budget, team] = await Promise.all([
      app.db.selectFrom('hamper_kits').selectAll().where('event_id', '=', ev).orderBy('sort').execute(),
      app.db.selectFrom('issues').select(['status', 'severity']).where('event_id', '=', ev).execute(),
      app.db.selectFrom('budget_lines').select(['planned', 'paid']).where('event_id', '=', ev).execute(),
      app.db.selectFrom('team_members').select(['arrived_at']).where('event_id', '=', ev).execute(),
    ]);
    const st = guestStats(guests);
    const noShows = guests.filter((g) => g.reply === 'confirmed' && !g.checkedInAt);
    await logged(req, 'summary', guests.length);
    return send(reply, 'after-event-summary', 'portrait', (doc) => {
      heading(doc, 'After the event', sub);
      const line = (k: string, v: string | number) => {
        doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(k, 36, doc.y, { continued: true, width: 300 }).fillColor(INK).font('Helvetica-Bold').text(`  ${v}`);
      };
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Attendance').moveDown(0.3);
      line('Confirmed guests', st.confirmed);
      line('Checked in', `${st.checked} (${st.confirmed ? Math.round((st.checked * 100) / st.confirmed) : 0}%)`);
      line('No-shows', noShows.length);
      line('Recording releases signed', st.release);
      line('Team arrived', `${team.filter((t) => t.arrived_at).length} of ${team.length}`);
      doc.moveDown(0.8).font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Hospitality').moveDown(0.3);
      line('Snacks served', st.snack);
      line('Hampers issued', st.hamper);
      doc.moveDown(0.5);
      table(
        doc,
        [{ label: 'Kit', width: 200 }, { label: 'Needed', width: 70, align: 'right' }, { label: 'Received', width: 70, align: 'right' }, { label: 'Left over', width: 70, align: 'right' }, { label: '', width: 113 }],
        kits.map(toKit).map((k) => [k.label, kitNeed(k.key, guests), k.received, kitStock(k, guests), kitIsShort(k, guests) ? 'Was short' : '']),
      );
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Issues').moveDown(0.3);
      line('Logged', issues.length);
      line('Still open', issues.filter((i) => i.status !== 'Resolved').length);
      line('High or critical', issues.filter((i) => i.severity === 'High' || i.severity === 'Critical').length);
      doc.moveDown(0.8).font('Helvetica-Bold').fontSize(11).fillColor(INK).text('Budget').moveDown(0.3);
      const planned = budget.reduce((a, b) => a + (b.planned ?? 0), 0);
      const paid = budget.reduce((a, b) => a + (b.paid ?? 0), 0);
      line('Planned', rs(planned || null));
      line('Paid', rs(paid || null));
      line('Left to pay', rs(planned - paid));
      if (noShows.length) {
        doc.addPage();
        heading(doc, 'No-shows', 'Confirmed guests who did not check in, for the thank-you and photo lists.');
        table(doc, [{ label: 'Name', width: 200 }, { label: 'Group', width: 100 }, { label: 'Phone', width: 120 }, { label: 'Pass code', width: 103 }], noShows.map((g: Guest) => [g.name, GROUPS[g.group].short, g.phone, g.passCode]));
      }
    });
  });
}
