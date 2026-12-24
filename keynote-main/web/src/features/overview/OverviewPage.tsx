// Overview: the first page the founder and producer open. It answers one question:
// is anything going wrong right now?
import { useNavigate } from 'react-router-dom';
import { useEvent, useGuests, useTasks, useIssues, useTeam, useDivisions, useRunOfShow } from '../../api/queries';
import { useNow } from '../../app/useNow';
import { useUi } from '../../app/store';
import { pathOf } from '../../app/nav';
import type { PageKey } from '@keynote/shared/permissions';
import { currentCue, daysToEvent, dueDate, guestStats, isOverdue, readiness } from '@keynote/shared/rules';
import { fmtDate, fmtHHMM, fmtMin, toMin } from '@keynote/shared/dates';
import { pct } from '@keynote/shared/format';
import { GROUPS, GROUP_KEYS, CONFIRMED_TARGET } from '@keynote/shared/constants';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Button } from '../../components/Button';
import { Pill, GroupDot } from '../../components/Pill';
import { Bar, RowBar } from '../../components/Bars';
import { Empty, Loading } from '../../components/Note';
import { TaskTable } from '../tasks/TaskTable';

type Tone = 'bad' | 'warn';

export default function OverviewPage() {
  const nav = useNavigate();
  const go = (p: PageKey) => nav(pathOf(p));
  const now = useNow();
  const simOn = useUi((s) => s.sim.on);
  const { data: ev } = useEvent();
  const { data: guests } = useGuests();
  const { data: tasks } = useTasks();
  const { data: issues = [] } = useIssues();
  const { data: team = [] } = useTeam();
  const { data: divisions = [] } = useDivisions();
  const { data: show = [] } = useRunOfShow();
  if (!ev || !guests || !tasks) return <Loading />;

  const st = guestStats(guests);
  const d = daysToEvent(ev.date, now.date);
  const overdue = tasks.filter((t) => isOverdue(ev.date, t, now.date));
  const blocked = tasks.filter((t) => t.status === 'Blocked');
  // a blocked task that is also overdue is counted once, not twice
  const overdueOrBlocked = tasks.filter((t) => t.status === 'Blocked' || isOverdue(ev.date, t, now.date)).length;
  const openIssues = issues.filter((i) => i.status !== 'Resolved');
  const divName = (id: string) => divisions.find((x) => x.id === id)?.name ?? id;

  const attention: [Tone, string, string, string, PageKey][] = [];
  blocked.forEach((t) => attention.push(['bad', 'Blocked', t.title, divName(t.divisionId), 'tasks']));
  overdue.filter((t) => t.status !== 'Blocked').forEach((t) => attention.push(['bad', 'Overdue', t.title, 'was due ' + fmtDate(dueDate(ev.date, t)), 'tasks']));
  openIssues.forEach((i) => attention.push([i.severity === 'High' || i.severity === 'Critical' ? 'bad' : 'warn', 'Issue', i.text, i.owner, 'issues']));
  const unseated = st.confirmed - st.seated;
  if (unseated > 0) attention.push(['warn', 'Seating', unseated + ' confirmed guests have no seat yet', 'Seating', 'seating']);
  const norel = st.confirmed - st.release;
  if (norel > 0) attention.push(['warn', 'Release', norel + ' confirmed guests have not signed the recording release', 'Guests', 'guests']);

  const upcoming = tasks
    .filter((t) => t.status !== 'Done')
    .sort((a, b) => (dueDate(ev.date, a) < dueDate(ev.date, b) ? -1 : dueDate(ev.date, a) > dueDate(ev.date, b) ? 1 : 0))
    .slice(0, 7);
  const byDiv = divisions
    .map((dv) => ({ dv, ...readiness(dv.id, tasks) }))
    .filter((x) => x.total > 0)
    .sort((a, b) => pct(a.done, a.total) - pct(b.done, b.total));

  const cc = currentCue(show, ev.date, now);
  let cue;
  if (cc.onDay && cc.cur)
    cue = (
      <>
        <Pill tone="bad">Now</Pill> <b>{cc.cur.segment}</b>
        <div className="small muted">
          {fmtHHMM(cc.cur.start)} to {fmtMin(toMin(cc.cur.start) + cc.cur.minutes)} · {cc.cur.who}
          {cc.next && ` · Next: ${cc.next.segment} at ${fmtHHMM(cc.next.start)}`}
        </div>
      </>
    );
  else if (cc.onDay && cc.next)
    cue = (
      <>
        <Pill tone="info">Next</Pill> <b>{cc.next.segment}</b>
        <div className="small muted">
          at {fmtHHMM(cc.next.start)} · {cc.next.who}
        </div>
      </>
    );
  else if (cc.onDay) cue = <b>The run of show is complete.</b>;
  else
    cue = (
      <>
        <Pill tone="plain">Event day plan</Pill> Crew load-in starts at 2:30 PM, doors open at 4:00 PM. Use <b>Rehearse the day</b> on the Run of show page to walk through it.
      </>
    );
  const live = now.date === ev.date || simOn;
  const conf1 = Math.max(1, st.confirmed);

  return (
    <>
      <PageHead
        title="Overview"
        sub={`${fmtDate(ev.date)} at ${ev.venue}. Everything for the launch event, in one place.`}
        actions={
          <>
            <Button icon="clock" onClick={() => go('show')}>
              Run of show
            </Button>
            <Button variant="primary" icon="scan" onClick={() => go('checkin')}>
              Open check-in desk
            </Button>
          </>
        }
      />
      <Kpis>
        <Kpi label="Days to event" value={d > 0 ? d : d === 0 ? 'Today' : 'T+' + -d} hint={fmtDate(ev.date)} />
        <Kpi label="Confirmed guests" value={st.confirmed} of={CONFIRMED_TARGET} hint={st.stillToReply + ' still to reply'} />
        <Kpi label="Tasks done" value={tasks.filter((t) => t.status === 'Done').length} of={tasks.length} hint={pct(tasks.filter((t) => t.status === 'Done').length, tasks.length) + '% complete'} />
        <Kpi label="Overdue or blocked" value={overdueOrBlocked} hint={`${overdue.length} overdue, ${blocked.length} blocked`} tone={overdueOrBlocked ? 'warn' : ''} />
        <Kpi label="Open issues" value={openIssues.length} hint="Logged by the team" tone={openIssues.length ? 'warn' : ''} />
        {live ? (
          <Kpi label="Checked in" value={st.checked} of={st.confirmed} hint={pct(st.checked, st.confirmed) + '% arrived'} />
        ) : (
          <Kpi label="Team confirmed" value={team.length} hint={`in ${divisions.length} divisions`} />
        )}
      </Kpis>
      <div className="card flat" style={{ background: 'var(--brand-soft)', borderColor: 'transparent' }}>
        <div>{cue}</div>
      </div>
      <div className="grid g32">
        <div className="card">
          <div className="ch">
            <h2>Needs attention</h2>
            <span className="small muted">{attention.length} items</span>
          </div>
          {attention.length ? (
            <div className="list">
              {attention.slice(0, 9).map((a, i) => (
                <div className="li" key={i}>
                  <Pill tone={a[0]}>{a[1]}</Pill>
                  <div className="grow">
                    <div>{a[2]}</div>
                    <div className="small muted">{a[3]}</div>
                  </div>
                  <Button size="sm" onClick={() => go(a[4])}>
                    Open
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <Empty>Nothing needs attention.</Empty>
          )}
          {attention.length > 9 && (
            <p className="small muted" style={{ marginTop: 8 }}>
              and {attention.length - 9} more
            </p>
          )}
        </div>
        <div className="card">
          <div className="ch">
            <h2>Guests by group</h2>
            <Button size="sm" onClick={() => go('guests')}>
              Open guests
            </Button>
          </div>
          {GROUP_KEYS.map((k) => {
            const b = st.by[k];
            const g = GROUPS[k];
            return (
              <div style={{ padding: '7px 0' }} key={k}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span>
                    <GroupDot zone={k} /> {g.label}
                  </span>
                  <span className="num muted">
                    {b.confirmed} of {g.target} confirmed
                  </span>
                </div>
                <Bar style={{ marginTop: 5 }} parts={[[Math.min(100, pct(b.confirmed, g.target)), 'fill-' + k]]} />
                <div className="xs muted" style={{ marginTop: 3 }}>
                  {b.pending} waiting for a reply, {b.waitlist} on the waitlist, {b.declined} declined, {b.invited} invited
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="grid g2">
        <div className="card">
          <div className="ch">
            <h2>Readiness by division</h2>
            <span className="small muted">tasks done</span>
          </div>
          {byDiv.map((x) => (
            <RowBar key={x.dv.id} label={x.dv.name} value={x.done} max={x.total} fill={x.done === x.total ? 'fill-good' : 'fill-ink'} />
          ))}
        </div>
        <div className="card">
          <div className="ch">
            <h2>Event-day counters</h2>
            <span className="small muted">{live ? 'live' : 'starts on the day'}</span>
          </div>
          <RowBar label="Checked in" value={st.checked} max={conf1} />
          <RowBar label="Seated" value={st.seated} max={conf1} />
          <RowBar label="Snacks served" value={st.snack} max={conf1} />
          <RowBar label="Hampers issued" value={st.hamper} max={conf1} />
          <RowBar label="Team arrived" value={team.filter((t) => t.arrivedAt).length} max={team.length} />
          <RowBar label="Release signed" value={st.release} max={conf1} />
          <p className="small muted" style={{ marginTop: 8 }}>
            Counters fill up as the check-in desk, hospitality and hamper desk record activity.
          </p>
        </div>
      </div>
      <div className="card">
        <div className="ch">
          <h2>Next deadlines</h2>
          <Button size="sm" onClick={() => go('tasks')}>
            All tasks
          </Button>
        </div>
        <TaskTable tasks={upcoming} compact />
      </div>
    </>
  );
}
