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
- **Error / Success:** Highlight border (`--color-danger` / `--color-success`), `role="alert"` inline message, and `Alert` banner with icon.

## 6. Forms, Tables & Layout Rules
- **Mobile-first & Touch Targets:** Minimum `44px` (`min-h-11`) height on all buttons, inputs, selects, switches, and counter +/- controls. Zero horizontal overflow.
- **Hierarchy:** Short labels, one primary action per screen, no hero sections or marketing copy. On the access page (`/`), center a motivating yet concrete welcome block above the sign-in card: uppercase cyan eyebrow (`{event name} · PRODUCT_NAME`), bold headline (`text-xl sm:text-2xl`) using `<Highlight>` / `renderHighlightedText` (`.text-highlight` in `src/styles/theme.css`) on `**word**` tokens from `src/lib/i18n.ts`, ~52ch concrete sub-headline, and optional quiet `Badge` keyword chips (`Play`, `Earn`, `Spend`)—no illustrations, gradients, glow, or emojis, leaving the text-only `Sign in` button as the visual focus.
- **Forms:** Bold label above control, clear hint/error below, `dir="auto"` on free-text inputs supporting RTL languages (e.g. Arabic).
- **Tables:** Solid `--color-surface-dark` frame, uppercase `xs` muted header, `1px` `--color-border-dark` dividers, expandable row details via accessible `aria-expanded` trigger.
- **Shells & Logos:** Place `TextualLogo.svg` centered in `PublicShell` (`/`) using the same centered container axis (`mx-auto w-full max-w-lg px-[var(--space-4)] justify-center`) as the welcome block and card (only the logo, vertical padding, thin bottom border; no product/event text or empty side slots). Place `TextualLogo.svg` top-left in `TeamShell` (`/team`) and `TechShell` (`/tech/activities`) as a home link (`aria-label="HackPoints home"`) paired with a quiet `muted` role badge (`min-h-11`), without product or event text (`MainLogo.svg` on Big Screen ranking).
- **Top Bar Zones, Spacing & Mobile Menu:** Organize `TeamShell` and `TechShell` headers into 3 vertically centered baseline zones using `--space-3` to `--space-6` gaps and uniform `min-h-11` control height (no desktop wrap): left = logo link + quiet role badge, middle = always-clickable `EvaluationBar` (`Evaluation` / `Open: Team X`), right = muted `Organizer` label + fixed-width `Select` (tech only) and `ghost` `Log out`. Below `md`, keep the logo link and `EvaluationBar` visible with zero overflow from `360px` up, moving role badge, `Organizer`, and `Log out` into `HeaderMenu` (keyboard-accessible, closes on outside click and `Escape`) while displaying the active organizer name on the mobile trigger (`TechShell`) so organizers never act under the wrong name. Keep the tech nav row scrollable inside its own `.scrollbar-thin` container.
- **Evaluation Navigation:** Place `EvaluationBar` inside the header of every page except `/` and `/evaluate`; tech links to `/tech/evaluations` (same destination as the `Evaluations` nav tab), teams and public screens link to `/evaluate`.

## 7. Scrollbars
- **Tokens Only:** All scrollbar colors, sizes, radii, and insets live exclusively in `src/styles/theme.css` (`--scrollbar-track`, `--scrollbar-thumb`, `--scrollbar-thumb-hover`, `--scrollbar-thumb-active`, `--scrollbar-radius`, `--scrollbar-size`, `--scrollbar-size-thin`, `--scrollbar-inset`, `--scrollbar-inset-thin`), with `color-scheme: dark` and `scrollbar-gutter: stable` on the page scroll container. Normal thumb contrast against the track must remain at least `3:1`.
- **Shared Classes Only:** Use `.scrollbar-default` for page-level and full-screen scrollers (`10px` on desktop) and `.scrollbar-thin` for inner panels (`Select` option lists, `Textarea`, `Table` horizontal overflow, `Modal` content, and narrow horizontal nav strips; `6px` on desktop). Custom width rules are scoped to `@media (hover: hover) and (pointer: fine)` so touch devices keep native dark overlay scrollbars.
- **Accessibility:** Never hide scrollbars (`scrollbar-width: none`, `display: none` on `::-webkit-scrollbar`, or hidden overflow used to mask scrollable content). Keep scrollbars visible and keyboard-usable.
- **No Ad-Hoc Scrollbar CSS:** Never write `scrollbar-*` or `::-webkit-scrollbar*` rules or hex colors outside `src/styles/theme.css`.

## 8. Forbidden
- Gradients on buttons, cards, or backgrounds.
- Glow effects, heavy shadows, or glassmorphism (`backdrop-blur`).
- Decorative illustrations or emojis used as UI icons (use `lucide-react` only).
- Hardcoded hex colors, ad-hoc fonts, or one-off styled elements outside `src/components/ui`.
- Hiding scrollbars or writing scrollbar CSS outside `src/styles/theme.css`.
