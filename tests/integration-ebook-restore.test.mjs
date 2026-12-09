import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
function load(rel) {
  const out = buildSync({ entryPoints: [new URL(rel, import.meta.url).pathname], bundle: true, format: "cjs", write: false, platform: "neutral" });
  const module = { exports: {} };
  new Function("module", "exports", out.outputFiles[0].text)(module, module.exports);
  return module.exports;
}
const { readLegacyMap } = load("../src/adapters/legacy-map.ts");
const { legacyToTopicMap } = load("../src/adapters/legacy-topic-map.ts");
const { defaultOutline } = load("../src/features/writing/outline.ts");
const { renderBook } = load("../src/features/writing/book-session.ts");
const fixture = name => readFileSync(new URL("./fixtures/" + name + ".md", import.meta.url), "utf8");

for (const name of ["legacy-aim", "sharing", "taiwan-travel"]) {
  test(`Export ebook pipeline on ${name}: offline single file, map untouched (SHARE-02/BOOK-03)`, () => {
    const text = fixture(name);
    const doc = readLegacyMap(text);
    const before = structuredClone(doc.map);
    const map = legacyToTopicMap(doc.map);
    const html = renderBook(map, defaultOutline(map), []);
    assert.match(html, /^<!DOCTYPE html>/i);
    assert.doesNotMatch(html, /<script[^>]+src=/i);
    assert.doesNotMatch(html, /<link[^>]+href=["']https?:/i);
    assert.deepEqual(doc.map, before);
    assert.equal(fixture(name), text);
  });
}

test("main.ts restore uses strict listBackups ordering and ebook export is create-only", () => {
  const src = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(src, /listBackups\(this\.legacyPath/);
  assert.doesNotMatch(src, /startsWith\(prefix\)/);
  const ebook = src.slice(src.indexOf("private async exportEbook"), src.indexOf("/** Our own writes are ignored"));
  assert.match(ebook, /vault\.create\(/);
  assert.doesNotMatch(ebook, /vault\.(modify|process|delete|trash)\(/);
});
