import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, RegExp, Set, Map, JSON, Promise });
  return module.exports;
}
const RT = load("src/application/backup-retention.ts");
const BB = load("src/application/backup-browser.ts");
const plain = x => JSON.parse(JSON.stringify(x));
const fixture = name => readFileSync(new URL(`./fixtures/${name}.md`, import.meta.url), "utf8");

const e = (stamp, opts = {}) => ({ path: `M.vam-backup-${stamp}${opts.seq ? "-" + opts.seq : ""}.md`,
  takenAt: stamp.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z/, "T$1:$2:$3.$4Z"), sequence: opts.seq ?? 1,
  valid: opts.valid ?? true, bytes: opts.bytes });

const entries = [
  e("2026-01-03T00-00-00-000Z", { bytes: 30 }),
  e("2026-01-01T00-00-00-000Z", { bytes: 10 }),
  e("2026-01-02T00-00-00-000Z", { bytes: 20, valid: false }),
  e("2026-01-04T00-00-00-000Z", { bytes: 40 }),
  e("2026-01-04T00-00-00-000Z", { bytes: 5, seq: 2 }),
];

test("reportBackups summarizes count, bytes, range and unverifiable entries", () => {
  const r = plain(RT.reportBackups("M.md", entries));
  assert.equal(r.count, 5);
  assert.equal(r.bytes, 105);
  assert.equal(r.oldest, "2026-01-01T00:00:00.000Z");
  assert.equal(r.newest, "2026-01-04T00:00:00.000Z");
  assert.deepEqual(r.unverifiable, ["M.vam-backup-2026-01-02T00-00-00-000Z.md"]);
});

test("empty inventory reports nulls and suggests nothing", () => {
  const r = RT.reportBackups("M.md", []);
  assert.equal(r.count, 0); assert.equal(r.oldest, null); assert.equal(r.newest, null);
  assert.deepEqual(plain(RT.suggestPrunable(r, [], 0)), []);
});

test("suggestPrunable always keeps the newest valid backups and never suggests corrupt ones", () => {
  const r = RT.reportBackups("M.md", entries);
  const s = plain(RT.suggestPrunable(r, entries, 2));
  // newest two valid: 01-04 seq2, 01-04 seq1. Corrupt 01-02 is never suggested.
  assert.deepEqual(s, ["M.vam-backup-2026-01-01T00-00-00-000Z.md", "M.vam-backup-2026-01-03T00-00-00-000Z.md"]);
  assert.ok(!s.includes("M.vam-backup-2026-01-04T00-00-00-000Z-2.md"));
  // keep <= 0 is clamped to 1: the newest verified backup is never suggested
  const s0 = plain(RT.suggestPrunable(r, entries, 0));
  assert.ok(!s0.includes("M.vam-backup-2026-01-04T00-00-00-000Z-2.md"));
  assert.equal(s0.length, 3);
  assert.deepEqual(plain(RT.suggestPrunable(r, entries, 100)), []);
  assert.deepEqual(plain(RT.suggestPrunable(r, entries, Number.NaN)).length, 3);
});

test("suggestPrunable does not mutate its input", () => {
  const copy = plain(entries);
  RT.suggestPrunable(RT.reportBackups("M.md", entries), entries, 1);
  assert.deepEqual(plain(entries), copy);
});

test("retention module references no delete/write vault API (static guard)", () => {
  const src = readFileSync(new URL("../src/application/backup-retention.ts", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  for (const word of ["delete", "trash", "remove(", "modify", "process(", "rename", "create(", "unlink", "rmSync", "vault", "adapter"]) {
    assert.ok(!src.includes(word), `retention module must not reference ${word}`);
  }
});

test("works on entries produced by browseBackups over the legacy AIM fixture", async () => {
  const aim = fixture("legacy-aim");
  const paths = ["Maps/A.md", "Maps/A.vam-backup-2026-02-01T00-00-00-000Z.md", "Maps/A.vam-backup-2026-03-01T00-00-00-000Z.md"];
  const texts = { [paths[1]]: aim, [paths[2]]: "not a map" };
  const browsed = plain(await BB.browseBackups("Maps/A.md", paths, async p => texts[p]));
  const sized = browsed.map(b => ({ ...b, bytes: Buffer.byteLength(texts[b.path]) }));
  const r = plain(RT.reportBackups("Maps/A.md", sized));
  assert.equal(r.count, 2);
  assert.equal(r.bytes, Buffer.byteLength(aim) + Buffer.byteLength("not a map"));
  assert.equal(r.unverifiable.length, browsed.filter(b => !b.valid).length);
  // only one valid backup → nothing is ever suggested with keep >= 1
  assert.deepEqual(plain(RT.suggestPrunable(r, sized, 1)), []);
  // fixture bytes are only read; the unknown AIM fields are still in the source text
  assert.equal(texts[paths[1]], aim);
});
