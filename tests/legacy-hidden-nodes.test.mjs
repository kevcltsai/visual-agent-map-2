import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, RegExp, Set, Map, JSON });
  return module.exports;
}
const L = load("src/adapters/legacy-map.ts");
const E = load("src/adapters/legacy-edit.ts");
const fixture = name => readFileSync(new URL(`./fixtures/${name}.md`, import.meta.url), "utf8");
const src = fixture("synthetic-hidden-hypothesis");
const node = (text, id) => JSON.parse(JSON.stringify(L.readLegacyMap(text).map.nodes.find(n => n.id === id)));

test("hidden flags and hidden ancestors are excluded from rendering, kept in the document", () => {
  const doc = L.readLegacyMap(src);
  assert.deepEqual([...L.hiddenNodeIds(doc.map)].sort(), ["h1", "h1-child", "h2"]);
  assert.deepEqual(L.visibleNodes(doc.map).map(n => n.id), ["root", "t1"]);
  assert.equal(doc.map.nodes.length, 5);
});

test("hidden nodes survive an edit of a visible node with unknown fields intact", () => {
  const before = node(src, "h1");
  const after = E.patchLegacyMap(src, { type: "collapse", id: "t1", collapsed: true });
  assert.deepEqual(node(after, "h1"), before);
  assert.deepEqual(node(after, "h2"), node(src, "h2"));
  assert.deepEqual(node(after, "h1-child"), node(src, "h1-child"));
  assert.equal(node(after, "t1").collapsed, true);
  const map = JSON.parse(JSON.stringify(L.readLegacyMap(after).map));
  assert.deepEqual(map.aimSettings, { showHypotheses: false });
  // text outside the agent-map block is byte-identical
  const fence = s => s.slice(0, s.indexOf("```agent-map"));
  assert.equal(fence(after), fence(src));
  assert.ok(after.endsWith("```\n"));
});

test("legacy AIM fixture: no node hidden, unknown aimKind fields preserved", () => {
  const aim = fixture("legacy-aim");
  const doc = L.readLegacyMap(aim);
  assert.equal(L.hiddenNodeIds(doc.map).size, 0);
  assert.equal(L.visibleNodes(doc.map).length, doc.map.nodes.length);
  const first = doc.map.nodes[1];
  const after = E.patchLegacyMap(aim, { type: "collapse", id: first.id, collapsed: true });
  assert.deepEqual(L.readLegacyMap(after).map.nodes.map(n => n.aimKind), doc.map.nodes.map(n => n.aimKind));
});
