# Upstream Provenance Trail — Sankofa Visual Template Library

Reusable native web-platform primitives developed and stress-tested in **PrismView** are promoted upstream first into [`Sankofa-Digital-Studio/sankofa-visual-template-library`](https://github.com/Sankofa-Digital-Studio/sankofa-visual-template-library) before being adopted across downstream Sankofa Digital repositories (including PrismView itself).

## Traceability Matrix

| Local PrismView File | Upstream Template Library Path | Upstream Branch & Commit | React 19 Showcase Counterpart |
| --- | --- | --- | --- |
| `src/nativeDialogs.js` | `src/library/native/nativeDialogs.js` | `feat/native-web-primitives` (`7e4187d`) → `dev` | `src/library/foundations/NativePromptDialog.jsx` |
| `src/overlayInert.js` | `src/library/native/overlayInert.js` | `feat/native-web-primitives` (`7e4187d`) → `dev` | `src/library/feedback/BlockingBusyOverlay.jsx` |
| `styles/layout.css` (top-layer `@starting-style`, `@container`, `scrollbar-gutter`, `text-wrap`) & `styles/tokens.css` (standard scrollbars) | `src/library/native/native-primitives.css` & `src/index.css` | `feat/native-web-primitives` (`7e4187d`) → `dev` | `src/library/foundations/ContainerAdaptiveSurface.jsx` |

## Upstream Registry Proof
- Upstream provenance manifest: `sankofa-visual-template-library/src/library/docs/provenance.json` (`platformSources` entry `prismview` + component entries `native-prompt-dialog`, `blocking-busy-overlay`, `container-adaptive-surface`).
- Upstream specification & verification notes: `sankofa-visual-template-library/docs/native-web-primitives.md`.

## Sync Rule
Whenever a shared native primitive needs a bug fix or enhancement:
1. Update and verify it upstream in `sankofa-visual-template-library` (`npm test`, `npm run build`, `modern-web-guidance legacy-scan`).
2. Copy the updated zero-dependency module (`src/library/native/*.js`) into PrismView's `src/` directory.
3. Re-run `npm test` (50+ tests including mobile-emulated E2E) and `npx -y modern-web-guidance@latest legacy-scan index.html styles src --json` (**0 findings**).
