/**
 * MAP-05 / CHAT-01: pure "edit map with instruction" planning.
 *
 * Builds the provider prompt and turns a provider reply into a validated `LegacyEdit[]`.
 * Pure: no Obsidian, DOM, filesystem or SDK. Every accepted edit is replayed through
 * `patchLegacyMap` against the running text, so the plan is exactly what `ViewController.edit`
 * will apply. Removing a topic only removes it from the map (`remove-node`); note files are never
 * touched by any edit kind.
 */
import { patchLegacyMap, type LegacyEdit } from "../../adapters/legacy-edit";
import { readLegacyMap, topicLabel, type LegacyDocument, type LegacyNode } from "../../adapters/legacy-map";

export interface ChatPlan {
  readonly summary: string;
  readonly edits: readonly LegacyEdit[];
  readonly rejected: readonly { raw: unknown; reason: string }[];
}

export interface ParseChatPlanOptions {
  /** Maximum accepted edits (default 50); the tail beyond it is rejected. */
  readonly maxEdits?: number;
  /** Id generator for new topics (default: deterministic `chat-<n>` avoiding existing ids). */
  readonly newId?: () => string;
}

const MAX_TITLE = 120;

export function buildChatPrompt(doc: LegacyDocument, focusId: string | null, instruction: string, language?: string): { system: string; prompt: string } {
  const lines = doc.map.nodes.map(n => `- id=${JSON.stringify(n.id)} parent=${JSON.stringify(n.parentId)} title=${JSON.stringify(topicLabel(n))}${n.collapsed ? " collapsed" : ""}`);
  const focus = focusId && doc.map.nodes.some(n => n.id === focusId) ? `Focused topic id: ${JSON.stringify(focusId)}\n` : "";
  const system = [
    "You edit a mind map. Reply with ONLY a JSON object, no prose, no code fences:",
    '{"summary": string, "edits": [op, ...]}',
    "Allowed ops:",
    '{"op":"add","title":string,"parentId":string|null}',
    '{"op":"reparent","id":string,"parentId":string|null}',
    '{"op":"remove","id":string}  (removes the topic and its subtree from the map only; notes are kept)',
    '{"op":"collapse","id":string,"collapsed":boolean}',
    '{"op":"rename-map","title":string}',
    "Refer only to ids listed in the map; new topics cannot be referenced in the same reply.",
    language ? `Write titles and the summary in language: ${language}.` : "",
  ].filter(Boolean).join("\n");
  const prompt = `Map title: ${JSON.stringify(doc.map.title)}\nTopics:\n${lines.join("\n")}\n${focus}Instruction: ${instruction.trim()}`;
  return { system, prompt };
}

/** Extracts the first JSON object from a reply (tolerates code fences and surrounding prose). */
function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced ? fenced[1] : text).trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("No JSON object in reply");
  return JSON.parse(body.slice(start, end + 1));
}

function record(v: unknown): v is Record<string, unknown> { return typeof v === "object" && v !== null && !Array.isArray(v); }
function str(v: unknown): v is string { return typeof v === "string" && v.trim().length > 0; }

/** Safe note basename: strips path separators, wiki/markdown syntax and control characters. */
export function safeTopicTitle(title: string): string {
  return title.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, MAX_TITLE).trim();
}

function dirOf(path: string): string { const i = path.lastIndexOf("/"); return i < 0 ? "" : path.slice(0, i + 1); }

export function parseChatPlan(doc: LegacyDocument, replyText: string, opts: ParseChatPlanOptions = {}): ChatPlan {
  const maxEdits = Math.max(0, Math.floor(opts.maxEdits ?? 50));
  let data: unknown;
  try { data = extractJson(replyText); }
  catch (error) { return { summary: "", edits: [], rejected: [{ raw: replyText, reason: "malformed: " + (error instanceof Error ? error.message : String(error)) }] }; }
  if (!record(data) || !Array.isArray(data.edits)) return { summary: "", edits: [], rejected: [{ raw: data, reason: "malformed: missing edits array" }] };
  const summary = typeof data.summary === "string" ? data.summary.trim().slice(0, 2000) : "";

  const ids = new Set(doc.map.nodes.map(n => n.id));
  const paths = new Set(doc.map.nodes.map(n => n.path.toLowerCase()));
  let counter = 0;
  const newId = opts.newId ?? (() => { let id: string; do id = `chat-${++counter}`; while (ids.has(id)); return id; });
  const childCount = new Map<string | null, number>();

  let text = doc.original;
  const edits: LegacyEdit[] = [];
  const rejected: { raw: unknown; reason: string }[] = [];
  const nodesNow = (): LegacyNode[] => readLegacyMap(text).map.nodes;

  for (const raw of data.edits) {
    if (edits.length >= maxEdits) { rejected.push({ raw, reason: "too many edits" }); continue; }
    if (!record(raw)) { rejected.push({ raw, reason: "not an object" }); continue; }
    const op = raw.op ?? raw.type;
    let edit: LegacyEdit | null = null;
    let reason = "";
    if (op === "add" || op === "add-node") {
      const title = str(raw.title) ? safeTopicTitle(raw.title) : "";
      const parentId = raw.parentId === null || raw.parentId === undefined ? null : raw.parentId;
      if (!title) reason = "missing title";
      else if (parentId !== null && (typeof parentId !== "string" || !ids.has(parentId))) reason = "unknown parent id";
      else {
        const nodes = nodesNow();
        const parent = parentId === null ? undefined : nodes.find(n => n.id === parentId);
        const anchor = parent ?? nodes.find(n => n.parentId === null) ?? nodes[0];
        let path = dirOf(anchor?.path ?? "") + title + ".md";
        for (let i = 2; paths.has(path.toLowerCase()); i++) path = dirOf(anchor?.path ?? "") + `${title} ${i}.md`;
        const k = childCount.get(parentId) ?? nodes.filter(n => n.parentId === parentId).length;
        childCount.set(parentId, k + 1);
        const x = (parent?.x ?? anchor?.x ?? 0) + (parent ? 260 : 0);
        const y = (parent?.y ?? anchor?.y ?? 0) + 90 * k;
        edit = { type: "add-node", id: newId(), path, parentId, x, y };
      }
    } else if (op === "reparent") {
      if (!str(raw.id) || !ids.has(raw.id)) reason = "unknown node id";
      else if (raw.parentId !== null && (typeof raw.parentId !== "string" || !ids.has(raw.parentId))) reason = "unknown parent id";
      else edit = { type: "reparent", id: raw.id, parentId: raw.parentId as string | null };
    } else if (op === "remove" || op === "remove-node" || op === "remove-from-map") {
      if (!str(raw.id) || !ids.has(raw.id)) reason = "unknown node id";
      else edit = { type: "remove-node", id: raw.id };
    } else if (op === "collapse") {
      if (!str(raw.id) || !ids.has(raw.id)) reason = "unknown node id";
      else if (typeof raw.collapsed !== "boolean") reason = "collapsed must be boolean";
      else edit = { type: "collapse", id: raw.id, collapsed: raw.collapsed };
    } else if (op === "rename-map") {
      const title = str(raw.title) ? raw.title.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, MAX_TITLE) : "";
      if (!title) reason = "missing title"; else edit = { type: "rename-map", title };
    } else reason = "unsupported op";

    if (!edit) { rejected.push({ raw, reason }); continue; }
    try {
      text = patchLegacyMap(text, edit);
    } catch (error) {
      rejected.push({ raw, reason: "invalid: " + (error instanceof Error ? error.message : String(error)) });
      continue;
    }
    edits.push(edit);
    if (edit.type === "add-node") { ids.add(edit.id); paths.add(edit.path.toLowerCase()); }
    if (edit.type === "remove-node") {
      const present = new Set(nodesNow().map(n => n.id));
      for (const id of [...ids]) if (!present.has(id)) ids.delete(id);
    }
  }
  return { summary, edits, rejected };
}
