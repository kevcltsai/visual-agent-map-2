import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import vm from "node:vm";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/agents/managed-runner.ts"; export * from "./src/features/agents/cli-provider.ts"; export * from "./src/features/agents/settings.ts"; export * from "./src/features/agents/provider.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
}).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout, clearTimeout, AbortController });
const A = module.exports;

function fakeSpawn({ ignoreTerm = false } = {}) {
  const children = [];
  const spawn = (cmd, args) => {
    const c = new EventEmitter();
    c.cmd = cmd; c.args = args; c.signals = []; c.input = "";
    c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
    c.stdin = { write: d => { c.input += d; }, end: () => {}, on: () => {} };
    c.kill = sig => { c.signals.push(sig); if (sig === "SIGKILL" || !ignoreTerm) queueMicrotask(() => c.emit("close", null)); };
    c.exit = (code, text = "") => { if (text) c.stdout.emit("data", text); c.emit("close", code); };
    children.push(c);
    return c;
  };
  return { spawn, children };
}
const timers = () => { const q = []; return { q, setTimer: (fn, ms) => { q.push({ fn, ms }); return q.length; }, clearTimer: h => { q[h - 1] = null; } }; };

test("runs argv with stdin input and resolves output", async () => {
  const f = fakeSpawn(); const r = A.createManagedRunner(f.spawn);
  const p = r.run("claude", ["-p"], "hello");
  assert.equal(r.active, 1);
  assert.equal(f.children[0].input, "hello");
  assert.deepEqual([...f.children[0].args], ["-p"]);
  f.children[0].exit(0, "ok");
  assert.deepEqual(JSON.parse(JSON.stringify(await p)), { code: 0, stdout: "ok", stderr: "" });
  assert.equal(r.active, 0);
});

test("killAll terminates every active child; SIGKILL after grace if SIGTERM is ignored", async () => {
  const f = fakeSpawn({ ignoreTerm: true }); const t = timers();
  const r = A.createManagedRunner(f.spawn, { setTimer: t.setTimer, clearTimer: t.clearTimer });
  const ps = [r.run("a", [], ""), r.run("b", [], "")].map(p => p.then(() => "resolved", e => e.message));
  assert.equal(r.active, 2);
  r.killAll();
  assert.deepEqual(f.children.map(c => c.signals), [["SIGTERM"], ["SIGTERM"]]);
  assert.equal(t.q.length, 2);
  assert.equal(t.q[0].ms, 2000);
  t.q.forEach(x => x && x.fn());
  assert.deepEqual(f.children.map(c => c.signals), [["SIGTERM", "SIGKILL"], ["SIGTERM", "SIGKILL"]]);
  assert.deepEqual(await Promise.all(ps), ["killed", "killed"]);
  assert.equal(r.active, 0);
});

test("abort through the CLI provider kills the child and yields ProviderError", async () => {
  const f = fakeSpawn(); const r = A.createManagedRunner(f.spawn);
  const provider = A.createCliProvider({ kind: "claude", command: "claude", timeoutMs: 5000, consent: true }, r);
  const ctl = new AbortController();
  const p = provider.complete({ system: "s", prompt: "p", signal: ctl.signal });
  await Promise.resolve();
  ctl.abort();
  await assert.rejects(p, e => e instanceof A.ProviderError && /aborted/.test(e.message));
  assert.deepEqual(f.children[0].signals, ["SIGTERM"]);
  assert.equal(r.active, 0);
});

test("consent off spawns nothing", () => {
  const f = fakeSpawn(); const r = A.createManagedRunner(f.spawn);
  assert.throws(() => A.createCliProvider(A.sanitizeProviderSettings({ kind: "claude", command: "claude" }), r), /disabled/);
  assert.equal(f.children.length, 0);
});

test("pre-aborted signal and spawn errors reject without leaking active children", async () => {
  const f = fakeSpawn(); const r = A.createManagedRunner(f.spawn);
  const ctl = new AbortController(); ctl.abort();
  await assert.rejects(r.run("a", [], "", ctl.signal), /aborted/);
  assert.equal(f.children.length, 0);
  const r2 = A.createManagedRunner(() => { throw new Error("ENOENT"); });
  await assert.rejects(r2.run("x", [], ""), /ENOENT/);
  const p = r.run("a", [], "");
  f.children[0].emit("error", new Error("EACCES"));
  await assert.rejects(p, /EACCES/);
  assert.equal(r.active, 0);
});

test("output beyond the limit terminates the child", async () => {
  const f = fakeSpawn(); const r = A.createManagedRunner(f.spawn, { maxOutputBytes: 4 });
  const p = r.run("a", [], "");
  f.children[0].stdout.emit("data", "123456");
  await assert.rejects(p, /too large/);
  assert.deepEqual(f.children[0].signals, ["SIGTERM"]);
});

test("settings round-trip through sanitizeProviderSettings", () => {
  const s = { kind: "codex", command: "codex", model: "m", timeoutMs: 60000, consent: true };
  assert.deepEqual(JSON.parse(JSON.stringify(A.sanitizeProviderSettings(JSON.parse(JSON.stringify(A.sanitizeProviderSettings(s)))))), JSON.parse(JSON.stringify(A.sanitizeProviderSettings(s))));
  assert.equal(A.sanitizeProviderSettings({}).consent, false);
});
