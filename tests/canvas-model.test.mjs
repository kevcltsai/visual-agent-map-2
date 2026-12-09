import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import vm from "node:vm";
const source = readFileSync(new URL("../src/features/canvas/canvas-model.ts", import.meta.url), "utf8");
const compiled = transformSync(source, { loader: "ts", format: "cjs" }).code;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports, Math, Number, Map, Set });
const m = module.exports;
const node = (id, parentId = null, x = 0, y = 0, collapsed = false) => ({ id, path: id + ".md", parentId, x, y, collapsed });

test("zoomAt keeps anchor point fixed and clamps zoom", () => {
  const v = { x: 10, y: 20, zoom: 1 };
  const anchor = { x: 200, y: 100 };
  const before = m.screenToMap(v, anchor);
  const z = m.zoomAt(v, anchor, 2);
  assert.equal(z.zoom, 2);
  const after = m.screenToMap(z, anchor);
  assert.ok(Math.abs(before.x - after.x) < 1e-9 && Math.abs(before.y - after.y) < 1e-9);
  assert.equal(m.zoomAt(v, anchor, 100).zoom, m.MAX_ZOOM);
  assert.equal(m.zoomAt(v, anchor, 0.0001).zoom, m.MIN_ZOOM);
  assert.equal(m.zoomAt(v, anchor, NaN), v);
});

test("sanitizeViewport repairs invalid stored viewport", () => {
  assert.deepEqual({ ...m.sanitizeViewport({ x: NaN, y: 5, zoom: 99 }) }, { x: 0, y: 5, zoom: m.MAX_ZOOM });
  assert.deepEqual({ ...m.sanitizeViewport(undefined) }, { x: 0, y: 0, zoom: 1 });
});

test("pan ignores non-finite deltas", () => {
  const v = { x: 0, y: 0, zoom: 1 };
  assert.deepEqual({ ...m.pan(v, 5, -3) }, { x: 5, y: -3, zoom: 1 });
  assert.equal(m.pan(v, Infinity, 0), v);
});

test("collapsed nodes hide descendants but stay visible; orphans and cycles stay visible", () => {
  const nodes = [node("a", null, 0, 0, true), node("b", "a"), node("c", "b"), node("d"), node("o", "missing"), node("x", "y"), node("y", "x")];
  assert.deepEqual(m.visibleNodes(nodes).map(n => n.id), ["a", "d", "o", "x", "y"]);
  assert.equal(m.descendantCount(nodes, "a"), 2);
  assert.equal(m.descendantCount(nodes, "x"), 1);
});

test("drag below threshold is a click and produces no edit", () => {
  let d = m.beginDrag(node("a", null, 100, 50), { x: 10, y: 10 });
  d = m.updateDrag(d, { x: 12, y: 11 }, 1);
  assert.equal(m.finishDrag(d), null);
});

test("drag converts screen delta by zoom and yields one move edit", () => {
  let d = m.beginDrag(node("a", null, 100, 50), { x: 0, y: 0 });
  d = m.updateDrag(d, { x: 40, y: -20 }, 2);
  d = m.updateDrag(d, { x: 80, y: 20 }, 2);
  assert.deepEqual({ ...m.finishDrag(d) }, { type: "move", id: "a", x: 140, y: 60 });
  let back = m.updateDrag(d, { x: 0, y: 0 }, 2);
  assert.equal(m.finishDrag(back), null, "returning to origin is a no-op");
  let snapped = m.updateDrag(m.beginDrag(node("a"), { x: 0, y: 0 }), { x: 27, y: 12 }, 1, 20);
  assert.deepEqual({ ...snapped.current }, { x: 20, y: 20 });
});

test("keyboard nudge and new node placement", () => {
  assert.deepEqual({ ...m.nudge(node("a", null, 5, 5), "ArrowLeft") }, { type: "move", id: "a", x: -15, y: 5 });
  assert.equal(m.nudge(node("a"), "Enter"), null);
  const nodes = [node("a", null, 0, 0), node("b", "a", 320, 0), node("c", null, 600, 10)];
  assert.deepEqual({ ...m.placeNewNode([], null) }, { x: 0, y: 0 });
  assert.deepEqual({ ...m.placeNewNode(nodes, null) }, { x: 900, y: 0 });
  assert.deepEqual({ ...m.placeNewNode(nodes, "a") }, { x: 320, y: 90 });
  assert.deepEqual({ ...m.placeNewNode(nodes, "c") }, { x: 920, y: 10 });
});

test("edges only for existing parents and fit keeps all nodes on screen", () => {
  const nodes = [node("a", null, 0, 0), node("b", "a", 400, 200), node("o", "gone", 0, 300)];
  const edges = m.edgesFor(nodes);
  assert.equal(edges.length, 1);
  assert.match(edges[0].d, /^M 240 30 C /);
  const v = m.fitToNodes(nodes, 800, 600);
  for (const n of nodes) {
    const sx = n.x * v.zoom + v.x, sy = n.y * v.zoom + v.y;
    assert.ok(sx >= 0 && sy >= 0 && sx + m.CARD_WIDTH * v.zoom <= 800 && sy + m.CARD_HEIGHT * v.zoom <= 600);
  }
});
