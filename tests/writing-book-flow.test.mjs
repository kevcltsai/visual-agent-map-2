import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
function load(rel) {
  const out = buildSync({ entryPoints: [new URL(rel, import.meta.url).pathname], bundle: true, format: "cjs", write: false, platform: "neutral" });
  const module = { exports: {} };
  new Function("module", "exports", out.outputFiles[0].text)(module, module.exports);
  return module.exports;
}
const { createMap, applyCommand } = load("../src/domain/map.ts");
const { FakeProvider } = load("../src/features/agents/provider.ts");
const F = load("../src/features/writing/book-flow.ts");
const sample = () => [
  { type: "add-topic", id: "r", title: "Root", parentId: null },
  { type: "add-topic", id: "a", title: "A <b>", parentId: "r" },
  { type: "add-topic", id: "x", title: "Other root", parentId: null },
].reduce(applyCommand, createMap("m", "My Map"));
const good = JSON.stringify({ title: "Book", chapters: [{ title: "One", topicIds: ["r", "a"] }, { title: "Two", topicIds: ["x"] }] });

function recorder(result = "Books/Book.html") {
  const writes = [];
  const exportBook = async (html, title) => {
    writes.push({ html, title });
    if (result instanceof Error) throw result;
    return result;
  };
  return { writes, exportBook };
}

test("start → review → edits → confirm exports exactly once (BOOK-01)", async () => {
  const map = sample();
  const before = structuredClone(map);
  const rec = recorder();
  const seen = [];
  const flow = F.createBookFlow({ map, provider: new FakeProvider(() => good), exportBook: rec.exportBook, onChange: s => seen.push(s.status) });
  const s = await flow.start();
  assert.equal(s.status, "editing");
  assert.equal(s.book.phase, "review");
  flow.dispatch({ type: "reorder", from: 1, to: 0 });
  flow.dispatch({ type: "rename", index: 0, title: "First\u0000 chapter" });
  flow.dispatch({ type: "title", title: "My <Book>" });
  assert.deepEqual(flow.state().book.outline.chapters.map(c => c.title), ["First chapter", "One"]);
  assert.equal(rec.writes.length, 0, "no write before confirm");
  const r = await flow.confirm();
  assert.deepEqual(r, { ok: true, path: "Books/Book.html" });
  assert.equal(rec.writes.length, 1);
  assert.equal(rec.writes[0].title, "My <Book>");
  assert.ok(rec.writes[0].html.includes("First chapter"));
  assert.ok(!rec.writes[0].html.includes("<Book>"), "title is escaped in HTML");
  assert.equal(flow.state().status, "done");
  assert.equal(flow.state().createdPath, "Books/Book.html");
  assert.deepEqual(seen.slice(0, 2), ["outlining", "editing"]);
  // Further confirms / edits after done do nothing.
  assert.equal((await flow.confirm()).ok, false);
  assert.equal(flow.dispatch({ type: "remove", index: 0 }).status, "done");
  assert.equal(rec.writes.length, 1);
  assert.deepEqual(map, before, "map never mutated");
});

test("provider error falls back to the default outline and keeps the error visible", async () => {
  const rec = recorder();
  const flow = F.createBookFlow({ map: sample(), provider: new FakeProvider(() => new Error("boom")), exportBook: rec.exportBook });
  const s = await flow.start();
  assert.equal(s.status, "editing");
  assert.equal(s.book.phase, "review");
  assert.equal(s.error, "boom");
  assert.ok(s.book.outline.chapters.length >= 1);
  assert.equal((await flow.confirm()).ok, true);
  assert.equal(rec.writes.length, 1);
});

test("no provider also falls back to the default outline", async () => {
  const flow = F.createBookFlow({ map: sample(), provider: null, exportBook: recorder().exportBook });
  const s = await flow.start();
  assert.equal(s.book.phase, "review");
  assert.match(s.error, /provider/i);
});

test("abandon/cancel at every step writes nothing (BOOK-03)", async () => {
  // Before start.
  let rec = recorder();
  let flow = F.createBookFlow({ map: sample(), provider: new FakeProvider(() => good), exportBook: rec.exportBook });
  flow.cancel();
  assert.equal(flow.state().status, "abandoned");
  assert.equal((await flow.start()).status, "abandoned");
  assert.equal((await flow.confirm()).ok, false);
  assert.equal(rec.writes.length, 0);

  // During outlining: a late provider answer is discarded.
  rec = recorder();
  let release;
  const gate = new Promise(r => { release = r; });
  const slow = { id: "slow", async complete(req) { await gate; return { text: good }; } };
  flow = F.createBookFlow({ map: sample(), provider: slow, exportBook: rec.exportBook });
  const pending = flow.start();
  assert.equal(flow.state().status, "outlining");
  flow.dispatch({ type: "abandon" });
  release();
  assert.equal((await pending).status, "abandoned");
  assert.equal((await flow.confirm()).ok, false);
  assert.equal(rec.writes.length, 0);

  // During review.
  rec = recorder();
  flow = F.createBookFlow({ map: sample(), provider: new FakeProvider(() => good), exportBook: rec.exportBook });
  await flow.start();
  flow.dispatch({ type: "rename", index: 0, title: "X" });
  flow.dispatch({ type: "abandon" });
  assert.equal(flow.state().status, "abandoned");
  assert.equal(flow.dispatch({ type: "use-fallback" }).status, "abandoned");
  assert.equal((await flow.confirm()).ok, false);
  assert.equal(rec.writes.length, 0);
});

test("cancel aborts the provider signal", async () => {
  let signal;
  const provider = { id: "p", complete: req => { signal = req.signal; return new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new Error("aborted")))); } };
  const flow = F.createBookFlow({ map: sample(), provider, exportBook: recorder().exportBook });
  const pending = flow.start();
  await Promise.resolve();
  flow.cancel();
  assert.equal(signal?.aborted, true);
  assert.equal((await pending).status, "abandoned");
});

test("export failure keeps the reviewed outline for retry; concurrent confirm is refused", async () => {
  let fail = true;
  const writes = [];
  let release;
  const exportBook = async (html, title) => {
    writes.push(title);
    if (fail) throw new Error("exists");
    await new Promise(r => { release = r; });
    return "Books/B.html";
  };
  const flow = F.createBookFlow({ map: sample(), provider: new FakeProvider(() => good), exportBook });
  await flow.start();
  const r1 = await flow.confirm();
  assert.deepEqual(r1, { ok: false, error: "exists" });
  assert.equal(flow.state().status, "editing");
  assert.equal(flow.state().book.phase, "review");
  fail = false;
  const p = flow.confirm();
  assert.equal(flow.state().status, "exporting");
  assert.deepEqual(await flow.confirm(), { ok: false, error: "Export already in progress" });
  flow.cancel(); // cannot abandon an in-flight create-only export
  assert.equal(flow.state().status, "exporting");
  await new Promise(r => setTimeout(r, 0));
  release();
  assert.deepEqual(await p, { ok: true, path: "Books/B.html" });
  assert.equal(writes.length, 2);
});

test("reducer ignores invalid indexes and out-of-phase actions", () => {
  const idle = { status: "idle", book: { phase: "idle" } };
  assert.equal(F.reduceBookFlow(idle, { type: "remove", index: 0 }), idle);
  assert.equal(F.reduceBookFlow(idle, { type: "use-fallback" }), idle);
  const editing = { status: "editing", book: { phase: "review", outline: { title: "T", chapters: [{ title: "C", topicIds: ["r"] }] } } };
  assert.equal(F.reduceBookFlow(editing, { type: "remove", index: 0 }), editing, "never removes the last chapter");
  assert.equal(F.reduceBookFlow(editing, { type: "reorder", from: 0, to: 5 }), editing);
  assert.equal(F.reduceBookFlow(editing, { type: "rename", index: 1.5, title: "x" }), editing);
  const failed = { status: "editing", book: { phase: "failed", error: "e", fallback: editing.book.outline } };
  assert.equal(F.reduceBookFlow(failed, { type: "use-fallback" }).book.phase, "review");
  assert.equal(F.reduceBookFlow(editing, { type: "abandon" }).status, "abandoned");
});

test("confirm on an outline with no existing topics writes nothing", async () => {
  const rec = recorder();
  const empty = F.createBookFlow({ map: createMap("e", "Empty"), provider: null, exportBook: rec.exportBook });
  await empty.start();
  const r = await empty.confirm();
  assert.equal(r.ok, false);
  assert.equal(rec.writes.length, 0);
});
