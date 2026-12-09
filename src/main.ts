import { Plugin, ItemView, WorkspaceLeaf, Notice, TFile } from "obsidian";
import { createMap, applyCommand, type TopicMap } from "./domain/map";
import { readLegacyMap, type LegacyDocument } from "./adapters/legacy-map";

const VIEW_TYPE = "vam2-map";

class MapView extends ItemView {
  private map: TopicMap = createMap("demo", "VAM 2.0");
  private legacy: LegacyDocument | null = null;
  private legacyPath: string | null = null;

  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return "VAM 2.0"; }
  async onOpen(): Promise<void> { this.render(); }

  private async openLegacy(file: TFile): Promise<void> {
    try {
      const content = await this.app.vault.read(file);
      const legacy = readLegacyMap(content);
      this.legacy = legacy;
      this.legacyPath = file.path;
      this.render();
    } catch (error) {
      new Notice("Cannot open legacy map: " + String(error));
    }
  }

  private render(): void {
    this.contentEl.empty();
    const root = this.contentEl.createDiv({ cls: "vam2-root" });
    root.createEl("h2", { text: "VAM 2.0 · Experimental" });
    root.createEl("p", { text: "Read-only legacy inspection. No changes are written to your vault.", cls: "vam2-muted" });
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
      root.createEl("p", { text: this.legacy.map.nodes.length + " topics · read only" });
      const list = root.createEl("ul");
      for (const node of this.legacy.map.nodes) {
        list.createEl("li", { text: node.id + " · " + node.path });
      }
      root.createEl("button", { text: "Close preview" }).addEventListener("click", () => {
        this.legacy = null; this.legacyPath = null; this.render();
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
