import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/research/research.ts"; export * from "./src/features/agents/provider.ts"; export * from "./src/domain/map.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
});
const module = { exports: {} };
new Function("module", "exports", out.outputFiles[0].text)(module, module.exports);
const R = module.exports;

const base = () => {
  let m = R.createMap("m", "Trip");
  m = R.applyCommand(m, { type: "add-topic", id: "r", title: "Taiwan", parentId: null });
  m = R.applyCommand(m, { type: "add-topic", id: "f", title: "Food", parentId: "r" });
  return m;
};
const ids = () => { let i = 0; return () => `n${++i}`; };

test("parseTitles handles JSON, fenced JSON, bullets, dedupe and cap", () => {
  assert.deepEqual(R.parseTitles('["A"," b ","a",3]'), ["A", "b"]);
  assert.deepEqual(R.parseTitles('```json\n["X","Y"]\n```'), ["X", "Y"]);
  assert.deepEqual(R.parseTitles("- One\n2) Two\n\n* one"), ["One", "Two"]);
  assert.equal(R.parseTitles('["a","b","c"]', 2).length, 2);
});

test("expandTopic produces add commands, skips existing siblings, sends context, does not mutate map", async () => {
  const map = base();
  const p = new R.FakeProvider(() => '["food", "Transport", "Hotels"]');
  const cmds = await R.expandTopic(map, "r", p, { newId: ids(), count: 5, language: "zh-TW" });
  assert.deepEqual(cmds.map(c => c.title), ["Transport", "Hotels"]);
  assert.ok(cmds.every(c => c.type === "add-topic" && c.parentId === "r"));
  assert.match(p.calls[0].prompt, /Taiwan/);
  assert.match(p.calls[0].prompt, /do not repeat\): Food/);
  assert.match(p.calls[0].prompt, /zh-TW/);
  assert.equal(map.topics.length, 2);
  const applied = cmds.reduce(R.applyCommand, map);
  assert.equal(applied.topics.length, 4);
});

test("planChildren rejects duplicate generated ids and missing parent", () => {
  assert.throws(() => R.planChildren(base(), "r", ["A"], () => "f"), /duplicate/);
  assert.throws(() => R.planChildren(base(), "zzz", ["A"], ids()), /Missing topic/);
});

test("retry only on retryable provider errors", async () => {
  const flaky = new R.FakeProvider((_, i) => i < 2 ? new R.ProviderError("429", true) : '["A"]');
  const cmds = await R.expandTopic(base(), "f", flaky, { newId: ids(), retry: { sleep: async () => {} } });
  assert.equal(cmds.length, 1);
  assert.equal(flaky.calls.length, 3);
  const fatal = new R.FakeProvider(() => new R.ProviderError("bad key", false));
  await assert.rejects(R.expandTopic(base(), "f", fatal, { newId: ids(), retry: { sleep: async () => {} } }), /bad key/);
  assert.equal(fatal.calls.length, 1);
});

test("generateIssueTree expands breadth-first to depth with issue-tree prompt", async () => {
  const p = new R.FakeProvider(req => req.prompt.includes("Food > ") ? '["Sub"]' : '["Cost","Time"]');
  const cmds = await R.generateIssueTree(base(), "f", p, { newId: ids(), depth: 2, apply: R.applyCommand });
  const map = cmds.reduce(R.applyCommand, base());
  assert.match(p.calls[0].system, /issue tree/);
  assert.equal(p.calls.length, 3);
  assert.deepEqual(map.topics.filter(t => t.parentId === "f").map(t => t.title), ["Cost", "Time"]);
  assert.equal(map.topics.length, 2 + 2 + 2);
});

test("researchAll collects notes with safe sources and isolates failures", async () => {
  const p = new R.FakeProvider(req => {
    if (req.prompt.endsWith("Taiwan > Food")) return new Error("boom");
    return { text: '{"summary":"S","sources":[{"title":"T","url":"https://a.example/x"},{"url":"javascript:alert(1)"},{"url":"https://a.example/x"}]}', sources: [{ title: "P", url: "https://p.example/" }] };
  });
  const progress = [];
  const res = await R.researchAll(base(), p, { concurrency: 2, onProgress: d => progress.push(d), retry: { retries: 0 } });
  assert.equal(res.notes.length, 1);
  assert.equal(res.notes[0].topicId, "r");
  assert.deepEqual(res.notes[0].sources.map(s => s.url), ["https://p.example/", "https://a.example/x"]);
  assert.deepEqual(res.failures, [{ topicId: "f", error: "boom" }]);
  assert.deepEqual(progress.sort(), [1, 2]);
  assert.equal(res.cancelled, false);
});

test("researchAll stops on abort and plain-text output becomes summary", async () => {
  const ac = new AbortController();
  const p = new R.FakeProvider(() => { ac.abort(); return "plain text"; });
  const res = await R.researchAll(base(), p, { concurrency: 1, signal: ac.signal });
  assert.equal(p.calls.length, 1);
  assert.equal(res.cancelled, true);
  assert.equal(res.notes[0].summary, "plain text");
  assert.deepEqual(res.failures, []);
  await assert.rejects(R.researchAll(base(), p, { topicIds: ["nope"] }), /Missing topic/);
});
