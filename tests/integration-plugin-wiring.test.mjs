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
