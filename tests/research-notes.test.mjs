import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import vm from "node:vm";

const out = buildSync({ entryPoints: ["src/features/research/research-notes.ts"], bundle: true, platform: "neutral", format: "cjs", write: false }).outputFiles[0].text;
const module = { exports: {} };
vm.runInNewContext(out, { module, exports: module.exports, URL });
const N = module.exports;

test("renders summary and safe sources only; javascript: dropped", () => {
  const md = N.renderResearchNote("Food", { topicId: "f", summary: "Eat well.", sources: [
    { title: "Good", url: "https://example.com/a(b)" }, { title: "Evil", url: "javascript:alert(1)" }, { title: "x", url: "data:text/html,1" },
  ] }, "2026-12-09T00:00:00.000Z");
  assert.match(md, /^# Food — research/);
  assert.match(md, /Eat well\./);
  assert.match(md, /\[Good\]\(https:\/\/example\.com\/a%28b%29\)/);
  assert.doesNotMatch(md, /javascript:|data:/);
  assert.match(md, /2026-12-09T00:00:00\.000Z/);
});

test("neutralises wiki-link and embed injection from provider text", () => {
  const md = N.renderResearchNote("T [[x]]", { topicId: "t", summary: "see [[Secret]] and ![[img.png]]", sources: [{ title: "[[a]]", url: "https://e.com" }] }, "now");
  assert.doesNotMatch(md, /(?<!\\)\[\[/);
  assert.doesNotMatch(md, /\[\[a\]\]/);
});

test("empty sources and summary render placeholders", () => {
  const md = N.renderResearchNote("T", { topicId: "t", summary: "  ", sources: [] }, "now");
  assert.match(md, /No summary returned/);
  assert.match(md, /No sources cited/);
});

test("path is create-only with collision suffix, in the map folder, sanitised", () => {
  const taken = new Set(["Maps/Food (research).md", "Maps/Food (research) 2.md"]);
  assert.equal(N.planResearchNotePath("Maps/Map.md", "Food", p => taken.has(p)), "Maps/Food (research) 3.md");
  assert.equal(N.planResearchNotePath("Map.md", "a/b:c?[[d]]", () => false), "a b c d (research).md");
  assert.equal(N.planResearchNotePath("M.md", "...", () => false), "Topic (research).md");
  assert.equal(N.isResearchNotePath("Maps/Food (research) 2.md"), true);
  assert.equal(N.isResearchNotePath("Maps/Food.md"), false);
});
