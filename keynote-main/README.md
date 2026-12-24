# Keynote

Event desk for the Wander With Food launch: guests and passes, seating, the check-in desk,
hospitality, hampers, parking, production, issues and the run of show, in one web app that
about 50 people use at the same time on their phones. Built from the prototype (`index.html`)
and the *Keynote Event Desk — Developer Guide*.

| Folder | What |
| --- | --- |
| `web/` | Frontend: React + TypeScript + Vite, 16 screens. See [web/README.md](web/README.md). |
| `api/` | Backend: Node.js + TypeScript (Fastify), MySQL 8. See [api/README.md](api/README.md). |
| `shared/` | Types and business rules used by both, so each rule is written once (with unit tests). |

The one idea to remember: **the screen asks, the server decides.** Every rule in the guide runs on
the server inside a database transaction; the screens only help.

## Run it on your machine

You need Node.js 22 and MySQL 8.

```bash
# 1. a database and a user (once)
mysql -uroot -e "CREATE DATABASE keynote CHARACTER SET utf8mb4;
  CREATE DATABASE keynote_test CHARACTER SET utf8mb4;
  CREATE USER 'keynote'@'localhost' IDENTIFIED BY 'keynote-dev';
  GRANT ALL ON keynote.* TO 'keynote'@'localhost'; GRANT ALL ON keynote_test.* TO 'keynote'@'localhost';"

# 2. install, settings, tables and sample data
npm install
cp api/.env.example api/.env
npm run db:seed

# 3. run (two terminals)
npm run dev:api     # http://localhost:3000
npm run dev:web     # http://localhost:5173  ← open this
```

`api/.env.example` turns on **training mode**, so the sign-in page lists one sample account per role
(founder, producer, desk, volunteer, vendor; password `keynote-demo-2026`). All names and phone
numbers in the sample data are made up.

## Checks

```bash
npm test            # shared rule tests + API tests against the keynote_test database
npm run typecheck
npm run build
```

The API tests cover the guide's acceptance checks: each role is refused what it may not do,
five wrong passwords lock the account, 20 check-ins for one guest at once give exactly one
success, offline check-ins sent twice are recorded once, a changed or reissued QR is refused,
no seat or parking slot is ever given twice, and moving the event date moves the plan with it.

## Put it on a server

`docker-compose.yml` runs MySQL, the API and the web app (nginx, which also forwards `/api`):

```bash
cp .env.example .env            # set real passwords and PASS_SECRET
docker compose up -d --build
docker compose exec api node dist/cli.js seed      # first time: builds the event, divisions, seats ...
docker compose exec api node dist/cli.js create-user founder@example.com founder "Your Name"
```

Put Caddy (or any HTTPS proxy) in front of port 8080. Keep `TRAINING_MODE=false` for the real event.

## Decisions recorded

- **Stack:** Node.js + TypeScript instead of ASP.NET Core, chosen by the founder so the rules are
  shared with the frontend (the guide allows this alternative). Fastify instead of NestJS and Kysely
  instead of Prisma: fewer concepts, plain SQL migrations, and row locks (`SELECT … FOR UPDATE`)
  where the rules need them. MySQL 8 as the guide asks.
- **Live updates** use Server-Sent Events (the guide allows WebSocket or SSE).
- A missing recording release **only warns** at check-in; it does not block entry. It does block an
  influencer's or model's hamper (guide B4).
- Confirming a waitlisted guest when their group is full asks for the **producer's override**.
- **Check-in allots a seat** if the guest has none, and refuses with "No free seat. Call the producer."
  when even the buffer is full, raising an issue (guide B4).
- **Pass codes** stay readable (`W2F-INF-014`) for people to read out; the QR holds a signed token
  (HMAC-SHA256) that can be reissued. Guide B4 also mentions 8-character codes: confirm with the producer.
- **Phone masking** hides the last five digits (guide A10); guide B4 says the last two. Confirm.
- A desk **walk-in** is confirmed with the note "Walk-in" and raises an issue for the producer to approve.
- **Auto-seat** keeps existing seats and fills only guests without one (the prototype re-seated everyone).
- Changing the event date, removing a guest and resetting sample data ask for the **password again**.

## What else is in it

- **Offline desk:** the guest list stays on the phone; check-ins, seats, snacks and hampers made
  without Wi-Fi are saved and sent in order when it returns. Refusals are listed, never dropped.
  The app installs on the phone and opens offline.
- **Accounts:** Setup → People who can sign in. Add a person, send them the one-time link, and they
  set their own password. The first founder on a new server: `npm run user:create` (or the compose
  command above).
- **Import guests** from a spreadsheet saved as CSV (Guests → Import from spreadsheet).
- **Exports:** PDF guest list, seating chart, call sheet, passes (6 per page) and after-event
  summary; CSV guest list, seating, call sheet, hampers and snacks.
- **WhatsApp:** set `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_TEMPLATES` (see
  `api/.env.example`). WhatsApp needs Meta-approved templates to message guests first. Without the
  keys, a test sender records messages without sending them.

## Not built yet

- SMS and email senders (the `MessageSender` interface takes them without other changes).
- Founder decision still open: does Keynote stay its own site or become a module in Founders Desk?
