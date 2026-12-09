import { Plugin, ItemView, WorkspaceLeaf, Notice, TFile } from "obsidian";
import { createMap, applyCommand, type TopicMap } from "./domain/map";
import { readLegacyMap, type LegacyDocument } from "./adapters/legacy-map";
import { guardedLegacyWrite, type LegacyEdit } from "./adapters/legacy-edit";
import { createHistory, recordChange, canUndo, canRedo, guardedHistoryStep, type LegacyHistory } from "./adapters/legacy-history";

const VIEW_TYPE = "vam2-map";

class MapView extends ItemView {
  private map: TopicMap = createMap("demo", "VAM 2.0");
  private legacy: LegacyDocument | null = null;
  private legacyPath: string | null = null;
  private saving = false;
  private history: LegacyHistory | null = null;

  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return "VAM 2.0"; }
  async onOpen(): Promise<void> { this.render(); }

  private async openLegacy(file: TFile): Promise<void> {
    try {
      const content = await this.app.vault.read(file);
      const legacy = readLegacyMap(content);
      this.legacy = legacy;
      this.legacyPath = file.path;
      this.history = createHistory(content);
      this.render();
    } catch (error) {
      new Notice("Cannot open legacy map: " + String(error));
    }
  }

  private async editLegacy(edit: LegacyEdit): Promise<void> {
    if (!this.legacyPath || !this.legacy || this.saving) return;
    const file = this.app.vault.getAbstractFileByPath(this.legacyPath);
    if (!(file instanceof TFile)) { new Notice("Map file no longer exists"); return; }
    this.saving = true;
    try {
      const next = await guardedLegacyWrite(
        () => this.app.vault.read(file),
        text => this.app.vault.modify(file, text),
        this.legacy.original,
        edit
      );
      this.legacy = readLegacyMap(next);
      if (this.history) this.history = recordChange(this.history, next);
      this.render();
    } catch (error) {
      new Notice("Map not saved: " + String(error));
    } finally {
      this.saving = false;
    }
  }

  private async stepHistory(direction: "undo" | "redo"): Promise<void> {
    if (!this.legacyPath || !this.history || this.saving) return;
    const file = this.app.vault.getAbstractFileByPath(this.legacyPath);
    if (!(file instanceof TFile)) { new Notice("Map file no longer exists"); return; }
    this.saving = true;
    try {
      const next = await guardedHistoryStep(
        () => this.app.vault.read(file),
        text => this.app.vault.modify(file, text),
        this.history,
        direction
      );
      this.history = next;
      this.legacy = readLegacyMap(next.present);
      this.render();
    } catch (error) {
      new Notice("Map not changed: " + String(error));
    } finally {
      this.saving = false;
    }
  }

  private render(): void {
    this.contentEl.empty();
    const root = this.contentEl.createDiv({ cls: "vam2-root" });
    root.createEl("h2", { text: "VAM 2.0 · Experimental" });
    root.createEl("p", { text: "Legacy maps are loaded without migration. Changes require confirmation and reject concurrent edits.", cls: "vam2-muted" });
    const maps = this.app.vault.getMarkdownFiles().filter(file => file.name === "Map.md");
    const selector = root.createEl("select");
    selector.createEl("option", { text: "Select an existing Map.md", value: "" });
    for (const file of maps) selector.createEl("option", { text: file.path, value: file.path });
    selector.value = this.legacyPath ?? "";
    selector.addEventListener("change", () => {
      const file = this.app.vault.getAbstractFileByPath(selector.value);
      if (file instanceof TFile) void this.openLegacy(file);
    });

    if (this.legacy) {
      root.createEl("h3", { text: this.legacy.map.title });
      root.createEl("button", { text: "Reload from vault" }).addEventListener("click", () => {
        const file = this.legacyPath ? this.app.vault.getAbstractFileByPath(this.legacyPath) : null;
        if (file instanceof TFile) void this.openLegacy(file);
      });
      const undo = root.createEl("button", { text: "Undo" });
      undo.disabled = !this.history || !canUndo(this.history);
      undo.addEventListener("click", () => { void this.stepHistory("undo"); });
      const redo = root.createEl("button", { text: "Redo" });
      redo.disabled = !this.history || !canRedo(this.history);
      redo.addEventListener("click", () => { void this.stepHistory("redo"); });
      const titleRow = root.createDiv({ cls: "vam2-title-editor" });
      const titleInput = titleRow.createEl("input", { type: "text", value: this.legacy.map.title });
      titleRow.createEl("button", { text: "Rename map" }).addEventListener("click", () => {
        if (titleInput.value.trim() && window.confirm("Save new map title to Map.md?")) {
          void this.editLegacy({ type: "rename-map", title: titleInput.value });
        }
      });
      root.createEl("p", { text: this.legacy.map.nodes.length + " topics · select a card to move or collapse. Changes are saved only after confirmation." });
      const addRow = root.createDiv({ cls: "vam2-title-editor" });
      const notePicker = addRow.createEl("select");
      notePicker.createEl("option", { text: "Choose an existing Markdown note", value: "" });
      for (const note of this.app.vault.getMarkdownFiles()) {
        if (note.path === this.legacyPath || this.legacy.map.nodes.some(node => node.path === note.path)) continue;
        notePicker.createEl("option", { text: note.path, value: note.path });
      }
      addRow.createEl("button", { text: "Add note to map" }).addEventListener("click", () => {
        if (!notePicker.value || !window.confirm("Add this existing note to Map.md?")) return;
        const nodes = this.legacy?.map.nodes ?? [];
        const x = nodes.length ? Math.max(...nodes.map(node => node.x)) + 300 : 0;
        void this.editLegacy({ type: "add-node", id: crypto.randomUUID(), path: notePicker.value, parentId: null, x, y: 0 });
      });
      const viewport = root.createDiv({ cls: "vam2-canvas-viewport" });
      const canvas = viewport.createDiv({ cls: "vam2-canvas" });
      const nodes = this.legacy.map.nodes;
      const minX = Math.min(0, ...nodes.map(node => node.x));
      const minY = Math.min(0, ...nodes.map(node => node.y));
      const maxX = Math.max(500, ...nodes.map(node => node.x + 240));
      const maxY = Math.max(350, ...nodes.map(node => node.y + 100));
      canvas.style.width = (maxX - minX + 80) + "px";
      canvas.style.height = (maxY - minY + 80) + "px";
      const byId = new Map(nodes.map(node => [node.id, node]));
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "vam2-connections");
      svg.setAttribute("width", String(maxX - minX + 80));
      svg.setAttribute("height", String(maxY - minY + 80));
      for (const node of nodes) {
        const parent = node.parentId ? byId.get(node.parentId) : undefined;
        if (!parent) continue;
        const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
        const x1 = parent.x - minX + 280, y1 = parent.y - minY + 70;
        const x2 = node.x - minX + 40, y2 = node.y - minY + 70;
        const mid = (x1 + x2) / 2;
        line.setAttribute("d", "M " + x1 + " " + y1 + " C " + mid + " " + y1 + ", " + mid + " " + y2 + ", " + x2 + " " + y2);
        line.setAttribute("fill", "none");
        line.setAttribute("stroke", "currentColor");
        line.setAttribute("stroke-width", "2");
        svg.appendChild(line);
      }
      canvas.appendChild(svg);
      for (const node of nodes) {
        const card = canvas.createDiv({ cls: "vam2-topic-card" });
        card.style.left = (node.x - minX + 40) + "px";
        card.style.top = (node.y - minY + 40) + "px";
        card.createEl("strong", { text: node.path.split("/").pop()?.replace(/\\.md$/i, "") || node.id });
        card.createEl("small", { text: node.id });
        const note = this.app.vault.getAbstractFileByPath(node.path);
        if (note instanceof TFile) {
          card.createEl("button", { text: "Open note" }).addEventListener("click", () => {
            void this.app.workspace.getLeaf(true).openFile(note);
          });
        }
        const actions = card.createDiv({ cls: "vam2-card-actions" });
        const parentPicker = actions.createEl("select");
        parentPicker.createEl("option", { text: "Root", value: "" });
        for (const candidate of nodes) {
          if (candidate.id !== node.id) {
            parentPicker.createEl("option", { text: candidate.path.split("/").pop() || candidate.id, value: candidate.id });
          }
        }
        parentPicker.value = node.parentId ?? "";
        actions.createEl("button", { text: "Set parent" }).addEventListener("click", () => {
          const parentId = parentPicker.value || null;
          if (parentId !== node.parentId && window.confirm("Save new parent relationship?")) {
            void this.editLegacy({ type: "reparent", id: node.id, parentId });
          }
        });
        actions.createEl("button", { text: "Remove" }).addEventListener("click", () => {
          if (window.confirm("Remove this node and its descendants from the map? Notes will not be deleted.")) {
            void this.editLegacy({ type: "remove-node", id: node.id });
          }
        });
        actions.createEl("button", { text: node.collapsed ? "Expand" : "Collapse" }).addEventListener("click", () => {
          if (window.confirm("Save collapse state to Map.md?")) void this.editLegacy({ type: "collapse", id: node.id, collapsed: !node.collapsed });
        });
        actions.createEl("button", { text: "Move →" }).addEventListener("click", () => {
          if (window.confirm("Move this topic 80px right and save Map.md?")) void this.editLegacy({ type: "move", id: node.id, x: node.x + 80, y: node.y });
        });
      }
      root.createEl("button", { text: "Close preview" }).addEventListener("click", () => {
        this.legacy = null; this.legacyPath = null; this.history = null; this.render();
      });
      return;
    }

    root.createEl("h3", { text: this.map.title + " · in-memory demo" });
    const list = root.createEl("ul");
    for (const topic of this.map.topics) list.createEl("li", { text: topic.title });
    root.createEl("button", { text: "Add demo topic" }).addEventListener("click", () => {
      this.map = applyCommand(this.map, {
        type: "add-topic", id: crypto.randomUUID(),
        title: "Topic " + (this.map.topics.length + 1), parentId: null
      });
      this.render();
    });
  }
}

export default class Vam2Plugin extends Plugin {
  async onload(): Promise<void> {
    this.registerView(VIEW_TYPE, leaf => new MapView(leaf));
    this.addRibbonIcon("network", "Open VAM 2.0", () => { void this.activateView(); });
    this.addCommand({ id: "open-map", name: "Open experimental map", callback: () => { void this.activateView(); } });
  }
  private async activateView(): Promise<void> {
    const leaf = this.app.workspace.getLeaf(true);
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }
}
