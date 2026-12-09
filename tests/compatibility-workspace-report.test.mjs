import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, RegExp, Set, Map, JSON, Date, Number, String, Promise, Math, Object, Array });
  return module.exports;
}
const W = load("src/application/workspace-report.ts");
const I = load("src/features/i18n/compatibility.ts");
const fixture = name => readFileSync(new URL(`./fixtures/${name}.md`, import.meta.url), "utf8");
const plain = x => JSON.parse(JSON.stringify(x));
const flush = () => new Promise(r => setTimeout(r, 0));

function vault(files) {
  const reads = [];
  const list = Object.entries(files).map(([path, text]) => ({ path, async read() { reads.push(path); if (text instanceof Error) throw text; return text; } }));
  return { list, reads };
}

const SHARE = "Private Vault Folder/Share Map/Notes";
const BK = "Maps/Share.vam-backup-2026-12-01T10-00-00-000Z.md";
const BK2 = "Maps/Share.vam-backup-2026-12-02T10-00-00-000Z.md";
const BKBAD = "Maps/Share.vam-backup-2026-12-03T10-00-00-000Z.md";

test("DATA-03 report lists maps, broken refs, backups and invalid maps without writing", async () => {
  const share = fixture("sharing");
  const v = vault({
    "Maps/Share.md": share,
    [BK]: share, [BK2]: share, [BKBAD]: "corrupt",
    "Maps/Aim.md": fixture("legacy-aim"),
    "Maps/Broken.md": "# x\n```agent-map\n{not json\n```\n",
    "Notes/plain.md": "just a note",
    "Notes/locked.md": new Error("EACCES"),
  });
  const existing = new Set([`${SHARE}/Root.md`, `${SHARE}/Rich.md`]);
  const r = plain(await W.buildWorkspaceReport(v.list, p => existing.has(p), 1));
  assert.deepEqual(r.maps.map(m => m.path), ["Maps/Aim.md", "Maps/Share.md"]);
  assert.ok(r.brokenRefs.some(b => b.mapPath === "Maps/Share.md" && b.path === `${SHARE}/Links.md`));
  assert.ok(!r.brokenRefs.some(b => b.path === `${SHARE}/Root.md`));
  assert.ok(r.brokenRefs.some(b => b.mapPath === "Maps/Aim.md"));
  assert.deepEqual(r.invalidMaps.map(m => m.path), ["Maps/Broken.md"]);
  assert.deepEqual(r.unreadable, ["Notes/locked.md"]);
  const sb = r.backups.find(b => b.mapPath === "Maps/Share.md");
  assert.equal(sb.count, 3);
  assert.deepEqual(sb.unverifiable, [BKBAD]);
  assert.deepEqual(r.prunable, [BK]);
  assert.equal(r.backups.find(b => b.mapPath === "Maps/Aim.md").count, 0);
});

test("DATA-03 report exists() failures count as broken, never throw", async () => {
  const v = vault({ "M.md": fixture("taiwan-travel") });
  const r = await W.buildWorkspaceReport(v.list, () => { throw new Error("boom"); });
  assert.ok(r.brokenRefs.length > 0);
});

test("DATA-03 workspace report command opens the report or notifies; module has no write calls", async () => {
  const cmds = [];
  const host = { app: {}, addCommand: c => cmds.push(c) };
  const opened = [], notes = [];
  let files = [];
  W.registerWorkspaceReport(host, { files: () => files, exists: () => true, notify: m => notes.push(m), locale: () => "zh-TW" }, r => opened.push(r));
  assert.equal(cmds[0].id, "workspace-report");
  assert.equal(cmds[0].name, "工作區報告");
  cmds[0].callback(); await flush();
  assert.deepEqual(notes, [I.compatibilityText("zh-TW", "compatibility.map.none")]);
  files = vault({ "M.md": fixture("sharing") }).list;
  cmds[0].callback(); await flush();
  assert.equal(opened.length, 1);
  files = null; // files.length throws inside builder
  cmds[0].callback(); await flush();
  assert.equal(notes.at(-1), "無法建立工作區報告");
  const src = readFileSync(new URL("../src/application/workspace-report.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\.(modify|delete|trash|rename|create|process|write)\s*\(/);
});

test("DATA-03 report messages exist in en, zh-TW and zh-CN", () => {
  for (const key of ["compatibility.report.command", "compatibility.report.failed", "compatibility.report.summary", "compatibility.report.readOnly"]) {
    for (const loc of ["en", "zh-TW", "zh-CN"]) assert.ok(I.messages[loc][key], `${loc} ${key}`);
  }
  assert.match(I.compatibilityText("zh-CN", "compatibility.report.summary", { maps: 2, broken: 1, invalid: 0, backups: 3 }), /2 张地图/);
});
