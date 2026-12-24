import type { Guest, EventInfo } from '@keynote/shared/types';
import { Logo } from './Logo';
import { QrCode } from './QrCode';
import { GROUPS } from '@keynote/shared/constants';
import { fmtDate } from '@keynote/shared/dates';
import { passToken } from '../api/guests';

/** The pass card: QR, code, name, group, seat. Drawn from the pass token. */
export function QrPass({ guest, event }: { guest: Guest; event: EventInfo }) {
  return (
    <div className="pass">
      <div className="ph">
        <Logo style={{ width: 30, height: 30 }} />
        <div>
          <b>Wander With Food</b>
          <span>Launch · {fmtDate(event.date)} · 4:00 PM</span>
        </div>
      </div>
      <div className="pb">
        <div className="qr">
          <QrCode text={passToken(guest)} size={170} fallback={guest.passCode} />
        </div>
        <div className="mono">{guest.passCode}</div>
        <div className="pn">{guest.name}</div>
        <div className="small muted">{GROUPS[guest.group].label}</div>
      </div>
      <div className="pf">
        <div>
          Seat<b>{guest.seatId || '-'}</b>
        </div>
        <div>
          Doors<b>4:00 PM</b>
        </div>
        <div>
          Entry<b>1 only</b>
        </div>
      </div>
    </div>
  );
}
