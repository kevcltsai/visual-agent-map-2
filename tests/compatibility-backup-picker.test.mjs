import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, Date, RegExp, Set, Map, JSON, Number, String, Promise });
  return module.exports;
}
const V = load("src/features/canvas/view-controller.ts");
const B = load("src/application/backup-browser.ts");
const I = load("src/features/i18n/compatibility.ts");
const sharing = readFileSync(new URL("./fixtures/sharing.md", import.meta.url), "utf8");
const PATH = "Maps/Map.md";
const move = (x, y) => [{ type: "move", id: "rich", x, y }];

function harness({ confirm = true } = {}) {
  const files = new Map();
  const h = { text: sharing, writes: 0, files, clock: 0, notices: [], confirms: [], mapPath: PATH, open: true };
  const ports = {
    read: async () => h.text,
    process: async fn => { h.writes++; h.text = fn(h.text); },
    now: () => new Date(Date.UTC(2026, 11, 9, 0, 0, h.clock++)),
    backups: {
      exists: p => files.has(p),
      create: async (p, t) => { if (files.has(p)) throw new Error("exists"); files.set(p, t); },
      read: async p => files.get(p),
    },
    notify: m => h.notices.push(m),
  };
  h.c = V.createViewController(ports);
  h.c.open(PATH, sharing);
  h.deps = {
    mapPath: () => (h.open ? h.mapPath : null),
    controller: () => (h.open ? h.c : null),
    listPaths: () => [PATH, ...files.keys()],
    read: async p => { if (!files.has(p)) throw new Error("missing"); return files.get(p); },
    confirm: async msg => { h.confirms.push(msg); return confirm; },
    notify: m => h.notices.push(m),
    text: (k, p) => I.compatibilityText("en", k, p),
  };
  return h;
}

async function withBackup(h) {
  assert.equal(await h.c.edit(move(500, 600)), true);
  assert.equal(h.files.size, 1);
  return h.text;
}

test("no open map: list and restore do nothing and write nothing", async () => {
  const h = harness();
  h.open = false;
  const l = await B.listBackupsForRestore(h.deps);
  assert.equal(l.kind, "no-map");
  const r = await B.restoreListedBackup(h.deps, l, { path: "x", takenAt: "t", valid: true, sequence: 1 });
  assert.equal(r.kind, "no-map");
  assert.equal(h.writes, 0);
  assert.equal(h.confirms.length, 0);
  assert.match(h.notices[0], /Open a map/);
});

test("valid restore asks consent, goes through the controller, is undoable, and leaves backups untouched", async () => {
  const h = harness();
  const edited = await withBackup(h);
  const backupsBefore = new Map(h.files);
  const l = await B.listBackupsForRestore(h.deps);
  assert.equal(l.kind, "ok");
  assert.equal(l.entries.length, 1);
  assert.match(B.backupEntryLabel(l.entries[0], h.deps.text), /nodes/);
  const r = await B.restoreListedBackup(h.deps, l, l.entries[0]);
  assert.equal(r.kind, "restored");
  assert.equal(h.confirms.length, 1);
  assert.match(h.confirms[0], /can be undone/);
  assert.equal(h.text, sharing);
  for (const [p, t] of backupsBefore) assert.equal(h.files.get(p), t, "backup bytes unchanged");
  assert.equal(await h.c.undo(), true);
  assert.equal(h.text, edited);
});

test("declined consent writes nothing", async () => {
  const h = harness({ confirm: false });
  const edited = await withBackup(h);
  const writes = h.writes;
  const l = await B.listBackupsForRestore(h.deps);
  assert.equal((await B.restoreListedBackup(h.deps, l, l.entries[0])).kind, "cancelled");
  assert.equal(h.writes, writes);
  assert.equal(h.text, edited);
});

test("map changed on disk after the list was built: restore refuses and writes nothing", async () => {
  const h = harness();
  await withBackup(h);
  const l = await B.listBackupsForRestore(h.deps);
  const external = h.text + "\nconcurrent edit\n";
  h.text = external; // external edit not yet seen by the controller
  const writes = h.writes;
  const r = await B.restoreListedBackup(h.deps, l, l.entries[0]);
  assert.notEqual(r.kind, "restored");
  assert.equal(h.writes, writes);
  assert.equal(h.text, external);
});

test("backup changed after listing, or open map switched: refused without write", async () => {
  const h = harness();
  await withBackup(h);
  const l = await B.listBackupsForRestore(h.deps);
  const [bp] = h.files.keys();
  h.files.set(bp, sharing.replace("share-fixture", "tampered"));
  const writes = h.writes;
  assert.equal((await B.restoreListedBackup(h.deps, l, l.entries[0])).kind, "changed");
  h.files.set(bp, l.texts.get(bp));
  h.mapPath = "Other/Map.md";
  assert.equal((await B.restoreListedBackup(h.deps, l, l.entries[0])).kind, "changed");
  assert.equal(h.writes, writes);
});

test("invalid backup is listed but cannot be restored", async () => {
  const h = harness();
  h.files.set("Maps/Map.vam-backup-2026-01-01T00-00-00-000Z.md", "not a map");
  const l = await B.listBackupsForRestore(h.deps);
  assert.equal(l.kind, "ok");
  assert.equal(l.entries[0].valid, false);
  assert.match(B.backupEntryLabel(l.entries[0], h.deps.text), /corrupt/);
  assert.equal((await B.restoreListedBackup(h.deps, l, l.entries[0])).kind, "invalid");
  // a forged "valid" copy of an invalid entry is still refused
  assert.equal((await B.restoreListedBackup(h.deps, l, { ...l.entries[0], valid: true })).kind, "invalid");
  assert.equal(h.writes, 0);
  assert.equal(h.confirms.length, 0);
});

test("busy controller: nothing happens", async () => {
  const h = harness();
  await withBackup(h);
  const l = await B.listBackupsForRestore(h.deps);
  const real = h.c;
  h.c = { busy: true, restore: async () => { throw new Error("must not be called"); } };
  assert.equal((await B.listBackupsForRestore(h.deps)).kind, "busy");
  assert.equal((await B.restoreListedBackup(h.deps, l, l.entries[0])).kind, "busy");
  assert.equal(h.confirms.length, 0);
  h.c = real;
});

test("no backups: notice and empty listing", async () => {
  const h = harness();
  const l = await B.listBackupsForRestore(h.deps);
  assert.equal(l.kind, "empty");
  assert.match(h.notices.at(-1), /No backups found for Maps\/Map\.md/);
});

test("compatibility catalog: identical keys and placeholders in every locale", () => {
  const keys = Object.keys(I.messages.en).sort();
  for (const loc of ["zh-TW", "zh-CN"]) {
    assert.deepEqual(Object.keys(I.messages[loc]).sort(), keys);
    for (const k of keys) {
      const ph = s => (s.match(/\{\w+\}/g) ?? []).sort().join();
      assert.equal(ph(I.messages[loc][k]), ph(I.messages.en[k]), `${loc} ${k}`);
    }
  }
  assert.equal(I.compatibilityText("xx", "compatibility.backup.restored", { takenAt: "T" }), "Restored backup from T");
  assert.equal(I.compatibilityText("zh-TW", "nope"), "nope");
});
