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
const C = load("../src/features/writing/book-command.ts");
const map = [
  { type: "add-topic", id: "r", title: "Root", parentId: null },
  { type: "add-topic", id: "a", title: "A", parentId: "r" },
].reduce(applyCommand, createMap("m", "My Map"));
const outlineJson = chapters => JSON.stringify({ title: "Book", chapters });

test("BOOK-05 gate: blocker (outline references a missing topic) prevents export; no file is created", async () => {
  const writes = [];
  const flow = F.createBookFlow({
    map, provider: new FakeProvider(() => outlineJson([{ title: "One", topicIds: ["r"] }])),
    exportBook: async html => { writes.push(html); return "x.html"; },
    validate: (outline, chapters) => C.bookBlockerMessage(map, { ...outline, chapters: [...outline.chapters, { title: "Ghost", topicIds: ["zzz"] }] }, chapters, C.defaultTranslate),
  });
  await flow.start();
  const r = await flow.confirm();
  assert.equal(r.ok, false);
  assert.match(r.error, /Fix the listed problems/);
  assert.match(r.error, /Chapter 2 references a missing topic/);
  assert.equal(writes.length, 0);
  assert.equal(flow.state().status, "editing", "review stays open so the user can fix the outline");
});

test("BOOK-05 gate: a valid outline without authored chapters exports once; hints never block", async () => {
  const writes = [];
  const flow = F.createBookFlow({
    map, provider: new FakeProvider(() => outlineJson([{ title: "One", topicIds: ["r"] }, { title: "one", topicIds: ["a"] }])),
    exportBook: async html => { writes.push(html); return "x.html"; },
    validate: (outline, chapters) => C.bookBlockerMessage(map, outline, chapters, C.defaultTranslate),
  });
  await flow.start();
  const r = await flow.confirm();
  assert.equal(r.ok, true);
  assert.equal(writes.length, 1);
});

test("BOOK-05 gate: empty authored chapter text blocks export", () => {
  const outline = { title: "Book", chapters: [{ title: "One", topicIds: ["r"] }] };
  const msg = C.bookBlockerMessage(map, outline, [{ topicId: "r", title: "Root", markdown: "  ", origin: "fallback" }], C.defaultTranslate);
  assert.match(msg, /Chapter 1 has no text/);
  assert.equal(C.bookBlockerMessage(map, outline, [{ topicId: "r", title: "Root", markdown: "Body", origin: "note" }], C.defaultTranslate), null);
});
