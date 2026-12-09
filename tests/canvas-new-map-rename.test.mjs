import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function bundle(entry) {
  const code = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports });
  return module.exports;
}
const nm = bundle("src/features/canvas/new-map.ts");
const rf = bundle("src/features/canvas/rename-follow.ts");
const lm = bundle("src/adapters/legacy-map.ts");
const fx = name => readFileSync(new URL("./fixtures/" + name, import.meta.url), "utf8");

test("planNewMap output round-trips through readLegacyMap", () => {
  const plan = nm.planNewMap("  My: Map ", "Maps", () => false, () => "map-1");
  assert.equal(plan.path, "Maps/My Map.md");
  const doc = lm.readLegacyMap(plan.markdown);
  assert.equal(doc.map.title, "My Map");
  assert.equal(doc.map.id, "map-1");
  assert.deepEqual(JSON.parse(JSON.stringify(doc.map.nodes)), []);
  assert.match(plan.markdown, /^---\nvisual-agent-map: true\n---/);
});

test("planNewMap never targets an existing path", () => {
  const existing = new Set(["Maps/Plan.md", "Maps/Plan 2.md"]);
  const plan = nm.planNewMap("Plan", "Maps/", p => existing.has(p), () => "x");
  assert.equal(plan.path, "Maps/Plan 3.md");
  assert.ok(!existing.has(plan.path));
});

test("planNewMap rejects empty titles, empty ids and traversal folders", () => {
  assert.throws(() => nm.planNewMap("  /// ", "", () => false, () => "x"));
  assert.throws(() => nm.planNewMap("A", "", () => false, () => ""));
  assert.throws(() => nm.planNewMap("A", "../x", () => false, () => "x"));
  assert.equal(nm.planNewMap("A", "", () => false, () => "x").path, "A.md");
});

for (const name of ["legacy-aim.md", "sharing.md", "taiwan-travel.md"]) {
  test("rename-follow retargets one node and preserves everything else: " + name, () => {
    const original = fx(name);
    const before = lm.readLegacyMap(original).map;
    const target = before.nodes[before.nodes.length - 1];
    const next = rf.retargetMapForRename(original, target.path, "Renamed/Target note.md");
    assert.ok(next);
    const after = lm.readLegacyMap(next).map;
    const expected = JSON.parse(JSON.stringify(before));
    expected.nodes[expected.nodes.length - 1].path = "Renamed/Target note.md";
    assert.deepEqual(JSON.parse(JSON.stringify(after)), expected);
    const block = /^```agent-map[\s\S]*?^```/m;
    assert.equal(next.replace(block, ""), original.replace(block, ""));
  });
}

test("rename-follow returns null when the map does not reference the note", () => {
  assert.equal(rf.retargetMapForRename(fx("sharing.md"), "Unrelated.md", "Other.md"), null);
});

test("rename-follow follows folder renames and rejects duplicates", () => {
  const md = "```agent-map\n" + JSON.stringify({ version: 1, id: "m", title: "T", viewport: { x: 0, y: 0, zoom: 1 }, nodes: [
    { id: "a", path: "F/a.md", parentId: null, x: 0, y: 0, collapsed: false, extra: { k: 1 } },
    { id: "b", path: "F/sub/b.md", parentId: "a", x: 1, y: 1, collapsed: false },
    { id: "c", path: "Fx/c.md", parentId: "a", x: 2, y: 2, collapsed: false },
    { id: "d", path: "G/a.md", parentId: "a", x: 3, y: 3, collapsed: false },
  ] }, null, 2) + "\n```\n";
  const next = lm.readLegacyMap(rf.retargetMapForRename(md, "F", "H")).map;
  assert.deepEqual(JSON.parse(JSON.stringify(next.nodes.map(n => n.path))), ["H/a.md", "H/sub/b.md", "Fx/c.md", "G/a.md"]);
  assert.deepEqual(JSON.parse(JSON.stringify(next.nodes[0].extra)), { k: 1 });
  assert.throws(() => rf.retargetMapForRename(md, "F/a.md", "g/A.md"), /duplicate/);
  assert.throws(() => rf.retargetMapForRename(md, "F/a.md", " "));
});

test("rename-follow result is one undo entry in the guarded history", async () => {
  const h = bundle("src/application/legacy-history.ts");
  const original = fx("sharing.md");
  const node = lm.readLegacyMap(original).map.nodes[0];
  let disk = original;
  let history = h.createLegacyHistory(original);
  const next = rf.retargetMapForRename(history.present, node.path, "Moved.md");
  const expected = history.present;
  history = await (async () => { await Promise.resolve(); disk = h.compareAndSwap(expected, next)(disk); return h.recordLegacyState(history, next); })();
  assert.equal(history.past.length, 1);
  assert.equal(disk, next);
  history = await h.undoLegacy(history, async () => disk, async t => { disk = t; });
  assert.equal(disk, original);
  assert.equal(history.past.length, 0);
});
