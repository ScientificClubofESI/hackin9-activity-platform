
# HackPoints (HackIn9) — Project Instructions

## 1. Project Context

This repository contains the **HackPoints** web application for **HackIn9**.

The project must be developed with a focus on:
- Code quality.
- Maintainability.
- Clear architecture.
- Reusability.
- Performance.
- Accessibility.
- Consistent user experience.

## 2. Documentation

Before working on a task, inspect the relevant project documentation.

The design documentation is located in:

- `docs/design/brand-guidelines.md`
- `docs/design/design-tokens.md`

The mandatory frontend design rules are located in:

- `.agents/rules/design-system.md`

These documents must be respected for all frontend work.

## 3. General Development Rules

- Inspect the existing project structure before making changes.
- Follow the project's existing framework, conventions and architecture.
- Do not introduce unnecessary dependencies.
- Do not overwrite existing work without understanding its purpose.
- Keep code modular and readable.
- Use meaningful names for files, functions, variables and components.
- Avoid duplicated logic.
- Prefer reusable solutions over one-off implementations.
- Do not create unnecessary abstractions.
- Handle loading, error, empty and success states where relevant.

## 4. Frontend Rules

- Use reusable components.
- Keep styling consistent.
- Respect the HackIn9 / HackPoints design system.
- Ensure responsive behavior.
- Use semantic and accessible HTML.
- Avoid hardcoded design values when a shared token exists.
- Keep components focused on a clear responsibility.

For all visual decisions, follow `.agents/rules/design-system.md`.

### Design

Before any UI work, read `.agents/rules/design-system.md`. Use only components from `src/components/ui` and tokens from the theme file. Never write ad-hoc colors, fonts or one-off styles. If a component is missing, add it to `src/components/ui` and to `/dev/design`.

## 5. Backend and Data Rules

- Follow the existing backend architecture and API contracts.
- Validate data on the appropriate side.
- Handle API errors explicitly.
- Never expose secrets, private keys or credentials in frontend code.
- Use environment variables for configuration.
- Do not invent API endpoints or data structures when they have not been defined.

## 6. Collaboration Rules

- Preserve existing team members' work.
- Avoid modifying unrelated files.
- Explain important architectural changes.
- Keep changes focused on the requested task.
- Do not claim that a feature is complete if it has not been implemented and verified.

## 7. Before Completing a Task

- Review the modified files.
- Check for obvious errors.
- Run the relevant project checks when available.
- Report what was changed.
- Mention anything that remains incomplete.

## 8. Project-Specific Rules (HackPoints / HackIn9)

### Naming
- Product name: `HackPoints` (single source: `src/lib/brand.ts`). Event name: `HackIn9` (single source: `config.json`). Always use these names in UI, docs, commits and comments. Never write 'HackIN 2026'.
- Whole UI in English.

### Product
- **HackPoints** web app for the **HackIn9** event (Club Scientifique de l'ESI). Part A: Hack Points (HP) awarded by the tech team, each team sees its own history. Part B: anonymous evaluation bar.
- Source of truth for requirements: `docs/CDC- Plateforme HackIN 2026.pdf` (rules) and `docs/HackIN_2026_flow_interface_activites.pdf` (flows). If they conflict, the CDC wins; flag the conflict instead of guessing.
- The whole UI is in English.

### Stack and data
- Next.js (App Router, TypeScript), Node route handlers, Supabase (Postgres).
- The database schema already exists: `docs/schema.sql`. NEVER create or run migrations; never invent tables, columns or RPC functions. If the schema must change, stop and ask me.
- There is no "edition" concept. Event data comes from `config.json` through the import function (`npm run import:config`); nothing event-specific is hardcoded.
- The browser never queries tables directly (RLS denies it). All data access goes through server route handlers using the secret key, after checking the session role.
- HP totals are always computed from active `point_movements` (view `team_totals`), never stored. Corrections cancel the old row and insert a new one in one transaction.

### Secrets
- Real values live only in `.env.local` and `config.json`; both are git-ignored. Never print, log, commit or paste secrets. `.env.example` has placeholders only.
- Codes are stored hashed (bcrypt) and checked server-side.
- Anonymous evaluations store nothing about the author (no IP, device id, session, user-agent).

### Design
- Before any UI work, read `.agents/rules/design-system.md`. Use only components from `src/components/ui` and tokens from the theme file. No ad-hoc colors, fonts or one-off styles. If a component is missing, add it to `src/components/ui` and to `/dev/design`.

### Git workflow (mandatory)
At the end of EVERY task:
1. Run `npm test` and `npm run build`; fix failures.
2. `git status`: confirm `.env.local` and `config.json` are NOT staged.
3. Commit with a clear message.
4. Push to https://github.com/ScientificClubofESI/hackin9-activity-platform.git (current branch).
5. Report the commit hash and confirm the push succeeded. Never finish a task without pushing; if the push fails, report the exact error.
<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
