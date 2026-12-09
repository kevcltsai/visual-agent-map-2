import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, RegExp, Set, Map, JSON, Date, Number, String, Promise });
  return module.exports;
}
const R = load("src/application/rename-repair.ts");
const L = load("src/adapters/legacy-map.ts");
const plain = x => JSON.parse(JSON.stringify(x));
const fixture = name => readFileSync(new URL(`./fixtures/${name}.md`, import.meta.url), "utf8");
const BLOCK = /^```agent-map[ \t]*\r?\n[\s\S]*?^```[ \t]*\r?$/m;

function fakeVault(files) {
  const disk = new Map(Object.entries(files));
  const log = [];
  const ports = {
    disk, log,
    async list() { return [...disk.keys()]; },
    async read(p) { if (!disk.has(p)) throw new Error("missing"); return disk.get(p); },
    async process(p, fn) { log.push(["process", p]); const cur = disk.get(p); const next = fn(cur); if (next !== cur) disk.set(p, next); },
    backups: {
      exists: p => disk.has(p),
      async create(p, t) { if (disk.has(p)) throw new Error("exists"); log.push(["backup", p]); disk.set(p, t); },
      async read(p) { return disk.get(p); },
    },
    now: () => new Date("2026-12-09T10:00:00.000Z"),
  };
  return ports;
}

const SHARE = "Private Vault Folder/Share Map/Notes";

test("findReferencingMaps lists only parseable maps referencing the path or folder", () => {
  const maps = [
    { path: "A.md", text: fixture("sharing") },
    { path: "B.md", text: fixture("taiwan-travel") },
    { path: "C.md", text: "not a map" },
    { path: "A.vam-backup-2026-01-01T00-00-00-000Z.md", text: fixture("sharing") },
  ];
  assert.deepEqual(plain(R.findReferencingMaps(maps, `${SHARE}/Rich.md`)), ["A.md"]);
  assert.deepEqual(plain(R.findReferencingMaps(maps, "Notes")), ["B.md"]);
  assert.deepEqual(plain(R.findReferencingMaps(maps, "Note")), []);
  assert.deepEqual(plain(R.findReferencingMaps(maps, "")), []);
});

test("planRenameRepair returns null for no-op, invalid map, or duplicate collision", () => {
  const text = fixture("sharing");
  assert.equal(R.planRenameRepair(text, "Other.md", "X.md"), null);
  assert.equal(R.planRenameRepair("junk", "a", "b"), null);
  assert.equal(R.planRenameRepair(text, `${SHARE}/Rich.md`, `${SHARE}/Root.md`), null);
  assert.ok(R.planRenameRepair(text, `${SHARE}/Rich.md`, `${SHARE}/Rich2.md`).includes("Rich2.md"));
});

test("repairs closed maps with a verified backup before a single write; notes untouched", async () => {
  const note = "# Rich note body";
  const v = fakeVault({ "Maps/Share.md": fixture("sharing"), [`${SHARE}/Rich2.md`]: note, "Plain.md": "hello" });
  const r = await R.repairClosedMaps(v, `${SHARE}/Rich.md`, `${SHARE}/Rich2.md`, new Set());
  assert.deepEqual(plain(r), { repaired: ["Maps/Share.md"], conflicts: [] });
  assert.deepEqual(v.log.map(e => e[0]), ["backup", "process"]);
  const backupPath = v.log[0][1];
  assert.equal(v.disk.get(backupPath), fixture("sharing"));
  assert.equal(v.disk.get(`${SHARE}/Rich2.md`), note);
  assert.equal(v.disk.get("Plain.md"), "hello");
  const nodes = L.readLegacyMap(v.disk.get("Maps/Share.md")).map.nodes;
  assert.equal(nodes.find(n => n.id === "rich").path, `${SHARE}/Rich2.md`);
});

test("skip set and backup files are never written", async () => {
  const text = fixture("sharing");
  const backup = "Maps/Share.vam-backup-2026-01-01T00-00-00-000Z.md";
  const v = fakeVault({ "Maps/Share.md": text, [backup]: text });
  const r = await R.repairClosedMaps(v, `${SHARE}/Rich.md`, `${SHARE}/R.md`, new Set(["Maps/Share.md"]));
  assert.deepEqual(plain(r), { repaired: [], conflicts: [] });
  assert.equal(v.log.length, 0);
  assert.equal(v.disk.get(backup), text);
});

test("concurrent edit between read and write is a conflict and is not overwritten; other maps still repaired", async () => {
  const v = fakeVault({ "A.md": fixture("sharing"), "B.md": fixture("sharing").replace("share-fixture", "share-b") });
  const edited = fixture("sharing") + "\nuser edit\n";
  const process = v.process;
  v.process = async (p, fn) => { if (p === "A.md") v.disk.set("A.md", edited); return process(p, fn); };
  const r = await R.repairClosedMaps(v, `${SHARE}/Rich.md`, `${SHARE}/R.md`, new Set());
  assert.deepEqual(plain(r), { repaired: ["B.md"], conflicts: ["A.md"] });
  assert.equal(v.disk.get("A.md"), edited);
});

test("failed backup verification blocks that map's write; write failure preserves map", async () => {
  const text = fixture("sharing");
  const v = fakeVault({ "A.md": text });
  v.backups.read = async () => "corrupted";
  let r = await R.repairClosedMaps(v, `${SHARE}/Rich.md`, `${SHARE}/R.md`, new Set());
  assert.deepEqual(plain(r), { repaired: [], conflicts: ["A.md"] });
  assert.equal(v.disk.get("A.md"), text);
  assert.ok(!v.log.some(e => e[0] === "process"));

  const w = fakeVault({ "A.md": text });
  w.process = async () => { throw new Error("disk full"); };
  r = await R.repairClosedMaps(w, `${SHARE}/Rich.md`, `${SHARE}/R.md`, new Set());
  assert.deepEqual(plain(r), { repaired: [], conflicts: ["A.md"] });
  assert.equal(w.disk.get("A.md"), text);
});

test("duplicate-path collision is reported as conflict without backup or write", async () => {
  const v = fakeVault({ "A.md": fixture("sharing") });
  const r = await R.repairClosedMaps(v, `${SHARE}/Rich.md`, `${SHARE}/Root.md`, new Set());
  assert.deepEqual(plain(r), { repaired: [], conflicts: ["A.md"] });
  assert.equal(v.log.length, 0);
});

test("no-op and invalid renames write nothing", async () => {
  const v = fakeVault({ "A.md": fixture("sharing") });
  for (const [o, n] of [["x", "x"], ["", "y"], [`${SHARE}/Rich.md`, "  "], ["Unrelated.md", "U2.md"]]) {
    assert.deepEqual(plain(await R.repairClosedMaps(v, o, n, new Set())), { repaired: [], conflicts: [] });
  }
  assert.equal(v.log.length, 0);
});

for (const [name, oldPath, newPath] of [
  ["sharing", SHARE, "Moved/Notes"],
  ["legacy-aim", "Agent Workspace/AIM/Old AIM map/Notes/Research one.md", "Agent Workspace/AIM/Old AIM map/Notes/Research 1.md"],
  ["taiwan-travel", "Notes", "Travel Notes"],
]) {
  test(`fixture ${name}: bytes outside the block and all non-path fields are preserved`, async () => {
    const text = fixture(name);
    const v = fakeVault({ "M.md": text });
    const r = await R.repairClosedMaps(v, oldPath, newPath, new Set());
    assert.deepEqual(plain(r.repaired), ["M.md"]);
    const next = v.disk.get("M.md");
    assert.equal(next.replace(BLOCK, "@@"), text.replace(BLOCK, "@@"));
    const before = L.readLegacyMap(text).map, after = L.readLegacyMap(next).map;
    const strip = m => JSON.stringify({ ...m, nodes: m.nodes.map(({ path, ...rest }) => rest) });
    assert.equal(strip(after), strip(before));
    for (let i = 0; i < before.nodes.length; i++) {
      const p = before.nodes[i].path;
      const expected = p === oldPath ? newPath : p.startsWith(oldPath + "/") ? newPath + p.slice(oldPath.length) : p;
      assert.equal(after.nodes[i].path, expected);
    }
  });
}

test("DATA-03 mayReference prefilter has no false negatives on fixtures (spaces, CJK, escapes)", () => {
  for (const name of ["sharing", "legacy-aim", "taiwan-travel", "synthetic-hidden-hypothesis"]) {
    const text = fixture(name);
    const doc = L.readLegacyMap(text);
    for (const n of doc.map.nodes) {
      assert.ok(R.mayReference(text, n.path), `${name} ${n.path}`);
      const folder = n.path.split("/").slice(0, -1).join("/");
      if (folder) assert.ok(R.mayReference(text, folder));
    }
    assert.equal(R.mayReference(text, "Nowhere/at all.md"), false);
  }
  // JSON-escaped paths are still detected
  const esc = '```agent-map\n{"nodes":[{"path":"A\\u0020B/x.md"}]}\n```';
  assert.equal(R.mayReference(esc, "A B/x.md"), true);
  assert.equal(R.mayReference('"path": "Q\\"uote/x.md"', 'Q"uote/x.md'), true);
  assert.equal(R.mayReference("anything", ""), false);
});

test("DATA-03 prefilter skips non-referencing maps; maxFiles and yield options", async () => {
  const share = fixture("sharing");
  const files = { "A.md": fixture("taiwan-travel"), "B.md": share, "C.md": share, "N.md": "plain note" };
  const v = fakeVault(files);
  let yields = 0;
  const res = plain(await R.repairClosedMaps(v, `${SHARE}/Root.md`, `${SHARE}/Root2.md`, new Set(), { yieldEvery: 2, yieldFn: async () => { yields++; } }));
  assert.deepEqual(res.repaired, ["B.md", "C.md"]);
  assert.equal(res.unscanned, undefined);
  assert.equal(yields, 2);
  assert.equal(v.disk.get("A.md"), files["A.md"]);
  assert.deepEqual(v.log.filter(l => l[0] === "process").map(l => l[1]), ["B.md", "C.md"]);

  const v2 = fakeVault(files);
  const capped = plain(await R.repairClosedMaps(v2, `${SHARE}/Root.md`, `${SHARE}/Root2.md`, new Set(), { maxFiles: 2, yieldFn: async () => { throw new Error("x"); }, yieldEvery: 1 }));
  assert.deepEqual(capped.repaired, ["B.md"]);
  assert.deepEqual(capped.unscanned, ["C.md", "N.md"]);
  assert.equal(v2.disk.get("C.md"), share);
});
