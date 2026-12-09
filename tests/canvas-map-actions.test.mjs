import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import vm from "node:vm";

function load(rel, requireMap = {}) {
  const source = readFileSync(new URL(rel, import.meta.url), "utf8");
  const compiled = transformSync(source, { loader: "ts", format: "cjs" }).code;
  const module = { exports: {} };
  const require = (id) => {
    if (id in requireMap) return requireMap[id];
    throw new Error("unexpected import " + id);
  };
  vm.runInNewContext(compiled, { module, exports: module.exports, require, Math, Number, Map, Set, String, Error });
  return module.exports;
}
const canvas = load("../src/features/canvas/canvas-model.ts");
const m = load("../src/features/canvas/map-actions.ts", { "./canvas-model": canvas });

const node = (id, path, parentId = null, x = 0, y = 0) => ({ id, path, parentId, x, y, collapsed: false });
const doc = (nodes) => ({ original: "", map: { version: 1, id: "m", title: "T", nodes, viewport: { x: 0, y: 0, zoom: 1 } } });
let counter = 0;
const newId = () => "n" + ++counter;

test("planNewTopicNote creates a child add-node edit placed by placeNewNode", () => {
  const d = doc([node("root", "Root.md", null, 0, 0)]);
  const plan = m.planNewTopicNote(d, "root", "Child idea", () => false, () => "c1", "Topics");
  assert.equal(plan.path, "Topics/Child idea.md");
  assert.equal(plan.content, "# Child idea\n");
  const pos = canvas.placeNewNode(d.map.nodes, "root");
  assert.deepEqual({ ...plan.edit }, { type: "add-node", id: "c1", path: "Topics/Child idea.md", parentId: "root", x: pos.x, y: pos.y });
});

test("planNewTopicNote never picks an existing note or a map path", () => {
  const disk = new Set(["Idea.md", "Idea 2.md"]);
  const d = doc([node("a", "idea 3.md")]);
  const plan = m.planNewTopicNote(d, null, "Idea", p => disk.has(p), newId);
  assert.equal(plan.path, "Idea 4.md");
  assert.ok(!disk.has(plan.path));
});

test("planNewTopicNote strips illegal characters and rejects empty titles", () => {
  const plan = m.planNewTopicNote(doc([]), null, '  a/b:c*?"<>|#^[x] ', () => false, newId);
  assert.equal(plan.path, "a b c x.md");
  assert.throws(() => m.planNewTopicNote(doc([]), null, "  /:*  ", () => false, newId), /empty/);
  assert.throws(() => m.planNewTopicNote(doc([]), null, "...", () => false, newId), /empty/);
  assert.throws(() => m.planNewTopicNote(doc([]), null, "x", () => false, newId, "../outside"), /folder/i);
});

test("planNewTopicNote rejects unknown parents and avoids duplicate ids", () => {
  const d = doc([node("dup", "A.md")]);
  assert.throws(() => m.planNewTopicNote(d, "missing", "x", () => false, newId), /Unknown parent/);
  const ids = ["dup", "dup", "fresh"];
  const plan = m.planNewTopicNote(d, null, "B", () => false, () => ids.shift());
  assert.equal(plan.edit.id, "fresh");
  assert.throws(() => m.planNewTopicNote(d, null, "B", () => false, () => "dup"), /unique node id/);
});

test("planNewTopicNote does not mutate the document", () => {
  const d = doc([node("root", "Root.md")]);
  const before = JSON.stringify(d);
  m.planNewTopicNote(d, "root", "New", () => false, newId);
  assert.equal(JSON.stringify(d), before);
});

test("mapKeyAction maps undo/redo/remove/rename/open/nudge", () => {
  const k = (key, mod = false, shift = false, editingText = false) => m.mapKeyAction({ key, mod, shift, editingText });
  assert.equal(k("z", true), "undo");
  assert.equal(k("Z", true, true), "redo");
  assert.equal(k("y", true), "redo");
  assert.equal(k("Delete"), "remove");
  assert.equal(k("Backspace"), "remove");
  assert.equal(k("F2"), "rename");
  assert.equal(k("Enter"), "open");
  assert.equal(k("ArrowUp"), "nudge");
  assert.equal(k("ArrowLeft", false, true), "nudge");
  assert.equal(k("a"), null);
  assert.equal(k("s", true), null);
});

test("mapKeyAction does nothing while editing text", () => {
  for (const key of ["z", "Delete", "Backspace", "Enter", "F2", "ArrowUp"]) {
    assert.equal(m.mapKeyAction({ key, mod: key === "z", shift: false, editingText: true }), null);
  }
});
