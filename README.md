# PrismView — Immersive Local & Cloud Media Studio

A zero-dependency, modular, security-hardened web studio built to browse, zoom, curate, compare, and enjoy massive photo, GIF, and video libraries (**50,000+ files**) directly from local folders or your **Google Drive (1 TB+)** — with **0 MB phone storage** and **no build step**.

**Private Mode (Zero Public URL)**: Runs locally or over your private **Tailscale** mesh VPN (`npm start` or `node server.js "G:\My Drive\media"`). Public GitHub Pages is disabled and this repository is Private.

## Highlights

- **Ultra-Fast Massive Library Engine**: Deferred File System Access handles, LRU `blob:` URL pool, IndexedDB caching, and chunked infinite scroll (`IntersectionObserver`).
- **Google Drive Cloud Connect (Data-Saver + Sync)**: Stream folders directly from Google Drive using ~20 KB grid thumbnails, ~150 KB screen previews, on-demand lossless HD zoom upgrades, Drive Trash support, and `prismview-curation.json` cloud sync.
- **Precision Physics Zoom & Immersive Viewer**: Cursor-anchored wheel/trackpad zoom, simultaneous two-finger pinch-zoom + pan, momentum inertia glide, interactive **Zoom Minimap**, **Cinema Mode**, ambient color glow, and swipe navigation.
- **Living Wall (`Shift+W`)**: Full-bleed **2×2**, **3×2**, **3×3**, and **Hero+4** breathing mosaic of photos, GIFs, and muted looping videos with Pin/Lock, ♥ Favorite, Swap, Tempo, and Cinema Dim controls.
- **Flow Triage Deck (`G`)**: 60 fps spring-physics card-stack swipe & 1-hand keyboard curation (`→`/`D` Favorite ♥, `↑`/`W` ★★★★★ 5-Star, `←`/`A` Skip, `↓`/`S` Archive, `U`/`Ctrl+Z` Undo) with optional Web Audio tactile clicks.
- **Visual Twin Radar (`E`) & Serendipity Strip**: Surface visually & color-harmonically matching images via 64-bit `dHash` + 5-swatch palette harmony, plus dynamic mood discovery cards.
- **Side-by-Side & Split-Curtain Compare (`C`)**: Synchronized dual-pane zoom/pan or draggable before/after divider.
- **Perceptual Duplicate Finder (`dHash`)**: 4-way parallel `createImageBitmap` perceptual hash scanner with automatic highest-resolution Keeper detection, JSON report export, Soft-Hide, or Trash/Delete.
- **Full Curation & Batch Export**: Command Palette (`Ctrl+K`), 1–5★ Ratings, Tags, Albums, Notes, JSON Backup/Restore, Multi-Select (`S`, `Shift+Click`), and a built-in zero-dependency **PKZIP Store-Mode Writer**.
- **Pro Video Studio**: Frame stepping (`,` / `.`), A–B segment loop (`[` / `]` / `\`), full-res PNG frame snapshot (`Shift+S`), speed controls, and Picture-in-Picture (`P`).
- **Studio Adjustments, Crop & Bake Export**: 6 cinema presets, color/vignette sliders, fine straighten (`-15°..+15°`), aspect-locked rule-of-thirds crop box, and full-res JPG/PNG export.
- **Library Analytics, Smart Timeline & Privacy Shield (`B`)**: SVG charts, Year-Month timeline filtering, automatic per-folder session resume, and instant screen blur.

## Project Structure

```text
prismview/
├── server.js                   # Zero-dependency Private Streaming Server (Tailscale/LAN + HTTP 206)
├── index.html                  # Semantic HTML shell + strict Content-Security-Policy
├── styles/
│   ├── tokens.css              # Design tokens, themes (Obsidian / Midnight / OLED), reset
│   ├── layout.css              # App shell, navigation, buttons, Home, Gallery, Dialogs, Toast
│   ├── viewer.css              # Immersive viewer, Minimap, Filmstrip, Compare, Loupe, Crop
│   └── studio.css              # Living Wall, Flow Triage, Visual Twins, Analytics, Google Drive
├── src/
│   ├── config.js               # Constants, storage keys, defaults, studio presets
│   ├── utils.js                # Pure formatting, series, timeline, color & Drive URL helpers
│   ├── zoomMath.js             # Cursor-anchored zoom, pan bounds, Loupe inverse & crop math
│   ├── zipWriter.js            # Zero-dependency PKZIP store-mode writer & IEEE 802.3 CRC-32
│   ├── vision.js               # 64-bit dHash, Hamming Union-Find clustering & palette harmony
│   ├── storage.js              # IndexedDB v2 & localStorage persistence layer
│   ├── serverHelpers.js        # Path confinement, MIME lookup & RFC 7233 byte-range parser
│   ├── smartPlaylists.js       # Rule-based dynamic playlists
│   ├── collage.js              # High-res 2x2 / 3x2 / 3x3 / Hero+3 collage engine
│   ├── exif.js                 # Pure binary JPEG EXIF parser
│   ├── ambientAudio.js         # Web Audio ambient soundscape synthesizer + custom tracks
│   ├── vault.js                # Salted SHA-256 Privacy Shield PIN lock
│   ├── thumbWorker.js          # Persistent .NET thumbnail generator pool (20x smaller grid thumbs)
│   ├── nativeDialogs.js        # Promoted Sankofa native <dialog> prompt/confirm & invoker fallbacks
│   ├── overlayInert.js         # Promoted Sankofa blocking busy loader & inert shell guard
│   └── app.js                  # Main UI orchestrator (ES Module)
├── docs/
│   └── UPSTREAM_PROVENANCE.md  # Traceable upstream/downstream trail with Sankofa Template Library
├── tests/
│   ├── utils.test.js           # Unit tests for utilities, series, ReDoS guard & Drive parsers
│   ├── zoomMath.test.js        # Unit tests for zoom invariant, Loupe & aspect-locked crop
│   ├── zipWriter.test.js       # Unit tests for CRC-32 & PKZIP binary structure
│   ├── vision.test.js          # Unit tests for dHash, clustering (incl. 3k+ 4-band) & moods
│   ├── devFeatures.test.js     # Unit tests for Smart Playlists, Collage, EXIF, Audio & Vault
│   ├── nativeDialogs.test.js   # Unit tests for reusable native <dialog> confirm/prompt controller
│   ├── server.test.js          # Unit & live HTTP tests for Private Server & traversal defense
│   ├── e2e.test.js             # Mobile-emulated (390x844 touch) headless Chromium CDP E2E suite
│   └── integrity.test.js       # DOM ID integrity, CSP security audit & module syntax check
├── .github/workflows/ci.yml    # GitHub Actions CI running `npm test` on every push & PR
└── package.json                # Node 20+ native test runner scripts (`npm test`, `npm start`)
```

## Security & Testing

- **Strict CSP**: `index.html` enforces a Content-Security-Policy blocking inline scripts, `object-src`, and unauthorized network destinations (only `'self'` and official Google OAuth/Drive endpoints).
- **Zero npm Dependencies**: Uses native browser ES Modules and Node's built-in `node:test` runner — zero supply-chain bloat.
- **Run Tests Locally**:
  ```bash
  npm test
  ```
- **Run Private Streaming Server (Local / Tailscale VPN / Google Drive Desktop Stream)**:
  - **1-Click Windows Launcher**: Double-click `Start-PrismView.bat` (auto-detects `G:\My Drive\media` if Google Drive Desktop is mounted, otherwise serves `./media`; or drag-and-drop any folder onto the `.bat` file).
  ```bash
  # Serve local ./media folder
  npm start

  # Or stream directly from Google Drive for Desktop ("Stream files" mode — 1 TB cloud, 0 MB phone storage)
  node server.js "G:\My Drive\media"
  ```

## Upstream Provenance & Modern Web Guidance

PrismView's reusable native web-platform primitives are promoted upstream first into [`Sankofa-Digital-Studio/sankofa-visual-template-library`](https://github.com/Sankofa-Digital-Studio/sankofa-visual-template-library) (`src/library/native/` on `feat/native-web-primitives` → `dev`) and then synced back here.

- Full provenance map: [docs/UPSTREAM_PROVENANCE.md](docs/UPSTREAM_PROVENANCE.md)
- Modern Web Guidance baseline scan: `npx -y modern-web-guidance@latest legacy-scan index.html styles src --json` (**0 findings**)

## Community Standards & Governance

- [CONTRIBUTING.md](CONTRIBUTING.md) — Private-repo guardrails, zero-dependency rules, upstream-first promotion workflow, and test gates
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — Contributor Covenant community expectations
- [SECURITY.md](SECURITY.md) — Strict CSP, path confinement, Tailscale-only privacy posture, and reporting SLA
- [SUPPORT.md](SUPPORT.md) — Troubleshooting guide for Private Server, Tailscale, ADB, and tests
- [CHANGELOG.md](CHANGELOG.md) — Release and modernization history
- [LICENSE](LICENSE) — Apache License 2.0

*This repository contains no media files — everything stays 100% private on your local device or personal Google Drive.*
