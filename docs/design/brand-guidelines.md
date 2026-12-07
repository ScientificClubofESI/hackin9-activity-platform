# Brand Guidelines — HackIn9 / HackPoints

## 1. Visual Identity Direction

**HackPoints** (the activity & evaluation platform for **HackIn9**, Club Scientifique de l'ESI) uses a modern, vibrant **Blue/Cyan Gradient** visual identity built around luminosity, atmospheric depth, and razor-sharp legibility.

## 2. Official Color Palette

| Name | Hex | Role |
| --- | --- | --- |
| **Cyan** | `#1EEBF1` | Bright cyan left glow, primary action highlights, focus outlines, active states |
| **Sky Blue** | `#22B1FF` | Luminous sky-blue bridge tone, elevated borders, hover blooms |
| **Blue** | `#1476D1` | Vibrant central gradient blue |
| **Deep Blue** | `#0539A1` | Deep royal blue anchor on the right side and structural canvas depth |
| **White** | `#FFFFFF` | Primary typography, high-contrast foreground content, logo typography |

## 3. Background & Atmospheric Gradient

- The primary page canvas renders an atmospheric **left-cyan → center-sky/royal-blue → right-deep-blue** multi-layer gradient (`--gradient-canvas`).
- Transitions between `#1EEBF1`, `#22B1FF`, `#1476D1`, and `#0539A1` must remain smooth and continuous without harsh edges or banding.
- Shell wrappers (`PublicShell`, `TeamShell`, `TechShell`, `EvaluateView`) sit transparently above the global canvas gradient so every route inherits the signature atmosphere uniformly.

## 4. Surfaces, Cards & Controlled Glow

- Cards, panels, tables, navigation bars, and modals use translucent deep royal-blue glass surfaces (`--color-surface-dark`, `--color-surface-header`, `--color-surface-elevated`) with crisp sky/ice-blue borders (`--color-border-dark`, `--color-border-strong`).
- Controlled glow accents (`--shadow-cyan-glow`, `--shadow-brand-glow`) highlight primary CTA buttons, stage spotlights, active indicators, and the opening 3D intro reveal without compromising text contrast or causing visual clutter.

## 5. Typography & Logos

- **Font:** `Satoshi` across English UI copy, with `Noto Sans Arabic` automatically paired for `dir="auto"` user inputs (team names, member names, organizer comments).
- **Logos:** Use `<BrandLogo variant="textual" />` (`/brand/logos/TextualLogo.svg`) in headers and `<BrandLogo variant="mark" />` (`/brand/logos/MainLogo.svg`) on big-screen / emblem placements. Preserve aspect ratios and contrast against dark/blue gradient headers.

## 6. Contrast & Accessibility (WCAG)

- All body text and UI labels remain white (`#FFFFFF`) or high-contrast ice-blue (`#D0E5FF`) over deep royal-blue cards and control wells (`>= 7:1` contrast).
- Text placed on bright `#1EEBF1` / `--gradient-cta` controls must always use deep royal ink (`--color-text-dark: #032263`) for AAA legibility (`> 10:1` contrast).
- Preserve clear `:focus-visible` cyan outlines (`--color-focus: #1EEBF1`), keyboard operability, and `prefers-reduced-motion` safety across all animations (including the opening intro and live wheel stage).
