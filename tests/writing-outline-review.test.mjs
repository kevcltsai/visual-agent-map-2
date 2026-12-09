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
const { createBookFlow } = load("../src/features/writing/book-flow.ts");
const R = load("../src/features/writing/outline-review.ts");
const { messages } = load("../src/features/writing/messages.ts");
const { readLegacyMap } = load("../src/adapters/legacy-map.ts");
const { legacyToTopicMap } = load("../src/adapters/legacy-topic-map.ts");
const fixture = name => readFileSync(new URL("./fixtures/" + name + ".md", import.meta.url), "utf8");

const review = chapters => ({ status: "editing", book: { phase: "review", outline: { title: "B", chapters } } });
const ch = (title, ids = ["x"]) => ({ title, topicIds: ids });

test("row move flags are correct at both edges (BOOK-01)", () => {
  const rows = R.outlineRows(review([ch("a"), ch("b"), ch("c")]));
  assert.deepEqual(rows.map(r => [r.canMoveUp, r.canMoveDown]), [[false, true], [true, true], [true, false]]);
  assert.ok(rows.every(r => r.canRemove));
  const single = R.outlineRows(review([ch("only")]));
  assert.deepEqual([single[0].canMoveUp, single[0].canMoveDown, single[0].canRemove], [false, false, false]);
  const exporting = R.outlineRows({ ...review([ch("a"), ch("b")]), status: "exporting" });
  assert.ok(exporting.every(r => !r.canMoveUp && !r.canMoveDown && !r.canRemove), "no edits while exporting");
  assert.deepEqual(R.outlineRows({ status: "outlining", book: { phase: "outlining" } }), []);
});

test("empty or topic-less outline cannot be confirmed", () => {
  assert.deepEqual(R.canConfirm(review([])), { ok: false, reason: "empty" });
  assert.deepEqual(R.canConfirm(review([ch("a", [])])), { ok: false, reason: "no-topics" });
  assert.deepEqual(R.canConfirm(review([ch("a")])), { ok: true });
  assert.equal(R.canConfirm({ status: "idle", book: { phase: "idle" } }).reason, "not-ready");
  assert.equal(R.canConfirm({ ...review([ch("a")]), status: "exporting" }).reason, "busy");
  assert.equal(R.canConfirm({ status: "abandoned", book: { phase: "abandoned" } }).reason, "finished");
  const view = R.outlineReviewView(review([]));
  assert.equal(view.confirm.enabled, false);
  assert.ok(messages.en[view.confirm.reasonKey], "reason key exists in catalog");
});

for (const name of ["legacy-aim", "sharing", "taiwan-travel"]) {
  test(`abandon at every status writes nothing and leaves map bytes identical (${name})`, async () => {
    const text = fixture(name);
    const doc = readLegacyMap(text);
    const map = legacyToTopicMap(doc.map);
    const snapshot = JSON.stringify(map);
    const writes = [];
    const exportBook = async (html, title) => { writes.push(title); return "Books/x.html"; };

    // idle
    let flow = createBookFlow({ map, provider: null, exportBook });
    assert.equal((await R.handleOutlineReviewEvent(flow, { type: "cancel" })).kind, "cancelled");
    assert.equal((await R.handleOutlineReviewEvent(flow, { type: "confirm" })).kind, "blocked");

    // outlining (provider never answers before cancel)
    let release;
    const slow = new FakeProvider(() => new Promise(r => { release = r; }));
    flow = createBookFlow({ map, provider: slow, exportBook });
    const started = flow.start();
    assert.equal(flow.state().status, "outlining");
    await R.handleOutlineReviewEvent(flow, { type: "cancel" });
    release?.("{}");
    assert.equal((await started).status, "abandoned");

    // editing, after some edits
    flow = createBookFlow({ map, provider: null, exportBook });
    await flow.start();
    await R.handleOutlineReviewEvent(flow, { type: "move-down", index: 0 });
    await R.handleOutlineReviewEvent(flow, { type: "title", title: "Changed" });
    await R.handleOutlineReviewEvent(flow, { type: "cancel" });
    assert.equal(flow.state().status, "abandoned");
    assert.equal((await R.handleOutlineReviewEvent(flow, { type: "confirm" })).kind, "blocked");

    assert.equal(writes.length, 0, "exportBook never called");
    assert.equal(JSON.stringify(map), snapshot, "topic map unchanged");
    assert.equal(fixture(name), text, "fixture bytes unchanged");
  });
}

test("provider error falls back to the default outline and can still be confirmed (BOOK-03)", async () => {
  const map = legacyToTopicMap(readLegacyMap(fixture("taiwan-travel")).map);
  const writes = [];
  const failing = new FakeProvider(() => { throw new Error("boom"); });
  const flow = createBookFlow({ map, provider: failing, exportBook: async (html, title) => { writes.push({ html, title }); return "Books/t.html"; } });
  await flow.start();
  const view = R.outlineReviewView(flow.state());
  assert.equal(view.status, "editing");
  assert.match(view.error, /boom/);
  assert.ok(view.rows.length > 0);
  assert.equal(view.confirm.enabled, true);
  const out = await R.handleOutlineReviewEvent(flow, { type: "confirm" });
  assert.equal(out.kind, "confirmed");
  assert.deepEqual(out.result, { ok: true, path: "Books/t.html" });
  assert.equal(writes.length, 1);
  assert.match(writes[0].html, /^<!DOCTYPE html>/i);
  // A second confirm after done is blocked and does not write again.
  assert.equal((await R.handleOutlineReviewEvent(flow, { type: "confirm" })).kind, "blocked");
  assert.equal(writes.length, 1);
});

test("stale or forged indexes are ignored; edits map to the reducer", async () => {
  const good = JSON.stringify({ title: "Book", chapters: [{ title: "One", topicIds: ["r"] }, { title: "Two", topicIds: ["s"] }] });
  const { createMap, applyCommand } = load("../src/domain/map.ts");
  const real = [{ type: "add-topic", id: "r", title: "Root", parentId: null }, { type: "add-topic", id: "s", title: "Second", parentId: null }]
    .reduce(applyCommand, createMap("m", "M"));
  const flow = createBookFlow({ map: real, provider: new FakeProvider(() => good), exportBook: async () => "p" });
  await flow.start();
  const before = flow.state();
  for (const ev of [{ type: "move-up", index: 0 }, { type: "move-down", index: 1 }, { type: "move-up", index: 9 },
    { type: "remove", index: -1 }, { type: "rename", index: 1.5, title: "x" }]) {
    await R.handleOutlineReviewEvent(flow, ev);
  }
  assert.equal(flow.state(), before, "no state change");
  await R.handleOutlineReviewEvent(flow, { type: "move-up", index: 1 });
  assert.deepEqual(R.outlineRows(flow.state()).map(r => r.title), ["Two", "One"]);
  await R.handleOutlineReviewEvent(flow, { type: "remove", index: 0 });
  const rows = R.outlineRows(flow.state());
  assert.deepEqual(rows.map(r => r.title), ["One"]);
  assert.equal(rows[0].canRemove, false);
});

test("writing catalog: same keys and placeholders in every locale, writing.* prefix", () => {
  const ph = s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(",");
  const en = messages.en;
  for (const loc of ["zh-TW", "zh-CN"]) {
    assert.deepEqual(Object.keys(messages[loc]).sort(), Object.keys(en).sort(), loc);
    for (const k of Object.keys(en)) assert.equal(ph(messages[loc][k]), ph(en[k]), `${loc} ${k}`);
  }
  for (const k of Object.keys(en)) assert.ok(k.startsWith("writing."), k);
  for (const s of ["idle", "outlining", "editing", "exporting", "done", "abandoned"]) assert.ok(en[`writing.status.${s}`]);
});
