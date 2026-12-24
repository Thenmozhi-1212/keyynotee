// Hampers: stock, packing and issue. Each hamper is recorded against a guest, so no one is
// given two and the count is always right.
import { useEffect, useState } from 'react';
import type { Guest, HamperComponent, HamperKit, KitKey } from '@keynote/shared/types';
import { useGuests, useResource, useAction, patchCached } from '../../api/queries';
import { issueHamper, voidHamper } from '../../api/guests';
import { updateComponent, updateKit } from '../../api/hampers';
import { toast } from '../../app/store';
import { guestStats, kitIsShort, kitIssued, kitNeed, kitOf, kitStock } from '@keynote/shared/rules';
import { fmtTime } from '@keynote/shared/dates';
import { GROUPS, HAMPER_RULES } from '@keynote/shared/constants';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Button } from '../../components/Button';
import { Search } from '../../components/Search';
import { Segment } from '../../components/Tabs';
import { GroupDot, Pill } from '../../components/Pill';
import { Table } from '../../components/Table';
import { CheckItem, Loading } from '../../components/Note';

/** A small count box that saves on change, like the prototype. */
function CountInput({ value, label, width = 74, onSave }: { value: number; label: string; width?: number; onSave: (n: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <input
      className="input s num"
      type="number"
      min="0"
      inputMode="numeric"
      style={{ width, textAlign: 'right' }}
      aria-label={label}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        const n = Math.max(0, Math.round(Number(v) || 0));
        if (n !== value) onSave(n);
        else setV(String(value));
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

export default function HampersPage() {
  const { data: guests } = useGuests();
  const { data: kits = [] } = useResource('hampers');
  const { data: comps = [] } = useResource('components');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'notissued'>('all');
  const kit = useAction((v: { key: KitKey; patch: Partial<Pick<HamperKit, 'ordered' | 'received' | 'packed'>> }) => updateKit(v.key, v.patch), {
    touches: ['hampers'],
    optimistic: (qc, v) => patchCached<HamperKit>(qc, 'hampers', (k) => k.key === v.key, v.patch),
  });
  const comp = useAction((v: { id: string; received: number }) => updateComponent(v.id, v.received), {
    touches: ['components'],
    optimistic: (qc, v) => patchCached<HamperComponent>(qc, 'components', (c) => c.id === v.id, { received: v.received }),
  });
  const hamper = useAction((g: Guest) => (g.hamper ? voidHamper(g.id) : issueHamper(g.id)), { touches: ['guests'], done: (_, g) => (g.hamper ? 'Hamper voided (logged), back in stock' : null) });
  if (!guests) return <Loading />;

  const st = guestStats(guests);
  const rows = kits.map((k) => ({ k, need: kitNeed(k.key, guests), issued: kitIssued(k.key, guests), stock: kitStock(k, guests), short: kitIsShort(k, guests) }));
  let l = guests.filter((g) => g.reply === 'confirmed');
  if (q) {
    const s = q.toLowerCase();
    l = l.filter((g) => (g.name + g.passCode).toLowerCase().includes(s));
  }
  if (filter === 'notissued') l = l.filter((g) => !g.hamper);
  const onHamper = (g: Guest) => {
    if (!g.hamper && !g.checkedInAt) return toast('Check the guest in first (Check-in desk, or Setup > Simulate arrivals).');
    hamper.mutate(g);
  };

  return (
    <>
      <PageHead title="Hampers" sub="Stock, packing and issue. Each hamper is recorded against a guest, so no one is given two and the count is always right." />
      <Kpis>
        <Kpi label="Issued" value={st.hamper} of={st.confirmed} />
        <Kpi label="Still to issue" value={guests.filter((g) => g.reply === 'confirmed' && !g.hamper).length} />
        <Kpi label="Received from supplier" value={rows.reduce((a, r) => a + r.k.received, 0)} of={rows.reduce((a, r) => a + r.k.ordered, 0) + ' ordered'} />
        <Kpi label="Low stock" value={rows.filter((r) => r.short).length} hint="kits short of the confirmed count" tone={rows.some((r) => r.short) ? 'warn' : ''} />
      </Kpis>
      <Table
        head={
          <>
            <th>Kit</th>
            <th className="r">Need</th>
            <th className="r">Ordered</th>
            <th className="r">Received</th>
            <th className="r">Packed</th>
            <th className="r">Issued</th>
            <th className="r">In stock</th>
            <th>Status</th>
          </>
        }
      >
        {rows.map((r) => (
          <tr key={r.k.key}>
            <td>
              <div className="cellmain">
                <GroupDot zone={r.k.group} /> {r.k.label}
              </div>
              <div className="cellsub">{r.k.perUnit} each, estimate</div>
            </td>
            <td className="r num">{r.need}</td>
            <td className="r">
              <CountInput label="Ordered" value={r.k.ordered} onSave={(n) => kit.mutate({ key: r.k.key, patch: { ordered: n } })} />
            </td>
            <td className="r">
              <CountInput label="Received" value={r.k.received} onSave={(n) => kit.mutate({ key: r.k.key, patch: { received: n } })} />
            </td>
            <td className="r">
              <CountInput label="Packed" value={r.k.packed} onSave={(n) => kit.mutate({ key: r.k.key, patch: { packed: n } })} />
            </td>
            <td className="r num">{r.issued}</td>
            <td className="r num">
              <b>{r.stock}</b>
            </td>
            <td>{r.short ? <Pill tone="warn">Short</Pill> : r.k.received >= r.need ? <Pill tone="good">Enough</Pill> : <Pill tone="plain">Waiting</Pill>}</td>
          </tr>
        ))}
      </Table>
      <div className="grid g2">
        <div className="card">
          <div className="ch">
            <h2>Contents received</h2>
            <span className="small muted">enter what arrives</span>
          </div>
          <Table
            flat
            tableStyle={{ minWidth: 0 }}
            head={
              <>
                <th>Item</th>
                <th className="r">Need</th>
                <th className="r">Got</th>
              </>
            }
          >
            {comps.map((c) => (
              <tr key={c.id}>
                <td>
                  <div className="cellmain" style={{ fontSize: 13 }}>
                    {c.name}
                  </div>
                  <div className="cellsub">{c.usedFor}</div>
                </td>
                <td className="r num">{c.needed}</td>
                <td className="r">
                  <CountInput label="Received" width={70} value={c.received} onSave={(n) => comp.mutate({ id: c.id, received: n })} />
                </td>
              </tr>
            ))}
          </Table>
        </div>
        <div className="card">
          <div className="ch">
            <h2>Rules for the hamper desk</h2>
          </div>
          <div className="list">
            {HAMPER_RULES.map((t) => (
              <CheckItem key={t}>{t}</CheckItem>
            ))}
          </div>
        </div>
      </div>
      <div className="card">
        <div className="ch">
          <h2>Issue desk</h2>
          <div className="tools">
            <Search label="Search" placeholder="Search name or pass code" value={q} onChange={(e) => setQ(e.target.value)} />
            <Segment value={filter} onChange={setFilter} items={[['all', 'All'], ['notissued', 'Not issued']]} />
          </div>
        </div>
        <Table
          flat
          head={
            <>
              <th>Guest</th>
              <th>Kit</th>
              <th>Issued</th>
            </>
          }
        >
          {l.slice(0, 30).map((g) => (
            <tr key={g.id}>
              <td className="cellmain">
                {g.name}
                <div className="cellsub">
                  {GROUPS[g.group].short} · {g.checkedInAt ? 'arrived' : 'not arrived'}
                </div>
              </td>
              <td>{kits.find((k) => k.key === kitOf(g))?.label}</td>
              <td className="nw">
                {g.hamper ? (
                  <>
                    <Pill tone="good">{fmtTime(g.hamper.issuedAt)}</Pill> <span className="small muted">by {g.hamper.issuedBy}</span>{' '}
                    <Button size="sm" busy={hamper.isPending && hamper.variables?.id === g.id} onClick={() => onHamper(g)}>
                      Undo
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="primary" busy={hamper.isPending && hamper.variables?.id === g.id} onClick={() => onHamper(g)}>
                    Issue hamper
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
        {l.length > 30 && <p className="small muted">Showing 30 of {l.length}. Search to narrow.</p>}
      </div>
    </>
  );
}
