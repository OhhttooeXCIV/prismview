import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  popcount32,
  hamming64,
  computeDHashFromRGBA,
  extractColorsAndMoodFromRGBA,
  paletteHarmonyScore,
  clusterByHamming
} from "../src/vision.js";

describe("vision (dHash, duplicate clustering & color palette)", () => {
  it("computes popcount32 and hamming64 accurately", () => {
    assert.equal(popcount32(0), 0);
    assert.equal(popcount32(0xffffffff), 32);
    assert.equal(hamming64("0000000000000000", "0000000000000000"), 0);
    assert.equal(hamming64("0000000000000000", "ffffffffffffffff"), 64);
    assert.equal(hamming64("aabbccdd11223344", "aabbccdd11223347"), 2);
    assert.equal(hamming64("bad", "short"), 64);
  });

  it("produces opposite 64-bit dHashes for inverted horizontal gradients", () => {
    const gradLeft = new Uint8Array(9 * 8 * 4);
    const gradRight = new Uint8Array(9 * 8 * 4);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 9; x++) {
        const idx = (y * 9 + x) * 4;
        const vL = 250 - x * 25;
        const vR = x * 25;
        gradLeft[idx] = gradLeft[idx + 1] = gradLeft[idx + 2] = vL;
        gradLeft[idx + 3] = 255;
        gradRight[idx] = gradRight[idx + 1] = gradRight[idx + 2] = vR;
        gradRight[idx + 3] = 255;
      }
    }
    const hL = computeDHashFromRGBA(gradLeft);
    const hR = computeDHashFromRGBA(gradRight);
    assert.equal(hL.length, 16);
    assert.equal(hamming64(hL, hR), 64);
  });

  it("extracts dominant swatches and classifies color moods", () => {
    const makeSolid = (r, g, b) => {
      const buf = new Uint8Array(10 * 10 * 4);
      for (let i = 0; i < buf.length; i += 4) {
        buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255;
      }
      return buf;
    };
    assert.equal(extractColorsAndMoodFromRGBA(makeSolid(120, 120, 120)).mood, "mono");
    assert.equal(extractColorsAndMoodFromRGBA(makeSolid(20, 30, 45)).mood, "dark");
    assert.equal(extractColorsAndMoodFromRGBA(makeSolid(255, 60, 20)).mood, "vibrant");
    assert.equal(extractColorsAndMoodFromRGBA(makeSolid(130, 160, 210)).mood, "cool");
    assert.equal(extractColorsAndMoodFromRGBA(makeSolid(210, 165, 130)).mood, "warm");
  });

  it("scores palette harmony between 0 and 1", () => {
    assert.equal(paletteHarmonyScore(["#ff5500", "#224488"], ["#ff5500", "#224488"]), 1);
    assert.equal(paletteHarmonyScore(["#000000"], ["#ffffff"]), 0);
    assert.equal(paletteHarmonyScore([], ["#ffffff"]), 0);
  });

  it("clusters exact and near duplicates and ranks highest-res image as Keeper", () => {
    const items = [
      { item: { id: 1, w: 800, h: 600, size: 120 }, dHash: "1122334455667788" },
      { item: { id: 2, w: 3000, h: 2000, size: 900 }, dHash: "1122334455667789" }, // dist 1 -> Keeper
      { item: { id: 3, w: 1200, h: 900, size: 400 }, dHash: "1122334455667788" },
      { item: { id: 4, w: 1920, h: 1080, size: 500 }, dHash: "ffffffff00000000" }
    ];
    const clusters = clusterByHamming(items, 4);
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0].length, 3);
    assert.equal(clusters[0][0].id, 2); // highest resolution is Keeper!
  });

  it("handles large-scale 4-band prefix clustering (>3000 items) swiftly", () => {
    const items = [];
    for (let i = 0; i < 3100; i++) {
      const hex = (i * 2654435761 >>> 0).toString(16).padStart(8, "0") +
                  ((i * 1597334677) >>> 0).toString(16).padStart(8, "0");
      items.push({ item: { id: i, w: 1000, h: 1000, size: 100 }, dHash: hex });
    }
    // Inject one known duplicate pair with higher resolution keeper
    items.push({ item: { id: 9999, w: 4000, h: 3000, size: 999 }, dHash: items[42].dHash });
    const clusters = clusterByHamming(items, 4);
    const hit = clusters.find((c) => c.some((x) => x.id === 9999) && c.some((x) => x.id === 42));
    assert.ok(hit, "Should find injected duplicate in 3,101-item 4-band scan");
    assert.equal(hit[0].id, 9999);
  });
});
