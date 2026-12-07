# ORCA Admin Web

Internal ORCA Rehab Admin Dashboard frontend (Next.js + TypeScript). It answers one question first:
**"How is provider documentation doing, and who needs attention?"**

It runs at **admin.orcarehab.com** (Vercel project from this repo, root directory `frontend`). Its data comes
from the shared ORCA Backend API (`ORCA_Backend_API`; see **Shared backend** below), which now hosts the
dashboard pipeline that used to live in `../backend` (retired). The employee portal links to it from an Admin-only "Operations" app tile.

## Run locally

```bash
cp .env.example .env.local     # fill in ORCA_API_URL/KEY, Google client, AUTH_SECRET
npm install
npm run dev                    # http://localhost:3000
```

```bash
npm test          # unit tests (formatting, attention criteria)
npm run lint
npm run typecheck
npm run build
```

## Sign-in and data access

- **Sign-in:** Google (Auth.js), using the employee portal's OAuth client, limited to the ORCA Workspace domain.
  The Google ID token is exchanged at `POST /v1/identity/sessions` on the ORCA API with this app's key; only people
  with the **ADMIN**, **HR** or **HIM** role get in. Roles are re-checked every minute, and the session ends if the person loses all three.
- **Data:** the browser calls this app's own `/api/dashboard/{providers,scribes}` and `/api/schedule/*`. Those routes run on the server and
  call the ORCA API with this app's key (`ORCA_API_KEY`, which is `ADMIN_API_KEY` in the API) plus the admin's user
  token. The API checks `dashboard.read` (ADMIN) on every request. No key or token ever reaches the browser.
- **New admin features** (editing data and so on) should be added as API routes that check the role and record the
  actor, then called from here the same way. This app never connects to the database directly.

## Shared backend: ORCA Backend API

ORCA's apps share one backend, the **ORCA Backend API** (`ORCA_Backend_API` on the Desktop; repo `ORCArehab/ORCA_Careers_API`; Cloud Run service `orca-careers-api`). Its README is the full reference. This is the part every app needs to know.

- **What it is.** A Node/TypeScript API on **Google Cloud Run**, with data in **Cloud SQL (PostgreSQL)** and résumés in a private **Cloud Storage** bucket. It's the single source of truth for job applications, people and roles, staff and facility records, facility contacts and hospital logins, the provider schedule (and its QuickBooks Time sync), employee documents, the operations dashboard, anonymous HR messages and ORCA AI. Apps don't keep their own copies of this data and never connect to its database.
- **Server to server only.** No browser ever calls it. Each app calls it from its own server with **its own API key** (`Authorization: Bearer <key>`). Keys are never `NEXT_PUBLIC_`/`VITE_` variables, and no two apps may share one (the API refuses to start if they do).
- **Signing in.** Each app signs staff in with Google itself, then sends the Google ID token to `POST /v1/identity/sessions`. The API checks it (signature, an OAuth client listed in its `GOOGLE_CLIENT_IDS`, verified email on the `orcarehab.com` Workspace), creates the person on their first sign-in, and returns their roles plus a **user token**. The app keeps that token server-side and sends it as `x-orca-user-token`, with its key, on every later call. A token only works with the key of the app it was issued to. Tokens last 8 hours and are renewed with `POST /v1/identity/sessions/refresh`, up to 24 hours after the Google sign-in. A 401 means "signed out".
- **Roles.** `ADMIN`, `HR`, `HIM`, `IT`, `PROVIDER`, `SCRIBE`. Someone with no roles is still an employee. Roles and active status are read from the database **on every request**, so granting, revoking or deactivating takes effect in every app at once. Roles are managed in **ORCA Admin** (an employee's Access on their profile; the portal's old `/admin/people` redirects there). The first admins come from the API's `BOOTSTRAP_ADMIN_EMAILS`. The API enforces permissions itself (`src/permissions.ts`); an app's own role checks only decide what to show.
- **Who may call what:**

  | App | API key (in the API) | Can do |
  | --- | --- | --- |
  | Public website (`ORCA_Rehab_Website`) | `WEBSITE_API_KEY` | Read a job's application form; submit an application. No sign-in. |
  | Employee portal (`ORCA_Portal`) | `PORTAL_API_KEY` + user token | Sign-in; HR applicants and anonymous HR messages (HR/ADMIN); organization data (`/v1/org`, under each role's permissions; the portal reads staff and facilities); a provider's own schedule, facilities and hospital logins (`/v1/schedule/me`, `/v1/my`) |
  | Onboarding (`ORCA_Rehab_Onboarding`) | `ONBOARDING_API_KEY` + user token | Sign-in and roles only |
  | NOVA (`NOVA`) | `NOVA_API_KEY` + user token | Sign-in and roles; read staff, facilities, assignments and supervision (`/v1/org`, GET only) |
  | ORCA Admin (`ORCA_Admin_Board`) | `ADMIN_API_KEY` + user token | Sign-in; people and roles; edit staff and facilities; schedule, QuickBooks Time, schedule imports; employee documents; credentialing and hospital logins; operations dashboard; ORCA AI |

- **Running it locally.** No Google Cloud access needed: `cd ORCA_Backend_API && cp .env.example .env.local && npm install && npm run dev` serves `http://localhost:8080` with an embedded Postgres. Point this app at it and give it the same key value the API's `.env.local` has for this app.
- **Adding a feature.** New data or actions go into the API as a route with a permission check and an audit record, then this app calls it from its server. Deploy the API first (migrations run as a separate Cloud Run job, before the code that needs them), then the app.

### In this app

- **Key:** `ORCA_API_URL` and `ORCA_API_KEY` (= `ADMIN_API_KEY` in the API). Sign-in reuses the employee portal's Google OAuth client, so that client's ID is already in the API's `GOOGLE_CLIENT_IDS`.
- **Client:** `src/lib/orcaApi.ts` (key + the admin's user token); `src/lib/apiRoute.ts` maps API errors, keeping conflict and warning details. Every `src/app/api/*` route is a thin server-side proxy to one API area: `admin` → `/v1/admin`, `org` → `/v1/org` and `/v1/staff-logins`, `assignments` → `/v1/org`, `schedule` → `/v1/schedule`, `schedule-imports`, `quickbooks-time`, `staff-documents`, `facility-access`, `dashboard`, `ai` → the matching `/v1/...`.
- **Rules live in the API.** Schedule clashes, QuickBooks Time matching, import parsing, permissions per role and audit all happen there; this app shows the results. A change to those rules is an API change.
- This app is the only one with ADMIN writes: people and roles, staff and facility edits, the schedule, and revealing stored passwords (each reveal is recorded by the API).

## Structure

```
src/
  app/
    layout.tsx                  html/body only
    sign-in, access-denied      Google sign-in and refusal pages
    api/dashboard/[resource]    server-side calls to the ORCA API
    (dashboard)/layout.tsx      shell: navigation + main, requires a session
    (dashboard)/page.tsx        Overview: summary, Needs attention, provider table
    providers/page.tsx          provider table with search
    providers/[name]/page.tsx   provider detail
    scribes/page.tsx            scribe production: scope, summary, scribe table, weekly/monthly table
    scribes/[name]/page.tsx     scribe detail with daily/weekly/monthly production
    (dashboard)/schedule/       Operations schedule: weekly board (?week=YYYY-MM-DD&view=facilities)
    api/schedule/               board (one week + roster + facilities), assignments, assignments/[id], copy-week
  components/
    Nav.tsx                     Overview / Providers / Scribes / Schedule live; Facilities / ORCA AI shown as "Soon"
    schedule/                   ScheduleScreen (toolbar, notices), ScheduleBoard (both views), AssignmentEditor (dialog)
    ui.tsx                      PageHeader, MetricStrip, Section, SourceNote, Loading/Error states
    DataTable.tsx               generic table (providers, scribes; facilities later)
    providers/                  provider-specific pieces (summary, attention list, table, completion cell)
    scribes/                    scribe-specific pieces (summary, table, production table, scope line)
    DataFreshness.tsx           "Tracker read …" + refresh
  lib/
    api.ts                      same-origin fetch client + ApiError
    types.ts                    API contract (fields the UI uses)
    useDashboardResource.ts     generic data hook (shows last data while revalidating)
    useProviderDashboard.ts / useScribeDashboard.ts
    periods.ts                  day/week/month labels clipped to the reporting period
    attention.ts                Needs attention criteria (explicit, not a score)
    format.ts                   number/percent/day formatting; missing values → "—"
    apiRoute.ts                 server helpers for /api routes: user token, error mapping (keeps conflict/warning details)
    schedule/                   schedule types, Monday weeks (week.ts), labels, board projections (board.ts), client + hook
```

## HR document requests (pilot)

**HR document requests** (`/hr-requests`) is the HR approvers' queue for the HR documents pilot. It is
shown only to the **HR** role (not ADMIN without HR, not HIM or HR_LEAD), and only when
`NEXT_PUBLIC_HR_DOCS_ENABLED=true`. Run it locally on port 3001 (`npx next dev -p 3001`).

- It is the one exception to "the browser only calls this app's /api/*". The queue comes straight from
  the private `orca-hr-docs` service on ORCA's office server (`NEXT_PUBLIC_HR_DOCS_URL`: in production
  `https://hrdocs.orcarehab.com:8443`, required there; locally it falls back to the pilot service; VPN
  only), called from the browser with that service's own cookie (`src/lib/hrDocs/`). Nothing passes
  through this app's server or the ORCA API.
- **YubiKey enrolment and approval** are WebAuthn ceremonies for the service's own hostname as RP ID
  (`hrdocs.orcarehab.com` in production, `hr-pilot.orca.internal` for the pilot), so they
  run on pages the service serves itself (`/hr/enroll`, `/hr/approve/{id}`). This page opens them in a
  new tab and never calls `navigator.credentials`. **Deny** is a plain call to the service.
- **Pilot sign-in (local only):** `HRDOCS_PILOT_SIGNIN=true` with a loopback `ORCA_API_URL` (the pilot
  Backend API) under `next dev` adds a sign-in form for synthetic `@hrpilot.test` people, no Google.
  Gate and tests: `src/lib/pilotSignInGate.ts`. `next.config.ts` fails a production build or start with
  the flag set.
- **Cookies:** in production ORCA Admin (`admin.orcarehab.com`) and the service (`hrdocs.orcarehab.com`)
  are same-site, so the service's `SameSite=Lax` cookie rides on `credentials: "include"` in every browser;
  nothing relies on third-party cookies. Local development from `localhost` is cross-site and only works
  while the pilot service sends `SameSite=None`.
- It shows a clear VPN-off state, a signed-out state (sign-in goes through `GET /hr-requests/handoff`,
  which gets a one-time code from the ORCA API on the server), a not-HR state, and an enrol-first state.

## UI rules

- **No overall completion percentage without coverage.** The summary shows Expected, Completed, Outstanding and **Status coverage**.
- **Completion** = completed ÷ classified (notes with a known status). **Status coverage** = classified ÷ expected. They always appear next to each other. A caution dot marks completion rates where coverage is below 90%, and the tooltip says what the rate is based on.
- **Unknown status is not outstanding.** The detail page lists them separately and explains the difference.
- A `null` rate is shown as `—`, never `0%`.
- **Needs attention** lists a provider when it meets any explicit criterion: top 5 by outstanding notes, an outstanding batch 30+ days old, status coverage below 90%, or source data that needs review. The reasons are printed, the backend order is kept, and the criteria are listed under the section. Thresholds live in `src/lib/attention.ts`.
- **Parser diagnostics stay out of the admin UI.** Providers with `dataStatus: "incomplete"` or flagged rows get a subtle "Some source data needs review". Details belong in a future data-quality view.
- **Scribes are descriptive, not evaluative.** They're listed alphabetically, with no targets, rankings or completion. Notes uploaded sits beside notes produced and is never compared with it. The reporting period (V1 starts Aug 1, 2026) is always stated.
- No charts yet. Neutral surfaces, one accent, one caution color, light and dark themes (`globals.css` tokens).

## Schedule (Operations)

The provider schedule lives in the ORCA API (`schedule_assignments`, `/v1/schedule`); this app manages it and the employee portal shows each provider their own ("My Schedule"). There is one copy of the data.

- **Board.** A week (Monday–Sunday) of entries. **Providers** view: a row per provider, a column per day. **Facilities** view: the same entries by facility, with admin/clinic/PTO/off entries in a "Not at a facility" row. Rows show who has entries that week; **Show all** adds every current provider (physician, NP/PA), or every facility that is active or whose operational status isn't recorded yet (inactive and prospective ones stay selectable in the editor). Search, provider and facility filters narrow either view.
- **Entries.** Click a chip to edit or delete it; click empty space in a cell to add one for that row and day; **+ Add entry** for anything else. Types: facility, coverage (optionally naming who is covered), admin, clinic, PTO, off. Times: AM, PM, all day, or custom hours. Notes are operational only, never patient information.
- **Clashes** are decided by the API (ORCA_Backend_API `src/schedule/rules.ts`). Conflicts can't be saved and are explained in the editor; warnings (all-day overlap, inactive facility or provider, facility outside the provider's standing assignments) show first and save with **Save anyway**.
- **Copy previous week** fills only the provider-days that are empty this week; nothing is overwritten.
- **Data.** `GET /api/schedule/board` makes three ORCA API reads in parallel (the week's entries, `/v1/org/staff`, `/v1/org/facilities`) and returns one response, so names and facilities always come from the canonical organization records. The ORCA API lets this app read `/v1/org` (GET only) and manage `/v1/schedule` with ADMIN (`schedule.read_all`, `schedule.write`).
- **Tests:** `src/lib/schedule/schedule.test.ts` (weeks, labels, and that both views draw the same entries).

## Employees and Facilities

- **Position and Access are separate.** Position is someone's job (the staff record's category). Access is the roles on their sign-in account, which decide what they can see in ORCA apps. Admins set Access, and can turn an account off, on the employee's profile. There's no separate People & Roles page any more: `/people` redirects to **Employees → Accounts without a record**. That admin-only view lists sign-in accounts that aren't linked to any employee. There an admin can create the employee record (prefilled; saving it links the account and keeps its roles), edit the account's roles, or turn the account off.
- **Facility assignments** show on both sides: an employee's facilities on their profile, and a facility's assigned staff on its page. Anyone allowed to write a type gets **+ Assign** and **End** for it, matching the ORCA API: rounding provider and liaison are HIM or Admin; scribe coverage, credentialed and other are HR or Admin (`assignmentTypesFor` in `lib/access.ts`). Ending an assignment keeps it as history. Assignments imported from a master spreadsheet can't be ended here; the API says so.

## QuickBooks Time as the schedule of record

When the ORCA API runs with `SCHEDULE_SOURCE=quickbooks_time`, the Schedule page mirrors
QuickBooks Time, and stays editable: adding, editing, moving, deleting and copying a week save
straight to QuickBooks Time (new events are drafts unless **Publish to providers now** is ticked in
the editor; **Publish N drafts** publishes the week's). Changes made in QuickBooks Time come in with
**Update from QuickBooks Time** (this week and the four after; the API also pulls nightly). Entries
still a draft are tagged Draft, and a line says providers see the published events only. If
QuickBooks Time refuses a save (or a provider or facility isn't linked yet), nothing is saved.
The Update dialog says what changed and lists QuickBooks Time users or jobcodes ORCA can't place,
with a searchable picker (best guess preselected) to link each; Update again brings their events in.
Applying an ORCA AI import adds the entries to QuickBooks Time as drafts. (`components/schedule/PullDialog.tsx`,
`/api/quickbooks-time/status`, `/api/quickbooks-time/pull`.) Otherwise the page works as below.

## Send to QuickBooks Time

The schedule board's **Send to QuickBooks Time** button (admins) opens a dialog for the week on
screen. The first time (or if QuickBooks Time ever stops accepting the connection) it offers
**Connect QuickBooks Time**: the admin approves access on QuickBooks Time's own page and is sent
back to `/api/quickbooks-time/callback`, which hands the code to the ORCA API. After that the
ORCA API keeps the connection renewed by itself; this app never holds a token. It first shows a preview from the ORCA API: how many events will be added, updated and
removed, what isn't sent (PTO, Off, Admin, Clinic), and any provider or facility that still needs
matching to a QuickBooks Time user or jobcode, with ORCA's best guess preselected: **Confirm
all** links them (remembered for next time), or pick another.
**Send as drafts** then makes QuickBooks Time match the week. New events arrive as drafts, so
nobody is notified until they're published in QuickBooks Time. Refusals from QuickBooks Time
are listed, and tried again on the next send. The rules live in the ORCA API (ORCA_Backend_API
`src/quickbooksTime`); this app only shows them (`components/schedule/QuickBooksDialog.tsx`,
`lib/schedule/quickbooks.ts`, `/api/quickbooks-time/*`).

## What providers see (publishing)

The board is a working copy. Providers see a week in the employee portal only once it has been
sent with **Send to QuickBooks Time**, and they keep seeing that version until the next send.
Under the board, a line says where the week stands: "Not sent yet", "Providers see this week as
shown (sent …)", or "3 changes since the last send aren't visible to providers yet". The send
dialog counts those portal changes too, so a change QuickBooks Time doesn't get (a PTO day, say)
can still be published. (`components/schedule/PublishStatus.tsx`, `/api/schedule/publication`.)

## Facility pages

Tabs, kept in the URL (`?tab=`) so they can be linked:
- **Overview:** location (with a Google Maps link), phone, fax, email, other details and activity.
- **Contacts:** Administrator, DON, DOR, IT / EHR and others, with direct phone and extension,
  email and notes. HIM and admins add, edit and remove them. Key roles nobody is recorded for are
  offered as one-click starting points.
- **Providers:** assigned staff, with Assign and End.
- **Scheduling** (admins): who's on the schedule there, week by week, read-only.
- **Hospital logins** (ADMIN, HIM).
- **Deleting a facility** (admins only): the Edit facility screen has **Delete facility** at the
  bottom, for duplicates and mistakes. It's permanent, and the ORCA API refuses it when the
  facility has provider assignments, schedule entries or hospital logins. The page then says
  what's attached and points to Archive, which hides a facility and keeps its history.

## ORCA AI (admins)

`/ai` is a conversation about ORCA's own data: employees, facilities, the schedule, coverage
gaps, conflicts and the operations dashboard's documentation and scribe metrics. The ORCA API
answers by calling a fixed set of read-only tools (ORCA_Backend_API `src/ai`); tables appear
under each answer, and the steps it took are listed above it. The model never sees the
database, credentials or personal contact details, and it can't change anything. A pill shows
whether a language model is connected, in demo mode (a scripted planner calling the same real
tools) or off; with it off, questions are disabled but uploads still work.

**Schedule uploads.** The paperclip takes an `.xlsx` workbook, or a
picture of a schedule (PNG, JPEG or WebP: a screenshot or a photo), up to 4 MB: a calendar grid
(providers or facilities down the side, dates across), or a list with Date / Provider / Facility
columns. A picture is first transcribed into rows and columns by the vision model (cells it
couldn't read clearly, and rows that may have lost a cell, are marked Needs review); the review
page says it came from a picture. iPhone HEIC photos aren't accepted: upload a screenshot or JPEG. The ORCA API reads it, matches names to employees and facilities,
checks every proposed entry against the schedule's own rules, and saves a **draft**. Nothing is
scheduled yet. The answer links to the review page, `/ai/imports/[id]`:
- each sheet and how it was read (or why it was skipped);
- **Names to match**: each name the API couldn't place outright shows ORCA AI's best guess (and
  why: "assigned to Alpha Post Acute", "closest name"), preselected. **Confirm all** accepts every
  guess at once; any can be changed first, and names with no reasonable guess are chosen by hand.
  A choice applies to every row with that name;
- rows by status (Ready, Warnings, Needs review, Conflicts, Already scheduled, Skipped,
  Excluded, Added), each with its sheet and cell, the original text, why it has that status,
  what's already scheduled that day, and controls to change the provider or facility, accept an
  unclear cell as read, or exclude it;
- assignments **grouped by cell**: the cell's text heads the assignments read from it
  ("KW & BV (AM). SMMC (PM)" → three), with notes (patient scope, recurring instructions,
  companions) beside each;
- **conflicts compared side by side**: this assignment against the other one, labelled "Same
  cell", "In this file · S!F2" or "Already on the schedule", with **Go to** for rows in the file
  and, for places sharing a block in one cell, **Split the AM between both** (consecutive times,
  each still editable). Changing a match or a time rechecks the provider's day;
- **Apply approved changes**: adds Ready rows (and rows with warnings only if that box is
  ticked), each re-checked as it's added. Rows still needing review stay in the draft for later.
  Providers see the new entries once the week is sent to QuickBooks Time.

Files: `components/ai/` (AiWorkspace, Blocks, ImportReview), `lib/ai/` (stream parsing, import
client), `/api/ai/*` (status, streamed chat) and `/api/schedule-imports/*` (proxies).
