/**
 * UX-01: runtime message registry + the canvas lane's catalog for MapView.
 *
 * Pure (no Obsidian/DOM). Lane catalogs share the shape
 * `Record<"en"|"zh-TW"|"zh-CN", Record<string,string>>` and are merged with
 * `registerCatalog`, which rejects duplicate keys so lanes cannot silently
 * override each other. `t` falls back to English, then to the key itself.
 *
 * Lives under features/canvas because this lane may not edit features/i18n;
 * the integrator can re-export `registerCatalog`/`t`/`setLocale` from there.
 */
import { resolveLocale, type Locale } from "../i18n/index";

export type LaneCatalog = Readonly<Record<Locale, Readonly<Record<string, string>>>>;
type Params = Readonly<Record<string, string | number>>;

const LOCALES: readonly Locale[] = ["en", "zh-TW", "zh-CN"];
const registry: Record<Locale, Record<string, string>> = { en: {}, "zh-TW": {}, "zh-CN": {} };
let current: Locale = "en";

/** Merges a lane catalog. Throws (and registers nothing) if any key is already registered. */
export function registerCatalog(messages: LaneCatalog): void {
  for (const locale of LOCALES) {
    for (const key of Object.keys(messages[locale] ?? {})) {
      if (Object.prototype.hasOwnProperty.call(registry[locale], key)) throw new Error("Duplicate i18n key: " + key);
    }
  }
  for (const locale of LOCALES) Object.assign(registry[locale], messages[locale] ?? {});
}

/** Accepts an Obsidian/BCP-47 language code (e.g. "zh-TW", "zh") or a Locale. */
export function setLocale(language: string | null | undefined): Locale { current = resolveLocale(language); return current; }
export function getLocale(): Locale { return current; }

export function t(key: string, params: Params = {}): string {
  const template = registry[current][key] ?? registry.en[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole);
}

/** Test hook: clears all registered catalogs and resets to English. */
export function resetCatalogs(): void { for (const l of LOCALES) registry[l] = {}; current = "en"; }

/** Returns problems (missing keys / placeholder mismatch vs. English) for a catalog; empty means complete. */
export function catalogProblems(messages: LaneCatalog): string[] {
  const problems: string[] = [];
  const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(",");
  const enKeys = Object.keys(messages.en);
  for (const locale of LOCALES) {
    const cat = messages[locale] ?? {};
    for (const key of enKeys) {
      if (!(key in cat)) problems.push(`${locale}: missing ${key}`);
      else if (ph(cat[key]) !== ph(messages.en[key])) problems.push(`${locale}: placeholder mismatch ${key}`);
    }
    for (const key of Object.keys(cat)) if (!(key in messages.en)) problems.push(`${locale}: extra ${key}`);
  }
  return problems;
}

const en = {
  "canvas.view.title": "VAM 2.0",
  "canvas.view.heading": "VAM 2.0 · Experimental",
  "canvas.view.intro": "Legacy maps are loaded without migration. Changes require confirmation and reject concurrent edits.",
  "canvas.map.select": "Select an existing Map.md",
  "canvas.map.reload": "Reload from vault",
  "canvas.map.close": "Close preview",
  "canvas.map.rename": "Rename map",
  "canvas.map.renameConfirm": "Save new map title to Map.md?",
  "canvas.map.summary": "{count} topics · drag cards or use arrow keys to move (undoable). Drag the background to pan, Ctrl+wheel to zoom.",
  "canvas.history.undo": "Undo",
  "canvas.history.redo": "Redo",
  "canvas.note.choose": "Choose an existing Markdown note",
  "canvas.note.add": "Add note to map",
  "canvas.note.addConfirm": "Add this existing note to Map.md?",
  "canvas.note.open": "Open note",
  "canvas.topic.newTitle": "New topic title",
  "canvas.topic.newParent": "Parent for new topic",
  "canvas.topic.create": "Create topic note",
  "canvas.node.root": "Root",
  "canvas.node.parent": "Parent topic",
  "canvas.node.setParent": "Set parent",
  "canvas.node.setParentConfirm": "Save new parent relationship?",
  "canvas.node.remove": "Remove",
  "canvas.node.removeConfirm": "Remove this node and its descendants from the map? Notes will not be deleted.",
  "canvas.node.expand": "Expand",
  "canvas.node.collapse": "Collapse",
  "canvas.node.hidden": "{id} · {count} hidden",
  "canvas.node.cardLabel": "{label}. Arrow keys move.",
  "canvas.zoom.in": "Zoom in",
  "canvas.zoom.out": "Zoom out",
  "canvas.zoom.fit": "Fit",
  "canvas.canvas.label": "Map canvas. Drag background to pan, Ctrl+wheel to zoom.",
  "canvas.export.html": "Export HTML",
  "canvas.export.ebook": "Export ebook",
  "canvas.export.done": "Exported {path}",
  "canvas.export.htmlFailed": "HTML export failed: {error}",
  "canvas.export.ebookFailed": "Ebook export failed: {error}",
  "canvas.backup.restoreLatest": "Restore latest backup",
  "canvas.backup.none": "No backup found for this map",
  "canvas.backup.confirm": "Replace Map.md with backup {path}? This can be undone.",
  "canvas.notice.deleted": "Map file was deleted; preview closed",
  "canvas.notice.renameFailed": "Map not updated for rename: {error}",
  "canvas.notice.invalid": "Map.md is not valid: {error}",
  "canvas.notice.openFailed": "Cannot open legacy map: {error}",
  "canvas.notice.topicFailed": "Topic not created: {error}",
  "canvas.notice.topicUnlinked": "Note {path} was created but could not be linked to the map; it was kept.",
  "canvas.error.fileMissing": "Map file no longer exists",
  "canvas.demo.heading": "{title} · in-memory demo",
  "canvas.demo.add": "Add demo topic",
  "canvas.demo.topic": "Topic {n}",
  "canvas.search.placeholder": "Search topics",
  "canvas.search.label": "Search topics in this map",
  "canvas.search.none": "No matching topics",
  "canvas.search.results": "{count} matching topics",
  "canvas.search.noMap": "Open a map first to search it",
  "canvas.command.pickMap": "Open map from vault…",
  "canvas.command.searchMap": "Search topics in current map…",
  "canvas.picker.placeholder": "Type to find a map",
  "canvas.picker.empty": "No VAM maps found in this vault",
  "canvas.picker.loadFailed": "Could not list maps: {error}",
  "canvas.picker.openFailed": "Could not open {path}: {error}",
  "canvas.search.focusFailed": "Topic {label} is not visible in the map",
} as const;

type CanvasKey = keyof typeof en;

const zhTW: Record<CanvasKey, string> = {
  "canvas.view.title": "VAM 2.0",
  "canvas.view.heading": "VAM 2.0 · 實驗版",
  "canvas.view.intro": "舊版心智圖以不轉換的方式載入。變更需要確認，且會拒絕同時進行的編輯。",
  "canvas.map.select": "選擇現有的 Map.md",
  "canvas.map.reload": "從保險庫重新載入",
  "canvas.map.close": "關閉預覽",
  "canvas.map.rename": "重新命名心智圖",
  "canvas.map.renameConfirm": "將新的心智圖標題儲存到 Map.md？",
  "canvas.map.summary": "{count} 個主題 · 拖曳卡片或使用方向鍵移動（可復原）。拖曳背景以平移，Ctrl+滾輪縮放。",
  "canvas.history.undo": "復原",
  "canvas.history.redo": "重做",
  "canvas.note.choose": "選擇現有的 Markdown 筆記",
  "canvas.note.add": "將筆記加入心智圖",
  "canvas.note.addConfirm": "將這則現有筆記加入 Map.md？",
  "canvas.note.open": "開啟筆記",
  "canvas.topic.newTitle": "新主題標題",
  "canvas.topic.newParent": "新主題的上層",
  "canvas.topic.create": "建立主題筆記",
  "canvas.node.root": "根節點",
  "canvas.node.parent": "上層主題",
  "canvas.node.setParent": "設定上層",
  "canvas.node.setParentConfirm": "儲存新的上層關係？",
  "canvas.node.remove": "移除",
  "canvas.node.removeConfirm": "從心智圖移除此節點及其子節點？筆記不會被刪除。",
  "canvas.node.expand": "展開",
  "canvas.node.collapse": "收合",
  "canvas.node.hidden": "{id} · 隱藏 {count} 個",
  "canvas.node.cardLabel": "{label}。方向鍵可移動。",
  "canvas.zoom.in": "放大",
  "canvas.zoom.out": "縮小",
  "canvas.zoom.fit": "符合視窗",
  "canvas.canvas.label": "心智圖畫布。拖曳背景以平移，Ctrl+滾輪縮放。",
  "canvas.export.html": "匯出 HTML",
  "canvas.export.ebook": "匯出電子書",
  "canvas.export.done": "已匯出 {path}",
  "canvas.export.htmlFailed": "HTML 匯出失敗：{error}",
  "canvas.export.ebookFailed": "電子書匯出失敗：{error}",
  "canvas.backup.restoreLatest": "還原最新備份",
  "canvas.backup.none": "找不到此心智圖的備份",
  "canvas.backup.confirm": "以備份 {path} 取代 Map.md？此操作可復原。",
  "canvas.notice.deleted": "心智圖檔案已刪除；預覽已關閉",
  "canvas.notice.renameFailed": "重新命名後未能更新心智圖：{error}",
  "canvas.notice.invalid": "Map.md 無效：{error}",
  "canvas.notice.openFailed": "無法開啟舊版心智圖：{error}",
  "canvas.notice.topicFailed": "未建立主題：{error}",
  "canvas.notice.topicUnlinked": "已建立筆記 {path}，但無法連結到心智圖；筆記已保留。",
  "canvas.error.fileMissing": "心智圖檔案已不存在",
  "canvas.demo.heading": "{title} · 記憶體內示範",
  "canvas.demo.add": "新增示範主題",
  "canvas.demo.topic": "主題 {n}",
  "canvas.search.placeholder": "搜尋主題",
  "canvas.search.label": "在此心智圖中搜尋主題",
  "canvas.search.none": "沒有符合的主題",
  "canvas.search.results": "{count} 個符合的主題",
  "canvas.search.noMap": "請先開啟心智圖再搜尋",
  "canvas.command.pickMap": "從保險庫開啟心智圖…",
  "canvas.command.searchMap": "在目前心智圖中搜尋主題…",
  "canvas.picker.placeholder": "輸入以尋找心智圖",
  "canvas.picker.empty": "此保險庫中沒有 VAM 心智圖",
  "canvas.picker.loadFailed": "無法列出心智圖：{error}",
  "canvas.picker.openFailed": "無法開啟 {path}：{error}",
  "canvas.search.focusFailed": "主題 {label} 在心智圖中不可見",
};

const zhCN: Record<CanvasKey, string> = {
  "canvas.view.title": "VAM 2.0",
  "canvas.view.heading": "VAM 2.0 · 实验版",
  "canvas.view.intro": "旧版思维导图以不转换的方式加载。更改需要确认，并会拒绝同时进行的编辑。",
  "canvas.map.select": "选择现有的 Map.md",
  "canvas.map.reload": "从仓库重新加载",
  "canvas.map.close": "关闭预览",
  "canvas.map.rename": "重命名思维导图",
  "canvas.map.renameConfirm": "将新的思维导图标题保存到 Map.md？",
  "canvas.map.summary": "{count} 个主题 · 拖动卡片或使用方向键移动（可撤销）。拖动背景以平移，Ctrl+滚轮缩放。",
  "canvas.history.undo": "撤销",
  "canvas.history.redo": "重做",
  "canvas.note.choose": "选择现有的 Markdown 笔记",
  "canvas.note.add": "将笔记添加到思维导图",
  "canvas.note.addConfirm": "将这条现有笔记添加到 Map.md？",
  "canvas.note.open": "打开笔记",
  "canvas.topic.newTitle": "新主题标题",
  "canvas.topic.newParent": "新主题的上级",
  "canvas.topic.create": "创建主题笔记",
  "canvas.node.root": "根节点",
  "canvas.node.parent": "上级主题",
  "canvas.node.setParent": "设置上级",
  "canvas.node.setParentConfirm": "保存新的上级关系？",
  "canvas.node.remove": "移除",
  "canvas.node.removeConfirm": "从思维导图移除此节点及其子节点？笔记不会被删除。",
  "canvas.node.expand": "展开",
  "canvas.node.collapse": "折叠",
  "canvas.node.hidden": "{id} · 隐藏 {count} 个",
  "canvas.node.cardLabel": "{label}。方向键可移动。",
  "canvas.zoom.in": "放大",
  "canvas.zoom.out": "缩小",
  "canvas.zoom.fit": "适应窗口",
  "canvas.canvas.label": "思维导图画布。拖动背景以平移，Ctrl+滚轮缩放。",
  "canvas.export.html": "导出 HTML",
  "canvas.export.ebook": "导出电子书",
  "canvas.export.done": "已导出 {path}",
  "canvas.export.htmlFailed": "HTML 导出失败：{error}",
  "canvas.export.ebookFailed": "电子书导出失败：{error}",
  "canvas.backup.restoreLatest": "恢复最新备份",
  "canvas.backup.none": "找不到此思维导图的备份",
  "canvas.backup.confirm": "用备份 {path} 替换 Map.md？此操作可撤销。",
  "canvas.notice.deleted": "思维导图文件已删除；预览已关闭",
  "canvas.notice.renameFailed": "重命名后未能更新思维导图：{error}",
  "canvas.notice.invalid": "Map.md 无效：{error}",
  "canvas.notice.openFailed": "无法打开旧版思维导图：{error}",
  "canvas.notice.topicFailed": "未创建主题：{error}",
  "canvas.notice.topicUnlinked": "已创建笔记 {path}，但无法链接到思维导图；笔记已保留。",
  "canvas.error.fileMissing": "思维导图文件已不存在",
  "canvas.demo.heading": "{title} · 内存示范",
  "canvas.demo.add": "添加示范主题",
  "canvas.demo.topic": "主题 {n}",
  "canvas.search.placeholder": "搜索主题",
  "canvas.search.label": "在此思维导图中搜索主题",
  "canvas.search.none": "没有匹配的主题",
  "canvas.search.results": "{count} 个匹配的主题",
  "canvas.search.noMap": "请先打开思维导图再搜索",
  "canvas.command.pickMap": "从仓库打开思维导图…",
  "canvas.command.searchMap": "在当前思维导图中搜索主题…",
  "canvas.picker.placeholder": "输入以查找思维导图",
  "canvas.picker.empty": "此仓库中没有 VAM 思维导图",
  "canvas.picker.loadFailed": "无法列出思维导图：{error}",
  "canvas.picker.openFailed": "无法打开 {path}：{error}",
  "canvas.search.focusFailed": "主题 {label} 在思维导图中不可见",
};

export const messages: Record<Locale, Record<string, string>> = { en, "zh-TW": zhTW, "zh-CN": zhCN };

/** Idempotent: registers the canvas catalog unless it is already present (e.g. registered by the plugin). */
export function ensureCanvasCatalog(): void {
  if (Object.prototype.hasOwnProperty.call(registry.en, "canvas.view.title")) return;
  registerCatalog(messages);
}
