# HackPoints — HackIn9 Activity & Evaluation App

Mobile-first Next.js (App Router, TypeScript, Tailwind CSS) and Supabase (Postgres + Realtime) application for the Club Scientifique de l'ESI (CSE) during **HackIn9**:

- **Hack Points (HP):** Technical team scores activities (check-in, counters, podium rankings), manages presentation slot & extra-time purchases, handles audited team point transfers, applies manual adjustments/corrections, and views live standings, while each team chooses its own display name on first sign-in and views only its own live history and total.
- **Anonymous Live Presentation Evaluation:** Public (`/evaluate`) and persistent top evaluation bar allowing jurors/participants to rate the active presenting team (`1–5` + justification, supporting Arabic/French/English RTL & LTR input). Technical staff manage windows, moderate (`hidden`), export CSV/JSON, and present shuffled reviews to jurors.

> See [docs/RUNBOOK.md](docs/RUNBOOK.md) for local startup, pre-event reset SQL, unlocking locked accounts, backups, and load testing.

---

## Tech Stack

- **Framework:** Next.js App Router, React, TypeScript, Tailwind CSS
- **Database & Realtime:** Supabase Postgres + Realtime Broadcast (`@supabase/supabase-js`, `@supabase/ssr`, `pg`)
- **Security & Validation:** `zod`, `bcryptjs`, `jose` (HS256 signed `httpOnly`, `sameSite=lax` session cookies), HTTP security headers (`CSP`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`)
- **Testing:** `vitest`

---

## Project Structure

```text
config.json                      # Git-ignored event config (teams, codes, activities, offers, evaluation)
docs/
  RUNBOOK.md                     # Event operations runbook, pre-event SQL reset, unlock & E2E script
  schema.sql                     # Authoritative Supabase Postgres schema + strict RLS
  design/                        # HackIn9 / HackPoints brand guidelines and design tokens
public/brand/                    # Official HackIn9 logos and fonts
scripts/
  audit-bundle.ts                # Verifies .next/static contains no server secrets (npm run audit:bundle)
  check-db.ts                    # Verifies DB connectivity, secret-key reads, and publishable-key denial
  export-backup.ts               # Read-only JSON + UTF-8 BOM CSV export into ./backups/
  import-config.ts               # Idempotent config importer (npm run import:config)
  load-test-evaluations.ts       # Synthetic load generator (--confirm required)
  loadtest-cleanup.ts            # Deletes only [LOADTEST] synthetic evaluation rows
src/
  app/                           # App Router pages & route handlers
    api/                         # Auth, health, team history, public evaluations, tech workflows
    evaluate/                    # Standalone public anonymous evaluation page
    team/                        # Team history dashboard & first-login team setup (/team/setup)
    tech/                        # Activities, purchases, transfers, ranking, corrections, evaluations
    dev/design/                  # Dev-only UI component showcase (404 in production)
  components/
    ui/                          # Reusable themed primitives (Select, Button, Table, Modal, etc.)
    shells/                      # PublicShell, TeamShell, TechShell
    activity/                    # Shared ActivityHeader, TeamActivityTable, ConfirmationScreen, etc.
    evaluation/                  # Persistent top live evaluation bar
    access/, team/, tech/, evaluations/
  lib/
    auth/                        # Signed session cookies + per-target lockout & attempt reset service
    brand.ts                     # Single source for PRODUCT_NAME ("HackPoints")
    config/                      # Zod config schema and config.json loader
    db/                          # Server-only Postgres pool & transaction helper
    formatters.ts                # Shared team label and Algiers time formatters
    i18n.ts                      # Centralized English UI strings
    movements/                   # Transactional movement service, snapshots, cancellations, errors
    rules/                       # Pure TypeScript scoring engine + Vitest unit tests
    supabase/                    # Server admin client, browser client, Realtime Broadcast helper
    teams/                       # First-login team name validation, serialized claim/rename/reset service
    env.ts, env.public.ts        # Zod startup env validation
  styles/theme.css               # Single theme file mapping HackIn9 / HackPoints design tokens
```

---

## Setup & Commands

1. Copy `.env.example` to `.env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `DATABASE_URL`, `SESSION_SECRET`, and `COOKIE_SECURE=false` (for `http://localhost:3000`).
2. Install dependencies and run initial setup:

```bash
npm install
npx tsx --env-file=.env.local scripts/check-db.ts
npx tsx scripts/import-config.ts --dry-run
npm run import:config
```

3. Daily & pre-event scripts:

```bash
npm run dev              # Start local dev server at http://localhost:3000
npm run lint             # ESLint check
npm test                 # Vitest unit & route access security suite
npm run build            # Production Next.js build + TypeScript check
npm run audit:bundle     # Scan .next/static for accidental secret leaks
npm start                # Start production server on http://localhost:3000
npm run export:backup    # Export timestamped JSON + UTF-8 BOM CSV backup to ./backups/
npm run loadtest:cleanup # Delete only [LOADTEST]-prefixed evaluation test rows
```

---

## Security & Anonymity Notes

- **Default-Deny RLS:** Browser clients use `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` strictly for Supabase Realtime Broadcast (`hackin-live`). All reads and writes go through Next.js route handlers authenticated with `SUPABASE_SECRET_KEY`.
- **Signed Sessions & Lockout:** `POST /api/auth/login` verifies `bcryptjs` hashes against `teams.code_hash` or `technical_access.code_hash`, enforces config-driven per-target lockout (`failed_attempts`, `locked_until`), returns identical generic `401` errors for unknown teams and invalid codes, and issues an HS256 signed `httpOnly`, `sameSite=lax` cookie controlled by `COOKIE_SECURE`.
- **Anonymous Evaluations:** `POST /api/evaluations` requires no session, reads no cookies or headers, logs no request payloads, verifies `presentations.status = 'current' AND window_open = true`, and stores only `{ team_number, score, justification, created_at }` (pinned to presentation `opened_at`). Duplicate submissions per device are discouraged client-side via `localStorage` (`hackpoints_eval_sent_<team>`).

---

## Presentation Offers & Granted Time

- All offer prices and base presentation durations come from `config.json` and are synced idempotently into Supabase via `npm run import:config` without modifying existing movements or assignments:
  - **Presentation Slot:** `25 HP`
  - **Extra Presentation Time (total tier cost):** `+30 s = 12 HP`, `+1 min = 17 HP`, `+1 min 30 s = 20 HP`, `+2 min = 25 HP` (upgrades charge only the difference between the previous paid tier and the target tier).
- Evaluation control (`/tech/evaluations`), the order wheel (`/tech/evaluations/wheel`), and `/team` display granted presentation durations from the shared `formatGrantedTime` helper (`10 min`, `10 min + 30 s (10 min 30 s)`, `10 min + 1 min (11 min)`, `10 min + 1 min 30 s (11 min 30 s)`, `10 min + 2 min (12 min)`) and refresh live via Realtime on purchases, upgrades, cancellations, and corrections.
