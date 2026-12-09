import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports });
  return module.exports;
}
const A = load("src/adapters/legacy-anchors.ts");
const M = load("src/adapters/legacy-map.ts");
const fixture = name => readFileSync(new URL(`./fixtures/${name}.md`, import.meta.url), "utf8");
const BLOCK = /^```agent-map[ \t]*\r?\n[\s\S]*?^```[ \t]*\r?$/m;
const outside = text => { const m = text.match(BLOCK); return [text.slice(0, m.index), text.slice(m.index + m[0].length)]; };
const strip = map => { const { [A.IMAGE_ANCHORS_KEY]: _, ...rest } = map; return JSON.parse(JSON.stringify(rest)); };

for (const name of ["sharing", "taiwan-travel", "legacy-aim"]) {
  test(`anchor round-trip preserves ${name} outside the anchor key`, () => {
    const original = fixture(name);
    const doc = M.readLegacyMap(original);
    const topicId = doc.map.nodes[0].id;
    const withA = A.withImageAnchors(original, [{ topicId, path: "img/a.png", alt: "A", extra: { legacyCaption: "keep" } }]);
    assert.deepEqual(outside(withA), outside(original));
    const reread = M.readLegacyMap(withA);
    assert.deepEqual(strip(reread.map), strip(JSON.parse(JSON.stringify(M.readLegacyMap(original).map))));
    const anchors = A.readImageAnchors(reread);
    assert.equal(anchors.length, 1);
    assert.equal(anchors[0].extra.legacyCaption, "keep");
    const cleared = A.withImageAnchors(withA, []);
    assert.equal(A.IMAGE_ANCHORS_KEY in M.readLegacyMap(cleared).map, false);
    assert.deepEqual(outside(cleared), outside(original));
  });
}

test("anchors reject unknown topics and unsafe paths", () => {
  const original = fixture("sharing");
  assert.throws(() => A.withImageAnchors(original, [{ topicId: "nope", path: "a.png", alt: "" }]), /Missing topic/);
  assert.throws(() => A.withImageAnchors(original, [{ topicId: "root", path: "../a.png", alt: "" }]), /traversal/);
  assert.equal(A.readImageAnchors(M.readLegacyMap(original)).length, 0);
});
