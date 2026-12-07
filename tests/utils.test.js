import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  clamp, normPath, fmtBytes, fmtSec, detectType,
  extractFolderKey, extractSeriesStem, extractYearMonth,
  rgbToHex, hexToRgbTuple, resizeDriveThumb, parseDriveFolderId
} from "../src/utils.js";

describe("utils", () => {
  it("clamps numbers to bounds", () => {
    assert.equal(clamp(5, 0, 10), 5);
    assert.equal(clamp(-3, 0, 10), 0);
    assert.equal(clamp(99, 0, 10), 10);
  });

  it("normalizes Windows and POSIX paths", () => {
    assert.equal(normPath("a\\b\\c.jpg"), "a/b/c.jpg");
    assert.equal(normPath(""), "");
  });

  it("formats bytes and seconds cleanly", () => {
    assert.equal(fmtBytes(512), "512 B");
    assert.equal(fmtBytes(1536), "1.5 KB");
    assert.equal(fmtBytes(5 * 1024 * 1024), "5.0 MB");
    assert.equal(fmtBytes(-1), "—");
    assert.equal(fmtSec(65.4), "1:05.4");
    assert.equal(fmtSec(NaN), "0:00");
  });

  it("detects media types by extension", () => {
    assert.equal(detectType("photo.JPG"), "image");
    assert.equal(detectType("anim.webp"), "image");
    assert.equal(detectType("loop.gif"), "gif");
    assert.equal(detectType("clip.MP4"), "video");
    assert.equal(detectType("movie.mov"), "video");
    assert.equal(detectType("notes.txt"), null);
    assert.equal(detectType("partial.crdownload"), null);
  });

  it("extracts top-level folder keys", () => {
    assert.equal(extractFolderKey("Trips/2026/img.jpg"), "Trips");
    assert.equal(extractFolderKey("flat.jpg"), "Root");
  });

  it("extracts meaningful series stems while ignoring hashes & random IDs", () => {
    assert.equal(extractSeriesStem("Zoe-Renea-–-Endless-10.jpg"), "Zoe Renea Endless");
    assert.equal(extractSeriesStem("zoereneaonlyfans_0042.jpg"), "zoereneaonlyfans");
    assert.equal(extractSeriesStem("RDT_20260925_123456.jpg"), "RDT 20260925");
    assert.equal(extractSeriesStem("00041396d56b703faced42e0fd86cd75c58f0c97.jpg"), null);
    assert.equal(extractSeriesStem("0279CDFC-838E-4047-A840-81490065390D.webp"), null);
    assert.equal(extractSeriesStem("ZRsxZ5pj.jpg"), null);
    assert.equal(extractSeriesStem("0497.jpg"), null);

    // ReDoS linear-time regression guard on long numeric filenames
    const t0 = performance.now();
    extractSeriesStem("vacation_1234567890123456789012345678901234567890_x.jpg");
    assert.ok(performance.now() - t0 < 25, "extractSeriesStem must stay linear-time without backtracking");
  });

  it("extracts Year-Month from mtime or dated filenames", () => {
    assert.equal(extractYearMonth("any.jpg", Date.UTC(2026, 10, 15)), "2026-11");
    assert.equal(extractYearMonth("RDT_20260925_001.jpg", null), "2026-09");
    assert.equal(extractYearMonth("IMG-2025-04-12.png", null), "2025-04");
    assert.equal(extractYearMonth("random_hash.jpg", null), "");
  });

  it("converts RGB and HEX colors accurately", () => {
    assert.equal(rgbToHex(255, 0, 128), "#ff0080");
    assert.deepEqual(hexToRgbTuple("#ff0080"), [255, 0, 128]);
    assert.deepEqual(hexToRgbTuple(""), [128, 128, 128]);
  });

  it("resizes Google Drive thumbnail URLs and parses folder IDs", () => {
    assert.equal(
      resizeDriveThumb("https://lh3.googleusercontent.com/abc=s220", 360),
      "https://lh3.googleusercontent.com/abc=s360"
    );
    assert.equal(
      resizeDriveThumb("https://lh3.googleusercontent.com/abc=s220-c", 1600),
      "https://lh3.googleusercontent.com/abc=s1600"
    );
    assert.equal(
      parseDriveFolderId("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr?usp=sharing"),
      "1AbCdEfGhIjKlMnOpQr"
    );
    assert.equal(parseDriveFolderId("1AbCdEfGhIjKlMnOpQr"), "1AbCdEfGhIjKlMnOpQr");
    assert.equal(parseDriveFolderId("short"), null);
  });
});
