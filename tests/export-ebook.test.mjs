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
