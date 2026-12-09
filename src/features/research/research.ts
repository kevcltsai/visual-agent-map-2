import type { MapCommand, Topic, TopicId, TopicMap } from "../../domain/map";
import { completeWithRetry, throwIfAborted, type AgentProvider, type RetryOptions, type SourceRef } from "../agents/provider";

export interface ExpansionOptions {
  readonly count?: number;
  readonly language?: string;
  readonly newId: () => TopicId;
  readonly signal?: AbortSignal;
  readonly retry?: RetryOptions;
}

const MAX_TITLE = 200;

export function topicPath(map: TopicMap, topicId: TopicId): Topic[] {
  const byId = new Map(map.topics.map(t => [t.id, t] as const));
  const path: Topic[] = [];
  const seen = new Set<TopicId>();
  let cur = byId.get(topicId);
  if (!cur) throw new Error("Missing topic");
  while (cur && !seen.has(cur.id)) { seen.add(cur.id); path.unshift(cur); cur = cur.parentId === null ? undefined : byId.get(cur.parentId); }
  return path;
}

export function buildExpansionPrompt(map: TopicMap, topicId: TopicId, opts: { count?: number; language?: string; mode?: "expand" | "issue-tree" } = {}): { system: string; prompt: string } {
  const path = topicPath(map, topicId);
  const children = map.topics.filter(t => t.parentId === topicId).map(t => t.title);
  const count = clampCount(opts.count);
  const issue = opts.mode === "issue-tree";
  const system = issue
    ? "You decompose a problem into a MECE issue tree. Reply with a JSON array of short sub-issue strings only."
    : "You expand a mind-map topic into subtopics. Reply with a JSON array of short subtopic strings only.";
  const lines = [
    `Map: ${map.title}`,
    `Topic path: ${path.map(t => t.title).join(" > ")}`,
    children.length ? `Existing subtopics (do not repeat): ${children.join("; ")}` : "Existing subtopics: none",
    `Return up to ${count} items${opts.language ? ` in ${opts.language}` : ""}.`,
  ];
  return { system, prompt: lines.join("\n") };
}

function clampCount(count?: number): number {
  return Math.min(20, Math.max(1, Math.floor(count ?? 5)));
}

/** Parses a JSON array (optionally fenced) or bullet/numbered list into cleaned, de-duplicated titles. */
export function parseTitles(text: string, max = 20): string[] {
  const raw: string[] = [];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1] : text).trim();
  const arr = body.match(/\[[\s\S]*\]/);
  let parsed = false;
  if (arr) {
    try {
      const value: unknown = JSON.parse(arr[0]);
      if (Array.isArray(value)) { for (const v of value) if (typeof v === "string") raw.push(v); parsed = true; }
    } catch { /* fall through to line parsing */ }
  }
  if (!parsed) for (const line of body.split(/\r?\n/)) raw.push(line.replace(/^\s*(?:[-*+•]|\d+[.)])\s+/, ""));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    const title = r.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
    const key = title.toLocaleLowerCase();
    if (!title || seen.has(key)) continue;
    seen.add(key); out.push(title);
    if (out.length >= max) break;
  }
  return out;
}

/** Produces add-topic commands, skipping titles that already exist under the parent. */
export function planChildren(map: TopicMap, parentId: TopicId, titles: readonly string[], newId: () => TopicId): MapCommand[] {
  if (!map.topics.some(t => t.id === parentId)) throw new Error("Missing topic");
  const existing = new Set(map.topics.filter(t => t.parentId === parentId).map(t => t.title.toLocaleLowerCase()));
  const used = new Set(map.topics.map(t => t.id));
  const cmds: MapCommand[] = [];
  for (const title of titles) {
    const key = title.toLocaleLowerCase();
    if (existing.has(key)) continue;
    existing.add(key);
    const id = newId();
    if (!id.trim() || used.has(id)) throw new Error(`Id generator produced an invalid or duplicate id: ${id}`);
    used.add(id);
    cmds.push({ type: "add-topic", id, title, parentId });
  }
  return cmds;
}

/** Asks the provider for subtopics and returns commands to apply (the map itself is not mutated). */
export async function expandTopic(map: TopicMap, topicId: TopicId, provider: AgentProvider, opts: ExpansionOptions & { mode?: "expand" | "issue-tree" }): Promise<MapCommand[]> {
  const { system, prompt } = buildExpansionPrompt(map, topicId, opts);
  const result = await completeWithRetry(provider, { system, prompt, signal: opts.signal }, opts.retry);
  return planChildren(map, topicId, parseTitles(result.text, clampCount(opts.count)), opts.newId);
}

/** Builds an issue tree breadth-first to `depth` levels. Returns all commands; on failure the partial plan is discarded. */
export async function generateIssueTree(map: TopicMap, rootId: TopicId, provider: AgentProvider, opts: ExpansionOptions & { depth?: number; apply: (m: TopicMap, c: MapCommand) => TopicMap }): Promise<MapCommand[]> {
  const depth = Math.min(4, Math.max(1, Math.floor(opts.depth ?? 2)));
  let working = map;
  const all: MapCommand[] = [];
  let frontier: TopicId[] = [rootId];
  for (let level = 0; level < depth && frontier.length; level++) {
    const next: TopicId[] = [];
    for (const id of frontier) {
      throwIfAborted(opts.signal);
      const cmds = await expandTopic(working, id, provider, { ...opts, mode: "issue-tree" });
      for (const c of cmds) { working = opts.apply(working, c); all.push(c); if (c.type === "add-topic") next.push(c.id); }
    }
    frontier = next;
  }
  return all;
}

export interface ResearchNote { readonly topicId: TopicId; readonly summary: string; readonly sources: readonly SourceRef[]; }
export interface ResearchFailure { readonly topicId: TopicId; readonly error: string; }
export interface ResearchAllResult { readonly notes: ResearchNote[]; readonly failures: ResearchFailure[]; readonly cancelled: boolean; }

export function buildResearchPrompt(map: TopicMap, topicId: TopicId, language?: string): { system: string; prompt: string } {
  return {
    system: 'You research a topic. Reply with JSON {"summary": string, "sources": [{"title": string, "url": string}]}. Only cite sources you actually used.',
    prompt: `Map: ${map.title}\nTopic path: ${topicPath(map, topicId).map(t => t.title).join(" > ")}${language ? `\nWrite in ${language}.` : ""}`,
  };
}

export function safeSource(s: unknown): SourceRef | null {
  if (!s || typeof s !== "object") return null;
  const { title, url } = s as Record<string, unknown>;
  if (typeof url !== "string") return null;
  let parsed: URL;
  try { parsed = new URL(url.trim()); } catch { return null; }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const t = typeof title === "string" && title.trim() ? title.trim().slice(0, MAX_TITLE) : parsed.hostname;
  return { title: t, url: parsed.toString() };
}

/** Parses research output; merges provider-attributed sources with JSON-cited ones, dropping unsafe/duplicate URLs. */
export function parseResearch(text: string, providerSources: readonly SourceRef[] = []): { summary: string; sources: SourceRef[] } {
  let summary = text.trim();
  let cited: unknown[] = [];
  const obj = text.match(/\{[\s\S]*\}/);
  if (obj) {
    try {
      const v = JSON.parse(obj[0]) as Record<string, unknown>;
      if (typeof v.summary === "string") { summary = v.summary.trim(); if (Array.isArray(v.sources)) cited = v.sources; }
    } catch { /* plain text */ }
  }
  const sources: SourceRef[] = [];
  const seen = new Set<string>();
  for (const s of [...providerSources, ...cited]) {
    const ok = safeSource(s);
    if (ok && !seen.has(ok.url)) { seen.add(ok.url); sources.push(ok); }
  }
  return { summary, sources };
}

/** Researches every topic (or a subset) with bounded concurrency; per-topic failures don't abort the run. */
export const CALL_LIMIT_ERROR = "Provider call limit reached";

export interface ResearchAllOptions {
  topicIds?: readonly TopicId[]; concurrency?: number; language?: string; signal?: AbortSignal; retry?: RetryOptions;
  onProgress?: (done: number, total: number) => void;
  /** Hard cap on provider calls (including retries). Topics not reached are left unresearched and `limited` is set. */
  maxCalls?: number;
  /** Awaited after each successful topic, before the worker continues (e.g. to create a note incrementally). */
  onNote?: (note: ResearchNote) => void | Promise<void>;
}

export async function researchAll(map: TopicMap, provider: AgentProvider, opts: ResearchAllOptions = {}): Promise<ResearchAllResult & { limited?: boolean }> {
  const ids = opts.topicIds ? [...new Set(opts.topicIds)] : map.topics.map(t => t.id);
  for (const id of ids) if (!map.topics.some(t => t.id === id)) throw new Error(`Missing topic: ${id}`);
  const notes = new Map<TopicId, ResearchNote>();
  const failures: ResearchFailure[] = [];
  let cursor = 0, done = 0, calls = 0, limited = false;
  const max = opts.maxCalls === undefined ? Infinity : Math.max(0, Math.floor(opts.maxCalls));
  const limitedProvider: AgentProvider = max === Infinity ? provider : {
    id: provider.id,
    complete: request => {
      if (calls >= max) { limited = true; return Promise.reject(new Error(CALL_LIMIT_ERROR)); }
      calls++;
      return provider.complete(request);
    },
  } as AgentProvider;
  const worker = async () => {
    while (cursor < ids.length && !opts.signal?.aborted) {
      if (calls >= max) { if (cursor < ids.length) limited = true; break; }
      const id = ids[cursor++];
      try {
        const { system, prompt } = buildResearchPrompt(map, id, opts.language);
        const r = await completeWithRetry(limitedProvider, { system, prompt, signal: opts.signal }, opts.retry);
        const note: ResearchNote = { topicId: id, ...parseResearch(r.text, r.sources) };
        notes.set(id, note);
        if (opts.onNote && !opts.signal?.aborted) await opts.onNote(note);
      } catch (e) {
        if (e instanceof Error && e.message === CALL_LIMIT_ERROR) { limited = true; }
        else if (!opts.signal?.aborted) failures.push({ topicId: id, error: e instanceof Error ? e.message : String(e) });
      }
      opts.onProgress?.(++done, ids.length);
    }
  };
  const n = Math.min(Math.max(1, Math.floor(opts.concurrency ?? 3)), Math.max(1, ids.length));
  await Promise.all(Array.from({ length: n }, worker));
  return { notes: ids.flatMap(id => notes.get(id) ?? []), failures, cancelled: !!opts.signal?.aborted, ...(limited ? { limited } : {}) };
}
