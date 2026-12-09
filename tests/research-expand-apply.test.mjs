import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/research/expand-apply.ts"; export * from "./src/features/research/expand-session.ts"; export * from "./src/adapters/legacy-map.ts"; export * from "./src/features/agents/provider.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
}).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout, clearTimeout, AbortController });
const R = module.exports;

const fixture = readFileSync(new URL("./fixtures/taiwan-travel.md", import.meta.url), "utf8");
const ids = () => { let i = 0; return () => `ai-${++i}`; };
const json = v => JSON.parse(JSON.stringify(v));
async function plan() {
  const s = await R.requestExpansion(R.readLegacyMap(fixture), "explore", new R.FakeProvider(() => '["Night markets","Hot springs","Temples"]'), undefined, { newId: ids() });
  return R.confirmedPlan(s);
}
function vault(existing = [], { applyResult = true, failCreate = new Set() } = {}) {
  const files = new Map(existing.map(p => [p, "USER CONTENT"]));
  const calls = [];
  return {
    files, calls,
    exists: p => files.has(p),
    async create(p, c) { calls.push(["create", p]); if (failCreate.has(p)) throw new Error("io"); if (files.has(p)) throw new Error("exists"); files.set(p, c); },
    async applyEdits(e) { calls.push(["apply", e.map(x => x.id)]); if (applyResult instanceof Error) throw applyResult; return applyResult; },
  };
}

test("creates notes first, then one edit batch", async () => {
  const p = await plan();
  const v = vault();
  const r = await R.applyExpansionPlan(p, v);
  assert.equal(r.status, "applied");
  assert.equal(r.created.length, 3);
  assert.deepEqual(json(v.calls.map(c => c[0])), ["create", "create", "create", "apply"]);
  assert.deepEqual(json(v.calls[3][1]), ["ai-1", "ai-2", "ai-3"]);
});

test("existing note is never overwritten and its node is not linked", async () => {
  const p = await plan();
  const taken = p.notes[1].path;
  const v = vault([taken]);
  const r = await R.applyExpansionPlan(p, v);
  assert.equal(r.status, "partial");
  assert.equal(v.files.get(taken), "USER CONTENT");
  assert.deepEqual(json(r.skipped), [taken]);
  assert.deepEqual(json(v.calls.at(-1)[1]), ["ai-1", "ai-3"]);
});

test("conflict: notes kept, failure reported, nothing deleted", async () => {
  const p = await plan();
  const v = vault([], { applyResult: false });
  const r = await R.applyExpansionPlan(p, v);
  assert.equal(r.status, "conflict");
  assert.equal(v.files.size, 3);
  assert.match(r.error, /kept/);
});

test("batch throw is reported as failure, notes kept", async () => {
  const p = await plan();
  const v = vault([], { applyResult: new Error("disk full") });
  const r = await R.applyExpansionPlan(p, v);
  assert.equal(r.status, "failed");
  assert.equal(r.error, "disk full");
  assert.equal(v.files.size, 3);
});

test("create failure drops only that node; all failing means no map write", async () => {
  const p = await plan();
  const v = vault([], { failCreate: new Set([p.notes[0].path]) });
  const r = await R.applyExpansionPlan(p, v);
  assert.equal(r.status, "partial");
  assert.deepEqual(json(v.calls.at(-1)[1]), ["ai-2", "ai-3"]);
  const all = vault(p.notes.map(n => n.path));
  const r2 = await R.applyExpansionPlan(p, all);
  assert.equal(r2.status, "failed");
  assert.ok(!all.calls.some(c => c[0] === "apply" || c[0] === "create"));
});

test("aborted or empty/cancelled plans write nothing", async () => {
  const p = await plan();
  const ac = new AbortController(); ac.abort();
  const v = vault();
  assert.equal((await R.applyExpansionPlan(p, v, ac.signal)).status, "cancelled");
  const cancelled = R.confirmedPlan(R.cancelExpansion({ phase: "review", parentId: "x", plan: { notes: [], edits: [] }, selected: [] }));
  assert.equal((await R.applyExpansionPlan(cancelled, v)).status, "empty");
  assert.equal(v.calls.length, 0);
});

test("mismatched plan is refused", async () => {
  const p = await plan();
  const v = vault();
  const r = await R.applyExpansionPlan({ notes: p.notes, edits: p.edits.slice(1) }, v);
  assert.equal(r.status, "failed");
  assert.equal(v.calls.length, 0);
});
