import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";
const eq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, m);

function load() {
  const out = buildSync({ entryPoints: [new URL("../src/features/canvas/i18n.ts", import.meta.url).pathname], bundle: true, format: "cjs", platform: "neutral", write: false });
  const module = { exports: {} };
  vm.runInNewContext(out.outputFiles[0].text, { module, exports: module.exports, Object, String, Error });
  return module.exports;
}

test("canvas catalog is complete with matching placeholders in all locales", () => {
  const i = load();
  eq(i.catalogProblems(i.messages), []);
  for (const key of Object.keys(i.messages.en)) assert.ok(key.startsWith("canvas."), key);
});

test("registerCatalog rejects duplicates atomically; ensureCanvasCatalog is idempotent", () => {
  const i = load();
  i.ensureCanvasCatalog(); i.ensureCanvasCatalog();
  assert.throws(() => i.registerCatalog(i.messages), /Duplicate i18n key/);
  assert.throws(() => i.registerCatalog({ en: { "x.new": "N", "canvas.zoom.fit": "dup" }, "zh-TW": {}, "zh-CN": {} }), /Duplicate/);
  assert.equal(i.t("x.new"), "x.new", "nothing registered from a rejected catalog");
  i.registerCatalog({ en: { "x.new": "New {n}" }, "zh-TW": {}, "zh-CN": {} });
  assert.equal(i.t("x.new", { n: 2 }), "New 2");
});

test("t resolves locale, falls back to English then key, keeps unknown placeholders", () => {
  const i = load();
  i.ensureCanvasCatalog();
  i.registerCatalog({ en: { "x.only": "only en {a}" }, "zh-TW": {}, "zh-CN": {} });
  assert.equal(i.setLocale("zh-Hant"), "zh-TW");
  assert.equal(i.t("canvas.history.undo"), "復原");
  assert.equal(i.t("x.only", { a: 1 }), "only en 1");
  assert.equal(i.t("missing.key"), "missing.key");
  assert.equal(i.setLocale("zh"), "zh-CN");
  assert.equal(i.t("canvas.export.done", { path: "a.html" }), "已导出 a.html");
  i.setLocale("fr");
  assert.equal(i.t("canvas.export.done"), "Exported {path}");
});

test("MapView has no hard-coded English Notice/setText/text/confirm literals and uses only known keys", () => {
  const src = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const start = src.indexOf("class MapView");
  const end = src.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start);
  const body = src.slice(start, end);
  for (const re of [/new Notice\(\s*["'`]/, /setText\(\s*["'`]/, /window\.confirm\(\s*["'`]/, /\btext:\s*["'`][A-Za-z]/, /placeholder:\s*["'`]/, /"aria-label":\s*["'`]/]) {
    assert.equal(re.exec(body), null, "literal found: " + re);
  }
  const i = load();
  const used = [...body.matchAll(/\bt\("([^"]+)"/g)].map(m => m[1]);
  assert.ok(used.length > 40);
  for (const key of used) assert.ok(key in i.messages.en, "unknown key " + key);
});
