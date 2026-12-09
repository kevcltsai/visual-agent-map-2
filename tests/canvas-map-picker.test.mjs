// MAP-01 picker + MAP-06 search command wiring (pure controllers, stub host/vault).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const out = buildSync({ entryPoints: [new URL(entry, import.meta.url).pathname], bundle: true, format: "cjs", platform: "neutral", write: false });
  const module = { exports: {} };
  vm.runInNewContext(out.outputFiles[0].text, { module, exports: module.exports, Error, Promise, Set, Map, JSON, Object, String, RegExp });
  return module.exports;
}
const P = load("../src/features/canvas/map-picker.ts");
const fx = name => readFileSync(new URL(`./fixtures/${name}.md`, import.meta.url), "utf8");
const markerless = fx("legacy-aim").replace(/visual-agent-map:[ \t]*true/, "other: 1");

function vault(files) {
  const writes = [];
  const log = [];
  return {
    writes, log,
    listMarkdown: async () => files.map(f => ({ ...f })),
    open: async p => { log.push("open:" + p); },
    // Any vault-mutation hooks are recorded; the picker must never reach them.
    create: async p => writes.push("create:" + p), modify: async p => writes.push("modify:" + p), process: async p => writes.push("process:" + p),
  };
}
function host() { const commands = []; return { commands, app: {}, addCommand: c => commands.push(c) }; }
const tick = () => new Promise(r => setTimeout(r, 0));

test("picker lists only marked legacy maps, ranks them, opens the chosen path, never writes", async () => {
  const v = vault([
    { path: "Trips/Taiwan.md", text: fx("taiwan-travel") },
    { path: "AIM.md", text: fx("legacy-aim") },
    { path: "Notes/plain.md", text: "# just a note\n" },
    { path: "Notes/lookalike.md", text: markerless },
    { path: "AIM.vam-backup-2026-12-09T10-00-00-000Z.md", text: fx("legacy-aim") },
  ]);
  const notices = [];
  const s = await P.loadMapPicker({ ...v, notify: m => notices.push(m) });
  assert.ok(s);
  const paths = s.maps.map(m => m.path);
  assert.ok(paths.includes("Trips/Taiwan.md") && paths.includes("AIM.md"));
  assert.equal(paths.length, 2, "backups excluded");
  assert.ok(!paths.includes("Notes/plain.md") && !paths.includes("Notes/lookalike.md"), "non-legacy never offered");
  assert.equal(s.suggest("taiwan")[0].path, "Trips/Taiwan.md");
  assert.equal(await s.choose(s.suggest("taiwan")[0]), true);
  assert.equal(await s.choose({ path: "Notes/lookalike.md", title: "x", legacy: true }), false, "unlisted path refused");
  assert.deepEqual(v.log, ["open:Trips/Taiwan.md"]);
  assert.deepEqual(v.writes, []);
  assert.deepEqual(notices, []);
});

test("empty vault / listing failure / open failure notify and present nothing", async () => {
  const notices = [];
  assert.equal(await P.loadMapPicker({ ...vault([{ path: "a.md", text: "hi" }]), notify: m => notices.push(m) }), null);
  assert.equal(await P.loadMapPicker({ listMarkdown: async () => { throw new Error("io"); }, open: async () => {}, notify: m => notices.push(m) }), null);
  const s = await P.loadMapPicker({ ...vault([{ path: "AIM.md", text: fx("legacy-aim") }]), open: async () => { throw new Error("gone"); }, notify: m => notices.push(m) });
  assert.equal(await s.choose(s.maps[0]), false);
  assert.deepEqual(notices, ["No VAM maps found in this vault", "Could not list maps: io", "Could not open AIM.md: gone"]);
});

test("registerMapPicker registers pick-map without side effects; callback presents the session", async () => {
  const h = host(); const v = vault([{ path: "AIM.md", text: fx("legacy-aim") }]);
  let presented = null; let listed = 0;
  P.registerMapPicker(h, { ...v, listMarkdown: async () => { listed++; return v.listMarkdown(); }, notify: () => {}, present: s => { presented = s; } });
  assert.equal(h.commands.length, 1);
  assert.equal(h.commands[0].id, "pick-map");
  assert.equal(listed, 0, "nothing read at registration");
  h.commands[0].callback(); await tick();
  assert.equal(presented.maps[0].path, "AIM.md");
  assert.deepEqual(v.writes, []);
});

const node = (id, path, parentId = null) => ({ id, path, parentId, x: 0, y: 0, collapsed: false, extra: {} });
const doc = { original: "x", map: { version: 1, id: "m", title: "T", viewport: { x: 0, y: 0, zoom: 1 }, nodes: [node("a", "Cat.md"), node("b", "Dog.md")] } };
function access(d, focusOk = true) {
  const notices = [], focused = [];
  return { notices, focused, doc: () => d, mapPath: () => (d ? "M.md" : null), controller: () => null, notify: m => notices.push(m), focus: id => { focused.push(id); return focusOk; } };
}

test("search-map with no open map shows a notice and does nothing", () => {
  const h = host(); const a = access(null); let presented = 0;
  P.registerMapSearch(h, { ...a, present: () => presented++ });
  assert.equal(h.commands[0].id, "search-map");
  h.commands[0].callback();
  assert.equal(presented, 0);
  assert.deepEqual(a.focused, []);
  assert.deepEqual(a.notices, ["Open a map first to search it"]);
});

test("search-map finds and focuses nodes; stale or unfocusable hits are reported", () => {
  let current = doc; const a = access(doc, true);
  const s = P.createMapSearch({ ...a, doc: () => current });
  const hits = s.search("dog");
  assert.equal(hits[0].id, "b");
  assert.equal(s.choose(hits[0]), true);
  assert.deepEqual(a.focused, ["b"]);
  current = { ...doc, map: { ...doc.map, nodes: [doc.map.nodes[0]] } };
  assert.equal(s.choose(hits[0]), false, "node removed since query");
  assert.deepEqual(a.focused, ["b"]);
  const b = access(doc, false);
  assert.equal(P.createMapSearch(b).choose({ id: "a", label: "Cat", score: 1 }), false);
  assert.deepEqual(b.notices, ["Topic Cat is not visible in the map"]);
});

test("picker/search/modal sources never write the vault or import Obsidian in pure code", () => {
  const src = f => readFileSync(new URL(`../src/features/canvas/${f}`, import.meta.url), "utf8");
  for (const f of ["map-picker.ts", "map-modals.ts", "command-host.ts"]) {
    assert.doesNotMatch(src(f), /\.(modify|process|delete|trash|create|rename)\s*\(/, f);
  }
  assert.doesNotMatch(src("map-picker.ts"), /from\s+"obsidian"/);
});
