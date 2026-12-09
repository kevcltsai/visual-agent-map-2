/**
 * Pure rename-follow: when a note (or a folder containing notes) referenced by
 * the map is renamed outside VAM, retarget node paths so links do not go stale.
 * Only `path` values change; every other field (including unknown legacy
 * extension fields) is preserved by value. The caller records the result as a
 * single undoable history state via the guarded compare-and-swap write path.
 */
import { readLegacyMap, type LegacyMap } from "../../adapters/legacy-map";

const BLOCK = /^\x60{3}agent-map[ \t]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/gm;

function retarget(path: string, oldPath: string, newPath: string): string {
  if (path === oldPath) return newPath;
  if (path.startsWith(oldPath + "/")) return newPath + path.slice(oldPath.length);
  return path;
}

/** Ids of nodes whose path is affected by renaming `oldPath` (file or folder). */
export function nodesAffectedByRename(map: LegacyMap, oldPath: string): string[] {
  if (!oldPath) return [];
  return map.nodes.filter(n => n.path === oldPath || n.path.startsWith(oldPath + "/")).map(n => n.id);
}

/**
 * Returns the patched Map.md text, or null when no node references `oldPath`.
 * Throws if the rename would make two nodes share a path or produce an empty path.
 */
export function retargetMapForRename(original: string, oldPath: string, newPath: string): string | null {
  if (!newPath.trim()) throw new Error("Invalid new path");
  if (oldPath === newPath) return null;
  const parsed = readLegacyMap(original);
  if (nodesAffectedByRename(parsed.map, oldPath).length === 0) return null;
  const nodes = parsed.map.nodes.map(n => ({ ...n, path: retarget(n.path, oldPath, newPath) }));
  const seen = new Set<string>();
  for (const n of nodes) {
    const key = n.path.toLowerCase();
    if (seen.has(key)) throw new Error("Rename would duplicate a node path: " + n.path);
    seen.add(key);
  }
  const matches = [...original.matchAll(BLOCK)];
  if (matches.length !== 1 || matches[0].index === undefined) throw new Error("Ambiguous map");
  const match = matches[0];
  const updated: LegacyMap = { ...parsed.map, nodes };
  const next = original.slice(0, match.index) + "```agent-map\n" + JSON.stringify(updated, null, 2) + "\n```" + original.slice(match.index + match[0].length);
  readLegacyMap(next);
  return next;
}
