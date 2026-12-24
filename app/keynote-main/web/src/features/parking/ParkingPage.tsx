// Parking: slots inside the theatre area, for guests, VIPs and vendors. A person holds one slot;
// a slot never goes to two people. The layout is a working one until Broadway confirms.
import { useState } from 'react';
import type { ParkingAssignment } from '@keynote/shared/types';
import { useGuests, useTeam, useResource, useAction } from '../../api/queries';
import { assignNextFreeGuestSlot, assignSlot, freeSlot, slotsOf } from '../../api/parking';
import { GROUPS, TWO_WHEELER_CAPACITY } from '@keynote/shared/constants';
import { pct } from '@keynote/shared/format';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Button } from '../../components/Button';
import { Bar } from '../../components/Bars';
import { Modal } from '../../components/Modal';
import { Field } from '../../components/Field';
import { Empty, Loading } from '../../components/Note';
import { toast } from '../../app/store';

function useOwnerName() {
  const { data: guests = [] } = useGuests();
  const { data: team = [] } = useTeam();
  return (p: ParkingAssignment) => (p.ownerKind === 'guest' ? guests.find((g) => g.id === p.ownerId)?.name : team.find((t) => t.id === p.ownerId)?.name) ?? '?';
}

function SlotModal({ slot, onClose }: { slot: string; onClose: () => void }) {
  const { data: guests = [] } = useGuests();
  const { data: team = [] } = useTeam();
  const { data: parking = [] } = useResource('parking');
  const ownerName = useOwnerName();
  const p = slot === '2W' ? undefined : parking.find((x) => x.slot === slot);
  const [owner, setOwner] = useState('');
  const [vno, setVno] = useState('');
  const assign = useAction((a: ParkingAssignment) => assignSlot(a), { touches: ['parking'], done: 'Slot ' + slot + ' assigned' });
  const free = useAction((a: ParkingAssignment) => freeSlot(a.slot, a.ownerKind, a.ownerId), { touches: ['parking'] });

  if (p)
    return (
      <Modal
        title={'Slot ' + slot}
        label="Slot"
        onClose={onClose}
        footer={
          <>
            <Button variant="danger" busy={free.isPending} onClick={() => free.mutate(p, { onSuccess: onClose })}>
              Free this slot
            </Button>
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </>
        }
      >
        <div className="mb">
          <div className="li">
            <div className="grow">
              <div className="cellmain">{ownerName(p)}</div>
              <div className="small muted mono">{p.vehicleNumber || 'No vehicle number'}</div>
            </div>
          </div>
        </div>
      </Modal>
    );

  const holds = (kind: string, id: string) => parking.some((x) => x.ownerKind === kind && x.ownerId === id);
  const cands = guests.filter((g) => g.reply === 'confirmed' && !holds('guest', g.id));
  const crew = team.filter((t) => !holds('team', t.id));
  const save = () => {
    if (!owner) return toast('Choose who parks here');
    const [kind, id] = owner.split(':') as ['guest' | 'team', string];
    const fallback = kind === 'guest' ? guests.find((g) => g.id === id)?.vehicle?.number : undefined;
    assign.mutate({ slot, ownerKind: kind, ownerId: id, vehicleNumber: vno.trim() || fallback || '' }, { onSuccess: onClose });
  };
  return (
    <Modal
      title={'Assign slot ' + slot}
      label="Assign slot"
      onClose={onClose}
      focusFirstField
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={assign.isPending} onClick={save}>
            Assign
          </Button>
        </>
      }
    >
      <div className="mb">
        <div className="formgrid">
          <Field id="sl_owner" label="Who parks here" wide>
            <select id="sl_owner" value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">Choose a person</option>
              <optgroup label="Confirmed guests">
                {cands.map((g) => (
                  <option key={g.id} value={'guest:' + g.id}>
                    {g.name} ({GROUPS[g.group].short})
                  </option>
                ))}
              </optgroup>
              <optgroup label="Team and vendors">
                {crew.map((t) => (
                  <option key={t.id} value={'team:' + t.id}>
                    {t.name} ({t.role})
                  </option>
                ))}
              </optgroup>
            </select>
          </Field>
          <Field id="sl_vno" label="Vehicle number" wide>
            <input id="sl_vno" placeholder="TN 37 AB 1234" value={vno} onChange={(e) => setVno(e.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}

export default function ParkingPage() {
  const { data: parking } = useResource('parking');
  const { data: zones = [] } = useResource('parkingZones');
  const { data: guests = [] } = useGuests();
  const ownerName = useOwnerName();
  const [slotOpen, setSlotOpen] = useState<string | null>(null);
  const auto = useAction((id: string) => assignNextFreeGuestSlot(id), { touches: ['parking'], done: (a) => `${ownerName(a)} → ${a.slot}` });
  const free = useAction((a: ParkingAssignment) => freeSlot(a.slot, a.ownerKind, a.ownerId), { touches: ['parking'] });
  if (!parking) return <Loading />;

  const two = parking.filter((p) => p.slot === '2W');
  const fourW = parking.filter((p) => p.slot !== '2W');
  const totalSlots = zones.reduce((a, z) => a + z.count, 0);
  const noSlot = guests.filter((g) => g.reply === 'confirmed' && g.vehicle?.type === '4W' && !parking.some((p) => p.ownerKind === 'guest' && p.ownerId === g.id));
  const at = (s: string) => parking.find((p) => p.slot === s);

  return (
    <>
      <PageHead
        title="Parking"
        sub="Slots inside the theatre area, assigned to guests, VIPs and vendors. Counts are a working layout until Broadway confirms the space."
        actions={
          <Button variant="primary" icon="plus" onClick={() => setSlotOpen('2W')}>
            Add two-wheeler
          </Button>
        }
      />
      <Kpis>
        <Kpi label="Car slots used" value={fourW.length} of={totalSlots} />
        <Kpi label="Two-wheelers" value={two.length} of={TWO_WHEELER_CAPACITY} />
        <Kpi label="Guests with a car, no slot" value={noSlot.length} tone={noSlot.length ? 'warn' : ''} />
        <Kpi label="Vendor bay" value={fourW.filter((p) => p.slot[0] === 'L').length} of={zones.find((z) => z.prefix === 'L')?.count ?? 6} />
      </Kpis>
      <div className="grid g32">
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {zones.map((z) => {
            const slots = slotsOf(z);
            return (
              <div key={z.id}>
                <div className="ch" style={{ marginBottom: 6 }}>
                  <h3>{z.label}</h3>
                  <span className="small muted">
                    {slots.filter((s) => at(s)).length} of {z.count} used
                  </span>
                </div>
                <div className="pgrid">
                  {slots.map((s) => {
                    const p = at(s);
                    return (
                      <button key={s} className={'slot' + (p ? ' taken' : '') + (z.vip ? ' vip' : '')} onClick={() => setSlotOpen(s)} title={s + (p ? ` · ${ownerName(p)} · ${p.vehicleNumber ?? ''}` : ' · free')}>
                        <b>{s}</b>
                        <span>{p ? ownerName(p).split(' ')[0] : 'free'}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <div className="legend">
            <span>
              <i className="gdot" style={{ background: 'var(--ink)' }} />
              Taken
            </span>
            <span>
              <i className="gdot" style={{ border: '2px solid var(--g-inf)' }} />
              VIP and speakers
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card">
            <div className="ch">
              <h2>Guests with a car, not yet placed</h2>
            </div>
            {noSlot.length ? (
              <div className="list">
                {noSlot.slice(0, 8).map((g) => (
                  <div className="li" key={g.id}>
                    <div className="grow">
                      <div>{g.name}</div>
                      <div className="small muted mono">{g.vehicle?.number}</div>
                    </div>
                    <Button size="sm" busy={auto.isPending && auto.variables === g.id} onClick={() => auto.mutate(g.id)}>
                      Assign next free
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <Empty>Every guest car has a slot.</Empty>
            )}
          </div>
          <div className="card">
            <div className="ch">
              <h2>Two-wheeler bay</h2>
              <span className="small muted">
                {two.length} of {TWO_WHEELER_CAPACITY}
              </span>
            </div>
            <Bar thick parts={[[pct(two.length, TWO_WHEELER_CAPACITY), 'fill-ink']]} />
            <div className="list" style={{ marginTop: 8 }}>
              {two.slice(0, 6).map((p) => (
                <div className="li" key={p.ownerKind + p.ownerId}>
                  <div className="grow">{ownerName(p)}</div>
                  <span className="mono small">{p.vehicleNumber}</span>
                  <Button size="sm" busy={free.isPending && free.variables?.ownerId === p.ownerId} onClick={() => free.mutate(p)}>
                    Free
                  </Button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      {slotOpen && <SlotModal slot={slotOpen} onClose={() => setSlotOpen(null)} />}
    </>
  );
}
