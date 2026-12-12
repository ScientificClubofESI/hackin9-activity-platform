# HackPoints — HackIn9 Operations Runbook

> **Scope:** HackPoints runs locally on your PC at `http://localhost:3000` (`COOKIE_SECURE=false`). While Next.js serves locally without LAN exposure, **an active internet connection is required** for all Supabase Postgres queries and Supabase Realtime Broadcast events.

---

## 1. Starting the App Locally

### Development Mode
```bash
npm run dev
```
Open `http://localhost:3000`.

### Production Mode (Recommended for Event Day)
```bash
npm run build
npm run audit:bundle
npm start
```
Ensure `.env.local` keeps `COOKIE_SECURE=false` for plain HTTP on `http://localhost:3000` (if `COOKIE_SECURE=true` is set on plain HTTP, browsers will drop the session cookie).

---

## 2. Pre-Event Checklist

1. **Verify `.env.local` and `config.json`:** Both exist at the repository root and remain untracked by Git. Confirm `COOKIE_SECURE=false` for localhost.
2. **Verify database & RLS:**
   ```bash
   npx tsx --env-file=.env.local scripts/check-db.ts
   ```
3. **Sync `config.json` to Supabase:**
   If scaling an existing 8-team database to 11 teams, run [docs/sql/teams-11.sql](docs/sql/teams-11.sql) manually in the Supabase SQL Editor first (keeps Teams 1..8 and all HP untouched while adding Teams 9..11 and Slots 9..11), then run `import:config` to hash the 4-digit codes for Teams 9..11 (`teamCount: 11` in `config.json` is the single configured source of truth).
   ```bash
   npx tsx scripts/import-config.ts --dry-run
   npm run import:config
   npm run check:prices
   ```
   After every config change, run `npm run import:config` followed by `npm run check:prices` (read-only verification that compares `config.json` side by side against Postgres `settings` and `extra_time_tiers`, exiting non-zero on any mismatch), then restart the server.
4. **Verify build & bundle security:**
   ```bash
   npm test
   npm run build
   npm run audit:bundle
   ```
5. **Check live server health:**
   ```bash
   curl http://localhost:3000/api/health
   # Expected: {"ok":true}
   ```
6. **Confirm organizer attribution:** Log in as Technical Team, select your name in the top-bar **Organizer** dropdown, and verify every activity, purchase, transfer, and evaluation page loads cleanly.

---

## 3. Resetting Test Data Before the Real Event

> **WARNING — DESTRUCTIVE OPERATION**
> Never run the SQL below during a live event! Always take a backup first (`npm run export:backup`).
> This resets **all runtime scores, check-ins, slots, presentations, lockouts, and evaluations** while preserving imported teams, members, organizers, access code hashes, activity configs, and extra time tiers.

Run inside the **Supabase SQL Editor**:

```sql
BEGIN;

DELETE FROM evaluations;
DELETE FROM checkin_validations;
DELETE FROM activity_team_state;
DELETE FROM point_movements;
DELETE FROM activities WHERE id LIKE 'custom\_%';
DELETE FROM settings WHERE key = 'slot_draw_log';

UPDATE activities
  SET status = 'open',
      finished_at = NULL;

UPDATE slots
  SET team_number = NULL,
      origin = NULL,
      assigned_at = NULL;

UPDATE presentations
  SET status = 'upcoming',
      window_open = false,
      extra_seconds = 0,
      extra_time_paid = 0,
      opened_at = NULL,
      closed_at = NULL;

UPDATE teams
  SET name = 'Team ' || number,
      failed_attempts = 0,
      locked_until = NULL;

UPDATE technical_access
  SET failed_attempts = 0,
      locked_until = NULL
  WHERE id = 1;

INSERT INTO settings (key, value) VALUES
  ('slot_purchases_status', '"open"'::jsonb),
  ('time_purchases_status', '"open"'::jsonb),
  ('slot_draw_done',        'false'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

COMMIT;
```

### Order Flow & Resetting Only a Wrong Wheel Draw

1. Teams may buy fixed positions on `/tech/purchases` (`origin = 'purchase'`).
2. Before presenting, click **Close slot purchases** on `/tech/purchases` (or from `/tech/evaluations/wheel`).
3. Open `/tech/evaluations/wheel` (**Go to the wheel** or **Open the wheel**) and spin once per remaining team while 2 or more teams remain (`origin = 'draw'`, logged to `settings` key `slot_draw_log`). When only 1 team and 1 free slot remain (either after prior spins or at the start if all other teams purchased positions), click **Reveal last team** (or press `Space`/`Enter`): the wheel does not rotate and no random draw runs—the final team is assigned directly to the last slot (`last_remaining: true` in `slot_draw_log`, `slot_draw_done = true`).
   - Click **Fullscreen** (or navigate directly to `/tech/evaluations/wheel?screen=1`) to project the full-screen wheel (`~90%` viewport minor axis) with no order list, titles, or chrome.
   - In full-screen mode, the bottom floating controls (**Spin** / **Reveal last team**, mute toggle, **Exit**) fade out after 3 seconds without mouse/pointer movement or key press and reappear as soon as you move the mouse or press a key.
   - Each draw stops on the winner (and **Reveal last team** opens immediately with no spin) and shows a name-only popup for ~4 seconds (dismissible early with a click, `Space`, `Enter`, or `Escape`), then collapses the team off the wheel; after the final reveal in full-screen mode, only `"Draw complete"` and **Exit** remain.
4. Back on `/tech/evaluations`, use **Start next presentation** (or **Start presentation** per team in the table) to start each team—starting a presentation opens the evaluation window automatically, and **Finish presentation** closes it automatically (in-flight submissions within `evaluation.close_grace_seconds`, default `10` seconds, are still accepted; `0` disables the grace period). If started by mistake with zero evaluations received, click **Cancel start**; finished teams can be reopened with **Reopen**.

If you need to undo wrong wheel-drawn slots while keeping `'purchase'` slots intact, run in the **Supabase SQL Editor**:

```sql
BEGIN;

UPDATE slots
  SET team_number = NULL,
      origin = NULL,
      assigned_at = NULL
  WHERE origin = 'draw';

DELETE FROM settings WHERE key = 'slot_draw_log';

INSERT INTO settings (key, value)
  VALUES ('slot_draw_done', 'false'::jsonb)
  ON CONFLICT (key) DO UPDATE SET value = 'false'::jsonb;

COMMIT;
```

---

## 4. Unlocking Locked Accounts

Failed login limits (`max_failed_attempts` and `lockout_minutes`) are configured in `config.json`.

- **Unlock a Team:**
  1. Sign in as Technical Team.
  2. Open `/tech/ranking` and click the locked team (or navigate directly to `/tech/teams/<number>`).
  3. Click **Reset login attempts** (`POST /api/tech/teams/<number>/reset-attempts`).

- **Unlock the Technical Team (`technical_access`):**
  Run in the **Supabase SQL Editor**:
  ```sql
  UPDATE technical_access
    SET failed_attempts = 0,
        locked_until = NULL
    WHERE id = 1;
  ```

---

## 5. Backups (`export:backup`)

Export a complete read-only snapshot (`team_totals`, `point_movements`, `checkin_validations`, `activity_team_state`, `slots`, `presentations`, and `evaluations`):

```bash
npm run export:backup
```

- Output is saved under `./backups/<timestamp>/` as a full JSON file plus UTF-8 BOM CSV files (Excel/Arabic compatible).
- `./backups/` is git-ignored.
- Exported evaluations contain only `team_number, score, justification, hidden` — **no IDs and no timestamps** to preserve strict anonymity.

---

## 5b. Exporting & Verifying Access Codes (`export:codes`)

Access codes are stored hashed (`bcrypt`) in Supabase (`teams.code_hash` and `technical_access.code_hash`). Clear-text codes live **only** in the git-ignored local `config.json` file.

### Exporting & Verifying
Run the export script with an explicit `--confirm` flag (the script refuses to run without `--confirm` or if the target path or filenames are not ignored by Git):

```bash
npm run export:codes -- --confirm
# Windows PowerShell 5.1:
npm run export:codes "--" --confirm
```

- Reads codes strictly from local `config.json` and fetches `teams` + `technical_access` hashes read-only via `SUPABASE_SECRET_KEY`.
- Compares every team code and the technical team code against its database `bcrypt` hash and writes outputs to `./backups/codes-<timestamp>/`:
  - `access-codes.csv`: UTF-8 with BOM (opens cleanly in Excel with Arabic team names preserved), listing `team_number`, `team_name`, `access_code`, `status` (`verified`, `MISMATCH`, or `missing in database`), plus a final `TECH` row.
  - `access-cards.html`: Printable A4 portrait sheet (8 team cards per page for cutting, plus a separate **ORGANIZERS ONLY** card for the Technical Team), stamped with generation date and `"Confidential. Print, hand out, then destroy."`
- The terminal displays **counts and mismatched team numbers only** — never clear-text codes.

### Handling a `MISMATCH`
If any team or the Technical Team reports `MISMATCH` (or `missing in database`):
1. Fix the intended clear-text code in local `config.json` (or `.env.local` if rotating `TECHNICAL_TEAM_PASSWORD`).
2. Re-run config import to re-hash changed codes safely without modifying any existing points, movements, teams, members, or evaluations:
   ```bash
   npm run import:config
   ```
3. Re-run `npm run export:codes -- --confirm` and verify all rows report `verified`.

### Distribution, Technical Code Storage & Post-Event Cleanup
- **Participant distribution:** Print `access-cards.html` in A4 portrait, cut along dashed borders, and hand each card directly to verified team members (never display `access-codes.csv` on shared screens or public channels). Keep the separate **ORGANIZERS ONLY** Technical Team page strictly withheld from participants.
- **Technical code storage:** Store the Technical Team access card inside the organizers-only password manager / sealed organizer folder; do not paste passwords into chats or docs.
- **Post-event deletion (mandatory):** After HackIn9 concludes, permanently delete `./backups/codes-<timestamp>/` (and any local copies of `access-codes.csv`, `access-cards.html`, and printed slips). Both `/backups/` and the filenames `access-codes.csv` and `access-cards.html` are blocked by `.gitignore` and enforced by `npm run lint` / `npm test`.

---

## 6. Evaluation Load Test & Cleanup

To test `POST /api/evaluations` throughput against your local running instance (`--confirm` is required so the script cannot run accidentally):

```bash
# 1. Start the app locally and open an evaluation window on /tech/evaluations
# 2. Run the synthetic load test (posts [LOADTEST] rows only)
npx tsx scripts/load-test-evaluations.ts --confirm --url=http://localhost:3000 --count=120 --duration=15

# 3. Clean up ONLY rows whose justification starts with [LOADTEST]
npm run loadtest:cleanup
```

---

## 7. 30-Minute End-to-End Dry Run Script (Before Event)

1. **Auth, Team Naming & Lockout (5 min):** Verify `/`, `/evaluate`, and `GET /api/health` load without auth; confirm `/team` and `/tech/ranking` redirect to `/`. Sign in with an unnamed placeholder team (e.g. `"Team 1"` from `settings.teams.default_name_template`), verify server redirect to `/team/setup`, test validation and confirmation dialog to save a team name once, confirm `/team` is now accessible and `/team/setup` redirects to `/team`. Verify **Rename team** and **Reset name** on `/tech/teams/<number>`. Trigger failed login attempts on a test team, confirm `429` lockout, then unlock via `/tech/teams/<number>` **Reset login attempts**.
2. **Check-in & Activities (8 min — Global LIVE Scoring):**
   - **Organizer selection & typed `"Other..."` names:** Pick a listed organizer from the top bar (or mobile menu), or choose **Other...** to type an ad-hoc organizer name (`2–40` Unicode characters, letters of any script, digits, spaces, and `- _ . '` only). Typed organizer names are stored in cookie/`localStorage` for that device, displayed in both desktop and mobile header triggers, passed with `organizerKind: "other"` on API writes into `entered_by`/`cancelled_by`, and **never** added to the `organizers` table.
   - **Always open, LIVE scoring:** Every activity (`on_time_checkin`, `find_the_word`, `shark_tank_pitch`, `random_object_game`, `secret_card_deduction`, and any custom activity) stays open for the entire event and writes active `point_movements` (`kind = 'activity'`) **immediately** via the shared transactional sync/movement service (`syncTeamActivityMovementInTx` / `createActivityMovements`, with `applyEarnedCeilingInTx` enforcement, `FOR UPDATE` locks, `replaces_id` chains, and no duplicate movements) as soon as an organizer saves, validates, toggles, or cancels a result. There is no "Finish/Close/Reopen activity" lock.
   - **Custom activities (Database-only, Protected from Import):** Organizers can click **Add activity** on `/tech/activities` to create **Ranking** (`rule_type: "ranking"`) or **Simple points** (`rule_type: "capped_counter"`, non-targeted: `"Done"` toggle for `max_units = 1`, counter for `2–10`) activities with live scale preview and total maximum readout. Custom activities get generated `custom_*` IDs stored only in Postgres (`activities`), appear in `/tech/activities`, team history (`"Not done"` until scored), `/tech/ranking`, `/tech/corrections`, and ceiling calculations alongside config activities, and are **never** overwritten, reordered, or deleted by `npm run import:config`. From a custom card's menu on `/tech/activities`, organizers can **Edit** name/points (affecting future entries only while preserving past movements and snapshots), **Hide**/**Unhide** (removing it from the hub and `/tech/corrections` manual-add dropdown while retaining all history), or **Delete** permanently (allowed only when zero movements, including cancelled ones, and zero state rows exist). Before a real event, run the Section 3 reset SQL (which removes `custom_*` rows *after* deleting `checkin_validations`, `activity_team_state`, and `point_movements`).
   - Walkthrough: Sign in as Technical Team, select an organizer, validate/cancel members on **On-Time Check-in** (`on_time_checkin` awards +5 HP participation and +10 HP top-N completion bonus live), save per-team scores live on **Find the Word** (`find_the_word`), toggle **Pitched** / **Place** / **Undo** live on **Shark Tank Pitch** (`shark_tank_pitch`), toggle **Present** / **Absent** or assign podium places live on **Random Object Game** (`random_object_game`), and record target-team correct digits on **Secret Card Deduction** (`secret_card_deduction`, 2 HP per digit, max 4 digits = 8 HP per target team under `cap_scope: "per_target"`, up to 40 digits / 80 HP across 10 target teams for 11 teams). Verify totals update immediately on `/tech/ranking` and `/team` (confirm team `/team` Secret Card history shows only `"N digits found"` without naming target teams, while `/tech/teams/<number>` and `/tech/corrections` show target breakdowns and any ceiling-capped vs computed values).

### Earned-Points Ceiling & Recomputing Capped Scores

- `scoring.team_earned_ceiling` in `config.json` (default `100` HP; `null` disables it) caps total active `kind = 'activity'` HP a team can earn across all activities (purchases, transfers, manual adjustments, and negative amounts do not count toward this ceiling).
- **Important:** Cancelling an activity movement (or lowering a live score) frees headroom up to the ceiling, but does **not** automatically raise points on other activities that were previously capped when headroom was tight. To recompute a previously capped activity movement after freeing headroom, simply re-save that team's value on the activity screen (or replace it via `/tech/corrections`).
3. **Purchases, Order Wheel & Transfers (6 min):** Offer prices and tier costs are read from `config.json` and synced into Postgres (`settings` / `extra_time_tiers`) by `npm run import:config` (slot price `25 HP`; extra time total costs: `+30 s = 12 HP`, `+1 min = 17 HP`, `+1 min 30 s = 20 HP`, `+2 min = 25 HP`, with upgrades paying only the difference — e.g., `+30 s` to `+1 min` costs `5 HP` and `+1 min` to `+2 min` costs `8 HP` — and cancellations reverting the granted extra time to the remaining active tier). Purchase a slot and extra time tier on `/tech/purchases`, close slot purchases, open `/tech/evaluations/wheel` (**Go to the wheel**), test **Fullscreen** (`?screen=1`), confirm bottom controls auto-hide after 3s idle and reappear on mouse/key input, verify sound toggle, spin for each remaining team until one remains, confirm the last team switches the button to **Reveal last team** and assigns directly without spinning or calling random draw (and verify the popup displays ONLY the team name and can be dismissed with click/`Space`/`Enter`/`Escape`), and verify the `"Draw complete"` final state. Verify negative point guard rejects unaffordable purchases; test a point transfer on `/tech/transfers` and confirm atomic ledger creation.
4. **Corrections & Manual Adjustments (4 min):** On `/tech/corrections`, issue a manual adjustment, correct an entry, and cancel a test entry; confirm non-cancelled totals remain consistent.
5. **Anonymous Evaluation, Presentation Control & Juror Mode (5 min):** On `/tech/evaluations`, verify the **Presentation order** table and **Now presenting** card show each team's live granted time via `formatGrantedTime` (`10 min`, `10 min + 30 s (10 min 30 s)`, `10 min + 1 min (11 min)`, `10 min + 1 min 30 s (11 min 30 s)`, `10 min + 2 min (12 min)`) and refresh immediately on purchases, upgrades, or cancellations without reloading; click **Start next presentation** (or **Start presentation**) to open evaluations automatically; submit feedback from `/evaluate` (including Arabic/French text). Also verify that technical team members can rate the active presenter from **Evaluations > Evaluate** (`/tech/evaluations/rate`, reachable directly via the **Rate this team** button on the **Now presenting** card): submissions go to `POST /api/evaluations` with `credentials: "omit"` and `{ teamNumber, score, justification }` only, so tech ratings remain 100% anonymous and indistinguishable from participant evaluations. Watch `/tech/evaluations/live` update, toggle the **Current team** follow button to track only the active presenter (or browse any team via **Filter team**), toggle `hidden`, click **Finish presentation** to close evaluations automatically, and verify `/tech/evaluations/present` shuffles visible justifications cleanly.
6. **Reset & Backup (2 min):** Run `npm run export:backup`, inspect CSV output, then run the Section 3 SQL reset before welcoming participants.

---

## 8. Before Deploying (Future Hosted / HTTPS Setup)

If moving beyond `http://localhost:3000` later:
1. Serve behind HTTPS and set `COOKIE_SECURE=true` in environment config (`next.config.ts` automatically enables `Strict-Transport-Security` and `upgrade-insecure-requests` CSP when `COOKIE_SECURE=true`, and session cookies enforce the `Secure` attribute).
2. Rotate `SESSION_SECRET` (minimum 32 random bytes) and never commit `.env.local` or `config.json`.
3. Ensure Postgres connection pooling and rate limits / WAF rules are active in front of `/api/auth/login` and `/api/evaluations`.
4. Re-run `npm run build && npm run audit:bundle` and verify `GET /api/health` returns `{"ok":true}`.
5. **Social link previews & search exclusion:** Keep `/robots.txt` (`Allow: /`) open so link-preview crawlers (Slack, WhatsApp, Discord, X/Twitter, LinkedIn, Telegram) can fetch Open Graph tags and `/opengraph-image.png` / `/twitter-image.png`. Search engine indexing stays disabled via root `<meta name="robots" content="noindex, nofollow">` and the `X-Robots-Tag: noindex, nofollow` header on HTML pages in `next.config.ts`. Set `NEXT_PUBLIC_SITE_URL` if using a custom public HTTPS domain instead of Vercel's automatic deployment URL variables.
