/**
 * Minimal, dependency-free UI localization for VAM 2.0.
 *
 * Pure module: no Obsidian, DOM, or filesystem access. The caller passes the
 * Obsidian/moment language code (e.g. `window.localStorage.getItem("language")`)
 * to `resolveLocale`. Unknown keys and missing translations fall back to English,
 * so a partial catalog can never produce an empty UI label.
 *
 * VAM 1.x language coverage is unverified; zh-TW is provided because legacy
 * fixtures and users include Traditional Chinese vaults.
 */
const en = {
  "view.title": "VAM 2.0",
  "view.legacyIntro": "Legacy maps are loaded without migration. Changes require confirmation and reject concurrent edits.",
  "map.select": "Select an existing Map.md",
  "map.reload": "Reload from vault",
  "map.close": "Close preview",
  "map.rename": "Rename map",
  "map.renameConfirm": "Save new map title to Map.md?",
  "history.undo": "Undo",
  "history.redo": "Redo",
  "note.choose": "Choose an existing Markdown note",
  "note.add": "Add note to map",
  "note.addConfirm": "Add this existing note to Map.md?",
  "note.open": "Open note",
  "node.root": "Root",
  "node.setParent": "Set parent",
  "node.setParentConfirm": "Save new parent relationship?",
  "node.remove": "Remove",
  "node.removeConfirm": "Remove this node and its descendants from the map? Notes will not be deleted.",
  "node.expand": "Expand",
  "node.collapse": "Collapse",
  "node.collapseConfirm": "Save collapse state to Map.md?",
  "node.moveRight": "Move →",
  "node.moveRightConfirm": "Move this topic {px}px right and save Map.md?",
  "notice.openFailed": "Cannot open legacy map: {error}",
  "notice.saveFailed": "Map not saved: {error}",
  "notice.fileMissing": "Map file no longer exists",
  "error.conflict": "Map changed since it was opened; reload before editing",
  "error.nothingToUndo": "Nothing to undo",
  "error.nothingToRedo": "Nothing to redo",
  "command.open": "Open experimental map",
  "ribbon.open": "Open VAM 2.0"
} as const;

export type MessageKey = keyof typeof en;
export type Catalog = Readonly<Record<MessageKey, string>>;

const zhTW: Catalog = {
  "view.title": "VAM 2.0",
  "view.legacyIntro": "舊版心智圖以不轉換的方式載入。變更需要確認，且會拒絕同時進行的編輯。",
  "map.select": "選擇現有的 Map.md",
  "map.reload": "從保險庫重新載入",
  "map.close": "關閉預覽",
  "map.rename": "重新命名心智圖",
  "map.renameConfirm": "將新的心智圖標題儲存到 Map.md？",
  "history.undo": "復原",
  "history.redo": "重做",
  "note.choose": "選擇現有的 Markdown 筆記",
  "note.add": "將筆記加入心智圖",
  "note.addConfirm": "將此現有筆記加入 Map.md？",
  "note.open": "開啟筆記",
  "node.root": "根節點",
  "node.setParent": "設定父節點",
  "node.setParentConfirm": "儲存新的父子關係？",
  "node.remove": "移除",
  "node.removeConfirm": "要從心智圖移除此節點及其子節點嗎？筆記不會被刪除。",
  "node.expand": "展開",
  "node.collapse": "收合",
  "node.collapseConfirm": "將收合狀態儲存到 Map.md？",
  "node.moveRight": "右移 →",
  "node.moveRightConfirm": "將此主題向右移動 {px}px 並儲存 Map.md？",
  "notice.openFailed": "無法開啟舊版心智圖：{error}",
  "notice.saveFailed": "心智圖未儲存：{error}",
  "notice.fileMissing": "心智圖檔案已不存在",
  "error.conflict": "心智圖在開啟後已被變更；請重新載入後再編輯",
  "error.nothingToUndo": "沒有可復原的操作",
  "error.nothingToRedo": "沒有可重做的操作",
  "command.open": "開啟實驗性心智圖",
  "ribbon.open": "開啟 VAM 2.0"
};

export type Locale = "en" | "zh-TW";
export const SUPPORTED_LOCALES: readonly Locale[] = ["en", "zh-TW"];
export const CATALOGS: Readonly<Record<Locale, Partial<Catalog>>> = { en, "zh-TW": zhTW };

/** Maps an Obsidian/BCP-47 language code to a supported locale; defaults to English. */
export function resolveLocale(language: string | null | undefined): Locale {
  const code = (language ?? "").trim().toLowerCase().replace(/_/g, "-");
  if (code === "zh-tw" || code === "zh-hant" || code.startsWith("zh-hant-") || code === "zh-hk" || code === "zh-mo") return "zh-TW";
  return "en";
}

/** Translates a key, substituting `{name}` placeholders. Unknown placeholders are left intact. */
export function translate(locale: Locale, key: MessageKey, params: Readonly<Record<string, string | number>> = {}): string {
  const template = CATALOGS[locale]?.[key] ?? en[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole);
}

/** Convenience binding for a resolved locale. */
export function createTranslator(language: string | null | undefined): (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string {
  const locale = resolveLocale(language);
  return (key, params) => translate(locale, key, params);
}

/**
 * Localizes a known application error message (e.g. the history conflict error),
 * returning the original text for anything unrecognized so diagnostics are never lost.
 */
export function localizeError(locale: Locale, message: string): string {
  for (const key of ["error.conflict", "error.nothingToUndo", "error.nothingToRedo"] as const) {
    if (message === en[key]) return translate(locale, key);
  }
  return message;
}
