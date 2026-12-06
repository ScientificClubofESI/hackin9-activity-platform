# HackPoints (HackIn9) — Mandatory Design System Rules

Source of truth for all frontend work. Visual direction matches the HackIn9 landing reference (deep navy `#02153B`, bright cyan `#1FFAEE`, crisp white `#FFFFFF`, Satoshi Variable, top-left logo) adapted for a sober, high-contrast operational tool.

## 1. Workflow
1. Read `.agents/rules/design-system.md`, `docs/design/brand-guidelines.md`, and `docs/design/design-tokens.md`.
2. Reuse components from `src/components/ui` and tokens from `src/styles/theme.css`.
3. Never write hex colors, font families, or arbitrary spacing/radii inside components or pages.
4. Never use the native `<select>`. Always use `src/components/ui/Select`.
5. If a UI component is missing, add it to `src/components/ui` and showcase every state on `/dev/design`.

## 2. Color Tokens (Defined Only in `src/styles/theme.css`)
- **Canvas & Surfaces:** `--color-background` (`#02153B` page background), `--color-surface-dark` (`#071D49` cards/bars/tables), `--color-surface-hover` (`rgba(255, 255, 255, 0.06)` row/item hover).
- **Accents:** `--color-brand-cyan` (`#1FFAEE` primary CTA, key numbers, active tabs/nav, focus rings), `--color-brand-blue` (`#2568FF` secondary highlight/badge).
- **Text:** `--color-text-primary` (`#FFFFFF`), `--color-text-muted` (`#B8C7DD`), `--color-text-dark` (`#02153B` on cyan buttons), `--color-disabled` (`#718096`).
- **Borders:** `--color-border-dark` (`rgba(255, 255, 255, 0.14)`), `--color-border-strong` (`rgba(255, 255, 255, 0.28)`).
- **Semantic Feedback:** `--color-success` (`#1FFAEE`), `--color-warning` (`#F59E0B`), `--color-danger` (`#DC2626`) with matching tinted surfaces. Never rely on color alone—pair with text and `lucide-react` icons.

## 3. Typography Scale (Satoshi Variable Only)
- Font family: `--font-brand` (`Satoshi-Variable.woff2`), weights `400` (regular) and `700` (bold).
- Scale: `xs` (`12px` captions/table headers), `sm` (`14px` body/labels/inputs), `base` (`16px` primary copy), `lg` (`18px` card titles), `xl` (`20px` section titles), `2xl` (`24px` page headings/totals), `big-screen` (`clamp(2.25rem, 4.5vw, 3.75rem)` stage ranking).
- Use `tabular-nums` on scores, ranks, counters, and timestamps.

## 4. Spacing & Radii
- Spacing tokens: `--space-1` (`4px`) to `--space-9` (`96px`).
- Radii: `--radius-sm` (`6px` badges/tags), `--radius-control` (`10px` inputs/counters/table containers), `--radius-md` (`12px` alerts/tabs), `--radius-lg` (`20px` cards/modals), `--radius-pill` (`9999px` pill buttons).

## 5. Interactive States
- **Hover:** Solid brightness step on filled buttons; `--color-surface-hover` on secondary buttons, tabs, and expandable table rows.
- **Focus:** `2px solid var(--color-focus)` (`#1FFAEE`) with `2px` offset (`focus-visible`).
- **Loading:** The thin top progress bar (`TopProgressBar` / `NavigationProgress`, driven by navigations and `apiFetch` requests) is the single loading indicator across the app for both page transitions and user actions. Never render spinners inside buttons: keep buttons disabled (`loading` prop) during their request to prevent double-submits, without label text changes or duplicate loaders. `Spinner` is reserved exclusively for initial full-page / empty panel loads (`loading.tsx`).
- **Disabled:** `opacity: 0.5`, `cursor: not-allowed`, no hover shift.
- **Error / Success:** Highlight border (`--color-danger` / `--color-success`), `role="alert"` inline message, and `Alert` banner with its built-in icon (never nest a duplicate icon inside `<Alert>`).
- **Activity Live Scoring & Ceiling Indicators:** Every activity screen displays a neutral `Live` indicator + progress counter in `ActivityHeader` (never an `"Open"`/`"Finished"` lock status; activities stay open all event), an `info` banner explaining that points are added to the team total as soon as a change is saved, and updates activity `Points` and `Team total` columns live. Activity tables use `ActivityPointsCell` (`src/components/activity/ActivityPointsCell.tsx`) to show `"X HP (capped, computed Y)"` with a `warning` badge `"Ceiling N reached"` when `scoring.team_earned_ceiling` caps a score, plus the neutral banner note `"A team cannot earn more than N HP from activities."` In `CounterTable` (Secret Card), desktop shows the 5-column table (`Team | Target team | Correct digits | Points | Total HP`) and `< md` stacks `Target team` (`Select`) and `Correct digits` (`Counter`) vertically alongside clickable target breakdown chips.

## 6. Forms, Tables & Layout Rules
- **Mobile-first & Touch Targets:** Minimum `44px` (`min-h-11`) height on all buttons, inputs, selects, switches, and counter +/- controls. Zero horizontal overflow.
- **Hierarchy:** Short labels, one primary action per screen, no hero sections or marketing copy. On the access page (`/`), keep only the centered logo bar and the sign-in form card (centered horizontally and vertically), with `Sign in` as the single primary focus. Similarly, `/team/setup` uses `PublicShell`, an auto-focused `dir="auto"` `Input` with right-aligned `labelAddon` Unicode counter, a `"Continue"` -> `ConfirmDialog` (`"Edit"` / `"Confirm"`), and a quiet `LogoutButton`; `/tech/teams/[number]` adds **Rename team** (`Modal`) and **Reset name** (`ConfirmDialog`) buttons alongside **Reset login attempts**.
- **Forms:** Bold label above control, clear hint/error below, `dir="auto"` on free-text inputs supporting RTL languages (e.g. Arabic).
- **Tables:** Solid `--color-surface-dark` frame, uppercase `xs` muted header, `1px` `--color-border-dark` dividers, expandable row details via accessible `aria-expanded` trigger.
- **Shells & Logos:** Place `TextualLogo.svg` centered in `PublicShell` (`/`) using the same centered container axis (`mx-auto w-full max-w-md px-[var(--space-4)] justify-center`) as the sign-in card (only the logo, vertical padding, thin bottom border; no product/event text or empty side slots). On the public `/evaluate` page bar (`EvaluateTopBar`), use a centered 3-column grid (`grid-cols-[1fr_auto_1fr]`, matching `max-w-3xl` + `--space-4` horizontal padding): secondary `Back` button left (first focusable; arrow-only with `aria-label="Back"` below `sm`), unmodified `TextualLogo.svg` centered on the true horizontal axis, and compact `LiveConnectionBadge` right (dot-only with `sr-only` text below `sm`), with no product or event text. Place `TextualLogo.svg` top-left in `TeamShell` (`/team`) and `TechShell` (`/tech/activities`) as a home link (`aria-label="HackPoints home"`) paired with a quiet `muted` role badge (`min-h-11`), without product or event text (`MainLogo.svg` on Big Screen ranking).
- **Top Bar Spacing & Mobile Menu:** Organize `TeamShell` into 3 balanced zones (left = logo link + quiet role badge, middle = `EvaluationBar`, right = `ghost` `Log out`) and `TechShell` into 2 balanced groups (left = logo link + quiet role badge, right = muted `Organizer` label + fixed-width `Select` and `ghost` `Log out`) using `--space-3` to `--space-6` gaps and uniform `min-h-11` control height (no desktop wrap). Below `md`, collapse secondary header controls (`Badge`, `Organizer`, `Log out`) into `HeaderMenu` (keyboard-accessible, closes on outside click and `Escape`) with zero overflow from `360px` up, keeping the logo link (plus `EvaluationBar` in `TeamShell`) visible and displaying the active organizer name on `TechShell`'s mobile trigger (`HeaderMenu`) so organizers never act under the wrong name. Keep the tech nav row scrollable inside its own `.scrollbar-thin` container.
- **Evaluation Navigation:** The tech shell reaches evaluation via the `Evaluations` nav tab, whose sub-tabs (`Presentation Control`, `Evaluate` at `/tech/evaluations/rate`, `Received Evaluations`, `Juror Mode`) include the shared anonymous `EvaluationForm` plus a secondary **Rate this team** shortcut button on Presentation Control's **Now presenting** card; the top-bar `Evaluation` button (`EvaluationBar`) exists only for team and public pages (`/evaluate`). Inside `TechShell`, the `Evaluations` nav tab shows a small static accent dot and `"Open: Team X"` when an evaluation window is active (`GET /api/evaluations/current` + Realtime `"evaluation_window_updated"` + 10s fallback, no animation) and plain `"Evaluations"` when closed.

## 7. Scrollbars
- **Tokens Only:** All scrollbar colors, sizes, radii, and insets live exclusively in `src/styles/theme.css` (`--scrollbar-track`, `--scrollbar-thumb`, `--scrollbar-thumb-hover`, `--scrollbar-thumb-active`, `--scrollbar-radius`, `--scrollbar-size`, `--scrollbar-size-thin`, `--scrollbar-inset`, `--scrollbar-inset-thin`), with `color-scheme: dark` and `scrollbar-gutter: stable` on the page scroll container. Normal thumb contrast against the track must remain at least `3:1`.
- **Shared Classes Only:** Use `.scrollbar-default` for page-level and full-screen scrollers (`10px` on desktop) and `.scrollbar-thin` for inner panels (`Select` option lists, `Textarea`, `Table` horizontal overflow, `Modal` content, and narrow horizontal nav strips; `6px` on desktop). Custom width rules are scoped to `@media (hover: hover) and (pointer: fine)` so touch devices keep native dark overlay scrollbars.
- **Accessibility:** Never hide scrollbars (`scrollbar-width: none`, `display: none` on `::-webkit-scrollbar`, or hidden overflow used to mask scrollable content). Keep scrollbars visible and keyboard-usable.
- **No Ad-Hoc Scrollbar CSS:** Never write `scrollbar-*` or `::-webkit-scrollbar*` rules or hex colors outside `src/styles/theme.css`.

## 8. Forbidden (with Explicit Order Wheel Stage Exception)
- Gradients on buttons, cards, or backgrounds.
- Glow effects, heavy shadows, or glassmorphism (`backdrop-blur`).
- **Scope-Limited Stage Exception (`/tech/evaluations/wheel` only):** The live presentation order wheel screen (`src/components/evaluations/WheelView.tsx`) is a projected stage showpiece and has a narrow documented exception to use theme-token radial spotlight/burst classes (`.wheel-stage-spotlight`, `.wheel-popup-backdrop`, `.wheel-popup-burst`), a subtle token glow behind the wheel and reveal popup (`.wheel-stage-glow`, `.wheel-popup-card`), smooth `requestAnimationFrame` wheel spin + pointer flick, staggered letter-by-letter team name reveal inside the `role="dialog"` name-only `WinnerPopup`, and a temporary brand-token canvas confetti burst (all disabled cleanly under `prefers-reduced-motion`). In full-screen mode (`Fullscreen` or `?screen=1`), show ONLY the wheel (`min(88vh, 88vw)`, team-name-only labels), discreet bottom floating controls (`Spin` or `Reveal last team` when 1 candidate remains, mute, `Exit`) that fade after 3 seconds of idle and reappear on pointer/key input, the name-only winner popup (dismissible after 4s or on click/Space/Enter/Escape), and a minimal centered `"Draw complete"` + `Exit` state on finish. No other route or component may use gradients, glow, or superfluous motion.
- Decorative illustrations or emojis used as UI icons (use `lucide-react` only).
- Hardcoded hex colors, ad-hoc fonts, or one-off styled elements outside `src/components/ui`.
- Hiding scrollbars or writing scrollbar CSS outside `src/styles/theme.css`.
