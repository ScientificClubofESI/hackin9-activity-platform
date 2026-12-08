
# HackIn9 / HackPoints — Brand Guidelines

## 1. Brand Identity

HackIn9 is a technology-oriented event identity built around innovation, creativity, collaboration and digital energy. HackPoints is the event's activity points and evaluation app.

The visual identity must communicate:
- Technology and innovation.
- Dynamism and creativity.
- A modern and professional atmosphere.
- A strong, recognizable visual presence.

The design should feel modern, bold, clean and energetic.

## 2. Logo

The HackIn9 logo is a core part of the visual identity.

### Logo elements
- Main logo symbol: the stylized letter "H".
- Wordmark: the HackIn9 text.
- Horizontal logo: symbol combined with the HackIn9 wordmark.
- Letter concepts: alternative typographic explorations of the H symbol.

### Logo usage rules
- Always use the original exported logo assets.
- Never recreate the logo using text, CSS shapes or a different font.
- Never distort, stretch, rotate or change the proportions of the logo.
- Never change the original logo colors unless an official monochrome version is provided.
- Preserve sufficient clear space around the logo.
- Use a version with enough contrast against its background.
- Prefer SVG for web usage.
- Use transparent PNG only when SVG is unavailable or unsuitable.

### Logo backgrounds
- Use the white logo version on dark blue backgrounds.
- Use the dark logo version on light backgrounds only if an official version exists.
- Do not place the logo over visually busy backgrounds if readability is affected.

## 3. Color Palette

The official visual palette is based on four main colors:

| Color | HEX | Usage |
|---|---|---|
| Dark Blue | #02153B | Main backgrounds, dark sections, navigation |
| Cyan | #1FFAEE | Highlights, accents, active states |
| White | #FFFFFF | Text, icons and contrast |
| Crayola Blue | #2568FF | Secondary accents, buttons and visual emphasis |

Crayola Blue is an approximate value sampled from the provided charter image. Replace it if the original Figma HEX value is available.

### Color hierarchy
1. Dark Blue is the primary brand color.
2. Cyan is the main highlight color.
3. White ensures readability and contrast.
4. Crayola Blue is a secondary accent.

Do not use all colors with equal visual weight. Maintain a clear hierarchy.

## 4. Gradient

The main brand gradient transitions from Dark Blue to Cyan.

```css
background: linear-gradient(
  90deg,
  #02153B 0%,
  #1FFAEE 100%
);
```

The visual identity also uses luminous cyan areas and blue lighting effects.

Use gradients selectively for:
- Hero sections.
- Important visual backgrounds.
- Decorative highlights.
- Selected interactive elements.

Avoid applying gradients to every card, button or section.

## 5. Typography

The official typeface is **Plus Jakarta Sans** (weights 400, 500, 600, 700, loaded via `next/font/google`), paired with self-hosted **Noto Sans Arabic** for RTL user-generated content (`dir="auto"`).

### Titles & Headings
- Font family: Plus Jakarta Sans
- Weight: Semibold (600) with refined tight optical tracking (`-0.015em` to `-0.02em`); reserve Bold (700) strictly for scoreboard metrics and big-screen projection headlines.
- Maintain clear scale distinction across page titles (H1), section/card headings (H2), and subsection titles (H3).

### Labels, Controls & Body Text
- Body text & descriptions: Regular (400), line-height `1.5`.
- Form labels, badges, metadata captions & inactive navigation: Medium (500).
- Buttons & active navigation tabs: Semibold (600).

### Typography rules
- Keep titles clear, natural, and well-proportioned without oversized display bloat.
- Maintain a restrained weight hierarchy (avoid overusing 700 Bold across labels and prose).
- Avoid excessive uppercase letter spacing (`0.04em` max on compact section eyebrows and table headers).
- Avoid introducing additional typefaces without approval.
- Do not use decorative or overly futuristic fonts that conflict with the refined editorial clarity of the brand identity.

## 6. Visual Direction

The interface should be:
- Modern and technology-oriented.
- Clean and well-structured.
- Energetic without being visually overwhelming.
- Consistent across all pages.
- Responsive on desktop, tablet and mobile.

### Backgrounds
Prefer Dark Blue as the main dark background.

Use Cyan and Crayola Blue as accents rather than dominant background colors.

Light backgrounds may be used when they improve readability and serve the page's purpose, while preserving the brand palette.

### Effects
- Use subtle glows inspired by the cyan lighting in the brand visual.
- Use shadows only when they improve depth or hierarchy.
- Avoid excessive blur, glassmorphism and decorative effects.
- Avoid unnecessary animations.

## 7. Accessibility and Readability

- Maintain sufficient contrast between text and background.
- Never use Cyan as small body text on White.
- Do not communicate status through color alone.
- Provide visible hover, focus, active and disabled states.
- Ensure keyboard accessibility.

## 8. Brand Consistency

Every new page or component must follow these guidelines.

Before implementing a visual element, reuse existing design tokens and components whenever possible.

If a design decision is not covered by this document, choose the simplest solution that preserves the HackIn9 visual identity.

Do not invent new brand colors, fonts or logo variations.
