
# HACK-IN — Project Instructions

## 1. Project Context

This repository contains the HACK-IN project.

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
- Respect the HACK-IN design system.
- Ensure responsive behavior.
- Use semantic and accessible HTML.
- Avoid hardcoded design values when a shared token exists.
- Keep components focused on a clear responsibility.

For all visual decisions, follow `.agents/rules/design-system.md`.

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

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
