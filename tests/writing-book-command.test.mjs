import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
function load(rel) {
  const out = buildSync({ entryPoints: [new URL(rel, import.meta.url).pathname], bundle: true, format: "cjs", write: false, platform: "neutral" });
  const module = { exports: {} };
  new Function("module", "exports", out.outputFiles[0].text)(module, module.exports);
  return module.exports;
}
const { FakeProvider } = load("../src/features/agents/provider.ts");
const C = load("../src/features/writing/book-command.ts");
const { messages } = load("../src/features/writing/messages.ts");
const { readLegacyMap } = load("../src/adapters/legacy-map.ts");
const MAP_PATH = "Trips/Taiwan.md";
const original = readFileSync(new URL("./fixtures/taiwan-travel.md", import.meta.url), "utf8");

function harness({ doc = readLegacyMap(original), provider = new FakeProvider(() => new Error("offline")), existing = [] } = {}) {
  const files = new Map([[MAP_PATH, original], ...existing.map(p => [p, "keep"])]);
  const log = { notices: [], creates: [], opened: [], commands: [] };
  const deps = {
    doc: () => doc, mapPath: () => (doc ? MAP_PATH : null), notify: m => log.notices.push(m),
    provider: () => provider, exists: p => files.has(p),
    create: async (p, c) => { if (files.has(p)) throw new Error("exists " + p); files.set(p, c); log.creates.push(p); },
    openReview: s => log.opened.push(s),
  };
  const host = { addCommand: cmd => log.commands.push(cmd) };
  return { deps, host, files, log };
}
const settle = () => new Promise(r => setTimeout(r, 0));

test("registers export-ebook-reviewed without side effects (BOOK-01)", () => {
  const h = harness();
  C.registerBookOutline(h.host, h.deps);
  assert.deepEqual(h.log.commands.map(c => c.id), ["export-ebook-reviewed"]);
  assert.equal(h.log.opened.length + h.log.creates.length + h.log.notices.length, 0);
});

test("no open map: notice only, no modal, no provider call, no write", async () => {
  const provider = new FakeProvider(() => "{}");
  const h = harness({ doc: null, provider });
  C.registerBookOutline(h.host, h.deps);
  h.log.commands[0].callback();
  await settle();
  assert.deepEqual(h.log.notices, ["Open a map first."]);
  assert.equal(h.log.opened.length, 0);
  assert.equal(provider.calls.length, 0);
  assert.equal(h.log.creates.length, 0);
});

test("provider error falls back to default outline and says so; edited outline is exported create-only", async () => {
  const h = harness({ existing: ["Trips/Taiwan ebook.html"] });
  C.registerBookOutline(h.host, h.deps);
  h.log.commands[0].callback();
  const session = h.log.opened[0];
  await session.start();
  assert.match(h.log.notices[0], /default outline/);
  const rows = session.view().rows;
  assert.ok(rows.length >= 1);
  await session.handle({ type: "title", title: "My Trip Book" });
  await session.handle({ type: "rename", index: 0, title: "Renamed chapter" });
  const out = await session.handle({ type: "confirm" });
  assert.equal(out.kind, "confirmed");
  assert.equal(out.result.ok, true);
  assert.deepEqual(h.log.creates, ["Trips/Taiwan ebook 2.html"], "existing export untouched");
  assert.equal(h.files.get("Trips/Taiwan ebook.html"), "keep");
  const html = h.files.get("Trips/Taiwan ebook 2.html");
  assert.match(html, /My Trip Book/);
  assert.match(html, /Renamed chapter/);
  assert.equal(h.files.get(MAP_PATH), original, "Map.md bytes unchanged");
  session.close();
  assert.equal(session.view().status, "done");
});

test("cancel/close at every status writes nothing (BOOK-03)", async () => {
  // close while outlining: late provider answer is discarded
  let release;
  const slow = { id: "slow", calls: [], complete: req => new Promise((res, rej) => { release = res; req.signal?.addEventListener("abort", () => rej(new Error("aborted"))); }) };
  const a = harness({ provider: slow });
  const s1 = C.startBookReview(a.deps);
  const started = s1.start();
  s1.close();
  release?.({ text: "{}" });
  await started;
  assert.equal(s1.view().status, "abandoned");
  // close while editing
  const b = harness();
  const s2 = C.startBookReview(b.deps);
  await s2.start();
  await s2.handle({ type: "cancel" });
  assert.equal((await s2.handle({ type: "confirm" })).kind, "blocked");
  // close before start
  const c = harness();
  const s3 = C.startBookReview(c.deps);
  s3.close(); s3.close();
  await s3.start();
  for (const h of [a, b, c]) {
    assert.equal(h.log.creates.length, 0);
    assert.equal(h.files.get(MAP_PATH), original);
  }
});

test("failed export reports error, stays in review, writes nothing", async () => {
  const h = harness();
  h.deps.create = async () => { throw new Error("disk full"); };
  const s = C.startBookReview(h.deps);
  await s.start();
  const out = await s.handle({ type: "confirm" });
  assert.equal(out.result.ok, false);
  assert.match(h.log.notices.at(-1), /disk full/);
  assert.equal(s.view().status, "editing");
  assert.equal(h.files.size, 1);
});

test("subscribe receives view updates and stops after close", async () => {
  const h = harness();
  const s = C.startBookReview(h.deps);
  const seen = [];
  s.subscribe(v => seen.push(v.status));
  await s.start();
  assert.deepEqual(seen, ["outlining", "editing"]);
  s.close();
  assert.equal(seen.length, 2);
});

test("command message keys exist in every locale", () => {
  for (const loc of ["en", "zh-TW", "zh-CN"]) {
    for (const k of ["writing.command.name", "writing.command.noMap", "writing.command.exportFailed"]) assert.ok(messages[loc][k], loc + " " + k);
  }
  assert.equal(C.defaultTranslate("writing.command.exportFailed", { error: "x" }), "Ebook export failed: x");
});
