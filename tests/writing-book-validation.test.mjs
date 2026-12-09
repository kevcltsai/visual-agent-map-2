import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
function load(rel) {
  const out = buildSync({ entryPoints: [new URL(rel, import.meta.url).pathname], bundle: true, format: "cjs", write: false, platform: "neutral" });
  const module = { exports: {} };
  new Function("module", "exports", out.outputFiles[0].text)(module, module.exports);
  return module.exports;
}
const { validateBook, hasBlockers } = load("../src/features/writing/book-validation.ts");
const { messages } = load("../src/features/writing/messages.ts");
const ch = (topicId, markdown) => ({ topicId, title: topicId, markdown, origin: "note" });

test("BOOK-05 validation: a well-formed book has no issues", () => {
  const outline = { title: "T", chapters: [{ title: "One", topicIds: ["a"] }, { title: "Two", topicIds: ["b"] }] };
  assert.deepEqual(validateBook(outline, [ch("a", "x"), ch("b", "y")], { knownTopicIds: new Set(["a", "b"]) }), []);
});

test("BOOK-05 validation: empty outline is a blocker", () => {
  for (const o of [{ title: "T", chapters: [] }, { title: "T", chapters: [{ title: "C", topicIds: [] }] }]) {
    const issues = validateBook(o, []);
    assert.deepEqual(issues, [{ level: "blocker", code: "empty-outline" }]);
    assert.equal(hasBlockers(issues), true);
  }
});

test("BOOK-05 validation: missing note, empty chapter, duplicate title, too long", () => {
  const outline = { title: "T", chapters: [
    { title: "Same", topicIds: ["a"] }, { title: "same ", topicIds: ["gone"] }, { title: "Blank", topicIds: ["b"] }, { title: "None", topicIds: [] },
  ] };
  const issues = validateBook(outline, [ch("a", "x".repeat(50)), ch("b", "  ")], { knownTopicIds: new Set(["a", "b"]), maxChars: 10 });
  const codes = issues.map(i => `${i.level}:${i.code}:${i.chapter ?? ""}`);
  assert.ok(codes.includes("hint:duplicate-title:1"));
  assert.ok(codes.includes("blocker:missing-note:1"));
  assert.ok(codes.includes("blocker:empty-chapter:2"));
  assert.ok(codes.includes("blocker:empty-chapter:3"));
  assert.ok(codes.includes("hint:too-long:"));
  assert.equal(hasBlockers(issues), true);
});

test("BOOK-05 validation: hints alone do not block", () => {
  const outline = { title: "T", chapters: [{ title: "A", topicIds: ["a"] }, { title: "A", topicIds: ["b"] }] };
  const issues = validateBook(outline, [ch("a", "x"), ch("b", "y")]);
  assert.equal(issues.length, 1);
  assert.equal(hasBlockers(issues), false);
});

test("BOOK-05 messages: issue and rerun strings exist in en, zh-TW, zh-CN with same placeholders", () => {
  const keys = ["empty-outline", "missing-note", "empty-chapter", "duplicate-title", "too-long", "blocked"].map(k => `writing.issue.${k}`)
    .concat(["writing.rerun.button", "writing.rerun.failed", "writing.cover.label"]);
  for (const k of keys) {
    const ph = s => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const loc of ["en", "zh-TW", "zh-CN"]) assert.ok(messages[loc][k], `${loc} ${k}`);
    assert.equal(ph(messages["zh-TW"][k]), ph(messages.en[k]));
    assert.equal(ph(messages["zh-CN"][k]), ph(messages.en[k]));
  }
});
