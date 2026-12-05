import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeRotatedDims,
  computeFitAndFillScales,
  computePanBounds,
  clampPan,
  computeCursorAnchoredZoom,
  computeLoupeSourcePoint,
  computeLockedCropRect
} from "../src/zoomMath.js";

describe("zoomMath", () => {
  it("swaps dimensions at 90 and 270 degree rotations", () => {
    assert.deepEqual(computeRotatedDims(1600, 900, 0), { rw: 1600, rh: 900 });
    assert.deepEqual(computeRotatedDims(1600, 900, 90), { rw: 900, rh: 1600 });
    assert.deepEqual(computeRotatedDims(1600, 900, 180), { rw: 1600, rh: 900 });
    assert.deepEqual(computeRotatedDims(1600, 900, 270), { rw: 900, rh: 1600 });
    assert.deepEqual(computeRotatedDims(1600, 900, -90), { rw: 900, rh: 1600 });
  });

  it("computes fit and fill scales cleanly", () => {
    const { fitScale, fillScale } = computeFitAndFillScales(1000, 800, 2000, 1000, 0);
    assert.equal(fitScale, 0.5);
    assert.equal(fillScale, 0.8);
  });

  it("clamps pan cleanly within zoomed bounds and centers when smaller than viewport", () => {
    assert.deepEqual(computePanBounds(1000, 800, 500, 400, 1), { maxTx: 0, maxTy: 0 });
    assert.deepEqual(clampPan(250, -300, 1000, 800, 500, 400, 1), { tx: 0, ty: 0 });
    assert.deepEqual(computePanBounds(1000, 800, 1000, 800, 2), { maxTx: 500, maxTy: 400 });
    assert.deepEqual(clampPan(900, -900, 1000, 800, 1000, 800, 2), { tx: 500, ty: -400 });
  });

  it("preserves exact cursor-anchored zoom pixel lock invariant", () => {
    const cases = [
      { tx: 0, ty: 0, prevScale: 0.5, nextScale: 2.0, px: 120, py: -85 },
      { tx: -150, ty: 90, prevScale: 2.0, nextScale: 4.5, px: -200, py: 140 },
      { tx: 45, ty: -30, prevScale: 3.0, nextScale: 1.2, px: 0, py: 0 }
    ];
    for (const c of cases) {
      const imgX = (c.px - c.tx) / c.prevScale;
      const imgY = (c.py - c.ty) / c.prevScale;
      const res = computeCursorAnchoredZoom(c);
      const afterX = res.tx + res.scale * imgX;
      const afterY = res.ty + res.scale * imgY;
      assert.ok(Math.abs(afterX - c.px) < 1e-9);
      assert.ok(Math.abs(afterY - c.py) < 1e-9);
    }
  });

  it("inverts screen coordinates accurately for Loupe across rotations and flipX", () => {
    // At center of stage with no pan -> always maps to center of natural image
    const center = computeLoupeSourcePoint({
      clientX: 500, clientY: 400, stageCenterX: 500, stageCenterY: 400,
      tx: 0, ty: 0, scale: 1, rotDeg: 90, flipX: true, naturalW: 1000, naturalH: 600
    });
    assert.ok(Math.abs(center.natX - 500) < 1e-9);
    assert.ok(Math.abs(center.natY - 300) < 1e-9);

    // 90° clockwise rotation: moving +100px right on screen corresponds to -100px Y in unrotated image
    const r90 = computeLoupeSourcePoint({
      clientX: 600, clientY: 400, stageCenterX: 500, stageCenterY: 400,
      tx: 0, ty: 0, scale: 1, rotDeg: 90, flipX: false, naturalW: 1000, naturalH: 600
    });
    assert.ok(Math.abs(r90.natX - 500) < 1e-9);
    assert.ok(Math.abs(r90.natY - 200) < 1e-9);

    // Horizontal flip at 0°: moving +100px right maps to -100px X in original image
    const flipped = computeLoupeSourcePoint({
      clientX: 600, clientY: 400, stageCenterX: 500, stageCenterY: 400,
      tx: 0, ty: 0, scale: 1, rotDeg: 0, flipX: true, naturalW: 1000, naturalH: 600
    });
    assert.ok(Math.abs(flipped.natX - 400) < 1e-9);
    assert.ok(Math.abs(flipped.natY - 300) < 1e-9);
  });

  it("keeps opposite corner anchored during aspect-locked crop resize", () => {
    const bounds = { left: 0, top: 0, right: 500, bottom: 500 };
    // Dragging NW handle inward with 1:1 ratio should preserve bottom-right (300, 300)
    const nw = computeLockedCropRect({
      mode: "nw", dx: 40, dy: 20, x0: 100, y0: 100, w0: 200, h0: 200, bounds, ratio: 1
    });
    assert.ok(Math.abs((nw.x + nw.w) - 300) < 1e-6);
    assert.ok(Math.abs((nw.y + nw.h) - 300) < 1e-6);
    assert.ok(Math.abs(nw.w / nw.h - 1) < 1e-6);

    // Move clamps cleanly inside bounds
    const moved = computeLockedCropRect({
      mode: "move", dx: 999, dy: -999, x0: 100, y0: 100, w0: 200, h0: 150, bounds, ratio: 0
    });
    assert.equal(moved.x, 300);
    assert.equal(moved.y, 0);
  });
});
