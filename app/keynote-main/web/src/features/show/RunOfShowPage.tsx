// Run of show: the minute-by-minute plan from 2:30 to 9:00 PM.
// A row's status depends on the clock (lib/rules showStatus); the Overview cue strip uses the same rule.
import { useEvent, useRunOfShow, useResource, useAction, patchCached } from '../../api/queries';
import { runningLate } from '../../api/runOfShow';
import { setStageCheck } from '../../api/production';
import { fillDemoActivity } from '../../api/training';
import { useNow } from '../../app/useNow';
import { useUi } from '../../app/store';
import { scheduleProblems, showStatus } from '@keynote/shared/rules';
import { fmtHHMM, fmtMin } from '@keynote/shared/dates';
import { KEYNOTE_BUDGET } from '@keynote/shared/constants';
import type { StageCheck } from '@keynote/shared/types';
import { PageHead } from '../../components/PageHead';
import { Button } from '../../components/Button';
import { Pill } from '../../components/Pill';
import { Table } from '../../components/Table';
import { Note, Loading } from '../../components/Note';

const JUMPS: [number, string][] = [[16 * 60, 'Doors open 4:00'], [17 * 60, 'Keynote 5:00'], [17 * 60 + 30, 'Break 5:30'], [19 * 60 + 8, 'Hampers 7:08']];

export default function RunOfShowPage() {
  const { training, sim, setSim } = useUi();
  const now = useNow();
  const { data: ev } = useEvent();
  const { data: rows } = useRunOfShow();
  const { data: stage = [] } = useResource('stage');
  const late = useAction((v: { id: string; minutes: number }) => runningLate(v.id, v.minutes), { touches: ['runOfShow'], done: (_, v) => `Later start times moved by ${v.minutes} minutes` });
  const stageAct = useAction((v: { key: string; done: boolean }) => setStageCheck(v.key, v.done), {
    touches: ['stage'],
    optimistic: (qc, v) => patchCached<StageCheck>(qc, 'stage', (s) => s.key === v.key, { done: v.done }),
  });
  const demo = useAction(() => fillDemoActivity(sim.min), { touches: ['guests', 'team'], done: 'Demo activity filled in up to ' + fmtMin(sim.min) });
  if (!ev || !rows) return <Loading />;

  const problems = scheduleProblems(rows);
  const ktot = KEYNOTE_BUDGET.reduce((x, y) => x + y[1], 0);

  return (
    <>
      <PageHead
        title="Run of show"
        sub="The revised agenda, 2:30 to 9:00 PM. Rehearse the day to watch the schedule move through the hall."
        actions={
          training && (
            <Button variant={sim.on ? 'danger' : 'primary'} icon="play" onClick={() => setSim({ on: !sim.on })}>
              {sim.on ? 'End rehearsal' : 'Rehearse the day'}
            </Button>
          )
        }
      />
      {training && sim.on && (
        <div className="card">
          <div className="ch">
            <h2>Rehearsal clock</h2>
            <span className="chip live">{fmtMin(sim.min)}</span>
          </div>
          <input type="range" min={14 * 60} max={21 * 60} step={5} value={sim.min} onChange={(e) => setSim({ min: +e.target.value })} style={{ width: '100%' }} aria-label="Rehearsal time" />
          <div style={{ display: 'flex', justifyContent: 'space-between' }} className="xs muted">
            <span>2:00 PM</span>
            <span>5:00 PM</span>
            <span>9:00 PM</span>
          </div>
          <div className="actions" style={{ marginTop: 10 }}>
            {JUMPS.map(([m, l]) => (
              <Button key={m} size="sm" onClick={() => setSim({ min: m })}>
                {l}
              </Button>
            ))}
            <Button size="sm" busy={demo.isPending} onClick={() => demo.mutate()}>
              Fill with demo activity
            </Button>
          </div>
          <p className="xs muted" style={{ marginTop: 8 }}>
            Training mode. In the real product the rehearsal runs on a separate training copy of the data, never on the live guest list.
          </p>
        </div>
      )}
      {problems.length > 0 && (
        <Note tone="warn" icon="alert">
          <span>
            {problems.map((p) => `${fmtHHMM(p.item.start)} ${p.kind === 'overlap' ? 'overlaps the row before by' : 'leaves a gap of'} ${p.minutes} min`).join(' · ')}
          </span>
        </Note>
      )}
      <Table
        head={
          <>
            <th>Time</th>
            <th>Length</th>
            <th>Segment</th>
            <th>Who</th>
            <th>Status</th>
          </>
        }
      >
        {rows.map((a) => {
          const s = showStatus(a, ev.date, now);
          return (
            <tr key={a.id} className={s === 'live' ? 'now' : s === 'done' ? 'dim' : ''}>
              <td className="nw num">
                <b>{fmtHHMM(a.start)}</b>
              </td>
              <td className="num nw">{a.minutes} min</td>
              <td>
                <div className="cellmain">{a.segment}</div>
                {a.note && <div className="cellsub">{a.note}</div>}
              </td>
              <td>{a.who}</td>
              <td className="nw">
                {s === 'live' ? <Pill tone="bad">Now</Pill> : s === 'done' ? <Pill tone="good">Done</Pill> : <Pill tone="plain">{s === 'scheduled' ? 'Scheduled' : 'Upcoming'}</Pill>}
                {s === 'live' && (
                  <Button size="sm" style={{ marginLeft: 6 }} busy={late.isPending} onClick={() => late.mutate({ id: a.id, minutes: 5 })} title="This segment is overrunning: move every later start by 5 minutes">
                    Running late +5
                  </Button>
                )}
              </td>
            </tr>
          );
        })}
      </Table>
      <div className="grid g2">
        <div className="card">
          <div className="ch">
            <h2>Keynote 1 time budget</h2>
            <span className="small muted">22 minutes plus 3 buffer</span>
          </div>
          <Table
            flat
            tableStyle={{ minWidth: 0 }}
            head={
              <>
                <th>Order</th>
                <th>Segment</th>
                <th className="r">Minutes</th>
              </>
            }
          >
            {KEYNOTE_BUDGET.map((k, i) => (
              <tr key={k[0]}>
                <td className="num">{i + 1}</td>
                <td>{k[0]}</td>
                <td className="r num">{k[1]}</td>
              </tr>
            ))}
            <tr>
              <td />
              <td>
                <b>Total</b>
              </td>
              <td className="r num">
                <b>{ktot}</b>
              </td>
            </tr>
          </Table>
        </div>
        <div className="card">
          <div className="ch">
            <h2>Stage checks before the founder walks on</h2>
          </div>
          <div className="list">
            {stage.map((s) => (
              <label className="li" style={{ cursor: 'pointer' }} key={s.key}>
                <input type="checkbox" checked={s.done} onChange={(e) => stageAct.mutate({ key: s.key, done: e.target.checked })} />
                <span className="grow">{s.label}</span>
              </label>
            ))}
          </div>
          <Note tone="brand" style={{ marginTop: 10 }}>
            <span>Put the producer, director, stage manager, AV operator and sound engineer on one intercom channel so cues are not shouted.</span>
          </Note>
        </div>
      </div>
    </>
  );
}
