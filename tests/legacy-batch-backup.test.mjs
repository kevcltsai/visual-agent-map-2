import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error });
  return module.exports;
}
const H = load("src/application/legacy-history.ts");
const E = load("src/adapters/legacy-edit.ts");
const B = load("src/application/backup.ts");
const M = load("src/adapters/legacy-map.ts");
const fixture = name => readFileSync(new URL(`./fixtures/${name}.md`, import.meta.url), "utf8");
const sharing = fixture("sharing");

function fakeVault(initial) {
  const vault = { text: initial, writes: 0 };
  vault.read = async () => vault.text;
  vault.write = async next => { vault.writes++; vault.text = next; };
  return vault;
}

test("batch applies all edits and equals sequential patches", () => {
  const edits = [
    { type: "add-node", id: "n1", path: "Topics/A.md", parentId: "root", x: 10, y: 20 },
    { type: "add-node", id: "n2", path: "Topics/B.md", parentId: "n1", x: 30, y: 40 },
    { type: "move", id: "rich", x: 5, y: 6 },
  ];
  const sequential = edits.reduce((text, e) => E.patchLegacyMap(text, e), sharing);
  assert.equal(E.patchLegacyMapBatch(sharing, edits), sequential);
  assert.equal(E.patchLegacyMapBatch(sharing, []), sharing);
});

test("batch is all-or-nothing: an invalid edit writes nothing and keeps history", async () => {
  const vault = fakeVault(sharing);
  const h = H.createLegacyHistory(sharing);
  const edits = [
    { type: "add-node", id: "n1", path: "Topics/A.md", parentId: "root", x: 0, y: 0 },
    { type: "add-node", id: "n1", path: "Topics/Dup.md", parentId: "root", x: 0, y: 0 },
  ];
  await assert.rejects(H.applyLegacyEdits(h, vault.read, vault.write, edits), /Batch edit 2 of 2/);
  assert.equal(vault.writes, 0);
  assert.equal(vault.text, sharing);
  assert.equal(H.canUndo(h), false);
});

test("batch is one undo entry and undo restores byte-identical text", async () => {
  const vault = fakeVault(sharing);
  let h = H.createLegacyHistory(sharing);
  h = await H.applyLegacyEdits(h, vault.read, vault.write, [
    { type: "add-node", id: "n1", path: "Topics/A.md", parentId: "root", x: 0, y: 0 },
    { type: "add-node", id: "n2", path: "Topics/B.md", parentId: "root", x: 0, y: 0 },
  ]);
  assert.equal(vault.writes, 1);
  assert.equal(h.past.length, 1);
  assert.equal(M.readLegacyMap(vault.text).map.nodes.length, 6);
  h = await H.undoLegacy(h, vault.read, vault.write);
  assert.equal(vault.text, sharing);
});

test("batch refuses when disk changed concurrently", async () => {
  const vault = fakeVault(sharing + "\nexternal edit\n");
  const h = H.createLegacyHistory(sharing);
  await assert.rejects(H.applyLegacyEdits(h, vault.read, vault.write, [{ type: "move", id: "rich", x: 1, y: 1 }]), /changed since/);
  assert.equal(vault.writes, 0);
});

test("batch preserves unknown legacy fields on legacy AIM fixture", () => {
  const aim = fixture("legacy-aim");
  const before = M.readLegacyMap(aim).map;
  const next = E.patchLegacyMapBatch(aim, [{ type: "move", id: before.nodes[0].id, x: 1, y: 2 }]);
  const after = M.readLegacyMap(next).map;
  assert.deepEqual(after.aim, before.aim);
  assert.deepEqual(after.nodes[3].aimConvergesFromNodeIds, before.nodes[3].aimConvergesFromNodeIds);
});

function memStore(initial = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    exists: p => files.has(p),
    create: async (p, t) => { if (files.has(p)) throw new Error("exists"); files.set(p, t); },
    read: async p => files.get(p),
  };
}
const now = () => new Date("2026-12-09T01:02:03.004Z");

test("ensureBackup creates a verified create-only copy and never overwrites", async () => {
  const store = memStore({ "Maps/Map.vam-backup-2026-12-09T01-02-03-004Z.md": "older" });
  const path = await B.ensureBackup("Maps/Map.md", sharing, store, now);
  assert.equal(path, "Maps/Map.vam-backup-2026-12-09T01-02-03-004Z-2.md");
  assert.equal(store.files.get(path), sharing);
  assert.equal(store.files.get("Maps/Map.vam-backup-2026-12-09T01-02-03-004Z.md"), "older");
});

test("ensureBackup fails when read-back differs or map is invalid", async () => {
  const store = memStore();
  store.read = async () => "corrupted";
  await assert.rejects(B.ensureBackup("Map.md", sharing, store, now), /verification failed/);
  await assert.rejects(B.ensureBackup("Map.md", "not a map", memStore(), now));
  await assert.rejects(B.ensureBackup("  ", sharing, memStore(), now), /Invalid map path/);
});

test("planRestore validates backup and refuses if disk moved on", () => {
  const edited = E.patchLegacyMap(sharing, { type: "move", id: "rich", x: 7, y: 7 });
  assert.deepEqual({ ...B.planRestore(sharing, edited, edited) }, { ok: true, next: sharing });
  const moved = B.planRestore(sharing, edited + "x", edited);
  assert.equal(moved.ok, false);
  assert.match(moved.reason, /changed since/);
  const bad = B.planRestore("garbage", edited, edited);
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /not a valid map/);
});
