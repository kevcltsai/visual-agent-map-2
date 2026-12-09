import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, Date, RegExp, Set, Map });
  return module.exports;
}
const V = load("src/features/canvas/view-controller.ts");
const sharing = readFileSync(new URL("./fixtures/sharing.md", import.meta.url), "utf8");
const aim = readFileSync(new URL("./fixtures/legacy-aim.md", import.meta.url), "utf8");
const PATH = "Maps/Map.md";
const move = (x, y) => [{ type: "move", id: "rich", x, y }];

function harness(initial, { failBackup = false, failProcess = false, mutateBeforeProcess = null } = {}) {
  const files = new Map();
  const h = { text: initial, writes: 0, files, clock: 0, notices: [], changes: [] };
  h.ports = {
    read: async () => h.text,
    process: async fn => {
      if (mutateBeforeProcess) { h.text = mutateBeforeProcess(h.text); mutateBeforeProcess = null; }
      if (failProcess) throw new Error("io error");
      const next = fn(h.text);
      h.writes++;
      h.text = next;
    },
    now: () => new Date(Date.UTC(2026, 11, 9, 0, 0, h.clock++)),
    backups: {
      exists: path => files.has(path),
      create: async (path, text) => { if (failBackup) throw new Error("disk full"); if (files.has(path)) throw new Error("exists"); files.set(path, text); },
      read: async path => files.get(path),
    },
    notify: msg => h.notices.push(msg),
    changed: text => h.changes.push(text),
  };
  h.c = V.createViewController(h.ports);
  h.c.open(PATH, initial);
  return h;
}

test("first write is preceded by a verified backup of the disk text; one undo entry", async () => {
  const h = harness(sharing);
  assert.equal(await h.c.edit(move(1, 2)), true);
  assert.equal(h.files.size, 1);
  assert.equal([...h.files.values()][0], sharing);
  assert.equal(h.writes, 1);
  assert.equal(h.c.canUndo(), true);
  assert.equal(h.changes.at(-1), h.text);
  assert.equal(await h.c.edit(move(3, 4)), true);
  assert.equal(h.files.size, 1, "no second backup in a session");
});

test("backup failure: no write, map unchanged", async () => {
  const h = harness(sharing, { failBackup: true });
  assert.equal(await h.c.edit(move(1, 2)), false);
  assert.equal(h.writes, 0);
  assert.equal(h.text, sharing);
  assert.match(h.notices.join("\n"), /disk full/);
});

test("conflict refuses the write and resyncs from disk (history dropped)", async () => {
  const h = harness(sharing);
  await h.c.edit(move(1, 2));
  const concurrent = aim;
  const h2 = harness(sharing, { mutateBeforeProcess: () => concurrent });
  assert.equal(await h2.c.edit(move(5, 6)), false);
  assert.equal(h2.text, concurrent, "concurrent edit preserved");
  assert.equal(h2.c.session.history.present, concurrent, "snapshot resynced to disk");
  assert.equal(h2.c.canUndo(), false);
  assert.equal(h2.changes.at(-1), concurrent);
});

test("failed save never leaves a stale snapshot", async () => {
  const h = harness(sharing, { failProcess: true });
  assert.equal(await h.c.edit(move(1, 2)), false);
  assert.equal(h.c.session.history.present, sharing);
  assert.equal(h.c.canUndo(), false);
  assert.equal(h.text, sharing);
});

test("external modify drops undo history and re-arms the backup; own writes are ignored", async () => {
  const h = harness(sharing);
  await h.c.edit(move(1, 2));
  h.c.onExternalModify(h.text); // our own write echo
  assert.equal(h.c.canUndo(), true);
  h.text = aim;
  h.c.onExternalModify(aim);
  assert.equal(h.c.canUndo(), false);
  assert.equal(h.c.session.history.present, aim);
  assert.equal(h.c.session.backedUp, false);
  await h.c.edit([{ type: "rename-map", title: "Changed" }]);
  assert.ok([...h.files.values()].includes(aim), "externally changed state backed up before next write");
});

test("invalid external text blocks nothing silently: snapshot kept, notice shown, write refused", async () => {
  const h = harness(sharing);
  h.text = "not a map";
  h.c.onExternalModify("not a map");
  assert.match(h.notices.join("\n"), /not valid/);
  assert.equal(await h.c.edit(move(1, 2)), false);
  assert.equal(h.text, "not a map", "invalid disk text never overwritten");
});

test("restore is a single undo step and undo returns to the pre-restore text", async () => {
  const h = harness(sharing);
  await h.c.edit(move(1, 2));
  const edited = h.text;
  assert.equal(await h.c.restore(sharing), true);
  assert.equal(h.text, sharing);
  assert.equal(h.c.session.history.past.length, 2);
  assert.equal(await h.c.undo(), true);
  assert.equal(h.text, edited);
});

test("restore of an invalid backup is refused with no write", async () => {
  const h = harness(sharing);
  assert.equal(await h.c.restore("garbage"), false);
  assert.equal(h.writes, 0);
});

test("rename re-arms the backup under the new path", async () => {
  const h = harness(sharing);
  await h.c.edit(move(1, 2));
  h.c.onRename("Renamed/Map.md");
  assert.equal(h.c.session.path, "Renamed/Map.md");
  assert.equal(h.c.session.backedUp, false);
  await h.c.edit(move(3, 4));
  assert.equal(h.files.size, 2);
  assert.ok([...h.files.keys()].some(p => p.startsWith("Renamed/")));
});

test("concurrent requests while a write is in flight are refused", async () => {
  const h = harness(sharing);
  const first = h.c.edit(move(1, 2));
  assert.equal(await h.c.edit(move(3, 4)), false);
  assert.equal(await first, true);
  assert.equal(h.writes, 1);
});

test("external change during an in-flight write is picked up afterwards", async () => {
  const h = harness(sharing);
  const origProcess = h.ports.process;
  h.ports.process = async fn => {
    await origProcess(fn);
    h.c.onExternalModify(h.text); // own echo, while busy
  };
  await h.c.edit(move(1, 2));
  assert.equal(h.c.canUndo(), true, "own echo does not drop history");
});

test("close discards a late write result", async () => {
  const h = harness(sharing);
  const pending = h.c.edit(move(1, 2));
  h.c.close();
  assert.equal(await pending, false);
  assert.equal(h.c.session, null);
});

test("replaceText is validated, guarded and undoable", async () => {
  const h = harness(sharing);
  assert.equal(await h.c.replaceText(aim), true);
  assert.equal(h.text, aim);
  await h.c.undo();
  assert.equal(h.text, sharing);
  assert.equal(await h.c.replaceText("garbage"), false);
});

test("main.ts has no direct compare-and-swap or backup calls", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.doesNotMatch(main, /compareAndSwap|ensureBackup|vault\.modify\(/);
});
