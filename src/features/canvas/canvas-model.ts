/**
 * Pure canvas geometry and interaction model. No DOM, Obsidian, or vault I/O:
 * the view feeds pointer/wheel input in and gets layout or a single LegacyEdit out.
 */
import type { LegacyNode } from "../../adapters/legacy-map";

export const CARD_WIDTH = 240;
export const CARD_HEIGHT = 60;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2.5;
/** Pointer travel (screen px) below which a press is a click, not a drag. */
export const DRAG_THRESHOLD = 4;

export interface Viewport { readonly x: number; readonly y: number; readonly zoom: number; }
export interface Point { readonly x: number; readonly y: number; }

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** Normalises possibly-invalid stored viewport data into a usable one. */
export function sanitizeViewport(value: Partial<Viewport> | null | undefined): Viewport {
  const x = Number.isFinite(value?.x) ? Number(value?.x) : 0;
  const y = Number.isFinite(value?.y) ? Number(value?.y) : 0;
  return { x, y, zoom: clampZoom(Number.isFinite(value?.zoom) ? Number(value?.zoom) : 1) };
}

/** Converts a screen point (relative to the viewport element) to map coordinates. */
export function screenToMap(view: Viewport, screen: Point): Point {
  return { x: (screen.x - view.x) / view.zoom, y: (screen.y - view.y) / view.zoom };
}

export function pan(view: Viewport, dx: number, dy: number): Viewport {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return view;
  return { ...view, x: view.x + dx, y: view.y + dy };
}

/** Zooms by `factor` keeping the map point under `anchor` (screen px) fixed. */
export function zoomAt(view: Viewport, anchor: Point, factor: number): Viewport {
  if (!Number.isFinite(factor) || factor <= 0) return view;
  const zoom = clampZoom(view.zoom * factor);
  if (zoom === view.zoom) return view;
  const m = screenToMap(view, anchor);
  return { x: anchor.x - m.x * zoom, y: anchor.y - m.y * zoom, zoom };
}

/** Viewport that fits all nodes into a screen of the given size (with padding). */
export function fitToNodes(nodes: readonly Pick<LegacyNode, "x" | "y">[], width: number, height: number, padding = 40): Viewport {
  if (!nodes.length || width <= 0 || height <= 0) return { x: padding, y: padding, zoom: 1 };
  const minX = Math.min(...nodes.map(n => n.x)), minY = Math.min(...nodes.map(n => n.y));
  const maxX = Math.max(...nodes.map(n => n.x + CARD_WIDTH)), maxY = Math.max(...nodes.map(n => n.y + CARD_HEIGHT));
  const zoom = clampZoom(Math.min(1, (width - 2 * padding) / (maxX - minX), (height - 2 * padding) / (maxY - minY)));
  const x = (width - (maxX - minX) * zoom) / 2 - minX * zoom;
  const y = (height - (maxY - minY) * zoom) / 2 - minY * zoom;
  return { x, y, zoom };
}

/**
 * Nodes that should be drawn: descendants of collapsed nodes are hidden, the collapsed
 * node itself stays visible. Orphans (missing parent) and cycles are treated as roots/visible
 * so malformed legacy data never makes a node silently disappear.
 */
export function visibleNodes<T extends Pick<LegacyNode, "id" | "parentId" | "collapsed">>(nodes: readonly T[]): T[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const hidden = (node: T): boolean => {
    const seen = new Set<string>([node.id]);
    let parentId = node.parentId;
    while (parentId !== null) {
      if (seen.has(parentId)) return false;
      seen.add(parentId);
      const parent = byId.get(parentId);
      if (!parent) return false;
      if (parent.collapsed) return true;
      parentId = parent.parentId;
    }
    return false;
  };
  return nodes.filter(n => !hidden(n));
}

/** Number of direct + indirect descendants (cycle safe). */
export function descendantCount(nodes: readonly Pick<LegacyNode, "id" | "parentId">[], id: string): number {
  const found = new Set<string>([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of nodes) if (n.parentId !== null && found.has(n.parentId) && !found.has(n.id)) { found.add(n.id); changed = true; }
  }
  return found.size - 1;
}

/** Bezier connector from the right edge of parent to the left edge of child (map coordinates). */
export function edgePath(parent: Point, child: Point): string {
  const x1 = parent.x + CARD_WIDTH, y1 = parent.y + CARD_HEIGHT / 2;
  const x2 = child.x, y2 = child.y + CARD_HEIGHT / 2;
  const mid = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
}

export interface Edge { readonly parentId: string; readonly childId: string; readonly d: string; }

export function edgesFor(nodes: readonly Pick<LegacyNode, "id" | "parentId" | "x" | "y">[]): Edge[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const edges: Edge[] = [];
  for (const n of nodes) {
    const parent = n.parentId === null ? undefined : byId.get(n.parentId);
    if (parent) edges.push({ parentId: parent.id, childId: n.id, d: edgePath(parent, n) });
  }
  return edges;
}

/** In-progress drag of a single node. Screen deltas are divided by zoom. */
export interface DragState {
  readonly id: string;
  readonly origin: Point;
  readonly startScreen: Point;
  readonly current: Point;
  readonly moved: boolean;
}

export function beginDrag(node: Pick<LegacyNode, "id" | "x" | "y">, screen: Point): DragState {
  return { id: node.id, origin: { x: node.x, y: node.y }, startScreen: screen, current: { x: node.x, y: node.y }, moved: false };
}

export function updateDrag(drag: DragState, screen: Point, zoom: number, grid = 0): DragState {
  const dx = screen.x - drag.startScreen.x, dy = screen.y - drag.startScreen.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return drag;
  const moved = drag.moved || Math.hypot(dx, dy) >= DRAG_THRESHOLD;
  if (!moved) return drag;
  const z = clampZoom(zoom);
  const snap = (v: number) => grid > 0 ? Math.round(v / grid) * grid : Math.round(v);
  return { ...drag, moved, current: { x: snap(drag.origin.x + dx / z), y: snap(drag.origin.y + dy / z) } };
}

/** The single edit to persist when the drag ends, or null for a click / no-op drag. */
export function finishDrag(drag: DragState): { type: "move"; id: string; x: number; y: number } | null {
  if (!drag.moved) return null;
  if (drag.current.x === drag.origin.x && drag.current.y === drag.origin.y) return null;
  return { type: "move", id: drag.id, x: drag.current.x, y: drag.current.y };
}

/** Keyboard nudge for an accessible move without a pointer. */
export function nudge(node: Pick<LegacyNode, "id" | "x" | "y">, key: string, step = 20): { type: "move"; id: string; x: number; y: number } | null {
  const d: Record<string, Point> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
  const delta = d[key];
  return delta ? { type: "move", id: node.id, x: node.x + delta.x, y: node.y + delta.y } : null;
}

/** Position for a new node: to the right of the parent (below existing siblings) or right of all roots. */
export function placeNewNode(nodes: readonly Pick<LegacyNode, "id" | "parentId" | "x" | "y">[], parentId: string | null): Point {
  const parent = parentId === null ? undefined : nodes.find(n => n.id === parentId);
  if (!parent) {
    return nodes.length ? { x: Math.max(...nodes.map(n => n.x)) + CARD_WIDTH + 60, y: 0 } : { x: 0, y: 0 };
  }
  const siblings = nodes.filter(n => n.parentId === parent.id);
  const y = siblings.length ? Math.max(...siblings.map(n => n.y)) + CARD_HEIGHT + 30 : parent.y;
  return { x: parent.x + CARD_WIDTH + 80, y };
}
