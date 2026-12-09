import { App, Plugin, ItemView, WorkspaceLeaf, Notice, TFile, TAbstractFile } from "obsidian";
import { createMap, applyCommand, type TopicMap } from "./domain/map";
import { readLegacyMap, topicLabel, type LegacyDocument, type LegacyNode } from "./adapters/legacy-map";
import { beginDrag, descendantCount, edgesFor, finishDrag, fitToNodes, nudge, pan, placeNewNode, sanitizeViewport, updateDrag, visibleNodes, zoomAt, type Viewport } from "./features/canvas/canvas-model";
import { type LegacyEdit } from "./adapters/legacy-edit";
import { freeExportPath, legacyToTopicMap } from "./adapters/legacy-topic-map";
import { exportMapToHtml } from "./features/export/html-export";
import { listBackups, type BackupStore } from "./application/backup";
import { repairClosedMaps } from "./application/rename-repair";
import { defaultOutline } from "./features/writing/outline";
import { renderBook } from "./features/writing/book-session";
import { mapKeyAction, planNewTopicNote } from "./features/canvas/map-actions";
import { planNewMap } from "./features/canvas/new-map";
import { retargetMapForRename } from "./features/canvas/rename-follow";
import { createViewController, type ViewController } from "./features/canvas/view-controller";
import { ensureCanvasCatalog, setLocale, t } from "./features/canvas/i18n";
import { searchNodes } from "./features/canvas/map-search";
import type { AgentProvider } from "./features/agents/provider";
import { loadPluginSettings, type PluginSettings } from "./features/agents/plugin-settings";
import { createProviderRegistry, type ProviderRegistry } from "./features/agents/provider-registry";
import { createNodeSpawn } from "./adapters/obsidian/node-spawn";
import { VamSettingsTab } from "./ui/settings-tab";
import { registerMapPicker, registerMapSearch } from "./features/canvas/map-picker";
import { MapPickerModal, MapSearchModal } from "./features/canvas/map-modals";
import { registerExpandCommand } from "./features/research/expand-command";
import { registerBookOutline, defaultTranslate } from "./features/writing/book-command";
import { listBackupsForRestore, type BackupRestoreDeps } from "./application/backup-browser";
import { compatibilityText } from "./features/i18n/compatibility";
import { BackupPickerModal, BookOutlineModal, ChatModal, ExpandModal, IssueTreeModal, ResearchProgressModal, WorkspaceReportModal, confirmDialog } from "./ui/lane-modals";
import { MAP_CHAT_MESSAGES, registerMapChat } from "./features/canvas/map-chat";
import { registerCatalog, getLocale } from "./features/canvas/i18n";
import { registerResearchCommand, researchTranslate } from "./features/research/research-command";
import { emptySelection, pruneSelection, toggle as toggleSelection, type Selection } from "./features/canvas/selection";
import { registerBranchCommands } from "./features/canvas/branch-commands";
import { registerIssueTreeCommand } from "./features/research/issue-tree-command";
import { issueTreeTranslate, type IssueLocale } from "./features/research/issue-tree";
import { registerWorkspaceReport } from "./application/workspace-report";

const VIEW_TYPE = "vam2-map";

class MapView extends ItemView {
  private map: TopicMap = createMap("demo", "VAM 2.0");
  private legacy: LegacyDocument | null = null;
  private legacyPath: string | null = null;
  /** Single write path for Map.md: verified backup → compare-and-swap → undo history. */
  private readonly controller: ViewController = createViewController({
    read: async () => this.vault().read(this.mapFile()),
    process: async fn => { await this.vault().process(this.mapFile(), fn); },
    backups: this.backupStore(),
    now: () => new Date(),
    notify: msg => { new Notice(msg); },
    changed: text => { this.adopt(text); },
  });
  private view: Viewport = sanitizeViewport(undefined);

  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { ensureCanvasCatalog(); return t("canvas.view.title"); }
  async onOpen(): Promise<void> {
    ensureCanvasCatalog();
    setLocale(window.localStorage.getItem("language"));
    this.registerEvent(this.app.vault.on("modify", file => { void this.onExternalModify(file); }));
    this.registerEvent(this.app.vault.on("delete", file => {
      if (file.path === this.legacyPath) { new Notice(t("canvas.notice.deleted")); this.closeLegacy(); }
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (oldPath === this.legacyPath) { this.legacyPath = file.path; this.controller.onRename(file.path); }
      else void this.followRename(oldPath, file.path);
    }));
    this.render();
  }

  /** Keeps node links valid when a referenced note or folder is renamed; one undoable, guarded write. */
  private async followRename(oldPath: string, newPath: string): Promise<void> {
    const present = this.controller.session?.history.present;
    if (present === undefined) return;
    let next: string | null;
    try { next = retargetMapForRename(present, oldPath, newPath); }
    catch (error) { new Notice(t("canvas.notice.renameFailed", { error: String(error) })); return; }
    if (next === null || this.controller.session?.history.present !== present) return;
    await this.controller.replaceText(next);
  }

  /** Public entry points for palette commands. */
  async openMapFile(file: TFile): Promise<void> { await this.openLegacy(file); }
  undo(): void { void this.controller.undo(); }
  redo(): void { void this.controller.redo(); }
  /** Applies edits as one guarded, undoable write. Resolves false on conflict/failure (map re-synced from disk). */
  async applyEdits(edits: readonly LegacyEdit[]): Promise<boolean> { return this.controller.edit(edits); }
  currentDocument(): LegacyDocument | null { return this.legacy; }
  /** Fits the open map into the view (palette command). */
  fitMap(): void {
    if (!this.legacy) return;
    const el = this.contentEl.querySelector<HTMLElement>(".vam2-canvas-viewport");
    this.view = fitToNodes(visibleNodes(this.legacy.map.nodes), el?.clientWidth || this.contentEl.clientWidth, el?.clientHeight || this.contentEl.clientHeight);
    this.render();
  }
  /** Focuses the "new topic" title field (palette command). */
  focusNewTopic(): boolean {
    const input = this.contentEl.querySelector<HTMLInputElement>(".vam2-new-topic-title");
    if (!input) return false;
    input.focus();
    return true;
  }

  private providerSource: () => AgentProvider | null = () => null;
  /** Injected by the plugin: current provider (null when disabled / no consent). Used by expand and book flows. */
  setProviderSource(get: () => AgentProvider | null): void { this.providerSource = get; }
  /** Current provider, or null. Never spawns anything by itself. */
  provider(): AgentProvider | null { return this.providerSource(); }

  /** Last card focused or clicked; the target for "Expand topic". View-only state. */
  private selectedId: string | null = null;
  /** MAP-06: multi-selection (Shift/Cmd/Ctrl-click toggles) and the view-only branch focus filter. */
  private selection: Selection = emptySelection();
  private focusIds: ReadonlySet<string> | null = null;
  currentSelection(): Selection {
    return this.legacy ? pruneSelection(this.selection, this.legacy.map.nodes) : emptySelection();
  }
  /** View-only: never writes Map.md. */
  setFocus(ids: ReadonlySet<string> | null): void { this.focusIds = ids && ids.size ? ids : null; this.render(); }
  selectedNodeId(): string | null { return this.legacy && this.selectedId && this.legacy.map.nodes.some(n => n.id === this.selectedId) ? this.selectedId : null; }
  currentDoc(): LegacyDocument | null { return this.legacy; }
  mapController(): ViewController | null { return this.legacy ? this.controller : null; }
  private searchOpen = false;
  private searchQuery = "";
  /** MAP-06: shows the in-map search box (palette command). Read-only; never writes Map.md. */
  openSearch(): void {
    ensureCanvasCatalog();
    if (!this.legacy) { new Notice(t("canvas.search.noMap")); return; }
    this.searchOpen = true;
    this.render();
    this.contentEl.querySelector<HTMLInputElement>(".vam2-search-input")?.focus();
  }

  /** Centres the viewport on a visible node and focuses its card. View-only: no write, collapsed nodes are not expanded. */
  focusNode(id: string): boolean {
    if (!this.legacy) return false;
    const node = visibleNodes(this.legacy.map.nodes).find(n => n.id === id);
    if (!node) return false;
    const el = this.contentEl.querySelector<HTMLElement>(".vam2-canvas-viewport");
    const w = el?.clientWidth || this.contentEl.clientWidth, h = el?.clientHeight || this.contentEl.clientHeight;
    this.view = sanitizeViewport({ x: w / 2 - (node.x + 120) * this.view.zoom, y: h / 2 - (node.y + 30) * this.view.zoom, zoom: this.view.zoom });
    this.render();
    const card = Array.from(this.contentEl.querySelectorAll<HTMLElement>(".vam2-topic-card")).find(c => c.dataset.nodeId === id);
    card?.focus();
    return true;
  }

  private renderSearch(root: HTMLElement): void {
    if (!this.searchOpen || !this.legacy) return;
    const box = root.createDiv({ cls: "vam2-search" });
    const input = box.createEl("input", { type: "search", cls: "vam2-search-input", value: this.searchQuery,
      attr: { placeholder: t("canvas.search.placeholder"), "aria-label": t("canvas.search.label") } });
    const status = box.createDiv({ cls: "vam2-muted", attr: { "aria-live": "polite" } });
    const list = box.createEl("ul", { cls: "vam2-search-results" });
    const update = () => {
      this.searchQuery = input.value;
      list.empty();
      const hits = this.legacy ? searchNodes(this.legacy, input.value) : [];
      status.textContent = input.value.trim() ? (hits.length ? t("canvas.search.results", { count: hits.length }) : t("canvas.search.none")) : "";
      for (const hit of hits) {
        list.createEl("li").createEl("button", { text: hit.label, attr: { "data-node-id": hit.id } })
          .addEventListener("click", () => { this.focusNode(hit.id); });
      }
    };
    input.addEventListener("input", update);
    input.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); this.searchOpen = false; this.render(); }
      else if (event.key === "Enter") {
        const first = this.legacy ? searchNodes(this.legacy, input.value, 1)[0] : undefined;
        if (first) { event.preventDefault(); this.focusNode(first.id); }
      }
    });
    update();
  }

  private vault() { return this.app.vault; }
  private mapFile(): TFile {
    const file = this.legacyPath ? this.app.vault.getAbstractFileByPath(this.legacyPath) : null;
    if (!(file instanceof TFile)) throw new Error(t("canvas.error.fileMissing"));
    return file;
  }
  /** DATA-02/03: create-only, read-back-verified backups in the vault. */
  private backupStore(): BackupStore { return vaultBackupStore(this.app); }
  /** Path of the map currently open in this view (handled by the view's own rename-follow). */
  openMapPath(): string | null { return this.legacyPath ?? null; }
  /** Adopts a new snapshot from the controller (write, undo/redo, external reload). */
  private adopt(text: string): void {
    try { this.legacy = readLegacyMap(text); }
    catch (error) { new Notice(t("canvas.notice.invalid", { error: String(error) })); }
    // MAP-06: ids removed by an undo, redo or external edit drop out of the selection and focus.
    if (this.legacy) {
      const nodes = this.legacy.map.nodes;
      this.selection = pruneSelection(this.selection, nodes);
      if (this.focusIds) {
        const live = new Set(nodes.map(n => n.id));
        const kept = new Set([...this.focusIds].filter(id => live.has(id)));
        this.focusIds = kept.size ? kept : null;
      }
    }
    this.render();
  }

  private closeLegacy(): void {
    this.controller.close();
    this.searchOpen = false; this.searchQuery = "";
    this.selection = emptySelection(); this.focusIds = null;
    this.legacy = null; this.legacyPath = null; this.view = sanitizeViewport(undefined); this.render();
  }

  /** Writes a standalone HTML copy next to Map.md. Create-only: never overwrites an existing file. */
  private async exportHtml(): Promise<void> {
    if (!this.legacy || !this.legacyPath) return;
    try {
      const html = exportMapToHtml(legacyToTopicMap(this.legacy.map), [], { resolveImage: () => null });
      const base = this.legacyPath.replace(/\.md$/i, "");
      const target = freeExportPath(base, path => this.app.vault.getAbstractFileByPath(path) !== null);
      await this.app.vault.create(target, html);
      new Notice(t("canvas.export.done", { path: target }));
    } catch (error) {
      new Notice(t("canvas.export.htmlFailed", { error: String(error) }));
    }
  }

  /** Writes a single-file offline page-turn ebook (default outline) next to Map.md. Create-only; Map.md is never written. */
  private async exportEbook(): Promise<void> {
    if (!this.legacy || !this.legacyPath) return;
    try {
      const map = legacyToTopicMap(this.legacy.map);
      const html = renderBook(map, defaultOutline(map), []);
      const base = this.legacyPath.replace(/\.md$/i, "") + " ebook";
      const target = freeExportPath(base, path => this.app.vault.getAbstractFileByPath(path) !== null);
      await this.app.vault.create(target, html);
      new Notice(t("canvas.export.done", { path: target }));
    } catch (error) {
      new Notice(t("canvas.export.ebookFailed", { error: String(error) }));
    }
  }

  /** Our own writes are ignored by the controller; any other change to the open Map.md resets history to disk. */
  private async onExternalModify(file: TAbstractFile): Promise<void> {
    if (!(file instanceof TFile) || file.path !== this.legacyPath || !this.controller.session) return;
    const disk = await this.app.vault.read(file);
    if (file.path !== this.legacyPath) return;
    this.controller.onExternalModify(disk);
  }

  private async openLegacy(file: TFile): Promise<void> {
    try {
      const content = await this.app.vault.read(file);
      const legacy = readLegacyMap(content);
      this.legacy = legacy;
      if (this.legacyPath !== file.path) this.view = sanitizeViewport(legacy.map.viewport);
      this.legacyPath = file.path;
      this.controller.open(file.path, content);
      this.render();
    } catch (error) {
      new Notice(t("canvas.notice.openFailed", { error: String(error) }));
    }
  }

  private async editLegacy(edit: LegacyEdit): Promise<boolean> {
    return this.controller.edit([edit]);
  }

  /** Creates a new note (create-only), then links it into the map. A failed link never deletes the note. */
  private async createTopic(title: string, parentId: string | null): Promise<void> {
    if (!this.legacy || this.controller.busy) return;
    let plan;
    try {
      plan = planNewTopicNote(this.legacy, parentId, title, path => this.app.vault.getAbstractFileByPath(path) !== null, () => crypto.randomUUID(), this.legacyPath?.includes("/") ? this.legacyPath.replace(/\/[^/]*$/, "") : "");
      await this.app.vault.create(plan.path, plan.content);
    } catch (error) { new Notice(t("canvas.notice.topicFailed", { error: String(error) })); return; }
    if (!await this.editLegacy(plan.edit)) new Notice(t("canvas.notice.topicUnlinked", { path: plan.path }));
  }

  /** Restores the newest verified backup of this map as one undoable step; refused if the disk moved on. */
  private async restoreLatestBackup(): Promise<void> {
    if (!this.legacyPath) return;
    // Strict name match, newest first (collision suffixes ordered correctly); lookalikes ignored.
    const latestPath = listBackups(this.legacyPath, this.app.vault.getMarkdownFiles().map(f => f.path))[0];
    const latest = latestPath ? this.app.vault.getAbstractFileByPath(latestPath) : null;
    if (!(latest instanceof TFile)) { new Notice(t("canvas.backup.none")); return; }
    if (!window.confirm(t("canvas.backup.confirm", { path: latest.path }))) return;
    const backupText = await this.app.vault.read(latest);
    await this.controller.restore(backupText);
  }

  /** Interactive pan/zoom canvas. Drag or arrow-key moves persist via the guarded history (undoable). */
  private renderCanvas(root: HTMLElement, nodes: readonly LegacyNode[]): void {
    const toolbar = root.createDiv({ cls: "vam2-title-editor vam2-canvas-toolbar" });
    const viewportEl = root.createDiv({ cls: "vam2-canvas-viewport", attr: { tabindex: "0", "aria-label": t("canvas.canvas.label") } });
    const layer = viewportEl.createDiv({ cls: "vam2-canvas" });
    const applyView = () => {
      layer.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${this.view.zoom})`;
      zoomLabel.textContent = Math.round(this.view.zoom * 100) + "%";
    };
    const center = () => ({ x: viewportEl.clientWidth / 2, y: viewportEl.clientHeight / 2 });
    toolbar.createEl("button", { text: "−", attr: { "aria-label": t("canvas.zoom.out") } }).addEventListener("click", () => { this.view = zoomAt(this.view, center(), 1 / 1.2); applyView(); });
    const zoomLabel = toolbar.createSpan({ cls: "vam2-zoom-label" });
    toolbar.createEl("button", { text: "+", attr: { "aria-label": t("canvas.zoom.in") } }).addEventListener("click", () => { this.view = zoomAt(this.view, center(), 1.2); applyView(); });
    toolbar.createEl("button", { text: t("canvas.zoom.fit") }).addEventListener("click", () => {
      this.view = fitToNodes(visibleNodes(nodes), viewportEl.clientWidth, viewportEl.clientHeight); applyView();
    });

    const focus = this.focusIds;
    const shown = visibleNodes(nodes).filter(n => !focus || focus.has(n.id));
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "vam2-connections");
    layer.appendChild(svg);
    const paths = new Map<string, SVGPathElement>();
    const drawEdges = (override?: { id: string; x: number; y: number }) => {
      const positioned = shown.map(n => override && n.id === override.id ? { ...n, x: override.x, y: override.y } : n);
      for (const edge of edgesFor(positioned)) {
        let path = paths.get(edge.childId);
        if (!path) {
          path = document.createElementNS("http://www.w3.org/2000/svg", "path");
          path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "2");
          svg.appendChild(path); paths.set(edge.childId, path);
        }
        path.setAttribute("d", edge.d);
      }
    };
    drawEdges();

    for (const node of shown) {
      const card = layer.createDiv({ cls: "vam2-topic-card", attr: { tabindex: "0", role: "group", "aria-label": t("canvas.node.cardLabel", { label: topicLabel(node) }), "data-node-id": node.id } });
      card.style.left = node.x + "px";
      card.style.top = node.y + "px";
      card.createEl("strong", { text: topicLabel(node) });
      const hiddenCount = node.collapsed ? descendantCount(nodes, node.id) : 0;
      card.createEl("small", { text: hiddenCount ? t("canvas.node.hidden", { id: node.id, count: hiddenCount }) : node.id });
      this.renderCardActions(card, node, nodes);
      card.addEventListener("focus", () => { this.selectedId = node.id; });
      card.addEventListener("keydown", event => {
        if (event.target !== card) return;
        const action = mapKeyAction({ key: event.key, mod: event.ctrlKey || event.metaKey, shift: event.shiftKey, editingText: false });
        if (action === "remove") {
          event.preventDefault();
          if (window.confirm(t("canvas.node.removeConfirm"))) void this.editLegacy({ type: "remove-node", id: node.id });
          return;
        }
        if (action === "open") {
          const note = this.app.vault.getAbstractFileByPath(node.path);
          if (note instanceof TFile) { event.preventDefault(); void this.app.workspace.getLeaf(true).openFile(note); }
          return;
        }
        if (action !== "nudge") return;
        const edit = nudge(node, event.key, event.shiftKey ? 100 : 20);
        if (edit) { event.preventDefault(); void this.editLegacy(edit); }
      });
      if (this.selection.ids.has(node.id)) card.addClass("is-selected");
      card.addEventListener("pointerdown", event => {
        this.selectedId = node.id;
        if (event.button === 0 && !(event.target as HTMLElement).closest("button, select, input")) {
          this.selection = toggleSelection(this.selection, node.id, event.shiftKey || event.metaKey || event.ctrlKey);
          for (const c of Array.from(layer.querySelectorAll<HTMLElement>(".vam2-topic-card"))) c.toggleClass("is-selected", this.selection.ids.has(c.dataset.nodeId ?? ""));
        }
        if (event.button !== 0 || (event.target as HTMLElement).closest("button, select, input")) return;
        event.stopPropagation();
        let drag = beginDrag(node, { x: event.clientX, y: event.clientY });
        card.setPointerCapture(event.pointerId);
        const move = (e: PointerEvent) => {
          drag = updateDrag(drag, { x: e.clientX, y: e.clientY }, this.view.zoom);
          if (!drag.moved) return;
          card.addClass("is-dragging");
          card.style.left = drag.current.x + "px"; card.style.top = drag.current.y + "px";
          drawEdges({ id: node.id, ...drag.current });
        };
        const end = (e: PointerEvent) => {
          card.removeEventListener("pointermove", move);
          card.removeEventListener("pointerup", end);
          card.removeEventListener("pointercancel", end);
          card.removeClass("is-dragging");
          const edit = e.type === "pointerup" ? finishDrag(drag) : null;
          if (edit) void this.editLegacy(edit);
          else { card.style.left = node.x + "px"; card.style.top = node.y + "px"; drawEdges(); }
        };
        card.addEventListener("pointermove", move);
        card.addEventListener("pointerup", end);
        card.addEventListener("pointercancel", end);
      });
    }

    viewportEl.addEventListener("pointerdown", event => {
      if ((event.button !== 0 && event.button !== 1) || (event.target as HTMLElement).closest(".vam2-topic-card")) return;
      let last = { x: event.clientX, y: event.clientY };
      viewportEl.setPointerCapture(event.pointerId);
      viewportEl.addClass("is-panning");
      const move = (e: PointerEvent) => { this.view = pan(this.view, e.clientX - last.x, e.clientY - last.y); last = { x: e.clientX, y: e.clientY }; applyView(); };
      const end = () => {
        viewportEl.removeEventListener("pointermove", move);
        viewportEl.removeEventListener("pointerup", end);
        viewportEl.removeEventListener("pointercancel", end);
        viewportEl.removeClass("is-panning");
      };
      viewportEl.addEventListener("pointermove", move);
      viewportEl.addEventListener("pointerup", end);
      viewportEl.addEventListener("pointercancel", end);
    });
    viewportEl.addEventListener("wheel", event => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const rect = viewportEl.getBoundingClientRect();
        this.view = zoomAt(this.view, { x: event.clientX - rect.left, y: event.clientY - rect.top }, Math.exp(-event.deltaY * 0.0015));
      } else {
        this.view = pan(this.view, -event.deltaX, -event.deltaY);
      }
      applyView();
    }, { passive: false });
    viewportEl.addEventListener("keydown", event => {
      if (event.target !== viewportEl) return;
      if (event.key === "+" || event.key === "=") this.view = zoomAt(this.view, center(), 1.2);
      else if (event.key === "-") this.view = zoomAt(this.view, center(), 1 / 1.2);
      else if (event.key === "0") this.view = fitToNodes(shown, viewportEl.clientWidth, viewportEl.clientHeight);
      else return;
      event.preventDefault(); applyView();
    });
    applyView();
  }

  private renderCardActions(card: HTMLElement, node: LegacyNode, nodes: readonly LegacyNode[]): void {
    const note = this.app.vault.getAbstractFileByPath(node.path);
    const actions = card.createDiv({ cls: "vam2-card-actions" });
    if (note instanceof TFile) {
      actions.createEl("button", { text: t("canvas.note.open") }).addEventListener("click", () => {
        void this.app.workspace.getLeaf(true).openFile(note);
      });
    }
    const parentPicker = actions.createEl("select", { attr: { "aria-label": t("canvas.node.parent") } });
    parentPicker.createEl("option", { text: t("canvas.node.root"), value: "" });
    for (const candidate of nodes) {
      if (candidate.id !== node.id) parentPicker.createEl("option", { text: topicLabel(candidate), value: candidate.id });
    }
    parentPicker.value = node.parentId ?? "";
    actions.createEl("button", { text: t("canvas.node.setParent") }).addEventListener("click", () => {
      const parentId = parentPicker.value || null;
      if (parentId !== node.parentId && window.confirm(t("canvas.node.setParentConfirm"))) {
        void this.editLegacy({ type: "reparent", id: node.id, parentId });
      }
    });
    actions.createEl("button", { text: node.collapsed ? t("canvas.node.expand") : t("canvas.node.collapse") }).addEventListener("click", () => {
      void this.editLegacy({ type: "collapse", id: node.id, collapsed: !node.collapsed });
    });
    actions.createEl("button", { text: t("canvas.node.remove") }).addEventListener("click", () => {
      if (window.confirm(t("canvas.node.removeConfirm"))) {
        void this.editLegacy({ type: "remove-node", id: node.id });
      }
    });
  }

  private render(): void {
    this.contentEl.empty();
    const root = this.contentEl.createDiv({ cls: "vam2-root" });
    root.addEventListener("keydown", event => {
      const target = event.target as HTMLElement;
      const editingText = target.matches("input, textarea, select, [contenteditable='true']");
      const action = mapKeyAction({ key: event.key, mod: event.ctrlKey || event.metaKey, shift: event.shiftKey, editingText });
      if (action === "undo" && this.controller.canUndo()) { event.preventDefault(); void this.controller.undo(); }
      else if (action === "redo" && this.controller.canRedo()) { event.preventDefault(); void this.controller.redo(); }
    });
    root.createEl("h2", { text: t("canvas.view.heading") });
    root.createEl("p", { text: t("canvas.view.intro"), cls: "vam2-muted" });
    const maps = this.app.vault.getMarkdownFiles().filter(file => file.name === "Map.md");
    const selector = root.createEl("select");
    selector.createEl("option", { text: t("canvas.map.select"), value: "" });
    for (const file of maps) selector.createEl("option", { text: file.path, value: file.path });
    selector.value = this.legacyPath ?? "";
    selector.addEventListener("change", () => {
      const file = this.app.vault.getAbstractFileByPath(selector.value);
      if (file instanceof TFile) void this.openLegacy(file);
    });

    if (this.legacy) {
      root.createEl("h3", { text: this.legacy.map.title });
      root.createEl("button", { text: t("canvas.map.reload") }).addEventListener("click", () => {
        const file = this.legacyPath ? this.app.vault.getAbstractFileByPath(this.legacyPath) : null;
        if (file instanceof TFile) void this.openLegacy(file);
      });
      const historyRow = root.createDiv({ cls: "vam2-title-editor" });
      const undoButton = historyRow.createEl("button", { text: t("canvas.history.undo") });
      undoButton.disabled = !this.controller.canUndo();
      undoButton.addEventListener("click", () => { void this.controller.undo(); });
      const redoButton = historyRow.createEl("button", { text: t("canvas.history.redo") });
      redoButton.disabled = !this.controller.canRedo();
      redoButton.addEventListener("click", () => { void this.controller.redo(); });
      const titleRow = root.createDiv({ cls: "vam2-title-editor" });
      const titleInput = titleRow.createEl("input", { type: "text", value: this.legacy.map.title });
      titleRow.createEl("button", { text: t("canvas.map.rename") }).addEventListener("click", () => {
        if (titleInput.value.trim() && window.confirm(t("canvas.map.renameConfirm"))) {
          void this.editLegacy({ type: "rename-map", title: titleInput.value });
        }
      });
      root.createEl("p", { text: t("canvas.map.summary", { count: this.legacy.map.nodes.length }) });
      const addRow = root.createDiv({ cls: "vam2-title-editor" });
      const notePicker = addRow.createEl("select");
      notePicker.createEl("option", { text: t("canvas.note.choose"), value: "" });
      for (const note of this.app.vault.getMarkdownFiles()) {
        if (note.path === this.legacyPath || this.legacy.map.nodes.some(node => node.path === note.path)) continue;
        notePicker.createEl("option", { text: note.path, value: note.path });
      }
      addRow.createEl("button", { text: t("canvas.note.add") }).addEventListener("click", () => {
        if (!notePicker.value || !window.confirm(t("canvas.note.addConfirm"))) return;
        const at = placeNewNode(this.legacy?.map.nodes ?? [], null);
        void this.editLegacy({ type: "add-node", id: crypto.randomUUID(), path: notePicker.value, parentId: null, x: at.x, y: at.y });
      });
      const newRow = root.createDiv({ cls: "vam2-title-editor" });
      const newTitle = newRow.createEl("input", { type: "text", cls: "vam2-new-topic-title", attr: { placeholder: t("canvas.topic.newTitle"), "aria-label": t("canvas.topic.newTitle") } });
      const newParent = newRow.createEl("select", { attr: { "aria-label": t("canvas.topic.newParent") } });
      newParent.createEl("option", { text: t("canvas.node.root"), value: "" });
      for (const node of this.legacy.map.nodes) newParent.createEl("option", { text: topicLabel(node), value: node.id });
      newRow.createEl("button", { text: t("canvas.topic.create") }).addEventListener("click", () => {
        if (!newTitle.value.trim()) return;
        void this.createTopic(newTitle.value, newParent.value || null);
      });
      this.renderSearch(root);
      this.renderCanvas(root, this.legacy.map.nodes);
      root.createEl("button", { text: t("canvas.export.html") }).addEventListener("click", () => { void this.exportHtml(); });
      root.createEl("button", { text: t("canvas.export.ebook") }).addEventListener("click", () => { void this.exportEbook(); });
      root.createEl("button", { text: t("canvas.backup.restoreLatest") }).addEventListener("click", () => { void this.restoreLatestBackup(); });
      root.createEl("button", { text: t("canvas.map.close") }).addEventListener("click", () => {
        this.closeLegacy();
      });
      return;
    }

    root.createEl("h3", { text: t("canvas.demo.heading", { title: this.map.title }) });
    const list = root.createEl("ul");
    for (const topic of this.map.topics) list.createEl("li", { text: topic.title });
    root.createEl("button", { text: t("canvas.demo.add") }).addEventListener("click", () => {
      this.map = applyCommand(this.map, {
        type: "add-topic", id: crypto.randomUUID(),
        title: t("canvas.demo.topic", { n: this.map.topics.length + 1 }), parentId: null
      });
      this.render();
    });
  }
}

/** DATA-02/03: create-only, read-back-verified backups in the vault. */
function vaultBackupStore(app: App): BackupStore {
  return {
    exists: path => app.vault.getAbstractFileByPath(path) !== null,
    create: async (path, text) => { await app.vault.create(path, text); new Notice("Backup saved: " + path); },
    read: async path => { const f = app.vault.getAbstractFileByPath(path); if (!(f instanceof TFile)) throw new Error("Backup missing: " + path); return app.vault.read(f); },
  };
}

export default class Vam2Plugin extends Plugin {
  /** Rename repairs run strictly one after another so two renames never race on the same map. */
  private repairQueue: Promise<void> = Promise.resolve();
  /** DATA-03: retarget node paths in maps that are not open when a note or folder is renamed. */
  private queueClosedMapRepair(oldPath: string, newPath: string): void {
    this.repairQueue = this.repairQueue.then(async () => {
      const skip = new Set<string>();
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        const open = leaf.view instanceof MapView ? leaf.view.openMapPath() : null;
        if (open) skip.add(open);
      }
      const vault = this.app.vault;
      const result = await repairClosedMaps({
        list: async () => vault.getMarkdownFiles().map(f => f.path),
        read: async path => { const f = vault.getAbstractFileByPath(path); if (!(f instanceof TFile)) throw new Error("missing"); return vault.cachedRead(f); },
        process: async (path, fn) => { const f = vault.getAbstractFileByPath(path); if (!(f instanceof TFile)) throw new Error("missing: " + path); await vault.process(f, fn); },
        backups: vaultBackupStore(this.app),
        now: () => new Date(),
      }, oldPath, newPath, skip, { yieldEvery: 50, yieldFn: () => new Promise<void>(r => { window.setTimeout(r, 0); }) });
      if (result.repaired.length) new Notice("Updated links in " + result.repaired.length + " map(s) after rename");
      if (result.conflicts.length) new Notice("Could not update map(s) after rename (not retried): " + result.conflicts.join(", "), 10000);
    }).catch(error => { new Notice("Map rename repair failed: " + String(error)); });
  }
  private vamSettings: PluginSettings = loadPluginSettings(undefined);
  /** AI-01/REL-02: every CLI child goes through this registry so onunload can kill it. */
  private registry: ProviderRegistry = createProviderRegistry(createNodeSpawn(), () => this.vamSettings.provider);
  async onload(): Promise<void> {
    this.vamSettings = loadPluginSettings(await this.loadData());
    this.addSettingTab(new VamSettingsTab(this.app, this, {
      settings: () => this.vamSettings,
      save: async next => { this.vamSettings = loadPluginSettings(next); await this.saveData(this.vamSettings); },
      registry: this.registry,
    }));
    this.addCommand({ id: "check-ai-provider", name: "Check AI provider", callback: () => {
      void this.registry.health().then(r => { new Notice((r.ok ? "Provider OK: " : "Provider unavailable: ") + r.detail, 8000); });
    } });
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(this.app.vault.on("rename", (file, oldPath) => { this.queueClosedMapRepair(oldPath, file.path); }));
    });
    this.registerView(VIEW_TYPE, leaf => { const v = new MapView(leaf); v.setProviderSource(() => this.registry.current()); return v; });
    this.addRibbonIcon("network", "Open VAM 2.0", () => { void this.activateView(); });
    this.addCommand({ id: "open-map", name: "Open experimental map", callback: () => { void this.activateView(); } });
    this.addCommand({ id: "create-map", name: "Create new map", callback: () => { void this.createMap(); } });
    this.addCommand({ id: "undo-map-edit", name: "Undo map edit", callback: () => { this.mapView()?.undo(); } });
    this.addCommand({ id: "redo-map-edit", name: "Redo map edit", callback: () => { this.mapView()?.redo(); } });
    this.addCommand({ id: "fit-map", name: "Fit map", callback: () => { this.mapView()?.fitMap(); } });
    this.addCommand({ id: "create-topic-note", name: "Create topic note", callback: () => {
      if (!this.mapView()?.focusNewTopic()) new Notice("Open a map first to create a topic note");
    } });
    this.registerLaneCommands();
  }
  /** Wave wiring: picker, search, expand, reviewed ebook, backup restore. All inert without an open map. */
  private registerLaneCommands(): void {
    const app = this.app, vault = app.vault;
    const notify = (m: string) => { new Notice(m); };
    const access = {
      doc: () => this.mapView()?.currentDoc() ?? null,
      mapPath: () => this.mapView()?.openMapPath() ?? null,
      controller: () => this.mapView()?.mapController() ?? null,
      notify,
    };
    const exists = (p: string) => vault.getAbstractFileByPath(p) !== null;
    /** Create-only: refuses existing paths so a note is never overwritten. */
    const createOnly = async (p: string, c: string) => { if (exists(p)) throw new Error("exists: " + p); await vault.create(p, c); };
    registerMapPicker(this, {
      listMarkdown: async () => Promise.all(vault.getMarkdownFiles().map(async f => ({ path: f.path, text: await vault.cachedRead(f) }))),
      open: async path => {
        const f = vault.getAbstractFileByPath(path);
        if (!(f instanceof TFile)) throw new Error("missing: " + path);
        const view = await this.activateView();
        if (view) await view.openMapFile(f);
      },
      notify,
      present: s => { new MapPickerModal(app, s).open(); },
    });
    registerMapSearch(this, { ...access, focus: id => this.mapView()?.focusNode(id) ?? false, present: s => { new MapSearchModal(app, s).open(); } });
    registerExpandCommand(this, {
      ...access,
      provider: () => this.registry.current(),
      selectedNodeId: () => this.mapView()?.selectedNodeId() ?? null,
      exists,
      createNote: createOnly,
    }, flow => { const m = new ExpandModal(app, flow); m.open(); return m; });
    registerBookOutline(this, {
      doc: access.doc, mapPath: access.mapPath, notify,
      provider: () => this.registry.current(),
      exists, create: createOnly,
      openReview: session => { new BookOutlineModal(app, session, defaultTranslate).open(); },
      // BOOK-02: chapter text from the provider, falling back to existing topic notes (read-only).
      readNote: async p => { const f = vault.getAbstractFileByPath(p); return f instanceof TFile ? vault.cachedRead(f) : null; },
    });
    // MAP-05/CHAT-01/CHAT-02: map chat; writes only through ViewController.edit (one undo step per reply).
    registerCatalog(MAP_CHAT_MESSAGES);
    const readOpenMap = async () => {
      const p = access.mapPath(); const f = p ? vault.getAbstractFileByPath(p) : null;
      if (!(f instanceof TFile)) throw new Error("missing map");
      return vault.read(f);
    };
    registerMapChat(this, {
      access, provider: () => this.registry.current(), t,
      focusId: () => this.mapView()?.selectedNodeId() ?? null,
      readDisk: readOpenMap,
    }, flow => { new ChatModal(app, flow, t).open(); });
    // AI-03/AI-04/AI-09: research the selected branch; create-only notes, one linking edit.
    let researchModal: ResearchProgressModal | null = null;
    const rt = (k: string, v?: Record<string, string | number>) => researchTranslate(getLocale())(k, v);
    registerResearchCommand(this, {
      access, provider: () => this.registry.current(), t: rt, exists, createNote: createOnly,
      onProgress: (done, total) => { researchModal?.progress(done, total); },
    }, () => this.mapView()?.selectedNodeId() ?? null, run => {
      researchModal = new ResearchProgressModal(app, run, rt);
      researchModal.open();
      void run.result.finally(() => { researchModal = null; });
    });
    // AI-04: issue tree → review → create-only notes (one linking edit) → optional Research all.
    const issueLocale = (): IssueLocale => { const l = getLocale(); return l === "zh-TW" || l === "zh-CN" ? l : "en"; };
    registerIssueTreeCommand(this, {
      access, provider: () => this.registry.current(), t: rt, exists, createNote: createOnly, locale: issueLocale(),
      onProgress: (done, total) => { researchModal?.progress(done, total); },
    }, () => this.mapView()?.selectedNodeId() ?? null, session => {
      new IssueTreeModal(app, session, issueTreeTranslate(issueLocale()), run => {
        researchModal = new ResearchProgressModal(app, run, rt);
        researchModal.open();
        void run.result.finally(() => { researchModal = null; });
      }).open();
    });
    // MAP-06/MAP-07: selection/branch commands. fit-map and create-topic-note are already registered above.
    const branchHost = { app, addCommand: (c: Parameters<Plugin["addCommand"]>[0]) => (c.id === "fit-map" || c.id === "create-topic-note") ? c : this.addCommand(c) };
    registerBranchCommands(branchHost, access, () => this.mapView()?.currentSelection() ?? emptySelection(), {
      fit: () => { this.mapView()?.fitMap(); },
      createTopic: () => { this.mapView()?.focusNewTopic(); },
      setFocus: ids => { this.mapView()?.setFocus(ids); },
    });
    // DATA-03: read-only workspace report (no writes, no deletes).
    registerWorkspaceReport(this, {
      files: () => vault.getMarkdownFiles().map(f => ({ path: f.path, read: () => vault.cachedRead(f) })),
      exists, notify, locale: () => getLocale(),
    }, report => { new WorkspaceReportModal(app, report, (k, p) => compatibilityText(getLocale(), k, p)).open(); });
    const text = (k: string, p?: Readonly<Record<string, string | number>>) => compatibilityText("en", k, p);
    const backupDeps: BackupRestoreDeps = {
      ...access,
      listPaths: () => vault.getFiles().map(f => f.path),
      read: async p => { const f = vault.getAbstractFileByPath(p); if (!(f instanceof TFile)) throw new Error("missing: " + p); return vault.read(f); },
      confirm: msg => confirmDialog(app, msg, "Restore", "Cancel"),
      text,
    };
    this.addCommand({ id: "restore-backup", name: "Restore map from backup…", callback: () => {
      void listBackupsForRestore(backupDeps).then(l => { if (l.kind === "ok") new BackupPickerModal(app, backupDeps, l).open(); });
    } });
  }
  onunload(): void { this.registry.killAll(); }
  private mapView(): MapView | null {
    const view = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0]?.view;
    return view instanceof MapView ? view : null;
  }
  /** Create-only: never overwrites an existing file. */
  private async createMap(): Promise<void> {
    try {
      const active = this.app.workspace.getActiveFile();
      const folder = active?.parent?.path && active.parent.path !== "/" ? active.parent.path : "";
      const plan = planNewMap("Untitled map", folder, path => this.app.vault.getAbstractFileByPath(path) !== null, () => crypto.randomUUID());
      const file = await this.app.vault.create(plan.path, plan.markdown);
      new Notice("Created map " + file.path);
      const view = await this.activateView();
      if (view) await view.openMapFile(file);
    } catch (error) {
      new Notice("Could not create map: " + String(error));
    }
  }
  private async activateView(): Promise<MapView | null> {
    const leaf = this.app.workspace.getLeaf(true);
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
    return leaf.view instanceof MapView ? leaf.view : null;
  }
}
