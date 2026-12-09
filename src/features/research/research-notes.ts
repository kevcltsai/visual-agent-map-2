import type { ResearchNote } from "./research";
import { safeSource } from "./research";

/**
 * Pure rendering and create-only path planning for per-topic research notes (AI-03/AI-04).
 * Provider text is untrusted: wiki-link brackets are neutralised so a reply cannot inject
 * `[[links]]`/embeds into the vault graph, and every source is re-validated with `safeSource`.
 */

function neutralise(text: string): string {
  return text.replace(/\[\[/g, "\\[\\[").replace(/\]\]/g, "\\]\\]").replace(/!\[/g, "!\\[");
}

function linkTitle(text: string): string {
  return text.replace(/[\[\]\r\n]/g, " ").replace(/\s+/g, " ").trim();
}

export function renderResearchNote(topicTitle: string, note: ResearchNote, generatedAt: string): string {
  const title = linkTitle(topicTitle) || "Topic";
  const lines = [`# ${neutralise(title)} — research`, "", neutralise(note.summary.trim()) || "_No summary returned._", ""];
  const sources = note.sources.map(safeSource).filter((s): s is NonNullable<typeof s> => s !== null);
  lines.push("## Sources", "");
  if (sources.length === 0) lines.push("_No sources cited._");
  for (const s of sources) {
    const url = s.url.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/ /g, "%20");
    lines.push(`- [${linkTitle(s.title) || url}](${url})`);
  }
  lines.push("", `_Generated ${linkTitle(generatedAt)} by VAM research._`, "");
  return lines.join("\n");
}

const ILLEGAL = /[\\/:*?"<>|#^\[\]\u0000-\u001f]/g;

/** `<map folder>/<Topic> (research).md`, then ` 2`, ` 3`, … — never an existing path. */
export function planResearchNotePath(mapPath: string, topicTitle: string, exists: (p: string) => boolean): string {
  const slash = mapPath.lastIndexOf("/");
  const folder = slash >= 0 ? mapPath.slice(0, slash + 1) : "";
  const base = topicTitle.replace(ILLEGAL, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 120).trim() || "Topic";
  for (let n = 1; n < 1000; n++) {
    const candidate = `${folder}${base} (research)${n === 1 ? "" : " " + n}.md`;
    if (!exists(candidate)) return candidate;
  }
  throw new Error("No free research note name for " + base);
}

/** True when a node path looks like a research note produced by `planResearchNotePath`. */
export function isResearchNotePath(path: string): boolean {
  return / \(research\)( \d+)?\.md$/i.test(path);
}
