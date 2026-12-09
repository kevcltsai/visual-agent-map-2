/**
 * MAP-06/MAP-07: palette commands for branch and multi-selection operations.
 * Every write goes through `ViewController.edit` as one batch (one guarded write, one undo entry).
 * All commands are inert when no map view/controller is active. Never deletes note files.
 */
import type { ActiveMapAccess, CommandHost } from "./command-host";
import { getLocale } from "./i18n";
import { bulkRemoveEdits, bulkReparentEdits, focusBranchIds, type Selection } from "./selection";
import type { Locale } from "../i18n/index";

export const BRANCH_MESSAGES: Readonly<Record<Locale, Readonly<Record<string, string>>>> = {
  en: {
    "fit-map": "Fit map to view",
    "create-topic-note": "Create topic note",
    "focus-branch": "Focus selected branch",
    "clear-focus": "Clear branch focus",
    "reparent-selection": "Move selected topics to top level",
    "remove-selection": "Remove selected topics from map (keeps notes)",
    empty: "Select one or more topics first.",
    cycle: "Cannot move a topic under its own branch.",
    "missing-parent": "Target topic no longer exists.",
    failed: "Map was not changed.",
    removed: "Removed {count} topic(s) from the map. Note files were kept.",
    moved: "Moved {count} topic(s).",
  },
  "zh-TW": {
    "fit-map": "將導圖縮放至視窗",
    "create-topic-note": "建立主題筆記",
    "focus-branch": "聚焦所選分支",
    "clear-focus": "取消分支聚焦",
    "reparent-selection": "將所選主題設為根節點",
    "remove-selection": "從導圖移除所選主題（保留筆記）",
    empty: "請先選取一個或多個主題。",
    cycle: "無法將主題移到自己的分支之下。",
    "missing-parent": "目標主題已不存在。",
    failed: "導圖未變更。",
    removed: "已從導圖移除 {count} 個主題，筆記檔案已保留。",
    moved: "已移動 {count} 個主題。",
  },
  "zh-CN": {
    "fit-map": "将导图缩放至窗口",
    "create-topic-note": "创建主题笔记",
    "focus-branch": "聚焦所选分支",
    "clear-focus": "取消分支聚焦",
    "reparent-selection": "将所选主题设为根节点",
    "remove-selection": "从导图移除所选主题（保留笔记）",
    empty: "请先选择一个或多个主题。",
    cycle: "无法将主题移到自己的分支之下。",
    "missing-parent": "目标主题已不存在。",
    failed: "导图未变更。",
    removed: "已从导图移除 {count} 个主题，笔记文件已保留。",
    moved: "已移动 {count} 个主题。",
  },
};

function msg(key: string, count?: number): string {
  const text = BRANCH_MESSAGES[getLocale()]?.[key] ?? BRANCH_MESSAGES.en[key] ?? key;
  return count === undefined ? text : text.replace("{count}", String(count));
}

export interface BranchView {
  fit(): void;
  createTopic(): void;
  setFocus(ids: ReadonlySet<string> | null): void;
}

export const BRANCH_COMMAND_IDS = ["fit-map", "create-topic-note", "focus-branch", "clear-focus", "reparent-selection", "remove-selection"] as const;

export function registerBranchCommands(
  host: CommandHost, access: ActiveMapAccess, sel: () => Selection, view: BranchView
): void {
  const active = () => {
    const controller = access.controller();
    const doc = access.doc();
    return controller && doc ? { controller, doc } : null;
  };
  const add = (id: string, run: () => void | Promise<void>) =>
    host.addCommand({ id, name: msg(id), callback: () => { void run(); } });

  add("fit-map", () => { if (active()) view.fit(); });
  add("create-topic-note", () => { if (active()) view.createTopic(); });
  add("focus-branch", () => {
    const a = active();
    if (!a) return;
    const root = sel().anchor;
    if (root === null || !a.doc.map.nodes.some(n => n.id === root)) { access.notify(msg("empty")); return; }
    view.setFocus(focusBranchIds(a.doc.map.nodes, root));
  });
  add("clear-focus", () => { if (active()) view.setFocus(null); });
  add("reparent-selection", async () => {
    const a = active();
    if (!a) return;
    const edits = bulkReparentEdits(a.doc.map.nodes, sel(), null);
    if (!Array.isArray(edits)) { access.notify(msg(edits.error)); return; }
    if (!edits.length) return;
    const ok = await a.controller.edit(edits);
    access.notify(ok ? msg("moved", edits.length) : msg("failed"));
  });
  add("remove-selection", async () => {
    const a = active();
    if (!a) return;
    const edits = bulkRemoveEdits(a.doc.map.nodes, sel());
    if (!edits.length) { access.notify(msg("empty")); return; }
    const ok = await a.controller.edit(edits);
    access.notify(ok ? msg("removed", edits.length) : msg("failed"));
  });
}
