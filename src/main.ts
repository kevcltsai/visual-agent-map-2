import { Plugin, ItemView, WorkspaceLeaf } from "obsidian";
import { createMap, applyCommand, type TopicMap } from "./domain/map";
const VIEW_TYPE = "vam2-map";
class MapView extends ItemView {
  private map: TopicMap = createMap("demo", "VAM 2.0");
  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return "VAM 2.0"; }
  async onOpen(): Promise<void> { this.render(); }
  private render(): void {
    this.contentEl.empty();
    const root = this.contentEl.createDiv({ cls: "vam2-root" });
    root.createEl("h2", { text: this.map.title });
    root.createEl("p", { text: "Experimental in-memory map. Nothing is written to your vault.", cls: "vam2-muted" });
    const list = root.createEl("ul");
    for (const topic of this.map.topics) list.createEl("li", { text: topic.title });
    const button = root.createEl("button", { text: "Add demo topic" });
    button.addEventListener("click", () => {
      this.map = applyCommand(this.map, { type: "add-topic", id: crypto.randomUUID(), title: `Topic ${this.map.topics.length + 1}`, parentId: null });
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
    this.app.workspace.revealLeaf(leaf);
  }
}
