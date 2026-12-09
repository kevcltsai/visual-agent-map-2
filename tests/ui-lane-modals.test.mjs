import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const stubPath = fileURLToPath(new URL("./helpers/obsidian-stub.mjs", import.meta.url));
const out = (await build({
  stdin: { contents: 'export * from "./src/ui/lane-modals.ts";', resolveDir: root, loader: "ts" },
  bundle: true, format: "cjs", write: false, platform: "neutral",
  plugins: [{ name: "obsidian-stub", setup(b) { b.onResolve({ filter: /^obsidian$/ }, () => ({ path: stubPath })); } }],
})).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, setTimeout, console });
const M = module.exports;

test("closing the expand modal aborts the flow (applies nothing)", () => {
  let closed = 0, confirmed = 0;
  const flow = { close() { closed++; }, confirm() { confirmed++; }, view() { return {}; } };
  new M.ExpandModal({}, flow).close();
  assert.equal(closed, 1);
  assert.equal(confirmed, 0);
});

test("closing the book outline modal abandons the session without exporting (BOOK-03)", () => {
  const events = [];
  let closed = 0;
  const session = { close() { closed++; }, handle(e) { events.push(e); return Promise.resolve(); } };
  new M.BookOutlineModal({}, session, k => k).close();
  assert.equal(closed, 1);
  assert.deepEqual(events, []);
});

test("backup picker filters entries and routes choice through restoreListedBackup (invalid refused, no write)", async () => {
  const notes = [];
  let restores = 0;
  const deps = { mapPath: () => "m/Map.md", controller: () => ({ busy: false, restore: async () => { restores++; return true; } }),
    listPaths: () => [], read: async () => "", confirm: async () => true, notify: m => notes.push(m) };
  const bad = { path: "b/2.md", takenAt: "2026-12-09T10", valid: false, error: "corrupt" };
  const listing = { kind: "ok", mapPath: "m/Map.md", entries: [bad], texts: new Map() };
  const modal = new M.BackupPickerModal({}, deps, listing);
  assert.equal(modal.getSuggestions("2026").length, 1);
  assert.equal(modal.getSuggestions("zzz").length, 0);
  modal.onChooseSuggestion(bad);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(restores, 0);
  assert.ok(notes.length >= 1);
});
