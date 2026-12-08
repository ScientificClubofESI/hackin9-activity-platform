
# HackIn9 / HackPoints — Design Tokens

These tokens are the shared visual foundation of the HackPoints frontend.

Use these values instead of introducing arbitrary colors, typography or effects.

## 1. Colors

### Brand colors

| Token | Value | Purpose |
|---|---|---|
| brand-dark | #02153B | Primary brand background |
| brand-cyan | #1FFAEE | Primary highlight |
| brand-white | #FFFFFF | Text and contrast |
| brand-blue | #2568FF | Secondary accent |

Note: brand-blue is an approximate value sampled from the provided charter image. Replace it with the exact original HEX value if available.

### CSS variables

```css
:root {
  /* Brand palette */
  --color-brand-dark: #02153B;
  --color-brand-cyan: #1FFAEE;
  --color-brand-white: #FFFFFF;
  --color-brand-blue: #2568FF;

  /* Backgrounds */
  --color-background: #02153B;
  --color-background-light: #FFFFFF;
  --color-surface-dark: #071D49;

  /* Text */
  --color-text-primary: #FFFFFF;
  --color-text-dark: #02153B;
  --color-text-muted: #B8C7DD;

  /* Borders */
  --color-border-dark: rgba(255, 255, 255, 0.14);
  --color-border-light: rgba(2, 21, 59, 0.14);

  /* Interactive states */
  --color-focus: #1FFAEE;
  --color-disabled: #718096;

  /* Gradient */
  --gradient-brand: linear-gradient(
    90deg,
    #02153B 0%,
    #1FFAEE 100%
  );

  /* Typography */
  --font-brand: var(--font-jakarta), "Plus Jakarta Sans", "Noto Sans Arabic", system-ui, sans-serif;
  --font-weight-regular: 400;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;
  --font-weight-bold: 700;

  --text-xs: 0.75rem;
  --text-sm: 0.875rem;
  --text-base: 1rem;
  --text-lg: 1.125rem;
  --text-xl: clamp(1.1875rem, 1.1rem + 0.4vw, 1.375rem);
  --text-2xl: clamp(1.375rem, 1.2rem + 0.8vw, 1.75rem);
  --text-big-screen: clamp(2rem, 3.8vw, 3.25rem);

  --leading-tight: 1.2;
  --leading-snug: 1.3;
  --leading-normal: 1.5;
  --leading-relaxed: 1.6;

  --tracking-tight: -0.02em;
  --tracking-heading: -0.015em;
  --tracking-normal: 0;
  --tracking-label: 0.04em;

  /* Radius */
  --radius-sm: 6px;
  --radius-md: 12px;
  --radius-lg: 20px;

  /* Shadows */
  --shadow-brand-glow: 0 0 24px rgba(31, 250, 238, 0.16);
}
```

## 2. Typography

| Token | Value | Role |
|---|---|---|
| Font family | Plus Jakarta Sans (variable, via `next/font/google`) + Noto Sans Arabic fallback | Primary interface typeface |
| Regular (`400`) | `--font-weight-regular` | Body copy, descriptions, table cells, timestamps, hints |
| Medium (`500`) | `--font-weight-medium` | Form labels, badges, metadata labels, secondary controls, navigation links |
| Semibold (`600`) | `--font-weight-semibold` | Headings (H1–H3, card titles, modal titles), primary/secondary action buttons, active tabs |
| Bold (`700`) | `--font-weight-bold` | Reserved strictly for key score totals, hero metrics, and big-screen projection titles |

```css
:root {
  --font-brand: var(--font-jakarta), "Plus Jakarta Sans", "Noto Sans Arabic", system-ui, sans-serif;
  --font-weight-regular: 400;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;
  --font-weight-bold: 700;

  --text-xs: 0.75rem;                                    /* 12px — badges, metadata, table headers, hints */
  --text-sm: 0.875rem;                                   /* 14px — labels, descriptions, compact controls, alerts */
  --text-base: 1rem;                                     /* 16px — primary body copy, table rows, lg actions */
  --text-lg: 1.125rem;                                   /* 18px — subsection titles (H3), compact card titles */
  --text-xl: clamp(1.1875rem, 1.1rem + 0.4vw, 1.375rem); /* 19px–22px — CardTitle (H2), section headings, dialogs */
  --text-2xl: clamp(1.375rem, 1.2rem + 0.8vw, 1.75rem);  /* 22px–28px — main page headings (H1), hero KPI totals */
  --text-big-screen: clamp(2rem, 3.8vw, 3.25rem);        /* 32px–52px — full-screen stage display headings */
}
```

Recommended semantic usage:

- Page & section headings (`H1`, `H2`, `CardTitle`, `H3`): Semibold (`600`), negative optical tracking (`--tracking-heading` / `--tracking-tight`).
- Body copy, descriptions & table data: Regular (`400`), `--leading-normal` (`1.5`).
- Form labels, badges & navigation tabs: Medium (`500`) or Semibold (`600`) when active.
- Action buttons (`Button`): Semibold (`600`).
- Key HP scores, ranks & stage display headlines: Bold (`700`) with `tabular-nums`.

## 3. Spacing

Use a consistent spacing scale:

| Token | Value |
|---|---|
| space-1 | 4px |
| space-2 | 8px |
| space-3 | 12px |
| space-4 | 16px |
| space-5 | 24px |
| space-6 | 32px |
| space-7 | 48px |
| space-8 | 64px |
| space-9 | 96px |

## 4. Border Radius

- Small controls: 6px.
- Inputs and standard buttons: 8px to 12px.
- Cards and panels: 12px to 20px.
- Pills: 9999px only when appropriate.

## 5. Effects

Use effects sparingly.

- Prefer subtle shadows.
- Use cyan glow only for important highlights.
- Avoid excessive gradients.
- Avoid excessive glassmorphism.
- Avoid strong shadows that compete with the content.

## 6. Usage Rules

- Always reuse these tokens.
- Do not hardcode new brand colors inside components.
- Do not introduce another font without approval.
- If a new token is needed, update this document first.
- Keep the design consistent across all pages and components.
