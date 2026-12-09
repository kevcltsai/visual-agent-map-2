/**
 * MAP-05 / CHAT-01 / CHAT-02: "Edit map with instruction" flow (map chat v0).
 *
 * ask → provider reply → validated plan (preview) → confirm applies it through
 * `ViewController.edit` as ONE undo step. `undoTurn` reverts a reply only when nothing changed
 * since it was applied. No direct vault access; pure apart from injected ports.
 */
import type { AgentProvider } from "../agents/provider";
import { buildChatPrompt, parseChatPlan, type ChatPlan } from "./chat-plan";
import type { ActiveMapAccess, CommandHost } from "./command-host";
import type { LaneCatalog } from "./i18n";

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

export const MAP_CHAT_COMMAND_ID = "edit-map-with-instruction";

export interface ChatTurn { readonly id: string; readonly instruction: string; readonly plan: ChatPlan; readonly appliedText: string | null; }

export interface MapChatDeps {
  access: ActiveMapAccess;
  provider: () => AgentProvider | null;
  t: Translate;
  /** Optional language hint passed to the provider prompt. */
  language?: string;
  /** Optional currently selected topic id used as focus. */
  focusId?: () => string | null;
  /** Optional disk reader; when given, undoTurn also requires disk === turn.appliedText. */
  readDisk?: () => Promise<string>;
}

export interface MapChatFlow {
  readonly pending: ChatPlan | null;
  readonly turns: readonly ChatTurn[];
  ask(instruction: string, signal: AbortSignal): Promise<ChatPlan | null>;
  confirm(): Promise<boolean>;
  undoTurn(turnId: string): Promise<boolean>;
  cancel(): void;
}

export const MAP_CHAT_MESSAGES: LaneCatalog = {
  en: {
    "mapChat.command": "Edit map with instruction",
    "mapChat.noMap": "Open a mind map first.",
    "mapChat.noProvider": "No AI provider is enabled. Enable one in VAM settings.",
    "mapChat.emptyInstruction": "Type an instruction first.",
    "mapChat.failed": "AI request failed: {error}",
    "mapChat.noEdits": "The reply contained no applicable edits.",
    "mapChat.busy": "The map is busy saving; try again.",
    "mapChat.stale": "The map changed since this plan was made; ask again.",
    "mapChat.notApplied": "The edits were not applied.",
    "mapChat.applied": "Applied {count} edits.",
    "mapChat.undone": "Reply undone.",
    "mapChat.undoRefused": "Cannot undo this reply: the map changed after it was applied.",
    "mapChat.placeholder": "Describe how to change the map…",
    "mapChat.ask": "Ask",
    "mapChat.apply": "Apply",
    "mapChat.undo": "Undo reply",
    "mapChat.close": "Close",
    "mapChat.rejected": "{count} proposed edits were rejected.",
  },
  "zh-TW": {
    "mapChat.command": "以指令編輯導圖",
    "mapChat.noMap": "請先開啟心智圖。",
    "mapChat.noProvider": "尚未啟用 AI 提供者，請在 VAM 設定中啟用。",
    "mapChat.emptyInstruction": "請先輸入指令。",
    "mapChat.failed": "AI 請求失敗：{error}",
    "mapChat.noEdits": "回覆中沒有可套用的編輯。",
    "mapChat.busy": "導圖正在儲存，請稍後再試。",
    "mapChat.stale": "此計畫建立後導圖已變更，請重新詢問。",
    "mapChat.notApplied": "編輯未套用。",
    "mapChat.applied": "已套用 {count} 項編輯。",
    "mapChat.undone": "已復原此回覆。",
    "mapChat.undoRefused": "無法復原此回覆：套用後導圖已有變更。",
    "mapChat.placeholder": "描述要如何修改導圖…",
    "mapChat.ask": "詢問",
    "mapChat.apply": "套用",
    "mapChat.undo": "復原此回覆",
    "mapChat.close": "關閉",
    "mapChat.rejected": "已拒絕 {count} 項建議編輯。",
  },
  "zh-CN": {
    "mapChat.command": "用指令编辑导图",
    "mapChat.noMap": "请先打开思维导图。",
    "mapChat.noProvider": "尚未启用 AI 提供者，请在 VAM 设置中启用。",
    "mapChat.emptyInstruction": "请先输入指令。",
    "mapChat.failed": "AI 请求失败：{error}",
    "mapChat.noEdits": "回复中没有可应用的编辑。",
    "mapChat.busy": "导图正在保存，请稍后再试。",
    "mapChat.stale": "此计划创建后导图已变更，请重新询问。",
    "mapChat.notApplied": "编辑未应用。",
    "mapChat.applied": "已应用 {count} 项编辑。",
    "mapChat.undone": "已撤销此回复。",
    "mapChat.undoRefused": "无法撤销此回复：应用后导图已有变更。",
    "mapChat.placeholder": "描述要如何修改导图…",
    "mapChat.ask": "询问",
    "mapChat.apply": "应用",
    "mapChat.undo": "撤销此回复",
    "mapChat.close": "关闭",
    "mapChat.rejected": "已拒绝 {count} 项建议编辑。",
  },
};

export function createMapChatFlow(deps: MapChatDeps): MapChatFlow {
  const { access, t } = deps;
  let pending: { plan: ChatPlan; instruction: string; base: string; mapPath: string | null } | null = null;
  let controller: AbortController | null = null;
  let seq = 0;
  const turns: ChatTurn[] = [];
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

  return {
    get pending() { return pending?.plan ?? null; },
    get turns() { return turns; },

    async ask(instruction, signal) {
      pending = null;
      const doc = access.doc();
      const view = access.controller();
      if (!doc || !view?.session) { access.notify(t("mapChat.noMap")); return null; }
      if (!instruction.trim()) { access.notify(t("mapChat.emptyInstruction")); return null; }
      const provider = deps.provider();
      if (!provider) { access.notify(t("mapChat.noProvider")); return null; }
      const local = new AbortController();
      controller = local;
      const abort = () => local.abort();
      if (signal.aborted) return null;
      signal.addEventListener("abort", abort, { once: true });
      const base = doc.original;
      const mapPath = access.mapPath();
      try {
        const { system, prompt } = buildChatPrompt(doc, deps.focusId?.() ?? null, instruction, deps.language);
        const reply = await provider.complete({ system, prompt, signal: local.signal });
        if (local.signal.aborted) return null;
        const plan = parseChatPlan(doc, reply.text);
        pending = { plan, instruction, base, mapPath };
        if (plan.edits.length === 0) access.notify(t("mapChat.noEdits"));
        return plan;
      } catch (error) {
        if (!local.signal.aborted) access.notify(t("mapChat.failed", { error: message(error) }));
        return null;
      } finally {
        signal.removeEventListener("abort", abort);
        if (controller === local) controller = null;
      }
    },

    async confirm() {
      const p = pending;
      if (!p || p.plan.edits.length === 0) return false;
      const view = access.controller();
      if (!view?.session) { access.notify(t("mapChat.noMap")); return false; }
      if (view.busy) { access.notify(t("mapChat.busy")); return false; }
      if (view.session.history.present !== p.base || access.mapPath() !== p.mapPath) {
        pending = null;
        access.notify(t("mapChat.stale"));
        return false;
      }
      const ok = await view.edit(p.plan.edits);
      if (!ok) { access.notify(t("mapChat.notApplied")); return false; }
      pending = null;
      turns.push({ id: `turn-${++seq}`, instruction: p.instruction, plan: p.plan, appliedText: view.session?.history.present ?? null });
      access.notify(t("mapChat.applied", { count: p.plan.edits.length }));
      return true;
    },

    async undoTurn(turnId) {
      const index = turns.findIndex(turn => turn.id === turnId);
      const turn = turns[index];
      const view = access.controller();
      const refuse = () => { access.notify(t("mapChat.undoRefused")); return false; };
      if (!turn || turn.appliedText === null || !view?.session) return refuse();
      if (view.busy) { access.notify(t("mapChat.busy")); return false; }
      if (view.session.history.present !== turn.appliedText || !view.canUndo()) return refuse();
      if (deps.readDisk) {
        let disk: string;
        try { disk = await deps.readDisk(); } catch { return refuse(); }
        if (disk !== turn.appliedText) return refuse();
      }
      const ok = await view.undo();
      if (!ok) return refuse();
      turns[index] = { ...turn, appliedText: null };
      access.notify(t("mapChat.undone"));
      return true;
    },

    cancel() { controller?.abort(); controller = null; pending = null; },
  };
}

export function registerMapChat(host: CommandHost, deps: MapChatDeps, open: (flow: MapChatFlow) => void): void {
  host.addCommand({
    id: MAP_CHAT_COMMAND_ID,
    name: deps.t("mapChat.command"),
    callback: () => {
      if (!deps.access.doc() || !deps.access.controller()?.session) { deps.access.notify(deps.t("mapChat.noMap")); return; }
      if (!deps.provider()) { deps.access.notify(deps.t("mapChat.noProvider")); return; }
      open(createMapChatFlow(deps));
    },
  });
}
