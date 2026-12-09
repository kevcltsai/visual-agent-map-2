import type { BookFlow, BookFlowState, ConfirmResult } from "./book-flow";

/**
 * BOOK-01 / BOOK-03: pure view model and event mapping for the outline-review modal.
 *
 * The Obsidian modal (owned by UI wiring) should only render {@link outlineReviewView} and forward
 * user gestures as {@link OutlineReviewEvent}s to {@link handleOutlineReviewEvent}. All decisions
 * (what can be moved, removed or confirmed) live here so they are testable without a DOM.
 * The only write remains `BookFlowDeps.exportBook`, reached exclusively through a "confirm" event.
 */
export interface OutlineRow {
  readonly index: number;
  readonly title: string;
  readonly topicIds: readonly string[];
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly canRemove: boolean;
}

export type ConfirmBlockReason = "not-ready" | "busy" | "finished" | "empty" | "no-topics";

export function outlineRows(s: BookFlowState): OutlineRow[] {
  if (s.book.phase !== "review") return [];
  const editable = s.status === "editing";
  const chapters = s.book.outline.chapters;
  return chapters.map((c, index) => ({
    index,
    title: c.title,
    topicIds: [...c.topicIds],
    canMoveUp: editable && index > 0,
    canMoveDown: editable && index < chapters.length - 1,
    canRemove: editable && chapters.length > 1,
  }));
}

export function canConfirm(s: BookFlowState): { ok: boolean; reason?: ConfirmBlockReason } {
  if (s.status === "exporting") return { ok: false, reason: "busy" };
  if (s.status === "done" || s.status === "abandoned") return { ok: false, reason: "finished" };
  if (s.status !== "editing" || s.book.phase !== "review") return { ok: false, reason: "not-ready" };
  const chapters = s.book.outline.chapters;
  if (!chapters.length) return { ok: false, reason: "empty" };
  if (!chapters.some(c => c.topicIds.length > 0)) return { ok: false, reason: "no-topics" };
  return { ok: true };
}

export interface OutlineReviewView {
  readonly status: BookFlowState["status"];
  readonly loading: boolean;
  readonly bookTitle: string;
  readonly rows: readonly OutlineRow[];
  readonly error?: string;
  /** i18n key (writing.*) describing the current state, for the modal's status line. */
  readonly statusKey: string;
  readonly confirm: { readonly enabled: boolean; readonly reasonKey?: string };
  readonly canEdit: boolean;
  readonly createdPath?: string;
  /** BOOK-02 chapter authoring progress; render with `writing.status.authoring` ({done}/{total}). */
  readonly progress?: { readonly done: number; readonly total: number };
}

export function outlineReviewView(s: BookFlowState): OutlineReviewView {
  const gate = canConfirm(s);
  return {
    status: s.status,
    loading: s.status === "outlining",
    bookTitle: s.book.phase === "review" ? s.book.outline.title : "",
    rows: outlineRows(s),
    error: s.error,
    statusKey: s.status === "exporting" && s.progress ? "writing.status.authoring" : `writing.status.${s.status}`,
    confirm: gate.ok ? { enabled: true } : { enabled: false, reasonKey: `writing.blocked.${gate.reason}` },
    canEdit: s.status === "editing" && s.book.phase === "review",
    createdPath: s.createdPath,
    ...(s.progress ? { progress: s.progress } : {}),
  };
}

export type OutlineReviewEvent =
  | { type: "move-up"; index: number }
  | { type: "move-down"; index: number }
  | { type: "rename"; index: number; title: string }
  | { type: "remove"; index: number }
  | { type: "title"; title: string }
  | { type: "confirm" }
  | { type: "cancel" };

export type OutlineReviewOutcome =
  | { kind: "state"; state: BookFlowState }
  | { kind: "confirmed"; result: ConfirmResult; state: BookFlowState }
  | { kind: "blocked"; reason: ConfirmBlockReason; state: BookFlowState }
  | { kind: "cancelled"; state: BookFlowState };

/**
 * Applies a UI event to the flow. Edits are validated against {@link outlineRows} so a stale or
 * forged index never reaches the reducer; confirm is gated by {@link canConfirm}. Never throws.
 */
export async function handleOutlineReviewEvent(flow: BookFlow, event: OutlineReviewEvent): Promise<OutlineReviewOutcome> {
  const s = flow.state();
  const row = "index" in event ? outlineRows(s).find(r => r.index === event.index) : undefined;
  switch (event.type) {
    case "move-up":
      if (row?.canMoveUp) flow.dispatch({ type: "reorder", from: row.index, to: row.index - 1 });
      break;
    case "move-down":
      if (row?.canMoveDown) flow.dispatch({ type: "reorder", from: row.index, to: row.index + 1 });
      break;
    case "remove":
      if (row?.canRemove) flow.dispatch({ type: "remove", index: row.index });
      break;
    case "rename":
      if (row && s.status === "editing" && typeof event.title === "string") flow.dispatch({ type: "rename", index: row.index, title: event.title });
      break;
    case "title":
      if (s.status === "editing" && typeof event.title === "string") flow.dispatch({ type: "title", title: event.title });
      break;
    case "cancel":
      flow.cancel();
      return { kind: "cancelled", state: flow.state() };
    case "confirm": {
      const gate = canConfirm(s);
      if (!gate.ok) return { kind: "blocked", reason: gate.reason!, state: s };
      const result = await flow.confirm();
      return { kind: "confirmed", result, state: flow.state() };
    }
  }
  return { kind: "state", state: flow.state() };
}
