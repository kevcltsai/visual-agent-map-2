import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports });
  return module.exports;
}
const A = load("src/adapters/legacy-topic-map.ts");
const { readLegacyMap } = load("src/adapters/legacy-map.ts");
const { exportMapToHtml } = load("src/features/export/html-export.ts");
const fixture = name => readFileSync(new URL("./fixtures/" + name + ".md", import.meta.url), "utf8");

test("projects a legacy fixture into a TopicMap and exports HTML for every topic", () => {
  const doc = readLegacyMap(fixture("taiwan-travel"));
  const map = A.legacyToTopicMap(doc.map);
  assert.equal(map.topics.length, doc.map.nodes.length);
  const html = exportMapToHtml(map);
  for (const t of map.topics) assert.ok(html.includes(t.title.replace(/&/g, "&amp;").replace(/</g, "&lt;")), t.title);
});

test("dangling and self parents become roots", () => {
  const map = A.legacyToTopicMap({ version: 1, id: "m", title: "M", viewport: { x: 0, y: 0, zoom: 1 }, nodes: [
    { id: "a", path: "A.md", parentId: "missing", x: 0, y: 0, collapsed: false },
    { id: "b", path: "dir/B.md", parentId: "b", x: 0, y: 0, collapsed: false },
    { id: "c", path: "C.md", parentId: "a", x: 0, y: 0, collapsed: false }
  ] });
  assert.deepEqual(map.topics.map(t => [t.id, t.title, t.parentId]), [["a", "A", null], ["b", "B", null], ["c", "C", "a"]]);
});

test("freeExportPath never returns an existing path", () => {
  const taken = new Set(["x/Map.html", "x/Map 2.html"]);
  assert.equal(A.freeExportPath("x/Map", p => taken.has(p)), "x/Map 3.html");
  assert.equal(A.freeExportPath("y/Map", () => false), "y/Map.html");
});
