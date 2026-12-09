import type { Topic, TopicMap } from "../../domain/map";
import type { ImageAnchor } from "../images/image-anchors";

export interface HtmlExportOptions {
  /** Maps a vault-relative image path to an URL usable in the exported file; return null to omit. */
  readonly resolveImage?: (path: string) => string | null;
  readonly lang?: string;
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Only allow URL schemes that cannot execute script. */
export function isSafeUrl(url: string): boolean {
  const u = url.trim();
  if (/^data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,[a-z0-9+/=]+$/i.test(u)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return /^https?:/i.test(u);
  return !u.startsWith("//");
}

export function childrenIndex(map: TopicMap): Map<string | null, Topic[]> {
  const ids = new Set(map.topics.map(t => t.id));
  const index = new Map<string | null, Topic[]>();
  for (const t of map.topics) {
    const key = t.parentId !== null && ids.has(t.parentId) ? t.parentId : null;
    const list = index.get(key) ?? [];
    list.push(t);
    index.set(key, list);
  }
  return index;
}

/** Renders a self-contained, script-free HTML document for sharing a map. */
export function exportMapToHtml(map: TopicMap, anchors: readonly ImageAnchor[] = [], options: HtmlExportOptions = {}): string {
  const index = childrenIndex(map);
  const resolve = options.resolveImage ?? ((p: string) => p);
  const visited = new Set<string>();
  const renderImages = (topicId: string): string =>
    anchors.filter(a => a.topicId === topicId).map(a => {
      const url = resolve(a.path);
      if (url === null || !isSafeUrl(url)) return "";
      return `<img src="${escapeHtml(url)}" alt="${escapeHtml(a.alt)}" loading="lazy">`;
    }).join("");
  const renderList = (parent: string | null, depth: number): string => {
    const items = (index.get(parent) ?? []).filter(t => !visited.has(t.id));
    if (!items.length) return "";
    const lis = items.map(t => {
      visited.add(t.id);
      return `${"  ".repeat(depth + 1)}<li data-topic-id="${escapeHtml(t.id)}"><span class="vam-topic">${escapeHtml(t.title)}</span>${renderImages(t.id)}${renderList(t.id, depth + 1)}</li>`;
    }).join("\n");
    return `\n${"  ".repeat(depth)}<ul>\n${lis}\n${"  ".repeat(depth)}</ul>`;
  };
  const lang = escapeHtml(options.lang ?? "en");
  const title = escapeHtml(map.title);
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: 'self'; style-src 'unsafe-inline'">
<title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;line-height:1.5}ul{list-style:none;padding-left:1.25rem;border-left:1px solid #ccc}img{display:block;max-width:100%;margin:.25rem 0}.vam-topic{font-weight:600}</style>
</head>
<body>
<main data-map-id="${escapeHtml(map.id)}">
<h1>${title}</h1>${renderList(null, 0)}
</main>
</body>
</html>
`;
}
