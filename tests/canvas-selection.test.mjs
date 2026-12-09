import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, Date, RegExp, Set, Map, JSON });
  return module.exports;
}
const S = load("src/features/canvas/selection.ts");
const E = load("src/adapters/legacy-edit.ts");
const n = (id, parentId = null) => ({ id, path: `Notes/${id}.md`, parentId, x: 0, y: 0, collapsed: false });
// r ─ a ─ a1 ─ a11 ; r ─ b ; s (second root)
const nodes = [n("r"), n("a", "r"), n("a1", "a"), n("a11", "a1"), n("b", "r"), n("s")];
const sel = (...ids) => ({ ids: new Set(ids), anchor: ids.at(-1) ?? null });
const plain = x => JSON.parse(JSON.stringify(x));
const ids = s => [...s.ids].sort();
const mapText = list => "# Map\n\n```agent-map\n" + JSON.stringify({ version: 1, id: "m", title: "T", nodes: list, viewport: { x: 0, y: 0, zoom: 1 } }, null, 2) + "\n```\n";

test("MAP-06 toggle: plain click resets, additive click toggles and moves anchor", () => {
  let s = S.toggle(S.emptySelection(), "a", false);
  assert.deepEqual(ids(s), ["a"]);
  s = S.toggle(s, "b", true);
  assert.deepEqual(ids(s), ["a", "b"]);
  assert.equal(s.anchor, "b");
  s = S.toggle(s, "b", true);
  assert.deepEqual(ids(s), ["a"]);
  assert.equal(s.anchor, "a");
  s = S.toggle(s, "s", false);
  assert.deepEqual(ids(s), ["s"]);
  s = S.toggle(s, "s", true);
  assert.equal(s.ids.size, 0);
  assert.equal(s.anchor, null);
});

test("MAP-06 selectBranch selects root and descendants; unknown root is empty", () => {
  assert.deepEqual(ids(S.selectBranch(nodes, "a")), ["a", "a1", "a11"]);
  assert.equal(S.selectBranch(nodes, "a").anchor, "a");
  assert.equal(S.selectBranch(nodes, "zzz").ids.size, 0);
});

test("MAP-06 pruneSelection drops ids that vanished after an external modify", () => {
  const s = sel("a", "b", "gone");
  const p = S.pruneSelection({ ids: s.ids, anchor: "gone" }, nodes);
  assert.deepEqual(ids(p), ["a", "b"]);
  assert.ok(p.anchor === "a" || p.anchor === "b");
  const same = sel("a");
  assert.equal(S.pruneSelection(same, nodes), same, "unchanged selection is returned as-is");
});

test("MAP-06 bulkReparent refuses cycles and empty selections with zero edits", () => {
  assert.deepEqual(plain(S.bulkReparentEdits(nodes, sel("a"), "a11")), { error: "cycle" });
  assert.deepEqual(plain(S.bulkReparentEdits(nodes, sel("a"), "a")), { error: "cycle" });
  assert.deepEqual(plain(S.bulkReparentEdits(nodes, sel(), "r")), { error: "empty" });
  assert.deepEqual(plain(S.bulkReparentEdits(nodes, sel("missing"), "r")), { error: "empty" });
  assert.deepEqual(plain(S.bulkReparentEdits(nodes, sel("a"), "nope")), { error: "missing-parent" });
});

test("MAP-06 bulkReparent moves only top-level selected branches and keeps inner structure", () => {
  const edits = S.bulkReparentEdits(nodes, sel("a", "a1", "b"), "s");
  assert.deepEqual(plain(edits), [{ type: "reparent", id: "a", parentId: "s" }, { type: "reparent", id: "b", parentId: "s" }]);
  const next = E.patchLegacyMapBatch(mapText(nodes), edits);
  const parsed = JSON.parse(next.match(/```agent-map\n([\s\S]*?)\n```/)[1]);
  assert.equal(parsed.nodes.find(x => x.id === "a1").parentId, "a");
  assert.deepEqual(plain(S.bulkReparentEdits(nodes, sel("a"), "r")), [], "already under target: no-op");
});

test("MAP-06 bulkRemove emits only top-level removes so the batch applies cleanly", () => {
  const edits = S.bulkRemoveEdits(nodes, sel("a", "a11", "s"));
  assert.deepEqual(plain(edits), [{ type: "remove-node", id: "a" }, { type: "remove-node", id: "s" }]);
  const next = E.patchLegacyMapBatch(mapText(nodes), edits);
  const parsed = JSON.parse(next.match(/```agent-map\n([\s\S]*?)\n```/)[1]);
  assert.deepEqual(parsed.nodes.map(x => x.id), ["r", "b"]);
  assert.deepEqual(plain(S.bulkRemoveEdits(nodes, sel())), []);
});

test("MAP-06 focusBranchIds includes the branch and its ancestors only", () => {
  assert.deepEqual([...S.focusBranchIds(nodes, "a1")].sort(), ["a", "a1", "a11", "r"]);
  assert.equal(S.focusBranchIds(nodes, "zzz").size, 0);
});

test("MAP-06 helpers tolerate parent cycles in malformed data", () => {
  const cyc = [n("x", "y"), n("y", "x")];
  assert.deepEqual(ids(S.selectBranch(cyc, "x")), ["x", "y"]);
  assert.ok(Array.isArray(S.bulkRemoveEdits(cyc, sel("x"))));
  assert.ok(S.focusBranchIds(cyc, "x").has("y"));
});
