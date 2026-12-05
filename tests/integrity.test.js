import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("architecture, DOM integrity & security audit", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const appJs = fs.readFileSync(path.join(ROOT, "src/app.js"), "utf8");

  it("declares a strict Content-Security-Policy meta tag", () => {
    assert.match(html, /http-equiv="Content-Security-Policy"/);
    assert.match(html, /object-src 'none'/);
    assert.match(html, /script-src 'self' https:\/\/accounts\.google\.com\/gsi\/client/);
  });

  it("contains zero inline JS event handlers or javascript: URLs in HTML", () => {
    assert.equal(/\son[a-z]+\s*=/i.test(html), false, "Found inline on*= handler in index.html");
    assert.equal(/javascript:/i.test(html), false, "Found javascript: URI in index.html");
  });

  it("resolves all stylesheet links and ES module entrypoints on disk", () => {
    const cssLinks = [...html.matchAll(/<link[^>]+href="(\.\/[^"]+\.css)"/g)].map((m) => m[1]);
    const jsLinks = [...html.matchAll(/<script[^>]+src="(\.\/[^"]+\.js)"/g)].map((m) => m[1]);
    assert.ok(cssLinks.length >= 4, "Expected modular CSS stylesheets");
    assert.ok(jsLinks.length >= 1, "Expected ES module script entrypoint");
    for (const rel of [...cssLinks, ...jsLinks]) {
      const abs = path.join(ROOT, rel);
      assert.ok(fs.existsSync(abs), `Referenced asset missing: ${rel}`);
    }
  });

  it("matches every $() DOM lookup in src/app.js to a unique ID in index.html", () => {
    const idMatches = [...html.matchAll(/(?<![-\w])id="([^"]+)"/g)].map((m) => m[1]);
    const dupes = idMatches.filter((id, i) => idMatches.indexOf(id) !== i);
    assert.deepEqual(dupes, [], `Duplicate HTML IDs found: ${dupes.join(", ")}`);

    const idSet = new Set(idMatches);
    const usedIds = [...new Set([...appJs.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]))];
    const missing = usedIds.filter((id) => !idSet.has(id));
    assert.deepEqual(missing, [], `Missing HTML IDs referenced by src/app.js: ${missing.join(", ")}`);
  });

  it("passes Node ES module syntax validation on every file in src/", () => {
    const srcDir = path.join(ROOT, "src");
    const files = fs.readdirSync(srcDir).filter((f) => f.endsWith(".js"));
    assert.ok(files.length >= 6);
    for (const f of files) {
      execFileSync(process.execPath, ["--check", path.join(srcDir, f)], { stdio: "pipe" });
    }
  });

  it("keeps private media folders and media extensions ignored in .gitignore", () => {
    const gi = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
    assert.match(gi, /^media\/$/m);
    assert.match(gi, /^\*\.jpg$/m);
    assert.match(gi, /^\*\.mp4$/m);
  });
});
