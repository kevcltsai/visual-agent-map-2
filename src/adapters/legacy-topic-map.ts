import type { TopicMap } from "../domain/map";
import { topicLabel, type LegacyMap } from "./legacy-map";

/**
 * Read-only projection of a legacy Map.md into the domain TopicMap used by export,
 * picture-book and research features. Never writes; dangling parents become roots.
 */
export function legacyToTopicMap(map: LegacyMap): TopicMap {
  const ids = new Set(map.nodes.map(node => node.id));
  return {
    id: map.id,
    title: map.title,
    topics: map.nodes.map(node => ({
      id: node.id,
      title: topicLabel(node),
      parentId: node.parentId !== null && node.parentId !== node.id && ids.has(node.parentId) ? node.parentId : null
    }))
  };
}

/** First vault path `<base>.html`, `<base> 2.html`, ... that does not exist (export never overwrites). */
export function freeExportPath(base: string, exists: (path: string) => boolean, extension = "html"): string {
  for (let n = 1; n < 1000; n++) {
    const candidate = base + (n === 1 ? "" : " " + n) + "." + extension;
    if (!exists(candidate)) return candidate;
  }
  throw new Error("No free export file name for " + base);
}
