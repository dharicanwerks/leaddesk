# LeadDesk: a small sales CRM

LeadDesk is a CRM for a small sales team. It tracks leads, moves deals through a drag-and-drop pipeline, schedules follow-ups and reports on the team's results.

**Stack:** Angular 21 (signals, standalone components) · Go (chi, pgx) · PostgreSQL

> **Live demo:** https://dharicanwerks.github.io/leaddesk/ · API: https://leaddesk-api-bdkl.onrender.com/health
> Click **Admin** or **Sales rep** on the login page. The free server can take up to a minute to wake up on the first visit.

## Features

- **Guided tour.** A 13-step walkthrough follows one sale from the first contact to a won deal. It moves between pages by itself, highlights each part of the screen and explains it. It starts automatically on the first login and can be replayed from the **Tour** button. Admins and sales reps get slightly different steps.
- **Pipeline board.** Drag a deal from one stage column to another (New → Contacted → Proposal → Negotiation → Won / Lost). The board updates at once and rolls back if the server refuses the change. Marking a deal Lost asks for a reason.
- **Contacts.** Search, filter by lead source and owner, and page through results. Each contact page shows its deals, open follow-ups and a timeline of calls, meetings, notes and stage changes.
- **CSV import.** The server checks every row and reports problems by row number. Valid rows are saved in one transaction, and rows whose email already exists are skipped instead of duplicated.
- **Tasks.** Tabs for Overdue, Today, Upcoming and Done, with counts. "Today" follows the Indian calendar day (IST).
- **Dashboard.** Shows open pipeline value, deals won this month, win rate (last 90 days), overdue tasks, pipeline by stage, won value per month and a team leaderboard. Its queries run in parallel on the server.
- **Roles.**
  - Sales reps only see and change their own contacts, deals and tasks. The SQL queries enforce this, not just the screens: another rep's record returns 404.
  - Admins see everything, can reassign owners and can manage the team.

## Data integrity

- **No lost updates.** Every deal has a `version` number. Moving or editing a deal locks the row (`SELECT … FOR UPDATE`) and compares versions. If two people change the same deal at once, one succeeds and the other gets `409 STALE`, and the board reloads.
- **Stage history.** Every stage change is written to `deal_events` in the same transaction as the change itself, so the timeline and reports always match the deals.
- **Database constraints.** `CHECK` constraints cover stages, sources and values. Contact emails are unique, ignoring case. A contact that still has deals cannot be deleted (`409 IN_USE`).

## Security

- Passwords are hashed with bcrypt, and sign-in uses JWTs (HS256 with an 8-hour expiry).
- Login responses take the same time whether or not the email exists.
- Rate limits: 10 login attempts per minute per IP, and a general limit on all requests.
- Every input is validated on the server, and errors are returned per field so the form can highlight them.
- All SQL is parameterised, and search text has its `%` and `_` wildcards escaped.
- Security headers are set, and CORS only allows the configured front-end origin.

## Project structure

```
server/                 Go API
  cmd/api               HTTP server (graceful shutdown, applies migrations at start-up)
  cmd/dbtool            migrate | seed | reset
  internal/api          routes, middleware, handlers, validation
  internal/store        connection pool + embedded SQL migrations (schema "crm")
  internal/seed         realistic demo data with dates relative to today
client/                 Angular app
  src/app/core          API service, auth, interceptor, guards, models, formatting
  src/app/shared        dialog, bar chart, badge, pager, toasts
  src/app/features      dashboard, pipeline, contacts, tasks, team, login
```

## Run locally

Requirements: Go 1.26+, Node 20+, PostgreSQL.

```bash
# API
cd server
cp .env.example .env            # set DATABASE_URL and a long JWT_SECRET
go run ./cmd/dbtool reset       # create the tables and load the demo data
go run ./cmd/api                # http://localhost:8090

# Front end
cd client
npm ci
npx ng serve                    # http://localhost:4200
```

Demo logins: `admin@leaddesk.demo` / `Admin@123`, `sales@leaddesk.demo` / `Sales@123`.

On the public demo, `DEMO_RESEED_DAYS=3` reloads the sample data on start-up once it is more than three days old. This keeps the dates on the dashboard current and clears visitors' test changes.

## API overview

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/login` | Returns `{ token, user }` |
| GET | `/api/dashboard` | Totals, by stage, won per month, leaderboard (admin only), next tasks |
| GET / POST | `/api/contacts` | List (`q`, `source`, `owner`, `page`) / create |
| POST | `/api/contacts/import` | CSV body: `name,company,email,phone,city,source` |
| GET / PUT / DELETE | `/api/contacts/{id}` | Detail includes deals, timeline and open tasks |
| GET / POST | `/api/deals` | Board data / create |
| PUT | `/api/deals/{id}` | Edit (requires `version`) |
| PATCH | `/api/deals/{id}/stage` | Move stage (requires `version`; `lost_reason` when lost) |
| GET / POST | `/api/activities` | `view=overdue\|today\|upcoming\|done` / create |
| PATCH | `/api/activities/{id}/done` | Complete or reopen |
| GET / POST | `/api/users` | Admin only |
