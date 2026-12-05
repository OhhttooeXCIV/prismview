# PrismView — Immersive Local Media Studio

A 100% local, zero-dependency, single-file HTML media studio built to browse, zoom, curate, compare, and enjoy massive local photo, GIF, and video libraries (20,000+ files) directly in the browser — with **zero uploads** and **no build step**.

## Highlights

- **Ultra-Fast Massive Library Engine**: Deferred File System Access handles, LRU `blob:` URL pool, and chunked infinite scroll (`IntersectionObserver`) — handles 17,000+ files without freezing RAM.
- **Precision Physics Zoom & Immersive Viewer**: Cursor-anchored wheel/trackpad zoom, simultaneous two-finger pinch-zoom + pan, momentum inertia glide, interactive **Zoom Minimap**, **Cinema Mode**, ambient color glow, and swipe navigation (Horizontal, Vertical Reels, or Both).
- **Living Wall (`Shift+W`)**: Full-bleed **2×2**, **3×2**, **3×3**, and **Hero+4** breathing mosaic where photos, GIFs, and muted looping videos cross-fade on staggered beats with Pin/Lock, ♥ Favorite, Swap, Tempo, and Cinema Dim controls.
- **Flow Triage Deck (`G`)**: 60 fps spring-physics card-stack swipe & 1-hand keyboard curation (`→`/`D` Favorite ♥, `↑`/`W` ★★★★★ 5-Star, `←`/`A` Skip, `↓`/`S` Archive, `U`/`Ctrl+Z` Instant Undo) with optional Web Audio synthesized tactile clicks.
- **Visual Twin Radar (`E`) & Serendipity Strip**: Find visually & color-harmonically similar images across your library using 64-bit `dHash` + 5-swatch palette harmony, plus dynamic mood discovery cards.
- **Side-by-Side & Split-Curtain Compare (`C`)**: Lockstep dual-pane zoom/pan or interactive draggable before/after curtain divider.
- **Perceptual Duplicate Finder (`dHash`)**: 4-way parallel `createImageBitmap` perceptual hash scanner cached in IndexedDB, auto-highlighting the highest-resolution Keeper with soft-hide, JSON report export, or opt-in permanent disk delete.
- **Full Curation & Batch Export**: Command Palette (`Ctrl+K`), 1–5★ Star Ratings, Tags, Custom Albums, Notes, JSON Backup/Restore, Multi-Select (`S`, `Shift+Click`), and a built-in zero-dependency **Store-Mode ZIP Writer**.
- **Pro Video Studio**: Frame-by-frame stepping (`,` / `.`), A–B segment looping (`[` / `]` / `\`), full-res PNG frame snapshot (`Shift+S`), playback speed, and Picture-in-Picture (`P`).
- **Studio Adjustments, Crop & Bake Export**: 6 cinema presets, brightness/contrast/saturation/warmth/hue/vignette, fine straighten (`-15°..+15°`), interactive rule-of-thirds crop box with aspect locks, and full-res JPG/PNG export.
- **Library Analytics, Smart Timeline & Session Resume**: SVG media breakdown charts, auto-extracted Year-Month timeline filtering, 1-click folder reconnect, and automatic per-folder session resume.
- **Google Drive Cloud Connect (1 TB+ • Data-Saver)**: Stream huge folders directly from your Google Drive with **0 MB phone storage**, 20 KB grid thumbnails, on-demand full-res zoom upgrade, Drive Trash support, and automatic `prismview-curation.json` sync across PC & phone.
- **Privacy Shield (`B`)**: Instant full-screen blur + video pause, with optional auto-blur on tab switch.

## Usage

1. Download or clone this repository.
2. Open `index.html` directly in Chrome, Edge, or any modern browser (or serve locally via `npx serve .` for full File System Access API support including 1-click reconnect and opt-in disk delete).
3. Click **Open Media Folder** (or drag & drop any folder onto the window).

*This repository contains no media files — everything stays 100% private on your local device.*
