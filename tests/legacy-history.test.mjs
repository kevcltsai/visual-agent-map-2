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
const H = load("src/application/legacy-history.ts");
const { topicLabel } = load("src/adapters/legacy-map.ts");
const fixture = readFileSync(new URL("./fixtures/sharing.md", import.meta.url), "utf8");

function fakeVault(initial) {
  const vault = { text: initial, writes: 0 };
  vault.read = async () => vault.text;
  vault.write = async next => { vault.writes++; vault.text = next; };
  return vault;
}

test("edit, undo and redo round-trip the exact Markdown", async () => {
  const vault = fakeVault(fixture);
  let h = H.createLegacyHistory(fixture);
  assert.equal(H.canUndo(h), false);
  h = await H.applyLegacyEdit(h, vault.read, vault.write, { type: "move", id: "rich", x: 999, y: 111 });
  const moved = vault.text;
  assert.match(moved, /"x": 999/);
  assert.equal(H.canUndo(h), true);
  h = await H.undoLegacy(h, vault.read, vault.write);
  assert.equal(vault.text, fixture, "undo restores byte-identical original");
  assert.equal(H.canRedo(h), true);
  h = await H.redoLegacy(h, vault.read, vault.write);
  assert.equal(vault.text, moved);
  assert.equal(h.present, moved);
  assert.equal(H.canRedo(h), false);
});

test("undo refuses to overwrite concurrent external edits", async () => {
  const vault = fakeVault(fixture);
  let h = H.createLegacyHistory(fixture);
  h = await H.applyLegacyEdit(h, vault.read, vault.write, { type: "collapse", id: "rich", collapsed: true });
  vault.text = vault.text + "\nUser typed this on another device.\n";
  const writes = vault.writes;
  await assert.rejects(H.undoLegacy(h, vault.read, vault.write), /changed/);
  assert.equal(vault.writes, writes);
  assert.match(vault.text, /another device/);
});

test("redo refuses to overwrite concurrent external edits", async () => {
  const vault = fakeVault(fixture);
  let h = H.createLegacyHistory(fixture);
  h = await H.applyLegacyEdit(h, vault.read, vault.write, { type: "rename-map", title: "Renamed" });
  h = await H.undoLegacy(h, vault.read, vault.write);
  vault.text = fixture.replace("visual-agent-map: true", "visual-agent-map: true\nextra: 1");
  await assert.rejects(H.redoLegacy(h, vault.read, vault.write), /changed/);
  assert.match(vault.text, /extra: 1/);
});

test("a failed edit leaves history and file untouched", async () => {
  const vault = fakeVault(fixture);
  const h = H.createLegacyHistory(fixture);
  await assert.rejects(H.applyLegacyEdit(h, vault.read, vault.write, { type: "move", id: "missing", x: 0, y: 0 }), /Missing topic/);
  assert.equal(vault.writes, 0);
  assert.equal(H.canUndo(h), false);
});

test("a new edit clears redo and empty stacks are rejected", async () => {
  const vault = fakeVault(fixture);
  let h = H.createLegacyHistory(fixture);
  await assert.rejects(H.undoLegacy(h, vault.read, vault.write), /Nothing to undo/);
  await assert.rejects(H.redoLegacy(h, vault.read, vault.write), /Nothing to redo/);
  h = await H.applyLegacyEdit(h, vault.read, vault.write, { type: "move", id: "rich", x: 1, y: 1 });
  h = await H.undoLegacy(h, vault.read, vault.write);
  h = await H.applyLegacyEdit(h, vault.read, vault.write, { type: "move", id: "rich", x: 2, y: 2 });
  assert.equal(H.canRedo(h), false);
  assert.equal(h.past.length, 1);
});

test("history is bounded and remove-node undo restores descendants", async () => {
  const vault = fakeVault(fixture);
  let h = H.createLegacyHistory(fixture, 2);
  h = await H.applyLegacyEdit(h, vault.read, vault.write, { type: "add-node", id: "child", path: "Notes/child.md", parentId: "rich", x: 5, y: 5 });
  const withChild = vault.text;
  h = await H.applyLegacyEdit(h, vault.read, vault.write, { type: "remove-node", id: "rich" });
  assert.doesNotMatch(vault.text, /"id": "child"/);
  h = await H.undoLegacy(h, vault.read, vault.write);
  assert.equal(vault.text, withChild);
  h = await H.applyLegacyEdit(h, vault.read, vault.write, { type: "move", id: "root", x: 3, y: 3 });
  h = await H.applyLegacyEdit(h, vault.read, vault.write, { type: "move", id: "root", x: 4, y: 4 });
  assert.equal(h.past.length, 2);
  assert.throws(() => H.createLegacyHistory(fixture, 0), /limit/);
});

test("history rejects invalid documents", () => {
  assert.throws(() => H.createLegacyHistory("# no map here"), /agent-map/);
  const h = H.createLegacyHistory(fixture);
  assert.throws(() => H.recordLegacyState(h, "broken"), /agent-map/);
  assert.equal(H.recordLegacyState(h, fixture), h);
});

test("topic labels strip only a trailing .md extension", () => {
  assert.equal(topicLabel({ id: "a", path: "Folder/My note.md" }), "My note");
  assert.equal(topicLabel({ id: "a", path: "Folder/smd.txt" }), "smd.txt");
  assert.equal(topicLabel({ id: "a", path: "Folder/Upper.MD" }), "Upper");
  assert.equal(topicLabel({ id: "fallback", path: "Folder/.md" }), "fallback");
});

test("compareAndSwap refuses to replace text that changed under the vault lock", () => {
  assert.equal(H.compareAndSwap("a", "b")("a"), "b");
  assert.throws(() => H.compareAndSwap("a", "b")("a-edited-elsewhere"), new RegExp(H.CONFLICT_MESSAGE));
});

test("undo after an external edit and CAS-backed write never overwrites the external text", async () => {
  const vault = fakeVault(fixture);
  let h = H.createLegacyHistory(fixture);
  h = await H.applyLegacyEdit(h, vault.read, vault.write, { type: "move", id: "rich", x: 5, y: 6 });
  const external = vault.text.replace('"x": 5', '"x": 7');
  // External write lands between the guarded read and the atomic write.
  const write = async next => { vault.text = external; vault.text = H.compareAndSwap(h.present, next)(vault.text); };
  await assert.rejects(H.undoLegacy(h, vault.read, write), new RegExp(H.CONFLICT_MESSAGE));
  assert.equal(vault.text, external);
});

test("reconcileExternal ignores own writes, reloads on external change, keeps history on invalid text", async () => {
  const vault = fakeVault(fixture);
  let h = H.createLegacyHistory(fixture);
  h = await H.applyLegacyEdit(h, vault.read, vault.write, { type: "move", id: "rich", x: 5, y: 6 });
  assert.equal(H.reconcileExternal(h, vault.text).kind, "unchanged");
  const external = vault.text.replace('"x": 5', '"x": 8');
  const reloaded = H.reconcileExternal(h, external);
  assert.equal(reloaded.kind, "reloaded");
  assert.equal(reloaded.history.present, external);
  assert.equal(H.canUndo(reloaded.history), false);
  assert.equal(H.canRedo(reloaded.history), false);
  const invalid = H.reconcileExternal(h, "not a map");
  assert.equal(invalid.kind, "invalid");
  assert.equal(invalid.history, h);
});
