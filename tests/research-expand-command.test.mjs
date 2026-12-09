import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/research/expand-command.ts"; export * from "./src/adapters/legacy-map.ts"; export * from "./src/features/agents/provider.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
}).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout, clearTimeout, AbortController });
const R = module.exports;

const fixture = readFileSync(new URL("./fixtures/taiwan-travel.md", import.meta.url), "utf8");
const ids = () => { let i = 0; return () => `ai-${++i}`; };

function harness({ provider = "fake", editResult = true, busy = false, doc = true, selected = "explore", existing = [], locale } = {}) {
  const files = new Map(existing.map(p => [p, "ORIGINAL"]));
  const log = { notices: [], creates: [], edits: [], spawns: 0, writes: 0, deletes: 0 };
  const mapText = fixture;
  const fake = new R.FakeProvider(() => '["Night markets","Hot springs","Temples"]');
  const counted = { id: "fake", complete: req => { log.spawns++; return fake.complete(req); } };
  const ctl = { busy, async edit(e) { log.edits.push(e); log.writes++; return editResult; } };
  const deps = {
    doc: () => (doc ? R.readLegacyMap(mapText) : null),
    mapPath: () => (doc ? "Map.md" : null),
    controller: () => (doc ? ctl : null),
    notify: m => log.notices.push(m),
    provider: () => (provider === "fake" ? counted : provider),
    selectedNodeId: () => selected,
    exists: p => files.has(p),
    async createNote(p, c) { if (files.has(p)) throw new Error("exists"); log.creates.push(p); files.set(p, c); },
    ...(locale ? { locale: () => locale } : {}),
  };
  const renders = [];
  let closedBySurface = 0;
  const open = () => ({ render: v => renders.push(v), close: () => { closedBySurface++; } });
  return { deps, log, files, renders, open, closed: () => closedBySurface, mapText };
}
const opts = () => ({ newId: ids() });

test("registers expand-topic and is inert with no open map", async () => {
  const h = harness({ doc: false });
  const cmds = [];
  let opened = 0;
  R.registerExpandCommand({ addCommand: c => cmds.push(c) }, h.deps, f => { opened++; return h.open(f); });
  assert.deepEqual(cmds.map(c => c.id), [R.EXPAND_COMMAND_ID]);
  assert.equal(R.EXPAND_COMMAND_ID, "expand-topic");
  cmds[0].callback();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(opened, 0);
  assert.equal(h.log.spawns + h.log.writes + h.log.creates.length, 0);
  assert.deepEqual(h.log.notices, [R.EXPAND_MESSAGES.en.noMap]);
});

test("no provider: notice, no modal, no spawn", async () => {
  const h = harness({ provider: null });
  let opened = 0;
  const flow = await R.runExpandCommand(h.deps, f => { opened++; return h.open(f); });
  assert.equal(flow, null);
  assert.equal(opened, 0);
  assert.equal(h.log.spawns, 0);
  assert.deepEqual(h.log.notices, [R.NO_PROVIDER_ERROR]);
});

test("no selection or busy controller blocks before any provider call", async () => {
  for (const o of [{ selected: null }, { selected: "nope" }, { busy: true }]) {
    const h = harness(o);
    assert.equal(await R.runExpandCommand(h.deps, h.open), null);
    assert.equal(h.log.spawns, 0);
    assert.equal(h.log.notices.length, 1);
  }
});

test("cancel after review applies nothing", async () => {
  const h = harness();
  const flow = await R.runExpandCommand(h.deps, h.open, opts());
  assert.equal(flow.view().status, "review");
  assert.equal(flow.view().rows.length, 3);
  flow.close();
  assert.equal(await flow.confirm(), null);
  assert.equal(h.log.creates.length + h.log.writes, 0);
});

test("close during request aborts the provider and writes nothing", async () => {
  const h = harness();
  let signal;
  h.deps.provider = () => ({ id: "hang", complete: req => { h.log.spawns++; signal = req.signal; return new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new Error("aborted")))); } });
  const target = R.expandPreflight(h.deps);
  const flow = R.createExpandFlow(h.deps, target, h.open(), opts());
  const pending = flow.begin();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(flow.view().status, "loading");
  flow.close();
  assert.equal(signal.aborted, true);
  await pending;
  assert.equal(h.log.creates.length + h.log.writes, 0);
});

test("toggle then confirm: create-only notes and exactly one edit batch (one undo entry)", async () => {
  const h = harness();
  const flow = await R.runExpandCommand(h.deps, h.open, opts());
  assert.equal(flow.toggle(1).rows[1].selected, false);
  const r = await flow.confirm();
  assert.equal(r.status, "applied");
  assert.equal(h.log.creates.length, 2);
  assert.equal(h.log.edits.length, 1);
  assert.equal(h.log.edits[0].length, 2);
  assert.ok(h.log.edits[0].every(e => e.type === "add-node"));
  assert.equal(h.closed(), 1);
  assert.equal(h.log.deletes, 0);
  assert.equal(await flow.confirm(), null, "second confirm is a no-op");
  assert.equal(h.log.edits.length, 1);
});

test("nothing selected: confirm is disabled", async () => {
  const h = harness();
  const flow = await R.runExpandCommand(h.deps, h.open, opts());
  for (let i = 0; i < 3; i++) flow.toggle(i);
  assert.equal(flow.view().canConfirm, false);
  assert.equal(await flow.confirm(), null);
  assert.equal(h.log.creates.length + h.log.writes, 0);
});

test("conflict keeps created notes, leaves Map.md untouched and lists them", async () => {
  const h = harness({ editResult: false });
  const flow = await R.runExpandCommand(h.deps, h.open, opts());
  const r = await flow.confirm();
  assert.equal(r.status, "conflict");
  assert.equal(r.created.length, 3);
  for (const p of r.created) assert.ok(h.files.has(p), "note kept");
  assert.deepEqual([...flow.view().kept], [...r.created]);
  assert.match(flow.view().message, /kept/);
  assert.equal(h.closed(), 0, "modal stays open to show kept notes");
  assert.equal(h.mapText, fixture);
});

test("existing note path is never overwritten", async () => {
  const probe = harness();
  const f0 = await R.runExpandCommand(probe.deps, probe.open, opts());
  const paths = f0.view().rows.map(r => r.path);
  f0.close();
  // Make the first planned path appear only after planning (race) — apply must skip it.
  const h = harness();
  const flow = await R.runExpandCommand(h.deps, h.open, opts());
  const target = flow.view().rows[0].path;
  assert.equal(target, paths[0]);
  h.files.set(target, "ORIGINAL");
  const r = await flow.confirm();
  assert.equal(r.status, "partial");
  assert.equal(h.files.get(target), "ORIGINAL");
  assert.ok(r.skipped.includes(target));
  assert.equal(flow.view().status, "done");
  assert.equal(h.log.edits[0].length, 2);
});

test("controller disappearing before confirm writes nothing", async () => {
  const h = harness();
  const flow = await R.runExpandCommand(h.deps, h.open, opts());
  h.deps.controller = () => null;
  assert.equal(await flow.confirm(), null);
  assert.equal(h.log.creates.length + h.log.writes, 0);
});

test("message catalogs have identical keys and localized command name", () => {
  const keys = Object.keys(R.EXPAND_MESSAGES.en).sort();
  for (const l of ["zh-TW", "zh-CN"]) assert.deepEqual(Object.keys(R.EXPAND_MESSAGES[l]).sort(), keys);
  assert.equal(R.expandMessage("zh-TW", "applied", { count: 2 }), "已加入 2 個子主題。");
  assert.equal(R.expandMessage("xx", "cancel"), "Cancel");
  const h = harness({ provider: null, locale: "zh-CN" });
  R.expandPreflight(h.deps);
  assert.equal(h.log.notices[0], R.EXPAND_MESSAGES["zh-CN"].noProvider);
});
