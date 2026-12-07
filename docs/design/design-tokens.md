# Design Tokens — HackIn9 / HackPoints

Single source of truth for visual tokens in **HackPoints** (used for **HackIn9**).
Implemented as CSS custom properties and Tailwind `@theme inline` tokens in [theme.css](file:///c:/Users/LENOVO/Documents/Mes%20Dossiers/DEV-PROJECTS/HackIn/Projets/HackPoints/src/styles/theme.css).

## 1. Official Color Palette

| Token | Value | Role |
| --- | --- | --- |
| `--color-brand-cyan` | `#1eebf1` | Primary brand cyan, primary CTA highlight, active tabs, focus ring |
| `--color-brand-sky` | `#22b1ff` | Sky Blue gradient mid-tone, atmospheric highlights, active borders |
| `--color-brand-blue` | `#1476d1` | Vibrant center-stage royal blue |
| `--color-brand-deep` | `#0539a1` | Deep Blue anchor, right-side atmospheric canvas & deep royal base |
| `--color-brand-dark` | `#032263` | Deep royal ink for text on bright cyan buttons/badges and inner wells |
| `--color-brand-white` | `#ffffff` | Primary light foreground text and high-contrast headings |

## 2. Background & Atmospheric Gradients

The platform signature is a smooth, multi-layered blue/cyan gradient canvas with a bright cyan atmospheric bloom on the left side transitioning cleanly through vibrant sky/royal blue in the center to deep blue on the right side:

| Token | Usage |
| --- | --- |
| `--color-background` | `#0539a1` solid fallback for the root canvas |
| `--gradient-canvas` | Full-viewport layered radial + linear gradient (`#1EEBF1` left glow → `#22B1FF` / `#1476D1` center → `#0539A1` deep right) |
| `--gradient-brand` | `135deg` diagonal accent gradient (`#1EEBF1` → `#22B1FF` → `#1476D1`) |
| `--gradient-surface` | Subtle translucent deep-blue gradient for elevated cards and highlights |
| `--gradient-cta` | Primary button gradient (`#1EEBF1` → `#22B1FF`) paired with dark ink `--color-text-dark` |

## 3. Surfaces & Overlays

| Token | Value | Usage |
| --- | --- | --- |
| `--color-background-light` | `#ffffff` | Light-surface reference |
| `--color-surface-dark` | `rgba(5, 44, 126, 0.68)` | Translucent card and panel surface over the atmospheric gradient |
| `--color-surface-elevated` | `rgba(6, 42, 118, 0.90)` | High-opacity modals, select popovers, and mobile drawer menus |
| `--color-surface-header` | `rgba(4, 38, 112, 0.72)` | Translucent sticky/top shell headers and secondary navigation bar |
| `--color-surface-control` | `rgba(3, 32, 94, 0.74)` | Recessed form controls, search inputs, table headers, tablist tracks |
| `--color-surface-hover` | `rgba(34, 177, 255, 0.14)` | Interactive hover tint on table rows, buttons, and menu items |
| `--color-backdrop` | `rgba(3, 28, 86, 0.78)` | Scrim behind modal dialogs and confirmation overlays |

## 4. Text & Borders

| Token | Value | Usage |
| --- | --- | --- |
| `--color-text-primary` | `#ffffff` | Primary copy, headings, labels, key metrics |
| `--color-text-dark` | `#032263` | Text inside `#1EEBF1` / `--gradient-cta` primary actions and active tabs |
| `--color-text-muted` | `#d0e5ff` | Secondary descriptions, table column labels, placeholders (`>= 7:1` contrast) |
| `--color-disabled` | `#8db3e2` | Placeholder and muted disabled control states |
| `--color-border-dark` | `rgba(145, 212, 255, 0.22)` | Subtle ice-blue edge border on translucent cards and controls |
| `--color-border-strong` | `rgba(34, 177, 255, 0.42)` | Elevated panel borders, secondary button rims, dialog frames |
| `--color-border-light` | `rgba(5, 57, 161, 0.16)` | Light-surface divider border |

## 5. Interactive & Semantic States

| Token | Value |
| --- | --- |
| `--color-focus` | `#1eebf1` |
| `--color-cyan-tint` | `rgba(30, 235, 241, 0.15)` |
| `--color-sky-tint` | `rgba(34, 177, 255, 0.20)` |
| `--color-blue-tint` | `rgba(20, 118, 209, 0.28)` |
| `--color-success` | `#22e58b` |
| `--color-success-tint` | `rgba(34, 229, 139, 0.16)` |
| `--color-warning` | `#f59e0b` |
| `--color-warning-tint` | `rgba(245, 158, 11, 0.16)` |
| `--color-danger` | `#dc2626` |
| `--color-danger-border` | `#f87171` |
| `--color-danger-tint` | `rgba(220, 38, 38, 0.18)` |

## 6. Elevation, Glows & Radii

- `--shadow-card`: subtle deep-blue lift + top ice-blue rim (`0 10px 30px rgba(2, 18, 62, 0.34), inset 0 1px 0 rgba(160, 232, 255, 0.12)`)
- `--shadow-elevated`: elevated popover/modal depth + subtle sky-blue halo (`0 18px 46px rgba(2, 16, 56, 0.52), 0 0 28px rgba(34, 177, 255, 0.16)`)
- `--shadow-cyan-glow`: controlled primary CTA glow (`0 0 20px rgba(30, 235, 241, 0.28), 0 4px 14px rgba(5, 57, 161, 0.35)`)
- `--shadow-brand-glow`: accent highlight glow (`0 0 24px rgba(30, 235, 241, 0.34)`)
- Radii: `--radius-sm` (`0.5rem`), `--radius-md` (`0.75rem`), `--radius-lg` (`1rem`), `--radius-control` (`12px`), `--radius-pill` (`9999px`)

## 7. Typography, Spacing & Layout

- Primary font: `Satoshi` (self-hosted WOFF2 in `public/brand/fonts/`) with `Noto Sans Arabic` fallback for RTL team names (`dir="auto"`).
- Type scale: `--text-xs` (`0.75rem`) through `--text-big-screen` (`clamp(2rem, 4vw, 3.5rem)`).
- Spacing scale: `--space-1` (`0.25rem`) through `--space-7` (`2rem`).
- Layout widths: `--layout-gutter`, `--layout-max-width-fluid` (`2560px`), `--layout-max-width-form` (`720px`), `--layout-max-width-narrow` (`480px`), `--layout-prose-max` (`65ch`).

## 8. Scrollbars

- Dark native controls (`color-scheme: dark`).
- Track: `--scrollbar-track` (`#042c82`).
- Thumb: `--scrollbar-thumb` (`rgba(34, 177, 255, 0.52)`), transitioning to `--scrollbar-thumb-hover` (`#1eebf1`) on hover/active.
