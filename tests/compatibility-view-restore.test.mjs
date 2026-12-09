import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, RegExp, Set, Map, JSON, Date, Number, String, Promise });
  return module.exports;
}
const R = load("src/application/rename-repair.ts");
const sharing = readFileSync(new URL("./fixtures/sharing.md", import.meta.url), "utf8");
const SHARE = "Private Vault Folder/Share Map/Notes";

test("rename repair never writes when the cachedRead text is stale; reports a conflict", async () => {
  const fresh = sharing + "\nnewer edit already on disk\n";
  const disk = new Map([["A.md", fresh]]);
  const backups = new Map();
  let writes = 0;
  const ports = {
    list: async () => ["A.md"],
    read: async () => sharing, // stale cache: older than disk
    process: async (p, fn) => { const cur = disk.get(p); const next = fn(cur); if (next !== cur) { writes++; disk.set(p, next); } },
    backups: {
      exists: p => backups.has(p),
      create: async (p, t) => { if (backups.has(p)) throw new Error("exists"); backups.set(p, t); },
      read: async p => backups.get(p),
    },
    now: () => new Date("2026-12-09T10:00:00.000Z"),
  };
  const r = await R.repairClosedMaps(ports, `${SHARE}/Rich.md`, `${SHARE}/R.md`, new Set());
  assert.deepEqual(JSON.parse(JSON.stringify(r)), { repaired: [], conflicts: ["A.md"] });
  assert.equal(writes, 0);
  assert.equal(disk.get("A.md"), fresh);
});
