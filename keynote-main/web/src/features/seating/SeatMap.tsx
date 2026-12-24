import { Fragment } from 'react';
import type { Guest } from '@keynote/shared/types';
import { ROWS, COLS, AISLE_BEFORE, SEAT_BY_ID } from '@keynote/shared/seating';
import { ZONE_LABEL } from '@keynote/shared/constants';
import { initials } from '@keynote/shared/format';

/** 8 rows by 15 columns, aisles before columns 4 and 13, zone colours, a dot on checked-in guests. */
export function SeatMap({ guests, highlightZone, onSeat }: { guests: Guest[]; highlightZone?: string | null; onSeat: (seatId: string) => void }) {
  const occ: Record<string, Guest> = {};
  guests.forEach((g) => {
    if (g.seatId) occ[g.seatId] = g;
  });
  return (
    <div className="hall">
      <div className="hall-in">
        <div className="stage">Stage and screen</div>
        {ROWS.map((rl) => (
          <div className="seatrow" key={rl}>
            <span className="rl">{rl}</span>
            {Array.from({ length: COLS }, (_, i) => {
              const c = i + 1;
              const s = SEAT_BY_ID[rl + c];
              const g = occ[s.id];
              const canPick = !!highlightZone && !g && s.zone === highlightZone;
              const cls = ['seat', s.zone, !g && s.zone !== 'crew' && s.zone !== 'buf' ? 'empty' : '', g?.checkedInAt ? 'in' : '', canPick ? 'hl' : ''].filter(Boolean).join(' ');
              return (
                <Fragment key={s.id}>
                  {AISLE_BEFORE.includes(c) && <span className="aisle" />}
                  <button className={cls} onClick={() => onSeat(s.id)} title={`${s.id} · ${g ? g.name : ZONE_LABEL[s.zone]}`} aria-label={`Seat ${s.id}${g ? ', ' + g.name : ', empty'}`}>
                    {g ? initials(g.name) : s.zone === 'crew' ? 'C' : s.zone === 'buf' ? '' : c}
                  </button>
                </Fragment>
              );
            })}
          </div>
        ))}
        <div className="seatrow" style={{ marginTop: 12, color: 'var(--muted)', fontSize: 12 }}>
          Entrance and control desk at the back
        </div>
      </div>
    </div>
  );
}
