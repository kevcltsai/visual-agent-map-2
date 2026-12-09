import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
function load(rel) {
  const out = buildSync({ entryPoints: [new URL(rel, import.meta.url).pathname], bundle: true, format: "cjs", write: false, platform: "neutral" });
  const module = { exports: {} };
  new Function("module", "exports", out.outputFiles[0].text)(module, module.exports);
  return module.exports;
}
const { createMap, applyCommand } = load("../src/domain/map.ts");
const sample = () => [
  { type: "add-topic", id: "r", title: "Root", parentId: null },
  { type: "add-topic", id: "a", title: "A <b>", parentId: "r" },
  { type: "add-topic", id: "b", title: "B", parentId: "r" },
  { type: "add-topic", id: "a1", title: "A1", parentId: "a" },
].reduce(applyCommand, createMap("m", "My & Map"));

const { exportMapToHtml, isSafeUrl } = load("../src/features/export/html-export.ts");
test("exports nested, escaped, script-free HTML", () => {
  const html = exportMapToHtml(sample());
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /<title>My &amp; Map<\/title>/);
  assert.match(html, /A &lt;b&gt;/);
  assert.doesNotMatch(html, /<script|<b>/);
  assert.ok(html.indexOf('data-topic-id="a1"') > html.indexOf('data-topic-id="a"'));
  assert.ok(html.indexOf('data-topic-id="a1"') < html.indexOf('data-topic-id="b"'));
  assert.match(html, /Content-Security-Policy/);
});
test("renders anchored images with resolver and blocks unsafe URLs", () => {
  const anchors = [
    { topicId: "a", path: "img/a.png", alt: 'say "hi"' },
    { topicId: "b", path: "evil.png", alt: "" },
    { topicId: "r", path: "skip.png", alt: "" },
  ];
  const html = exportMapToHtml(sample(), anchors, { resolveImage: p => p === "evil.png" ? "javascript:alert(1)" : p === "skip.png" ? null : "assets/" + p });
  assert.match(html, /<img src="assets\/img\/a.png" alt="say &quot;hi&quot;"/);
  assert.doesNotMatch(html, /javascript|skip\.png/);
  assert.equal(isSafeUrl("data:image/png;base64,AAAA"), true);
  assert.equal(isSafeUrl("data:text/html;base64,AAAA"), false);
  assert.equal(isSafeUrl("//evil.com/x.png"), false);
  assert.equal(isSafeUrl("https://ok.com/x.png"), true);
});
test("topics with dangling parents are still exported as roots", () => {
  const map = { id: "m", title: "T", topics: [{ id: "x", title: "Orphan", parentId: "gone" }] };
  assert.match(exportMapToHtml(map), /Orphan/);
});
