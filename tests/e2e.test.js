// Full-Suite Mobile-Emulated Headless Chromium E2E Test (Zero npm dependencies — native Node 24 WebSocket + CDP)
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");

function findBrowserBinary() {
  const candidates = process.platform === "win32"
    ? [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
      ]
    : [
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function connectCDP(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let seq = 0;
    const pending = new Map();
    const listeners = new Map();
    ws.onopen = () => resolve({
      send(method, params = {}) {
        const id = ++seq;
        ws.send(JSON.stringify({ id, method, params }));
        return new Promise((res, rej) => pending.set(id, { res, rej }));
      },
      on(event, fn) {
        if (!listeners.has(event)) listeners.set(event, []);
        listeners.get(event).push(fn);
      },
      close() { ws.close(); }
    });
    ws.onerror = reject;
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message));
        else p.res(msg.result);
      } else if (msg.method && listeners.has(msg.method)) {
        for (const fn of listeners.get(msg.method)) fn(msg.params);
      }
    };
  });
}

const BROWSER_BIN = findBrowserBinary();

describe("Full-Suite Mobile-Emulated E2E (390x844 Touch • 2,500-file library)", { skip: !BROWSER_BIN }, () => {
  const tmpMedia = fs.mkdtempSync(path.join(os.tmpdir(), "pv-e2e-media-"));
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), "pv-e2e-chrome-"));
  const serverPort = 35500 + Math.floor(Math.random() * 1000);
  let serverProc = null;
  let browserProc = null;
  let cdp = null;

  after(async () => {
    try { cdp?.close(); } catch {}
    if (browserProc && !browserProc.killed) browserProc.kill("SIGTERM");
    if (serverProc && !serverProc.killed) serverProc.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 300));
    await fsp.rm(tmpMedia, { recursive: true, force: true }).catch(() => {});
    await fsp.rm(tmpProfile, { recursive: true, force: true }).catch(() => {});
  });

  it("loads 2,500 files on mobile with zero errors, fast clicks, working blocking loader, sound stop & custom sounds", async () => {
    // 1. Seed 2,500 files, including a photo, an animated GIF, a playable WebM, and invalid video data.
    const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");
    const tinyGif = Buffer.from(
      "R0lGODlhEAAYAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAEAAYAAAIIgABCBxIsKDBgwgT" +
      "KlzIsKHDhxAjSpxIsaLFixgzatxoMCAAIfkEAQoAAQAsAAAAABAAGACBAAD/AAAAAAAAAAAACCIAAQgcSLCgwYMIEypcyLChw4cQ" +
      "I0qcSLGixYsYM2rcaDAgADs=", "base64"
    );
    const tinyVideo = Buffer.from(
      "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAJJEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZU" +
      "rmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggIz7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
      "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxM" +
      "YXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAj0AAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WIQSkL/g6JtqqcgQAitZyDdW5k" +
      "iIEAhoVWX1ZQOIOBASPjg4QO5rKA4JCwgSC6gUCagQJVsIRVuYEBElTDZ/tzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYxLjcu" +
      "MTAzc3PWY8CLY8WIQSkL/g6JtqpnyKFFo4dFTkNPREVSRIeUTGF2YzYxLjE5LjEwMSBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAw" +
      "OjAwOjAxLjAwMDAwMDAwMAAfQ7Z1QIrngQCjwIEAAIBQAwCdASogAEAAAEcIhYWIhYSIAgICdaoD+AP6AgeEh3za5QD+/W7z/+OZ" +
      "NzDE/45t//FhPA4oyP/xUQCjlYEA+gCxAQAFEKwAGAAYWC/0AAiUAKOVgQH0ALEBAAUQrAAYABhYL/QACJQAo5WBAu4AsQEABRCs" +
      "ABgAGFgv9AAIlAAcU7trkbuPs4EAt4r3gQHxggGj8IED", "base64"
    );
    const subA = path.join(tmpMedia, "Trip_2026");
    const subB = path.join(tmpMedia, "Studio_Clips");
    await fsp.mkdir(subA, { recursive: true });
    await fsp.mkdir(subB, { recursive: true });

    const writes = [];
    for (let i = 0; i < 2449; i++) {
      const dir = i % 2 === 0 ? subA : subB;
      writes.push(fsp.writeFile(path.join(dir, `photo_20261205_${String(i).padStart(5, "0")}.png`), tinyPng));
      if (writes.length >= 200) await Promise.all(writes.splice(0, writes.length));
    }
    writes.push(fsp.writeFile(path.join(subA, "animation.gif"), tinyGif));
    writes.push(fsp.writeFile(path.join(subB, "clip_00000.webm"), tinyVideo));
    for (let i = 1; i < 50; i++) {
      writes.push(fsp.writeFile(path.join(subB, `clip_${String(i).padStart(3, "0")}.mp4`), Buffer.from("00000000")));
    }
    await Promise.all(writes);

    // 2. Start live PrismView Private Server
    serverProc = spawn(process.execPath, [path.join(ROOT, "server.js"), tmpMedia], {
      env: { ...process.env, PRISMVIEW_PORT: String(serverPort), PRISMVIEW_HOST: "127.0.0.1", PRISMVIEW_NO_WARMUP: "1" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("server timeout")), 8000);
      serverProc.stdout.on("data", (d) => {
        if (d.toString().includes("PrismView Private Server running")) {
          clearTimeout(t);
          resolve();
        }
      });
    });

    // 3. Launch headless Chromium with mobile touch emulation
    browserProc = spawn(BROWSER_BIN, [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--autoplay-policy=no-user-gesture-required",
      "--remote-debugging-port=0",
      `--user-data-dir=${tmpProfile}`,
      "about:blank"
    ], { stdio: ["ignore", "ignore", "pipe"] });
    let startupError;
    let browserStderr = "";
    browserProc.on("error", error => { startupError = error; });
    browserProc.stderr.setEncoding("utf8").on("data", chunk => {
      browserStderr = (browserStderr + chunk).slice(-4000);
    });

    let wsUrl = null;
    const debugPortFile = path.join(tmpProfile, "DevToolsActivePort");
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline && !startupError && browserProc.exitCode === null && browserProc.signalCode === null) {
      try {
        const [port] = (await fsp.readFile(debugPortFile, "utf8")).split(/\r?\n/);
        const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) {
          const tabs = await r.json();
          const page = tabs.find((t) => t.type === "page");
          if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(wsUrl, `Chromium CDP should be reachable (exit ${browserProc.exitCode}, signal ${browserProc.signalCode})\n${startupError ?? browserStderr}`);

    cdp = await connectCDP(wsUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 3,
      mobile: true
    });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });

    const exceptions = [];
    const consoleErrors = [];
    const httpErrors = [];
    cdp.on("Runtime.exceptionThrown", (p) => exceptions.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text));
    cdp.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error") consoleErrors.push((p.args || []).map((a) => a.value ?? a.description ?? "").join(" "));
    });
    cdp.on("Network.responseReceived", (p) => {
      if (p.response.status >= 400) httpErrors.push(`${p.response.status} ${p.response.url}`);
    });

    const evalJS = async (expr) => {
      const r = await cdp.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result?.value;
    };

    const assertNoOverflow = async (label) => {
      const ov = await evalJS(`(() => {
        const W = window.innerWidth;
        const doc = document.documentElement.scrollWidth - W;
        const body = document.body.scrollWidth - W;
        const clipped = [];
        const containers = [
          ".app", ".top", ".top-actions", ".gallery-toolbar", ".toolbar-row",
          ".nav", ".bottom", ".v-top", ".v-top-actions", ".v-dock",
          ".wall-dock", ".triage-top", ".triage-controls", ".compare-top", ".batch-bar",
          "dialog[open]"
        ];
        for (const sel of containers) {
          for (const el of document.querySelectorAll(sel)) {
            const cs = getComputedStyle(el);
            if (cs.display === "none" || cs.visibility === "hidden") continue;
            if (el.closest(".screen") && !el.closest(".screen.active")) continue;
            if (el.closest(".wall-overlay") && !el.closest(".wall-overlay.show")) continue;
            if (el.closest(".triage-overlay") && !el.closest(".triage-overlay.show")) continue;
            if (el.closest(".compare-view") && !el.closest(".compare-view.show")) continue;
            if (el.classList.contains("batch-bar") && !el.classList.contains("show")) continue;
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            if (r.right > W + 2 || r.left < -2) {
              clipped.push({ sel, id: el.id || el.tagName, left: Math.round(r.left), right: Math.round(r.right), W });
            }
          }
        }
        const topEl = document.querySelector(".top");
        const topW = topEl ? Math.round(topEl.clientWidth) : W;
        return { doc, body, topW, W, clipped };
      })()`);
      assert.ok(ov.doc <= 0 && ov.body <= 0, `Horizontal overflow on ${label}: ${JSON.stringify(ov)}`);
      assert.ok(ov.topW <= ov.W + 1, `Top bar blew out viewport on ${label}: ${JSON.stringify(ov)}`);
      assert.deepEqual(ov.clipped, [], `Clipped elements on ${label}: ${JSON.stringify(ov.clipped)}`);
    };

    // 4. Open app, accept 18+ gate, wait for Private Server banner
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${serverPort}` });
    await evalJS(`(async () => {
      for (let i = 0; i < 40; i++) {
        if (document.getElementById('serverBanner')?.classList.contains('show')) return true;
        await new Promise(r => setTimeout(r, 150));
      }
      throw new Error('Private Server banner did not appear');
    })()`);
    const gateClosed = await evalJS(`(() => {
      document.getElementById('gateYes')?.click();
      return !document.getElementById('gateDialog')?.open;
    })()`);
    assert.equal(gateClosed, true, "18+ gate dialog must close when clicking #gateYes");
    await assertNoOverflow("home");

    // 5. Click Stream Library — verify blocking loader appears & all 2,500 files load swiftly
    const loadInfo = await evalJS(`(async () => {
      const t0 = performance.now();
      document.getElementById('serverLoadBtn').click();
      const loaderSeen = document.getElementById('busyOverlay').classList.contains('show');
      for (let i = 0; i < 120; i++) {
        const active = document.getElementById('screenGallery').classList.contains('active');
        const busy = document.getElementById('busyOverlay').classList.contains('show');
        const tiles = document.querySelectorAll('#mediaGrid .tile').length;
        if (active && !busy && tiles > 0) {
          return { loaderSeen, tiles, stats: document.getElementById('galleryStats').textContent, ms: Math.round(performance.now() - t0) };
        }
        await new Promise(r => setTimeout(r, 50));
      }
      throw new Error('Gallery did not finish loading');
    })()`);
    assert.equal(loadInfo.loaderSeen, true, "Blocking loader must show immediately on Stream Library");
    assert.match(loadInfo.stats, /2,500/);
    assert.ok(loadInfo.ms < 4000, `Loading 2,500 items should be fast, got ${loadInfo.ms}ms`);
    await assertNoOverflow("gallery");

    // Multi-breakpoint responsive sweep on Gallery (320px through 1440px)
    const bps = [
      { label: "gallery_320", w: 320, h: 740, mobile: true, expectedCols: "2" },
      { label: "gallery_360", w: 360, h: 800, mobile: true, expectedCols: "2" },
      { label: "gallery_768", w: 768, h: 1024, mobile: true, expectedCols: "3" },
      { label: "gallery_1440", w: 1440, h: 900, mobile: false, expectedCols: "5" }
    ];
    for (const bp of bps) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: bp.w,
        height: bp.h,
        deviceScaleFactor: bp.mobile ? 2 : 1,
        mobile: bp.mobile
      });
      await new Promise((r) => setTimeout(r, 120));
      await assertNoOverflow(bp.label);
      const cols = await evalJS(`getComputedStyle(document.documentElement).getPropertyValue('--cols').trim()`);
      assert.equal(cols, bp.expectedCols, `Expected --cols=${bp.expectedCols} at ${bp.w}x${bp.h}, got ${cols}`);
    }
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 3,
      mobile: true
    });
    await new Promise((r) => setTimeout(r, 120));

    // 6. Test filter, sort, search & clear speed (< 800ms each with blocking loader dismissing cleanly!)
    const ops = await evalJS(`(async () => {
      const waitIdle = async () => {
        for (let i = 0; i < 80; i++) {
          if (!document.getElementById('busyOverlay').classList.contains('show')) return true;
          await new Promise(r => setTimeout(r, 20));
        }
        throw new Error('busyOverlay stuck open');
      };
      const out = {};

      let t = performance.now();
      document.querySelector('#filterChips .chip[data-filter="video"]').click();
      await waitIdle();
      out.filterVidMs = Math.round(performance.now() - t);
      out.vidCount = document.getElementById('galleryStats').textContent;

      t = performance.now();
      document.querySelector('#filterChips .chip[data-filter="all"]').click();
      await waitIdle();
      out.filterAllMs = Math.round(performance.now() - t);

      t = performance.now();
      const s = document.getElementById('sortSelect');
      s.value = 'name-desc';
      s.dispatchEvent(new Event('change', { bubbles: true }));
      await waitIdle();
      out.sortDescMs = Math.round(performance.now() - t);

      t = performance.now();
      const inp = document.getElementById('searchInput');
      inp.value = '00042';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 240));
      out.searchStats = document.getElementById('galleryStats').textContent;

      t = performance.now();
      document.getElementById('searchClear').click();
      await waitIdle();
      out.clearSearchMs = Math.round(performance.now() - t);
      return out;
    })()`);
    assert.match(ops.vidCount, /50/);
    assert.match(ops.searchStats, /1 item/);
    assert.ok(ops.filterAllMs < 1000, `Filter All took ${ops.filterAllMs}ms`);
    assert.ok(ops.sortDescMs < 1000, `Sort Desc took ${ops.sortDescMs}ms`);
    assert.ok(ops.clearSearchMs < 1000, `Clear Search took ${ops.clearSearchMs}ms`);

    // 7. Test Soundscape instant stop + Top Bar Stop Sound pill + Custom Sound upload/sync
    const soundCheck = await evalJS(`(async () => {
      document.getElementById('settingsBtnTop').click();
      const sel = document.getElementById('optSoundscape');
      sel.value = 'rain';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const topStopVisible = getComputedStyle(document.getElementById('soundStopTopBtn')).display !== 'none';
      const settingsStopVisible = getComputedStyle(document.getElementById('soundStopBtn')).display !== 'none';

      // Click top-bar Stop Sound pill
      document.getElementById('soundStopTopBtn').click();
      const topStopHidden = getComputedStyle(document.getElementById('soundStopTopBtn')).display === 'none';
      const selReset = sel.value === 'off' && document.getElementById('wallSoundSelect').value === 'off';

      // Upload a custom sound via server endpoint and verify API persists it
      const up = await fetch('./api/sounds?name=ambient_test.mp3', {
        method: 'POST',
        headers: { 'Content-Type': 'audio/mpeg' },
        body: new Uint8Array([73, 68, 51, 3, 0, 0, 0, 0, 0, 0])
      });
      const list = await (await fetch('./api/sounds')).json();
      await new Promise(r => setTimeout(r, 50));
      return { topStopVisible, settingsStopVisible, topStopHidden, selReset, uploadOk: up.ok, serverSounds: list.sounds.length };
    })()`);
    await assertNoOverflow("settings");
    await evalJS(`document.getElementById('settingsDialog').close()`);
    assert.deepEqual(soundCheck, {
      topStopVisible: true,
      settingsStopVisible: true,
      topStopHidden: true,
      selReset: true,
      uploadOk: true,
      serverSounds: 1
    });

    // 8. Exercise Viewer, Native Prompt Dialog, Groups, Analytics, Living Wall, Flow Triage, Privacy inert & Command Palette on mobile
    await evalJS(`document.querySelector('#mediaGrid .tile').click()`);
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(await evalJS(`document.getElementById('stage').clientHeight > 0`), true,
      "Opening a gallery tile must give the immersive stage a visible layout row");
    await assertNoOverflow("viewer");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 740, deviceScaleFactor: 2, mobile: true });
    await new Promise((r) => setTimeout(r, 100));
    await assertNoOverflow("viewer_320");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 2, mobile: true });
    await new Promise((r) => setTimeout(r, 100));
    await assertNoOverflow("viewer_360");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await new Promise((r) => setTimeout(r, 100));
    await evalJS(`document.getElementById('infoBtn').click(); document.getElementById('infoBtn').click();`);
    await evalJS(`document.getElementById('adjustBtn').click(); document.getElementById('adjustBtn').click();`);

    // Native <dialog> jump-to-index prompt (replaces window.prompt)
    const target = await evalJS(`(() => {
      const button = document.getElementById('jumpToItem');
      const { width, height } = button.getBoundingClientRect();
      const r = document.getElementById('vSub').getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      return { width, height, x, y, hit: button.contains(document.elementFromPoint(x, y)) };
    })()`);
    assert.ok(target.width >= 44 && target.height >= 44 && target.hit, JSON.stringify(target));
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: target.x, y: target.y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const jumpCheck = await evalJS(`(async () => {
      for (let i = 0; i < 40 && !document.getElementById('appPromptDialog').open; i++) {
        await new Promise(r => setTimeout(r, 25));
      }
      const dlg = document.getElementById('appPromptDialog');
      const opened = dlg.open;
      const inp = document.getElementById('appPromptInput');
      inp.value = '5';
      document.getElementById('appPromptConfirmBtn').click();
      for (let i = 0; i < 40; i++) {
        if (!dlg.open && /^5 \\/ 2,500/.test(document.getElementById('vSub').textContent)) break;
        await new Promise(r => setTimeout(r, 25));
      }
      return { opened, closed: !dlg.open, sub: document.getElementById('vSub').textContent };
    })()`);
    assert.equal(jumpCheck.opened, true, "Native prompt dialog should open");
    assert.equal(jumpCheck.closed, true, "Native prompt dialog should close on submit");
    assert.match(jumpCheck.sub, /^5 \/ 2,500/);

    const waitForViewerMedia = async (selector) => {
      const media = await evalJS(`(async () => {
        for (let i = 0; i < 120; i++) {
          const el = document.querySelector('#mediaWrap ' + ${JSON.stringify(selector)});
          const stage = document.getElementById('stage').getBoundingClientRect();
          if (el && getComputedStyle(el).visibility === 'visible') {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            if (hit === el && r.width >= 1 && r.height >= 1 &&
                r.left >= stage.left - 1 && r.right <= stage.right + 1 &&
                r.top >= stage.top - 1 && r.bottom <= stage.bottom + 1) {
              return {
                width: el.naturalWidth || el.videoWidth,
                height: el.naturalHeight || el.videoHeight,
                aspectRatio: r.width / r.height
              };
            }
          }
          await new Promise(r => setTimeout(r, 25));
        }
        throw new Error('Media never became visible in the fitted stage: ' +
          document.getElementById('viewerStatus').textContent);
      })()`);
      return media;
    };
    const openFixture = async (name) => {
      await evalJS(`(async () => {
        document.getElementById('backToGalleryBtn').click();
        for (let i = 0; i < 40; i++) {
          if (document.getElementById('screenGallery').classList.contains('active')) break;
          await new Promise(r => setTimeout(r, 25));
        }
        const search = document.getElementById('searchInput');
        search.value = ${JSON.stringify(name)};
        search.dispatchEvent(new Event('input', { bubbles: true }));
        for (let i = 0; i < 80; i++) {
          const tile = [...document.querySelectorAll('#mediaGrid .tile')].find(
            tile => tile.querySelector('.tile-caption').textContent === search.value
          );
          if (tile && !document.getElementById('busyOverlay').classList.contains('show')) {
            tile.click();
            return;
          }
          await new Promise(r => setTimeout(r, 25));
        }
        throw new Error('No gallery tile found for ' + search.value);
      })()`);
    };

    assert.deepEqual(await waitForViewerMedia("img"), { width: 1, height: 1, aspectRatio: 1 });
    for (const width of [390, 1280]) {
      const mobile = width === 390;
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width, height: mobile ? 844 : 800, deviceScaleFactor: mobile ? 3 : 1, mobile,
      });
      const geometry = await evalJS(`(() => {
        const byId = id => document.getElementById(id);
        const rect = id => byId(id).getBoundingClientRect();
        const insideViewport = id => {
          const r = rect(id);
          return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth
            && r.top >= 0 && r.bottom <= innerHeight;
        };
        byId('infoBtn').click();
        const infoOpen = byId('infoPanel').matches(':popover-open') && insideViewport('infoPanel');
        const infoBelowToolbar = Math.abs(rect('infoPanel').top - rect('vTop').bottom - 8) < 1;
        byId('adjustBtn').click();
        const switched = byId('adjustPanel').matches(':popover-open') && insideViewport('adjustPanel')
          && byId('infoBtn').getAttribute('aria-expanded') === 'false'
          && !byId('infoPanel').matches(':popover-open');
        byId('closeAdjustPanel').focus();
        byId('closeAdjustPanel').click();
        const restoredFocus = document.activeElement === byId('adjustBtn')
          && byId('adjustBtn').getAttribute('aria-expanded') === 'false';
        byId('twinsBtn').click();
        const twinsOpen = byId('twinsRail').matches(':popover-open') && insideViewport('twinsRail');
        const twinsAboveDock = Math.abs(rect('vBottom').top - rect('twinsRail').bottom - 8) < 1;
        byId('closeTwinsBtn').click();
        return { infoOpen, infoBelowToolbar, switched, restoredFocus, twinsOpen, twinsAboveDock };
      })()`);
      assert.deepEqual(geometry, {
        infoOpen: true, infoBelowToolbar: true, switched: true, restoredFocus: true,
        twinsOpen: true, twinsAboveDock: true,
      }, `Viewer popovers at ${width}px`);
    }
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await openFixture("animation.gif");
    const gif = await waitForViewerMedia("img");
    assert.equal(gif.width, 16);
    assert.equal(gif.height, 24);
    await openFixture("clip_001.mp4");
    const videoError = await evalJS(`(async () => {
      for (let i = 0; i < 120; i++) {
        const status = document.getElementById('viewerStatus');
        if (status.textContent.includes('could not play')) {
          return { visible: !!status.getBoundingClientRect().height, staleMedia: !!document.querySelector('#mediaWrap .stage-media') };
        }
        await new Promise(r => setTimeout(r, 25));
      }
      throw new Error('Failed video never reported a playback error');
    })()`);
    assert.deepEqual(videoError, { visible: true, staleMedia: false });

    await openFixture("clip_00000.webm");
    const viewports = [
      { width: 320, height: 740, mobile: true },
      { width: 844, height: 390, mobile: true },
      { width: 1440, height: 900, mobile: false }
    ];
    for (const viewport of viewports) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 2 });
      await new Promise((r) => setTimeout(r, 120));
      const video = await waitForViewerMedia("video");
      assert.equal(video.width, 32);
      assert.equal(video.height, 64);
      assert.ok(Math.abs(video.aspectRatio - 0.5) < 0.02, "Portrait video must keep its aspect ratio");
      await assertNoOverflow(`video_${viewport.width}x${viewport.height}`);
      if (viewport.mobile) {
        assert.equal(await evalJS(`(() => {
          const stage = document.getElementById('stage').getBoundingClientRect();
          const top = document.getElementById('vTop').getBoundingClientRect();
          const bottom = document.getElementById('vBottom').getBoundingClientRect();
          return stage.top >= top.bottom - 1 && stage.bottom <= bottom.top + 1;
        })()`), true, "Viewer controls must stay outside the fitted media stage on compact screens");
      }
    }
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390, height: 844, deviceScaleFactor: 3, mobile: true
    });
    await new Promise((r) => setTimeout(r, 120));
    const playPoint = await evalJS(`(() => {
      const button = document.getElementById('vidPlayBtn');
      document.querySelector('#mediaWrap video').pause();
      button.scrollIntoView({ inline: 'center', block: 'nearest' });
      const r = button.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      if (!button.contains(document.elementFromPoint(x, y))) throw new Error('Video Play is obscured');
      return { x, y };
    })()`);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [playPoint] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    assert.equal(await evalJS(`(async () => {
      const video = document.querySelector('#mediaWrap video');
      const start = video.currentTime;
      for (let i = 0; i < 40; i++) {
        if (!video.paused && Math.abs(video.currentTime - start) > 0.05) return true;
        await new Promise(r => setTimeout(r, 25));
      }
      return false;
    })()`), true, "Touching Play must advance the video");

    await evalJS(`(async () => {
      document.getElementById('backToGalleryBtn').click();
      for (let i = 0; i < 40; i++) {
        if (document.getElementById('screenGallery').classList.contains('active')) break;
        await new Promise(r => setTimeout(r, 25));
      }
      document.getElementById('searchClear').click();
    })()`);

    await evalJS(`document.getElementById('analyticsBtnTop').click()`);
    await assertNoOverflow("analytics");
    await evalJS(`document.getElementById('analyticsDialog').close()`);

    await evalJS(`document.getElementById('wallBtnTop').click()`);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await evalJS(`document.getElementById('appRoot').inert`), true, "appRoot should be inert under Living Wall");
    await assertNoOverflow("living_wall");
    await evalJS(`document.getElementById('wallExitBtn').click()`);
    assert.equal(await evalJS(`document.getElementById('appRoot').inert`), false, "appRoot should restore interactivity after Living Wall");

    await evalJS(`document.getElementById('triageBtnTop').click()`);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await evalJS(`document.getElementById('appRoot').inert`), true, "appRoot should be inert under Flow Triage");
    await assertNoOverflow("flow_triage");
    await evalJS(`document.getElementById('triageExitBtn').click()`);
    assert.equal(await evalJS(`document.getElementById('appRoot').inert`), false, "appRoot should restore interactivity after Flow Triage");

    await evalJS(`document.getElementById('privacyBtnTop').click()`);
    assert.equal(await evalJS(`document.getElementById('appRoot').inert`), true, "appRoot should be inert under Privacy Curtain");
    await evalJS(`document.getElementById('privacyCurtain').click()`);
    assert.equal(await evalJS(`document.getElementById('appRoot').inert`), false, "appRoot should restore interactivity after Privacy Curtain");

    await evalJS(`document.getElementById('cmdBtnTop').click()`);
    await assertNoOverflow("command_palette");
    await evalJS(`document.getElementById('cmdDialog').close()`);

    // Final Zero-Error Assertions
    assert.deepEqual(exceptions, [], `Uncaught JS exceptions: ${exceptions.join("; ")}`);
    assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join("; ")}`);
    assert.deepEqual(httpErrors, [], `HTTP 4xx/5xx errors: ${httpErrors.join("; ")}`);
  });
});
