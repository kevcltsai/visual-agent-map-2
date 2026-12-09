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
const H = load("src/application/legacy-history.ts");

const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

test("every locale translates every English key with identical placeholders", () => {
  const keys = Object.keys(I.CATALOGS.en);
  for (const locale of I.SUPPORTED_LOCALES) {
    const catalog = I.CATALOGS[locale];
    assert.deepEqual(Object.keys(catalog).sort(), [...keys].sort(), locale);
    for (const key of keys) {
      assert.ok(catalog[key].trim(), `${locale} ${key} empty`);
      assert.deepEqual(placeholders(catalog[key]), placeholders(I.CATALOGS.en[key]), `${locale} ${key}`);
    }
  }
});

test("resolveLocale maps Obsidian language codes and defaults to English", () => {
  assert.equal(I.resolveLocale("zh-TW"), "zh-TW");
  assert.equal(I.resolveLocale("zh_tw"), "zh-TW");
  assert.equal(I.resolveLocale("zh-Hant-TW"), "zh-TW");
  assert.equal(I.resolveLocale("zh-HK"), "zh-TW");
  assert.equal(I.resolveLocale("en"), "en");
  assert.equal(I.resolveLocale("zh"), "zh-CN"); // Obsidian's Simplified Chinese code
  assert.equal(I.resolveLocale("zh-CN"), "zh-CN");
  assert.equal(I.resolveLocale("zh-Hans"), "zh-CN");
  assert.equal(I.resolveLocale("zh_Hans_SG"), "zh-CN");
  assert.ok(I.SUPPORTED_LOCALES.includes("zh-CN"));
  assert.equal(I.translate("zh-CN", "history.undo"), "撤销");
  assert.equal(I.resolveLocale(null), "en");
  assert.equal(I.resolveLocale(undefined), "en");
  assert.equal(I.resolveLocale("fr"), "en");
});

test("translate interpolates params and keeps unknown placeholders", () => {
  assert.equal(I.translate("en", "node.moveRightConfirm", { px: 80 }), "Move this topic 80px right and save Map.md?");
  assert.equal(I.translate("zh-TW", "notice.saveFailed", { error: "x" }), "心智圖未儲存：x");
  assert.equal(I.translate("en", "notice.saveFailed"), "Map not saved: {error}");
  assert.equal(I.translate("en", "notice.saveFailed", { error: "$& {px}" }), "Map not saved: $& {px}");
  const t = I.createTranslator("zh-TW");
  assert.equal(t("history.undo"), "復原");
  assert.equal(I.createTranslator("de")("history.undo"), "Undo");
});

test("English catalog stays in sync with application error messages", () => {
  assert.equal(I.CATALOGS.en["error.conflict"], H.CONFLICT_MESSAGE);
  assert.equal(I.localizeError("zh-TW", H.CONFLICT_MESSAGE), I.CATALOGS["zh-TW"]["error.conflict"]);
  assert.equal(I.localizeError("zh-TW", "Nothing to undo"), "沒有可復原的操作");
  assert.equal(I.localizeError("zh-TW", "Unexpected token in JSON"), "Unexpected token in JSON");
  assert.equal(I.localizeError("en", H.CONFLICT_MESSAGE), H.CONFLICT_MESSAGE);
});

test("undo/redo error texts match catalog keys", async () => {
  const history = H.createLegacyHistory("```agent-map\n{\"version\":1,\"id\":\"m\",\"title\":\"T\",\"nodes\":[]}\n```\n");
  await assert.rejects(H.undoLegacy(history, async () => "", async () => {}), { message: I.CATALOGS.en["error.nothingToUndo"] });
  await assert.rejects(H.redoLegacy(history, async () => "", async () => {}), { message: I.CATALOGS.en["error.nothingToRedo"] });
});
