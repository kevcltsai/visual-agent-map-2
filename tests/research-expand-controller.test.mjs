import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/research/expand-controller.ts"; export * from "./src/adapters/legacy-map.ts"; export * from "./src/features/agents/provider.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
}).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout, clearTimeout, AbortController });
const R = module.exports;

const fixture = readFileSync(new URL("./fixtures/taiwan-travel.md", import.meta.url), "utf8");
const doc = () => R.readLegacyMap(fixture);
const ids = () => { let i = 0; return () => `ai-${++i}`; };
const fake = () => new R.FakeProvider(() => '["Night markets","Hot springs","Temples"]');
function vault({ applyResult = true } = {}) {
  const files = new Map(), calls = [];
  return {
    files, calls,
    exists: p => files.has(p),
    async create(p, c) { calls.push(["create", p]); if (files.has(p)) throw new Error("exists"); files.set(p, c); },
    async applyEdits(e) { calls.push(["apply", e.length]); return applyResult; },
  };
}
function hanging() {
  let seen;
  return { provider: { id: "hang", complete: req => new Promise((_, rej) => { seen = req.signal; req.signal?.addEventListener("abort", () => rej(new Error("aborted"))); }) }, signal: () => seen };
}

test("null provider yields failed state without calling anything", async () => {
  let calls = 0;
  const c = R.createExpandController(() => { calls++; return null; });
  const s = await c.start(doc(), "explore");
  assert.equal(s.phase, "failed");
  assert.equal(s.error, R.NO_PROVIDER_ERROR);
  assert.equal(calls, 1);
});

test("throwing provider factory is treated as disabled", async () => {
  const c = R.createExpandController(() => { throw new Error("boom"); });
  assert.equal((await c.start(doc(), "explore")).phase, "failed");
});

test("start → review → toggle → confirm applies selected only, as one batch", async () => {
  const c = R.createExpandController(fake, { newId: ids() });
  const s = await c.start(doc(), "explore");
  assert.equal(s.phase, "review");
  assert.equal(c.toggle(1).selected[1], false);
  const v = vault();
  const r = await c.confirm(v);
  assert.equal(r.status, "applied");
  assert.equal(r.created.length, 2);
  assert.deepEqual(v.calls.map(x => x[0]), ["create", "create", "apply"]);
  assert.equal(c.state().phase, "idle");
});

test("cancel while request is in flight applies nothing and never creates", async () => {
  const h = hanging();
  const c = R.createExpandController(() => h.provider, { retry: { retries: 0 } });
  const p = c.start(doc(), "explore");
  assert.equal(c.state().phase, "requesting");
  await new Promise(r => setTimeout(r, 0));
  c.cancel();
  assert.equal(h.signal()?.aborted, true);
  await p;
  assert.equal(c.state().phase, "cancelled");
  const v = vault();
  const r = await c.confirm(v);
  assert.equal(r.status, "empty");
  assert.equal(v.calls.length, 0);
});

test("a newer start supersedes an older in-flight one", async () => {
  const h = hanging();
  let first = true;
  const c = R.createExpandController(() => (first ? (first = false, h.provider) : fake()), { newId: ids(), retry: { retries: 0 } });
  const p1 = c.start(doc(), "explore");
  await new Promise(r => setTimeout(r, 0));
  const s2 = await c.start(doc(), "explore");
  assert.equal(s2.phase, "review");
  await p1;
  assert.equal(c.state().phase, "review");
});

test("confirm with nothing selected returns empty and touches nothing", async () => {
  const c = R.createExpandController(fake, { newId: ids() });
  await c.start(doc(), "explore");
  for (let i = 0; i < 3; i++) c.toggle(i);
  const v = vault();
  assert.equal((await c.confirm(v)).status, "empty");
  assert.equal(v.calls.length, 0);
  assert.equal(c.state().phase, "review");
});

test("confirm before review returns empty", async () => {
  const c = R.createExpandController(fake);
  const v = vault();
  assert.equal((await c.confirm(v)).status, "empty");
  assert.equal(v.calls.length, 0);
});

test("conflict from applyEdits keeps created notes and reports conflict", async () => {
  const c = R.createExpandController(fake, { newId: ids() });
  await c.start(doc(), "explore");
  const v = vault({ applyResult: false });
  const r = await c.confirm(v);
  assert.equal(r.status, "conflict");
  assert.equal(r.created.length, 3);
  assert.equal(v.files.size, 3);
});

test("provider failure surfaces as failed state, document untouched", async () => {
  const d = doc();
  const before = JSON.stringify(d);
  const c = R.createExpandController(() => new R.FakeProvider(() => new R.ProviderError("down", false)), { retry: { retries: 0 } });
  const s = await c.start(d, "explore");
  assert.equal(s.phase, "failed");
  assert.equal(JSON.stringify(d), before);
});

test("cancel during confirm after creating notes leaves map unchanged", async () => {
  const c = R.createExpandController(fake, { newId: ids() });
  await c.start(doc(), "explore");
  const v = vault();
  const origCreate = v.create;
  v.create = async (p, x) => { await origCreate(p, x); c.cancel(); };
  const r = await c.confirm(v);
  assert.equal(r.status, "cancelled");
  assert.ok(!v.calls.some(x => x[0] === "apply"));
  assert.equal(c.state().phase, "cancelled");
});
