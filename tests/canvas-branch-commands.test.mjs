import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, Date, RegExp, Set, Map, JSON, Promise });
  return module.exports;
}
const B = load("src/features/canvas/branch-commands.ts");
const V = load("src/features/canvas/view-controller.ts");
const L = load("src/adapters/legacy-map.ts");
const n = (id, parentId = null) => ({ id, path: `Notes/${id}.md`, parentId, x: 0, y: 0, collapsed: false });
const nodes = [n("r"), n("a", "r"), n("a1", "a"), n("b", "r"), n("s")];
const text = "# Map\n\n```agent-map\n" + JSON.stringify({ version: 1, id: "m", title: "T", nodes, viewport: { x: 0, y: 0, zoom: 1 } }, null, 2) + "\n```\n";
const sel = (...ids) => ({ ids: new Set(ids), anchor: ids.at(-1) ?? null });

function harness({ active = true, selection = sel() } = {}) {
  // Fake vault: note files + Map.md + backups. Commands may only reach it through the controller.
  const vault = new Map(nodes.map(x => [x.path, "# " + x.id]));
  vault.set("Maps/Map.md", text);
  const h = { vault, writes: 0, notices: [], focus: undefined, fits: 0, creates: 0, commands: new Map(), selection };
  const controller = V.createViewController({
    read: async () => vault.get("Maps/Map.md"),
    process: async fn => { vault.set("Maps/Map.md", fn(vault.get("Maps/Map.md"))); h.writes++; },
    now: () => new Date(Date.UTC(2026, 11, 9)),
    backups: {
      exists: p => vault.has(p),
      create: async (p, t) => { if (vault.has(p)) throw new Error("exists"); vault.set(p, t); },
      read: async p => vault.get(p),
    },
    notify: m => h.notices.push(m),
  });
  controller.open("Maps/Map.md", text);
  h.controller = controller;
  const access = {
    doc: () => (active ? L.readLegacyMap(vault.get("Maps/Map.md")) : null),
    mapPath: () => (active ? "Maps/Map.md" : null),
    controller: () => (active ? controller : null),
    notify: m => h.notices.push(m),
  };
  const host = { app: {}, addCommand: c => h.commands.set(c.id, c) };
  B.registerBranchCommands(host, access, () => h.selection, {
    fit: () => h.fits++, createTopic: () => h.creates++, setFocus: ids => { h.focus = ids; },
  });
  h.run = async id => { h.commands.get(id).callback(); await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0)); };
  h.mapNodes = () => L.readLegacyMap(vault.get("Maps/Map.md")).map.nodes.map(x => x.id);
  return h;
}

test("MAP-07 registers all palette commands with localized names", () => {
  const h = harness();
  assert.deepEqual([...h.commands.keys()].sort(), [...B.BRANCH_COMMAND_IDS].sort());
  for (const c of h.commands.values()) assert.ok(c.name && c.name !== c.id);
  for (const locale of ["zh-TW", "zh-CN"]) assert.deepEqual(Object.keys(B.BRANCH_MESSAGES[locale]).sort(), Object.keys(B.BRANCH_MESSAGES.en).sort());
});

test("MAP-06 commands are inert without an active map controller", async () => {
  const h = harness({ active: false, selection: sel("a") });
  for (const id of B.BRANCH_COMMAND_IDS) await h.run(id);
  assert.equal(h.writes, 0);
  assert.equal(h.fits + h.creates, 0);
  assert.equal(h.focus, undefined);
  assert.equal(h.vault.get("Maps/Map.md"), text);
});

test("MAP-06 remove-selection is one write and one undo entry; note files are kept", async () => {
  const h = harness({ selection: sel("a", "s") });
  await h.run("remove-selection");
  assert.equal(h.writes, 1);
  assert.deepEqual(h.mapNodes(), ["r", "b"]);
  for (const x of nodes) assert.equal(h.vault.get(x.path), "# " + x.id, "note file kept: " + x.path);
  assert.equal(await h.controller.undo(), true);
  assert.equal(h.controller.canUndo(), false, "the bulk remove was a single undo entry");
  assert.deepEqual(h.mapNodes(), nodes.map(x => x.id));
});

test("MAP-06 reparent-selection moves branches to top level in one undoable write", async () => {
  const h = harness({ selection: sel("a", "b") });
  await h.run("reparent-selection");
  assert.equal(h.writes, 1);
  const doc = L.readLegacyMap(h.vault.get("Maps/Map.md")).map.nodes;
  assert.equal(doc.find(x => x.id === "a").parentId, null);
  assert.equal(doc.find(x => x.id === "a1").parentId, "a");
  assert.equal(await h.controller.undo(), true);
  assert.equal(h.controller.canUndo(), false);
});

test("MAP-06 empty selection notifies and writes nothing", async () => {
  const h = harness();
  await h.run("remove-selection");
  await h.run("reparent-selection");
  await h.run("focus-branch");
  assert.equal(h.writes, 0);
  assert.equal(h.notices.length, 3);
  assert.equal(h.vault.get("Maps/Map.md"), text);
});

test("MAP-06 focus-branch / clear-focus / fit / create are view-only", async () => {
  const h = harness({ selection: sel("a") });
  await h.run("focus-branch");
  assert.deepEqual([...h.focus].sort(), ["a", "a1", "r"]);
  await h.run("clear-focus");
  assert.equal(h.focus, null);
  await h.run("fit-map");
  await h.run("create-topic-note");
  assert.equal(h.fits, 1);
  assert.equal(h.creates, 1);
  assert.equal(h.writes, 0);
});
