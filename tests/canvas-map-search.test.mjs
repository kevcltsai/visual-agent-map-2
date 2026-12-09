import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import vm from "node:vm";
const eq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, m);

function load(entry) {
  const out = buildSync({ entryPoints: [new URL(entry, import.meta.url).pathname], bundle: true, format: "cjs", platform: "neutral", write: false });
  const module = { exports: {} };
  vm.runInNewContext(out.outputFiles[0].text, { module, exports: module.exports });
  return module.exports;
}
const s = load("../src/features/canvas/map-search.ts");
const node = (id, path, parentId = null) => ({ id, path, parentId, x: 0, y: 0, collapsed: false, extra: { keep: 1 } });
const doc = () => ({ original: "x", map: { version: 1, id: "m", title: "T", viewport: { x: 0, y: 0, zoom: 1 }, nodes: [
  node("a", "notes/Cat food.md"), node("b", "Cat.md"), node("c", "Bobcat.md"), node("d", "Dog.md"),
  node("e", "研究/機器學習.md"), node("f", "ＡＩ Notes.md"), node("g", "cat/Unrelated.md"),
] } });

test("ranks exact > prefix > substring > path-only", () => {
  const hits = s.searchNodes(doc(), "cat");
  eq(hits.map(h => h.id), ["b", "a", "c", "g"]);
  assert.ok(hits[0].score > hits[1].score && hits[1].score > hits[2].score && hits[2].score > hits[3].score);
  assert.equal(hits[0].label, "Cat");
});

test("empty / whitespace query returns no hits; limit respected", () => {
  eq(s.searchNodes(doc(), ""), []);
  eq(s.searchNodes(doc(), "   "), []);
  assert.equal(s.searchNodes(doc(), "cat", 2).length, 2);
  eq(s.searchNodes(doc(), "cat", 0), []);
});

test("case, full-width and CJK insensitive", () => {
  eq(s.searchNodes(doc(), "CAT").map(h => h.id).slice(0, 1), ["b"]);
  eq(s.searchNodes(doc(), "ai").map(h => h.id), ["f"]);
  eq(s.searchNodes(doc(), "學習").map(h => h.id), ["e"]);
  eq(s.searchNodes(doc(), "機器學習")[0].score, 100);
});

test("deterministic and never mutates the document", () => {
  const d = doc();
  const before = JSON.stringify(d);
  const a = JSON.stringify(s.searchNodes(d, "o"));
  assert.equal(JSON.stringify(s.searchNodes(d, "o")), a);
  assert.equal(JSON.stringify(d), before);
});
