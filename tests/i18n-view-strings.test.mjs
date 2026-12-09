import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports });
  return module.exports;
}
const I = load("src/features/i18n/index.ts");
const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

test("every VIEW_STRING_KEYS entry exists in all locales with matching placeholders", () => {
  assert.ok(I.VIEW_STRING_KEYS.length >= 20);
  assert.equal(new Set(I.VIEW_STRING_KEYS).size, I.VIEW_STRING_KEYS.length, "no duplicates");
  for (const key of I.VIEW_STRING_KEYS) {
    for (const locale of I.SUPPORTED_LOCALES) {
      const text = I.CATALOGS[locale][key];
      assert.ok(text && text.trim(), `${locale} ${key}`);
      assert.deepEqual(placeholders(text), placeholders(I.CATALOGS.en[key]), `${locale} ${key}`);
    }
  }
});

test("command names and notices from the plugin shell are covered", () => {
  const en = I.CATALOGS.en;
  const covered = new Set(I.VIEW_STRING_KEYS.map(k => en[k]));
  for (const literal of ["Check AI provider", "Open experimental map", "Create new map", "Undo map edit", "Redo map edit",
    "Fit map", "Create topic note", "Restore map from backup…", "Open VAM 2.0", "Untitled map"]) {
    assert.ok(covered.has(literal), literal);
  }
});

test("view strings translate with parameters and differ from English in Chinese locales", () => {
  assert.equal(I.translate("en", "notice.mapCreated", { path: "A.md" }), "Created map A.md");
  assert.equal(I.translate("zh-TW", "notice.mapCreated", { path: "A.md" }), "已建立心智圖 A.md");
  assert.equal(I.translate("zh-CN", "command.createMap"), "创建新思维导图");
  for (const key of I.VIEW_STRING_KEYS) {
    if (key === "ribbon.open" || key.startsWith("view.title")) continue;
    assert.notEqual(I.CATALOGS["zh-TW"][key], I.CATALOGS.en[key], key);
  }
});
