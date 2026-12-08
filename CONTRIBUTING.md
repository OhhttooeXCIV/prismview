# Contributing to PrismView

Thank you for contributing to **PrismView**, a zero-dependency, security-hardened local & private-server media studio.

## Code of Conduct

All contributors must uphold our [Code of Conduct](CODE_OF_CONDUCT.md).

## Non-Negotiable Repository Guardrails

1. **Private Media Isolation**: **NEVER** commit or push files inside `media/`, `.prismview_thumbs/`, `_prismview_sounds/`, or any personal image/video files. Always inspect `git status --short` before committing.
2. **Zero npm Dependencies**: PrismView uses native browser ES Modules and Node's built-in `node:test` runner with zero external npm packages.
3. **Strict Content-Security-Policy (CSP)**: Never add inline `on*=` attributes, `javascript:` URLs, or unapproved remote CDN `<script>` imports to `index.html`.
4. **Upstream-First Reusable Primitives**: Any general-purpose native UI primitive (dialogs, loaders, CSS patterns) must be promoted into `Sankofa-Digital-Studio/sankofa-visual-template-library` first and recorded in `docs/UPSTREAM_PROVENANCE.md`.

## Branching & Commit Conventions

- `main`: Stable release branch.
- `dev`: Active integration branch.
- `feat/<topic>` / `fix/<topic>`: Feature and bugfix branches created off `dev`.
- Follow [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<scope>): <short description>`.

## Mandatory Quality Gate Before Submitting a PR

```sh
npm test
npx -y modern-web-guidance@latest legacy-scan index.html styles src --json
```

Requirements:
- **0** failures in `npm test` (unit tests, CSP/DOM integrity audit, live server smoke test, and `390×844` mobile-emulated Chromium E2E test).
- **0** findings from `modern-web-guidance legacy-scan` (always target `index.html styles src` — never scan `media/`).
- **0** `window.prompt()` / `window.confirm()` / `window.alert()` calls in `src/`.
