import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";
const load = entry => {
  const text = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(text, { module, exports: module.exports });
  return module.exports;
};
const H = load("src/adapters/legacy-history.ts");
const { patchLegacyMap, guardedLegacyWrite } = load("src/adapters/legacy-edit.ts");
const fixture = readFileSync(new URL("./fixtures/sharing.md", import.meta.url), "utf8");
const aim = readFileSync(new URL("./fixtures/legacy-aim.md", import.meta.url), "utf8");

test("undo and redo restore exact snapshots", () => {
  const moved = patchLegacyMap(fixture, { type: "move", id: "rich", x: 1, y: 2 });
  let h = H.recordChange(H.createHistory(fixture), moved);
  assert.equal(H.canUndo(h), true);
  h = H.stepUndo(h);
  assert.equal(h.present, fixture);
  assert.equal(H.canRedo(h), true);
  h = H.stepRedo(h);
  assert.equal(h.present, moved);
  assert.throws(() => H.stepRedo(h), /Nothing to redo/);
});

test("a new change clears redo and history is bounded", () => {
  let h = H.createHistory(fixture, 2);
  const a = patchLegacyMap(fixture, { type: "move", id: "rich", x: 1, y: 1 });
  const b = patchLegacyMap(a, { type: "move", id: "rich", x: 2, y: 2 });
  const c = patchLegacyMap(b, { type: "move", id: "rich", x: 3, y: 3 });
  h = H.recordChange(H.recordChange(H.recordChange(h, a), b), c);
  assert.deepEqual([...h.past], [a, b]);
  h = H.stepUndo(h);
  h = H.recordChange(h, patchLegacyMap(b, { type: "collapse", id: "rich", collapsed: true }));
  assert.equal(H.canRedo(h), false);
  assert.equal(H.recordChange(h, h.present), h);
  assert.throws(() => H.createHistory(fixture, 0), /limit/);
});

test("undo of node removal restores unknown legacy extension fields byte-for-byte", async () => {
  const id = JSON.parse(aim.match(/```agent-map\n([\s\S]*?)```/)[1]).nodes.at(-1).id;
  let saved = aim;
  const read = async () => saved, write = async next => { saved = next; };
  const removed = await guardedLegacyWrite(read, write, aim, { type: "remove-node", id });
  let h = H.recordChange(H.createHistory(aim), removed);
  h = await H.guardedHistoryStep(read, write, h, "undo");
  assert.equal(saved, aim);
  h = await H.guardedHistoryStep(read, write, h, "redo");
  assert.equal(saved, removed);
});

test("guarded undo refuses to overwrite concurrent vault edits", async () => {
  const moved = patchLegacyMap(fixture, { type: "move", id: "rich", x: 5, y: 5 });
  const h = H.recordChange(H.createHistory(fixture), moved);
  let writes = 0;
  await assert.rejects(H.guardedHistoryStep(async () => moved + "\nexternal", async () => { writes++; }, h, "undo"), /changed/);
  await assert.rejects(H.guardedHistoryStep(async () => moved, async () => { writes++; }, H.createHistory(fixture), "undo"), /Nothing to undo/);
  assert.equal(writes, 0);
});
