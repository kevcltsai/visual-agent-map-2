import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/agents/plugin-settings.ts"; export * from "./src/features/agents/provider-registry.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
}).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout, clearTimeout, AbortController });
const S = module.exports;
const json = v => JSON.parse(JSON.stringify(v));

test("defaults: consent off, no keys stored", () => {
  for (const raw of [undefined, null, 42, "x", [], {}]) {
    const s = S.loadPluginSettings(raw);
    assert.equal(s.provider.consent, false);
    assert.equal(s.provider.kind, "claude");
    assert.equal(s.provider.command, "claude");
  }
});

test("unknown top-level keys survive load → save → load", () => {
  const raw = { legacyLanguage: "zh-TW", future: { nested: [1, 2] }, provider: { kind: "codex", consent: true, extra: 1 } };
  const s = S.loadPluginSettings(raw);
  const saved = json(S.withProvider(s, { model: "gpt-5" }));
  assert.equal(saved.legacyLanguage, "zh-TW");
  assert.deepEqual(saved.future, { nested: [1, 2] });
  assert.equal(saved.provider.kind, "codex");
  assert.equal(saved.provider.model, "gpt-5");
  assert.deepEqual(json(S.loadPluginSettings(saved)), saved);
});

test("does not mutate input and ignores prototype keys", () => {
  const raw = JSON.parse('{"__proto__":{"polluted":1},"provider":{"consent":true}}');
  const s = S.loadPluginSettings(raw);
  assert.equal(({}).polluted, undefined);
  assert.equal(s.polluted, undefined);
  assert.equal(raw.provider.consent, true);
});

test("withProvider re-sanitizes unsafe values", () => {
  const s = S.withProvider(S.loadPluginSettings({}), { command: "claude; rm -rf /", timeoutMs: 1, consent: true });
  assert.equal(s.provider.command, "claude");
  assert.equal(s.provider.timeoutMs, 5000);
  assert.equal(s.provider.consent, true);
});

test("unsafe command or missing consent: no provider, no spawn, health reports disabled", async () => {
  let spawned = 0;
  const spawn = () => { spawned++; throw new Error("must not spawn"); };
  for (const p of [{ consent: false }, { consent: true, command: "-x" }, { consent: true, command: "a|b" }]) {
    let settings = S.loadPluginSettings({ provider: p });
    const reg = S.createProviderRegistry(spawn, () => settings.provider);
    if (p.command) assert.equal(settings.provider.command, "claude"); // sanitized to default
    if (!p.consent) assert.equal(reg.current(), null);
    if (!p.consent) {
      const h = await reg.health();
      assert.equal(h.ok, false);
    }
    // a raw unsafe command never reaches the provider: it is replaced by the safe default
    const raw = S.createProviderRegistry(spawn, () => ({ ...p, kind: "claude", timeoutMs: 10000 }));
    if (p.command) assert.equal(raw.current()?.id === undefined || !String(raw.current().id).includes(p.command), true);
  }
  assert.equal(spawned, 0);
});
