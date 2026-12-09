/**
 * Thin Obsidian modals for the wave's lane cores (AI-02 expand, BOOK-01/03 outline review,
 * DATA-02 backup picker). Every decision lives in the tested feature modules; these classes
 * render state and forward events. None of them writes the vault directly: Map.md changes go
 * through `ViewController`, note/ebook creation through the create-only deps.
 */
import { Modal, SuggestModal, type App } from "obsidian";
import type { ExpandFlow, ExpandSurface, ExpandView } from "../features/research/expand-command";
import type { BookReviewSession } from "../features/writing/book-command";
import type { OutlineReviewView } from "../features/writing/outline-review";
import { backupEntryLabel, restoreListedBackup, type BackupListing, type BackupRestoreDeps } from "../application/backup-browser";
import type { BackupEntry } from "../application/backup-browser";
import type { MapChatFlow } from "../features/canvas/map-chat";
import type { ResearchRun } from "../features/research/research-command";
import type { LegacyEdit } from "../adapters/legacy-edit";
import type { IssueTreeSession } from "../features/research/issue-tree";
import type { WorkspaceReport } from "../application/workspace-report";

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** AI-02: review generated subtopics; closing at any point aborts and applies nothing. */
export class ExpandModal extends Modal implements ExpandSurface {
  constructor(app: App, private readonly flow: ExpandFlow) { super(app); }
  onOpen(): void { this.render(this.flow.view()); }
  onClose(): void { this.flow.close(); this.contentEl.empty(); }
  render(view: ExpandView): void {
    const el = this.contentEl;
    el.empty();
    el.createEl("h3", { text: view.title });
    if (view.message) el.createEl("p", { text: view.message });
    for (const row of view.rows) {
      const label = el.createEl("label", { cls: "vam2-expand-row" });
      const box = label.createEl("input", { attr: { type: "checkbox" } });
      box.checked = row.selected;
      box.disabled = view.status !== "review";
      box.addEventListener("change", () => { this.render(this.flow.toggle(row.index)); });
      label.createSpan({ text: " " + row.title + " — " + row.path });
    }
    if (view.kept.length) {
      const list = el.createEl("ul");
      for (const p of view.kept) list.createEl("li", { text: p });
    }
    const bar = el.createDiv({ cls: "vam2-modal-actions" });
    const ok = bar.createEl("button", { text: view.confirmLabel, cls: "mod-cta" });
    ok.disabled = !view.canConfirm;
    ok.addEventListener("click", () => { void this.flow.confirm().then(() => this.render(this.flow.view())); });
    bar.createEl("button", { text: view.cancelLabel }).addEventListener("click", () => { this.close(); });
  }
}

/** BOOK-01/03: outline review; every interaction goes through `session.handle`. Close abandons. */
export class BookOutlineModal extends Modal {
  private unsubscribe: (() => void) | null = null;
  constructor(app: App, private readonly session: BookReviewSession, private readonly t: Translate) { super(app); }
  onOpen(): void {
    this.unsubscribe = this.session.subscribe(v => { this.draw(v); });
    this.draw(this.session.view());
  }
  onClose(): void { this.unsubscribe?.(); this.session.close(); this.contentEl.empty(); }
  private send(event: Parameters<BookReviewSession["handle"]>[0]): void {
    void this.session.handle(event).then(() => { this.draw(this.session.view()); });
  }
  private draw(view: OutlineReviewView): void {
    const el = this.contentEl, t = this.t;
    el.empty();
    const title = el.createEl("input", { attr: { type: "text" } });
    title.value = view.bookTitle;
    title.disabled = !view.canEdit;
    title.addEventListener("change", () => { this.send({ type: "title", title: title.value }); });
    el.createEl("p", { text: t(view.statusKey) + (view.error ? ": " + view.error : "") });
    for (const row of view.rows) {
      const line = el.createDiv({ cls: "vam2-outline-row" });
      const name = line.createEl("input", { attr: { type: "text" } });
      name.value = row.title;
      name.disabled = !view.canEdit;
      name.addEventListener("change", () => { this.send({ type: "rename", index: row.index, title: name.value }); });
      const btn = (label: string, enabled: boolean, ev: Parameters<BookReviewSession["handle"]>[0]) => {
        const b = line.createEl("button", { text: label });
        b.disabled = !enabled || !view.canEdit;
        b.addEventListener("click", () => { this.send(ev); });
      };
      btn("↑", row.canMoveUp, { type: "move-up", index: row.index });
      btn("↓", row.canMoveDown, { type: "move-down", index: row.index });
      btn("✕", row.canRemove, { type: "remove", index: row.index });
    }
    if (view.createdPath) el.createEl("p", { text: view.createdPath });
    const bar = el.createDiv({ cls: "vam2-modal-actions" });
    const ok = bar.createEl("button", { text: t("writing.outline.confirm"), cls: "mod-cta" });
    ok.disabled = !view.confirm.enabled;
    if (view.confirm.reasonKey) ok.title = t(view.confirm.reasonKey);
    ok.addEventListener("click", () => { this.send({ type: "confirm" }); });
    bar.createEl("button", { text: t("writing.outline.cancel") }).addEventListener("click", () => { this.close(); });
  }
}

/** DATA-02: choose a backup; invalid rows are listed but refused by `restoreListedBackup`. */
export class BackupPickerModal extends SuggestModal<BackupEntry> {
  constructor(app: App, private readonly deps: BackupRestoreDeps, private readonly listing: Extract<BackupListing, { kind: "ok" }>) { super(app); }
  getSuggestions(query: string): BackupEntry[] {
    const q = query.trim().toLowerCase();
    return this.listing.entries.filter(e => !q || e.takenAt.toLowerCase().includes(q) || e.path.toLowerCase().includes(q));
  }
  renderSuggestion(entry: BackupEntry, el: HTMLElement): void {
    el.createDiv({ text: backupEntryLabel(entry, this.deps.text) });
    el.createEl("small", { text: entry.path });
  }
  onChooseSuggestion(entry: BackupEntry): void { void restoreListedBackup(this.deps, this.listing, entry); }
}

/** Promise-based confirm dialog; resolves false when dismissed. */
export function confirmDialog(app: App, message: string, yes: string, no: string): Promise<boolean> {
  return new Promise(resolve => {
    let done = false;
    const finish = (v: boolean) => { if (!done) { done = true; resolve(v); } };
    const m = new (class extends Modal {
      onOpen(): void {
        this.contentEl.createEl("p", { text: message });
        const bar = this.contentEl.createDiv({ cls: "vam2-modal-actions" });
        bar.createEl("button", { text: yes, cls: "mod-warning" }).addEventListener("click", () => { finish(true); this.close(); });
        bar.createEl("button", { text: no }).addEventListener("click", () => { this.close(); });
      }
      onClose(): void { finish(false); this.contentEl.empty(); }
    })(app);
    m.open();
  });
}

/**
 * MAP-05/CHAT-01/CHAT-02: map chat. Ask → preview plan → Apply (one undo step via ViewController).
 * Each applied turn gets a reply-scoped undo that `MapChatFlow.undoTurn` refuses after intervening
 * edits. Closing cancels any in-flight provider call and applies nothing pending.
 */
export class ChatModal extends Modal {
  private abort: AbortController | null = null;
  private status = "";
  constructor(app: App, private readonly flow: MapChatFlow, private readonly t: Translate) { super(app); }
  onOpen(): void { this.draw(); }
  onClose(): void { this.abort?.abort(); this.flow.cancel(); this.contentEl.empty(); }
  private draw(): void {
    const el = this.contentEl, t = this.t, flow = this.flow;
    el.empty();
    const input = el.createEl("textarea", { cls: "vam2-chat-input", attr: { placeholder: t("mapChat.placeholder"), rows: "3" } });
    const bar = el.createDiv({ cls: "vam2-modal-actions" });
    const ask = bar.createEl("button", { text: t("mapChat.ask") });
    ask.disabled = this.abort !== null;
    ask.addEventListener("click", () => {
      if (this.abort) return;
      const abort = new AbortController();
      this.abort = abort;
      this.status = "";
      this.draw();
      void flow.ask(input.value, abort.signal).finally(() => { if (this.abort === abort) this.abort = null; this.draw(); });
    });
    const plan = flow.pending;
    if (plan) {
      el.createEl("p", { text: plan.summary });
      const list = el.createEl("ul", { cls: "vam2-chat-plan" });
      for (const e of plan.edits) list.createEl("li", { text: describeEdit(e) });
      if (plan.rejected.length) el.createEl("p", { text: t("mapChat.rejected", { count: plan.rejected.length }) });
      const apply = bar.createEl("button", { text: t("mapChat.apply"), cls: "mod-cta" });
      apply.disabled = plan.edits.length === 0 || this.abort !== null;
      apply.addEventListener("click", () => { void flow.confirm().then(() => { this.draw(); }); });
    }
    bar.createEl("button", { text: t("mapChat.close") }).addEventListener("click", () => { this.close(); });
    if (this.status) el.createEl("p", { text: this.status });
    for (const turn of [...flow.turns].reverse()) {
      if (turn.appliedText === null) continue;
      const row = el.createDiv({ cls: "vam2-chat-turn" });
      row.createSpan({ text: turn.instruction });
      row.createEl("button", { text: t("mapChat.undo") }).addEventListener("click", () => {
        void flow.undoTurn(turn.id).then(() => { this.draw(); });
      });
    }
  }
}

/** Plain-text label for a proposed edit; rendered via textContent, never HTML. */
export function describeEdit(e: LegacyEdit): string {
  switch (e.type) {
    case "add-node": return `+ ${e.path}`;
    case "remove-node": return `− ${e.id}`;
    case "rename-map": return `✎ ${e.title}`;
    case "reparent": return `↳ ${e.id} → ${e.parentId ?? "∅"}`;
    case "collapse": return `${e.collapsed ? "▸" : "▾"} ${e.id}`;
    case "move": return `⇢ ${e.id}`;
  }
}

/** AI-03/AI-04: research progress with Cancel. Cancel keeps created notes (never deletes). */
export class ResearchProgressModal extends Modal {
  private text = "";
  constructor(app: App, private readonly run: ResearchRun, private readonly t: Translate) { super(app); }
  progress(done: number, total: number): void { this.text = `${done}/${total}`; this.draw(); }
  onOpen(): void {
    this.text = `0/${this.run.topicIds.length}`;
    this.draw();
    void this.run.result.finally(() => { this.close(); });
  }
  onClose(): void { this.contentEl.empty(); }
  private draw(): void {
    const el = this.contentEl;
    el.empty();
    el.createEl("p", { text: this.t("running", { count: this.run.topicIds.length }) });
    el.createEl("p", { text: this.text });
    el.createDiv({ cls: "vam2-modal-actions" }).createEl("button", { text: "✕" }).addEventListener("click", () => {
      this.run.cancel(); this.close();
    });
  }
}

/**
 * AI-04: issue-tree review. Renders session state (polled while busy); Create and Research all are
 * forwarded to the tested session. Closing the modal cancels generation/research; created notes stay.
 */
export class IssueTreeModal extends Modal {
  private timer: number | null = null;
  private last = "";
  constructor(app: App, private readonly session: IssueTreeSession, private readonly t: Translate,
    private readonly onResearch: (run: ResearchRun) => void) { super(app); }
  onOpen(): void {
    this.draw();
    this.timer = window.setInterval(() => { this.draw(); }, 250);
  }
  onClose(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    const s = this.session.state;
    if (s === "generating" || s === "review" || s === "idle") this.session.cancel();
    this.contentEl.empty();
  }
  private draw(force = false): void {
    const s = this.session;
    const key = s.state + "|" + s.nodes.length + "|" + [...s.selected].join(",") + "|" + (s.error ?? "");
    if (!force && key === this.last) return;
    this.last = key;
    const el = this.contentEl, t = this.t;
    el.empty();
    if (s.state === "generating" || s.state === "idle") { el.createEl("p", { text: t("generating") }); }
    if (s.error) el.createEl("p", { text: t("failed", { error: s.error }) });
    if (s.state === "review") {
      el.createEl("p", { text: t("review") });
      const depth = (k: string | null): number => { let d = 0; for (let c = s.nodes.find(n => n.key === k); c && d < 50; c = s.nodes.find(n => n.key === c!.parentKey)) d++; return d; };
      for (const node of s.nodes) {
        const row = el.createEl("label", { cls: "vam2-outline-row" });
        row.style.paddingLeft = (depth(node.parentKey) * 16) + "px";
        const box = row.createEl("input", { attr: { type: "checkbox" } });
        box.checked = s.selected.has(node.key);
        box.addEventListener("change", () => { s.toggle(node.key); this.draw(true); });
        row.createSpan({ text: " " + node.title });
      }
    }
    const bar = el.createDiv({ cls: "vam2-modal-actions" });
    if (s.state === "review") {
      const create = bar.createEl("button", { text: t("create"), cls: "mod-cta" });
      create.disabled = s.selected.size === 0;
      create.addEventListener("click", () => { create.disabled = true; void s.confirm().finally(() => { this.draw(true); }); });
    }
    if (s.state === "done") {
      const research = bar.createEl("button", { text: t("researchAll") });
      research.addEventListener("click", () => {
        const run = s.researchAll();
        if (run) { this.onResearch(run); this.close(); }
      });
    }
    bar.createEl("button", { text: "✕" }).addEventListener("click", () => { this.close(); });
  }
}

/** DATA-03: read-only workspace report. Lists maps, broken references and backups; changes nothing. */
export class WorkspaceReportModal extends Modal {
  constructor(app: App, private readonly report: WorkspaceReport, private readonly t: (key: string, vars?: Readonly<Record<string, string | number>>) => string) { super(app); }
  onOpen(): void {
    const r = this.report, el = this.contentEl, t = this.t;
    el.empty();
    el.createEl("h3", { text: t("compatibility.report.command") });
    el.createEl("p", { text: t("compatibility.report.summary", {
      maps: r.maps.length, broken: r.brokenRefs.length, invalid: r.invalidMaps.length,
      backups: r.backups.reduce((n, b) => n + b.count, 0),
    }) });
    el.createEl("p", { text: t("compatibility.report.readOnly") });
    const list = (items: readonly string[]) => { if (!items.length) return; const ul = el.createEl("ul"); for (const i of items.slice(0, 200)) ul.createEl("li", { text: i }); };
    list(r.brokenRefs.map(b => b.mapPath + " → " + b.path));
    list(r.invalidMaps.map(m => m.path + ": " + m.reason));
    list(r.unreadable);
  }
  onClose(): void { this.contentEl.empty(); }
}
