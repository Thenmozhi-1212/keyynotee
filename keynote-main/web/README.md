# Keynote Event Desk — web

The frontend for the Wander With Food launch event: who is invited, who has arrived, who has eaten,
who has a hamper, who owns each task, and what happens next. Built from the prototype (`index.html`)
and the *Keynote Event Desk — Developer Guide*, Part A.

## Run it

Start the API first (see the root README), then:

```bash
npm run dev        # http://localhost:5173 — /api is forwarded to the API on port 3000
npm run build      # type-checks, then builds to dist/
npm run lint
```

`VITE_API_URL` (see `.env.example`) stays empty when the app and the API share one address, which is
the case in development (Vite proxy) and in production (nginx).

## How it is built

| Need | Use |
| --- | --- |
| Language and UI | TypeScript, React |
| Build tool | Vite |
| Pages | React Router — one address per page (`/guests`, `/check-in` …) |
| Server data | TanStack Query — one query per resource; live updates refetch only what changed |
| Small shared state | Zustand — the signed-in person, theme, rehearsal clock, connection state |
| Forms and checks | React Hook Form with Zod schemas |
| QR codes | `qrcode` (draw, from the signed token the server sends) and `html5-qrcode` (camera scan) |

React is 19 (the guide suggests 18; nothing in the guide depends on the difference).

## Folders

```
src/
  app/          router, layout, sign-in page and session gate, live updates (SSE), shared state
  api/          one file per resource: guests.ts, tasks.ts, parking.ts …  ← the only door to the server
  components/   Button, Pill, Kpi, Table, Modal, Toast, Tabs, QrPass, Search …
  features/     one folder per page: overview, show, tasks, guests, invites, seating, people,
                budget, checkin, food, hampers, parking, production, issues, after, setup
  lib/          forms.ts
  styles/       tokens.css (colours and fonts, copied from the prototype), global.css
```

Types and rules come from `@keynote/shared` (the `shared/` folder): `types`, `rules`, `dates`,
`format`, `constants`, `permissions`, `seating`. The server uses the same files.

Rules for the code (guide A2): business rules live in `shared/src/rules.ts` as plain functions;
components show data and send actions; dates and money are never formatted by hand.

## Talking to the server

- Every call goes through `src/api/client.ts`: the session cookie, the `X-Keynote-Csrf` header on
  changes, and an `Idempotency-Key` on event-day actions so a retry never does anything twice.
- Errors arrive as `{ code, message }`; screens show the message, never a stack trace.
- A 401 shows the sign-in page. The role comes from the login; the screen hides what a role should
  not see, and the server refuses the same requests.
- `app/live.ts` listens to `/api/v1/live` and refetches the resource named in each message. If the
  connection drops, the top bar says **Reconnecting** and everything refreshes when it returns.

## Training mode

Set on the server (`TRAINING_MODE=true`, local and staging only). It shows the **Sample data** chip,
the demo sign-ins on the sign-in page, **Rehearse the day** on Run of show, and **Simulate arrivals** /
**Reset all sample data** on Setup. It must be off for the real event.

## Checks done

- Every page opens at 400 px with no sideways scroll, and at 1360 px.
- Two desks: one checks a guest in, the other scans the same pass and sees "Already checked in".
- Roles: the desk is refused Budget; a volunteer sees masked phones and no Vendors tab.
- No console errors in a full sign-in and check-in flow.
