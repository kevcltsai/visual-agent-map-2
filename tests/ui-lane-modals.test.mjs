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

function fakeEl() {
  const el = { children: [], text: "", disabled: false, value: "", listeners: {},
    empty() { el.children.length = 0; },
    addEventListener(k, f) { el.listeners[k] = f; },
  };
  const make = opts => { const c = fakeEl(); c.text = opts?.text ?? ""; el.children.push(c); return c; };
  el.createEl = (_tag, opts) => make(opts); el.createDiv = opts => make(opts); el.createSpan = opts => make(opts);
  return el;
}
const all = el => [el, ...el.children.flatMap(all)];
const button = (m, text) => all(m.contentEl).find(c => c.text === text && c.listeners.click);

test("chat modal: closing cancels the flow; Apply only enabled with edits; undo routes to undoTurn", async () => {
  const log = [];
  const flow = { pending: { summary: "s", edits: [{ type: "rename-map", title: "T" }], rejected: [] }, turns: [{ id: "1", instruction: "i", appliedText: "x" }],
    ask: async () => null, confirm: async () => { log.push("confirm"); return true; }, undoTurn: async id => { log.push("undo " + id); return true; }, cancel: () => log.push("cancel") };
  const m = new M.ChatModal({}, flow, k => k);
  m.contentEl = fakeEl();
  m.onOpen();
  const apply = button(m, "mapChat.apply");
  assert.equal(apply.disabled, false);
  apply.listeners.click();
  button(m, "mapChat.undo").listeners.click();
  await new Promise(r => setTimeout(r, 0));
  m.onClose();
  assert.deepEqual(log, ["confirm", "undo 1", "cancel"]);
  assert.equal(M.describeEdit({ type: "add-node", id: "n", path: "<b>.md", parentId: null, x: 0, y: 0 }), "+ <b>.md");
});

test("research progress modal: cancel calls run.cancel and never deletes", () => {
  let cancelled = 0;
  const run = { topicIds: ["a", "b"], result: new Promise(() => {}), cancel: () => { cancelled++; } };
  const m = new M.ResearchProgressModal({}, run, k => k);
  m.contentEl = fakeEl();
  m.onOpen();
  m.progress(1, 2);
  assert.ok(all(m.contentEl).some(c => c.text === "1/2"));
  button(m, "✕").listeners.click();
  assert.equal(cancelled, 1);
});
