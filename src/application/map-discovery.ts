/**
 * Read-only map discovery: which vault Markdown files are VAM maps. Files that fail to parse
 * and VAM backup files are skipped. `legacy` is true when the file carries the VAM 1.x
 * `visual-agent-map: true` frontmatter marker (as in the bundled 1.x-shaped fixtures).
 */
import { readLegacyMap } from "../adapters/legacy-map";
import { isBackupPath } from "./rename-repair";

export interface DiscoveredMap { path: string; title: string; legacy: boolean; }

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

function hasLegacyMarker(text: string): boolean {
  const fm = FRONTMATTER.exec(text.replace(/^﻿/, ""));
  return !!fm && /^visual-agent-map:[ \t]*true[ \t]*$/m.test(fm[1]);
}

export function discoverMaps(files: readonly { path: string; text: string }[]): DiscoveredMap[] {
  const out: DiscoveredMap[] = [];
  const seen = new Set<string>();
  for (const { path, text } of files) {
    if (seen.has(path) || isBackupPath(path) || !/\.md$/i.test(path)) continue;
    seen.add(path);
    try {
      const { map } = readLegacyMap(text);
      out.push({ path, title: map.title, legacy: hasLegacyMarker(text) });
    } catch { /* not a map */ }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function fold(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function basename(path: string): string {
  return path.replace(/^.*\//, "").replace(/\.md$/i, "");
}

/**
 * Ranks discovered maps for a picker (MAP-01). Case/width-insensitive (NFKC), CJK-safe.
 * Score: exact title/file name > title prefix > title substring > path substring; non-matches
 * are dropped. Empty query returns all maps sorted by path. Ties break by title, then path,
 * so the order is deterministic regardless of input order. Pure; never mutates `maps`.
 */
export function rankMaps(maps: readonly DiscoveredMap[], query: string): DiscoveredMap[] {
  const q = fold(query);
  const cmp = (a: DiscoveredMap, b: DiscoveredMap) =>
    (a.title < b.title ? -1 : a.title > b.title ? 1 : 0) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (!q) return [...maps].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const scored: { map: DiscoveredMap; score: number }[] = [];
  for (const map of maps) {
    const title = fold(map.title);
    const name = fold(basename(map.path));
    let score = 0;
    if (title === q || name === q) score = 4;
    else if (title.startsWith(q) || name.startsWith(q)) score = 3;
    else if (title.includes(q) || name.includes(q)) score = 2;
    else if (fold(map.path).includes(q)) score = 1;
    if (score > 0) scored.push({ map, score });
  }
  return scored.sort((a, b) => b.score - a.score || cmp(a.map, b.map)).map(s => s.map);
}
