// After the event: thank-yous, photos, data entry, the edit and the release week.
// The keynote is recorded, not live.
import { useNavigate } from 'react-router-dom';
import { useEvent, useGuests, useTasks } from '../../api/queries';
import { pathOf } from '../../app/nav';
import { addDays, fmtDate } from '@keynote/shared/dates';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Button } from '../../components/Button';
import { Pill } from '../../components/Pill';
import { Loading, Note } from '../../components/Note';
import { TaskTable } from '../tasks/TaskTable';

export default function AfterPage() {
  const nav = useNavigate();
  const { data: ev } = useEvent();
  const { data: guests } = useGuests();
  const { data: tasks } = useTasks();
  if (!ev || !guests || !tasks) return <Loading />;

  const post = tasks.filter((t) => t.area === 'post').sort((a, b) => b.daysBefore - a.daysBefore);
  // Founding Reviews expected = confirmed independent influencers
  const inf = guests.filter((g) => g.group === 'inf' && g.reply === 'confirmed').length;

  return (
    <>
      <PageHead title="After the event" sub="Thank-yous, photos, data entry, the edit and the release week. The keynote is recorded, not live." />
      <div className="grid g2">
        <div className="card">
          <div className="ch">
            <h2>Release plan</h2>
          </div>
          <div className="list">
            <div className="li">
              <Pill tone="info">Event day</Pill>
              <div className="grow">Record everything. Thank-you message goes out the same night.</div>
            </div>
            <div className="li">
              <Pill tone="info">T+3</Pill>
              <div className="grow">Photos delivered to every guest.</div>
            </div>
            <div className="li">
              <Pill tone="info">Before release</Pill>
              <div className="grow">Enter the Founding Reviews and Experiences, create the experience badges.</div>
            </div>
            <div className="li">
              <Pill tone="good">{fmtDate(addDays(ev.date, 7))}</Pill>
              <div className="grow">Keynote premieres on YouTube. The influencers post their videos in the same week, so they land together.</div>
            </div>
          </div>
          <Note tone="warn" icon="alert" style={{ marginTop: 10 }}>
            <span>Influencers need time to edit, so share the release week with them on the night. Confirm with the lawyer how long guests should wait before posting full videos.</span>
          </Note>
        </div>
        <div className="card">
          <div className="ch">
            <h2>What to expect to enter</h2>
          </div>
          <Kpis style={{ gridTemplateColumns: 'repeat(2,minmax(0,1fr))' }}>
            <Kpi label="Founding Reviews" value={<>{inf} <small>creators</small></>} hint="independent influencers only" />
            <Kpi label="Photos to deliver" value={guests.filter((g) => g.reply === 'confirmed').length} hint="within 3 days" />
          </Kpis>
          <p className="small muted" style={{ marginTop: 10 }}>
            Interns, friends, family and staff use the feedback form instead of reviews, because their reviews would be a conflict of interest.
          </p>
        </div>
      </div>
      <div className="card">
        <div className="ch">
          <h2>After-event tasks</h2>
          <Button size="sm" onClick={() => nav(pathOf('tasks'))}>
            All tasks
          </Button>
        </div>
        <TaskTable tasks={post} />
      </div>
    </>
  );
}
