import { readLegacyMap, type LegacyMap, type LegacyNode } from "./legacy-map";

/** A pure edit of an existing legacy document. No vault I/O, no implicit migration. */
export type LegacyEdit =
  | { type: "move"; id: string; x: number; y: number }
  | { type: "collapse"; id: string; collapsed: boolean }
  | { type: "reparent"; id: string; parentId: string | null }
  | { type: "rename-map"; title: string };

function finite(value: number): boolean { return Number.isFinite(value); }

export function patchLegacyMap(original: string, edit: LegacyEdit): string {
  const parsed = readLegacyMap(original);
  const nodes: LegacyNode[] = parsed.map.nodes.map(node => ({ ...node }));
  const target = edit.type === "rename-map" ? undefined : nodes.find(node => node.id === edit.id);
  if (edit.type !== "rename-map" && !target) throw new Error("Missing topic");
  if (edit.type === "move") {
    if (!finite(edit.x) || !finite(edit.y)) throw new Error("Invalid coordinates");
    target!.x = edit.x; target!.y = edit.y;
  } else if (edit.type === "collapse") {
    target!.collapsed = edit.collapsed;
  } else if (edit.type === "reparent") {
    if (edit.parentId === edit.id) throw new Error("Parent cycle");
    if (edit.parentId !== null && !nodes.some(node => node.id === edit.parentId)) throw new Error("Missing parent");
    target!.parentId = edit.parentId;
  }
  const updated: LegacyMap = { ...parsed.map, nodes };
  if (edit.type === "rename-map") {
    if (!edit.title.trim()) throw new Error("Invalid map title");
    updated.title = edit.title.trim();
  }
  // Validate all invariants before returning anything to the caller.
  const block = /^\x60{3}agent-map[ \t]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/gm;
  const matches = [...original.matchAll(block)];
  if (matches.length !== 1 || matches[0].index === undefined) throw new Error("Ambiguous map");
  const match = matches[0];
  const replacement = "```agent-map\n" + JSON.stringify(updated, null, 2) + "\n```";
  const next = original.slice(0, match.index) + replacement + original.slice(match.index + match[0].length);
  readLegacyMap(next);
  return next;
}

/** Compare-before-write prevents overwriting edits from another plugin or device. */
export async function guardedLegacyWrite(
  read: () => Promise<string>,
  write: (next: string) => Promise<void>,
  expectedOriginal: string,
  edit: LegacyEdit
): Promise<string> {
  const next = patchLegacyMap(expectedOriginal, edit);
  const current = await read();
  if (current !== expectedOriginal) throw new Error("Map changed since it was opened; reload before editing");
  await write(next);
  return next;
}
