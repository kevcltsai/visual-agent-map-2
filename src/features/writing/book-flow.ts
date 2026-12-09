import type { TopicMap } from "../../domain/map";
import type { AgentProvider } from "../agents/provider";
import type { ImageAnchor } from "../images/image-anchors";
import { authorChapters, chapterTextMap, type AuthoredChapter, type ChapterSource } from "./chapter-author";
import type { BookOutline } from "./outline";
import {
  abandonBook, removeChapter, renameChapter, renderBook, reorderChapter, setBookTitle, startOutline, useFallback,
  type BookState, type RenderBookOptions,
} from "./book-session";

/**
 * BOOK-01 / BOOK-03: DOM-free driver for the "Write book" outline-review modal.
 *
 * The modal only translates clicks into {@link BookFlowAction}s and renders {@link BookFlowState}.
 * Safety properties (tested in tests/writing-book-flow.test.mjs):
 *  - The flow never sees Map.md text, so no step can modify the map.
 *  - The only write is the injected `exportBook` callback, called at most once per confirm, only
 *    from the "review" phase, and only after rendering succeeded (an empty book never creates a file).
 *  - Abandon/cancel at any step before confirm performs no write; a late provider answer after
 *    cancel is discarded.
 */
export type BookFlowAction =
  | { type: "use-fallback" }
  | { type: "reorder"; from: number; to: number }
  | { type: "rename"; index: number; title: string }
  | { type: "remove"; index: number }
  | { type: "title"; title: string }
  | { type: "abandon" };

export type BookFlowStatus = "idle" | "outlining" | "editing" | "exporting" | "done" | "abandoned";

export interface BookFlowState {
  readonly status: BookFlowStatus;
  readonly book: BookState;
  /** Last user-visible error (provider failure, render or export failure). */
  readonly error?: string;
  /** Vault path created by a successful export. */
  readonly createdPath?: string;
  /** Chapter authoring progress while status is "exporting" (BOOK-02). */
  readonly progress?: { readonly done: number; readonly total: number };
}

export type ConfirmResult = { ok: true; path: string } | { ok: false; error: string };

/** Pure reducer for the editing actions. Unknown or out-of-phase actions return the same state. */
export function reduceBookFlow(state: BookFlowState, action: BookFlowAction): BookFlowState {
  if (state.status === "done" || state.status === "abandoned" || state.status === "exporting") return state;
  switch (action.type) {
    case "abandon": return { status: "abandoned", book: abandonBook(state.book) };
    case "use-fallback": {
      const book = useFallback(state.book);
      return book === state.book ? state : { status: "editing", book };
    }
    case "reorder": return withBook(state, reorderChapter(state.book, action.from, action.to));
    case "rename": return withBook(state, renameChapter(state.book, action.index, action.title));
    case "remove": return withBook(state, removeChapter(state.book, action.index));
    case "title": return withBook(state, setBookTitle(state.book, action.title));
    default: return state;
  }
}

function withBook(state: BookFlowState, book: BookState): BookFlowState {
  return book === state.book ? state : { ...state, book, error: undefined };
}

export interface BookFlowDeps {
  readonly map: TopicMap;
  readonly provider: AgentProvider | null;
  readonly anchors?: readonly ImageAnchor[];
  readonly language?: string;
  readonly renderOptions?: RenderBookOptions;
  /** Create-only export (e.g. via freeExportPath). Returns the created vault path. */
  readonly exportBook: (html: string, title: string) => Promise<string>;
  readonly onChange?: (state: BookFlowState) => void;
  /**
   * BOOK-05 (opt-in): checked after authoring and before rendering. A non-null message blocks the
   * export (nothing is written) and stays visible as the review error.
   */
  readonly validate?: (outline: BookOutline, chapters: readonly AuthoredChapter[] | null) => string | null;
  /**
   * BOOK-02 (opt-in): author chapter text before export. `sources` lists topics in confirmed
   * outline order; `provider` null means note text / title only. Cancel during authoring exports nothing.
   */
  readonly chapters?: {
    sources(outline: BookOutline, signal: AbortSignal): Promise<readonly ChapterSource[]>;
    readonly provider: AgentProvider | null;
    readonly concurrency?: number;
  };
}

export interface BookFlow {
  state(): BookFlowState;
  /** Generates the outline. Provider errors leave a "failed" book with a fallback outline. */
  start(): Promise<BookFlowState>;
  dispatch(action: BookFlowAction): BookFlowState;
  /** Renders and exports the reviewed outline. Never throws. */
  confirm(): Promise<ConfirmResult>;
  /** Aborts any in-flight provider call and abandons the flow (no write). */
  cancel(): void;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function createBookFlow(deps: BookFlowDeps): BookFlow {
  let current: BookFlowState = { status: "idle", book: { phase: "idle" } };
  let controller: AbortController | null = null;
  let authoring = false;
  const set = (next: BookFlowState): BookFlowState => {
    if (next !== current) { current = next; deps.onChange?.(current); }
    return current;
  };

  return {
    state: () => current,

    async start() {
      if (current.status !== "idle") return current;
      controller = new AbortController();
      const signal = controller.signal;
      set({ status: "outlining", book: { phase: "outlining" } });
      const book = await startOutline(deps.map, deps.provider, { signal, language: deps.language });
      // `current` may have been changed by cancel() while awaiting; re-read it without narrowing.
      const now: BookFlowState = current as BookFlowState;
      if (now.status !== "outlining" || signal.aborted) return now; // cancelled meanwhile
      controller = null;
      if (book.phase === "abandoned") return set({ status: "abandoned", book });
      if (book.phase === "failed") {
        // Provider failure falls straight back to the default outline; the error stays visible.
        return set({ status: "editing", book: useFallback(book), error: book.error });
      }
      return set({ status: "editing", book });
    },

    dispatch(action) {
      if (action.type === "abandon") { this.cancel(); return current; }
      return set(reduceBookFlow(current, action));
    },

    async confirm() {
      if (current.status !== "editing" || current.book.phase !== "review") {
        return { ok: false, error: current.status === "exporting" ? "Export already in progress" : "Nothing to export" };
      }
      const outline = current.book.outline;
      let renderOptions = deps.renderOptions;
      let authoredChapters: readonly AuthoredChapter[] | null = null;
      if (deps.chapters) {
        const before = current;
        controller = new AbortController();
        const signal = controller.signal;
        authoring = true;
        set({ ...current, status: "exporting", error: undefined, progress: { done: 0, total: 0 } });
        let authored: Awaited<ReturnType<typeof authorChapters>>;
        try {
          const sources = await deps.chapters.sources(outline, signal);
          authored = signal.aborted ? { chapters: [], cancelled: true } : await authorChapters(sources, deps.chapters.provider, {
            signal, concurrency: deps.chapters.concurrency, language: deps.language, outlineTitle: outline.title,
            onProgress: (done, total) => { if (!signal.aborted) set({ ...current, progress: { done, total } }); },
          });
        } catch (e) {
          authoring = false;
          controller = null;
          if (signal.aborted) return { ok: false, error: "Cancelled" };
          set({ ...before, error: message(e) });
          return { ok: false, error: message(e) };
        }
        authoring = false;
        controller = null;
        if (authored.cancelled || signal.aborted) {
          if ((current as BookFlowState).status !== "abandoned") set({ status: "abandoned", book: abandonBook(before.book) });
          return { ok: false, error: "Cancelled" };
        }
        set(before);
        authoredChapters = authored.chapters;
        renderOptions = { ...deps.renderOptions, text: { ...deps.renderOptions?.text, ...chapterTextMap(authored.chapters) } };
      }
      const blocked = deps.validate?.(outline, authoredChapters) ?? null;
      if (blocked) {
        set({ ...current, error: blocked });
        return { ok: false, error: blocked };
      }
      let html: string;
      try {
        html = renderBook(deps.map, outline, deps.anchors ?? [], renderOptions);
      } catch (e) {
        set({ ...current, error: message(e) });
        return { ok: false, error: message(e) };
      }
      const reviewing = current;
      set({ ...current, status: "exporting", error: undefined });
      try {
        const path = await deps.exportBook(html, outline.title);
        set({ ...reviewing, status: "done", error: undefined, createdPath: path });
        return { ok: true, path };
      } catch (e) {
        // Stay in review so the user can retry or cancel; nothing else was written.
        set({ ...reviewing, error: message(e) });
        return { ok: false, error: message(e) };
      }
    },

    cancel() {
      controller?.abort();
      controller = null;
      if (authoring) {
        authoring = false;
        set({ status: "abandoned", book: abandonBook(current.book) });
        return;
      }
      if (current.status === "exporting" || current.status === "done" || current.status === "abandoned") return;
      set({ status: "abandoned", book: abandonBook(current.book) });
    },
  };
}
