import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, Date, RegExp, Set });
  return module.exports;
}
const S = load("src/application/map-session.ts");
const B = load("src/application/backup.ts");
const H = load("src/application/legacy-history.ts");
const fixture = name => readFileSync(new URL(`./fixtures/${name}.md`, import.meta.url), "utf8");
const sharing = fixture("sharing");
const aim = fixture("legacy-aim");
const PATH = "Maps/Map.md";

function ports(initial, { failBackup = false, mutateBeforeProcess = null } = {}) {
  const files = new Map();
  const p = { text: initial, writes: 0, files, clock: 0 };
  p.read = async () => p.text;
  p.process = async fn => {
    if (mutateBeforeProcess) { p.text = mutateBeforeProcess(p.text); mutateBeforeProcess = null; }
    const next = fn(p.text);
    p.writes++;
    p.text = next;
  };
  p.now = () => new Date(Date.UTC(2026, 11, 9, 0, 0, p.clock++));
  p.backups = {
    exists: path => files.has(path),
    create: async (path, text) => {
      if (failBackup) throw new Error("disk full");
      if (files.has(path)) throw new Error("exists");
      files.set(path, text);
    },
    read: async path => files.get(path),
  };
  return p;
}
const move = (x, y) => [{ type: "move", id: "rich", x, y }];

test("edit backs up once, writes once, records one undo entry", async () => {
  const p = ports(sharing);
  let s = S.openSession(PATH, sharing);
  s = await S.sessionEdit(s, p, [...move(1, 2), { type: "move", id: "rich", x: 3, y: 4 }]);
  assert.equal(p.files.size, 1);
  assert.equal([...p.files.values()][0], sharing);
  assert.equal(p.writes, 1);
  assert.equal(s.history.past.length, 1);
  assert.equal(s.backedUp, true);
  s = await S.sessionEdit(s, p, move(5, 6));
  assert.equal(p.files.size, 1, "no second backup within a session");
  s = await S.sessionUndo(s, p);
  s = await S.sessionUndo(s, p);
  assert.equal(p.text, sharing);
  s = await S.sessionRedo(s, p);
  assert.equal(p.text, s.history.present);
  assert.notEqual(p.text, sharing);
});

test("backup failure means zero writes", async () => {
  const p = ports(sharing, { failBackup: true });
  const s = S.openSession(PATH, sharing);
  await assert.rejects(() => S.sessionEdit(s, p, move(1, 2)), /disk full/);
  assert.equal(p.writes, 0);
  assert.equal(p.text, sharing);
});

test("disk changed before first edit: no backup, no write, conflict", async () => {
  const p = ports(sharing);
  const s = S.openSession(PATH, sharing);
  p.text = sharing + "\n";
  await assert.rejects(() => S.sessionEdit(s, p, move(1, 2)), new RegExp(H.CONFLICT_MESSAGE));
  assert.equal(p.writes, 0);
  assert.equal(p.files.size, 0);
});

test("concurrent change between read and process leaves disk unchanged", async () => {
  const p = ports(sharing, { mutateBeforeProcess: t => t + "\nexternal" });
  const s = S.openSession(PATH, sharing);
  await assert.rejects(() => S.sessionEdit(s, p, move(1, 2)), new RegExp(H.CONFLICT_MESSAGE));
  assert.equal(p.text, sharing + "\nexternal");
  assert.equal(p.writes, 0);
});

test("external change and rename reset backup; next edit re-backs-up", async () => {
  const p = ports(sharing);
  let s = await S.sessionEdit(S.openSession(PATH, sharing), p, move(1, 2));
  assert.equal(S.sessionExternal(s, s.history.present), s, "own write is unchanged");
  p.text = aim;
  s = S.sessionExternal(s, aim);
  assert.equal(s.backedUp, false);
  assert.equal(s.history.past.length, 0, "undo cannot resurrect pre-conflict text");
  const aimMove = [{ type: "move", id: "dc58c8f6-41dd-4381-9e83-39187c45921c", x: 9, y: 9 }];
  s = await S.sessionEdit(s, p, aimMove);
  assert.equal(p.files.size, 2);
  assert.ok([...p.files.values()].includes(aim));
  s = S.sessionRenamed(s, "Maps/Renamed.md");
  assert.equal(s.backedUp, false);
  assert.equal(s.path, "Maps/Renamed.md");
  s = await S.sessionEdit(s, p, [{ ...aimMove[0], x: 10 }]);
  assert.equal(p.files.size, 3);
  assert.ok([...p.files.keys()].some(k => k.startsWith("Maps/Renamed.vam-backup-")));
});

test("AIM fixture edits preserve unknown extension fields", async () => {
  const p = ports(aim);
  await S.sessionEdit(S.openSession(PATH, aim), p, [{ type: "move", id: "dc58c8f6-41dd-4381-9e83-39187c45921c", x: 9, y: 9 }]);
  for (const marker of ['"aimKind"', '"aimConvergesFromNodeIds"', '"aim"']) {
    assert.equal(p.text.split(marker).length, aim.split(marker).length, marker);
  }
  const strip = t => t.replace(/"x": -?\d+,\s*"y": -?\d+/g, "");
  assert.equal(strip(p.text).length, strip(aim).length);
});

test("restore: invalid backup refused, concurrent change refused, valid restore undoable", async () => {
  const p = ports(sharing);
  let s = await S.sessionEdit(S.openSession(PATH, sharing), p, move(1, 2));
  const edited = p.text;
  await assert.rejects(() => S.sessionRestore(s, p, "not a map"), /not a valid map/);
  assert.equal(p.text, edited);
  p.text = edited + "\n";
  await assert.rejects(() => S.sessionRestore(s, p, sharing), /changed/);
  p.text = edited;
  const writes = p.writes;
  s = await S.sessionRestore(s, p, sharing);
  assert.equal(p.text, sharing);
  assert.equal(p.writes, writes + 1);
  s = await S.sessionUndo(s, p);
  assert.equal(p.text, edited);
});

test("restore in a fresh session backs up current text first", async () => {
  const p = ports(sharing);
  const s = S.openSession(PATH, sharing);
  const target = (await (async () => { const q = ports(sharing); await S.sessionEdit(S.openSession(PATH, sharing), q, move(7, 7)); return q.text; })());
  await S.sessionRestore(s, p, target);
  assert.deepEqual([...p.files.values()], [sharing]);
  assert.equal(p.text, target);
});

test("listBackups: newest first, ignores lookalikes", () => {
  const all = [
    "Maps/Map.vam-backup-2026-12-08T10-00-00-000Z.md",
    "Maps/Map.vam-backup-2026-12-09T10-00-00-000Z.md",
    "Maps/Map.vam-backup-2026-12-09T10-00-00-000Z-2.md",
    "Maps/Map.vam-backup-2026-12-09T10-00-00-000Z-1.md",
    "Maps/MapX.vam-backup-2026-12-10T10-00-00-000Z.md",
    "Other/Map.vam-backup-2026-12-10T10-00-00-000Z.md",
    "Maps/Map.vam-backup-2026-12-10T10-00-00Z.md",
    "Maps/Map.vam-backup-2026-12-10T10-00-00-000Z.md.bak",
    "Maps/Map.md",
    "Maps/Map.vam-backup-2026-12-09T10-00-00-000Z.md",
  ];
  assert.deepEqual([...B.listBackups("Maps/Map.md", all)], [
    "Maps/Map.vam-backup-2026-12-09T10-00-00-000Z-2.md",
    "Maps/Map.vam-backup-2026-12-09T10-00-00-000Z.md",
    "Maps/Map.vam-backup-2026-12-08T10-00-00-000Z.md",
  ]);
  const generated = B.backupPathFor("A (1)/M+.md", new Date(Date.UTC(2026, 0, 1)), () => false);
  assert.deepEqual([...B.listBackups("A (1)/M+.md", [generated, "A (1)/MM.vam-backup-2026-01-01T00-00-00-000Z.md"])], [generated]);
  assert.deepEqual([...B.listBackups("", all)], []);
});
