# HackPoints — HackIn9 Activity & Evaluation App

Mobile-first Next.js (App Router, TypeScript, Tailwind CSS) and Supabase (Postgres + Realtime) application for the Club Scientifique de l'ESI (CSE) during **HackIn9**:

- **Hack Points (HP):** Technical team awards, deducts, and tracks team points per activity, while each team views only its own history and live total.
- **Anonymous Live Presentation Evaluation:** Persistent evaluation bar across authenticated pages allowing anyone to rate the currently presenting team (`1–5` + justification, supporting multi-language and RTL input such as Arabic). Only the technical team can read and moderate (`hidden` flag) submitted evaluations.

---

## Tech Stack

- **Framework:** Next.js App Router, React, TypeScript, Tailwind CSS
- **Database & Realtime:** Supabase Postgres + Realtime Broadcast (`@supabase/supabase-js`, `@supabase/ssr`, `pg`)
- **Security & Validation:** `zod`, `bcryptjs`, `jose` (HS256 signed `httpOnly` session cookies)
- **Testing:** `vitest`

---

## Project Structure

```text
config.json                      # Git-ignored event config (teams, codes, activities, offers, evaluation)
docs/design/                     # HackIn9 / HackPoints brand guidelines and design tokens
public/brand/                    # Official HackIn9 logos and Satoshi Variable font
scripts/
  check-db.ts                    # Verifies DB connectivity, secret-key reads, and publishable-key denial
  import-config.ts               # Idempotent config importer (npm run import:config)
src/
  app/                           # App Router pages & route handlers
    api/                         # Auth, team history, tech ranking/activities/movements, evaluations
    team/                        # Team history dashboard
    tech/                        # Ranking, activities hub, Find the Word, corrections, TODO stubs
    dev/design/                  # Dev-only UI component showcase
  components/
    ui/                          # Reusable themed primitives (Select, Button, Table, Modal, etc.)
    shells/                      # PublicShell, TeamShell, TechShell
    activity/                    # Shared ActivityHeader, TeamActivityTable, ConfirmationScreen
    evaluation/                  # Persistent top live evaluation bar
    access/, team/, tech/
  lib/
    auth/                        # Signed session cookie helpers
    brand.ts                     # Single source for PRODUCT_NAME ("HackPoints")
    config/                      # Zod config schema and config.json loader
    db/                          # Server-only Postgres pool & transaction helper
    formatters.ts                # Shared team label formatting ("1 · Team Alpha")
    i18n.ts                      # Centralized English UI strings
    movements/                   # Transactional movement service, snapshots, error mapping
    rules/                       # Pure TypeScript scoring engine + Vitest unit tests
    supabase/                    # Server admin client, browser client, Realtime Broadcast helper
    env.ts, env.public.ts        # Zod startup env validation
  styles/theme.css               # Single theme file mapping HackIn9 / HackPoints design tokens
```

---

## Setup Guide

### 1. Install Dependencies

```bash
npm install
```

### 2. Create a Supabase Project & Find Your Keys

1. Create a project in the [Supabase Dashboard](https://supabase.com/dashboard) and run `docs/schema.sql` in the SQL Editor so all tables, views, constraints, triggers, and RLS policies are present.
2. Locate each variable in your Supabase dashboard:
   - **`NEXT_PUBLIC_SUPABASE_URL`**: **Project Settings → Data API** (or **General**) → *Project URL*.
   - **`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`**: **Project Settings → API Keys** → *Publishable key* (`sb_publishable_...`). Used in the browser strictly for Realtime Broadcast subscriptions.
   - **`SUPABASE_SECRET_KEY`**: **Project Settings → API Keys** → *Secret keys* (`sb_secret_...`). Server-only; **never** prefix with `NEXT_PUBLIC_`.
   - **`DATABASE_URL`**: Click **Connect** at the top of the Supabase dashboard → **Connection string (URI)** and replace the password placeholder with your database password.
   - **`SESSION_SECRET`**: Generate a random 32+ byte secret locally:
     ```bash
     node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
     ```

### 3. Configure `.env.local`

Copy `.env.example` to `.env.local` (both `.env.local` and `config.json` are git-ignored) and fill in the 5 values:

```bash
cp .env.example .env.local
```

The server validates all required environment variables via Zod on startup (`src/instrumentation.ts` + `src/lib/env.ts`) and exits immediately with a clear error if anything is missing or invalid.

### 4. Verify Database Connectivity & RLS

```bash
npx tsx --env-file=.env.local scripts/check-db.ts
```

Confirm that the secret key reads all 15 objects, the publishable key is denied (`permission denied for table teams`), and `DATABASE_URL` connects cleanly.

### 5. Import `config.json`

Validate `/config.json`, hash all 4-digit codes with `bcryptjs`, compute activity bounds from `params`, and upsert configuration tables without touching runtime history (`point_movements`, `evaluations`, `checkin_validations`, `activity_team_state`) or resetting lockout/presentation states:

```bash
# Preview changes inside a rolled-back transaction
npx tsx scripts/import-config.ts --dry-run

# Apply import
npm run import:config
```

### 6. Run Tests, Build & Dev Server

```bash
npm test       # Vitest unit tests (rule engine, movements, config schema, env, session)
npm run build  # Production build + TypeScript check
npm run dev    # Start local Next.js server on http://localhost:3000
```

---

## Security & Architecture Notes

- **Default-Deny RLS:** Browser clients use `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` strictly for Supabase Realtime Broadcast (`hackin-live`). All reads and writes go through Next.js route handlers authenticated with `SUPABASE_SECRET_KEY`.
- **Signed Sessions:** `POST /api/auth/login` verifies `bcryptjs` hashes against `teams.code_hash` or `technical_access.code_hash`, enforces lockout (`failed_attempts`, `locked_until`), and issues an HS256 signed `httpOnly`, `sameSite=lax` cookie containing `{ role, teamNumber }`.
- **Anonymous Evaluations:** `POST /api/evaluations` requires no session, verifies `presentations.status = 'current' AND window_open = true`, and stores only `{ team_number, score, justification }`—never IP, user-agent, device ID, or session data. Duplicate submissions per device are discouraged client-side via `localStorage` when enabled in `config.json`.
