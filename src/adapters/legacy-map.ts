export interface LegacyNode {
  id: string; path: string; parentId: string | null; x: number; y: number; collapsed: boolean;
  [key: string]: unknown;
}
export interface LegacyMap {
  version: 1; id: string; title: string; nodes: LegacyNode[];
  viewport: { x: number; y: number; zoom: number };
  [key: string]: unknown;
}
export interface LegacyDocument { readonly original: string; readonly map: LegacyMap; }
/** Display label for a node: note basename without a trailing .md, falling back to the id. */
export function topicLabel(node: Pick<LegacyNode, "id" | "path">): string {
  const base = node.path.split("/").pop() ?? "";
  return base.replace(/\.md$/i, "").trim() || node.id;
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function finite(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value); }
function nonempty(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0; }
export function readLegacyMap(markdown: string): LegacyDocument {
  const blocks = [...markdown.matchAll(/^\x60{3}agent-map[ \t]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/gm)];
  if (blocks.length !== 1) throw new Error("Expected exactly one agent-map block");
  const data: unknown = JSON.parse(blocks[0][1]);
  if (!record(data) || data.version !== 1 || !nonempty(data.id) || !nonempty(data.title) || !Array.isArray(data.nodes)) throw new Error("Unsupported map document");
  const viewport = data.viewport;
  // Upstream sample maps may omit viewport; legacy VAM defaults to x=40, y=40, zoom=1.
  if (viewport === undefined) data.viewport = { x: 40, y: 40, zoom: 1 };
  else if (!record(viewport) || !finite(viewport.x) || !finite(viewport.y) || !finite(viewport.zoom) || viewport.zoom <= 0) throw new Error("Invalid viewport");
  const parents = new Map<string, string | null>();
  for (const node of data.nodes) {
    if (!record(node) || !nonempty(node.id) || !nonempty(node.path) || !(node.parentId === null || nonempty(node.parentId)) || !finite(node.x) || !finite(node.y) || typeof node.collapsed !== "boolean") throw new Error("Invalid node");
    if (parents.has(node.id)) throw new Error("Duplicate node");
    parents.set(node.id, node.parentId);
  }
  for (const id of parents.keys()) {
    const seen = new Set<string>();
    let cursor: string | null = id;
    while (cursor !== null) {
      if (seen.has(cursor)) throw new Error("Parent cycle");
      seen.add(cursor);
      const parent = parents.get(cursor);
      if (parent === undefined) throw new Error("Missing parent");
      cursor = parent;
    }
  }
  return { original: markdown, map: data as unknown as LegacyMap };
}

/**
 * Hidden-hypothesis / AIM hidden nodes (DATA-04, additive). A node is hidden when it carries
 * `hidden: true` or `aimHidden: true`, or when any ancestor is hidden. Hidden nodes stay in the
 * document untouched (their unknown fields are never rewritten); callers simply skip them when
 * rendering. The flag names are provisional: no authentic VAM 1.x hidden-hypothesis sample has
 * been audited yet, so this behavior remains unverified against 1.x.
 */
export function isHiddenFlag(node: LegacyNode): boolean {
  return node.hidden === true || node.aimHidden === true;
}

export function hiddenNodeIds(map: LegacyMap): Set<string> {
  const byId = new Map(map.nodes.map(n => [n.id, n] as const));
  const hidden = new Set<string>();
  for (const node of map.nodes) {
    let cursor: LegacyNode | undefined = node;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      if (isHiddenFlag(cursor)) { hidden.add(node.id); break; }
      cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId);
    }
  }
  return hidden;
}

/** Nodes that should be rendered: every node that is not hidden (document order preserved). */
export function visibleNodes(map: LegacyMap): LegacyNode[] {
  const hidden = hiddenNodeIds(map);
  return map.nodes.filter(n => !hidden.has(n.id));
}
