// Check-in desk: scan or search, confirm the three steps, send the guest to their seat.
// Used under pressure (100 people in 30 minutes), so it is fast, big and hard to misuse.
import { useRef, useState } from 'react';
import { useGuests, useAction } from '../../api/queries';
import { allotSeat, checkIn, setRelease, undoCheckIn, scanToken } from '../../api/guests';
import { errorMessage } from '../../api/client';
import { useNow } from '../../app/useNow';
import { useEvent } from '../../api/queries';
import { toast, useUi } from '../../app/store';
import { guestStats, guestZone } from '@keynote/shared/rules';
import { fmtTime } from '@keynote/shared/dates';
import { initials } from '@keynote/shared/format';
import { GROUPS } from '@keynote/shared/constants';
import { SEATS } from '@keynote/shared/seating';
import type { Guest } from '@keynote/shared/types';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Button } from '../../components/Button';
import { Search } from '../../components/Search';
import { GroupDot, Pill } from '../../components/Pill';
import { Empty, Loading, Note } from '../../components/Note';
import { AddGuestModal, PassModal } from '../guests/GuestModals';
import { CameraScan } from './CameraScan';

const MAX_MATCHES = 6;

function GuestCard({ g, guests, onNext, onPass }: { g: Guest; guests: Guest[]; onNext: () => void; onPass: () => void }) {
  const check = useAction((v: { id: string; undo: boolean }) => (v.undo ? undoCheckIn(v.id) : checkIn(v.id)), { touches: ['guests'] });
  const release = useAction((v: { id: string; signed: boolean }) => setRelease(v.id, v.signed), { touches: ['guests'] });
  const seat = useAction((id: string) => allotSeat(id), { touches: ['guests'], done: (r) => `Seat ${r.guest.seatId}${r.buffer ? ' (buffer seat)' : ''}` });
  const taken = new Set(guests.map((x) => x.seatId).filter(Boolean));
  const free = SEATS.filter((s) => s.zone === guestZone(g) && !taken.has(s.id));
  const busy = check.isPending || release.isPending || seat.isPending;

  const onCheck = () => {
    if (g.reply !== 'confirmed') return toast('Not confirmed. Call the producer.');
    check.mutate({ id: g.id, undo: !!g.checkedInAt });
  };
  const onSeat = () => {
    if (g.seatId) return toast(`Seat ${g.seatId}. Usher takes the guest there.`);
    seat.mutate(g.id);
  };

  return (
    <div className="gcard">
      <div>
        <Pill tone="plain">{GROUPS[g.group].label}</Pill> {g.role && <Pill tone="plain">{g.role}</Pill>}
        <div className="nm" style={{ marginTop: 8 }}>
          {g.name}
        </div>
        <div className="muted">
          {g.handle} · <span className="mono">{g.passCode}</span> · {g.diet}
          {g.notes ? ' · ' + g.notes : ''}
        </div>
      </div>
      {g.reply !== 'confirmed' ? (
        <Note tone="bad" icon="alert">
          <span>
            <b>
              {g.name} has not confirmed ({g.reply}).
            </b>{' '}
            Call the event producer before admitting.
          </span>
        </Note>
      ) : g.checkedInAt ? (
        <Note tone="warn" icon="alert">
          <span>
            <b>Already checked in at {fmtTime(g.checkedInAt)}.</b> Do not scan this pass again.
          </span>
        </Note>
      ) : null}
      {g.reply === 'confirmed' && !g.releaseSignedAt && g.checkedInAt && (
        <Note tone="warn" icon="alert">
          <span>The recording release is not signed yet. Ask the guest to sign before they go in.</span>
        </Note>
      )}
      <div className="steps">
        <button className={'stepbtn' + (g.checkedInAt ? ' done' : '')} disabled={busy} aria-busy={check.isPending || undefined} onClick={onCheck}>
          <b>1. {g.checkedInAt ? 'Checked in' : 'Check in'}</b>
          <span>{g.checkedInAt ? fmtTime(g.checkedInAt) + ' · tap to undo' : 'Tap when the pass is scanned'}</span>
        </button>
        <button className={'stepbtn' + (g.releaseSignedAt ? ' done' : '')} disabled={busy} aria-busy={release.isPending || undefined} onClick={() => release.mutate({ id: g.id, signed: !g.releaseSignedAt })}>
          <b>2. {g.releaseSignedAt ? 'Release signed' : 'Recording release'}</b>
          <span>{g.releaseSignedAt ? 'Covers the YouTube video' : 'Guest signs the form'}</span>
        </button>
        <button className={'stepbtn' + (g.seatId ? ' done' : '')} disabled={busy} aria-busy={seat.isPending || undefined} onClick={onSeat}>
          <b>3. {g.seatId ? 'Seat ' + g.seatId : 'Allot seat'}</b>
          <span>{g.seatId ? 'Usher guides the guest' : free.length ? free.length + ' free in their block' : 'No free seat in their block'}</span>
        </button>
      </div>
      <div className="small muted">Snacks are served at the break and hampers at the end. The hospitality and hamper desks record those so nobody is served twice.</div>
      <div className="actions">
        <Button icon="qr" onClick={onPass}>
          Show pass
        </Button>
        <Button size="lg" variant="primary" onClick={onNext}>
          Next guest
        </Button>
      </div>
    </div>
  );
}

export default function CheckInPage() {
  const now = useNow();
  const { data: ev } = useEvent();
  const { data: guests } = useGuests();
  const { training, sim } = useUi();
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [scan, setScan] = useState(false);
  const [walkIn, setWalkIn] = useState(false);
  const [pass, setPass] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  if (!guests || !ev) return <Loading />;

  const st = guestStats(guests);
  const qq = q.trim().toLowerCase();
  const matches = qq ? guests.filter((g) => (g.name + g.passCode + g.phone + (g.handle ?? '')).toLowerCase().includes(qq)).slice(0, MAX_MATCHES) : [];
  const g = openId ? guests.find((x) => x.id === openId) : undefined;
  const feed = guests
    .filter((x) => x.checkedInAt)
    .sort((a, b) => (b.checkedInAt! > a.checkedInAt! ? 1 : -1))
    .slice(0, 8);
  const waiting = guests.filter((x) => x.reply === 'confirmed' && !x.checkedInAt).length;

  const onType = (v: string) => {
    setQ(v);
    // a pass code that matches exactly opens the guest at once
    const exact = guests.find((x) => x.passCode.toLowerCase() === v.trim().toLowerCase());
    setOpenId(exact ? exact.id : null);
  };
  const next = () => {
    setOpenId(null);
    setQ('');
    input.current?.focus();
  };
  const onScanned = (text: string) => {
    setScan(false);
    scanToken(text)
      .then((found) => {
        setQ(found.passCode);
        setOpenId(found.id);
      })
      .catch((e) => toast(errorMessage(e)));
  };

  return (
    <>
      <PageHead
        title="Check-in desk"
        sub="Scan or search, confirm the three steps, send the guest to their seat. Built for a phone or tablet at the desk."
        actions={
          <>
            <Button icon="plus" onClick={() => setWalkIn(true)}>
              Walk-in guest
            </Button>
            {training && !sim.on && now.date !== ev.date && <span className="chip">Rehearse the day to try this with arrivals</span>}
          </>
        }
      />
      <Kpis>
        <Kpi label="Checked in" value={st.checked} of={st.confirmed} />
        <Kpi label="Still to arrive" value={waiting} />
        <Kpi label="Seated" value={st.seated} of={st.confirmed} />
        <Kpi label="Releases signed" value={st.release} of={st.confirmed} />
      </Kpis>
      <div className="deskbox">
        <div className="card">
          <div className="ch">
            <h2>Find a guest</h2>
            <Button icon="scan" variant="primary" onClick={() => setScan(true)} style={{ minHeight: 44 }}>
              Scan pass
            </Button>
          </div>
          <Search
            ref={input}
            label="Pass code, name or phone"
            boxStyle={{ maxWidth: 'none', marginBottom: 10, marginTop: 10 }}
            className="bigin"
            style={{ paddingLeft: 34 }}
            autoComplete="off"
            autoFocus
            placeholder="W2F-INF-014 or a name"
            value={q}
            onChange={(e) => onType(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matches[0]) setOpenId(matches[0].id);
            }}
          />
          {matches.length ? (
            <div className="list">
              {matches.map((x) => (
                <div className="li" key={x.id}>
                  <GroupDot zone={x.group} />
                  <div className="grow">
                    <div>{x.name}</div>
                    <div className="small muted mono">
                      {x.passCode} · {x.reply}
                      {x.checkedInAt ? ' · in at ' + fmtTime(x.checkedInAt) : ''}
                    </div>
                  </div>
                  <Button size="sm" onClick={() => setOpenId(x.id)} style={{ minHeight: 44 }}>
                    Open
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            q && <Empty>No guest found. Check the spelling or ask the producer.</Empty>
          )}
          <div style={{ marginTop: 14 }}>
            <h3 style={{ marginBottom: 6 }}>Latest arrivals</h3>
            {feed.length ? (
              <div className="list">
                {feed.map((x) => (
                  <div className="li" key={x.id}>
                    <span className="avatar">{initials(x.name)}</span>
                    <div className="grow">{x.name}</div>
                    <span className="small muted">{fmtTime(x.checkedInAt!)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="small muted">No arrivals yet.</p>
            )}
          </div>
        </div>
        <div>
          {g ? (
            <GuestCard g={g} guests={guests} onNext={next} onPass={() => setPass(g.id)} />
          ) : (
            <Empty>
              Scan the pass, or type a pass code, name or phone number. Press Enter to open the first match.
            </Empty>
          )}
        </div>
      </div>
      {scan && <CameraScan onResult={onScanned} onClose={() => setScan(false)} />}
      {walkIn && (
        <AddGuestModal
          walkIn
          onClose={() => setWalkIn(false)}
          onAdded={(ng) => {
            setQ(ng.passCode);
            setOpenId(ng.id);
          }}
        />
      )}
      {pass && <PassModal guestId={pass} onClose={() => setPass(null)} />}
    </>
  );
}
