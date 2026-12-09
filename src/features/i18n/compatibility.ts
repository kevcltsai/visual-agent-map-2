/** Compatibility lane strings (backup browser, map picker). Same keys and placeholders in every locale. */
export const messages: Record<"en" | "zh-TW" | "zh-CN", Record<string, string>> = {
  en: {
    "compatibility.backup.noMap": "Open a map before restoring a backup",
    "compatibility.backup.busy": "The map is saving; try again in a moment",
    "compatibility.backup.changed": "The backup or map changed since the list was shown; nothing was restored",
    "compatibility.backup.title": "Restore backup",
    "compatibility.backup.placeholder": "Choose a backup to restore",
    "compatibility.backup.none": "No backups found for {map}",
    "compatibility.backup.entry": "{takenAt} · {count} nodes",
    "compatibility.backup.invalid": "{takenAt} · corrupt backup (cannot restore)",
    "compatibility.backup.confirm": "Replace the current map with the backup from {takenAt}? This can be undone.",
    "compatibility.backup.restored": "Restored backup from {takenAt}",
    "compatibility.backup.refused": "Restore refused: {reason}",
    "compatibility.map.title": "Open map",
    "compatibility.map.placeholder": "Search maps by title or path",
    "compatibility.map.none": "No maps found in this vault",
    "compatibility.map.legacy": "{title} (VAM 1.x)",
    "compatibility.report.command": "Workspace report",
    "compatibility.report.failed": "Could not build the workspace report",
    "compatibility.report.summary": "{maps} maps · {broken} broken note links · {invalid} invalid maps · {backups} backups",
    "compatibility.report.readOnly": "Broken links are listed only; nothing was changed",
  },
  "zh-TW": {
    "compatibility.backup.noMap": "請先開啟地圖再還原備份",
    "compatibility.backup.busy": "地圖正在儲存，請稍後再試",
    "compatibility.backup.changed": "清單顯示後備份或地圖已變更；未還原任何內容",
    "compatibility.backup.title": "還原備份",
    "compatibility.backup.placeholder": "選擇要還原的備份",
    "compatibility.backup.none": "找不到 {map} 的備份",
    "compatibility.backup.entry": "{takenAt} · {count} 個節點",
    "compatibility.backup.invalid": "{takenAt} · 備份已損毀（無法還原）",
    "compatibility.backup.confirm": "要以 {takenAt} 的備份取代目前的地圖嗎？此操作可復原。",
    "compatibility.backup.restored": "已還原 {takenAt} 的備份",
    "compatibility.backup.refused": "拒絕還原：{reason}",
    "compatibility.map.title": "開啟地圖",
    "compatibility.map.placeholder": "依標題或路徑搜尋地圖",
    "compatibility.map.none": "此保險庫中沒有地圖",
    "compatibility.map.legacy": "{title}（VAM 1.x）",
    "compatibility.report.command": "工作區報告",
    "compatibility.report.failed": "無法建立工作區報告",
    "compatibility.report.summary": "{maps} 張地圖 · {broken} 個失效筆記連結 · {invalid} 張無效地圖 · {backups} 份備份",
    "compatibility.report.readOnly": "僅列出失效連結；未變更任何內容",
  },
  "zh-CN": {
    "compatibility.backup.noMap": "请先打开地图再还原备份",
    "compatibility.backup.busy": "地图正在保存，请稍后再试",
    "compatibility.backup.changed": "列表显示后备份或地图已更改；未还原任何内容",
    "compatibility.backup.title": "还原备份",
    "compatibility.backup.placeholder": "选择要还原的备份",
    "compatibility.backup.none": "找不到 {map} 的备份",
    "compatibility.backup.entry": "{takenAt} · {count} 个节点",
    "compatibility.backup.invalid": "{takenAt} · 备份已损坏（无法还原）",
    "compatibility.backup.confirm": "要用 {takenAt} 的备份替换当前地图吗？此操作可撤销。",
    "compatibility.backup.restored": "已还原 {takenAt} 的备份",
    "compatibility.backup.refused": "拒绝还原：{reason}",
    "compatibility.map.title": "打开地图",
    "compatibility.map.placeholder": "按标题或路径搜索地图",
    "compatibility.map.none": "此库中没有地图",
    "compatibility.map.legacy": "{title}（VAM 1.x）",
    "compatibility.report.command": "工作区报告",
    "compatibility.report.failed": "无法生成工作区报告",
    "compatibility.report.summary": "{maps} 张地图 · {broken} 个失效笔记链接 · {invalid} 张无效地图 · {backups} 份备份",
    "compatibility.report.readOnly": "仅列出失效链接；未更改任何内容",
  },
};

export type CompatibilityLocale = keyof typeof messages;

/** Formats a compatibility string; unknown locales fall back to English, unknown keys to the key itself. */
export function compatibilityText(locale: string, key: string, params: Readonly<Record<string, string | number>> = {}): string {
  const table = (messages as Record<string, Record<string, string>>)[locale] ?? messages.en;
  const template = table[key] ?? messages.en[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}
