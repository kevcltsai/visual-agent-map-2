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
