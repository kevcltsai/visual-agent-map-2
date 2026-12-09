import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import vm from "node:vm";
const source = readFileSync(new URL("../src/domain/map.ts", import.meta.url), "utf8");
const compiled = transformSync(source, { loader: "ts", format: "cjs" }).code;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports });
const { createMap, applyCommand } = module.exports;
test("create and rename topic without mutating prior snapshot", () => {
  const empty = createMap("m", "Map");
  const one = applyCommand(empty, { type: "add-topic", id: "a", title: "A", parentId: null });
  const two = applyCommand(one, { type: "rename-topic", id: "a", title: "B" });
  assert.equal(empty.topics.length, 0);
  assert.equal(one.topics[0].title, "A");
  assert.equal(two.topics[0].title, "B");
});
test("reject duplicate ids and missing parents", () => {
  const map = applyCommand(createMap("m", "Map"), { type: "add-topic", id: "a", title: "A", parentId: null });
  assert.throws(() => applyCommand(map, { type: "add-topic", id: "a", title: "Again", parentId: null }));
  assert.throws(() => applyCommand(map, { type: "add-topic", id: "b", title: "B", parentId: "missing" }));
});
test("removing a topic removes descendants", () => {
  let map = createMap("m", "Map");
  for (const [id, parentId] of [["a", null], ["b", "a"], ["c", "b"], ["d", null]]) map = applyCommand(map, { type: "add-topic", id, title: id, parentId });
  const result = applyCommand(map, { type: "remove-topic", id: "a" });
  assert.equal(result.topics.map(t => t.id).join(","), "d");
});
