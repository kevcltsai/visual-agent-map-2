import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/research/apply-expansion.ts"; export * from "./src/adapters/legacy-edit.ts"; export * from "./src/adapters/legacy-map.ts"; export * from "./src/features/agents/provider.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
}).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout });
const R = module.exports;

const fixture = readFileSync(new URL("./fixtures/taiwan-travel.md", import.meta.url), "utf8");
const doc = () => R.readLegacyMap(fixture);
const ids = () => { let i = 0; return () => `ai-${++i}`; };

test("plans notes and add-node edits under the parent folder, skipping duplicates", () => {
  const d = doc();
  const existing = d.map.nodes.filter(n => n.parentId === "explore").map(n => R.topicLabel(n));
  assert.ok(existing.includes("transport"));
  const plan = R.planLegacyExpansion(d, "explore", ["Night markets", "TRANSPORT", "night markets", "Hot springs"], () => false, ids());
  assert.deepEqual(JSON.parse(JSON.stringify(plan.notes.map(n => n.path))), ["Notes/Night markets.md", "Notes/Hot springs.md"]);
  assert.deepEqual(JSON.parse(JSON.stringify(plan.skipped)), ["TRANSPORT", "night markets"]);
  assert.equal(plan.notes[0].content, "# Night markets\n");
  assert.deepEqual(JSON.parse(JSON.stringify(plan.edits.map(e => [e.type, e.id, e.parentId]))), [["add-node", "ai-1", "explore"], ["add-node", "ai-2", "explore"]]);
  assert.notDeepEqual([plan.edits[0].x, plan.edits[0].y], [plan.edits[1].x, plan.edits[1].y]);
  assert.equal(d.original, fixture);
});

test("never picks an existing vault path or an existing map path; strips illegal characters", () => {
  const vault = new Set(["Notes/Food.md", "Notes/Food 2.md"]);
  const plan = R.planLegacyExpansion(doc(), "budget", ["Food", "a/b:c*?", "  ", "###"], p => vault.has(p), ids());
  assert.deepEqual(JSON.parse(JSON.stringify(plan.notes.map(n => n.path))), ["Notes/Food 3.md", "Notes/a b c.md"]);
  const mapPath = doc().map.nodes[1].path; // e.g. Notes/constraints.md already in the map
  const name = mapPath.split("/").pop().replace(/\.md$/, "");
  const p2 = R.planLegacyExpansion(doc(), "budget", [name], () => false, ids());
  assert.notEqual(p2.notes[0].path.toLowerCase(), mapPath.toLowerCase());
});

test("edits apply sequentially with patchLegacyMap, preserving unknown legacy content", () => {
  const plan = R.planLegacyExpansion(doc(), "explore", ["Night markets", "Hot springs"], () => false, ids());
  const next = plan.edits.reduce((text, e) => R.patchLegacyMap(text, e), fixture);
  const after = R.readLegacyMap(next).map;
  assert.equal(after.nodes.length, doc().map.nodes.length + 2);
  assert.ok(after.nodes.some(n => n.id === "ai-2" && n.parentId === "explore" && n.path === "Notes/Hot springs.md"));
  const prefix = fixture.slice(0, fixture.indexOf("```agent-map"));
  assert.ok(next.startsWith(prefix));
  assert.match(next, /sample-content-version: 2/);
});

test("missing parent and duplicate ids are rejected", () => {
  assert.throws(() => R.planLegacyExpansion(doc(), "nope", ["A"], () => false, ids()), /Missing parent/);
  assert.throws(() => R.planLegacyExpansion(doc(), "explore", ["A"], () => false, () => "explore"), /duplicate node id/);
});

test("suggestLegacyExpansion prompts with the legacy path and parses titles without touching the doc", async () => {
  const p = new R.FakeProvider(() => '```json\n["Night markets","Temples","Temples"]\n```');
  const d = doc();
  const titles = await R.suggestLegacyExpansion(d, "transport", p, { count: 5, language: "zh-TW" });
  assert.deepEqual([...titles], ["Night markets", "Temples"]);
  assert.match(p.calls[0].prompt, /explore > transport/);
  assert.match(p.calls[0].prompt, /zh-TW/);
  assert.equal(d.original, fixture);
  const ctl = new AbortController(); ctl.abort();
  await assert.rejects(R.suggestLegacyExpansion(d, "transport", p, { signal: ctl.signal }), /aborted/);
});
