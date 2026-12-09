import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/research/expand-session.ts"; export * from "./src/application/legacy-history.ts"; export * from "./src/adapters/legacy-map.ts"; export * from "./src/features/agents/provider.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
}).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout, clearTimeout, AbortController });
const R = module.exports;

const fixture = readFileSync(new URL("./fixtures/taiwan-travel.md", import.meta.url), "utf8");
const doc = () => R.readLegacyMap(fixture);
const ids = () => { let i = 0; return () => `ai-${++i}`; };
const json = v => JSON.parse(JSON.stringify(v));
const reply = () => new R.FakeProvider(() => '["Night markets","Hot springs","Temples"]');

test("request yields a review with all items selected; deselect excludes the item", async () => {
  let s = await R.requestExpansion(doc(), "explore", reply(), undefined, { newId: ids() });
  assert.equal(s.phase, "review");
  assert.deepEqual(json(s.selected), [true, true, true]);
  assert.deepEqual(json(R.reviewItems(s).map(i => i.title)), ["Night markets", "Hot springs", "Temples"]);
  s = R.toggleSelection(s, 1);
  assert.equal(R.toggleSelection(s, 9), s);
  const plan = R.confirmedPlan(s);
  assert.deepEqual(json(plan.edits.map(e => e.id)), ["ai-1", "ai-3"]);
  assert.deepEqual(json(plan.notes.map(n => n.path)), ["Notes/Night markets.md", "Notes/Temples.md"]);
  assert.deepEqual(json(R.confirmedEdits(s)), json(plan.edits));
});

test("confirmed edits apply as exactly one undo entry; undo restores the original bytes", async () => {
  const s = await R.requestExpansion(doc(), "explore", reply(), undefined, { newId: ids() });
  let disk = fixture;
  const read = async () => disk, write = async t => { disk = t; };
  let h = R.createLegacyHistory(fixture);
  h = await R.applyLegacyEdits(h, read, write, R.confirmedEdits(s));
  assert.equal(h.past.length, 1);
  assert.equal(R.readLegacyMap(disk).map.nodes.length, doc().map.nodes.length + 3);
  h = await R.undoLegacy(h, read, write);
  assert.equal(disk, fixture);
});

test("cancel before or during the request yields no edits", async () => {
  const pre = new AbortController(); pre.abort();
  const p = reply();
  const s0 = await R.requestExpansion(doc(), "explore", p, pre.signal);
  assert.equal(s0.phase, "cancelled");
  assert.equal(p.calls.length, 0);
  assert.deepEqual(json(R.confirmedEdits(s0)), []);
  const ctl = new AbortController();
  const slow = { id: "slow", complete: async () => { ctl.abort(); return { text: '["A"]' }; } };
  const s1 = await R.requestExpansion(doc(), "explore", slow, ctl.signal);
  assert.equal(s1.phase, "cancelled");
  assert.deepEqual(json(R.confirmedEdits(s1)), []);
  const r = await R.requestExpansion(doc(), "explore", reply(), undefined, { newId: ids() });
  assert.equal(R.cancelExpansion(r).phase, "cancelled");
});

test("provider errors, empty suggestions and missing parent fail without throwing", async () => {
  const bad = new R.FakeProvider(() => new R.ProviderError("boom", false));
  const s = await R.requestExpansion(doc(), "explore", bad, undefined, { retry: { retries: 0 } });
  assert.deepEqual(json(s), { phase: "failed", error: "boom" });
  const dup = new R.FakeProvider(() => '["transport"]');
  assert.equal((await R.requestExpansion(doc(), "explore", dup)).phase, "failed");
  assert.match((await R.requestExpansion(doc(), "nope", reply())).error, /Missing parent/);
  assert.deepEqual(json(R.confirmedEdits({ phase: "failed", error: "x" })), []);
});

test("respects vault existence for new note paths", async () => {
  const s = await R.requestExpansion(doc(), "explore", reply(), undefined, { newId: ids(), exists: p => p === "Notes/Temples.md" });
  assert.ok(R.confirmedPlan(s).notes.some(n => n.path === "Notes/Temples 2.md"));
});
