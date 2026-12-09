// Minimal Obsidian API stub for wiring smoke tests (no DOM).
export const calls = { commands: [], views: [], tabs: [], notices: [], saved: [] };
export class App {}
export class Notice { constructor(msg) { calls.notices.push(String(msg)); } }
export class TAbstractFile {}
export class TFile extends TAbstractFile {}
export class WorkspaceLeaf {}
export class ItemView { constructor(leaf) { this.leaf = leaf; this.contentEl = {}; } }
export class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; } }
export class Setting {}
export class Modal { constructor(app) { this.app = app; this.contentEl = { empty() {} }; } open() { (calls.modals ??= []).push(this); this.onOpen?.(); } close() { this.onClose?.(); } }
export class SuggestModal extends Modal { setPlaceholder() {} }
export class Plugin {
  constructor(app, data) { this.app = app; this._data = data; }
  async loadData() { return this._data; }
  async saveData(d) { calls.saved.push(JSON.parse(JSON.stringify(d))); }
  addCommand(c) { calls.commands.push(c); }
  registerView(type, factory) { calls.views.push({ type, factory }); }
  addSettingTab(tab) { calls.tabs.push(tab); }
  addRibbonIcon() {}
  registerEvent() {}
}
