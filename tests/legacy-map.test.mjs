import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import vm from "node:vm";
const source = readFileSync(new URL("../src/adapters/legacy-map.ts", import.meta.url), "utf8");
const module = { exports: {} };
vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, { module, exports: module.exports });
const { readLegacyMap } = module.exports;
const fixture = name => readFileSync(new URL("./fixtures/" + name + ".md", import.meta.url), "utf8");
for (const [name, count] of [["sharing",4],["taiwan-travel",12],["legacy-aim",4]]) {
  test("read upstream fixture: " + name, () => {
    const original = fixture(name);
    const result = readLegacyMap(original);
    assert.equal(result.original, original);
    assert.equal(result.map.nodes.length, count);
  });
}
test("preserve AIM extension fields", () => {
  const { map } = readLegacyMap(fixture("legacy-aim"));
  assert.equal(map.aim.version, 1);
  assert.equal(map.nodes[3].aimConvergesFromNodeIds.length, 2);
});
test("reject invalid parent and duplicate id", () => {
  const original = fixture("sharing");
  assert.throws(() => readLegacyMap(original.replace('"parentId": "root"', '"parentId": "missing"')), /Missing parent/);
  assert.throws(() => readLegacyMap(original.replace('"id": "rich"', '"id": "root"')), /Duplicate node/);
});
test("reject cyclic and ambiguous documents", () => {
  const original = fixture("sharing");
  assert.throws(() => readLegacyMap(original.replace('"parentId": null', '"parentId": "rich"')), /Parent cycle/);
  assert.throws(() => readLegacyMap(original + "\n" + original), /exactly one/);
});

test("upstream map without viewport receives non-destructive in-memory default", () => {
  const original = fixture("taiwan-travel").replace(/,?\s*"viewport": \{[^}]+\},?/, ",");
  const result = readLegacyMap(original);
  assert.deepEqual(JSON.parse(JSON.stringify(result.map.viewport)), { x: 40, y: 40, zoom: 1 });
  assert.equal(result.original, original);
  assert.equal(original.includes('"viewport"'), false);
});
test("reject invalid viewport and malformed JSON", () => {
  const original = fixture("sharing");
  assert.throws(() => readLegacyMap(original.replace('"zoom": 1', '"zoom": -1')), /Invalid viewport/);
  assert.throws(() => readLegacyMap(original.replace('"version": 1', '"version": ???')), error => error?.name === "SyntaxError");
});
