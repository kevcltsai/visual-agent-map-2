import type { LegacyEdit } from "../../adapters/legacy-edit";
import { topicLabel, type LegacyNode } from "../../adapters/legacy-map";
import { legacyToTopicMap } from "../../adapters/legacy-topic-map";
import type { ActiveMapAccess, CommandHost } from "../canvas/command-host";
import type { AgentProvider } from "../agents/provider";
import { researchAll, type ResearchAllResult } from "./research";
import { isResearchNotePath, planResearchNotePath, renderResearchNote } from "./research-notes";

/**
 * "Research branch" (AI-03, AI-04, AI-09 call limit).
 * Invariants:
 * - no provider call without a provider (consent) or without an open map;
 * - every provider call carries the run's AbortSignal and the run is capped by `maxCalls`;
 * - research notes are create-only (`createNote` must fail on existing paths) and never deleted;
 * - topics that already have a linked research note are not re-researched and are reported;
 * - Map.md is only written through `controller().edit`, as ONE batch (one undo step), and
 *   only when the run was not cancelled. Cancelled runs keep (and report) notes already created.
 */

export const RESEARCH_COMMAND_ID = "research-branch";

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

export type ResearchMessageKey = "commandName" | "noMap" | "noSelection" | "busy" | "noProvider" | "running"
  | "done" | "cancelled" | "limited" | "conflict" | "nothing";

export const RESEARCH_MESSAGES: Readonly<Record<"en" | "zh-TW" | "zh-CN", Readonly<Record<ResearchMessageKey, string>>>> = {
  en: {
    commandName: "Research branch with AI…", noMap: "Open a map first.", noSelection: "Select a topic to research.",
    busy: "The map is saving; try again in a moment.", noProvider: "AI provider is disabled. Enable a local CLI provider in settings.",
    running: "Researching {count} topics…", done: "Research done: {created} notes created, {linked} linked, {failed} failed, {existing} already researched.",
    cancelled: "Research cancelled; kept {created} notes (not linked).", limited: "Stopped at the provider call limit ({max}).",
    conflict: "The map changed on disk; research notes were kept but not linked.", nothing: "Every topic in this branch already has research.",
  },
  "zh-TW": {
    commandName: "以 AI 研究分支…", noMap: "請先開啟一張地圖。", noSelection: "請選擇要研究的主題。",
    busy: "地圖正在儲存，請稍後再試。", noProvider: "AI 提供者已停用。請在設定中啟用本機 CLI 提供者。",
    running: "正在研究 {count} 個主題…", done: "研究完成：建立 {created} 篇筆記、連結 {linked} 個、失敗 {failed} 個、{existing} 個已有研究。",
    cancelled: "已取消研究；保留 {created} 篇筆記（未連結）。", limited: "已達提供者呼叫上限（{max}）而停止。",
    conflict: "地圖已在磁碟上變更；研究筆記已保留但未連結。", nothing: "此分支的每個主題都已有研究。",
  },
  "zh-CN": {
    commandName: "用 AI 研究分支…", noMap: "请先打开一张地图。", noSelection: "请选择要研究的主题。",
    busy: "地图正在保存，请稍后再试。", noProvider: "AI 提供者已停用。请在设置中启用本地 CLI 提供者。",
    running: "正在研究 {count} 个主题…", done: "研究完成：创建 {created} 篇笔记、链接 {linked} 个、失败 {failed} 个、{existing} 个已有研究。",
    cancelled: "已取消研究；保留 {created} 篇笔记（未链接）。", limited: "已达提供者调用上限（{max}）而停止。",
    conflict: "地图已在磁盘上更改；研究笔记已保留但未链接。", nothing: "此分支的每个主题都已有研究。",
  },
};

export function researchTranslate(locale: "en" | "zh-TW" | "zh-CN" = "en"): Translate {
  return (key, vars = {}) => {
    const table = RESEARCH_MESSAGES[locale] as Record<string, string>;
    const raw = table[key] ?? (RESEARCH_MESSAGES.en as Record<string, string>)[key] ?? key;
    return raw.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
  };
}

export interface ResearchDeps {
  access: ActiveMapAccess;
  provider: () => AgentProvider | null;
  exists(p: string): boolean;
  /** Must be create-only: reject when the path exists. */
  createNote(p: string, content: string): Promise<void>;
  t: Translate;
  /** Provider call cap per run (default 20). */
  maxCalls?: number;
  concurrency?: number;
  language?: string;
  now?: () => Date;
  newId?: () => string;
  onProgress?: (done: number, total: number) => void;
}

export type BranchResearchResult = ResearchAllResult & {
  created: string[]; linked: number; existing: string[]; limited: boolean;
  linkStatus: "linked" | "conflict" | "skipped" | "none";
};

export interface ResearchRun { readonly topicIds: readonly string[]; readonly result: Promise<BranchResearchResult>; cancel(): void; }

/** Root plus descendants (cycle-safe), in breadth-first order. */
export function branchNodeIds(nodes: readonly LegacyNode[], rootId: string): string[] {
  if (!nodes.some(n => n.id === rootId)) return [];
  const out = [rootId], seen = new Set(out);
  for (let i = 0; i < out.length; i++) {
    for (const n of nodes) if (n.parentId === out[i] && !seen.has(n.id)) { seen.add(n.id); out.push(n.id); }
  }
  return out;
}

/** `only` (optional) restricts the run to these node ids within the branch (e.g. nodes just created by the issue tree). */
export function startBranchResearch(deps: ResearchDeps, rootNodeId: string, only?: readonly string[]): ResearchRun | null {
  const { access, t } = deps;
  const doc = access.doc(), mapPath = access.mapPath(), controller = access.controller();
  if (!doc || !mapPath || !controller) { access.notify(t("noMap")); return null; }
  if (controller.busy) { access.notify(t("busy")); return null; }
  const nodes = doc.map.nodes;
  const allow = only ? new Set(only) : null;
  const branch = branchNodeIds(nodes, rootNodeId)
    .filter(id => !allow || allow.has(id))
    .filter(id => !isResearchNotePath(nodes.find(n => n.id === id)!.path));
  if (branch.length === 0) { access.notify(t("noSelection")); return null; }
  const provider = deps.provider();
  if (!provider) { access.notify(t("noProvider")); return null; }

  const existing: string[] = [];
  const todo = branch.filter(id => {
    const prior = nodes.find(n => n.parentId === id && isResearchNotePath(n.path));
    if (prior) existing.push(prior.path);
    return !prior;
  });
  const abort = new AbortController();
  const maxCalls = deps.maxCalls ?? 20;
  const usedIds = new Set(nodes.map(n => n.id));
  const newId = deps.newId ?? (() => { let i = 0; const stamp = Date.now().toString(36); return () => `research-${stamp}-${++i}`; })();
  const nextId = () => { let id = newId(); while (usedIds.has(id)) id = newId(); usedIds.add(id); return id; };
  const planned = new Set<string>();
  const created: string[] = [];
  const links: { topicId: string; path: string }[] = [];
  const createFailures: { topicId: string; error: string }[] = [];
  const now = deps.now ?? (() => new Date());

  const result = (async (): Promise<BranchResearchResult> => {
    const empty = { created, linked: 0, existing, limited: false };
    if (todo.length === 0) {
      access.notify(t("nothing"));
      return { notes: [], failures: [], cancelled: false, ...empty, linkStatus: "none" };
    }
    access.notify(t("running", { count: todo.length }));
    const map = legacyToTopicMap(doc.map);
    const run = await researchAll(map, provider, {
      topicIds: todo, signal: abort.signal, maxCalls, concurrency: deps.concurrency, language: deps.language,
      onProgress: deps.onProgress,
      onNote: async note => {
        const node = nodes.find(n => n.id === note.topicId)!;
        const title = topicLabel(node);
        const path = planResearchNotePath(mapPath, title, p => planned.has(p) || deps.exists(p));
        planned.add(path);
        try {
          await deps.createNote(path, renderResearchNote(title, note, now().toISOString()));
          created.push(path);
          links.push({ topicId: note.topicId, path });
        } catch (e) {
          createFailures.push({ topicId: note.topicId, error: e instanceof Error ? e.message : String(e) });
        }
      },
    });
    const failures = [...run.failures, ...createFailures];
    const limited = run.limited === true;
    const base = { ...run, failures, created, existing, limited };
    if (run.cancelled) {
      access.notify(t("cancelled", { created: created.length }));
      return { ...base, linked: 0, linkStatus: "skipped" };
    }
    let linked = 0;
    let linkStatus: BranchResearchResult["linkStatus"] = "none";
    if (links.length) {
      const edits: LegacyEdit[] = links.map(({ topicId, path }) => {
        const parent = nodes.find(n => n.id === topicId)!;
        const siblings = nodes.filter(n => n.parentId === topicId).length;
        return { type: "add-node", id: nextId(), path, parentId: topicId, x: parent.x + 260, y: parent.y + 70 * siblings };
      });
      const ok = await controller.edit(edits).catch(() => false);
      if (ok) { linked = edits.length; linkStatus = "linked"; }
      else { linkStatus = "conflict"; access.notify(t("conflict")); }
    }
    if (limited) access.notify(t("limited", { max: maxCalls }));
    access.notify(t("done", { created: created.length, linked, failed: failures.length, existing: existing.length }));
    return { ...base, linked, linkStatus };
  })();
  return { topicIds: todo, result, cancel: () => abort.abort() };
}

export function registerResearchCommand(host: CommandHost, deps: ResearchDeps, pickRoot: () => string | null,
  onStart?: (run: ResearchRun) => void): void {
  host.addCommand({
    id: RESEARCH_COMMAND_ID,
    name: deps.t("commandName"),
    callback: () => {
      if (!deps.access.doc()) { deps.access.notify(deps.t("noMap")); return; }
      const root = pickRoot();
      if (!root) { deps.access.notify(deps.t("noSelection")); return; }
      const run = startBranchResearch(deps, root);
      if (run) { onStart?.(run); void run.result.catch(e => deps.access.notify(String(e instanceof Error ? e.message : e))); }
    },
  });
}
