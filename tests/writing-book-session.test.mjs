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
const S = load("../src/features/writing/book-session.ts");
const sample = () => [
  { type: "add-topic", id: "r", title: "Root", parentId: null },
  { type: "add-topic", id: "a", title: "A <b>", parentId: "r" },
  { type: "add-topic", id: "x", title: "Other root", parentId: null },
].reduce(applyCommand, createMap("m", "My Map"));
const good = JSON.stringify({ title: "Book", chapters: [{ title: "One", topicIds: ["r", "a"] }, { title: "Two", topicIds: ["x"] }] });

test("successful outline enters review and never mutates the map (BOOK-03)", async () => {
  const map = sample();
  const before = structuredClone(map);
  const s = await S.startOutline(map, new FakeProvider(() => good), { language: "en" });
  assert.equal(s.phase, "review");
  assert.equal(s.outline.chapters.length, 2);
  assert.deepEqual(map, before);
  S.renderBook(map, s.outline, []);
  assert.deepEqual(map, before);
});

test("no provider or provider error -> failed with default fallback, never throws", async () => {
  const none = await S.startOutline(sample(), null);
  assert.equal(none.phase, "failed");
  assert.equal(none.fallback.chapters.length, 2);
  const err = await S.startOutline(sample(), new FakeProvider(() => new Error("boom")));
  assert.equal(err.phase, "failed");
  assert.match(err.error, /boom/);
  assert.equal(S.useFallback(err).phase, "review");
  const empty = await S.startOutline(createMap("e", "E"), new FakeProvider(() => good));
  assert.equal(empty.phase, "failed");
});

test("abort before or during request -> abandoned", async () => {
  const c1 = new AbortController(); c1.abort();
  assert.equal((await S.startOutline(sample(), new FakeProvider(() => good), { signal: c1.signal })).phase, "abandoned");
  const c2 = new AbortController();
  const p = new FakeProvider(() => { c2.abort(); return new Error("Request aborted"); });
  assert.equal((await S.startOutline(sample(), p, { signal: c2.signal })).phase, "abandoned");
  const c3 = new AbortController();
  const late = new FakeProvider(() => { c3.abort(); return good; });
  assert.equal((await S.startOutline(sample(), late, { signal: c3.signal })).phase, "abandoned");
});

test("reorder/rename/remove are bounds-checked and immutable", async () => {
  const s = await S.startOutline(sample(), new FakeProvider(() => good));
  const r = S.reorderChapter(s, 0, 1);
  assert.deepEqual(r.outline.chapters.map(c => c.title), ["Two", "One"]);
  assert.deepEqual(s.outline.chapters.map(c => c.title), ["One", "Two"]);
  for (const [f, t] of [[-1, 0], [0, 2], [0.5, 1], [NaN, 0], [0, 0]]) assert.equal(S.reorderChapter(s, f, t), s);
  assert.equal(S.reorderChapter({ phase: "idle" }, 0, 1).phase, "idle");
  assert.equal(S.renameChapter(s, 0, " New\u0007 ").outline.chapters[0].title, "New");
  assert.equal(S.renameChapter(s, 0, "   ").outline.chapters[0].title, "One");
  assert.equal(S.renameChapter(s, 5, "x"), s);
  const one = S.removeChapter(s, 1);
  assert.equal(one.outline.chapters.length, 1);
  assert.equal(S.removeChapter(one, 0), one);
  assert.equal(S.setBookTitle(s, "T").outline.title, "T");
  assert.equal(S.abandonBook(s).phase, "abandoned");
});

test("renderBook is offline, escaped, keyboard-navigable and follows outline order", async () => {
  const s = S.reorderChapter(await S.startOutline(sample(), new FakeProvider(() => good)), 0, 1);
  const anchors = [{ topicId: "a", path: "img/a.png", alt: "pic" }, { topicId: "x", path: "img/x.png", alt: "remote" }];
  const html = S.renderBook(sample(), s.outline, anchors, {
    text: { r: "Hello https://evil.example" },
    resolveImage: p => p === "img/a.png" ? "data:image/png;base64,AAAA" : "https://evil.example/x.png",
  });
  assert.doesNotMatch(html, /<script src/i);
  assert.doesNotMatch(html, /(src|href)="https?:/i);
  assert.match(html, /data:image\/png;base64,AAAA/);
  assert.match(html, /A &lt;b&gt;/);
  assert.match(html, /ArrowRight/);
  assert.ok(html.indexOf('data-topic-id="x"') < html.indexOf('data-topic-id="r"'));
  assert.throws(() => S.renderBook(sample(), { title: "E", chapters: [{ title: "g", topicIds: ["ghost"] }] }, []), /no pages/);
});
