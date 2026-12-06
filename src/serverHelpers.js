// Pure security, MIME, and HTTP Range helpers for PrismView Private Server

import path from "node:path";

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".jfif": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".heic": "image/heic",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".ogg": "video/ogg",
  ".mkv": "video/x-matroska",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".opus": "audio/opus"
};

const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)$/i;

export function isAllowedAudioFilename(name) {
  return AUDIO_EXT_RE.test(String(name || ""));
}

export function sanitizeSoundFilename(name) {
  const base = path.basename(String(name || "")).replace(/[^a-zA-Z0-9._ -]/g, "_").trim();
  if (!base || base.startsWith(".") || !AUDIO_EXT_RE.test(base)) return null;
  return base.slice(0, 120);
}

export function mimeForPath(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  return MIME_MAP[ext] || "application/octet-stream";
}

// Bulletproof path confinement — prevents directory traversal (../, null bytes, drive escape)
export function safeResolveUnderRoot(rootDir, relPath) {
  if (typeof relPath !== "string" || !relPath || relPath.includes("\0")) return null;
  if (path.isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath) || relPath.startsWith("\\\\")) return null;
  const cleaned = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!cleaned || /^[a-zA-Z]:/.test(cleaned)) return null;
  if (cleaned.split("/").some((seg) => seg === ".." || seg === ".")) return null;

  const absRoot = path.resolve(rootDir);
  const absTarget = path.resolve(absRoot, cleaned);
  const prefix = absRoot.endsWith(path.sep) ? absRoot : absRoot + path.sep;
  if (process.platform === "win32") {
    if (!absTarget.toLowerCase().startsWith(prefix.toLowerCase())) return null;
  } else {
    if (!absTarget.startsWith(prefix)) return null;
  }
  return absTarget;
}

// RFC 7233 single-range parser for HTTP 206 video seeking
export function parseByteRange(rangeHeader, fileSize) {
  if (!rangeHeader || !Number.isFinite(fileSize) || fileSize <= 0) return null;
  const m = String(rangeHeader).match(/^bytes=(\d*)-(\d*)$/i);
  if (!m) return null;
  const [, rawStart, rawEnd] = m;
  if (!rawStart && !rawEnd) return null;

  let start, end;
  if (!rawStart) {
    // Suffix range: bytes=-500
    const suffix = parseInt(rawEnd, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, fileSize - suffix);
    end = fileSize - 1;
  } else {
    start = parseInt(rawStart, 10);
    end = rawEnd ? parseInt(rawEnd, 10) : fileSize - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || end < start) {
    return { invalid: true };
  }
  end = Math.min(end, fileSize - 1);
  return { start, end, length: end - start + 1 };
}
