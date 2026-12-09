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
const sample = () => [
  { type: "add-topic", id: "r", title: "Root", parentId: null },
  { type: "add-topic", id: "a", title: "A <b>", parentId: "r" },
  { type: "add-topic", id: "b", title: "B", parentId: "r" },
  { type: "add-topic", id: "a1", title: "A1", parentId: "a" },
].reduce(applyCommand, createMap("m", "My & Map"));

const { buildPictureBook, renderPictureBookMarkdown } = load("../src/features/writing/picture-book.ts");
test("builds depth-first pages with images and text", () => {
  const book = buildPictureBook(sample(), [{ topicId: "a1", path: "p/a1.png", alt: "pic" }], { text: { a: "Once upon a time" } });
  assert.deepEqual(book.pages.map(p => p.topicId), ["r", "a", "a1", "b"]);
  assert.deepEqual(book.pages.map(p => p.pageNumber), [1, 2, 3, 4]);
  assert.equal(book.pages[2].image.path, "p/a1.png");
  assert.equal(book.pages[1].text, "Once upon a time");
});
test("supports subtree root, page limit, and validation", () => {
  const map = sample();
  const book = buildPictureBook(map, [], { rootId: "a", maxPages: 1 });
  assert.equal(book.title, "A <b>");
  assert.deepEqual(book.pages.map(p => p.topicId), ["a"]);
  assert.throws(() => buildPictureBook(map, [], { rootId: "nope" }), /Missing topic/);
  assert.throws(() => buildPictureBook(map, [], { maxPages: 0 }), /maxPages/);
});
test("renders Obsidian markdown with embeds and escaped headings", () => {
  const md = renderPictureBookMarkdown(buildPictureBook(sample(), [{ topicId: "r", path: "cover.png", alt: "Cover" }]));
  assert.match(md, /^# My & Map\n/);
  assert.match(md, /## 1\. Root\n\n!\[\[cover\.png\|Cover\]\]/);
  assert.match(md, /## 2\. A \\<b\\>/);
  assert.equal(md.split("\n---\n").length, 5);
});
