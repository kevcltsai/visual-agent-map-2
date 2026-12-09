/**
 * Pure map actions: plan new topic notes and map keyboard input to actions.
 * No DOM, Obsidian or vault I/O. The view creates the note (create-only),
 * then applies the returned add-node edit through the guarded history.
 * If the edit fails, the created note must be left in place and reported.
 */
import type { LegacyDocument } from "../../adapters/legacy-map";
import type { LegacyEdit } from "../../adapters/legacy-edit";
import { placeNewNode } from "./canvas-model";

export interface NewTopicPlan {
  path: string;
  content: string;
  edit: Extract<LegacyEdit, { type: "add-node" }>;
}

const MAX_NAME = 120;

/** Strip characters illegal in Obsidian/OS file names and collapse whitespace. */
export function sanitizeNoteTitle(title: string): string {
  const cleaned = String(title ?? "")
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "")
    .trim();
  return cleaned.slice(0, MAX_NAME).trim();
}

function normalizeFolder(folder: string | undefined): string {
  const parts = String(folder ?? "").split("/").map(p => p.trim()).filter(p => p && p !== ".");
  if (parts.some(p => p === "..")) throw new Error("Invalid folder");
  return parts.join("/");
}

/** First path `folder/name.md`, `folder/name 2.md`, … that does not exist and is not used by the map. */
export function freeNotePath(name: string, folder: string, exists: (path: string) => boolean, taken: ReadonlySet<string> = new Set()): string {
  const prefix = folder ? folder + "/" : "";
  const used = (p: string) => exists(p) || taken.has(p.toLowerCase());
  for (let i = 1; i < 10000; i++) {
    const candidate = `${prefix}${name}${i === 1 ? "" : " " + i}.md`;
    if (!used(candidate)) return candidate;
  }
  throw new Error("No free note path");
}

export function planNewTopicNote(
  doc: LegacyDocument,
  parentId: string | null,
  title: string,
  exists: (path: string) => boolean,
  newId: () => string,
  folder?: string,
): NewTopicPlan {
  const name = sanitizeNoteTitle(title);
  if (!name) throw new Error("Topic title is empty");
  const nodes = doc.map.nodes;
  if (parentId !== null && !nodes.some(n => n.id === parentId)) throw new Error(`Unknown parent node: ${parentId}`);
  const taken = new Set(nodes.map(n => n.path.toLowerCase()));
  const path = freeNotePath(name, normalizeFolder(folder), exists, taken);
  const ids = new Set(nodes.map(n => n.id));
  let id = "";
  for (let i = 0; i < 100 && (!id || ids.has(id)); i++) id = String(newId() ?? "");
  if (!id || ids.has(id)) throw new Error("Could not allocate a unique node id");
  const pos = placeNewNode(nodes, parentId);
  const safeHeading = name.replace(/^([#>\-+*=]|\d+\.)/, "\\$1");
  return {
    path,
    content: `# ${safeHeading}\n`,
    edit: { type: "add-node", id, path, parentId, x: pos.x, y: pos.y },
  };
}

export type MapKeyAction = "undo" | "redo" | "remove" | "rename" | "open" | "nudge" | null;

/** Map a keyboard event to a map action. Never acts while the user is typing text. */
export function mapKeyAction(e: { key: string; mod: boolean; shift: boolean; editingText: boolean }): MapKeyAction {
  if (!e || e.editingText) return null;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.mod) {
    if (key === "z") return e.shift ? "redo" : "undo";
    if (key === "y" && !e.shift) return "redo";
    return null;
  }
  if (e.shift) return key.startsWith("Arrow") ? "nudge" : null;
  switch (key) {
    case "Delete":
    case "Backspace": return "remove";
    case "F2": return "rename";
    case "Enter": return "open";
    case "ArrowLeft": case "ArrowRight": case "ArrowUp": case "ArrowDown": return "nudge";
    default: return null;
  }
}
