import { readLegacyMap, type LegacyMap, type LegacyNode } from "./legacy-map";

/** A pure edit of an existing legacy document. No vault I/O, no implicit migration. */
export type LegacyEdit =
  | { type: "move"; id: string; x: number; y: number }
  | { type: "collapse"; id: string; collapsed: boolean }
  | { type: "reparent"; id: string; parentId: string | null }
  | { type: "rename-map"; title: string }
  | { type: "add-node"; id: string; path: string; parentId: string | null; x: number; y: number }
  | { type: "remove-node"; id: string };

function finite(value: number): boolean { return Number.isFinite(value); }

export function patchLegacyMap(original: string, edit: LegacyEdit): string {
  const parsed = readLegacyMap(original);
  const nodes: LegacyNode[] = parsed.map.nodes.map(node => ({ ...node }));
  const target = edit.type === "rename-map" || edit.type === "add-node" ? undefined : nodes.find(node => node.id === edit.id);
  if (edit.type !== "rename-map" && edit.type !== "add-node" && !target) throw new Error("Missing topic");
  if (edit.type === "add-node") {
    if (!edit.id.trim() || !edit.path.trim() || nodes.some(node => node.id === edit.id)) throw new Error("Invalid or duplicate node");
    if (!finite(edit.x) || !finite(edit.y)) throw new Error("Invalid coordinates");
    if (edit.parentId !== null && !nodes.some(node => node.id === edit.parentId)) throw new Error("Missing parent");
    nodes.push({ id: edit.id, path: edit.path, parentId: edit.parentId, x: edit.x, y: edit.y, collapsed: false });
  } else if (edit.type === "remove-node") {
    const removed = new Set([edit.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const node of nodes) if (node.parentId && removed.has(node.parentId) && !removed.has(node.id)) { removed.add(node.id); changed = true; }
    }
    for (let i = nodes.length - 1; i >= 0; i--) if (removed.has(nodes[i].id)) nodes.splice(i, 1);
  } else if (edit.type === "move") {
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

/**
 * Applies several edits as one all-or-nothing transformation. Each step is validated by
 * `patchLegacyMap`; if any edit is invalid the whole batch throws and the caller writes nothing.
 * An empty batch returns the original text unchanged.
 */
export function patchLegacyMapBatch(original: string, edits: readonly LegacyEdit[]): string {
  readLegacyMap(original);
  let next = original;
  edits.forEach((edit, index) => {
    try {
      next = patchLegacyMap(next, edit);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Batch edit ${index + 1} of ${edits.length} failed: ${message}`);
    }
  });
  return next;
}
