import type { TopicMap } from "../../domain/map";
import type { ImageAnchor } from "../images/image-anchors";
import { childrenIndex } from "../export/html-export";

export interface PictureBookPage {
  readonly pageNumber: number;
  readonly topicId: string;
  readonly heading: string;
  readonly depth: number;
  /** Optional narrative text (e.g. supplied by a writer or AI provider). */
  readonly text: string;
  readonly image: ImageAnchor | null;
  /** Chapter title when the book was built from an outline. */
  readonly chapter?: string;
}

export interface PictureBook {
  readonly title: string;
  readonly mapId: string;
  readonly pages: readonly PictureBookPage[];
}

export interface PictureBookOptions {
  readonly rootId?: string;
  readonly maxPages?: number;
  readonly text?: Readonly<Record<string, string>>;
}

/** Builds a deterministic page plan: one page per topic in depth-first map order. */
export function buildPictureBook(map: TopicMap, anchors: readonly ImageAnchor[] = [], options: PictureBookOptions = {}): PictureBook {
  const maxPages = options.maxPages ?? Number.POSITIVE_INFINITY;
  if (!(maxPages >= 1)) throw new Error("Invalid maxPages: must be at least 1");
  const index = childrenIndex(map);
  let roots = index.get(null) ?? [];
  if (options.rootId !== undefined) {
    const root = map.topics.find(t => t.id === options.rootId);
    if (!root) throw new Error("Missing topic");
    roots = [root];
  }
  const pages: PictureBookPage[] = [];
  const visited = new Set<string>();
  const walk = (id: string, heading: string, depth: number): void => {
    if (visited.has(id) || pages.length >= maxPages) return;
    visited.add(id);
    pages.push({
      pageNumber: pages.length + 1, topicId: id, heading, depth,
      text: options.text?.[id] ?? "",
      image: anchors.find(a => a.topicId === id) ?? null,
    });
    for (const c of index.get(id) ?? []) walk(c.id, c.title, depth + 1);
  };
  for (const r of roots) walk(r.id, r.title, 0);
  const title = options.rootId !== undefined ? roots[0]!.title : map.title;
  return { title, mapId: map.id, pages };
}

function mdText(value: string): string {
  return value.replace(/([\\`*_[\]#<>|])/g, "\\$1");
}

/** Renders the picture book as Obsidian Markdown; images use embeds, pages are separated by rules. */
export function renderPictureBookMarkdown(book: PictureBook): string {
  const parts = [`# ${mdText(book.title)}`];
  for (const p of book.pages) {
    const lines = [`## ${p.pageNumber}. ${mdText(p.heading)}`];
    if (p.image) lines.push(`![[${p.image.path}${p.image.alt ? `|${p.image.alt.replace(/[\]|\n]/g, " ")}` : ""}]]`);
    if (p.text.trim()) lines.push(p.text.trim());
    parts.push(lines.join("\n\n"));
  }
  return parts.join("\n\n---\n\n") + "\n";
}
