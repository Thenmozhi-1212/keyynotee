import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, RouterProvider, Link } from 'react-router-dom';
import { QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session } from '@keynote/shared/types';
import { Layout } from './Layout';
import { LoginPage } from './LoginPage';
import { InvitePage } from './InvitePage';
import { useUi } from './store';
import { useLiveUpdates } from './live';
import { ALL_PAGES, firstAllowedPath } from './nav';
import { canOpen, type PageKey } from '@keynote/shared/permissions';
import { getSession } from '../api/auth';
import { whenSignedOut } from '../api/client';
import { queryClient } from './queryClient';
import { startOfflineSync } from '../offline/queue';
import { Loading, Note } from '../components/Note';
import { Button } from '../components/Button';
import { PageHead } from '../components/PageHead';

/** Each page is its own file, loaded when first opened, and preloaded after sign-in so it opens offline. */
const LOADERS: Record<PageKey, () => Promise<{ default: () => ReactNode }>> = {
  overview: () => import('../features/overview/OverviewPage'),
  show: () => import('../features/show/RunOfShowPage'),
  tasks: () => import('../features/tasks/TasksPage'),
  guests: () => import('../features/guests/GuestsPage'),
  invites: () => import('../features/invites/InvitationsPage'),
  seating: () => import('../features/seating/SeatingPage'),
  people: () => import('../features/people/PeoplePage'),
  budget: () => import('../features/budget/BudgetPage'),
  checkin: () => import('../features/checkin/CheckInPage'),
  food: () => import('../features/food/HospitalityPage'),
  hampers: () => import('../features/hampers/HampersPage'),
  parking: () => import('../features/parking/ParkingPage'),
  production: () => import('../features/production/ProductionPage'),
  issues: () => import('../features/issues/IssuesPage'),
  after: () => import('../features/after/AfterPage'),
  setup: () => import('../features/setup/SetupPage'),
};
const PAGES = Object.fromEntries(Object.entries(LOADERS).map(([k, load]) => [k, lazy(load)])) as Record<PageKey, React.LazyExoticComponent<() => ReactNode>>;

function NoAccess() {
  const role = useUi((s) => s.role);
  return (
    <>
      <PageHead title="You do not have access" sub="This page is not part of your role. Ask the event producer if you need it." />
      <div className="empty">
        <Link className="btn primary" to={firstAllowedPath(role)}>
          Go to my first page
        </Link>
      </div>
    </>
  );
}

/** The frontend hides what a role should not see; the server refuses the same requests. */
function Guard({ page }: { page: PageKey }) {
  const role = useUi((s) => s.role);
  if (!canOpen(role, page)) return <NoAccess />;
  const Page = PAGES[page];
  return (
    <Suspense fallback={<Loading />}>
      <Page />
    </Suspense>
  );
}

function Home() {
  const role = useUi((s) => s.role);
  return <Navigate to={firstAllowedPath(role)} replace />;
}

function NotFound() {
  return (
    <>
      <PageHead title="Page not found" sub="That address is not part of Keynote." />
      <div className="empty">
        <Link className="btn" to="/">
          Back to Keynote
        </Link>
      </div>
    </>
  );
}

const router = createBrowserRouter([
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <Home /> },
      ...ALL_PAGES.map((p) => ({ path: p.path.slice(1), element: <Guard page={p.key} /> })),
      { path: '*', element: <NotFound /> },
    ],
  },
]);


/** Who is signed in. The store is set before the query answers, so no page renders with the wrong role. */
async function loadSession(): Promise<Session | null> {
  const s = await getSession();
  const session = s.user ? { user: s.user, training: s.training } : null;
  useUi.getState().setSession(session);
  return session;
}

/** Shows the sign-in page until the server knows who this is; signs out on any 401. */
function SessionGate({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const session = useQuery({ queryKey: ['session'], queryFn: loadSession, staleTime: Infinity, gcTime: Infinity, retry: false });
  const signedIn = !!session.data;
  useLiveUpdates(signedIn);
  useEffect(() => {
    if (!signedIn) return;
    const stop = startOfflineSync();
    // Load every page's code now, while the Wi-Fi works, so each page still opens if it drops.
    const t = setTimeout(() => Object.values(LOADERS).forEach((load) => load().catch(() => undefined)), 3000);
    return () => {
      stop();
      clearTimeout(t);
    };
  }, [signedIn]);
  useEffect(
    () =>
      whenSignedOut(() => {
        useUi.getState().setSession(null);
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
        qc.setQueryData(['session'], null);
      }),
    [qc],
  );
  const invite = /^\/invite\/([\w-]+)$/.exec(window.location.pathname);
  if (invite) return <InvitePage token={invite[1]} />;
  if (session.isPending) return <Loading />;
  if (session.isError)
    return (
      <main className="login">
        <Note tone="bad" icon="alert">
          <span>
            The Keynote server is not answering. Check the connection, then <Button size="sm" onClick={() => session.refetch()}>Try again</Button>
          </span>
        </Note>
      </main>
    );
  if (!signedIn)
    return (
      <LoginPage
        onSignedIn={(s) => {
          useUi.getState().setSession(s);
          qc.setQueryData(['session'], s);
        }}
      />
    );
  return <>{children}</>;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionGate>
        <RouterProvider router={router} />
      </SessionGate>
    </QueryClientProvider>
  );
}
