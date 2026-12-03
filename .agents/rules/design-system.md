
# HACK-IN — Mandatory Design System Rules

These rules apply to every frontend task in this workspace.

The HACK-IN brand guidelines and design tokens are the source of truth for all visual decisions.

## 1. Read the Design Documentation First

Before creating or modifying any frontend interface, read:

- `docs/design/brand-guidelines.md`
- `docs/design/design-tokens.md`

Do not start designing from generic assumptions.

## 2. Brand Identity Is Mandatory

Every frontend page and component must respect the HACK-IN visual identity.

Use:
- Dark Blue `#02153B` as the primary brand color.
- Cyan `#1FFAEE` as the primary highlight.
- White `#FFFFFF` for text and contrast.
- Crayola Blue `#2568FF` as a secondary accent.
- Satoshi Variable for typography.

Do not introduce unrelated colors or fonts without explicit approval.

## 3. Logo Usage

- Always use the original assets located in `public/brand/`.
- Never recreate, approximate or generate the HACK-IN logo.
- Never replace the logo with styled text.
- Preserve the original proportions and colors.
- Select the appropriate logo version according to the background.
- Do not use low-resolution logo assets when a vector version exists.

## 4. Design Before Coding

Before implementing a new page or major component:

1. Understand the page's purpose and content.
2. Identify reusable components already available.
3. Define a clear visual hierarchy.
4. Apply the HACK-IN color palette and typography.
5. Consider desktop, tablet and mobile layouts.
6. Check accessibility and contrast.

For major visual changes, explain the proposed layout briefly before implementation.

## 5. UI Quality

The interface must be:
- Modern and professional.
- Distinctive, not generic.
- Clean and easy to navigate.
- Visually consistent.
- Responsive.
- Accessible.
- Built with reusable components.

Avoid:
- Generic AI-generated website patterns.
- Excessive gradients.
- Excessive glassmorphism.
- Unnecessary decorative elements.
- Random colors.
- Inconsistent border radii.
- Overloaded layouts.
- Animations that distract from the content.

Use cyan glow and lighting effects selectively, inspired by the official HACK-IN visual identity.

## 6. Reusable Components

- Reuse existing components before creating new ones.
- Keep buttons, inputs, cards, badges and navigation elements visually consistent.
- Use shared design tokens instead of duplicating values.
- Keep components modular and maintainable.
- Do not duplicate components with nearly identical behavior or styling.

If a reusable component is missing and will be useful in multiple places, create it in the shared components directory.

## 7. Responsive Design

Every page must work on:
- Mobile.
- Tablet.
- Desktop.

Do not simply shrink the desktop layout.

Adapt:
- Navigation.
- Grid columns.
- Spacing.
- Typography.
- Buttons.
- Forms.
- Images and visual elements.

Avoid horizontal overflow.

## 8. Accessibility

- Use semantic HTML.
- Provide accessible labels for form controls.
- Ensure keyboard navigation.
- Provide visible focus states.
- Maintain readable contrast.
- Do not rely on color alone to communicate information.

## 9. Before Finishing a Frontend Task

Verify that:

- The brand guidelines have been respected.
- The correct logo assets are used.
- Design tokens are reused.
- The layout is responsive.
- Components are consistent.
- No unnecessary visual effects were added.
- There are no obvious accessibility or readability issues.

If the implementation requires a decision that conflicts with the brand guidelines, explain the conflict and ask for clarification instead of silently changing the identity.
