import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SMART_PLAYLISTS, evaluateSmartRule, runSmartPlaylist } from "../src/smartPlaylists.js";
import { computeCollageCells, computeCoverDrawRect } from "../src/collage.js";
import { parseJpegExif } from "../src/exif.js";
import { AmbientSoundscape, SOUNDSCAPE_MODES } from "../src/ambientAudio.js";
import { isValidPin, createVaultRecord, verifyPinAgainstRecord } from "../src/vault.js";

describe("Feature 1: Smart Dynamic Playlists", () => {
  const items = [
    { id: 0, relPath: "a.jpg", lower: "a.jpg", type: "image", size: 3 * 1024 * 1024, deleted: false },
    { id: 1, relPath: "b.mp4", lower: "b.mp4", type: "video", size: 12 * 1024 * 1024, deleted: false },
    { id: 2, relPath: "c.gif", lower: "c.gif", type: "gif", size: 500 * 1024, deleted: false },
    { id: 3, relPath: "hidden.jpg", lower: "hidden.jpg", type: "image", size: 4 * 1024 * 1024, deleted: false }
  ];
  const curation = new Map([
    ["a.jpg", { rating: 5, tags: ["portrait"], albums: [], note: "", hidden: false }],
    ["hidden.jpg", { rating: 5, tags: ["portrait"], albums: [], note: "", hidden: true }]
  ]);
  const ctx = {
    getCur: (p) => curation.get(p) || { rating: 0, tags: [], albums: [], note: "", hidden: false },
    favorites: new Set(["c.gif"]),
    metaMap: new Map([["a.jpg", { mood: "warm" }]])
  };

  it("evaluates built-in Top Gems, Motion Showcase, and Large Files rules accurately", () => {
    const topGems = runSmartPlaylist(items, DEFAULT_SMART_PLAYLISTS[0], ctx);
    assert.deepEqual(topGems, [0, 2]); // a.jpg (5★) + c.gif (♥), excludes hidden.jpg

    const motion = runSmartPlaylist(items, DEFAULT_SMART_PLAYLISTS[2], ctx);
    assert.deepEqual(motion, [1, 2]); // b.mp4 + c.gif

    const large = runSmartPlaylist(items, DEFAULT_SMART_PLAYLISTS[3], ctx);
    assert.deepEqual(large, [0, 1]); // >= 2MB and not hidden
  });

  it("evaluates combined custom tag + mood + rating rules", () => {
    const rule = { type: "image", minRating: 4, tag: "portrait", mood: "warm", minMB: 2 };
    assert.equal(evaluateSmartRule(items[0], rule, ctx), true);
    assert.equal(evaluateSmartRule(items[1], rule, ctx), false);
    assert.equal(evaluateSmartRule(items[3], rule, ctx), false);
  });
});

describe("Feature 2: Collage & Contact Sheet Engine", () => {
  it("computes exact non-overlapping cell geometry for 2x2, 3x2, 3x3, and hero3", () => {
    const c4 = computeCollageCells("2x2", 1000, 1000, 20);
    assert.equal(c4.length, 4);
    assert.ok(c4.every((c) => c.w > 0 && c.h > 0 && c.x >= 20 && c.x + c.w <= 980.01));

    assert.equal(computeCollageCells("3x2", 1800, 1200, 16).length, 6);
    assert.equal(computeCollageCells("3x3", 1800, 1800, 16).length, 9);

    const hero = computeCollageCells("hero3", 1600, 1200, 20);
    assert.equal(hero.length, 4);
    assert.ok(hero[0].w > hero[1].w && hero[0].h > hero[1].h);
  });

  it("computes centered cover-crop source rectangles", () => {
    const landToSq = computeCoverDrawRect(2000, 1000, 500, 500);
    assert.deepEqual(landToSq, { sx: 500, sy: 0, sw: 1000, sh: 1000 });

    const portToLand = computeCoverDrawRect(1000, 2000, 1000, 500);
    assert.deepEqual(portToLand, { sx: 0, sy: 750, sw: 1000, sh: 500 });
  });
});

describe("Feature 3: Binary JPEG EXIF Parser", () => {
  function buildSyntheticExifJpeg() {
    // Little-endian TIFF inside JPEG APP1 segment with Make, Model, and Exif SubIFD (Focal, FNumber, Exposure, ISO, Date)
    const buf = new ArrayBuffer(512);
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i); bytes[off + s.length] = 0; };

    // JPEG SOI + APP1 marker + length
    view.setUint16(0, 0xffd8, false);
    view.setUint16(2, 0xffe1, false);
    view.setUint16(4, 480, false);
    writeStr(6, "Exif"); // "Exif\0\0" -> TIFF starts at 12
    const T = 12;
    view.setUint16(T, 0x4949, false); // Little-endian "II"
    view.setUint16(T + 2, 42, true);
    view.setUint32(T + 4, 8, true); // IFD0 at T + 8

    // IFD0: 3 entries (Make, Model, ExifIFDPointer)
    const ifd0 = T + 8;
    view.setUint16(ifd0, 3, true);
    const setEntry = (base, idx, tag, type, count, val) => {
      const o = base + 2 + idx * 12;
      view.setUint16(o, tag, true);
      view.setUint16(o + 2, type, true);
      view.setUint32(o + 4, count, true);
      view.setUint32(o + 8, val, true);
    };
    writeStr(T + 100, "Sony");
    writeStr(T + 110, "ILCE-7M4");
    setEntry(ifd0, 0, 0x010f, 2, 5, 100);
    setEntry(ifd0, 1, 0x0110, 2, 9, 110);
    setEntry(ifd0, 2, 0x8769, 4, 1, 140); // SubIFD at T + 140

    // SubIFD: 5 entries
    const sub = T + 140;
    view.setUint16(sub, 5, true);
    writeStr(T + 240, "2026:12:05 12:30:00");
    view.setUint32(T + 270, 1, true); view.setUint32(T + 274, 250, true); // 1/250s
    view.setUint32(T + 280, 18, true); view.setUint32(T + 284, 10, true); // f/1.8
    view.setUint32(T + 290, 50, true); view.setUint32(T + 294, 1, true);  // 50mm
    setEntry(sub, 0, 0x9003, 2, 20, 240);
    setEntry(sub, 1, 0x829a, 5, 1, 270);
    setEntry(sub, 2, 0x829d, 5, 1, 280);
    setEntry(sub, 3, 0x8827, 3, 1, 400);
    setEntry(sub, 4, 0x920a, 5, 1, 290);

    return buf;
  }

  it("extracts Camera Make, Model, DateTaken, Shutter, Aperture, ISO, and Focal Length", () => {
    const exif = parseJpegExif(buildSyntheticExifJpeg());
    assert.deepEqual(exif, {
      make: "Sony",
      model: "ILCE-7M4",
      dateTaken: "2026:12:05 12:30:00",
      shutter: "1/250s",
      aperture: "f/1.8",
      iso: "ISO 400",
      focalLength: "50mm"
    });
  });

  it("returns null safely on non-JPEG or truncated buffers", () => {
    assert.equal(parseJpegExif(new ArrayBuffer(4)), null);
    assert.equal(parseJpegExif(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]).buffer), null);
  });
});

describe("Feature 4: Ambient Soundscape Engine", () => {
  it("exposes valid modes and degrades gracefully without browser AudioContext", () => {
    assert.deepEqual(SOUNDSCAPE_MODES, ["off", "rain", "space", "lofi"]);
    const s = new AmbientSoundscape();
    s.setVolume(1.5);
    assert.equal(s.volume, 1);
    s.setVolume(-0.2);
    assert.equal(s.volume, 0);
    assert.equal(s.start("rain"), "off");
  });

  it("stops active synth nodes synchronously, cancels gain ramps, suspends context & manages custom tracks", () => {
    const s = new AmbientSoundscape();
    let stopped = 0, disconnected = 0, cancelled = false, zeroed = false, suspended = false, paused = false;
    s.ctx = {
      currentTime: 10,
      state: "running",
      suspend() { suspended = true; this.state = "suspended"; }
    };
    s.masterGain = {
      gain: {
        cancelScheduledValues() { cancelled = true; },
        setValueAtTime(v) { if (v === 0) zeroed = true; }
      }
    };
    s.activeNodes.push(
      { stop() { stopped++; }, disconnect() { disconnected++; } },
      { disconnect() { disconnected++; } }
    );
    s.customAudio = { pause() { paused = true; }, currentTime: 5, removeAttribute() {}, load() {} };
    s.mode = "rain";

    const res = s.stop();
    assert.equal(res, "off");
    assert.equal(s.mode, "off");
    assert.equal(s.activeNodes.length, 0);
    assert.equal(stopped, 1);
    assert.equal(disconnected, 2);
    assert.equal(cancelled, true);
    assert.equal(zeroed, true);
    assert.equal(suspended, true);
    assert.equal(paused, true);
    assert.equal(s.customAudio, null);

    // Custom track registration & removal
    const tr = s.registerCustomTrack({ id: "t1", name: "Ocean Waves", url: "./api/sounds/ocean.mp3", source: "server" });
    assert.equal(tr.id, "t1");
    assert.equal(s.listCustomTracks().length, 1);
    s.unregisterCustomTrack("t1");
    assert.equal(s.listCustomTracks().length, 0);
  });
});

describe("Feature 5: Salted SHA-256 Privacy Vault PIN", () => {
  it("validates 4–8 digit numeric PIN format", () => {
    assert.equal(isValidPin("1234"), true);
    assert.equal(isValidPin("98765432"), true);
    assert.equal(isValidPin("123"), false);
    assert.equal(isValidPin("123456789"), false);
    assert.equal(isValidPin("abcd"), false);
  });

  it("salts and verifies PINs using SHA-256 without storing plaintext", async () => {
    const rec1 = await createVaultRecord("4829");
    const rec2 = await createVaultRecord("4829");
    assert.notEqual(rec1.salt, rec2.salt);
    assert.notEqual(rec1.hash, rec2.hash);
    assert.equal(rec1.hash.includes("4829"), false);

    assert.equal(await verifyPinAgainstRecord("4829", rec1), true);
    assert.equal(await verifyPinAgainstRecord("0000", rec1), false);
    assert.equal(await verifyPinAgainstRecord("bad", rec1), false);
  });
});
