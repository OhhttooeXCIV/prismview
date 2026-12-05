// Pure viewer geometry, cursor-anchored zoom, pan bounds, Loupe inverse transform, and aspect-locked crop math

import { clamp } from "./utils.js";

export function computeRotatedDims(w0, h0, rotDeg = 0) {
  const rot90 = ((rotDeg % 180) + 180) % 180 === 90;
  return {
    rw: rot90 ? h0 : w0,
    rh: rot90 ? w0 : h0
  };
}

export function computeFitAndFillScales(stageW, stageH, rw, rh, pad = 16) {
  const fit = Math.min((stageW - pad) / (rw || 1), (stageH - pad) / (rh || 1));
  const fill = Math.max(stageW / (rw || 1), stageH / (rh || 1));
  return {
    fitScale: clamp(fit, 0.04, 12),
    fillScale: clamp(fill, 0.04, 12)
  };
}

export function computePanBounds(stageW, stageH, rw, rh, scale) {
  return {
    maxTx: Math.max(0, (rw * scale - stageW) / 2),
    maxTy: Math.max(0, (rh * scale - stageH) / 2)
  };
}

export function clampPan(tx, ty, stageW, stageH, rw, rh, scale) {
  const { maxTx, maxTy } = computePanBounds(stageW, stageH, rw, rh, scale);
  return {
    tx: clamp(tx, -maxTx, maxTx) || 0,
    ty: clamp(ty, -maxTy, maxTy) || 0
  };
}

// Invariant: pixel under pointer (px, py relative to stage center) stays locked under (px, py)
export function computeCursorAnchoredZoom({ tx, ty, prevScale, nextScale, px, py }) {
  const ratio = nextScale / (prevScale || 1);
  return {
    tx: px - (px - tx) * ratio,
    ty: py - (py - ty) * ratio,
    scale: nextScale
  };
}

// Inverse transform screen coordinates -> natural image pixel coordinates (handles any rotation + horizontal flip)
export function computeLoupeSourcePoint({ clientX, clientY, stageCenterX, stageCenterY, tx, ty, scale, rotDeg, flipX, naturalW, naturalH }) {
  const cx = stageCenterX + tx;
  const cy = stageCenterY + ty;
  const dxScreen = (clientX - cx) / (scale || 1);
  const dyScreen = (clientY - cy) / (scale || 1);
  const rad = (-rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let rx = dxScreen * cos - dyScreen * sin;
  const ry = dxScreen * sin + dyScreen * cos;
  if (flipX) rx = -rx;
  return {
    natX: rx + naturalW / 2,
    natY: ry + naturalH / 2
  };
}

// Anchor-preserving corner crop resize with optional aspect ratio lock
export function computeLockedCropRect({ mode, dx, dy, x0, y0, w0, h0, bounds, ratio = 0, minSize = 36 }) {
  if (mode === "move") {
    return {
      x: clamp(x0 + dx, bounds.left, Math.max(bounds.left, bounds.right - w0)),
      y: clamp(y0 + dy, bounds.top, Math.max(bounds.top, bounds.bottom - h0)),
      w: w0,
      h: h0
    };
  }

  let x = x0;
  let y = y0;
  let w = w0;
  let h = h0;

  if (mode.includes("e")) w = clamp(w0 + dx, minSize, bounds.right - x);
  if (mode.includes("s")) h = clamp(h0 + dy, minSize, bounds.bottom - y);
  if (mode.includes("w")) {
    const nx = clamp(x0 + dx, bounds.left, x0 + w0 - minSize);
    w = w0 + (x0 - nx);
    x = nx;
  }
  if (mode.includes("n")) {
    const ny = clamp(y0 + dy, bounds.top, y0 + h0 - minSize);
    h = h0 + (y0 - ny);
    y = ny;
  }

  if (ratio > 0) {
    const anchorRight = x0 + w0;
    const anchorBottom = y0 + h0;
    if (mode.includes("w")) {
      w = clamp(w, minSize, anchorRight - bounds.left);
      h = w / ratio;
      if (mode.includes("n")) {
        if (anchorBottom - h < bounds.top) { h = anchorBottom - bounds.top; w = h * ratio; }
        y = anchorBottom - h;
      } else if (y + h > bounds.bottom) {
        h = bounds.bottom - y;
        w = h * ratio;
      }
      x = anchorRight - w;
    } else {
      w = clamp(w, minSize, bounds.right - x);
      h = w / ratio;
      if (mode.includes("n")) {
        if (anchorBottom - h < bounds.top) { h = anchorBottom - bounds.top; w = h * ratio; }
        y = anchorBottom - h;
      } else if (y + h > bounds.bottom) {
        h = bounds.bottom - y;
        w = h * ratio;
      }
    }
  }

  return { x, y, w, h };
}
