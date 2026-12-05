import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { crc32, dedupeFilename, buildZipBlob } from "../src/zipWriter.js";

describe("zipWriter", () => {
  it("matches IEEE 802.3 CRC-32 standard test vector", () => {
    const vec = new TextEncoder().encode("123456789");
    assert.equal(crc32(vec), 0xcbf43926);
    assert.equal(crc32(new Uint8Array(0)), 0x00000000);
  });

  it("deduplicates colliding filenames case-insensitively", () => {
    const used = new Set();
    assert.equal(dedupeFilename("photo.jpg", used), "photo.jpg");
    assert.equal(dedupeFilename("PHOTO.jpg", used), "PHOTO (2).jpg");
    assert.equal(dedupeFilename("photo.jpg", used), "photo (3).jpg");
    assert.equal(dedupeFilename("readme", used), "readme");
    assert.equal(dedupeFilename("readme", used), "readme (2)");
  });

  it("builds a valid PKZIP archive with UTF-8 filenames and exact headers", async () => {
    const enc = new TextEncoder();
    const p1 = enc.encode("PrismView hello world!");
    const p2 = enc.encode("Second entry ★ UTF-8");
    const blob = buildZipBlob([
      { name: "hello.txt", data: p1, mtime: Date.UTC(2026, 5, 1) },
      { name: "étoile.txt", data: p2, mtime: Date.UTC(2026, 5, 2) }
    ]);

    assert.equal(blob.type, "application/zip");
    const buf = new Uint8Array(await blob.arrayBuffer());
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

    // Local file header 1 signature
    assert.equal(dv.getUint32(0, true), 0x04034b50);
    assert.equal(dv.getUint16(6, true), 0x0800); // UTF-8 flag
    assert.equal(dv.getUint32(14, true), crc32(p1));
    assert.equal(dv.getUint32(18, true), p1.length);

    // End of central directory signature at tail (-22 bytes)
    const eocdOff = buf.length - 22;
    assert.equal(dv.getUint32(eocdOff, true), 0x06054b50);
    assert.equal(dv.getUint16(eocdOff + 8, true), 2);
    assert.equal(dv.getUint16(eocdOff + 10, true), 2);

    const cdOffset = dv.getUint32(eocdOff + 16, true);
    assert.equal(dv.getUint32(cdOffset, true), 0x02014b50);
  });
});
