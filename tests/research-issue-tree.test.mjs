import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/research/issue-tree.ts"; export * from "./src/features/research/issue-tree-command.ts"; export * from "./src/features/research/research-command.ts"; export * from "./src/features/canvas/view-controller.ts"; export * from "./src/adapters/legacy-map.ts"; export * from "./src/features/agents/provider.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
}).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout, clearTimeout, AbortController, URL, Date, Error, Promise });
const R = module.exports;
const J = v => JSON.parse(JSON.stringify(v));

const taiwan = readFileSync(new URL("./fixtures/taiwan-travel.md", import.meta.url), "utf8");
const PATH = "Maps/Map.md";
const TREE = JSON.stringify([
  { key: "a", title: "Cost drivers", parent: null },
  { key: "b", title: "Lodging cost", parent: "a" },
  { key: "c", title: "Time budget", parent: null },
]);
const research = JSON.stringify({ summary: "Found", sources: [{ title: "Ok", url: "https://ok.example/" }] });

function harness({ responder = () => TREE, existing = [], failCreate = new Set(), provider, edit } = {}) {
  const h = { text: taiwan, writes: 0, notices: [], files: new Map(existing.map(p => [p, "USER"])), calls: 0, bk: new Map() };
  const c = R.createViewController({
    read: async () => h.text, process: async fn => { h.text = fn(h.text); h.writes++; },
    now: () => new Date(Date.UTC(2026, 11, 9)),
    backups: { exists: p => h.bk.has(p), create: async (p, t) => { h.bk.set(p, t); }, read: async p => h.bk.get(p) }, notify: m => h.notices.push(m),
  });
  c.open(PATH, taiwan);
  if (edit) Object.defineProperty(c, "edit", { value: edit });
  h.controller = c;
  h.provider = provider === undefined ? new R.FakeProvider((r, i) => { h.calls++; return responder(r, i); }) : provider;
  let n = 0;
  h.deps = {
    access: { doc: () => R.readLegacyMap(h.text), mapPath: () => PATH, controller: () => c, notify: m => h.notices.push(m) },
    provider: () => h.provider, exists: p => h.files.has(p),
    createNote: async (p, content) => { if (failCreate.has(p)) throw new Error("io"); if (h.files.has(p)) throw new Error("exists"); h.files.set(p, content); },
    t: R.researchTranslate("en"), concurrency: 1, newId: () => `it-${++n}`, rootId: "constraints",
  };
  return h;
}
const nodes = h => R.readLegacyMap(h.text).map.nodes;

test("AI-04 parseIssueTree: flat and nested forms, parents first", () => {
  const flat = R.parseIssueTree("```json\n" + TREE + "\n```");
  assert.deepEqual(J(flat.nodes.map(n => [n.key, n.parentKey])), [["a", null], ["b", "a"], ["c", null]]);
  const nested = R.parseIssueTree(JSON.stringify([{ title: "X", children: [{ title: "Y" }] }]));
  assert.equal(nested.nodes.length, 2);
  assert.equal(nested.nodes[1].parentKey, nested.nodes[0].key);
  const order = R.parseIssueTree(JSON.stringify([{ key: "c", title: "C", parent: "p" }, { key: "p", title: "P", parent: null }]));
  assert.deepEqual(J(order.nodes.map(n => n.key)), ["p", "c"]);
});

test("AI-04 parseIssueTree rejects malformed JSON, cycles, duplicates, unknown parents and > maxNodes", () => {
  assert.ok("error" in R.parseIssueTree("not json"));
  assert.ok("error" in R.parseIssueTree("[{oops"));
  assert.ok("error" in R.parseIssueTree("[1, 2]"));
  const cyc = R.parseIssueTree(JSON.stringify([
    { key: "a", title: "A", parent: "b" }, { key: "b", title: "B", parent: "a" }, { key: "s", title: "Self", parent: "s" },
    { key: "ok", title: "Ok", parent: null }, { key: "u", title: "Orphan", parent: "missing" }, { key: "d", title: "ok", parent: null },
  ]));
  assert.deepEqual(J(cyc.nodes.map(n => n.key)), ["ok"]);
  assert.equal(cyc.rejected, 5);
  const many = R.parseIssueTree(JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ key: `k${i}`, title: `T${i}`, parent: null }))));
  assert.equal(many.nodes.length, 40);
  assert.equal(many.rejected, 10);
  assert.equal(R.parseIssueTree(JSON.stringify([{ title: "A" }, { title: "B" }]), 1).nodes.length, 1);
});

test("AI-04 prompt carries root path, existing children and locale", () => {
  const req = R.buildIssueTreePrompt(R.readLegacyMap(taiwan), "budget", "zh-TW");
  assert.match(req.prompt, /explore > constraints > budget/);
  assert.match(req.prompt, /Traditional Chinese/);
  assert.match(R.buildIssueTreePrompt(R.readLegacyMap(taiwan), "constraints").prompt, /budget; companions/);
  assert.throws(() => R.buildIssueTreePrompt(R.readLegacyMap(taiwan), "nope"));
});

test("AI-04 session: idle → generating → review → creating → done, ONE undo step, notes create-only", async () => {
  const h = harness();
  const s = R.createIssueTreeSession(h.deps);
  assert.equal(s.state, "idle");
  const p = s.generate();
  assert.equal(s.state, "generating");
  await p;
  assert.equal(s.state, "review");
  assert.equal(h.writes, 0, "review writes nothing");
  assert.equal(h.files.size, 0);
  s.toggle("c");
  const r = await s.confirm();
  assert.equal(s.state, "done");
  assert.deepEqual(J(r.created), ["Notes/Cost drivers.md", "Notes/Lodging cost.md"]);
  assert.equal(r.linkStatus, "linked");
  assert.equal(h.writes, 1);
  const n = nodes(h);
  assert.equal(n.find(x => x.path === "Notes/Cost drivers.md").parentId, "constraints");
  assert.equal(n.find(x => x.path === "Notes/Lodging cost.md").parentId, n.find(x => x.path === "Notes/Cost drivers.md").id);
  assert.equal(await h.controller.undo(), true);
  assert.equal(h.text, taiwan);
  assert.equal(h.files.size, 2, "undo never deletes notes");
});

test("AI-04 toggle: deselecting a parent drops descendants; selecting a child reselects ancestors", async () => {
  const h = harness();
  const s = R.createIssueTreeSession(h.deps);
  await s.generate();
  s.toggle("a");
  assert.deepEqual(J([...s.selected].sort()), ["c"]);
  s.toggle("b");
  assert.deepEqual(J([...s.selected].sort()), ["a", "b", "c"]);
  s.toggle("zzz");
  assert.equal(s.selected.size, 3);
});

test("AI-04 existing paths are reported, never rewritten; descendants of skipped nodes are not orphaned", async () => {
  const h = harness({ existing: ["Notes/Cost drivers.md"], failCreate: new Set(["Notes/Time budget.md"]) });
  const s = R.createIssueTreeSession(h.deps);
  await s.generate();
  const r = await s.confirm();
  assert.deepEqual(J(r.existing), ["Notes/Cost drivers.md"]);
  assert.equal(h.files.get("Notes/Cost drivers.md"), "USER");
  assert.deepEqual(J(r.created), []);
  assert.deepEqual(J(r.failed.sort()), ["Lodging cost", "Time budget"]);
  assert.equal(h.writes, 0);
  assert.ok(h.notices.some(m => m.includes("Skipped existing note")));
});

test("AI-04 cancel during generate writes nothing; provider failure leaves Map.md byte-identical", async () => {
  let release;
  const slow = { id: "slow", complete: req => new Promise((res, rej) => { release = () => res({ text: TREE }); req.signal?.addEventListener("abort", () => rej(new Error("aborted"))); }) };
  const h = harness({ provider: slow });
  const s = R.createIssueTreeSession(h.deps);
  const p = s.generate();
  s.cancel();
  await p;
  assert.equal(s.state, "cancelled");
  assert.equal(await s.confirm().then(r => r.created.length), 0);
  assert.equal(h.writes, 0);
  assert.equal(h.text, taiwan);

  const f = harness({ responder: () => new Error("boom") });
  const fs = R.createIssueTreeSession(f.deps);
  await fs.generate();
  assert.equal(fs.state, "failed");
  assert.equal(f.text, taiwan);
  assert.equal(f.files.size, 0);
  const bad = harness({ responder: () => "garbage" });
  const bs = R.createIssueTreeSession(bad.deps);
  await bs.generate();
  assert.equal(bs.state, "failed");
  assert.ok(bad.notices.includes("The AI returned no usable issues."));
});

test("AI-04 link conflict keeps notes, reports conflict, and blocks research", async () => {
  const h = harness({ edit: async () => false });
  const s = R.createIssueTreeSession(h.deps);
  await s.generate();
  const r = await s.confirm();
  assert.equal(r.linkStatus, "conflict");
  assert.equal(h.files.size, 3);
  assert.equal(s.researchAll(), null);
});

test("AI-04 Research all researches only created nodes; cancel keeps created notes", async () => {
  const h = harness({ responder: (req, i) => (i === 0 ? TREE : research) });
  const s = R.createIssueTreeSession(h.deps);
  await s.generate();
  const r = await s.confirm();
  const run = s.researchAll();
  assert.equal(s.state, "researching");
  assert.deepEqual(J([...run.topicIds].sort()), J([...r.nodeIds].sort()));
  assert.ok(!run.topicIds.includes("budget"));
  const res = await run.result;
  assert.equal(res.created.length, 3);
  await Promise.resolve();
  assert.equal(s.state, "done");
  assert.equal(s.researchAll(), null, "no second run");

  const c = harness({ responder: (req, i) => (i === 0 ? TREE : research) });
  const cs = R.createIssueTreeSession(c.deps);
  await cs.generate();
  await cs.confirm();
  const run2 = cs.researchAll();
  cs.cancel();
  assert.equal(cs.state, "cancelled");
  await run2.result;
  assert.ok(c.files.has("Notes/Cost drivers.md"), "issue notes kept");
});

test("AI-04 messages exist in en, zh-TW and zh-CN", () => {
  const keys = Object.keys(R.ISSUE_TREE_MESSAGES.en);
  for (const l of ["zh-TW", "zh-CN"]) assert.deepEqual(J(Object.keys(R.ISSUE_TREE_MESSAGES[l])), J(keys));
  assert.equal(R.issueTreeTranslate("zh-TW")("cancelled"), "已取消議題樹。");
});

test("AI-04 command is inert without map, selection or provider; opens and generates otherwise", async () => {
  const cmds = [];
  const host = { app: {}, addCommand: c => cmds.push(c) };
  const h = harness();
  const opened = [];
  let root = null;
  const deps = { ...h.deps, access: { ...h.deps.access } };
  R.registerIssueTreeCommand(host, deps, () => root, s => opened.push(s));
  assert.equal(cmds[0].id, R.ISSUE_TREE_COMMAND_ID);
  cmds[0].callback();
  assert.ok(h.notices.includes("Select a topic to research."));
  root = "constraints";
  const prov = h.provider; h.provider = null;
  cmds[0].callback();
  assert.ok(h.notices.at(-1).includes("AI provider is disabled"));
  h.provider = prov;
  deps.access.controller = () => null;
  cmds[0].callback();
  assert.equal(h.notices.at(-1), "Open a map first.");
  assert.equal(opened.length, 0);
  assert.equal(h.calls, 0);
  deps.access.controller = () => h.controller;
  cmds[0].callback();
  assert.equal(opened.length, 1);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(opened[0].state, "review");
  assert.equal(h.writes, 0);
});
