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
const A = load("../src/features/writing/chapter-author.ts");
const { FakeProvider } = load("../src/features/agents/provider.ts");
const C = load("../src/features/writing/book-command.ts");
const { readLegacyMap } = load("../src/adapters/legacy-map.ts");
const { exportEbookHtml, renderEbookToc } = load("../src/features/export/ebook-export.ts");

const srcs = [
  { topicId: "a", title: "Alpha", noteText: "---\ntags: x\n---\nAlpha note body" },
  { topicId: "b", title: "Beta", noteText: null },
  { topicId: "c", title: "Gamma", noteText: "" },
];
const tick = ms => new Promise(r => setTimeout(r, ms));

test("ordering preserved under concurrency even when later calls finish first", async () => {
  const provider = { id: "slow", async complete(req) {
    const m = /Topic: "(\w+)"/.exec(req.prompt)[1];
    await tick(m === "Alpha" ? 30 : 1);
    return { text: `Text for ${m}` };
  } };
  const progress = [];
  const r = await A.authorChapters(srcs, provider, { concurrency: 3, onProgress: (d, n) => progress.push([d, n]) });
  assert.equal(r.cancelled, false);
  assert.deepEqual(r.chapters.map(c => c.topicId), ["a", "b", "c"]);
  assert.deepEqual(r.chapters.map(c => c.markdown), ["Text for Alpha", "Text for Beta", "Text for Gamma"]);
  assert.ok(r.chapters.every(c => c.origin === "provider"));
  assert.deepEqual(progress.at(-1), [3, 3]);
});

test("no provider uses note body (frontmatter stripped) then title fallback", async () => {
  const r = await A.authorChapters(srcs, null);
  assert.deepEqual(r.chapters.map(c => [c.origin, c.markdown]), [["note", "Alpha note body"], ["fallback", "Beta"], ["fallback", "Gamma"]]);
});

test("provider failure falls back per chapter and still completes", async () => {
  const p = new FakeProvider((req, i) => (i === 1 ? new Error("boom") : "```md\n# Heading\nOK body\n```"));
  const r = await A.authorChapters(srcs, p, { concurrency: 1 });
  assert.equal(r.cancelled, false);
  assert.deepEqual(r.chapters.map(c => c.origin), ["provider", "fallback", "provider"]);
  assert.equal(r.chapters[0].markdown, "OK body");
  assert.ok(p.calls.every(c => c.signal === undefined || c.signal instanceof AbortSignal));
  assert.match(p.calls[0].prompt, /Alpha note body/);
});

test("cancel mid-run returns cancelled with no chapters and stops further calls", async () => {
  const ac = new AbortController();
  let calls = 0;
  const provider = { id: "x", async complete(req) {
    calls++;
    if (calls === 1) { ac.abort(); const e = new Error("aborted"); e.name = "AbortError"; throw e; }
    return { text: "late" };
  } };
  const r = await A.authorChapters(srcs, provider, { signal: ac.signal, concurrency: 1 });
  assert.deepEqual(r, { chapters: [], cancelled: true });
  assert.equal(calls, 1);
  const pre = new AbortController(); pre.abort();
  assert.equal((await A.authorChapters(srcs, null, { signal: pre.signal })).cancelled, true);
});

test("provider <script> output is escaped in exported HTML", () => {
  const book = { title: "T", mapId: "m", pages: [{ pageNumber: 1, topicId: "a", heading: "A", depth: 0, text: "<script>alert(1)</script>", image: null, chapter: "C" }] };
  const html = exportEbookHtml(book, { toc: true });
  assert.ok(!html.includes("<script>alert(1)"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("nested toc groups pages under chapters by depth and escapes labels", () => {
  const book = { title: "T", mapId: "m", pages: [
    { pageNumber: 1, topicId: "r", heading: "Root <i>", depth: 0, text: "", image: null, chapter: "One & two" },
    { pageNumber: 2, topicId: "a", heading: "Child", depth: 1, text: "", image: null, chapter: "One & two" },
    { pageNumber: 3, topicId: "x", heading: "Other", depth: 0, text: "", image: null, chapter: "Three" },
  ] };
  const toc = renderEbookToc(book, "Contents");
  assert.equal(toc, '<nav class="vam-toc" aria-label="Contents"><h2>Contents</h2><ol><li><a href="#p1">One &amp; two</a><ol><li><a href="#p1">Root &lt;i&gt;</a><ol><li><a href="#p2">Child</a></li></ol></li></ol></li><li><a href="#p3">Three</a><ol><li><a href="#p3">Other</a></li></ol></li></ol></nav>');
  assert.ok(!exportEbookHtml(book).includes("vam-toc"));
});

function fixtureDeps(provider, opts = {}) {
  const original = readFileSync(new URL("./fixtures/legacy-aim.md", import.meta.url), "utf8");
  const doc = readLegacyMap(original);
  const files = new Map();
  const notices = [];
  let session;
  const deps = {
    doc: () => doc, mapPath: () => "Maps/AIM.md", notify: m => notices.push(m), provider: () => provider,
    exists: p => files.has(p), create: async (p, c) => { if (files.has(p)) throw new Error("exists"); files.set(p, c); },
    openReview: s => { session = s; },
    readNote: async p => opts.notes?.[p] ?? null,
    ...opts.deps,
  };
  return { original, doc, files, notices, deps, get session() { return session; } };
}

test("full reviewed flow with chapters writes one ebook and leaves Map.md bytes and unknown fields untouched", async () => {
  const env = fixtureDeps(null);
  const before = JSON.stringify(env.doc.map);
  const s = C.startBookReview(env.deps);
  await s.start();
  assert.equal(s.view().status, "editing");
  const out = await s.handle({ type: "confirm" });
  assert.equal(out.kind, "confirmed");
  assert.equal(out.result.ok, true, JSON.stringify(out.result));
  assert.equal(env.files.size, 1);
  const [[path, html]] = [...env.files];
  assert.match(path, /^Maps\/AIM ebook.*\.html$/);
  assert.ok(html.includes('class="vam-toc"'));
  assert.equal(JSON.stringify(env.doc.map), before);
  assert.equal(readFileSync(new URL("./fixtures/legacy-aim.md", import.meta.url), "utf8"), env.original);
});

test("abandon during chapter authoring exports nothing", async () => {
  let calls = 0;
  const provider = { id: "p", complete(req) {
    calls++;
    if (calls === 1) return Promise.reject(new Error("no outline"));
    return new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
  } };
  const env = fixtureDeps(provider);
  const s = C.startBookReview(env.deps);
  await s.start();
  assert.equal(s.view().status, "editing");
  const pending = s.handle({ type: "confirm" });
  await tick(5);
  assert.equal(s.view().status, "exporting");
  s.close();
  const out = await pending;
  assert.equal(out.result?.ok ?? false, false);
  assert.equal(env.files.size, 0);
  assert.equal(s.view().status, "abandoned");
});

test("chapterSources follows outline order, dedupes, and tolerates readNote failures", async () => {
  const doc = { original: "", map: { nodes: [{ id: "a", path: "A.md" }, { id: "b", path: "B.md" }] } };
  const map = { id: "m", title: "M", topics: [{ id: "a", title: "A", parentId: null }, { id: "b", title: "B", parentId: null }] };
  const outline = { title: "T", chapters: [{ title: "1", topicIds: ["b", "zz"] }, { title: "2", topicIds: ["a", "b"] }] };
  const r = await C.chapterSources(doc, map, outline, async p => { if (p === "A.md") throw new Error("x"); return "note B"; });
  assert.deepEqual(r, [{ topicId: "b", title: "B", noteText: "note B" }, { topicId: "a", title: "A", noteText: null }]);
});
