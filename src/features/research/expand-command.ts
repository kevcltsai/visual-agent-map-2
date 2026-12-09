import type { LegacyDocument } from "../../adapters/legacy-map";
import type { LegacyEdit } from "../../adapters/legacy-edit";
import type { AgentProvider } from "../agents/provider";
import { createExpandController, NO_PROVIDER_ERROR, type ExpandController } from "./expand-controller";
import type { ExpandApplyResult } from "./expand-apply";
import type { ExpandOptions } from "./expand-session";
import { reviewItems } from "./expand-session";

export { NO_PROVIDER_ERROR };

/**
 * Framework-free wiring for the "Expand topic…" command (AI-02).
 * The Obsidian modal (src/ui/expand-modal.ts, owned by integration) is a thin
 * `ExpandSurface`: it renders `ExpandView` and forwards toggle/confirm/close here.
 * Invariants: no provider call without a provider (consent), no vault write before
 * Confirm, notes are create-only and never deleted, Map.md is only written through
 * `controller().edit` (one guarded batch → one undo entry).
 */

export const EXPAND_COMMAND_ID = "expand-topic";

export type ExpandLocale = "en" | "zh-TW" | "zh-CN";
export type ExpandMessageKey =
  | "commandName" | "title" | "noMap" | "noSelection" | "busy" | "noProvider" | "requesting"
  | "review" | "confirm" | "cancel" | "nothingSelected" | "applying" | "applied" | "partial"
  | "conflict" | "failed" | "cancelled" | "keptNotes" | "skippedNotes";

export const EXPAND_MESSAGES: Readonly<Record<ExpandLocale, Readonly<Record<ExpandMessageKey, string>>>> = {
  en: {
    commandName: "Expand topic with AI…", title: "Expand topic", noMap: "Open a map first.",
    noSelection: "Select a topic to expand.", busy: "The map is saving; try again in a moment.",
    noProvider: NO_PROVIDER_ERROR, requesting: "Asking the AI provider for subtopics…",
    review: "Choose the subtopics to add.", confirm: "Add selected", cancel: "Cancel",
    nothingSelected: "Select at least one subtopic.", applying: "Creating notes and updating the map…",
    applied: "Added {count} subtopics.", partial: "Added {count} subtopics; some were skipped.",
    conflict: "The map changed on disk; the new notes were kept but not linked.",
    failed: "Expansion failed: {error}", cancelled: "Expansion cancelled.",
    keptNotes: "Kept notes: {paths}", skippedNotes: "Skipped: {paths}",
  },
  "zh-TW": {
    commandName: "以 AI 展開主題…", title: "展開主題", noMap: "請先開啟一張地圖。",
    noSelection: "請選擇要展開的主題。", busy: "地圖正在儲存，請稍後再試。",
    noProvider: "AI 提供者已停用。請在設定中啟用本機 CLI 提供者。", requesting: "正在向 AI 提供者請求子主題…",
    review: "請選擇要加入的子主題。", confirm: "加入所選", cancel: "取消",
    nothingSelected: "請至少選擇一個子主題。", applying: "正在建立筆記並更新地圖…",
    applied: "已加入 {count} 個子主題。", partial: "已加入 {count} 個子主題；部分已略過。",
    conflict: "地圖已在磁碟上變更；新筆記已保留但未連結。",
    failed: "展開失敗：{error}", cancelled: "已取消展開。",
    keptNotes: "保留的筆記：{paths}", skippedNotes: "已略過：{paths}",
  },
  "zh-CN": {
    commandName: "用 AI 展开主题…", title: "展开主题", noMap: "请先打开一张地图。",
    noSelection: "请选择要展开的主题。", busy: "地图正在保存，请稍后再试。",
    noProvider: "AI 提供者已停用。请在设置中启用本地 CLI 提供者。", requesting: "正在向 AI 提供者请求子主题…",
    review: "请选择要添加的子主题。", confirm: "添加所选", cancel: "取消",
    nothingSelected: "请至少选择一个子主题。", applying: "正在创建笔记并更新地图…",
    applied: "已添加 {count} 个子主题。", partial: "已添加 {count} 个子主题；部分已跳过。",
    conflict: "地图已在磁盘上更改；新笔记已保留但未链接。",
    failed: "展开失败：{error}", cancelled: "已取消展开。",
    keptNotes: "保留的笔记：{paths}", skippedNotes: "已跳过：{paths}",
  },
};

export function expandMessage(locale: string | undefined, key: ExpandMessageKey, vars: Record<string, string | number> = {}): string {
  const table = EXPAND_MESSAGES[(locale as ExpandLocale)] ?? EXPAND_MESSAGES.en;
  return (table[key] ?? EXPAND_MESSAGES.en[key]).replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** Structurally compatible with src/ui/command-host.ts `CommandHost` (no Obsidian import here). */
export interface ExpandCommandHost {
  addCommand(cmd: { id: string; name: string; callback: () => void }): void;
}

export interface ExpandMapController {
  readonly busy?: boolean;
  edit(edits: readonly LegacyEdit[]): Promise<boolean>;
}

/** Structurally compatible with the spec's `ExpandDeps extends ActiveMapAccess`. */
export interface ExpandDeps {
  doc(): LegacyDocument | null;
  mapPath(): string | null;
  controller(): ExpandMapController | null;
  notify(msg: string): void;
  provider(): AgentProvider | null;
  selectedNodeId(): string | null;
  exists(path: string): boolean | Promise<boolean>;
  /** Must be create-only. */
  createNote(path: string, content: string): Promise<void>;
  locale?(): string;
}

export type ExpandViewStatus = "loading" | "review" | "applying" | "done" | "error" | "cancelled";
export interface ExpandRow { readonly index: number; readonly title: string; readonly path: string; readonly selected: boolean; }
export interface ExpandView {
  readonly title: string;
  readonly status: ExpandViewStatus;
  readonly message: string;
  readonly rows: readonly ExpandRow[];
  readonly canConfirm: boolean;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  /** Notes created and kept (never deleted), listed after partial/conflict/failure. */
  readonly kept: readonly string[];
}

/** What the modal implements. `close` is called by the flow after a successful apply. */
export interface ExpandSurface {
  render(view: ExpandView): void;
  close(): void;
}

export interface ExpandFlow {
  view(): ExpandView;
  begin(): Promise<ExpandView>;
  toggle(index: number): ExpandView;
  confirm(): Promise<ExpandApplyResult | null>;
  /** Idempotent; called from the modal's onClose. Aborts any in-flight request. */
  close(): void;
  readonly controller: ExpandController;
}

interface Target { doc: LegacyDocument; parentId: string; }

/** Checks preconditions without calling the provider. Returns null (after notifying) when blocked. */
export function expandPreflight(deps: ExpandDeps): Target | null {
  const t = (k: ExpandMessageKey) => expandMessage(deps.locale?.(), k);
  const doc = deps.doc(), ctl = deps.controller();
  if (!doc || !ctl || !deps.mapPath()) { deps.notify(t("noMap")); return null; }
  if (ctl.busy) { deps.notify(t("busy")); return null; }
  const parentId = deps.selectedNodeId();
  if (!parentId || !doc.map.nodes.some(n => n.id === parentId)) { deps.notify(t("noSelection")); return null; }
  let p: AgentProvider | null = null;
  try { p = deps.provider(); } catch { p = null; }
  if (!p) { deps.notify(t("noProvider")); return null; }
  return { doc, parentId };
}

export function createExpandFlow(deps: ExpandDeps, target: Target, surface: ExpandSurface | null = null,
  opts: Omit<ExpandOptions, "exists"> = {}): ExpandFlow {
  const locale = deps.locale?.();
  const t = (k: ExpandMessageKey, v?: Record<string, string | number>) => expandMessage(locale, k, v);
  const syncExists = (p: string) => { try { const r = deps.exists(p); return r === true; } catch { return true; } };
  const controller = createExpandController(() => deps.provider(), { ...opts, exists: syncExists });
  let closed = false;
  let applying = false;
  let override: { status: ExpandViewStatus; message: string; kept: string[] } | null = null;

  const build = (): ExpandView => {
    const s = controller.state();
    const rows = reviewItems(s).map((r, index) => ({ index, ...r }));
    let status: ExpandViewStatus, message: string;
    if (override) ({ status, message } = override);
    else if (applying) { status = "applying"; message = t("applying"); }
    else if (s.phase === "requesting" || s.phase === "idle") { status = "loading"; message = t("requesting"); }
    else if (s.phase === "review") {
      status = "review"; message = rows.some(r => r.selected) ? t("review") : t("nothingSelected");
    } else if (s.phase === "cancelled") { status = "cancelled"; message = t("cancelled"); }
    else { status = "error"; message = s.error === NO_PROVIDER_ERROR ? t("noProvider") : t("failed", { error: s.error }); }
    return {
      title: t("title"), status, message, rows: status === "review" ? rows : [],
      canConfirm: status === "review" && !applying && rows.some(r => r.selected),
      confirmLabel: t("confirm"), cancelLabel: t("cancel"), kept: override?.kept ?? [],
    };
  };
  const emit = () => { const v = build(); if (!closed) surface?.render(v); return v; };

  return {
    controller,
    view: build,
    async begin() {
      emit();
      await controller.start(target.doc, target.parentId);
      return emit();
    },
    toggle(index) {
      if (!applying && !override) controller.toggle(index);
      return emit();
    },
    async confirm() {
      if (closed || applying || override || !build().canConfirm) return null;
      const ctl = deps.controller();
      if (!ctl || ctl.busy) { deps.notify(t(ctl ? "busy" : "noMap")); return null; }
      applying = true;
      emit();
      let result: ExpandApplyResult;
      try {
        result = await controller.confirm({
          exists: deps.exists,
          create: (p, c) => deps.createNote(p, c),
          applyEdits: async e => { const c = deps.controller(); return c ? c.edit(e) : false; },
        });
      } finally { applying = false; }
      const n = result.created.length;
      const keptMsg = n ? " " + t("keptNotes", { paths: result.created.join(", ") }) : "";
      const skipMsg = result.skipped.length ? " " + t("skippedNotes", { paths: result.skipped.join(", ") }) : "";
      switch (result.status) {
        case "applied":
          deps.notify(t("applied", { count: n }));
          override = { status: "done", message: t("applied", { count: n }), kept: [] };
          emit();
          if (!closed) { closed = true; surface?.close(); }
          return result;
        case "partial": override = { status: "done", message: t("partial", { count: n }) + skipMsg, kept: result.created }; break;
        case "conflict": override = { status: "error", message: t("conflict") + keptMsg, kept: result.created }; break;
        case "cancelled": override = { status: "cancelled", message: t("cancelled") + keptMsg, kept: result.created }; break;
        default: override = { status: "error", message: t("failed", { error: result.error ?? result.status }) + keptMsg + skipMsg, kept: result.created };
      }
      deps.notify(override.message);
      emit();
      return result;
    },
    close() {
      if (closed) return;
      closed = true;
      controller.cancel();
    },
  };
}

/**
 * Registers command "expand-topic". `openSurface` is supplied by the UI layer: it opens the
 * modal, wires its buttons to the flow and calls `flow.close()` from `onClose`.
 */
export function registerExpandCommand(host: ExpandCommandHost, deps: ExpandDeps,
  openSurface: (flow: ExpandFlow) => ExpandSurface, opts: Omit<ExpandOptions, "exists"> = {}): void {
  host.addCommand({
    id: EXPAND_COMMAND_ID,
    name: expandMessage(deps.locale?.(), "commandName"),
    callback: () => { void runExpandCommand(deps, openSurface, opts); },
  });
}

/** Command body, exported for tests. Resolves to the flow, or null when preflight blocked. */
export async function runExpandCommand(deps: ExpandDeps, openSurface: (flow: ExpandFlow) => ExpandSurface,
  opts: Omit<ExpandOptions, "exists"> = {}): Promise<ExpandFlow | null> {
  const target = expandPreflight(deps);
  if (!target) return null;
  let surface: ExpandSurface | null = null;
  const flow = createExpandFlow(deps, target, { render: v => surface?.render(v), close: () => surface?.close() }, opts);
  surface = openSurface(flow);
  await flow.begin();
  return flow;
}
