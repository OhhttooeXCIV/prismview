#!/usr/bin/env node
// PrismView Private Streaming Server (Zero dependencies • Tailscale & LAN ready • HTTP 206 Range video seeking)
// Usage:
//   npm start                                # serves ./media on port 3000
//   node server.js "G:\My Drive\media"       # serves your Google Drive Desktop Stream folder!
//   PRISMVIEW_PORT=8080 node server.js       # custom port

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { detectType } from "./src/utils.js";
import { mimeForPath, safeResolveUnderRoot, parseByteRange } from "./src/serverHelpers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = __dirname;
const PORT = Number(process.env.PRISMVIEW_PORT || 3000);
const HOST = process.env.PRISMVIEW_HOST || "0.0.0.0";
const MEDIA_ROOT = path.resolve(process.argv[2] || process.env.PRISMVIEW_MEDIA_DIR || path.join(APP_ROOT, "media"));
const TRASH_DIR_NAME = "_prismview_trash";
const CURATION_FILE = "prismview-curation.json";

const ALLOWED_STATIC_PREFIXES = ["index.html", "styles/", "src/"];

let cachedIndex = null;
let cachedAt = 0;

async function scanMediaRoot() {
  const items = [];
  if (!fs.existsSync(MEDIA_ROOT)) {
    return { folderName: path.basename(MEDIA_ROOT), items: [], scannedAt: Date.now() };
  }

  async function walk(dir, relBase) {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const name = ent.name;
      if (name.startsWith(".") || name === TRASH_DIR_NAME) continue;
      const full = path.join(dir, name);
      const rel = relBase ? `${relBase}/${name}` : name;
      if (ent.isDirectory()) {
        await walk(full, rel);
      } else if (ent.isFile()) {
        const type = detectType(name);
        if (!type) continue;
        try {
          const st = await fsp.stat(full);
          items.push({
            name,
            relPath: rel,
            type,
            size: st.size,
            mtime: st.mtimeMs
          });
        } catch {}
      }
    }
  }

  await walk(MEDIA_ROOT, "");
  cachedIndex = {
    folderName: path.basename(MEDIA_ROOT) || "media",
    mediaRoot: MEDIA_ROOT,
    items,
    scannedAt: Date.now()
  };
  cachedAt = Date.now();
  return cachedIndex;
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

function readJsonBody(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) { req.destroy(); reject(new Error("Body too large")); return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

async function handleMediaStream(req, res, relPath) {
  const fullPath = safeResolveUnderRoot(MEDIA_ROOT, relPath);
  if (!fullPath) { res.writeHead(400); res.end("Bad path"); return; }

  let stat;
  try {
    stat = await fsp.stat(fullPath);
    if (!stat.isFile()) { res.writeHead(404); res.end("Not found"); return; }
  } catch {
    res.writeHead(404); res.end("Not found"); return;
  }

  const mime = mimeForPath(fullPath);
  const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, { ETag: etag });
    res.end();
    return;
  }

  const baseHeaders = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=86400",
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

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(url.pathname);

    // API routes
    if (pathname === "/api/health" && req.method === "GET") {
      return sendJson(res, 200, {
        ok: true,
        folderName: path.basename(MEDIA_ROOT) || "media",
        mediaExists: fs.existsSync(MEDIA_ROOT),
        cachedCount: cachedIndex ? cachedIndex.items.length : null
      });
    }

    if (pathname === "/api/index" && req.method === "GET") {
      const refresh = url.searchParams.get("refresh") === "1";
      const data = (!cachedIndex || refresh || Date.now() - cachedAt > 60000)
        ? await scanMediaRoot()
        : cachedIndex;
      return sendJson(res, 200, data);
    }

    if (pathname === "/api/media" && req.method === "GET") {
      const rel = url.searchParams.get("path") || "";
      return handleMediaStream(req, res, rel);
    }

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
});

server.listen(PORT, HOST, () => {
  console.log(`\n  PrismView Private Server running!`);
  console.log(`  Media folder : ${MEDIA_ROOT}`);
  console.log(`  Local PC URL : http://localhost:${PORT}`);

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
  for (const ip of tailscaleIps) console.log(`  Tailscale URL: http://${ip}:${PORT}  (private VPN — open on your phone!)`);
  for (const ip of lanIps) console.log(`  Home Wi-Fi   : http://${ip}:${PORT}`);
  console.log("");
});
