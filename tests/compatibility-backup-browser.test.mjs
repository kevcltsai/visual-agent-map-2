import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

const wrap = mod => new Proxy(mod, { get: (t, k) => typeof t[k] === "function" ? (...a) => { const r = t[k](...a); return r && typeof r.then === "function" ? r.then(v => JSON.parse(JSON.stringify(v ?? null))) : JSON.parse(JSON.stringify(r ?? null)); } : t[k] });
function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, RegExp, Set, Map, JSON, Promise });
  return module.exports;
}
const B = wrap(load("src/application/backup-browser.ts"));
const R = load("src/application/backup.ts");
const plain = x => JSON.parse(JSON.stringify(x));
const fixture = name => readFileSync(new URL(`./fixtures/${name}.md`, import.meta.url), "utf8");

const good = fixture("sharing");

test("browseBackups lists newest first, decodes timestamps, ignores lookalikes", async () => {
  const paths = [
    "F/Map.md",
    "F/Map.vam-backup-2026-01-01T00-00-00-000Z.md",
    "F/Map.vam-backup-2026-01-02T00-00-00-000Z.md",
    "F/Map.vam-backup-2026-01-02T00-00-00-000Z-2.md",
    "F/Map.vam-backup-2026-01-02T00-00-00-000Z-1.md",
    "F/Map2.vam-backup-2026-01-03T00-00-00-000Z.md",
    "G/Map.vam-backup-2026-01-03T00-00-00-000Z.md",
    "F/Map.vam-backup-2026-01-03T00-00-00Z.md",
    "F/Map.vam-backup-2026-01-03T00-00-00-000Z.md.bak",
  ];
  const reads = [];
  const entries = await B.browseBackups("F/Map.md", paths, async p => { reads.push(p); return good; });
  assert.deepEqual(entries.map(e => e.path), [
    "F/Map.vam-backup-2026-01-02T00-00-00-000Z-2.md",
    "F/Map.vam-backup-2026-01-02T00-00-00-000Z.md",
    "F/Map.vam-backup-2026-01-01T00-00-00-000Z.md",
  ]);
  assert.equal(entries[0].takenAt, "2026-01-02T00:00:00.000Z");
  assert.equal(entries[0].sequence, 2);
  assert.equal(entries[1].sequence, 1);
  assert.ok(entries.every(e => e.valid && typeof e.nodeCount === "number" && e.nodeCount > 0));
  assert.ok(!Number.isNaN(Date.parse(entries[2].takenAt)));
  assert.deepEqual(reads.sort(), entries.map(e => e.path).sort());
});

test("corrupt or unreadable backups are valid:false, never throw, and cannot be restored", async () => {
  const paths = [
    "Map.vam-backup-2026-01-01T00-00-00-000Z.md",
    "Map.vam-backup-2026-01-02T00-00-00-000Z.md",
    "Map.vam-backup-2026-01-03T00-00-00-000Z.md",
  ];
  const texts = { [paths[0]]: good, [paths[1]]: "```agent-map\n{bad\n```\n" };
  const entries = await B.browseBackups("Map.md", paths, async p => {
    if (!(p in texts)) throw new Error("gone");
    return texts[p];
  });
  assert.deepEqual(plain(entries.map(e => [e.path, e.valid])), [[paths[2], false], [paths[1], false], [paths[0], true]]);
  assert.match(entries[0].error, /gone/);
  assert.equal(entries[1].nodeCount, undefined);
  assert.deepEqual(B.restorableBackups(entries).map(e => e.path), [paths[0]]);
  const refused = R.planRestore(texts[paths[1]], good, good);
  assert.equal(refused.ok, false);
});

test("browseBackups on empty or invalid map path returns no entries and reads nothing", async () => {
  let calls = 0;
  assert.deepEqual(await B.browseBackups("", ["x.vam-backup-2026-01-01T00-00-00-000Z.md"], async () => { calls++; return good; }), []);
  assert.deepEqual(await B.browseBackups("Map.md", [], async () => { calls++; return good; }), []);
  assert.equal(calls, 0);
  assert.equal(B.backupTimestamp("Map.md"), null);
});
