/**
 * MAP-06 (partial): in-map node search. Pure; never mutates the document.
 * Matching is case-insensitive and full/half-width-insensitive (NFKC), and works
 * on CJK text because it compares code points rather than word boundaries.
 * Ranking: exact (100) > prefix (50) > substring (10); ties by label, then id.
 */
import { topicLabel, type LegacyDocument } from "../../adapters/legacy-map";

export interface SearchHit { readonly id: string; readonly label: string; readonly score: number }

/** NFKC folds full-width forms (Ａ→A, １→1) and compatibility characters; then lowercase and collapse whitespace. */
export function normalizeSearchText(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function scoreOf(haystack: string, needle: string): number {
  if (!haystack) return 0;
  if (haystack === needle) return 100;
  if (haystack.startsWith(needle)) return 50;
  if (haystack.includes(needle)) return 10;
  return 0;
}

export function searchNodes(doc: LegacyDocument, query: string, limit = 20): SearchHit[] {
  const needle = normalizeSearchText(typeof query === "string" ? query : "");
  if (!needle || !(limit > 0)) return [];
  const hits: SearchHit[] = [];
  for (const node of doc.map.nodes) {
    const label = topicLabel(node);
    const byLabel = scoreOf(normalizeSearchText(label), needle);
    // The note path is a weaker signal (folder names); it can only produce a substring-level hit.
    const byPath = byLabel ? 0 : (normalizeSearchText(node.path).includes(needle) ? 5 : 0);
    const score = Math.max(byLabel, byPath);
    if (score > 0) hits.push({ id: node.id, label, score });
  }
  hits.sort((a, b) => b.score - a.score || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return hits.slice(0, Math.floor(limit));
}
