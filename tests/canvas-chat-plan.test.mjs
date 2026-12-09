import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, Date, RegExp, Set, Map });
  return module.exports;
}
const P = load("src/features/canvas/chat-plan.ts");
const L = load("src/adapters/legacy-map.ts");
const aim = readFileSync(new URL("./fixtures/legacy-aim.md", import.meta.url), "utf8");
const doc = L.readLegacyMap(aim);
const root = doc.map.nodes.find(n => n.parentId === null);
const child = doc.map.nodes.find(n => n.parentId === root.id);
const reply = obj => JSON.stringify(obj);

test("buildChatPrompt lists ids, titles and the instruction", () => {
  const { system, prompt } = P.buildChatPrompt(doc, child.id, "add examples", "zh-TW");
  assert.match(system, /JSON/);
  assert.match(system, /zh-TW/);
  assert.ok(prompt.includes(child.id) && prompt.includes("Research one") && prompt.includes("add examples"));
  assert.match(prompt, /Focused topic id/);
});

test("malformed reply yields no edits", () => {
  for (const text of ["not json", "{\"summary\":1}", "{broken"]) {
    const plan = P.parseChatPlan(doc, text);
    assert.equal(plan.edits.length, 0);
    assert.equal(plan.rejected.length, 1);
  }
});

test("valid ops become LegacyEdits; unknown ids and unsupported ops are rejected", () => {
  const plan = P.parseChatPlan(doc, "Sure:\n```json\n" + reply({ summary: "s", edits: [
    { op: "add", title: "New / idea [[x]]", parentId: root.id },
    { op: "collapse", id: child.id, collapsed: true },
    { op: "reparent", id: child.id, parentId: "nope" },
    { op: "remove", id: "ghost" },
    { op: "delete-file", path: "x.md" },
    { op: "rename-map", title: "Renamed" },
  ] }) + "\n```");
  assert.equal(plan.summary, "s");
  assert.deepEqual([...plan.edits.map(e => e.type)], ["add-node", "collapse", "rename-map"]);
  const add = plan.edits[0];
  assert.equal(add.parentId, root.id);
  assert.ok(add.path.startsWith("Agent Workspace/AIM/Old AIM map/Notes/"));
  assert.ok(!/[\[\]]/.test(add.path) && !add.path.slice("Agent Workspace/AIM/Old AIM map/Notes/".length).includes("/"));
  assert.equal(plan.rejected.length, 3);
});

test("cycle reparent rejected via patch replay; maxEdits rejects the tail", () => {
  const cyc = P.parseChatPlan(doc, reply({ edits: [{ op: "reparent", id: root.id, parentId: child.id }] }));
  assert.equal(cyc.edits.length, 0);
  const many = Array.from({ length: 5 }, (_, i) => ({ op: "add", title: "T" + i, parentId: root.id }));
  const plan = P.parseChatPlan(doc, reply({ edits: many }), { maxEdits: 3 });
  assert.equal(plan.edits.length, 3);
  assert.equal(plan.rejected.filter(r => r.reason === "too many edits").length, 2);
  assert.equal(new Set(plan.edits.map(e => e.id)).size, 3);
});

test("duplicate titles get unique paths; ops on removed nodes are rejected", () => {
  const plan = P.parseChatPlan(doc, reply({ edits: [
    { op: "add", title: "Research one", parentId: root.id },
    { op: "remove", id: child.id },
    { op: "collapse", id: child.id, collapsed: true },
  ] }));
  assert.deepEqual([...plan.edits.map(e => e.type)], ["add-node", "remove-node"]);
  assert.match(plan.edits[0].path, /Research one 2\.md$/);
});
