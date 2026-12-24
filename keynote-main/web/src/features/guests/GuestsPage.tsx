// Guests and passes: every invitee, their reply, QR pass, seat, recording release and diet.
import { useState } from 'react';
import type { Guest, Reply } from '@keynote/shared/types';
import { useGuests, useAction, patchCached } from '../../api/queries';
import { setReply, setRelease, passToken } from '../../api/guests';
import { guestStats } from '@keynote/shared/rules';
import { GROUPS, GROUP_KEYS, REPLIES, GUESTS_PER_PAGE, PASSES_PER_PAGE } from '@keynote/shared/constants';
import { cap, num } from '@keynote/shared/format';
import { PageHead } from '../../components/PageHead';
import { ImportGuestsModal } from './ImportGuestsModal';
import { useUi } from '../../app/store';
import { Kpi, Kpis } from '../../components/Kpi';
import { Button } from '../../components/Button';
import { Search } from '../../components/Search';
import { Segment } from '../../components/Tabs';
import { GroupDot, Pill } from '../../components/Pill';
import { Table } from '../../components/Table';
import { Empty, Loading } from '../../components/Note';
import { QrCode } from '../../components/QrCode';
import { AddGuestModal, GuestModal, PassModal } from './GuestModals';

export default function GuestsPage() {
  const { data: guests } = useGuests();
  const [q, setQ] = useState('');
  const [gf, setGf] = useState('all');
  const [gs, setGs] = useState('all');
  const [view, setView] = useState<'table' | 'passes'>('table');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<{ kind: 'guest' | 'pass'; id: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const role = useUi((s) => s.role);
  const planner = role === 'founder' || role === 'producer';

  const reply = useAction((v: { id: string; reply: Reply }) => setReply(v.id, v.reply), {
    touches: ['guests', 'parking'],
    // changing a confirmed guest to anything else removes their seat
    optimistic: (qc, v) => patchCached<Guest>(qc, 'guests', (g) => g.id === v.id, v.reply === 'confirmed' ? { reply: v.reply } : { reply: v.reply, seatId: undefined }),
  });
  const release = useAction((v: { id: string; signed: boolean }) => setRelease(v.id, v.signed), {
    touches: ['guests'],
    optimistic: (qc, v) => patchCached<Guest>(qc, 'guests', (g) => g.id === v.id, { releaseSignedAt: v.signed ? new Date().toISOString() : undefined }),
  });
  if (!guests) return <Loading />;

  const st = guestStats(guests);
  let l = guests;
  if (gf !== 'all') l = l.filter((g) => g.group === gf);
  if (gs !== 'all') l = l.filter((g) => g.reply === gs);
  if (q) {
    const s = q.toLowerCase();
    l = l.filter((g) => (g.name + (g.handle ?? '') + g.passCode + g.phone + g.role).toLowerCase().includes(s));
  }
  const passList = l.filter((g) => g.reply === 'confirmed');
  const total = view === 'table' ? l.length : passList.length;
  const per = view === 'table' ? GUESTS_PER_PAGE : PASSES_PER_PAGE;
  const pages = Math.max(1, Math.ceil(total / per));
  const p = Math.min(page, pages - 1);
  const resetPage = () => setPage(0);

  return (
    <>
      <PageHead
        title="Guests and passes"
        sub="Every invitee, their reply, QR pass, seat, recording release and diet. Phone numbers show in full only to the founder, producer and desk."
        actions={
          <>
            {planner && <Button onClick={() => setImporting(true)}>Import from spreadsheet</Button>}
            {planner && (
              <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
                Add guest
              </Button>
            )}
          </>
        }
      />
      <Kpis>
        <Kpi label="Invited" value={guests.length} hint="about 130 planned" />
        <Kpi label="Confirmed" value={st.confirmed} hint="target 100" />
        <Kpi label="Waiting for reply" value={guests.filter((g) => g.reply === 'pending').length} />
        <Kpi label="Waitlist" value={guests.filter((g) => g.reply === 'waitlist').length} />
        <Kpi label="Release signed" value={st.release} of={st.confirmed} hint={st.confirmed - st.release + ' still to sign'} />
      </Kpis>
      <div className="tools">
        <Search label="Search guests" placeholder="Search name, handle, phone or pass code" value={q} onChange={(e) => { setQ(e.target.value); resetPage(); }} />
        <select className="sel" aria-label="Group" value={gf} onChange={(e) => { setGf(e.target.value); resetPage(); }}>
          <option value="all">All groups</option>
          {GROUP_KEYS.map((k) => (
            <option key={k} value={k}>
              {GROUPS[k].label}
            </option>
          ))}
        </select>
        <select className="sel" aria-label="Reply" value={gs} onChange={(e) => { setGs(e.target.value); resetPage(); }}>
          <option value="all">All replies</option>
          {REPLIES.map((k) => (
            <option key={k} value={k}>
              {cap(k)}
            </option>
          ))}
        </select>
        <Segment style={{ marginLeft: 'auto' }} value={view} onChange={(v) => { setView(v); resetPage(); }} items={[['table', 'Table'], ['passes', 'QR pass sheet']]} />
      </div>
      {view === 'table' ? (
        <Table
          head={
            <>
              <th>Guest</th>
              <th>Group</th>
              <th>Reply</th>
              <th>Phone</th>
              <th>Seat</th>
              <th>Release</th>
              <th>Diet</th>
              <th>Pass</th>
            </>
          }
        >
          {l.length ? (
            l.slice(p * per, p * per + per).map((g) => (
              <tr key={g.id}>
                <td>
                  <div className="cellmain">
                    <a href="#" onClick={(e) => { e.preventDefault(); setOpen({ kind: 'guest', id: g.id }); }} style={{ color: 'inherit' }}>
                      {g.name}
                    </a>
                  </div>
                  <div className="cellsub">
                    {g.handle || g.role}
                    {g.followers ? ' · ' + num(g.followers) + ' followers' : ''}
                  </div>
                </td>
                <td className="nw">
                  <GroupDot zone={g.group} /> {GROUPS[g.group].short}
                  {g.role === 'Model' ? ' (model)' : ''}
                </td>
                <td>
                  <select className="sel" aria-label="Reply" value={g.reply} onChange={(e) => reply.mutate({ id: g.id, reply: e.target.value as Reply })}>
                    {REPLIES.map((k) => (
                      <option key={k} value={k}>
                        {cap(k)}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="nw mono">{g.phone}</td>
                <td className="nw">
                  {g.reply === 'confirmed' ? g.seatId ? <b className="mono">{g.seatId}</b> : <Pill tone="warn">Not seated</Pill> : <span className="muted">-</span>}
                </td>
                <td>
                  <input type="checkbox" checked={!!g.releaseSignedAt} onChange={(e) => release.mutate({ id: g.id, signed: e.target.checked })} aria-label="Release signed" />
                </td>
                <td>{g.diet}</td>
                <td className="nw">
                  {g.reply === 'confirmed' ? (
                    <Button size="sm" icon="qr" onClick={() => setOpen({ kind: 'pass', id: g.id })}>
                      Pass
                    </Button>
                  ) : (
                    <span className="muted small">After confirming</span>
                  )}
                </td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={8}>
                <Empty>No guests match.</Empty>
              </td>
            </tr>
          )}
        </Table>
      ) : (
        <>
          <div className="passes">
            {passList.slice(p * per, p * per + per).map((g) => (
              <div className="minipass" key={g.id}>
                <div className="qr">
                  <QrCode text={passToken(g)} size={76} fallback={g.passCode} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="cellmain" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {g.name}
                  </div>
                  <div className="small muted">
                    {GROUPS[g.group].short} · Seat {g.seatId || '?'}
                  </div>
                  <div className="mono xs muted">{g.passCode}</div>
                  <Button size="sm" style={{ marginTop: 4 }} onClick={() => setOpen({ kind: 'pass', id: g.id })}>
                    Open
                  </Button>
                </div>
              </div>
            ))}
          </div>
          {!passList.length && <Empty>No confirmed guests match.</Empty>}
        </>
      )}
      <div className="tools" style={{ justifyContent: 'space-between' }}>
        <span className="small muted">
          {total} guests · page {p + 1} of {pages}
        </span>
        <div className="actions">
          <Button size="sm" disabled={p <= 0} onClick={() => setPage(p - 1)}>
            Previous
          </Button>
          <Button size="sm" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>
            Next
          </Button>
        </div>
      </div>
      {open?.kind === 'guest' && <GuestModal guestId={open.id} onClose={() => setOpen(null)} />}
      {open?.kind === 'pass' && <PassModal guestId={open.id} onClose={() => setOpen(null)} />}
      {adding && <AddGuestModal onClose={() => setAdding(false)} />}
      {importing && <ImportGuestsModal onClose={() => setImporting(false)} />}
    </>
  );
}
