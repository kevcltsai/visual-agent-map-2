import type { LegacyDocument } from "../../adapters/legacy-map";
import { freeExportPath, legacyToTopicMap } from "../../adapters/legacy-topic-map";
import type { AgentProvider } from "../agents/provider";
import type { ImageAnchor } from "../images/image-anchors";
import { createBookFlow, type BookFlow, type BookFlowState } from "./book-flow";
import { messages } from "./messages";
import type { AuthoredChapter, ChapterSource } from "./chapter-author";
import { validateBook } from "./book-validation";
import type { BookOutline } from "./outline";
import type { TopicMap } from "../../domain/map";
import { handleOutlineReviewEvent, outlineReviewView, type OutlineReviewEvent, type OutlineReviewOutcome, type OutlineReviewView } from "./outline-review";

/**
 * BOOK-01 / BOOK-03 command wiring, DOM- and Obsidian-free.
 *
 * `src/ui/book-outline-modal.ts` (integrator-owned) only needs to render {@link BookReviewSession.view}
 * and forward clicks to {@link BookReviewSession.handle}; closing the modal calls `close()`.
 * Safety: the map is snapshotted (read-only) when the command runs; the only write is a create-only
 * export to a free `<map> ebook[ n].html` path. Map.md and existing files are never modified or deleted.
 */

/** Structural subset of `CommandHost` (src/ui/command-host.ts); declared locally per the wave spec. */
export interface BookCommandHost {
  addCommand(cmd: { id: string; name: string; callback: () => void }): void;
}

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

export interface BookCommandDeps {
  doc(): LegacyDocument | null;
  mapPath(): string | null;
  notify(msg: string): void;
  provider(): AgentProvider | null;
  /** True if a vault file exists at `path`. */
  exists(path: string): boolean;
  /** Create-only write (e.g. `vault.create`); must reject if the path exists. */
  create(path: string, content: string): Promise<void>;
  /** Opens the review modal for the session; the modal must call `session.close()` when closed. */
  openReview(session: BookReviewSession): void;
  anchors?(): readonly ImageAnchor[];
  language?(): string | undefined;
  t?: Translate;
  /**
   * BOOK-02 (opt-in): read-only access to a topic note (vault path from the map node). When set,
   * confirm authors chapter text from the provider, falling back to note text, then the title.
   */
  readNote?: (path: string) => Promise<string | null>;
  /** Max parallel chapter calls (default 2). */
  chapterConcurrency?: number;
}

export const BOOK_COMMAND_ID = "export-ebook-reviewed";

export interface BookReviewSession {
  readonly flow: BookFlow;
  readonly mapPath: string;
  view(): OutlineReviewView;
  start(): Promise<BookFlowState>;
  handle(event: OutlineReviewEvent): Promise<OutlineReviewOutcome>;
  /** Idempotent; abandons the flow (aborting any provider call) unless it already finished. */
  close(): void;
  subscribe(listener: (view: OutlineReviewView) => void): () => void;
}

export const defaultTranslate: Translate = (key, vars = {}) =>
  (messages.en[key] ?? key).replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));

/** Create-only ebook writer placed next to Map.md; returns the created path. */
export function createEbookWriter(mapPath: string, exists: (p: string) => boolean, create: (p: string, c: string) => Promise<void>) {
  const base = mapPath.replace(/\.md$/i, "") + " ebook";
  return async (html: string): Promise<string> => {
    const target = freeExportPath(base, exists);
    if (exists(target)) throw new Error("Refusing to overwrite " + target);
    await create(target, html);
    return target;
  };
}

/** Topics in confirmed outline order (deduplicated), each with its note text read-only. */
export async function chapterSources(doc: LegacyDocument, map: TopicMap, outline: BookOutline,
  readNote: (path: string) => Promise<string | null>): Promise<ChapterSource[]> {
  const titles = new Map(map.topics.map(t => [t.id, t.title] as const));
  const paths = new Map(doc.map.nodes.map(n => [n.id, n.path] as const));
  const seen = new Set<string>();
  const out: ChapterSource[] = [];
  for (const ch of outline.chapters) for (const id of ch.topicIds) {
    if (seen.has(id) || !titles.has(id)) continue;
    seen.add(id);
    const path = paths.get(id);
    let noteText: string | null = null;
    if (typeof path === "string" && path.trim()) {
      try { noteText = await readNote(path); } catch { noteText = null; }
    }
    out.push({ topicId: id, title: titles.get(id) ?? id, noteText });
  }
  return out;
}

/**
 * BOOK-05: blocker text for the review modal, or null when export may proceed. Without authored
 * chapters (no note reader) each topic title stands in for its text, so only structural problems block.
 */
export function bookBlockerMessage(map: TopicMap, outline: BookOutline, chapters: readonly AuthoredChapter[] | null, t: Translate): string | null {
  const titles = new Map(map.topics.map(x => [x.id, x.title] as const));
  const texts = chapters ?? map.topics.map(x => ({ topicId: x.id, title: x.title, markdown: titles.get(x.id) ?? x.id, origin: "fallback" as const }));
  const blockers = validateBook(outline, texts, { knownTopicIds: new Set(titles.keys()) }).filter(i => i.level === "blocker");
  if (!blockers.length) return null;
  const lines = blockers.map(i => t("writing.issue." + i.code, { chapter: (i.chapter ?? 0) + 1 }));
  return t("writing.issue.blocked") + " " + [...new Set(lines)].join(" ");
}

/** Builds a review session for the active map, or notifies and returns null when no map is open. */
export function startBookReview(deps: BookCommandDeps): BookReviewSession | null {
  const t = deps.t ?? defaultTranslate;
  const doc = deps.doc();
  const mapPath = deps.mapPath();
  if (!doc || !mapPath) {
    deps.notify(t("writing.command.noMap"));
    return null;
  }
  const map = legacyToTopicMap(doc.map);
  const listeners = new Set<(view: OutlineReviewView) => void>();
  const write = createEbookWriter(mapPath, p => deps.exists(p), (p, c) => deps.create(p, c));
  const flow = createBookFlow({
    map,
    provider: deps.provider(),
    anchors: deps.anchors?.() ?? [],
    language: deps.language?.(),
    exportBook: html => write(html),
    renderOptions: { toc: true, tocLabel: t("writing.toc.label"), lang: deps.language?.() },
    chapters: deps.readNote ? {
      provider: deps.provider(),
      concurrency: deps.chapterConcurrency,
      sources: outline => chapterSources(doc, map, outline, deps.readNote!),
    } : undefined,
    validate: (outline, chapters) => bookBlockerMessage(map, outline, chapters, t),
    onChange: state => { const v = outlineReviewView(state); for (const l of listeners) l(v); },
  });
  let closed = false;
  let starting: Promise<BookFlowState> | undefined;
  return {
    flow,
    mapPath,
    view: () => outlineReviewView(flow.state()),
    start() {
      // Idempotent: the command starts the session; the modal may await the same promise.
      starting ??= flow.start().then(state => {
        if (state.status === "editing" && state.error) deps.notify(t("writing.outline.fallback", { error: state.error }));
        return state;
      });
      return starting;
    },
    async handle(event) {
      const outcome = await handleOutlineReviewEvent(flow, event);
      if (outcome.kind === "confirmed") {
        deps.notify(outcome.result.ok
          ? t("writing.outline.exported", { path: outcome.result.path })
          : t("writing.command.exportFailed", { error: outcome.result.error }));
      }
      return outcome;
    },
    close() {
      if (closed) return;
      closed = true;
      listeners.clear();
      flow.cancel();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Registers the reviewed-ebook command. No side effects at import or registration time. */
export function registerBookOutline(host: BookCommandHost, deps: BookCommandDeps): void {
  const t = deps.t ?? defaultTranslate;
  host.addCommand({
    id: BOOK_COMMAND_ID,
    name: t("writing.command.name"),
    callback: () => {
      const session = startBookReview(deps);
      if (!session) return;
      deps.openReview(session);
      void session.start();
    },
  });
}
