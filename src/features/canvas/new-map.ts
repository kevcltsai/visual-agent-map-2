/**
 * Pure planning for "Create new map". No vault I/O: the caller must create the
 * returned path with a create-only API and never overwrite an existing file.
 * Output shape: a legacy (version 1) agent-map block with no nodes, so it
 * round-trips through readLegacyMap. VAM 1.x new-map naming is unverified.
 */
import { freeNotePath, sanitizeNoteTitle } from "./map-actions";

export interface NewMapPlan { readonly path: string; readonly markdown: string }

function normalizeFolder(folder: string): string {
  const parts = String(folder ?? "").split("/").map(p => p.trim()).filter(p => p && p !== ".");
  if (parts.some(p => p === "..")) throw new Error("Invalid folder");
  return parts.join("/");
}

export function planNewMap(title: string, folder: string, exists: (p: string) => boolean, newId: () => string): NewMapPlan {
  const name = sanitizeNoteTitle(title);
  if (!name) throw new Error("Map title is empty");
  const id = String(newId() ?? "").trim();
  if (!id) throw new Error("Could not allocate a map id");
  const path = freeNotePath(name, normalizeFolder(folder), exists);
  if (exists(path)) throw new Error("Map path already exists");
  const map = { version: 1, id, title: name, nodes: [], viewport: { x: 40, y: 40, zoom: 1 } };
  // Mirrors the layout of VAM 1.x map files seen in tests/fixtures/legacy-aim.md.
  const header = "---\nvisual-agent-map: true\n---\n\n# " + name.replace(/^([>\-+*=]|\d+\.)/, "\\$1") + "\n\n" +
    "This file stores the mind map structure. Full content lives in the topic notes.\n\n";
  const markdown = header + "```agent-map\n" + JSON.stringify(map, null, 2) + "\n```\n";
  return { path, markdown };
}
