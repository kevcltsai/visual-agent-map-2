import { topicLabel, type LegacyDocument, type LegacyNode } from "../../adapters/legacy-map";
import type { LegacyEdit } from "../../adapters/legacy-edit";
import { legacyToTopicMap } from "../../adapters/legacy-topic-map";
import { placeNewNode } from "../canvas/canvas-model";
import { completeWithRetry, type AgentProvider, type RetryOptions } from "../agents/provider";
import { buildExpansionPrompt, parseTitles } from "./research";

export interface LegacyExpansionPlan {
  /** Notes to create (create-only) before the edits are applied. */
  readonly notes: { path: string; content: string }[];
  /** add-node edits, in order; apply as one batch. */
  readonly edits: LegacyEdit[];
  /** Titles skipped as duplicates of existing children or of each other. */
  readonly skipped: string[];
}

/** Strips characters illegal in Obsidian/OS file names; collapses whitespace. */
export function safeNoteName(title: string): string {
  return title.replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 120).trim();
}

function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/**
 * Pure plan turning AI titles into new notes plus add-node edits under `parentId`.
 * Never picks an existing path; skips titles matching existing children or each other.
 */
export function planLegacyExpansion(doc: LegacyDocument, parentId: string, titles: readonly string[],
  exists: (p: string) => boolean, newId: () => string): LegacyExpansionPlan {
  const parent = doc.map.nodes.find(n => n.id === parentId);
  if (!parent) throw new Error("Missing parent topic");
  const folder = dirname(parent.path);
  const seen = new Set(doc.map.nodes.filter(n => n.parentId === parentId).map(n => topicLabel(n).toLowerCase()));
  const taken = new Set(doc.map.nodes.map(n => n.path.toLowerCase()));
  const ids = new Set(doc.map.nodes.map(n => n.id));
  const nodes: Pick<LegacyNode, "id" | "parentId" | "x" | "y">[] = doc.map.nodes.map(n => ({ id: n.id, parentId: n.parentId, x: n.x, y: n.y }));
  const notes: { path: string; content: string }[] = [];
  const edits: LegacyEdit[] = [];
  const skipped: string[] = [];
  for (const raw of titles) {
    const title = raw.replace(/\s+/g, " ").trim();
    const name = safeNoteName(title);
    if (!name || seen.has(name.toLowerCase()) || seen.has(title.toLowerCase())) { if (title) skipped.push(title); continue; }
    seen.add(name.toLowerCase()); seen.add(title.toLowerCase());
    let path = "";
    for (let n = 1; n < 1000; n++) {
      const candidate = (folder ? folder + "/" : "") + name + (n === 1 ? "" : " " + n) + ".md";
      if (!taken.has(candidate.toLowerCase()) && !exists(candidate)) { path = candidate; break; }
    }
    if (!path) throw new Error("No free note name for " + name);
    taken.add(path.toLowerCase());
    const id = newId();
    if (!id.trim() || ids.has(id)) throw new Error("Invalid or duplicate node id");
    ids.add(id);
    const at = placeNewNode(nodes, parentId);
    nodes.push({ id, parentId, x: at.x, y: at.y });
    notes.push({ path, content: `# ${title}\n` });
    edits.push({ type: "add-node", id, path, parentId, x: at.x, y: at.y });
  }
  return { notes, edits, skipped };
}

/** Asks the provider for subtopic titles of a legacy node. Does not touch the vault. */
export async function suggestLegacyExpansion(doc: LegacyDocument, parentId: string, provider: AgentProvider,
  opts: { count?: number; language?: string; mode?: "expand" | "issue-tree"; signal?: AbortSignal; retry?: RetryOptions } = {}): Promise<string[]> {
  const map = legacyToTopicMap(doc.map);
  const { system, prompt } = buildExpansionPrompt(map, parentId, opts);
  const res = await completeWithRetry(provider, { system, prompt, signal: opts.signal }, opts.retry);
  return parseTitles(res.text, Math.max(1, Math.min(20, opts.count ?? 6)));
}
