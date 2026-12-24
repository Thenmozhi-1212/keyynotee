# Keynote API

One server that holds the event rules (guide Part B). Every screen talks only to this API; the API
alone reads and writes the database and pushes live updates to the screens.

```
Phones and laptops ──► nginx ──► Keynote API (Fastify) ──► MySQL 8
       ▲                              │
       └────── live updates (SSE) ────┘
```

## Run it

```bash
cp .env.example .env     # DATABASE_URL, PASS_SECRET, TRAINING_MODE ...
npm run db:migrate       # build or update the tables
npm run db:seed          # the sample event (does nothing if an event exists)
npm run dev              # http://localhost:3000/api/v1/health → {"status":"ok","database":"ok"}
npm test                 # needs the keynote_test database (see the root README)
npm run user:create -- someone@example.com producer "Their Name"
```

## Folders

```
src/
  app.ts            builds the server: security headers, rate limits, every module under /api/v1
  server.ts         starts it, runs migrations, and runs the message-sending job
  cli.ts            migrate, seed, create-user
  config.ts         settings from environment variables, never from code
  db/               schema.ts (typed tables), migrations/, seed.ts, sampleData.ts, tx.ts (transactions)
  http/             auth.ts (sign-in, sessions, role policy), idempotency.ts, errors.ts, roles.ts
  realtime/hub.ts   Server-Sent Events: { resource, id } after each change
  lib/              passwords (scrypt), pass tokens (HMAC-SHA256), activity and audit logs
  modules/          guests, desk (check-in, release, snack, hamper, scan), seats, tasks (and team),
                    plan (vendors, budget, hampers, production, issues), parking, messages, event, ops
test/               API tests against a real MySQL test database
```

Business rules that both sides need (seat zones, kits, due dates, phone masking) live in
`shared/src/rules.ts` and are called from here; the server never trusts the screen's copy.

## How every endpoint works

1. **Role first.** Every route declares `config: { roles: [...] }`; the server refuses to start if a
   route has no policy. 401 when not signed in, 403 when the role may not.
2. **Then the input**, checked with a Zod schema (400 with a plain message).
3. **Then the rule, inside one transaction** with the row locked (`FOR UPDATE`), so two desks
   can never act on the same guest at once. A rule that blocks the action answers 409 with a code.
4. **Then the logs:** `activity_log` (the friendly live feed) and `audit_log` (who changed what,
   phones masked), in the same transaction.
5. **Then a live update** `{ resource, id }` to every open screen.

Errors always have one shape: `{ "code": "already_checked_in", "message": "Already checked in at 4:11 PM. Do not scan again.", "details": {...} }`.

Changes from the event-day screens send an `Idempotency-Key`; a repeated key returns the first answer
and does nothing again. `POST /sync` replays a desk's offline queue through the same endpoints.

## Endpoints (all under `/api/v1`)

| Method and path | Who |
| --- | --- |
| `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `GET /auth/demo-accounts` | everyone |
| `GET /event`, `PATCH /event` (date change asks for the password) | read all; founder |
| `GET /divisions`, `GET /run-of-show`, `POST /run-of-show/{id}/late` | read all; producer, founder |
| `GET /guests`, `GET /guests/{id}` (phones masked for volunteers; no vendors) | desk, producer, founder, volunteer |
| `POST /guests` (desk: walk-ins only), `PATCH /guests/{id}` | desk, producer, founder |
| `POST /guests/{id}/reply`, `/confirm`, `/erase`, `/pass/reissue` | producer, founder |
| `DELETE /guests/{id}` (password) | founder |
| `GET /scan/{token}`, `GET /guests/{id}/pass` | desk, producer, founder |
| `POST`/`DELETE /guests/{id}/check-in`, `/snack`, `/hamper`; `POST /guests/{id}/release` | desk, producer, founder |
| `GET /seats`, `POST /seats/{id}/assign`, `POST /guests/{id}/allot-seat`, `DELETE /guests/{id}/seat` | desk, producer, founder |
| `POST /seats/auto`, `POST /seats/clear` | producer, founder |
| `GET /tasks` (volunteers and vendors: their own), `POST /tasks`, `PATCH /tasks/{id}` | read all; producer, founder; volunteer own status |
| `GET /team`, `POST /team`, `POST /team/{id}/arrived`, `POST /team/{id}/meal` | read all; producer, founder; meal: desk |
| `GET`/`POST`/`PATCH /vendors` | producer, founder |
| `GET /budget`, `PATCH /budget/{id}` | producer, founder; change: founder |
| `GET /hampers/kits`, `/hampers/components`, `PATCH` each | desk, producer, founder |
| `GET /parking`, `/parking/zones`, `POST /parking/assign`, `/parking/assign-next`, `DELETE /parking/{slot}` | desk, producer, founder |
| `GET`/`PATCH /production/content`, `/cameras`, `/equipment`, `/tech` | vendor, producer, founder |
| `GET /production/stage` (all), `PATCH /production/stage/{key}` | producer, founder |
| `GET /issues`, `POST /issues`, `PATCH /issues/{id}` | read and create: all; change: producer, founder |
| `GET /messages`, `/messages/templates`, `PATCH /messages/{id}`, `POST /messages/{id}/send` | producer, founder |
| `GET /exports/guests.csv`, `seating.csv`, `call-sheet.csv`, `hampers.csv` | producer, founder |
| `GET /exports/guests.pdf`, `seating.pdf`, `call-sheet.pdf`, `passes.pdf?group=`, `summary.pdf` | producer, founder |
| `POST /guests/import` (all rows or none; `dryRun` to check) | producer, founder |
| `GET /users`, `POST /users`, `PATCH /users/{id}`, `POST /users/{id}/invite` | founder |
| `GET`/`POST /auth/invite/{token}` (set a password from an invite link) | open, rate-limited |
| `GET /activity`, `GET /alerts`, `POST /sync` | desk, producer, founder |
| `GET /audit` | founder |
| `GET /live` (Server-Sent Events) | everyone signed in |
| `POST /training/simulate`, `POST /training/reset` (training mode only) | producer, founder; reset: founder |
| `GET /health` | open |

## WhatsApp

`src/lib/whatsapp.ts` sends through the WhatsApp Business Cloud API when `WHATSAPP_TOKEN` and
`WHATSAPP_PHONE_NUMBER_ID` are set; otherwise `FakeSender` only logs. WhatsApp lets a business
message someone first only with a Meta-approved template, so map our templates to approved ones in
`WHATSAPP_TEMPLATES` (`invite=w2f_invite,pass=w2f_pass,remind=w2f_reminder,thanks=w2f_thanks`).
Each approved template's body takes `{{1}}` first name, `{{2}}` event date, `{{3}}` link. A message
with no approved template goes as plain text, which reaches only people who wrote in the last
24 hours. Each copy is retried up to 3 times, then marked Failed with WhatsApp's reason. Sending
happens only between 8 AM and 9 PM India time, never twice to the same guest unless "Send again",
and never to a guest marked do-not-contact.

## Security checklist (guide B8)

Passwords: scrypt hashes, 10 characters minimum, locked 15 minutes after 5 failures, 5 sign-in
tries a minute per address. Sessions: random token in an HttpOnly, SameSite=Lax cookie (Secure in
production), 12 hours, ended at once if the role changes. CSRF: every change needs the
`X-Keynote-Csrf` header, which another site cannot send. SQL: Kysely queries only, never joined text.
Headers: helmet (CSP, nosniff, no referrer, HSTS behind HTTPS). Logs: method, route and status
only, never phone numbers or tokens. Scans: 120 a minute per desk. Secrets: environment variables.
