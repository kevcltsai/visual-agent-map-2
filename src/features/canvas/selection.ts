/**
 * MAP-06 multi-selection and branch operations. Pure: no DOM, no Obsidian, no vault I/O.
 * Bulk operations return `LegacyEdit[]` meant for a single `ViewController.edit` call so the
 * whole operation is one guarded write and one undo entry. Removal only touches map nodes;
 * note files are never deleted.
 */
import type { LegacyEdit } from "../../adapters/legacy-edit";
import type { LegacyNode } from "../../adapters/legacy-map";

export interface Selection { readonly ids: ReadonlySet<string>; readonly anchor: string | null; }

export function emptySelection(): Selection {
  return { ids: new Set<string>(), anchor: null };
}

/** Plain click selects only `id`; additive (Shift/Cmd) click toggles `id` in the selection. */
export function toggle(sel: Selection, id: string, additive: boolean): Selection {
  if (!additive) return { ids: new Set([id]), anchor: id };
  const ids = new Set(sel.ids);
  if (ids.has(id)) {
    ids.delete(id);
    const anchor = sel.anchor === id ? (ids.size ? [...ids][ids.size - 1] : null) : sel.anchor;
    return { ids, anchor };
  }
  ids.add(id);
  return { ids, anchor: id };
}

function childrenIndex(nodes: readonly LegacyNode[]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    const list = index.get(node.parentId) ?? [];
    list.push(node.id);
    index.set(node.parentId, list);
  }
  return index;
}

/** `rootId` and all its descendants (cycle-safe). Empty when `rootId` is not in the map. */
function branchIds(nodes: readonly LegacyNode[], rootId: string): Set<string> {
  const out = new Set<string>();
  if (!nodes.some(node => node.id === rootId)) return out;
  const children = childrenIndex(nodes);
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    for (const child of children.get(id) ?? []) stack.push(child);
  }
  return out;
}

export function selectBranch(nodes: readonly LegacyNode[], rootId: string): Selection {
  const ids = branchIds(nodes, rootId);
  return { ids, anchor: ids.size ? rootId : null };
}

/** Drops ids that no longer exist (e.g. after an external modify reloads the map). */
export function pruneSelection(sel: Selection, nodes: readonly LegacyNode[]): Selection {
  const present = new Set(nodes.map(node => node.id));
  const ids = new Set([...sel.ids].filter(id => present.has(id)));
  if (ids.size === sel.ids.size) return sel;
  const anchor = sel.anchor !== null && ids.has(sel.anchor) ? sel.anchor : (ids.size ? [...ids][ids.size - 1] : null);
  return { ids, anchor };
}

/** Selected, existing ids with no selected ancestor, in map order. */
function topLevelSelected(nodes: readonly LegacyNode[], sel: Selection): string[] {
  const byId = new Map(nodes.map(node => [node.id, node] as const));
  const out: string[] = [];
  for (const node of nodes) {
    if (!sel.ids.has(node.id)) continue;
    let parent = node.parentId;
    const seen = new Set<string>([node.id]);
    let covered = false;
    while (parent !== null && !seen.has(parent)) {
      if (sel.ids.has(parent)) { covered = true; break; }
      seen.add(parent);
      parent = byId.get(parent)?.parentId ?? null;
    }
    if (!covered) out.push(node.id);
  }
  return out;
}

/**
 * Moves every top-level selected branch under `parentId` (null = make roots). Subtree structure
 * inside the selection is preserved. Refuses (no edits) when the target is inside a selected
 * branch, which would create a cycle, or when nothing applicable is selected.
 */
export function bulkReparentEdits(
  nodes: readonly LegacyNode[], sel: Selection, parentId: string | null
): LegacyEdit[] | { error: "cycle" | "empty" | "missing-parent" } {
  const tops = topLevelSelected(nodes, sel);
  if (!tops.length) return { error: "empty" };
  if (parentId !== null) {
    if (!nodes.some(node => node.id === parentId)) return { error: "missing-parent" };
    for (const id of tops) if (branchIds(nodes, id).has(parentId)) return { error: "cycle" };
  }
  const byId = new Map(nodes.map(node => [node.id, node] as const));
  return tops
    .filter(id => byId.get(id)!.parentId !== parentId)
    .map(id => ({ type: "reparent", id, parentId } as LegacyEdit));
}

/**
 * Removes the selected map nodes (and, as `remove-node` does, their descendants). Only
 * top-level selected ids are emitted so later edits never reference an already-removed node.
 * This never deletes note files.
 */
export function bulkRemoveEdits(nodes: readonly LegacyNode[], sel: Selection): LegacyEdit[] {
  return topLevelSelected(nodes, sel).map(id => ({ type: "remove-node", id } as LegacyEdit));
}

/** View-only focus filter: the branch rooted at `rootId` plus its ancestors (for context). No write. */
export function focusBranchIds(nodes: readonly LegacyNode[], rootId: string): ReadonlySet<string> {
  const ids = branchIds(nodes, rootId);
  if (!ids.size) return ids;
  const byId = new Map(nodes.map(node => [node.id, node] as const));
  let parent = byId.get(rootId)!.parentId;
  while (parent !== null && !ids.has(parent) && byId.has(parent)) {
    ids.add(parent);
    parent = byId.get(parent)!.parentId;
  }
  return ids;
}
