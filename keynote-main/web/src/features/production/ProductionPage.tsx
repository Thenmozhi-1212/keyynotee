// Production: content, cameras, kit and the tech run for the day.
import { useEffect, useState } from 'react';
import type { Camera, CardStatus, ContentPiece, ContentStatus, EquipmentItem, EquipState, TechCheck } from '@keynote/shared/types';
import { useEvent, useResource, useAction, patchCached } from '../../api/queries';
import { setContentStatus, setEquipmentState, setTechCheck, updateCamera } from '../../api/production';
import { addDays, fmtDate } from '@keynote/shared/dates';
import { pct } from '@keynote/shared/format';
import { CARD_STATUSES, CONTENT_STATUSES, EQUIP_STATES } from '@keynote/shared/constants';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Tabs } from '../../components/Tabs';
import { Table } from '../../components/Table';
import { Loading, Note } from '../../components/Note';

function OperatorInput({ cam, onSave }: { cam: Camera; onSave: (v: string) => void }) {
  const [v, setV] = useState(cam.operator);
  useEffect(() => setV(cam.operator), [cam.operator]);
  useEffect(() => {
    if (v === cam.operator) return;
    const t = setTimeout(() => onSave(v), 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v]);
  return <input className="input" style={{ minWidth: 130 }} value={v} placeholder="Name" aria-label="Operator" onChange={(e) => setV(e.target.value)} />;
}

export default function ProductionPage() {
  const { data: ev } = useEvent();
  const { data: content } = useResource('content');
  const { data: cams = [] } = useResource('cameras');
  const { data: equip = [] } = useResource('equipment');
  const { data: tech = [] } = useResource('tech');
  const [tab, setTab] = useState<'content' | 'cams' | 'equip' | 'tech'>('content');
  const cStatus = useAction((v: { id: string; status: ContentStatus }) => setContentStatus(v.id, v.status), {
    touches: ['content'],
    optimistic: (qc, v) => patchCached<ContentPiece>(qc, 'content', (c) => c.id === v.id, { status: v.status }),
  });
  const cam = useAction((v: { id: string; patch: { operator?: string; card?: CardStatus } }) => updateCamera(v.id, v.patch), {
    touches: ['cameras'],
    optimistic: (qc, v) => patchCached<Camera>(qc, 'cameras', (c) => c.id === v.id, v.patch),
  });
  const eq = useAction((v: { id: string; state: EquipState }) => setEquipmentState(v.id, v.state), {
    touches: ['equipment'],
    optimistic: (qc, v) => patchCached<EquipmentItem>(qc, 'equipment', (e) => e.id === v.id, { state: v.state }),
  });
  const tc = useAction((v: { id: string; passed: boolean }) => setTechCheck(v.id, v.passed), {
    touches: ['tech'],
    optimistic: (qc, v) => patchCached<TechCheck>(qc, 'tech', (t) => t.id === v.id, { passed: v.passed }),
  });
  if (!ev || !content) return <Loading />;

  let body;
  if (tab === 'content') {
    const done = content.filter((c) => c.status === 'Ready' || c.status === 'Tested').length;
    body = (
      <>
        <Kpis>
          <Kpi label="Content pieces" value={content.length} />
          <Kpi label="Ready or tested" value={done} hint={pct(done, content.length) + '%'} />
          <Kpi label="Freeze date" value={fmtDate(addDays(ev.date, -7))} hint="T-7" />
          <Kpi label="Test on cinema equipment" value={fmtDate(addDays(ev.date, -3))} hint="T-3" />
        </Kpis>
        <Table
          head={
            <>
              <th>Piece</th>
              <th>Kind</th>
              <th>Status</th>
            </>
          }
        >
          {content.map((c) => (
            <tr key={c.id}>
              <td className="cellmain">{c.name}</td>
              <td>{c.kind}</td>
              <td>
                <select className="sel" aria-label="Status" value={c.status} onChange={(e) => cStatus.mutate({ id: c.id, status: e.target.value as ContentStatus })}>
                  {CONTENT_STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </Table>
        <Note>
          <span>Animations are 16:9 and hold or loop quietly until the founder moves on. Use royalty-free or licensed music only.</span>
        </Note>
      </>
    );
  } else if (tab === 'cams') {
    body = (
      <>
        <Note tone="brand">
          <span>Recorded, not live-streamed. Every camera records to its own card with synced clocks and a clap at the start. The data wrangler copies every card to two drives before anyone leaves.</span>
        </Note>
        <Table
          head={
            <>
              <th>#</th>
              <th>Camera</th>
              <th>Position and framing</th>
              <th>Operator</th>
              <th>Card</th>
            </>
          }
        >
          {cams.map((c) => (
            <tr key={c.id}>
              <td>
                <b>{c.number}</b>
              </td>
              <td className="cellmain nw">{c.name}</td>
              <td>
                <div>{c.position}</div>
                <div className="cellsub">{c.framing}</div>
              </td>
              <td>
                <OperatorInput cam={c} onSave={(operator) => cam.mutate({ id: c.id, patch: { operator } })} />
              </td>
              <td>
                <select className="sel" aria-label="Card" value={c.card} onChange={(e) => cam.mutate({ id: c.id, patch: { card: e.target.value as CardStatus } })}>
                  {CARD_STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </Table>
      </>
    );
  } else if (tab === 'equip') {
    const cats = [...new Set(equip.map((e) => e.category))];
    body = (
      <>
        <Kpis>
          {EQUIP_STATES.map((s) => (
            <Kpi key={s} label={s} value={equip.filter((e) => e.state === s).length} />
          ))}
        </Kpis>
        <div className="grid g2">
          {cats.map((c) => (
            <div className="card" key={c}>
              <div className="ch">
                <h2>{c}</h2>
              </div>
              <div className="list">
                {equip
                  .filter((e) => e.category === c)
                  .map((e) => (
                    <div className="li" key={e.id}>
                      <div className="grow">{e.name}</div>
                      <select className="sel" aria-label="State" value={e.state} onChange={(x) => eq.mutate({ id: e.id, state: x.target.value as EquipState })}>
                        {EQUIP_STATES.map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </div>
      </>
    );
  } else {
    const n = tech.filter((t) => t.passed).length;
    body = (
      <div className="card">
        <div className="ch">
          <h2>Tech run checklist, 3:30 PM</h2>
          <span className="chip">
            {n} of {tech.length} passed
          </span>
        </div>
        <div className="list">
          {tech.map((t) => (
            <label className="li" style={{ cursor: 'pointer' }} key={t.id}>
              <input type="checkbox" checked={t.passed} onChange={(e) => tc.mutate({ id: t.id, passed: e.target.checked })} />
              <span className="grow">{t.text}</span>
            </label>
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
      <PageHead title="Production" sub="Content, cameras, kit and the tech run for the day." />
      <Tabs value={tab} onChange={setTab} items={[['content', 'Content'], ['cams', 'Cameras'], ['equip', 'Equipment'], ['tech', 'Tech run']]} />
      {body}
    </>
  );
}
