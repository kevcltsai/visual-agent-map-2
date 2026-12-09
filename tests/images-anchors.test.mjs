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

const img = load("../src/features/images/image-anchors.ts");
test("normalizes safe vault paths and rejects unsafe ones", () => {
  assert.equal(img.normalizeImagePath(" ./assets\\cat.PNG "), "assets/cat.PNG");
  for (const bad of ["", "../x.png", "a/../../x.png", "/etc/x.png", "C:/x.png", "https://e.com/x.png", "javascript:x.png", "note.md", "noext"]) {
    assert.throws(() => img.normalizeImagePath(bad), /Invalid image path/, bad);
  }
});
test("parse/serialize round-trips and preserves unknown legacy fields", () => {
  const raw = [{ topicId: "a", path: "img/a.png", alt: "x", legacyScale: 0.5, pos: { x: 1 } }, { topicId: "b", path: "b.jpg" }];
  const parsed = img.parseImageAnchors(raw);
  assert.equal(parsed[1].alt, "");
  assert.deepEqual(img.serializeImageAnchors(parsed), [raw[0], { topicId: "b", path: "b.jpg", alt: "" }]);
  assert.deepEqual(img.parseImageAnchors(undefined), []);
  assert.throws(() => img.parseImageAnchors({}), /expected an array/);
  assert.throws(() => img.parseImageAnchors([{ topicId: "a", path: "../x.png" }]), /parent traversal/);
  assert.throws(() => img.parseImageAnchors([{ path: "x.png" }]), /missing topicId/);
});
test("attach replaces duplicates, requires topic, and detach is immutable", () => {
  const map = sample();
  const one = img.attachImage(map, [], "a", "x.png", "first");
  const two = img.attachImage(map, one, "a", "./x.png", "second");
  assert.equal(two.length, 1); assert.equal(two[0].alt, "second"); assert.equal(one[0].alt, "first");
  assert.throws(() => img.attachImage(map, [], "zzz", "x.png"), /Missing topic/);
  assert.deepEqual(img.detachImage(two, "a", "x.png"), []);
  assert.equal(two.length, 1);
});
test("pruning after topic removal only drops references and reports orphan paths", () => {
  const map = sample();
  let anchors = img.attachImage(map, [], "a1", "child.png");
  anchors = img.attachImage(map, anchors, "a", "shared.png");
  anchors = img.attachImage(map, anchors, "b", "shared.png");
  const after = applyCommand(map, { type: "remove-topic", id: "a" });
  const { anchors: kept, orphanedPaths } = img.pruneAnchors(after, anchors);
  assert.deepEqual(kept.map(a => a.topicId), ["b"]);
  assert.deepEqual(orphanedPaths, ["child.png"]);
});
