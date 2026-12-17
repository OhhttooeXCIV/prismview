#!/usr/bin/env node
// PrismView Private Streaming Server
// Zero dependencies • Tailscale & LAN ready • Cached Fast Thumbnails • HTTP 206 Range Video • Custom Sounds

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const gzipAsync = promisify(zlib.gzip);
import { detectType } from "./src/utils.js";
import {
  mimeForPath, safeResolveUnderRoot, parseByteRange,
  isAllowedAudioFilename, sanitizeSoundFilename
} from "./src/serverHelpers.js";
import { getOrCreateThumbnail, warmupThumbWorkers, shutdownThumbWorkers } from "./src/thumbWorker.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = __dirname;
const PORT = Number(process.env.PRISMVIEW_PORT || 3131);
const HOST = process.env.PRISMVIEW_HOST || "0.0.0.0";
const MEDIA_ROOT = path.resolve(process.argv[2] || process.env.PRISMVIEW_MEDIA_DIR || path.join(APP_ROOT, "media"));
const TRASH_DIR_NAME = "_prismview_trash";
const SOUNDS_DIR_NAME = "_prismview_sounds";
const THUMBS_DIR_NAME = ".prismview_thumbs";
const CURATION_FILE = "prismview-curation.json";

const ALLOWED_STATIC_PREFIXES = ["index.html", "styles/", "src/"];
const IGNORED_DIRS = new Set([TRASH_DIR_NAME, SOUNDS_DIR_NAME, THUMBS_DIR_NAME]);
const FAVICON_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#10131d"/><polygon points="16,4 4,10 16,16 28,10" fill="#7c5cff"/><polyline points="4,22 16,28 28,22" fill="none" stroke="#38bdf8" stroke-width="2.5"/><polyline points="4,16 16,22 28,16" fill="none" stroke="#a78bfa" stroke-width="2.5"/></svg>',
  "utf8"
);

let cachedIndex = null;
let cachedIndexJson = null;
let cachedIndexGzip = null;
let cachedAt = 0;
let scanPromise = null;

async function scanMediaRoot() {
  if (scanPromise) return scanPromise;
  scanPromise = (async () => {
    const items = [];
    if (!fs.existsSync(MEDIA_ROOT)) {
      return { folderName: path.basename(MEDIA_ROOT), items: [], scannedAt: Date.now() };
    }

    // Pure readdir scan (ZERO per-file stat() calls — indexes 25,000+ files in < 300ms!)
    async function walk(dir, relBase) {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      const subDirs = [];
      for (const ent of entries) {
        const name = ent.name;
        if (name.startsWith(".") || IGNORED_DIRS.has(name)) continue;
        const rel = relBase ? `${relBase}/${name}` : name;
        if (ent.isDirectory()) {
          subDirs.push([path.join(dir, name), rel]);
        } else if (ent.isFile()) {
          const type = detectType(name);
          if (type) {
            items.push({
              name,
              relPath: rel,
              type,
              size: null,
              mtime: null
            });
          }
        }
      }
      for (const [subFull, subRel] of subDirs) {
        await walk(subFull, subRel);
      }
    }

    await walk(MEDIA_ROOT, "");

    cachedIndex = {
      folderName: path.basename(MEDIA_ROOT) || "media",
      mediaRoot: MEDIA_ROOT,
      items,
      scannedAt: Date.now()
    };
    cachedIndexJson = Buffer.from(JSON.stringify(cachedIndex), "utf8");
    cachedIndexGzip = await gzipAsync(cachedIndexJson, { level: 5 });
    cachedAt = Date.now();
    return cachedIndex;
  })().finally(() => {
    scanPromise = null;
  });

  return scanPromise;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(body);
}

function readRawBody(req, maxBytes = 40 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) { req.destroy(); reject(new Error("Body too large")); return; }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJsonBody(req, maxBytes = 8 * 1024 * 1024) {
  const buf = await readRawBody(req, maxBytes);
  try {
    return JSON.parse(buf.toString("utf8") || "{}");
  } catch {
    throw new Error("Invalid JSON");
  }
}

async function streamFileWithRanges(req, res, fullPath, opts = {}) {
  let stat;
  try {
    stat = await fsp.stat(fullPath);
    if (!stat.isFile()) { res.writeHead(404); res.end("Not found"); return; }
  } catch {
    res.writeHead(404); res.end("Not found"); return;
  }

  const mime = opts.contentType || mimeForPath(fullPath);
  const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, { ETag: etag });
    res.end();
    return;
  }

  const baseHeaders = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": opts.cacheControl || "private, max-age=86400",
    "ETag": etag,
    "X-Content-Type-Options": "nosniff"
  };

  if (req.headers.range) {
    const r = parseByteRange(req.headers.range, stat.size);
    if (!r || r.invalid) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...baseHeaders,
      "Content-Range": `bytes ${r.start}-${r.end}/${stat.size}`,
      "Content-Length": r.length
    });
    fs.createReadStream(fullPath, { start: r.start, end: r.end }).pipe(res);
    return;
  }

  res.writeHead(200, { ...baseHeaders, "Content-Length": stat.size });
  fs.createReadStream(fullPath).pipe(res);
}

async function handleMediaStream(req, res, relPath) {
  const fullPath = safeResolveUnderRoot(MEDIA_ROOT, relPath);
  if (!fullPath) { res.writeHead(400); res.end("Bad path"); return; }
  return streamFileWithRanges(req, res, fullPath);
}

async function handleThumbStream(req, res, relPath, maxW) {
  const fullPath = safeResolveUnderRoot(MEDIA_ROOT, relPath);
  if (!fullPath) { res.writeHead(400); res.end("Bad path"); return; }

  let stat;
  try {
    stat = await fsp.stat(fullPath);
    if (!stat.isFile()) { res.writeHead(404); res.end("Not found"); return; }
  } catch {
    res.writeHead(404); res.end("Not found"); return;
  }

  const thumbDir = path.join(MEDIA_ROOT, THUMBS_DIR_NAME);
  const thumbPath = await getOrCreateThumbnail(thumbDir, relPath, fullPath, stat, maxW);
  if (thumbPath) {
    return streamFileWithRanges(req, res, thumbPath, {
      contentType: "image/jpeg",
      cacheControl: "private, max-age=31536000, immutable"
    });
  }

  // Fallback for already-small images, GIFs, WebP, or non-Windows hosts
  return streamFileWithRanges(req, res, fullPath, {
    cacheControl: "private, max-age=86400"
  });
}

export default async function handleRequest(req, res) {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(url.pathname);

    // Inline SVG favicon (prevents 404 console error in browsers)
    if (pathname === "/favicon.ico" && req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "image/svg+xml",
        "Content-Length": FAVICON_SVG.length,
        "Cache-Control": "public, max-age=86400"
      });
      res.end(FAVICON_SVG);
      return;
    }

    // Health check
    if (pathname === "/api/health" && req.method === "GET") {
      return sendJson(res, 200, {
        ok: true,
        folderName: path.basename(MEDIA_ROOT) || "media",
        mediaExists: fs.existsSync(MEDIA_ROOT),
        cachedCount: cachedIndex ? cachedIndex.items.length : null,
        thumbsEnabled: process.platform === "win32"
      });
    }

    // Fast gzip-compressed media index
    if (pathname === "/api/index" && req.method === "GET") {
      const refresh = url.searchParams.get("refresh") === "1";
      if (!cachedIndex || refresh || Date.now() - cachedAt > 120000) {
        await scanMediaRoot();
      }
      const acceptEnc = String(req.headers["accept-encoding"] || "");
      if (cachedIndexGzip && acceptEnc.includes("gzip")) {
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Encoding": "gzip",
          "Content-Length": cachedIndexGzip.length,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        });
        res.end(cachedIndexGzip);
        return;
      }
      const buf = cachedIndexJson || Buffer.from(JSON.stringify(cachedIndex || { items: [] }), "utf8");
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": buf.length,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      res.end(buf);
      return;
    }

    // Fast cached thumbnail endpoint (15-25 KB JPEG instead of 5-15 MB originals!)
    if (pathname === "/api/thumb" && req.method === "GET") {
      const rel = url.searchParams.get("path") || "";
      const w = Number(url.searchParams.get("w") || 420);
      return handleThumbStream(req, res, rel, w);
    }

    // Full-resolution media streaming with HTTP 206 Range support
    if (pathname === "/api/media" && req.method === "GET") {
      const rel = url.searchParams.get("path") || "";
      return handleMediaStream(req, res, rel);
    }

    // Custom Sounds endpoints (_prismview_sounds/)
    if (pathname === "/api/sounds" && req.method === "GET") {
      const soundsDir = path.join(MEDIA_ROOT, SOUNDS_DIR_NAME);
      const list = [];
      try {
        const entries = await fsp.readdir(soundsDir, { withFileTypes: true });
        for (const ent of entries) {
          if (!ent.isFile() || !isAllowedAudioFilename(ent.name)) continue;
          const st = await fsp.stat(path.join(soundsDir, ent.name));
          list.push({
            id: `srv_${ent.name}`,
            filename: ent.name,
            name: ent.name.replace(/\.[^.]+$/, ""),
            url: `./api/sounds/${encodeURIComponent(ent.name)}`,
            size: st.size,
            source: "server"
          });
        }
      } catch {}
      return sendJson(res, 200, { sounds: list });
    }

    if (pathname === "/api/sounds" && req.method === "POST") {
      const rawName = url.searchParams.get("name") || "";
      const cleanName = sanitizeSoundFilename(rawName);
      if (!cleanName) return sendJson(res, 400, { ok: false, error: "Invalid audio filename" });
      const buf = await readRawBody(req, 40 * 1024 * 1024);
      if (!buf.length) return sendJson(res, 400, { ok: false, error: "Empty audio file" });
      const soundsDir = path.join(MEDIA_ROOT, SOUNDS_DIR_NAME);
      await fsp.mkdir(soundsDir, { recursive: true });
      const dst = safeResolveUnderRoot(soundsDir, cleanName);
      if (!dst) return sendJson(res, 400, { ok: false, error: "Bad sound path" });
      await fsp.writeFile(dst, buf);
      return sendJson(res, 200, {
        ok: true,
        sound: {
          id: `srv_${cleanName}`,
          filename: cleanName,
          name: cleanName.replace(/\.[^.]+$/, ""),
          url: `./api/sounds/${encodeURIComponent(cleanName)}`,
          size: buf.length,
          source: "server"
        }
      });
    }

    if (pathname.startsWith("/api/sounds/")) {
      const filename = pathname.slice("/api/sounds/".length);
      const cleanName = sanitizeSoundFilename(filename);
      if (!cleanName) { res.writeHead(400); res.end("Bad sound path"); return; }
      const soundsDir = path.join(MEDIA_ROOT, SOUNDS_DIR_NAME);
      const full = safeResolveUnderRoot(soundsDir, cleanName);
      if (!full) { res.writeHead(400); res.end("Bad sound path"); return; }

      if (req.method === "GET") {
        return streamFileWithRanges(req, res, full, { cacheControl: "private, max-age=86400" });
      }
      if (req.method === "DELETE") {
        try {
          await fsp.unlink(full);
          return sendJson(res, 200, { ok: true });
        } catch {
          return sendJson(res, 404, { ok: false, error: "Not found" });
        }
      }
    }

    // Curation JSON sync
    if (pathname === "/api/curation" && req.method === "GET") {
      const cPath = path.join(MEDIA_ROOT, CURATION_FILE);
      try {
        const raw = await fsp.readFile(cPath, "utf8");
        return sendJson(res, 200, JSON.parse(raw));
      } catch {
        return sendJson(res, 200, { app: "PrismView", version: 2, favorites: [], curation: [] });
      }
    }

    if (pathname === "/api/curation" && req.method === "POST") {
      const body = await readJsonBody(req);
      const cPath = path.join(MEDIA_ROOT, CURATION_FILE);
      await fsp.mkdir(MEDIA_ROOT, { recursive: true });
      await fsp.writeFile(cPath, JSON.stringify(body, null, 2), "utf8");
      return sendJson(res, 200, { ok: true });
    }

    // Safe Trash / Delete
    if (pathname === "/api/delete" && req.method === "POST") {
      const body = await readJsonBody(req);
      const paths = Array.isArray(body.paths) ? body.paths : [];
      const permanent = !!body.permanent;
      const trashRoot = path.join(MEDIA_ROOT, TRASH_DIR_NAME);
      let deleted = 0, failed = 0;

      for (const rel of paths) {
        const full = safeResolveUnderRoot(MEDIA_ROOT, rel);
        if (!full) { failed++; continue; }
        try {
          if (permanent) {
            await fsp.unlink(full);
          } else {
            await fsp.mkdir(trashRoot, { recursive: true });
            const dest = path.join(trashRoot, `${Date.now()}_${path.basename(full)}`);
            await fsp.rename(full, dest);
          }
          deleted++;
        } catch {
          failed++;
        }
      }
      cachedIndex = null;
      cachedIndexJson = null;
      cachedIndexGzip = null;
      return sendJson(res, 200, { ok: true, deleted, failed, permanent });
    }

    // Static app files (strictly allowlisted to index.html, styles/, src/)
    const relStatic = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const allowed = ALLOWED_STATIC_PREFIXES.some((p) => relStatic === p || relStatic.startsWith(p));
    if (!allowed) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const staticPath = safeResolveUnderRoot(APP_ROOT, relStatic);
    if (!staticPath || !fs.existsSync(staticPath)) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const buf = await fsp.readFile(staticPath);
    res.writeHead(200, {
      "Content-Type": mimeForPath(staticPath),
      "Content-Length": buf.length,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer"
    });
    res.end(buf);
  } catch (err) {
    res.writeHead(500);
    res.end("Server error");
    console.error(err);
  }
}

const server = http.createServer(handleRequest);

function cleanupAndExit() {
  shutdownThumbWorkers();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on("SIGINT", cleanupAndExit);
process.on("SIGTERM", cleanupAndExit);

function printServerBanner(port) {
  console.log(`\n  PrismView Private Server running!`);
  console.log(`  Media folder : ${MEDIA_ROOT}`);
  console.log(`  Local PC URL : http://localhost:${port}`);

  const nets = os.networkInterfaces();
  const tailscaleIps = [];
  const lanIps = [];
  for (const list of Object.values(nets)) {
    for (const iface of list || []) {
      if (iface.family !== "IPv4" || iface.internal) continue;
      if (iface.address.startsWith("100.")) tailscaleIps.push(iface.address);
      else lanIps.push(iface.address);
    }
  }
  for (const ip of tailscaleIps) console.log(`  Tailscale URL: http://${ip}:${port}  (private VPN — open on your phone!)`);
  for (const ip of lanIps) console.log(`  Home Wi-Fi   : http://${ip}:${port}`);
  console.log("");
}

let activePort = PORT;
let portRetries = 0;

server.on("error", async (err) => {
  if (err && err.code === "EADDRINUSE") {
    // Check if PrismView itself is already running on this port
    try {
      const probe = await fetch(`http://127.0.0.1:${activePort}/api/health`);
      if (probe.ok) {
        const info = await probe.json();
        if (info && info.ok) {
          console.log(`\n  PrismView is ALREADY running on port ${activePort} (${info.folderName || "media"})!`);
          printServerBanner(activePort);
          console.log("  Your browser is opening now — you can safely close this duplicate window.\n");
          process.exit(0);
        }
      }
    } catch {}

    // Another app owns this port — try next port up to 10 times
    if (portRetries < 10) {
      portRetries++;
      activePort++;
      console.log(`  Port ${activePort - 1} is busy with another app — trying port ${activePort}...`);
      server.listen(activePort, HOST);
      return;
    }
  }
  console.error("  Server failed to start:", err.message || err);
  process.exit(1);
});

if (!process.env.VERCEL) server.listen(activePort, HOST, () => {
  printServerBanner(activePort);

  // Pre-warm media index & thumbnail workers in background for real libraries
  if (fs.existsSync(MEDIA_ROOT)) {
    scanMediaRoot().then((idx) => {
      if (process.env.PRISMVIEW_NO_WARMUP !== "1" && idx && idx.items.length >= 20) {
        warmupThumbWorkers();
      }
    }).catch(() => {});
  }
});
