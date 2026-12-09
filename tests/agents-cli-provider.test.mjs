import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const out = buildSync({
  stdin: { contents: 'export * from "./src/features/agents/cli-provider.ts"; export * from "./src/features/agents/settings.ts"; export * from "./src/features/agents/provider.ts";', resolveDir: fileURLToPath(new URL("..", import.meta.url)), loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
}).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout, clearTimeout, AbortController });
const A = module.exports;

const ok = { kind: "claude", command: "claude", timeoutMs: 5000, consent: true };
function runner(impl) {
  const calls = [];
  return { calls, run: async (cmd, args, input, signal) => { calls.push({ cmd, args: [...args], input, signal }); return impl(cmd, args, input, signal); } };
}

test("sanitizeProviderSettings defaults to no consent and rejects shell strings", () => {
  const d = A.sanitizeProviderSettings(undefined);
  assert.equal(d.consent, false);
  assert.equal(d.kind, "claude");
  assert.equal(d.command, "claude");
  assert.equal(d.timeoutMs, A.DEFAULT_TIMEOUT_MS);
  const bad = A.sanitizeProviderSettings({ kind: "codex", command: "codex; rm -rf ~", model: "--danger", timeoutMs: 1, consent: "yes", apiKey: "sk-x" });
  assert.equal(bad.command, "codex");
  assert.equal(bad.model, undefined);
  assert.equal(bad.timeoutMs, A.MIN_TIMEOUT_MS);
  assert.equal(bad.consent, false);
  assert.equal("apiKey" in bad, false);
  const good = A.sanitizeProviderSettings({ kind: "claude", command: "/usr/local/bin/claude", model: "claude-sonnet-5-5", consent: true });
  assert.equal(good.command, "/usr/local/bin/claude");
  assert.equal(good.model, "claude-sonnet-5-5");
  assert.equal(good.consent, true);
});

test("createCliProvider refuses without consent", () => {
  assert.throws(() => A.createCliProvider({ ...ok, consent: false }, runner(() => ({ code: 0, stdout: "x", stderr: "" }))), /allow/);
});

test("prompt goes via stdin and args are an argv array", async () => {
  const r = runner(() => ({ code: 0, stdout: '  ["A"]\n', stderr: "" }));
  const p = A.createCliProvider({ ...ok, model: "m1" }, r);
  const res = await p.complete({ system: "SYS", prompt: "do `rm -rf /`; $(x)" });
  assert.equal(res.text, '["A"]');
  assert.equal(r.calls[0].cmd, "claude");
  assert.deepEqual(r.calls[0].args, ["-p", "--output-format", "text", "--model", "m1"]);
  assert.ok(r.calls[0].args.every(a => !a.includes("rm -rf")));
  assert.match(r.calls[0].input, /SYS[\s\S]*rm -rf/);
  const c = runner(() => ({ code: 0, stdout: "x", stderr: "" }));
  await A.createCliProvider({ ...ok, kind: "codex", command: "codex" }, c).complete({ system: "s", prompt: "p" });
  assert.deepEqual(c.calls[0].args, ["exec", "--skip-git-repo-check", "-"]);
});

test("non-zero exit and empty output map to ProviderError; stderr never becomes content", async () => {
  const fail = A.createCliProvider(ok, runner(() => ({ code: 2, stdout: "partial", stderr: "secret-ish ".repeat(100) })));
  await assert.rejects(fail.complete({ system: "s", prompt: "p" }), e => e.name === "ProviderError" && /code 2/.test(e.message) && e.message.length < 300 && !e.retryable);
  const empty = A.createCliProvider(ok, runner(() => ({ code: 0, stdout: "  ", stderr: "noise" })));
  await assert.rejects(empty.complete({ system: "s", prompt: "p" }), /no output/);
  const spawnFail = A.createCliProvider(ok, runner(() => { throw new Error("ENOENT"); }));
  await assert.rejects(spawnFail.complete({ system: "s", prompt: "p" }), /Could not start claude: ENOENT/);
});

test("abort propagates to the runner signal and is not retryable", async () => {
  const ctl = new AbortController();
  let seen;
  const r = runner((_c, _a, _i, signal) => new Promise((_, reject) => { seen = signal; signal.addEventListener("abort", () => reject(new Error("killed"))); }));
  const p = A.createCliProvider(ok, r);
  const pending = p.complete({ system: "s", prompt: "p", signal: ctl.signal });
  await new Promise(r => setTimeout(r, 5));
  ctl.abort();
  await assert.rejects(pending, e => e.name === "ProviderError" && /aborted/.test(e.message) && !e.retryable);
  assert.equal(seen.aborted, true);
  const pre = new AbortController(); pre.abort();
  const r2 = runner(() => ({ code: 0, stdout: "x", stderr: "" }));
  await assert.rejects(A.createCliProvider(ok, r2).complete({ system: "s", prompt: "p", signal: pre.signal }), /aborted/);
  assert.equal(r2.calls.length, 0);
});

test("timeout kills the process and maps to a retryable ProviderError", async () => {
  let seen;
  const r = runner((_c, _a, _i, signal) => new Promise((_, reject) => { seen = signal; signal.addEventListener("abort", () => reject(new Error("killed"))); }));
  const p = A.createCliProvider({ ...ok, timeoutMs: 20 }, r);
  await assert.rejects(p.complete({ system: "s", prompt: "p" }), e => e.name === "ProviderError" && /timed out/.test(e.message) && e.retryable);
  assert.equal(seen.aborted, true);
});

test("healthCheck reports ok and failure without throwing", async () => {
  const good = await A.healthCheck(A.createCliProvider(ok, runner(() => ({ code: 0, stdout: "OK", stderr: "" }))));
  assert.deepEqual({ ...good }, { ok: true, detail: "OK" });
  const bad = await A.healthCheck(A.createCliProvider(ok, runner(() => ({ code: 127, stdout: "", stderr: "not found" }))));
  assert.equal(bad.ok, false);
  assert.match(bad.detail, /127/);
});
