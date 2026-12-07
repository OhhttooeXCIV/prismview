// Pure formatting, path, series, timeline, color, and Google Drive URL helpers

import { EXT_IMAGE, EXT_GIF, EXT_VIDEO } from "./config.js";

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const normPath = (p) => String(p || "").replace(/\\/g, "/");

export function fmtBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
}

export function fmtSec(s) {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const r = (s % 60).toFixed(1).padStart(4, "0");
  return `${m}:${r}`;
}

export function detectType(name) {
  const low = String(name || "").toLowerCase();
  if (EXT_VIDEO.test(low)) return "video";
  if (EXT_GIF.test(low)) return "gif";
  if (EXT_IMAGE.test(low)) return "image";
  return null;
}

export function extractFolderKey(relPath) {
  const parts = normPath(relPath).split("/").filter(Boolean);
  return parts.length >= 2 ? parts[0] : "Root";
}

export function extractSeriesStem(filename) {
  const base = String(filename || "").replace(/\.[^.]+$/, "");
  if (/^[0-9a-f]{16,}$/i.test(base)) return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(base)) return null;
  if (/^[\d_\-.\s]+$/.test(base)) return null;

  const stem = base
    .replace(/\s*\(\d+\)\s*$/g, "")
    .replace(/(?:[\s._–—-]+(?:\d{1,6}|copy|final|edit|hd|hq|raw|img|pic|photo|vid))+$/i, "")
    .replace(/[_–—]+/g, " ")
    .replace(/\s*-\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const letters = (stem.match(/[a-zA-Z]/g) || []).length;
  if (letters < 3 || stem.length < 3) return null;
  if (/^[A-Za-z0-9]{6,12}$/.test(base) && /[A-Z]/.test(base) && /[a-z]/.test(base) && /\d/.test(base)) {
    return null;
  }
  return stem;
}

export function extractYearMonth(name, mtime) {
  if (mtime && Number.isFinite(mtime)) {
    const d = new Date(mtime);
    if (d.getFullYear() >= 1995 && d.getFullYear() <= 2099) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    }
  }
  const m = String(name || "").match(/(?:^|[^0-9])(20[0-3][0-9])[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12][0-9]|3[01])(?:[^0-9]|$)/);
  if (m) return `${m[1]}-${m[2]}`;
  return "";
}

export function rgbToHex(r, g, b) {
  return "#" + [r, g, b].map((c) => clamp(Math.round(c), 0, 255).toString(16).padStart(2, "0")).join("");
}

export function hexToRgbTuple(hex) {
  if (!hex || hex.length < 7) return [128, 128, 128];
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16)
  ];
}

export function resizeDriveThumb(thumbUrl, maxDim) {
  if (!thumbUrl) return null;
  return String(thumbUrl).replace(/=s\d+(-[a-z]+)?$/i, `=s${maxDim}`);
}

export function parseDriveFolderId(input) {
  const s = String(input || "").trim();
  if (!s) return null;
  const m = s.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(s)) return s;
  return null;
}
