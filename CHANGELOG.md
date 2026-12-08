# Changelog

## Unreleased (`dev` / `feat/web-guidance-modernization`)

### Upstream Template Library Adoption & Community Standards
- Synced promoted zero-dependency native web-platform primitives from [`Sankofa-Digital-Studio/sankofa-visual-template-library`](https://github.com/Sankofa-Digital-Studio/sankofa-visual-template-library) (`feat/native-web-primitives`, commit `7e4187d`) into `src/nativeDialogs.js` and `src/overlayInert.js`, removing 42 lines of duplicated fallback/loader code in `src/app.js` (`a930298`).
- Added traceable upstream/downstream provenance documentation (`docs/UPSTREAM_PROVENANCE.md`) and full GitHub Community Standards (`LICENSE`, `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `SECURITY.md`, `SUPPORT.md`, PR template, and Bug/Feature issue templates).

### Modern Web Guidance Modernization
- Replaced all 9 blocking `window.prompt()` / `window.confirm()` calls with a reusable native `<dialog id="appPromptDialog" closedby="any">` + `<form method="dialog">` controller (automatic IME-safe Enter submit, masked numeric Privacy Vault PIN entry, mandatory `returnValue = ""` reset, and Promise queuing) (`8c8e3c7`).
- Added automatic `inert` locking on `#appRoot` under fullscreen overlays (`#busyOverlay`, `#privacyCurtain`, `#livingWall`, `#triageOverlay`), top-layer `@starting-style` + `transition-behavior: allow-discrete` modal transitions, `@container` responsive card/toolbar rules, targeted `text-wrap: balance`/`pretty`, and `scrollbar-gutter: stable` (`8c8e3c7`).
- Resolved all **39/39** deterministic Modern Web Guidance `legacy-scan` findings (`replaceChildren()`, standard `scrollbar-color`/`scrollbar-width` with gated `@supports not` fallback, declarative `commandfor="show-modal"`, and IME-safe `Enter` guards) (`5a17f3d`).

### Performance, Audio & Mobile-Emulated E2E Suite
- Fixed catastrophic ReDoS regex backtracking in `extractSeriesStem()` and replaced per-sort `localeCompare()` calls with a pre-sorted `Intl.Collator` rank + zero-allocation `peekCur()` (**15×–43×** faster on 24,728 real files) (`71c9777`).
- Added persistent `.NET` thumbnail worker pool (`src/thumbWorker.js`), blocking busy loader overlay (`#busyOverlay`) with 60 ms rAF safety guard, synchronous Web Audio stop + custom audio track uploads, and zero-dependency mobile-emulated (`390×844` touch) headless Chromium CDP E2E tests (`tests/e2e.test.js`) (`71c9777`).
