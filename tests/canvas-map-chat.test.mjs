import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, Date, RegExp, Set, Map, AbortController, Promise });
  return module.exports;
}
const C = load("src/features/canvas/map-chat.ts");
const V = load("src/features/canvas/view-controller.ts");
const L = load("src/adapters/legacy-map.ts");
const A = load("src/features/agents/provider.ts");
const I = load("src/features/canvas/i18n.ts");
const aim = readFileSync(new URL("./fixtures/legacy-aim.md", import.meta.url), "utf8");
const doc0 = L.readLegacyMap(aim);
const root = doc0.map.nodes.find(n => n.parentId === null);
const PATH = "Maps/Map.md";

function harness({ provider = "default", busy = false } = {}) {
  const files = new Map();
  const h = { text: aim, writes: 0, notices: [], clock: 0 };
  const view = V.createViewController({
    read: async () => h.text,
    process: async fn => { h.text = fn(h.text); h.writes++; },
    now: () => new Date(Date.UTC(2026, 11, 9, 0, 0, h.clock++)),
    backups: { exists: p => files.has(p), create: async (p, t) => { files.set(p, t); }, read: async p => files.get(p) },
    notify: m => h.notices.push(m),
  });
  view.open(PATH, aim);
  h.view = busy ? new Proxy(view, { get: (t, k) => (k === "busy" ? true : Reflect.get(t, k)) }) : view;
  h.fake = new A.FakeProvider(() => JSON.stringify({ summary: "ok", edits: [
    { op: "add", title: "Idea A", parentId: root.id }, { op: "add", title: "Idea B", parentId: root.id },
  ] }));
  h.deps = {
    access: { doc: () => (h.view.session ? L.readLegacyMap(h.view.session.history.present) : null), mapPath: () => PATH, controller: () => h.view, notify: m => h.notices.push(m) },
    provider: () => (provider === "default" ? h.fake : provider),
    t: (k, v = {}) => k + (Object.keys(v).length ? JSON.stringify(v) : ""),
    readDisk: async () => h.text,
  };
  h.flow = C.createMapChatFlow(h.deps);
  return h;
}
const sig = () => new AbortController().signal;

test("catalog is complete in all three locales", () => {
  assert.equal(I.catalogProblems(C.MAP_CHAT_MESSAGES).length, 0);
});

test("ask → confirm applies the plan as exactly one undo step and keeps unknown fields", async () => {
  const h = harness();
  const plan = await h.flow.ask("add two ideas", sig());
  assert.equal(plan.edits.length, 2);
  assert.equal(h.writes, 0, "preview never writes");
  assert.equal(await h.flow.confirm(), true);
  assert.equal(h.writes, 1);
  const after = L.readLegacyMap(h.text);
  assert.equal(after.map.nodes.length, doc0.map.nodes.length + 2);
  for (const n of doc0.map.nodes) {
    const m = after.map.nodes.find(x => x.id === n.id);
    for (const k of Object.keys(n)) assert.deepEqual(m[k], n[k], `field ${k} preserved`);
  }
  for (const k of Object.keys(doc0.map)) if (k !== "nodes") assert.deepEqual(after.map[k], doc0.map[k]);
  assert.equal(await h.view.undo(), true);
  assert.equal(h.text, aim, "single undo restores original bytes");
});

test("malformed reply, unknown ids, cancel and provider failure produce no write", async () => {
  for (const out of ["garbage", JSON.stringify({ edits: [{ op: "remove", id: "ghost" }] }), new Error("boom")]) {
    const h = harness();
    h.fake = new A.FakeProvider(() => out);
    await h.flow.ask("x", sig());
    assert.equal(await h.flow.confirm(), false);
    assert.equal(h.writes, 0);
  }
  const h = harness();
  await h.flow.ask("x", sig());
  h.flow.cancel();
  assert.equal(await h.flow.confirm(), false);
  assert.equal(h.writes, 0);
  const ac = new AbortController(); ac.abort();
  assert.equal(await harness().flow.ask("x", ac.signal), null);
});

test("no provider consent and no open map are inert", async () => {
  const h = harness({ provider: null });
  assert.equal(await h.flow.ask("x", sig()), null);
  assert.ok(h.notices.includes("mapChat.noProvider"));
  const cmds = [];
  let opened = 0;
  C.registerMapChat({ app: {}, addCommand: c => cmds.push(c) }, h.deps, () => opened++);
  assert.equal(cmds[0].id, "edit-map-with-instruction");
  cmds[0].callback();
  assert.equal(opened, 0);
  h.view.close();
  const g = harness();
  g.view.close();
  assert.equal(await g.flow.ask("x", sig()), null);
  assert.ok(g.notices.includes("mapChat.noMap"));
});

test("busy controller refuses confirm; stale plan refused", async () => {
  const h = harness({ busy: true });
  await h.flow.ask("x", sig());
  assert.equal(await h.flow.confirm(), false);
  assert.equal(h.writes, 0);
  assert.ok(h.notices.includes("mapChat.busy"));
  const s = harness();
  await s.flow.ask("x", sig());
  await s.view.edit([{ type: "collapse", id: root.id, collapsed: true }]);
  assert.equal(await s.flow.confirm(), false);
  assert.ok(s.notices.includes("mapChat.stale"));
});

test("undoTurn reverts a reply, but refuses after an intervening edit", async () => {
  const h = harness();
  await h.flow.ask("x", sig());
  await h.flow.confirm();
  const id = h.flow.turns[0].id;
  assert.equal(await h.flow.undoTurn(id), true);
  assert.equal(h.text, aim);
  assert.equal(await h.flow.undoTurn(id), false, "cannot undo twice");

  const e = harness();
  await e.flow.ask("x", sig());
  await e.flow.confirm();
  const applied = e.text;
  e.text = applied.replace("# Old AIM map", "# Old AIM map edited");
  e.view.onExternalModify(e.text);
  assert.equal(await e.flow.undoTurn(e.flow.turns[0].id), false);
  assert.ok(e.text.includes("edited"));
  assert.ok(e.notices.includes("mapChat.undoRefused"));
});
