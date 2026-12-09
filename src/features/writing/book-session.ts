import type { TopicMap } from "../../domain/map";
import type { AgentProvider } from "../agents/provider";
import type { ImageAnchor } from "../images/image-anchors";
import { exportEbookHtml, type EbookExportOptions } from "../export/ebook-export";
import { defaultOutline, generateOutline, pictureBookFromOutline, type BookChapter, type BookOutline } from "./outline";

/**
 * Pure book/ebook session state machine. It only ever reads a TopicMap and never receives or
 * returns Map.md text, so cancelling or abandoning a session cannot touch the map file.
 */
export type BookState =
  | { phase: "idle" }
  | { phase: "outlining" }
  | { phase: "review"; outline: BookOutline }
  | { phase: "abandoned" }
  | { phase: "failed"; error: string; fallback: BookOutline };

const MAX_TITLE = 200;

function cleanTitle(value: string, fallback: string): string {
  // eslint-disable-next-line no-control-regex
  const v = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
  return v || fallback;
}

/**
 * Generates an outline. No provider or a provider error yields "failed" with the deterministic
 * default outline as fallback; an abort yields "abandoned". Never throws.
 */
export async function startOutline(map: TopicMap, provider: AgentProvider | null,
  opts: { signal?: AbortSignal; language?: string } = {}): Promise<BookState> {
  if (opts.signal?.aborted) return { phase: "abandoned" };
  if (!map.topics.length) return { phase: "failed", error: "Cannot outline an empty map", fallback: defaultOutline(map) };
  if (!provider) return { phase: "failed", error: "No agent provider configured", fallback: defaultOutline(map) };
  try {
    const outline = await generateOutline(map, provider, opts);
    if (opts.signal?.aborted) return { phase: "abandoned" };
    return { phase: "review", outline };
  } catch (e) {
    if (opts.signal?.aborted) return { phase: "abandoned" };
    return { phase: "failed", error: e instanceof Error ? e.message : String(e), fallback: defaultOutline(map) };
  }
}

/** Accepts the fallback outline of a failed session so the user can continue offline. */
export function useFallback(s: BookState): BookState {
  return s.phase === "failed" ? { phase: "review", outline: s.fallback } : s;
}

export function abandonBook(s: BookState): BookState {
  return s.phase === "abandoned" ? s : { phase: "abandoned" };
}

function withChapters(s: BookState, fn: (chapters: BookChapter[]) => BookChapter[] | null): BookState {
  if (s.phase !== "review") return s;
  const next = fn([...s.outline.chapters]);
  return next ? { phase: "review", outline: { ...s.outline, chapters: next } } : s;
}

const validIndex = (i: number, len: number): boolean => Number.isInteger(i) && i >= 0 && i < len;

/** Moves a chapter; out-of-range or non-integer indexes leave the state unchanged. */
export function reorderChapter(s: BookState, from: number, to: number): BookState {
  return withChapters(s, ch => {
    if (!validIndex(from, ch.length) || !validIndex(to, ch.length) || from === to) return null;
    const [moved] = ch.splice(from, 1);
    ch.splice(to, 0, moved!);
    return ch;
  });
}

export function renameChapter(s: BookState, index: number, title: string): BookState {
  return withChapters(s, ch => {
    if (!validIndex(index, ch.length)) return null;
    ch[index] = { ...ch[index]!, title: cleanTitle(title, ch[index]!.title) };
    return ch;
  });
}

/** Removes a chapter, but never the last one (an empty book cannot be exported). */
export function removeChapter(s: BookState, index: number): BookState {
  return withChapters(s, ch => {
    if (!validIndex(index, ch.length) || ch.length <= 1) return null;
    ch.splice(index, 1);
    return ch;
  });
}

export function setBookTitle(s: BookState, title: string): BookState {
  if (s.phase !== "review") return s;
  return { phase: "review", outline: { ...s.outline, title: cleanTitle(title, s.outline.title) } };
}

export interface RenderBookOptions extends EbookExportOptions {
  /** Optional page text keyed by topic id. */
  readonly text?: Readonly<Record<string, string>>;
}

/**
 * Renders the confirmed outline as a single self-contained offline HTML ebook.
 * Throws if the outline references no existing topics, so callers never create an empty file.
 */
export function renderBook(map: TopicMap, outline: BookOutline, anchors: readonly ImageAnchor[],
  opts: RenderBookOptions = {}): string {
  const book = pictureBookFromOutline(map, outline, anchors, opts.text ?? {});
  if (!book.pages.length) throw new Error("Outline has no pages");
  return exportEbookHtml(book, opts);
}
