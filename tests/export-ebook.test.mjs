import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
function load(rel) {
  const out = buildSync({ entryPoints: [new URL(rel, import.meta.url).pathname], bundle: true, format: "cjs", write: false, platform: "neutral" });
  const module = { exports: {} };
  new Function("module", "exports", out.outputFiles[0].text)(module, module.exports);
  return module.exports;
}
const { exportEbookHtml } = load("../src/features/export/ebook-export.ts");
const book = {
  title: "Tale <script>alert(1)</script>", mapId: "m\"1",
  pages: [
    { pageNumber: 1, topicId: "a", heading: "<img src=x onerror=alert(1)>", depth: 0, text: "Line1\nLine2\n\nPara <b>2</b>", image: { topicId: "a", path: "a.png", alt: "\"q\"" }, chapter: "Ch & 1" },
    { pageNumber: 2, topicId: "b", heading: "B", depth: 1, text: "", image: { topicId: "b", path: "b.png", alt: "" }, chapter: "Ch & 1" },
    { pageNumber: 3, topicId: "c", heading: "C", depth: 0, text: "", image: { topicId: "c", path: "c.png", alt: "" } },
  ],
};
const resolve = p => ({ "a.png": "data:image/png;base64,AAAA", "b.png": "https://evil.example/b.png", "c.png": "javascript:alert(1)" })[p];

test("escapes all book text and attributes", () => {
  const html = exportEbookHtml(book, { lang: "zh-TW\"", resolveImage: resolve });
  assert.ok(!html.includes("<script>alert"));
  assert.ok(!html.includes("<img src=x"));
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /<p>Line1<br>Line2<\/p><p>Para &lt;b&gt;2&lt;\/b&gt;<\/p>/);
  assert.match(html, /lang="zh-TW&quot;"/);
  assert.match(html, /data-map-id="m&quot;1"/);
  assert.match(html, /alt="&quot;q&quot;"/);
});

test("is offline: only data images embedded, no remote or script sources", () => {
  const html = exportEbookHtml(book, { resolveImage: resolve });
  assert.equal((html.match(/<img /g) ?? []).length, 1);
  assert.ok(html.includes('src="data:image/png;base64,AAAA"'));
  assert.ok(!/https?:\/\//.test(html));
  assert.ok(!/javascript:/.test(html));
  assert.ok(!/<script[^>]*\ssrc=/.test(html));
  assert.ok(!/fetch\(|XMLHttpRequest|<link /.test(html));
  assert.match(html, /default-src 'none'/);
  assert.equal((html.match(/<script>/g) ?? []).length, 1);
  // Without a resolver, images are omitted rather than referencing vault paths.
  assert.ok(!exportEbookHtml(book).includes("<img "));
});

test("has page sections, chapter headings once, prev/next and keyboard navigation", () => {
  const html = exportEbookHtml(book);
  assert.equal((html.match(/class="vam-page"/g) ?? []).length, 3);
  assert.equal((html.match(/class="vam-chapter"/g) ?? []).length, 1);
  assert.match(html, /Ch &amp; 1/);
  assert.match(html, /id="vam-prev"/);
  assert.match(html, /id="vam-next"/);
  assert.match(html, /ArrowRight/);
  assert.match(html, /ArrowLeft/);
});

test("page-turn script runs against a minimal DOM", () => {
  const html = exportEbookHtml(book);
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const mk = () => ({ hidden: false, disabled: false, textContent: "", attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, listeners: {}, addEventListener(t, f) { this.listeners[t] = f; } });
  const pages = [mk(), mk(), mk()], prev = mk(), next = mk(), pos = mk(), doc = mk();
  doc.querySelectorAll = () => pages;
  doc.getElementById = id => ({ "vam-prev": prev, "vam-next": next, "vam-pos": pos })[id];
  new Function("document", "location", "history", script)(doc, { hash: "#p2" }, { replaceState() {} });
  assert.equal(pos.textContent, "2 / 3");
  assert.deepEqual(pages.map(p => p.hidden), [true, false, true]);
  next.listeners.click();
  assert.equal(pos.textContent, "3 / 3");
  assert.equal(next.disabled, true);
  doc.listeners.keydown({ key: "Home", preventDefault() {} });
  assert.equal(pos.textContent, "1 / 3");
  assert.equal(prev.disabled, true);
  doc.listeners.keydown({ key: "ArrowRight", preventDefault() {} });
  assert.equal(pos.textContent, "2 / 3");
});

test("BOOK-05 cover title is escaped and optional", () => {
  const html = exportEbookHtml(book, { cover: { title: "<script>alert(2)</script>", subtitle: "a & b" } });
  assert.ok(!html.includes("<script>alert(2)"));
  assert.match(html, /class="vam-cover"><h1>&lt;script&gt;alert\(2\)&lt;\/script&gt;<\/h1><p class="vam-subtitle">a &amp; b<\/p>/);
  assert.ok(!exportEbookHtml(book).includes("vam-cover"));
  assert.equal((html.match(/<script>/g) ?? []).length, 1);
  assert.ok(!/https?:\/\//.test(html.replace(/https:\/\/evil[^"]*/g, "")));
});

function runScript(html, { hash = "", storage, withMain = true } = {}) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const key = /data-position-key="([^"]+)"/.exec(html)?.[1] ?? null;
  const mk = () => ({ hidden: false, disabled: false, textContent: "", attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, listeners: {}, addEventListener(t, f) { this.listeners[t] = f; } });
  const pages = [mk(), mk(), mk()], prev = mk(), next = mk(), pos = mk(), doc = mk();
  doc.querySelectorAll = () => pages;
  if (withMain) doc.querySelector = () => ({ getAttribute: k => (k === "data-position-key" ? key : null) });
  doc.getElementById = id => ({ "vam-prev": prev, "vam-next": next, "vam-pos": pos })[id];
  new Function("document", "location", "history", "localStorage", script)(doc, { hash }, { replaceState() {} }, storage);
  return { pos, next, key };
}

test("BOOK-05 reading position is remembered per book title", () => {
  const html = exportEbookHtml(book);
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const a = runScript(html, { storage });
  assert.match(a.key, /^vam-book-pos-[0-9a-f]{8}$/);
  assert.ok(!a.key.includes("Tale"));
  a.next.listeners.click();
  a.next.listeners.click();
  assert.equal(store.get(a.key), "2");
  assert.equal(runScript(html, { storage }).pos.textContent, "3 / 3");
  assert.equal(runScript(html, { storage, hash: "#p1" }).pos.textContent, "1 / 3", "explicit hash wins");
  const other = exportEbookHtml({ ...book, title: "Other" });
  assert.notEqual(/data-position-key="([^"]+)"/.exec(other)[1], a.key);
});

test("BOOK-05 reading position degrades when storage throws or is disabled", () => {
  const throwing = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  const r = runScript(exportEbookHtml(book), { storage: throwing });
  assert.equal(r.pos.textContent, "1 / 3");
  r.next.listeners.click();
  assert.equal(r.pos.textContent, "2 / 3");
  assert.equal(runScript(exportEbookHtml(book), { storage: undefined }).pos.textContent, "1 / 3");
  const off = exportEbookHtml(book, { rememberPosition: false });
  assert.ok(!/data-position-key="/.test(off));
  let wrote = false;
  const s = { getItem: () => "2", setItem: () => { wrote = true; } };
  const r2 = runScript(off, { storage: s });
  assert.equal(r2.pos.textContent, "1 / 3");
  r2.next.listeners.click();
  assert.equal(wrote, false);
});
