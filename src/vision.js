// Perceptual 64-bit dHash, Hamming clustering, dominant color quantization & palette harmony

import { clamp, rgbToHex, hexToRgbTuple } from "./utils.js";

export function popcount32(v) {
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function hamming64(hexA, hexB) {
  if (!hexA || !hexB || hexA.length !== 16 || hexB.length !== 16) return 64;
  const hiA = parseInt(hexA.slice(0, 8), 16) >>> 0;
  const loA = parseInt(hexA.slice(8, 16), 16) >>> 0;
  const hiB = parseInt(hexB.slice(0, 8), 16) >>> 0;
  const loB = parseInt(hexB.slice(8, 16), 16) >>> 0;
  return popcount32((hiA ^ hiB) >>> 0) + popcount32((loA ^ loB) >>> 0);
}

// Pure RGBA (9x8 = 288 bytes) -> 16-char hex 64-bit dHash
export function computeDHashFromRGBA(data) {
  let hi = 0 >>> 0;
  let lo = 0 >>> 0;
  let bit = 0;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const i1 = (y * 9 + x) * 4;
      const i2 = (y * 9 + x + 1) * 4;
      const l1 = data[i1] * 0.299 + data[i1 + 1] * 0.587 + data[i1 + 2] * 0.114;
      const l2 = data[i2] * 0.299 + data[i2 + 1] * 0.587 + data[i2 + 2] * 0.114;
      if (l1 > l2) {
        if (bit < 32) hi = (hi | (1 << bit)) >>> 0;
        else lo = (lo | (1 << (bit - 32))) >>> 0;
      }
      bit++;
    }
  }
  return hi.toString(16).padStart(8, "0") + lo.toString(16).padStart(8, "0");
}

// Pure RGBA pixel buffer -> 5 dominant hex swatches + color mood classification
export function extractColorsAndMoodFromRGBA(data) {
  const buckets = new Map();
  let sumL = 0, sumSat = 0, warmPx = 0, coolPx = 0, totalPx = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 510;
    const sat = max === 0 ? 0 : (max - min) / max;
    sumL += l;
    sumSat += sat;
    totalPx++;
    if (sat > 0.18) {
      if (r > b + 15) warmPx++;
      else if (b > r + 15) coolPx++;
    }

    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let bk = buckets.get(key);
    if (!bk) { bk = { r: 0, g: 0, b: 0, n: 0, sat: 0 }; buckets.set(key, bk); }
    bk.r += r; bk.g += g; bk.b += b; bk.n++; bk.sat += sat;
  }

  if (!totalPx) return { palette: [], mood: "" };

  const ranked = [...buckets.values()]
    .map((bk) => ({
      r: bk.r / bk.n,
      g: bk.g / bk.n,
      b: bk.b / bk.n,
      score: bk.n * (0.65 + (bk.sat / bk.n) * 1.1)
    }))
    .sort((a, b) => b.score - a.score);

  const chosen = [];
  for (const c of ranked) {
    if (chosen.length >= 5) break;
    const tooClose = chosen.some((o) => Math.hypot(c.r - o.r, c.g - o.g, c.b - o.b) < 42);
    if (!tooClose) chosen.push(c);
  }
  for (const c of ranked) {
    if (chosen.length >= 5) break;
    if (!chosen.includes(c)) chosen.push(c);
  }

  const palette = chosen.map((c) => rgbToHex(c.r, c.g, c.b));
  const avgL = sumL / totalPx;
  const avgSat = sumSat / totalPx;
  let mood = "warm";
  if (avgSat < 0.14) mood = "mono";
  else if (avgL < 0.26) mood = "dark";
  else if (avgSat > 0.48) mood = "vibrant";
  else if (coolPx > warmPx * 1.15) mood = "cool";

  return { palette, mood };
}

export function paletteHarmonyScore(palA, palB) {
  if (!palA || !palB || !palA.length || !palB.length) return 0;
  const rgbA = palA.slice(0, 3).map(hexToRgbTuple);
  const rgbB = palB.slice(0, 3).map(hexToRgbTuple);
  let distSum = 0;
  for (const a of rgbA) {
    let best = Infinity;
    for (const b of rgbB) {
      const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (d < best) best = d;
    }
    distSum += best;
  }
  return clamp(1 - (distSum / rgbA.length) / 220, 0, 1);
}

// Union-Find clustering with 4-band prefix acceleration for >3,000 items; index 0 in each cluster = Keeper (highest res/size)
export function clusterByHamming(hashedItems, maxDist) {
  const n = hashedItems.length;
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const unite = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  if (maxDist === 0) {
    const exactMap = new Map();
    for (let i = 0; i < n; i++) {
      const h = hashedItems[i].dHash;
      if (exactMap.has(h)) unite(exactMap.get(h), i);
      else exactMap.set(h, i);
    }
  } else {
    const hiArr = new Uint32Array(n);
    const loArr = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      hiArr[i] = parseInt(hashedItems[i].dHash.slice(0, 8), 16) >>> 0;
      loArr[i] = parseInt(hashedItems[i].dHash.slice(8, 16), 16) >>> 0;
    }

    if (n <= 3000) {
      for (let i = 0; i < n; i++) {
        const ha = hiArr[i], la = loArr[i];
        for (let j = i + 1; j < n; j++) {
          const d = popcount32((ha ^ hiArr[j]) >>> 0) + popcount32((la ^ loArr[j]) >>> 0);
          if (d <= maxDist) unite(i, j);
        }
      }
    } else {
      const bands = [new Map(), new Map(), new Map(), new Map()];
      for (let i = 0; i < n; i++) {
        const keys = [hiArr[i] >>> 16, hiArr[i] & 0xffff, loArr[i] >>> 16, loArr[i] & 0xffff];
        const seen = new Set();
        for (let b = 0; b < 4; b++) {
          const list = bands[b].get(keys[b]);
          if (list) {
            for (let m = 0; m < list.length; m++) {
              const j = list[m];
              if (seen.has(j)) continue;
              seen.add(j);
              const d = popcount32((hiArr[i] ^ hiArr[j]) >>> 0) + popcount32((loArr[i] ^ loArr[j]) >>> 0);
              if (d <= maxDist) unite(i, j);
            }
            list.push(i);
          } else {
            bands[b].set(keys[b], [i]);
          }
        }
      }
    }
  }

  const groups = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(hashedItems[i].item);
  }

  const clusters = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    members.sort((a, b) => {
      const pxA = (a.w || 0) * (a.h || 0);
      const pxB = (b.w || 0) * (b.h || 0);
      if (pxB !== pxA) return pxB - pxA;
      return (b.size || 0) - (a.size || 0);
    });
    clusters.push(members);
  }
  clusters.sort((a, b) => b.length - a.length);
  return clusters;
}

// Browser canvas wrappers (lazy-initialized so this module also imports cleanly in Node tests!)
let _hashCanvas = null, _hashCtx = null;
let _colorCanvas = null, _colorCtx = null;

export function computeDHashFromSource(img) {
  try {
    if (!_hashCanvas) {
      _hashCanvas = document.createElement("canvas");
      _hashCanvas.width = 9;
      _hashCanvas.height = 8;
      _hashCtx = _hashCanvas.getContext("2d", { willReadFrequently: true });
    }
    _hashCtx.clearRect(0, 0, 9, 8);
    _hashCtx.drawImage(img, 0, 0, 9, 8);
    return computeDHashFromRGBA(_hashCtx.getImageData(0, 0, 9, 8).data);
  } catch {
    return null;
  }
}

export function extractColorsAndMood(img) {
  try {
    if (!_colorCanvas) {
      _colorCanvas = document.createElement("canvas");
      _colorCanvas.width = 40;
      _colorCanvas.height = 40;
      _colorCtx = _colorCanvas.getContext("2d", { willReadFrequently: true });
    }
    _colorCtx.clearRect(0, 0, 40, 40);
    _colorCtx.drawImage(img, 0, 0, 40, 40);
    return extractColorsAndMoodFromRGBA(_colorCtx.getImageData(0, 0, 40, 40).data);
  } catch {
    return { palette: [], mood: "" };
  }
}
