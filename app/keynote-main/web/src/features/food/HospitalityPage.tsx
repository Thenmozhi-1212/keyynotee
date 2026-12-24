// Hospitality: snacks at the break, tracked per guest so nobody is missed or served twice.
import { useState } from 'react';
import { useGuests, useTeam, useDivisions, useAction } from '../../api/queries';
import { serveSnack, undoSnack } from '../../api/guests';
import { toggleMeal } from '../../api/team';
import { toast } from '../../app/store';
import { guestStats, snackPortions } from '@keynote/shared/rules';
import { fmtTime } from '@keynote/shared/dates';
import { pct } from '@keynote/shared/format';
import type { Guest } from '@keynote/shared/types';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Button } from '../../components/Button';
import { Search } from '../../components/Search';
import { Segment, Tabs } from '../../components/Tabs';
import { Pill } from '../../components/Pill';
import { Table } from '../../components/Table';
import { Loading } from '../../components/Note';

export default function HospitalityPage() {
  const { data: guests } = useGuests();
  const { data: team = [] } = useTeam();
  const { data: divisions = [] } = useDivisions();
  const [tab, setTab] = useState<'guests' | 'crew'>('guests');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'notserved'>('all');
  const snack = useAction((g: Guest) => (g.snackServedAt ? undoSnack(g.id) : serveSnack(g.id)), { touches: ['guests'], done: (_, g) => (g.snackServedAt ? 'Snack undone (logged)' : null) });
  const meal = useAction((id: string) => toggleMeal(id), { touches: ['team'] });
  if (!guests) return <Loading />;

  const st = guestStats(guests);
  const conf = guests.filter((g) => g.reply === 'confirmed');
  const diets = (['Veg', 'Non-veg', 'Jain'] as const).map((d) => [d, conf.filter((g) => g.diet === d).length] as const);
  const order = conf.length + team.length;
  const divName = (id: string) => divisions.find((d) => d.id === id)?.name ?? id;

  const onSnack = (g: Guest) => {
    // a snack can be marked only for a checked-in guest (the server checks again)
    if (!g.snackServedAt && !g.checkedInAt) return toast('Check the guest in first (Check-in desk, or Setup > Simulate arrivals).');
    snack.mutate(g);
  };

  let body;
  if (tab === 'guests') {
    let l = conf;
    if (q) {
      const s = q.toLowerCase();
      l = l.filter((g) => (g.name + g.passCode).toLowerCase().includes(s));
    }
    if (filter === 'notserved') l = l.filter((g) => !g.snackServedAt);
    body = (
      <>
        <div className="tools">
          <Search label="Search" placeholder="Search name or pass code" value={q} onChange={(e) => setQ(e.target.value)} />
          <Segment value={filter} onChange={setFilter} items={[['all', 'All'], ['notserved', 'Not served']]} />
        </div>
        <Table
          head={
            <>
              <th>Guest</th>
              <th>Diet</th>
              <th>Arrived</th>
              <th>Snack</th>
            </>
          }
        >
          {l.slice(0, 40).map((g) => (
            <tr key={g.id}>
              <td className="cellmain">
                {g.name}
                <div className="cellsub">Seat {g.seatId || '-'}</div>
              </td>
              <td>{g.diet}</td>
              <td>{g.checkedInAt ? <Pill tone="good">{fmtTime(g.checkedInAt)}</Pill> : <Pill tone="plain">Not yet</Pill>}</td>
              <td className="nw">
                {g.snackServedAt ? (
                  <>
                    <Pill tone="good">Served {fmtTime(g.snackServedAt)}</Pill>{' '}
                    <Button size="sm" busy={snack.isPending && snack.variables?.id === g.id} onClick={() => onSnack(g)}>
                      Undo
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="primary" busy={snack.isPending && snack.variables?.id === g.id} onClick={() => onSnack(g)}>
                    Serve
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
        {l.length > 40 && <p className="small muted">Showing 40 of {l.length}. Search to narrow.</p>}
      </>
    );
  } else {
    body = (
      <Table
        head={
          <>
            <th>Name</th>
            <th>Division</th>
            <th>Type</th>
            <th>Meal</th>
          </>
        }
      >
        {team.map((t) => (
          <tr key={t.id}>
            <td className="cellmain">{t.name}</td>
            <td>{divName(t.divisionId)}</td>
            <td>{t.kind}</td>
            <td className="nw">
              {t.mealAt ? (
                <>
                  <Pill tone="good">Done {fmtTime(t.mealAt)}</Pill>{' '}
                  <Button size="sm" busy={meal.isPending && meal.variables === t.id} onClick={() => meal.mutate(t.id)}>
                    Undo
                  </Button>
                </>
              ) : (
                <Button size="sm" busy={meal.isPending && meal.variables === t.id} onClick={() => meal.mutate(t.id)}>
                  Mark served
                </Button>
              )}
            </td>
          </tr>
        ))}
      </Table>
    );
  }

  return (
    <>
      <PageHead title="Hospitality" sub="Snacks at the break, tracked per guest so nobody is missed or served twice." />
      <Kpis>
        <Kpi label="Snacks served" value={st.snack} of={conf.length} hint={pct(st.snack, conf.length) + '% of confirmed'} />
        <Kpi label="Not served yet" value={conf.length - conf.filter((g) => g.snackServedAt).length} />
        <Kpi label="Crew meals" value={team.filter((t) => t.mealAt).length} of={team.length} />
        <Kpi label="Order for" value={<>{order} <small>+10%</small></>} hint={`guests plus team, about ${snackPortions(conf.length, team.length)} portions`} />
      </Kpis>
      <div className="card flat">
        <div className="ch">
          <h2>Diet mix of confirmed guests</h2>
        </div>
        <div className="legend">
          {diets.map(([d, n]) => (
            <span key={d}>
              <b>{n}</b> {d}
            </span>
          ))}
        </div>
        <p className="small muted" style={{ marginTop: 6 }}>
          Order vegetarian and Jain portions first, and label them on the table. Confirm the outside-food policy with Broadway.
        </p>
      </div>
      <Tabs value={tab} onChange={(k) => { setTab(k); setQ(''); }} items={[['guests', 'Guest snacks'], ['crew', 'Crew meals']]} />
      {body}
    </>
  );
}
