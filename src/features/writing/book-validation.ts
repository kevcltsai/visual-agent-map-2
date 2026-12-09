import type { BookOutline } from "./outline";
import type { AuthoredChapter } from "./chapter-author";

/**
 * BOOK-05: pre-export validation of a reviewed book. Pure; DOM-, Obsidian- and filesystem-free.
 * Any `blocker` must prevent export (callers create no file); `hint`s are informational.
 * `chapter` is the zero-based outline chapter index when the issue belongs to one chapter.
 */
export type BookIssueCode = "empty-outline" | "missing-note" | "empty-chapter" | "duplicate-title" | "too-long";
export interface BookIssue {
  readonly level: "blocker" | "hint";
  readonly code: BookIssueCode;
  readonly chapter?: number;
  readonly topicId?: string;
}
export interface ValidateBookOptions {
  /** Topic ids present in the map; outline ids outside this set are reported as `missing-note`. */
  readonly knownTopicIds?: ReadonlySet<string>;
  /** Max total characters of chapter text before a `too-long` hint (default 200000). */
  readonly maxChars?: number;
}

export function validateBook(outline: BookOutline, chapters: readonly AuthoredChapter[], options: ValidateBookOptions = {}): BookIssue[] {
  const issues: BookIssue[] = [];
  const outlineChapters = Array.isArray(outline?.chapters) ? outline.chapters : [];
  const topicCount = outlineChapters.reduce((n, c) => n + (Array.isArray(c?.topicIds) ? c.topicIds.length : 0), 0);
  if (!outlineChapters.length || topicCount === 0) {
    issues.push({ level: "blocker", code: "empty-outline" });
    return issues;
  }
  const text = new Map<string, string>();
  for (const c of chapters) if (c && typeof c.topicId === "string") text.set(c.topicId, typeof c.markdown === "string" ? c.markdown : "");
  const seenTitles = new Map<string, number>();
  let total = 0;
  outlineChapters.forEach((ch, i) => {
    const ids = Array.isArray(ch?.topicIds) ? ch.topicIds : [];
    if (!ids.length) issues.push({ level: "blocker", code: "empty-chapter", chapter: i });
    const key = (typeof ch?.title === "string" ? ch.title : "").trim().toLocaleLowerCase();
    if (key) {
      if (seenTitles.has(key)) issues.push({ level: "hint", code: "duplicate-title", chapter: i });
      else seenTitles.set(key, i);
    }
    let hasText = false;
    for (const id of ids) {
      if (options.knownTopicIds && !options.knownTopicIds.has(id)) {
        issues.push({ level: "blocker", code: "missing-note", chapter: i, topicId: id });
        continue;
      }
      const t = text.get(id);
      if (t === undefined) { issues.push({ level: "blocker", code: "missing-note", chapter: i, topicId: id }); continue; }
      if (t.trim()) hasText = true;
      total += t.length;
    }
    if (ids.length && !hasText && !issues.some(x => x.chapter === i && x.code === "missing-note"))
      issues.push({ level: "blocker", code: "empty-chapter", chapter: i });
  });
  if (total > (options.maxChars ?? 200000)) issues.push({ level: "hint", code: "too-long" });
  return issues;
}

export function hasBlockers(issues: readonly BookIssue[]): boolean {
  return issues.some(i => i.level === "blocker");
}
