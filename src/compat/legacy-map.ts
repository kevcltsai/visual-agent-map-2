/** Read-only legacy VAM Map.md adapter. Never normalizes or writes a legacy file. */
export interface LegacyMapSnapshot {
  readonly id: string;
  readonly title: string;
  readonly nodes: readonly LegacyNode[];
  readonly raw: Readonly<Record<string, unknown>>;
}
export interface LegacyNode { readonly id: string; readonly parentId: string | null; readonly title?: string; readonly x?: number; readonly y?: number; }
const BLOCK = /```agent-map[ \t]*\r?\n([\s\S]*?)\r?\n```/;
export function readLegacyMap(markdown: string): LegacyMapSnapshot {
  const match = BLOCK.exec(markdown);
  if (!match) throw new Error("Missing agent-map code fence");
  let value: unknown;
  try { value = JSON.parse(match[1]); } catch { throw new Error("Invalid agent-map JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid map document");
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1 || typeof raw.id !== "string" || !raw.id.trim() || typeof raw.title !== "string" || !Array.isArray(raw.nodes)) throw new Error("Unsupported legacy map structure");
  const nodes: LegacyNode[] = [];
  const ids = new Set<string>();
  for (const candidate of raw.nodes) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new Error("Invalid legacy node");
    const node = candidate as Record<string, unknown>;
    if (typeof node.id !== "string" || !node.id || ids.has(node.id)) throw new Error("Invalid or duplicate legacy node id");
    if (node.parentId !== null && node.parentId !== undefined && typeof node.parentId !== "string") throw new Error("Invalid legacy parent");
    ids.add(node.id);
    nodes.push({ id: node.id, parentId: (node.parentId as string | undefined) ?? null, ...(typeof node.title === "string" ? { title: node.title } : {}), ...(typeof node.x === "number" ? { x: node.x } : {}), ...(typeof node.y === "number" ? { y: node.y } : {}) });
  }
  // This adapter intentionally keeps raw extension fields unchanged for future compatibility work.
  return { id: raw.id, title: raw.title, nodes, raw };
}
