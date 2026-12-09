import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import vm from "node:vm";

function load(entry) {
  const bundled = buildSync({ entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(bundled, { module, exports: module.exports, Error, RegExp, Set, Map, JSON });
  return module.exports;
}
const D = load("src/application/map-discovery.ts");
const plain = x => JSON.parse(JSON.stringify(x));
const fixture = name => readFileSync(new URL(`./fixtures/${name}.md`, import.meta.url), "utf8");

test("discoverMaps finds maps, skips unparseable, backups, non-md and duplicates", () => {
  const sharing = fixture("sharing");
  const noMarker = sharing.replace(/^---[\s\S]*?---\n/, "");
  const files = [
    { path: "z/Share.md", text: sharing },
    { path: "a/Aim.md", text: fixture("legacy-aim") },
    { path: "a/Aim.md", text: "dup" },
    { path: "Broken.md", text: "```agent-map\n{bad json\n```\n" },
    { path: "Two.md", text: sharing + "\n" + sharing },
    { path: "Plain.md", text: "# hi" },
    { path: "z/Share.vam-backup-2026-01-01T00-00-00-000Z.md", text: sharing },
    { path: "map.txt", text: sharing },
    { path: "New.md", text: noMarker },
  ];
  const before = JSON.stringify(files);
  assert.deepEqual(plain(D.discoverMaps(files)), [
    { path: "a/Aim.md", title: "Old AIM map", legacy: true },
    { path: "New.md", title: "Sharing Fixture", legacy: false },
    { path: "z/Share.md", title: "Sharing Fixture", legacy: true },
  ]);
  assert.equal(JSON.stringify(files), before);
});

test("all bundled fixtures are discovered as legacy maps", () => {
  const found = D.discoverMaps(["sharing", "legacy-aim", "taiwan-travel"].map(n => ({ path: `${n}.md`, text: fixture(n) })));
  assert.equal(found.length, 3);
  assert.ok(found.every(m => m.legacy && m.title));
});
