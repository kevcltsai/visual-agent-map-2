import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/research/research-command.ts"; export * from "./src/features/research/research.ts"; export * from "./src/features/canvas/view-controller.ts"; export * from "./src/adapters/legacy-map.ts"; export * from "./src/features/agents/provider.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
}).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout, clearTimeout, AbortController, URL, Date, Error, Promise });
const R = module.exports;

const taiwan = readFileSync(new URL("./fixtures/taiwan-travel.md", import.meta.url), "utf8");
const aim = readFileSync(new URL("./fixtures/legacy-aim.md", import.meta.url), "utf8");
const PATH = "Maps/Map.md";
const reply = t => JSON.stringify({ summary: `About ${t}`, sources: [{ title: "Ok", url: "https://ok.example/" }, { title: "Bad", url: "javascript:alert(1)" }] });

function harness(initial, { provider = new R.FakeProvider(r => reply(r.prompt)), existing = [], failCreate = new Set(), maxCalls, edit } = {}) {
  const h = { text: initial, writes: 0, notices: [], files: new Map(existing.map(p => [p, "USER"])), backups: new Map() };
  const c = R.createViewController({
    read: async () => h.text,
    process: async fn => { h.text = fn(h.text); h.writes++; },
    now: () => new Date(Date.UTC(2026, 11, 9)),
    backups: { exists: p => h.backups.has(p), create: async (p, t) => { h.backups.set(p, t); }, read: async p => h.backups.get(p) },
    notify: m => h.notices.push(m),
  });
  c.open(PATH, initial);
  if (edit) { const orig = c.edit.bind(c); Object.defineProperty(c, "edit", { value: e => edit(e, orig) }); }
  h.controller = c;
  h.provider = provider;
  h.deps = {
    access: { doc: () => R.readLegacyMap(h.text), mapPath: () => PATH, controller: () => c, notify: m => h.notices.push(m) },
    provider: () => provider, exists: p => h.files.has(p),
    createNote: async (p, content) => { if (failCreate.has(p)) throw new Error("io"); if (h.files.has(p)) throw new Error("exists"); h.files.set(p, content); },
    t: R.researchTranslate("en"), maxCalls, concurrency: 1, now: () => new Date(Date.UTC(2026, 11, 9)),
  };
  return h;
}
const nodes = h => R.readLegacyMap(h.text).map.nodes;

test("researches a branch, creates notes, links them in ONE undo step", async () => {
  const h = harness(taiwan);
  const run = R.startBranchResearch(h.deps, "constraints");
  assert.deepEqual([...run.topicIds], ["constraints", "budget", "companions"]);
  const r = await run.result;
  assert.equal(r.created.length, 3);
  assert.equal(r.linked, 3);
  assert.equal(h.writes, 1);
  assert.ok(h.files.get("Maps/budget (research).md").includes("About"));
  assert.doesNotMatch(h.files.get("Maps/budget (research).md"), /javascript:/);
  const added = nodes(h).filter(n => n.path.endsWith("(research).md"));
  assert.equal(added.length, 3);
  assert.equal(added.find(n => n.path === "Maps/budget (research).md").parentId, "budget");
  assert.equal(await h.controller.undo(), true);
  assert.equal(h.text, taiwan);
  assert.equal(h.files.size, 3, "undo never deletes notes");
});

test("existing note paths are never overwritten (collision suffix)", async () => {
  const h = harness(taiwan, { existing: ["Maps/budget (research).md"] });
  const r = await R.startBranchResearch(h.deps, "budget").result;
  assert.deepEqual([...r.created], ["Maps/budget (research) 2.md"]);
  assert.equal(h.files.get("Maps/budget (research).md"), "USER");
});

test("already-researched topics are skipped and reported; re-run is idempotent", async () => {
  const h = harness(taiwan);
  await R.startBranchResearch(h.deps, "constraints").result;
  const calls = h.provider.calls.length;
  const r = await R.startBranchResearch(h.deps, "constraints").result;
  assert.equal(h.provider.calls.length, calls);
  assert.equal(r.existing.length, 3);
  assert.equal(r.linkStatus, "none");
  assert.equal(h.writes, 1);
});

test("maxCalls is enforced and reported", async () => {
  const h = harness(taiwan, { maxCalls: 2 });
  const r = await R.startBranchResearch(h.deps, "explore").result;
  assert.equal(h.provider.calls.length, 2);
  assert.equal(r.limited, true);
  assert.equal(r.created.length, 2);
  assert.equal(r.failures.length, 0);
  assert.ok(h.notices.some(n => /call limit/.test(n)));
});

test("researchAll maxCalls counts retries too", async () => {
  let n = 0;
  const p = { id: "p", complete: async () => { n++; throw new R.ProviderError("busy", true); } };
  const map = { id: "m", title: "M", topics: [{ id: "a", title: "A", parentId: null }, { id: "b", title: "B", parentId: null }] };
  const r = await R.researchAll(map, p, { maxCalls: 3, concurrency: 1, retry: { retries: 5, sleep: async () => {} } });
  assert.equal(n, 3);
  assert.equal(r.limited, true);
});

test("cancel mid-run stops further calls, keeps created notes, does not write the map", async () => {
  let run;
  const provider = new R.FakeProvider((req, i) => { if (i === 1) run.cancel(); return reply(req.prompt); });
  const h = harness(taiwan, { provider });
  run = R.startBranchResearch(h.deps, "explore");
  const r = await run.result;
  assert.equal(r.cancelled, true);
  assert.equal(provider.calls.length, 2);
  assert.ok(provider.calls.every(c => c.signal));
  assert.equal(r.created.length, 1);
  assert.equal(h.files.size, 1);
  assert.equal(h.writes, 0);
  assert.equal(h.text, taiwan);
});

test("partial provider and create failures leave other topics written", async () => {
  const provider = new R.FakeProvider(req => /budget/.test(req.prompt) ? new Error("boom") : reply(req.prompt));
  const h = harness(taiwan, { provider, failCreate: new Set(["Maps/companions (research).md"]) });
  const r = await R.startBranchResearch(h.deps, "constraints").result;
  assert.deepEqual([...r.created], ["Maps/constraints (research).md"]);
  assert.equal(r.failures.length, 2);
  assert.equal(r.linked, 1);
  assert.equal(h.writes, 1);
});

test("no provider, no map, busy, unknown root → no calls and no writes", async () => {
  const h = harness(taiwan);
  assert.equal(R.startBranchResearch({ ...h.deps, provider: () => null }, "explore"), null);
  assert.ok(h.notices.at(-1).includes("disabled"));
  assert.equal(R.startBranchResearch({ ...h.deps, access: { ...h.deps.access, doc: () => null } }, "explore"), null);
  assert.equal(R.startBranchResearch(h.deps, "missing"), null);
  const busy = { ...h.deps, access: { ...h.deps.access, controller: () => ({ busy: true }) } };
  assert.equal(R.startBranchResearch(busy, "explore"), null);
  assert.equal(h.provider.calls.length, 0);
  assert.equal(h.writes, 0);
  assert.equal(h.files.size, 0);
});

test("map conflict keeps notes unlinked", async () => {
  const h = harness(taiwan, { edit: async () => false });
  const r = await R.startBranchResearch(h.deps, "budget").result;
  assert.equal(r.linkStatus, "conflict");
  assert.equal(r.created.length, 1);
  assert.equal(h.text, taiwan);
});

test("AIM fixture unknown fields survive a research link", async () => {
  const h = harness(aim);
  const root = R.readLegacyMap(aim).map.nodes[0].id;
  const r = await R.startBranchResearch(h.deps, root).result;
  assert.ok(r.linked > 0);
  const before = R.readLegacyMap(aim).map, after = R.readLegacyMap(h.text).map;
  for (const n of before.nodes) assert.deepEqual(JSON.parse(JSON.stringify(after.nodes.find(m => m.id === n.id))), JSON.parse(JSON.stringify(n)));
  assert.ok(h.text.includes('"aimConvergesFromNodeIds"'));
});

test("command registration: inert without map or selection", () => {
  const h = harness(taiwan);
  const cmds = [];
  const host = { app: {}, addCommand: c => cmds.push(c) };
  R.registerResearchCommand(host, { ...h.deps, access: { ...h.deps.access, doc: () => null } }, () => "explore");
  R.registerResearchCommand(host, h.deps, () => null);
  assert.equal(cmds[0].id, "research-branch");
  cmds[0].callback(); cmds[1].callback();
  assert.equal(h.provider.calls.length, 0);
  assert.ok(h.notices.includes("Open a map first."));
  assert.ok(h.notices.includes("Select a topic to research."));
});

test("zh-TW messages cover every key", () => {
  for (const loc of ["zh-TW", "zh-CN"]) assert.deepEqual(Object.keys(R.RESEARCH_MESSAGES[loc]).sort(), Object.keys(R.RESEARCH_MESSAGES.en).sort());
});
