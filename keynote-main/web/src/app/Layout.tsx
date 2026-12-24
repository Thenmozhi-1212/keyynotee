import { useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useUi } from './store';
import { NAV } from './nav';
import { useNow } from './useNow';
import { useEvent, useTasks, useIssues } from '../api/queries';
import { signOut } from '../api/auth';
import { clearOfflineData } from '../offline/db';
import { dismissProblem, syncNow } from '../offline/queue';
import { canOpen, ROLES } from '@keynote/shared/permissions';
import { daysToEvent, isOverdue } from '@keynote/shared/rules';
import { fmtDate, fmtMin } from '@keynote/shared/dates';
import { Icon } from '../components/Icon';
import { Logo } from '../components/Logo';
import { Toast } from '../components/Toast';

function Sidebar() {
  const role = useUi((s) => s.role);
  const user = useUi((s) => s.user);
  const setDrawer = useUi((s) => s.setDrawer);
  const { data: ev } = useEvent();
  const { data: tasks = [] } = useTasks();
  const { data: issues = [] } = useIssues();
  const now = useNow();
  const blockedOrOverdue = ev ? tasks.filter((t) => t.status === 'Blocked' || isOverdue(ev.date, t, now.date)).length : 0;
  const badges: Record<string, number> = { tasks: blockedOrOverdue, issues: issues.filter((i) => i.status !== 'Resolved').length };

  return (
    <aside className="side" id="side" aria-label="Sections">
      <div className="brand">
        <Logo />
        <div>
          <b>Keynote</b>
          <span>Wander With Food launch</span>
        </div>
      </div>
      {NAV.map(([group, items]) => {
        const vis = items.filter((i) => canOpen(role, i.key));
        if (!vis.length) return null;
        return (
          <div key={group} style={{ display: 'contents' }}>
            <div className="navg">{group}</div>
            {vis.map((i) => (
              <NavLink key={i.key} to={i.path} className="nav" onClick={() => setDrawer(false)}>
                <Icon name={i.icon} />
                <span>{i.label}</span>
                {badges[i.key] ? <span className="badge alert">{badges[i.key]}</span> : null}
              </NavLink>
            ))}
          </div>
        );
      })}
      <div className="sidefoot">
        Signed in as {user?.name} · {ROLES[role].label}
      </div>
    </aside>
  );
}

function Topbar() {
  const { user, training, sim, live, net, pending, setDrawer, drawer, theme, setTheme, setSession } = useUi();
  const { data: ev } = useEvent();
  const now = useNow();
  const qc = useQueryClient();
  const d = ev ? daysToEvent(ev.date, now.date) : 0;

  const leave = async () => {
    if (pending && !window.confirm(`${pending} actions are saved on this phone and not sent yet. Signing out deletes them. Sign out anyway?`)) return;
    await signOut().catch(() => undefined);
    await clearOfflineData(); // the guest list does not stay on a shared phone
    setSession(null);
    qc.clear();
  };
  const toggleTheme = () => {
    const dark = theme === 'dark' || (theme === null && matchMedia('(prefers-color-scheme: dark)').matches);
    setTheme(dark ? 'light' : 'dark');
  };

  return (
    <header className="top" id="top">
      <button className="iconbtn menu" onClick={() => setDrawer(!drawer)} aria-label="Open menu" aria-expanded={drawer}>
        <Icon name="menu" />
      </button>
      <div className="evt">
        <b>{ev?.name ?? 'Keynote'}</b>
        <span>{ev ? `${ev.venue} · ${fmtDate(ev.date)}` : ''}</span>
      </div>
      {ev && (
        <div className="countdown" title="Days to event">
          {d > 0 ? (
            <>
              <b>{d}</b> days to go
            </>
          ) : d === 0 ? (
            <b>Today</b>
          ) : (
            <>
              <b>T+{-d}</b> days after
            </>
          )}
        </div>
      )}
      {sim.on && <span className="chip live">Rehearsal {fmtMin(sim.min)}</span>}
      {training && (
        <span className="chip sample" title="Names, numbers and statuses are examples">
          Sample data
        </span>
      )}
      {net === 'offline' ? (
        <span className="chip reconnecting" title="No connection to the server">
          <span className="dot" aria-hidden="true" />
          Offline
        </span>
      ) : net === 'syncing' ? (
        <span className="chip reconnecting">
          <span className="dot" aria-hidden="true" />
          Syncing
        </span>
      ) : (
        <span className={'chip ' + live} title="Live updates from the server">
          <span className="dot" aria-hidden="true" />
          {live === 'online' ? 'Live' : live === 'reconnecting' ? 'Reconnecting' : 'Connecting'}
        </span>
      )}
      {pending > 0 && (
        <button className="chip reconnecting" onClick={() => void syncNow()} title="Send now">
          {pending} saved on this phone
        </button>
      )}
      <button className="iconbtn" onClick={toggleTheme} aria-label="Switch light or dark">
        <Icon name="sun" />
      </button>
      <button className="btn sm" onClick={leave} title={user ? `Signed in as ${user.name}` : undefined}>
        Sign out
      </button>
    </header>
  );
}

/** Offline and sync messages under the top bar. Refused actions stay listed until someone dismisses them. */
function ConnectionNotes() {
  const { live, net, pending, problems } = useUi();
  return (
    <>
      {net === 'offline' ? (
        <div className="reconnect" role="status">
          <b>Offline.</b> Check-ins, seats, snacks and hampers are saved on this phone{pending ? ` (${pending} so far)` : ''} and sent when the connection returns. Keep the printed guest list at hand.
        </div>
      ) : live === 'reconnecting' ? (
        <div className="reconnect" role="status">
          Reconnecting to the server… Numbers on screen may be a little out of date. They refresh as soon as the connection returns.
        </div>
      ) : null}
      {problems.length > 0 && (
        <div className="card attention" role="alert">
          <div className="ch">
            <h2>Needs your attention</h2>
            <span className="small muted">Saved on this phone, then refused by the server</span>
          </div>
          <div className="list">
            {problems.map((p) => (
              <div className="li" key={p.operationId}>
                <div className="grow">
                  <div>{p.label}</div>
                  <div className="small muted">{p.message}</div>
                </div>
                <button className="btn sm" onClick={() => void dismissProblem(p.operationId)}>
                  Dismiss
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

export function Layout() {
  const drawer = useUi((s) => s.drawer);
  const setDrawer = useUi((s) => s.setDrawer);
  const theme = useUi((s) => s.theme);
  const loc = useLocation();

  useEffect(() => {
    document.body.classList.toggle('drawer', drawer);
  }, [drawer]);
  useEffect(() => {
    if (theme) document.documentElement.setAttribute('data-theme', theme);
    else document.documentElement.removeAttribute('data-theme');
  }, [theme]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [loc.pathname]);

  return (
    <>
      <div className="app" id="app">
        <Sidebar />
        <div className="main">
          <Topbar />
          <ConnectionNotes />
          <main className="page" id="page">
            <Outlet />
          </main>
        </div>
      </div>
      <div className="drawerscrim" onClick={() => setDrawer(false)} />
      <Toast />
    </>
  );
}
