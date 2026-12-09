import { topicLabel, type LegacyDocument, type LegacyNode } from "../../adapters/legacy-map";
import type { LegacyEdit } from "../../adapters/legacy-edit";
import { placeNewNode } from "../canvas/canvas-model";
import { completeWithRetry, type CompletionRequest } from "../agents/provider";
import { safeNoteName } from "./apply-expansion";
import { branchNodeIds, startBranchResearch, type ResearchDeps, type ResearchRun } from "./research-command";
import { isResearchNotePath } from "./research-notes";

/**
 * AI-04 issue tree: generate (one provider call) → review (user toggles) → create → optional Research all.
 * Invariants:
 * - nothing is written before `confirm()`; cancel during generate writes nothing;
 * - notes are create-only; paths that already exist (or appear concurrently) are reported, never rewritten;
 * - all created notes are linked with ONE `controller.edit` (one undo step); a failed link leaves notes in place;
 * - `researchAll()` researches only the nodes this session created; cancel keeps created notes.
 */

export type IssueLocale = "en" | "zh-TW" | "zh-CN";
export interface IssueNode { readonly key: string; readonly title: string; readonly parentKey: string | null; }
export type IssueTreeState = "idle" | "generating" | "review" | "creating" | "researching" | "done" | "cancelled" | "failed";

const LANG: Record<IssueLocale, string> = { en: "English", "zh-TW": "Traditional Chinese (Taiwan)", "zh-CN": "Simplified Chinese" };
const MAX_TITLE = 200;

export function buildIssueTreePrompt(doc: LegacyDocument, rootId: string, locale: IssueLocale = "en"): CompletionRequest {
  const nodes = doc.map.nodes;
  const root = nodes.find(n => n.id === rootId);
  if (!root) throw new Error("Missing topic");
  const path: string[] = [];
  const seen = new Set<string>();
  for (let cur: LegacyNode | undefined = root; cur && !seen.has(cur.id); cur = nodes.find(n => n.id === cur!.parentId)) {
    seen.add(cur.id); path.unshift(topicLabel(cur));
  }
  const children = nodes.filter(n => n.parentId === rootId && !isResearchNotePath(n.path)).map(topicLabel);
  return {
    system: "You decompose a problem into a MECE issue tree (at most 3 levels). Reply with JSON only: an array of "
      + '{"key": string, "title": string, "parent": string | null} where parent is another item\'s key or null for top-level sub-issues.',
    prompt: [
      `Map: ${doc.map.title}`,
      `Root issue path: ${path.join(" > ")}`,
      children.length ? `Existing sub-issues (do not repeat): ${children.join("; ")}` : "Existing sub-issues: none",
      `Write titles in ${LANG[locale] ?? LANG.en}.`,
    ].join("\n"),
  };
}

/** Parses flat `{key,title,parent}` items or nested `{title, children}` items. Untrusted input: strict validation. */
export function parseIssueTree(text: string, maxNodes = 40): { nodes: IssueNode[]; rejected: number } | { error: string } {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1] : text).trim();
  const arr = body.match(/\[[\s\S]*\]/);
  if (!arr) return { error: "No JSON array in reply" };
  let value: unknown;
  try { value = JSON.parse(arr[0]); } catch { return { error: "Malformed JSON" }; }
  if (!Array.isArray(value)) return { error: "Malformed JSON" };
  const raw: { key: string; title: string; parent: string | null }[] = [];
  let rejected = 0, auto = 0;
  const walk = (items: unknown[], parent: string | null, depth: number) => {
    for (const item of items) {
      if (!item || typeof item !== "object" || typeof (item as Record<string, unknown>).title !== "string") { rejected++; continue; }
      const r = item as Record<string, unknown>;
      const key = typeof r.key === "string" && r.key.trim() ? r.key.trim() : typeof r.key === "number" ? String(r.key) : `n${++auto}`;
      const p = parent ?? (typeof r.parent === "string" && r.parent.trim() ? r.parent.trim() : typeof r.parent === "number" ? String(r.parent) : null);
      raw.push({ key, title: String(r.title), parent: p });
      if (Array.isArray(r.children)) { if (depth < 4) walk(r.children, key, depth + 1); else rejected += r.children.length; }
    }
  };
  walk(value, null, 1);
  const byKey = new Map<string, { key: string; title: string; parent: string | null }>();
  const titles = new Set<string>();
  for (const r of raw) {
    const title = r.title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
    const tkey = title.toLocaleLowerCase();
    if (!title || !safeNoteName(title) || byKey.has(r.key) || titles.has(tkey)) { rejected++; continue; }
    titles.add(tkey); byKey.set(r.key, { ...r, title });
  }
  // Drop unknown parents, self-parents and cycles (with their descendants).
  const ok = new Map<string, boolean>();
  const valid = (key: string): boolean => {
    const trail = new Set<string>();
    let cur: string | null = key;
    while (cur !== null) {
      if (ok.has(cur)) { const v = ok.get(cur)!; for (const k of trail) ok.set(k, v); return v; }
      const item = byKey.get(cur);
      if (!item || trail.has(cur)) { for (const k of trail) ok.set(k, false); return false; }
      trail.add(cur); cur = item.parent;
    }
    for (const k of trail) ok.set(k, true);
    return true;
  };
  const nodes: IssueNode[] = [];
  const emitted = new Set<string>();
  const pending = [...byKey.values()].filter(r => { const v = valid(r.key); if (!v) rejected++; return v; });
  // Parents before children.
  while (pending.length) {
    const i = pending.findIndex(r => r.parent === null || emitted.has(r.parent));
    if (i < 0) { rejected += pending.length; break; }
    const r = pending.splice(i, 1)[0];
    if (nodes.length >= maxNodes) { rejected++; continue; }
    if (r.parent !== null && !emitted.has(r.parent)) { rejected++; continue; }
    nodes.push({ key: r.key, title: r.title, parentKey: r.parent }); emitted.add(r.key);
  }
  if (nodes.length === 0) return { error: "No usable issues in reply" };
  return { nodes, rejected };
}

export type IssueMessageKey = "commandName" | "generating" | "noIssues" | "failed" | "created" | "conflict" | "cancelled" | "existingPath" | "create" | "researchAll" | "review";
export const ISSUE_TREE_MESSAGES: Readonly<Record<IssueLocale, Readonly<Record<IssueMessageKey, string>>>> = {
  en: {
    commandName: "Build issue tree with AI…", generating: "Building issue tree…", noIssues: "The AI returned no usable issues.",
    failed: "Issue tree failed: {error}", created: "Issue tree: {created} notes created and linked, {skipped} skipped.",
    conflict: "The map changed on disk; issue notes were kept but not linked.", cancelled: "Issue tree cancelled.",
    existingPath: "Skipped existing note: {path}",
    create: "Create notes", researchAll: "Research all created", review: "Select the issues to create as notes.",
  },
  "zh-TW": {
    commandName: "以 AI 建立議題樹…", generating: "正在建立議題樹…", noIssues: "AI 沒有回傳可用的議題。",
    failed: "議題樹失敗：{error}", created: "議題樹：已建立並連結 {created} 篇筆記，略過 {skipped} 個。",
    conflict: "地圖已在磁碟上變更；議題筆記已保留但未連結。", cancelled: "已取消議題樹。",
    existingPath: "已略過既有筆記：{path}",
    create: "建立筆記", researchAll: "研究全部已建立項目", review: "請選擇要建立為筆記的議題。",
  },
  "zh-CN": {
    commandName: "用 AI 构建议题树…", generating: "正在构建议题树…", noIssues: "AI 没有返回可用的议题。",
    failed: "议题树失败：{error}", created: "议题树：已创建并链接 {created} 篇笔记，跳过 {skipped} 个。",
    conflict: "地图已在磁盘上更改；议题笔记已保留但未链接。", cancelled: "已取消议题树。",
    existingPath: "已跳过现有笔记：{path}",
    create: "创建笔记", researchAll: "研究全部已创建项目", review: "请选择要创建为笔记的议题。",
  },
};

export function issueTreeTranslate(locale: IssueLocale = "en"): (key: string, vars?: Record<string, string | number>) => string {
  return (key, vars = {}) => {
    const raw = (ISSUE_TREE_MESSAGES[locale] as Record<string, string>)[key] ?? (ISSUE_TREE_MESSAGES.en as Record<string, string>)[key] ?? key;
    return raw.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
  };
}

export interface IssueTreeResult {
  readonly created: string[]; readonly existing: string[]; readonly failed: string[];
  readonly nodeIds: string[]; readonly linkStatus: "linked" | "conflict" | "none";
}

export interface IssueTreeSession {
  readonly state: IssueTreeState;
  readonly nodes: readonly IssueNode[];
  readonly selected: ReadonlySet<string>;
  readonly error: string | null;
  readonly rejected: number;
  generate(): Promise<void>;
  toggle(key: string): void;
  confirm(): Promise<IssueTreeResult>;
  researchAll(): ResearchRun | null;
  cancel(): void;
}

export type IssueTreeDeps = ResearchDeps & { rootId: string; locale?: IssueLocale; maxNodes?: number;
  /** Issue-tree messages; defaults to `issueTreeTranslate(locale)`. */ it?: (key: string, vars?: Record<string, string | number>) => string; };

function message(e: unknown): string { return e instanceof Error ? e.message : String(e); }

export function createIssueTreeSession(deps: IssueTreeDeps): IssueTreeSession {
  const it = deps.it ?? issueTreeTranslate(deps.locale ?? "en");
  const notify = (m: string) => deps.access.notify(m);
  let state: IssueTreeState = "idle";
  let nodes: IssueNode[] = [];
  let selected = new Set<string>();
  let error: string | null = null;
  let rejected = 0;
  let abort: AbortController | null = null;
  let run: ResearchRun | null = null;
  let createdIds: string[] = [];
  const descendants = (key: string): string[] => {
    const out = [key];
    for (let i = 0; i < out.length; i++) for (const n of nodes) if (n.parentKey === out[i]) out.push(n.key);
    return out;
  };
  const session: IssueTreeSession = {
    get state() { return state; }, get nodes() { return nodes; }, get selected() { return selected; },
    get error() { return error; }, get rejected() { return rejected; },
    async generate() {
      if (state !== "idle" && state !== "failed") return;
      const doc = deps.access.doc();
      if (!doc || !deps.access.controller()) { deps.access.notify(deps.t("noMap")); state = "failed"; error = "noMap"; return; }
      if (!doc.map.nodes.some(n => n.id === deps.rootId)) { state = "failed"; error = "Missing topic"; return; }
      const provider = deps.provider();
      if (!provider) { notify(deps.t("noProvider")); state = "failed"; error = "noProvider"; return; }
      state = "generating"; error = null;
      const ac = abort = new AbortController();
      notify(it("generating"));
      try {
        const req = buildIssueTreePrompt(doc, deps.rootId, deps.locale ?? "en");
        const res = await completeWithRetry(provider, { ...req, signal: ac.signal });
        if (ac.signal.aborted || state !== "generating") return;
        const parsed = parseIssueTree(res.text, deps.maxNodes ?? 40);
        if ("error" in parsed) { state = "failed"; error = parsed.error; notify(it("noIssues")); return; }
        nodes = parsed.nodes; rejected = parsed.rejected; selected = new Set(nodes.map(n => n.key)); state = "review";
      } catch (e) {
        if (ac.signal.aborted || state !== "generating") return;
        state = "failed"; error = message(e); notify(it("failed", { error: error }));
      }
    },
    toggle(key) {
      if (state !== "review" || !nodes.some(n => n.key === key)) return;
      const next = new Set(selected);
      if (next.has(key)) for (const k of descendants(key)) next.delete(k);
      else {
        // Selecting a child also selects its ancestors so the tree stays connected.
        for (let cur: IssueNode | undefined = nodes.find(n => n.key === key); cur; cur = nodes.find(n => n.key === cur!.parentKey)) next.add(cur.key);
      }
      selected = next;
    },
    async confirm() {
      const none: IssueTreeResult = { created: [], existing: [], failed: [], nodeIds: [], linkStatus: "none" };
      if (state !== "review") return none;
      const doc = deps.access.doc(), controller = deps.access.controller();
      if (!doc || !controller) { notify(deps.t("noMap")); return none; }
      if (controller.busy) { notify(deps.t("busy")); return none; }
      const root = doc.map.nodes.find(n => n.id === deps.rootId);
      if (!root) { state = "failed"; error = "Missing topic"; return none; }
      state = "creating";
      const folder = root.path.includes("/") ? root.path.slice(0, root.path.lastIndexOf("/") + 1) : "";
      const taken = new Set(doc.map.nodes.map(n => n.path.toLowerCase()));
      const used = new Set(doc.map.nodes.map(n => n.id));
      const stamp = Date.now().toString(36);
      let seq = 0;
      const newId = deps.newId ?? (() => `issue-${stamp}-${(++seq).toString(36)}`);
      const nextId = () => { let id = newId(); while (!id.trim() || used.has(id)) id = newId(); used.add(id); return id; };
      const layout: Pick<LegacyNode, "id" | "parentId" | "x" | "y">[] = doc.map.nodes.map(n => ({ id: n.id, parentId: n.parentId, x: n.x, y: n.y }));
      const idOf = new Map<string, string>();
      const created: string[] = [], existing: string[] = [], failed: string[] = [];
      const edits: LegacyEdit[] = [];
      for (const n of nodes) {
        if (!selected.has(n.key)) continue;
        const parentId = n.parentKey === null ? deps.rootId : idOf.get(n.parentKey);
        if (!parentId) { failed.push(n.title); continue; } // ancestor was not created
        const name = safeNoteName(n.title);
        const path = `${folder}${name}.md`;
        if (taken.has(path.toLowerCase()) || deps.exists(path)) { existing.push(path); notify(it("existingPath", { path })); continue; }
        try { await deps.createNote(path, `# ${n.title.replace(/\[\[|\]\]/g, " ")}\n`); }
        catch { if (deps.exists(path)) { existing.push(path); notify(it("existingPath", { path })); } else failed.push(n.title); continue; }
        taken.add(path.toLowerCase()); created.push(path);
        const id = nextId();
        const at = placeNewNode(layout, parentId);
        layout.push({ id, parentId, x: at.x, y: at.y });
        idOf.set(n.key, id);
        edits.push({ type: "add-node", id, path, parentId, x: at.x, y: at.y });
      }
      let linkStatus: IssueTreeResult["linkStatus"] = "none";
      if (edits.length) {
        const ok = await controller.edit(edits).catch(() => false);
        linkStatus = ok ? "linked" : "conflict";
        if (!ok) notify(it("conflict"));
      }
      createdIds = linkStatus === "linked" ? edits.map(e => (e as { id: string }).id) : [];
      notify(it("created", { created: createdIds.length, skipped: existing.length + failed.length }));
      state = "done";
      return { created, existing, failed, nodeIds: createdIds, linkStatus };
    },
    researchAll() {
      if (state !== "done" || createdIds.length === 0 || run) return null;
      const doc = deps.access.doc();
      const live = doc ? new Set(branchNodeIds(doc.map.nodes, deps.rootId)) : new Set<string>();
      const ids = createdIds.filter(id => live.has(id));
      if (!ids.length) return null;
      const r = startBranchResearch(deps, deps.rootId, ids);
      if (!r) return null;
      run = r; state = "researching";
      void r.result.then(() => { if (state === "researching") state = "done"; }, () => { if (state === "researching") state = "failed"; });
      return r;
    },
    cancel() {
      if (state === "generating") { abort?.abort(); state = "cancelled"; notify(it("cancelled")); }
      else if (state === "review" || state === "idle") { state = "cancelled"; }
      else if (state === "researching") { run?.cancel(); state = "cancelled"; }
    },
  };
  return session;
}
