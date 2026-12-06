import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import {
  mimeForPath, safeResolveUnderRoot, parseByteRange,
  isAllowedAudioFilename, sanitizeSoundFilename
} from "../src/serverHelpers.js";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("serverHelpers — MIME, path confinement & HTTP 206 ranges", () => {
  it("resolves accurate MIME types for media and static assets", () => {
    assert.equal(mimeForPath("photo.JPG"), "image/jpeg");
    assert.equal(mimeForPath("clip.mp4"), "video/mp4");
    assert.equal(mimeForPath("anim.webp"), "image/webp");
    assert.equal(mimeForPath("index.html"), "text/html; charset=utf-8");
    assert.equal(mimeForPath("src/app.js"), "text/javascript; charset=utf-8");
    assert.equal(mimeForPath("unknown.bin"), "application/octet-stream");
  });

  it("blocks directory traversal, null bytes, absolute & sibling-prefix escapes", () => {
    const root = path.resolve(os.tmpdir(), "prismview_jail");
    assert.equal(safeResolveUnderRoot(root, ""), null);
    assert.equal(safeResolveUnderRoot(root, "../package.json"), null);
    assert.equal(safeResolveUnderRoot(root, "sub/../../secret.jpg"), null);
    assert.equal(safeResolveUnderRoot(root, "a\\..\\..\\b.jpg"), null);
    assert.equal(safeResolveUnderRoot(root, "photo.jpg\0.png"), null);
    assert.equal(safeResolveUnderRoot(root, "/etc/passwd"), null);
    assert.equal(safeResolveUnderRoot(root, "C:/Windows/win.ini"), null);
    assert.equal(safeResolveUnderRoot(root, "\\\\evil\\share\\file.jpg"), null);
    assert.equal(safeResolveUnderRoot(root, "./photo.jpg"), null);

    const ok = safeResolveUnderRoot(root, "trips/2026/beach.jpg");
    assert.equal(ok, path.join(root, "trips", "2026", "beach.jpg"));
  });

  it("parses RFC 7233 byte ranges for video seeking", () => {
    assert.deepEqual(parseByteRange("bytes=0-99", 1000), { start: 0, end: 99, length: 100 });
    assert.deepEqual(parseByteRange("bytes=500-", 1000), { start: 500, end: 999, length: 500 });
    assert.deepEqual(parseByteRange("bytes=-200", 1000), { start: 800, end: 999, length: 200 });
    assert.deepEqual(parseByteRange("bytes=900-5000", 1000), { start: 900, end: 999, length: 100 });
    assert.deepEqual(parseByteRange("bytes=1000-1200", 1000), { invalid: true });
    assert.deepEqual(parseByteRange("bytes=600-200", 1000), { invalid: true });
    assert.equal(parseByteRange("items=0-5", 1000), null);
    assert.equal(parseByteRange("bytes=-", 1000), null);
  });

  it("validates and sanitizes custom audio filenames", () => {
    assert.equal(isAllowedAudioFilename("rain.mp3"), true);
    assert.equal(isAllowedAudioFilename("chill.WAV"), true);
    assert.equal(isAllowedAudioFilename("script.js"), false);
    assert.equal(sanitizeSoundFilename("../evil.mp3"), "evil.mp3");
    assert.equal(sanitizeSoundFilename("bad.exe"), null);
    assert.equal(sanitizeSoundFilename(".hidden.mp3"), null);
  });

  it("passes Node syntax check on server.js", () => {
    execFileSync(process.execPath, ["--check", path.join(ROOT, "server.js")], { stdio: "pipe" });
  });
});

describe("server.js live HTTP smoke test", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pv-server-test-"));
  const port = 34500 + Math.floor(Math.random() * 1000);
  const base = `http://127.0.0.1:${port}`;
  let child = null;

  after(async () => {
    if (child && !child.killed) {
      child.kill("SIGTERM");
    }
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it("serves health, index, HTTP 206 media streaming, curation sync, safe trash & blocks escapes", async () => {
    // Seed temp media folder
    await fsp.mkdir(path.join(tmpDir, "album"), { recursive: true });
    await fsp.mkdir(path.join(tmpDir, "_prismview_trash"), { recursive: true });
    await fsp.writeFile(path.join(tmpDir, "album", "clip.mp4"), Buffer.from("0123456789"));
    await fsp.writeFile(path.join(tmpDir, ".hidden.jpg"), Buffer.from("ignored"));
    await fsp.writeFile(path.join(tmpDir, "_prismview_trash", "old.jpg"), Buffer.from("ignored"));

    child = spawn(process.execPath, [path.join(ROOT, "server.js"), tmpDir], {
      env: { ...process.env, PRISMVIEW_PORT: String(port), PRISMVIEW_HOST: "127.0.0.1" },
      stdio: ["ignore", "pipe", "pipe"]
    });

    // Wait for server to report ready
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Server startup timed out")), 6000);
      child.stdout.on("data", (buf) => {
        if (buf.toString().includes("PrismView Private Server running")) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Server exited early with code ${code}`));
      });
    });

    // 1. Health check
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.mediaExists, true);

    // 2. Index ignores hidden files & trash
    const idx = await (await fetch(`${base}/api/index`)).json();
    assert.equal(idx.items.length, 1);
    assert.equal(idx.items[0].relPath, "album/clip.mp4");

    // 3. HTTP 206 Partial Content Range streaming
    const rangeRes = await fetch(`${base}/api/media?path=${encodeURIComponent("album/clip.mp4")}`, {
      headers: { Range: "bytes=2-5" }
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get("content-range"), "bytes 2-5/10");
    assert.equal(await rangeRes.text(), "2345");

    // 4. Security: path traversal & non-allowlisted static files blocked
    const escapeRes = await fetch(`${base}/api/media?path=${encodeURIComponent("../package.json")}`);
    assert.equal(escapeRes.status, 400);
    const pkgRes = await fetch(`${base}/package.json`);
    assert.equal(pkgRes.status, 404);
    const indexHtmlRes = await fetch(`${base}/`);
    assert.equal(indexHtmlRes.status, 200);
    assert.equal(indexHtmlRes.headers.get("x-frame-options"), "DENY");

    // 5. Curation JSON round-trip
    const saveRes = await fetch(`${base}/api/curation`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app: "PrismView", version: 2, favorites: ["album/clip.mp4"], curation: [] })
    });
    assert.equal(saveRes.status, 200);
    const loadedCur = await (await fetch(`${base}/api/curation`)).json();
    assert.deepEqual(loadedCur.favorites, ["album/clip.mp4"]);

    // 6. Custom sound upload, list, range stream & delete
    const upSound = await fetch(`${base}/api/sounds?name=${encodeURIComponent("ocean.mp3")}`, {
      method: "POST",
      headers: { "Content-Type": "audio/mpeg" },
      body: Buffer.from("ID3FAKEAUDIO")
    });
    assert.equal(upSound.status, 200);
    const soundList = await (await fetch(`${base}/api/sounds`)).json();
    assert.equal(soundList.sounds.length, 1);
    assert.equal(soundList.sounds[0].name, "ocean");
    const streamSound = await fetch(`${base}/api/sounds/ocean.mp3`);
    assert.equal(streamSound.status, 200);
    assert.equal(await streamSound.text(), "ID3FAKEAUDIO");
    const delSound = await fetch(`${base}/api/sounds/ocean.mp3`, { method: "DELETE" });
    assert.equal(delSound.status, 200);

    // 7. Thumbnail endpoint blocks traversal and serves valid fallback for small files
    const badThumb = await fetch(`${base}/api/thumb?path=${encodeURIComponent("../package.json")}`);
    assert.equal(badThumb.status, 400);

    // 8. Safe trash move into _prismview_trash/
    const delRes = await fetch(`${base}/api/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths: ["album/clip.mp4"], permanent: false })
    });
    const delJson = await delRes.json();
    assert.equal(delJson.ok, true);
    assert.equal(delJson.deleted, 1);
    assert.equal(fs.existsSync(path.join(tmpDir, "album", "clip.mp4")), false);
    const trashed = fs.readdirSync(path.join(tmpDir, "_prismview_trash"));
    assert.ok(trashed.some((f) => f.endsWith("_clip.mp4")));
  });
});
