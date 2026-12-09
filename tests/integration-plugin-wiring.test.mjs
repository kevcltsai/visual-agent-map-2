import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const stubPath = fileURLToPath(new URL("./helpers/obsidian-stub.mjs", import.meta.url));

const out = (await build({
    stdin: { contents: 'export { default as Plugin } from "./src/main.ts"; export * as obs from "obsidian";', resolveDir: root, loader: "ts" },
    bundle: true, format: "cjs", write: false, platform: "neutral",
    plugins: [{ name: "obsidian-stub", setup(b) { b.onResolve({ filter: /^obsidian$/ }, () => ({ path: stubPath })); } }],
})).outputFiles[0].text;
function load(requireSpy) {
  const module = { exports: {} };
  vm.runInNewContext(out, { module, exports: module.exports, setTimeout, clearTimeout, AbortController, crypto, console, require: requireSpy });
  return module.exports;
}

function fakeApp() {
  return { workspace: { onLayoutReady() {}, getLeavesOfType: () => [] }, vault: { on() {} } };
}

test("onload registers view, commands and settings tab; settings keep unknown keys; no spawn before consent", async () => {
  const required = [];
  const M = load(id => { required.push(id); throw new Error("must not load " + id); });
  const raw = { provider: { kind: "codex", command: "codex", consent: false }, legacyKey: { keep: [1, 2] } };
  const plugin = new M.Plugin(fakeApp(), raw);
  await plugin.onload();
  const calls = M.obs.calls;
  assert.equal(calls.views.length, 1);
  assert.equal(calls.tabs.length, 1);
  const ids = calls.commands.map(c => c.id);
  for (const id of ["open-map", "create-map", "undo-map-edit", "redo-map-edit", "check-ai-provider"]) assert.ok(ids.includes(id), id);

  // Settings round trip through the tab host keeps unknown keys and re-sanitizes.
  const host = calls.tabs[0].host;
  assert.equal(host.settings().provider.kind, "codex");
  await host.save({ ...host.settings(), provider: { ...host.settings().provider, command: "rm -rf /;", consent: true } });
  const saved = calls.saved.at(-1);
  assert.equal(JSON.stringify(saved.legacyKey), JSON.stringify({ keep: [1, 2] }));
  assert.notEqual(saved.provider.command, "rm -rf /;");

  // Health with consent off never spawns.
  await host.save({ ...host.settings(), provider: { ...host.settings().provider, consent: false } });
  const h = await host.registry.health();
  assert.equal(h.ok, false);
  assert.equal(required.length, 0);
  plugin.onunload();
});

test("onunload kills running CLI children; spawn is argv-only", async () => {
  const spawned = [];
  let killed = 0;
  const cp = { spawn(cmd, args, opts) {
    spawned.push({ cmd, args, opts });
    const handlers = {};
    return { stdout: { on() {} }, stderr: { on() {} }, stdin: { write() {}, end() {} },
      on(ev, fn) { handlers[ev] = fn; }, kill() { killed++; handlers.close?.(null); } };
  } };
  const M = load(id => { assert.equal(id, "child_process"); return cp; });
  const plugin = new M.Plugin(fakeApp(), { provider: { kind: "claude", command: "claude", consent: true } });
  await plugin.onload();
  const host = M.obs.calls.tabs.at(-1).host;
  const pending = host.registry.health();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].opts.shell, false);
  assert.equal(host.registry.active, 1);
  plugin.onunload();
  assert.ok(killed >= 1);
  const r = await pending;
  assert.equal(r.ok, false);
});

test("wave commands are registered and inert with no open map: zero vault writes, zero spawns, no modal", async () => {
  const required = [];
  const M = load(id => { required.push(id); throw new Error("must not load " + id); });
  const writes = [];
  const vault = {
    on() {},
    getMarkdownFiles: () => [], getFiles: () => [], getAbstractFileByPath: () => null,
    cachedRead: async () => "", read: async () => "",
    create: async p => { writes.push(["create", p]); }, modify: async p => { writes.push(["modify", p]); },
    process: async p => { writes.push(["process", p]); }, delete: async p => { writes.push(["delete", p]); },
    trash: async p => { writes.push(["trash", p]); },
  };
  const app = { workspace: { onLayoutReady() {}, getLeavesOfType: () => [] }, vault };
  const plugin = new M.Plugin(app, { provider: { kind: "claude", command: "claude", consent: false } });
  const before = M.obs.calls.commands.length;
  await plugin.onload();
  const mine = M.obs.calls.commands.slice(before);
  const ids = mine.map(c => c.id);
  for (const id of ["pick-map", "search-map", "expand-topic", "export-ebook-reviewed", "restore-backup", "open-map", "fit-map", "create-topic-note", "edit-map-with-instruction", "research-branch", "focus-branch", "clear-focus", "reparent-selection", "remove-selection", "build-issue-tree", "workspace-report"]) assert.ok(ids.includes(id), id);
  assert.equal(new Set(ids).size, ids.length, "duplicate command id");
  const modalsBefore = (M.obs.calls.modals ?? []).length;
  const noticesBefore = M.obs.calls.notices.length;
  for (const id of ["pick-map", "search-map", "expand-topic", "export-ebook-reviewed", "restore-backup", "edit-map-with-instruction", "research-branch", "focus-branch", "clear-focus", "reparent-selection", "remove-selection", "build-issue-tree", "workspace-report"]) mine.find(c => c.id === id).callback();
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(writes, []);
  assert.equal(required.length, 0);
  assert.equal((M.obs.calls.modals ?? []).length, modalsBefore);
  assert.ok(M.obs.calls.notices.length >= noticesBefore + 9, "each command explains why it did nothing");
  plugin.onunload();
});

test("wave modules never call destructive vault APIs directly (Map.md writes go through ViewController)", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const f of ["src/features/canvas/map-chat.ts", "src/features/canvas/chat-plan.ts", "src/features/research/research-command.ts",
    "src/features/research/research-notes.ts", "src/features/writing/chapter-author.ts", "src/application/backup-retention.ts", "src/ui/lane-modals.ts",
    "src/features/canvas/selection.ts", "src/features/canvas/branch-commands.ts", "src/features/research/issue-tree.ts",
    "src/features/research/issue-tree-command.ts", "src/application/workspace-report.ts", "src/features/writing/book-validation.ts"]) {
    const src = await readFile(new URL("../" + f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /\b(vault|adapter|fileManager)\??\.(modify|process|delete|trash|rename|renameFile|trashFile)\b/, f);
  }
});
