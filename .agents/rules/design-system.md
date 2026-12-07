# HackPoints Design System Rules (Mandatory)

1. **Always check this document and `docs/design/design-tokens.md` before any frontend or UI change.**
2. **Use only design tokens from `src/styles/theme.css` (`var(--color-*)`, `var(--gradient-*)`, `var(--shadow-*)`, `var(--text-*)`, `var(--space-*)`, `var(--radius-*)`, `var(--layout-*)`).** Never write hardcoded hex/rgb/hsl color literals or Tailwind default palette classes (`bg-slate-*`, `bg-blue-*`, `text-gray-*`, `bg-white`, `text-white`) inside `src/app/` or `src/components/`.
3. **Use only shared UI components from `src/components/ui` (`Button`, `Card`, `Input`, `Textarea`, `Select`, `Table`, `Tabs`, `Modal`, `ConfirmDialog`, `Alert`, `Badge`, `Switch`, `Counter`, `EmptyState`, `LiveConnectionBadge`, `NavigationProgress`, `PageContainer`, `BrandLogo`, `Spinner`).** If a required visual primitive does not exist, add it cleanly to `src/components/ui` and showcase it in `src/components/dev/DesignShowcase.tsx` (`/dev/design`).
4. **Blue/Cyan Gradient Identity (`#1EEBF1`, `#22B1FF`, `#1476D1`, `#0539A1`):**
   - Root background renders `--gradient-canvas` (left cyan atmospheric glow transitioning smoothly through vibrant sky/royal blue to `#0539A1` deep royal blue on the right).
   - Outer layout wrappers in `PublicShell`, `TeamShell`, `TechShell`, and route views must keep the canvas transparent so the root atmospheric gradient shines through cleanly. Fixed full-viewport overlays (`IntroScreen`, `RankingView` BigScreen, `WheelView` fullscreen) must apply `--gradient-canvas`.
   - Cards, tables, navbars, modals, and form wells use the semantic translucent surface tokens (`--color-surface-dark`, `--color-surface-elevated`, `--color-surface-header`, `--color-surface-control`) paired with `--color-border-dark` / `--color-border-strong` and `--shadow-card` / `--shadow-elevated`.
   - Primary buttons (`Button variant="primary"`) and active live-evaluation pills may apply `--gradient-cta` and `--shadow-cyan-glow` on top of `--color-brand-cyan` fallback, always using `--color-text-dark` (`#032263`) foreground ink.
5. **Contrast & Readability:**
   - Primary text uses `--color-text-primary` (`#ffffff`); muted text uses `--color-text-muted` (`#d0e5ff`) over deep blue surfaces for WCAG AA/AAA compliance even near the bright cyan left glow.
   - Tabular figures (`tabular-nums`) must be used on point totals, counters, rankings, and timestamps.
6. **Layout, Tables & Shells:**
   - Use `PageContainer` (`fluid`, `form`, `narrow`) consistently to align headers, navbars, and page content on a shared axis.
   - Interactive controls must meet `min-h-11` (`44px`) touch targets (`min-h-10` allowed only in compact top-bar / dense secondary nav pills).
   - Keep `scrollbar-default` / `scrollbar-thin` utilities bound to `--scrollbar-*` tokens.
7. **Exceptions:**
   - Stage-only projection overlays (`/tech/evaluations/wheel`, `HeroLogo3D`, `WheelConfetti`) may use custom stage CSS classes in `src/styles/theme.css` or CSS modules derived from the official palette tokens while respecting `prefers-reduced-motion`.
   - Unmodified brand raster emblems (`public/brand/logos/MainLogo.svg`, `public/brand/logos/LOGO 3D.png`, `src/app/icon.svg`) stay intact; vector `<BrandLogo />` (`TextualLogo.svg`) uses official `#1EEBF1` and `#1476D1`/`#22B1FF` fills.
8. **Product Naming & Copy:**
   - Always use `HackPoints` (`PRODUCT_NAME` in `src/lib/brand.ts`) and `HackIn9` (from `config.json`). Never hardcode event-specific names or write `HackIN 2026`. Whole UI must stay in English, supporting `dir="auto"` for user-entered team/participant names.
