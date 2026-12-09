import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
function load(rel) {
  const out = buildSync({ entryPoints: [new URL(rel, import.meta.url).pathname], bundle: true, format: "cjs", write: false, platform: "neutral" });
  const module = { exports: {} };
  new Function("module", "exports", out.outputFiles[0].text)(module, module.exports);
  return module.exports;
}
const { rerunChapter } = load("../src/features/writing/chapter-author.ts");
const { FakeProvider } = load("../src/features/agents/provider.ts");
const sources = [{ topicId: "a", title: "Alpha", noteText: "note a" }, { topicId: "b", title: "Beta", noteText: null }];
const chapters = [
  { topicId: "a", title: "Alpha", markdown: "old a", origin: "note" },
  { topicId: "b", title: "Beta", markdown: "old b", origin: "fallback" },
];

test("BOOK-04 rerun replaces only the selected chapter", async () => {
  const p = new FakeProvider(() => "```\nnew b\n```");
  const r = await rerunChapter(sources, chapters, 1, p, { outlineTitle: "Book" });
  assert.equal(r.status, "replaced");
  assert.equal(r.chapters[0], chapters[0]);
  assert.deepEqual(r.chapters[1], { topicId: "b", title: "Beta", markdown: "new b", origin: "provider" });
  assert.equal(chapters[1].markdown, "old b", "input not mutated");
  assert.equal(p.calls.length, 1);
  assert.match(p.calls[0].prompt, /Beta/);
});

test("BOOK-04 rerun keeps previous text on provider failure or empty output", async () => {
  for (const resp of [() => new Error("boom"), () => "   "]) {
    const r = await rerunChapter(sources, chapters, 0, new FakeProvider(resp));
    assert.equal(r.status, "failed");
    assert.deepEqual(r.chapters, chapters);
  }
  const none = await rerunChapter(sources, chapters, 0, null);
  assert.equal(none.status, "failed");
  assert.deepEqual(none.chapters, chapters);
});

test("BOOK-04 rerun keeps previous text when cancelled", async () => {
  const ac = new AbortController();
  ac.abort();
  const r = await rerunChapter(sources, chapters, 0, new FakeProvider(() => "x"), { signal: ac.signal });
  assert.equal(r.status, "cancelled");
  assert.deepEqual(r.chapters, chapters);
  const ac2 = new AbortController();
  const r2 = await rerunChapter(sources, chapters, 0, new FakeProvider(() => { ac2.abort(); return "late"; }), { signal: ac2.signal });
  assert.equal(r2.status, "cancelled");
  assert.equal(r2.chapters[0].markdown, "old a");
});

test("BOOK-04 rerun rejects out-of-range index without calling the provider", async () => {
  const p = new FakeProvider(() => "x");
  for (const i of [-1, 2, 0.5]) assert.equal((await rerunChapter(sources, chapters, i, p)).status, "invalid");
  assert.equal(p.calls.length, 0);
});
