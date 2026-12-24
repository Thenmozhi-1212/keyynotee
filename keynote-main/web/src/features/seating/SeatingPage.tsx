// Seating: 120 seats. Influencers and models centre front, interns behind them, business people
// on aisle seats, friends and family in side blocks. Crew and buffer seats never go to guests
// unless the producer overrides.
import { useState } from 'react';
import { useGuests, useAction } from '../../api/queries';
import { assignSeat, autoSeatAll, clearAllSeats, unseat } from '../../api/guests';
import { toast } from '../../app/store';
import { guestZone } from '@keynote/shared/rules';
import { fmtTime } from '@keynote/shared/dates';
import { initials } from '@keynote/shared/format';
import { GROUPS, ZONE_LABEL } from '@keynote/shared/constants';
import type { ZoneKey } from '@keynote/shared/types';
import { SEATS, SEAT_BY_ID } from '@keynote/shared/seating';
import { SeatMap } from './SeatMap';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Button } from '../../components/Button';
import { GroupDot } from '../../components/Pill';
import { Modal } from '../../components/Modal';
import { Empty, Loading, Note } from '../../components/Note';

const ZONES: ZoneKey[] = ['inf', 'int', 'biz', 'fam', 'crew', 'buf'];

function SeatModal({ seatId, onClose }: { seatId: string; onClose: () => void }) {
  const { data: guests = [] } = useGuests();
  const s = SEAT_BY_ID[seatId];
  const g = guests.find((x) => x.seatId === seatId);
  const place = useAction((v: { guestId: string }) => assignSeat(v.guestId, seatId), { touches: ['guests'], done: (r) => `${r.name} seated at ${seatId}` });
  const remove = useAction((id: string) => unseat(id), { touches: ['guests'] });
  const zone = s.zone;
  const guestZoneSeat = zone === 'inf' || zone === 'int' || zone === 'biz' || zone === 'fam';
  const elig = guestZoneSeat ? guests.filter((x) => x.reply === 'confirmed' && !x.seatId && guestZone(x) === zone) : [];
  return (
    <Modal
      title={'Seat ' + seatId}
      label="Seat"
      onClose={onClose}
      headExtra={<span className="chip">{ZONE_LABEL[zone]}</span>}
      footer={
        g ? (
          <>
            <Button variant="danger" busy={remove.isPending} onClick={() => remove.mutate(g.id, { onSuccess: onClose })}>
              Remove from seat
            </Button>
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      <div className="mb">
        {g ? (
          <div className="li">
            <span className="avatar">{initials(g.name)}</span>
            <div className="grow">
              <div>{g.name}</div>
              <div className="small muted">
                {GROUPS[g.group].label} · {g.checkedInAt ? 'checked in at ' + fmtTime(g.checkedInAt) : 'not arrived'}
              </div>
            </div>
          </div>
        ) : (
          <>
            {zone === 'crew' && (
              <Note>
                <span>Held for crew, cameras and the control desk.</span>
              </Note>
            )}
            {zone === 'buf' && (
              <Note>
                <span>Buffer seat for swaps and late VIPs.</span>
              </Note>
            )}
            {elig.length ? (
              <div className="list">
                {elig.slice(0, 12).map((x) => (
                  <div className="li" key={x.id}>
                    <span className="avatar">{initials(x.name)}</span>
                    <div className="grow">{x.name}</div>
                    <Button size="sm" busy={place.isPending && place.variables?.guestId === x.id} onClick={() => place.mutate({ guestId: x.id }, { onSuccess: onClose })}>
                      Seat here
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              guestZoneSeat && <Empty>No unseated guests for this block.</Empty>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export default function SeatingPage() {
  const { data: guests } = useGuests();
  const [selId, setSelId] = useState<string | null>(null);
  const [seatOpen, setSeatOpen] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const auto = useAction(() => autoSeatAll(), { touches: ['guests'], done: 'Guests seated by group' });
  const clear = useAction(() => clearAllSeats(), { touches: ['guests'], done: 'All seats cleared' });
  const place = useAction((v: { guestId: string; seatId: string }) => assignSeat(v.guestId, v.seatId), { touches: ['guests'], done: (g, v) => `${g.name} seated at ${v.seatId}` });
  if (!guests) return <Loading />;

  const sel = selId ? guests.find((g) => g.id === selId) ?? null : null;
  const taken = new Set(guests.map((g) => g.seatId).filter(Boolean));
  const unseated = guests.filter((g) => g.reply === 'confirmed' && !g.seatId);
  const zoneStat = (['inf', 'int', 'biz', 'fam'] as const).map((z) => {
    const seats = SEATS.filter((s) => s.zone === z);
    return { z, total: seats.length, used: seats.filter((s) => taken.has(s.id)).length };
  });

  const onSeat = (seatId: string) => {
    const occupied = guests.some((x) => x.seatId === seatId);
    if (sel && !occupied) {
      if (SEAT_BY_ID[seatId].zone === guestZone(sel)) {
        place.mutate({ guestId: sel.id, seatId }, { onSuccess: () => setSelId(null) });
      } else toast("Pick a highlighted seat in the guest's block");
      return;
    }
    setSeatOpen(seatId);
  };

  return (
    <>
      <PageHead
        title="Seating"
        sub="120 seats: 100 for guests, 12 for crew, cameras and the control desk, and 8 kept free as a buffer."
        actions={
          <>
            <Button icon="seat" busy={auto.isPending} onClick={() => auto.mutate()}>
              Auto-seat guests
            </Button>
            <Button variant="danger" busy={clear.isPending} onClick={() => (confirmClear ? clear.mutate(undefined, { onSettled: () => setConfirmClear(false) }) : (setConfirmClear(true), setTimeout(() => setConfirmClear(false), 4000)))}>
              {confirmClear ? 'Tap again to clear' : 'Clear all seats'}
            </Button>
          </>
        }
      />
      <Kpis>
        {zoneStat.map((z) => (
          <Kpi key={z.z} label={ZONE_LABEL[z.z]} value={z.used} of={z.total} hint={z.total - z.used + ' free'} />
        ))}
        <Kpi label="Confirmed without a seat" value={unseated.length} tone={unseated.length ? 'warn' : ''} />
      </Kpis>
      <div className="grid g32">
        <div className="card">
          <div className="ch">
            <h2>Hall map</h2>
            <div className="legend">
              {ZONES.map((z) => (
                <span key={z}>
                  <GroupDot zone={z} />
                  {ZONE_LABEL[z]}
                </span>
              ))}
            </div>
          </div>
          {sel && (
            <Note tone="brand" style={{ marginBottom: 8 }}>
              <span>
                Placing <b>{sel.name}</b>. Pick a highlighted seat in the {ZONE_LABEL[guestZone(sel)].toLowerCase()} block.
              </span>
              <Button size="sm" style={{ marginLeft: 'auto' }} onClick={() => setSelId(null)}>
                Cancel
              </Button>
            </Note>
          )}
          <SeatMap guests={guests} highlightZone={sel ? guestZone(sel) : null} onSeat={onSeat} />
          <p className="small muted">Dashed seats are free and reserved for that group. A green dot means the guest has checked in.</p>
        </div>
        <div className="card">
          <div className="ch">
            <h2>Confirmed, not yet seated</h2>
            <span className="small muted">{unseated.length}</span>
          </div>
          {unseated.length ? (
            <>
              <div className="list">
                {unseated.slice(0, 14).map((g) => (
                  <div className="li" key={g.id}>
                    <GroupDot zone={g.group} />
                    <div className="grow">
                      <div>{g.name}</div>
                      <div className="small muted">{g.role || GROUPS[g.group].short}</div>
                    </div>
                    <Button size="sm" onClick={() => { setSelId(g.id); toast('Now pick a highlighted seat'); }}>
                      Pick a seat
                    </Button>
                  </div>
                ))}
              </div>
              {unseated.length > 14 && <p className="small muted">and {unseated.length - 14} more</p>}
            </>
          ) : (
            <Empty>Everyone confirmed has a seat.</Empty>
          )}
          <Note style={{ marginTop: 10 }}>
            <span>Rules: expressive creators in the centre block, business people on aisle seats, no plus-ones. Only independent influencers count for Founding Reviews.</span>
          </Note>
        </div>
      </div>
      {seatOpen && <SeatModal seatId={seatOpen} onClose={() => setSeatOpen(null)} />}
    </>
  );
}
