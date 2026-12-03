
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
  --font-brand: "Satoshi", sans-serif;
  --font-weight-regular: 400;
  --font-weight-bold: 700;

  /* Radius */
  --radius-sm: 6px;
  --radius-md: 12px;
  --radius-lg: 20px;

  /* Shadows */
  --shadow-brand-glow: 0 0 24px rgba(31, 250, 238, 0.16);
}
```

## 2. Typography

| Token | Value |
|---|---|
| Font family | Satoshi Variable |
| Regular | 400 |
| Bold | 700 |

```css
:root {
  --font-brand: "Satoshi", sans-serif;
  --font-weight-regular: 400;
  --font-weight-bold: 700;
}
```

Recommended semantic usage:

- Headings: Satoshi Bold.
- Body: Satoshi Regular.
- Buttons: Satoshi Bold.
- Small labels: Satoshi Bold or Regular, depending on hierarchy.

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
