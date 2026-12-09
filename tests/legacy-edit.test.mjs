import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";
const bundled = buildSync({ entryPoints: ["src/adapters/legacy-edit.ts"], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(bundled, { module, exports: module.exports });
const { patchLegacyMap, guardedLegacyWrite } = module.exports;
const fixture = readFileSync(new URL("./fixtures/sharing.md", import.meta.url), "utf8");
test("moving a topic preserves markdown and extensions", () => {
  const result = patchLegacyMap(fixture, { type: "move", id: "rich", x: 888, y: 222 });
  assert.ok(result.startsWith("---\nvisual-agent-map: true"));
  assert.match(result, /"x": 888/);
  assert.match(result, /"y": 222/);
  assert.equal(fixture.includes('"x": 888'), false);
});
test("invalid edits do not produce a document", () => {
  assert.throws(() => patchLegacyMap(fixture, { type: "reparent", id: "root", parentId: "rich" }), /Parent cycle/);
  assert.throws(() => patchLegacyMap(fixture, { type: "move", id: "root", x: Infinity, y: 0 }), /Invalid coordinates/);
});
test("guarded writes refuse concurrent changes", async () => {
  let writes = 0;
  await assert.rejects(guardedLegacyWrite(async () => fixture + "changed", async () => { writes++; }, fixture, { type: "collapse", id: "rich", collapsed: true }), /changed/);
  assert.equal(writes, 0);
});
test("guarded writes commit a valid edit", async () => {
  let saved = fixture;
  await guardedLegacyWrite(async () => saved, async next => { saved = next; }, fixture, { type: "collapse", id: "rich", collapsed: true });
  assert.match(saved, /"collapsed": true/);
});

test("rename preserves unrelated markdown and rejects empty titles", () => {
  const renamed = patchLegacyMap(fixture, { type: "rename-map", title: "Updated map" });
  assert.match(renamed, /"title": "Updated map"/);
  assert.ok(renamed.startsWith("---\nvisual-agent-map: true"));
  assert.throws(() => patchLegacyMap(fixture, { type: "rename-map", title: " " }), /Invalid map title/);
});

test("add node and remove its descendants without deleting notes", () => {
  const added = patchLegacyMap(fixture, { type: "add-node", id: "new", path: "Notes/new.md", parentId: "rich", x: 600, y: 200 });
  assert.match(added, /"id": "new"/);
  const removed = patchLegacyMap(added, { type: "remove-node", id: "rich" });
  assert.doesNotMatch(removed, /"id": "rich"/);
  assert.doesNotMatch(removed, /"id": "new"/);
  assert.match(removed, /"id": "root"/);
});
test("add node rejects duplicates and unknown parents", () => {
  const base = { type: "add-node", id: "new", path: "Notes/new.md", parentId: null, x: 0, y: 0 };
  assert.throws(() => patchLegacyMap(fixture, { ...base, id: "root" }), /duplicate/);
  assert.throws(() => patchLegacyMap(fixture, { ...base, parentId: "missing" }), /Missing parent/);
});

test("reparent preserves graph validity and rejects descendants", () => {
  const changed = patchLegacyMap(fixture, { type: "reparent", id: "rich", parentId: "links" });
  assert.match(changed, /"id": "rich",[\s\S]*?"parentId": "links"/);
  assert.throws(() => patchLegacyMap(changed, { type: "reparent", id: "links", parentId: "rich" }), /Parent cycle/);
});
