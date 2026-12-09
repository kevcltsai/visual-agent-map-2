import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

const wrap = mod => new Proxy(mod, { get: (t, k) => typeof t[k] === "function" ? (...a) => { const r = t[k](...a); return r && typeof r.then === "function" ? r.then(v => JSON.parse(JSON.stringify(v ?? null))) : JSON.parse(JSON.stringify(r ?? null)); } : t[k] });
function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, RegExp, Set, Map, JSON });
  return module.exports;
}
const D = wrap(load("src/application/map-discovery.ts"));
const I = load("src/features/i18n/compatibility.ts");
const fixture = name => readFileSync(new URL(`./fixtures/${name}.md`, import.meta.url), "utf8");

const maps = [
  { path: "b/Research Plan.md", title: "Research Plan", legacy: false },
  { path: "a/Plan.md", title: "Plan", legacy: true },
  { path: "c/Planning notes.md", title: "Planning notes", legacy: false },
  { path: "plans/Other.md", title: "Other", legacy: false },
  { path: "d/研究計畫.md", title: "研究計畫", legacy: false },
  { path: "e/Unrelated.md", title: "Unrelated", legacy: false },
];

test("rankMaps: exact > prefix > substring > path, drops non-matches", () => {
  assert.deepEqual(D.rankMaps(maps, "plan").map(m => m.title), ["Plan", "Planning notes", "Research Plan", "Other"]);
});

test("rankMaps is case/width-insensitive and CJK-safe", () => {
  assert.deepEqual(D.rankMaps(maps, "ＰＬＡＮ").map(m => m.title)[0], "Plan");
  assert.deepEqual(D.rankMaps(maps, "計畫").map(m => m.title), ["研究計畫"]);
});

test("rankMaps is deterministic regardless of input order and does not mutate", () => {
  const snapshot = JSON.stringify(maps);
  const reversed = [...maps].reverse();
  assert.deepEqual(D.rankMaps(reversed, "plan"), D.rankMaps(maps, "plan"));
  assert.deepEqual(D.rankMaps(maps, "  ").map(m => m.path), [...maps.map(m => m.path)].sort());
  assert.equal(JSON.stringify(maps), snapshot);
});

test("discovery is read-only: only the provided read is used", async () => {
  const files = { "x/Share.md": fixture("sharing"), "Note.md": "# hi" };
  const reads = [];
  const read = async p => { reads.push(p); return files[p]; };
  const loaded = [];
  for (const path of Object.keys(files)) loaded.push({ path, text: await read(path) });
  const found = D.discoverMaps(loaded);
  assert.deepEqual(found.map(m => m.path), ["x/Share.md"]);
  assert.deepEqual(reads, Object.keys(files));
  assert.equal(files["x/Share.md"], fixture("sharing"));
});

test("compatibility catalog: same keys and placeholders in every locale", () => {
  const locales = ["en", "zh-TW", "zh-CN"];
  const keys = Object.keys(I.messages.en).sort();
  const ph = s => (s.match(/\{\w+\}/g) || []).sort().join(",");
  for (const loc of locales) {
    assert.deepEqual(Object.keys(I.messages[loc]).sort(), keys, loc);
    for (const k of keys) {
      assert.ok(k.startsWith("compatibility."), k);
      assert.ok(I.messages[loc][k].trim().length > 0);
      assert.equal(ph(I.messages[loc][k]), ph(I.messages.en[k]), `${loc} ${k}`);
    }
  }
});
