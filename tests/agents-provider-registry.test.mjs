import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import vm from "node:vm";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/agents/provider-registry.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
}).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout, clearTimeout, AbortController });
const A = module.exports;

function fakeSpawn(reply = "OK") {
  const children = [];
  const spawn = (cmd, args) => {
    const c = new EventEmitter();
    c.cmd = cmd; c.args = args; c.signals = []; c.input = "";
    c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
    c.stdin = { write: d => { c.input += d; }, end: () => { if (reply !== null) queueMicrotask(() => { c.stdout.emit("data", reply); c.emit("close", 0); }); }, on: () => {} };
    c.kill = sig => { c.signals.push(sig); queueMicrotask(() => c.emit("close", null)); };
    children.push(c);
    return c;
  };
  return { spawn, children };
}
const base = { kind: "claude", command: "claude", timeoutMs: 60000, consent: true };

test("no provider and no spawn without consent", async () => {
  const f = fakeSpawn();
  const r = A.createProviderRegistry(f.spawn, () => ({ ...base, consent: false }));
  assert.equal(r.current(), null);
  const h = await r.health();
  assert.equal(h.ok, false);
  assert.equal(f.children.length, 0);
});

test("unsafe or tampered commands never reach spawn", async () => {
  const f = fakeSpawn();
  for (const command of ["claude; rm -rf /", "$(evil)", "-x"]) {
    let s = { ...base, command };
    const r = A.createProviderRegistry(f.spawn, () => s);
    const p = r.current();
    // sanitize falls back to the bare kind name, never the unsafe string
    if (p) { await p.complete({ system: "s", prompt: "p" }); }
  }
  assert.ok(f.children.every(c => c.cmd === "claude"));
  const bad = A.createProviderRegistry(f.spawn, () => { throw new Error("corrupt"); });
  assert.equal(bad.current(), null);
});

test("provider uses argv only with prompt on stdin; health ok", async () => {
  const f = fakeSpawn("OK");
  const r = A.createProviderRegistry(f.spawn, () => base);
  const h = await r.health();
  assert.equal(h.ok, true);
  assert.equal(f.children[0].cmd, "claude");
  assert.ok(!f.children[0].args.some(a => a.includes("Reply with")));
  assert.match(f.children[0].input, /Reply with the single word OK/);
});

test("provider is cached until settings change, then rebuilt; consent revocation disables", () => {
  const f = fakeSpawn();
  let s = base;
  const r = A.createProviderRegistry(f.spawn, () => s);
  const p1 = r.current();
  assert.equal(r.current(), p1);
  s = { ...base, kind: "codex", command: "codex" };
  const p2 = r.current();
  assert.notEqual(p2, p1);
  assert.equal(p2.id, "cli:codex");
  s = { ...s, consent: false };
  assert.equal(r.current(), null);
});

test("killAll terminates running children (unload)", async () => {
  const f = fakeSpawn(null);
  const r = A.createProviderRegistry(f.spawn, () => base);
  const pending = r.current().complete({ system: "s", prompt: "p" });
  await new Promise(res => setTimeout(res, 0));
  assert.equal(r.active, 1);
  r.killAll();
  await assert.rejects(pending);
  assert.deepEqual(f.children[0].signals, ["SIGTERM"]);
  assert.equal(r.active, 0);
});

test("health reports failure without throwing", async () => {
  const spawn = () => { throw new Error("ENOENT"); };
  const r = A.createProviderRegistry(spawn, () => base);
  const h = await r.health();
  assert.equal(h.ok, false);
  assert.match(h.detail, /ENOENT|claude/);
});
