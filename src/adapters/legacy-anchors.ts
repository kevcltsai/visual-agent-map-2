import { readLegacyMap, type LegacyDocument } from "./legacy-map";
import { parseImageAnchors, serializeImageAnchors, type ImageAnchor } from "../features/images/image-anchors";

/**
 * VAM 2 persists image anchors in a single extension key of the agent-map JSON. The VAM 1.x
 * storage location for images is unverified, so this key is additive: legacy readers ignore
 * unknown keys and every other field is preserved.
 */
export const IMAGE_ANCHORS_KEY = "vam2ImageAnchors";

const BLOCK = /^\x60{3}agent-map[ \t]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/gm;

/** Reads validated anchors whose topic exists in the map; anchors for missing topics are kept out. */
export function readImageAnchors(doc: LegacyDocument): ImageAnchor[] {
  const ids = new Set(doc.map.nodes.map(node => node.id));
  return parseImageAnchors(doc.map[IMAGE_ANCHORS_KEY]).filter(anchor => ids.has(anchor.topicId));
}

/**
 * Returns new Markdown with the anchor key replaced (removed when empty). Text outside the
 * agent-map block is byte-identical; inside, only the extension key changes.
 */
export function withImageAnchors(original: string, anchors: readonly ImageAnchor[]): string {
  const { map } = readLegacyMap(original);
  const ids = new Set(map.nodes.map(node => node.id));
  const validated = parseImageAnchors(serializeImageAnchors(anchors));
  for (const anchor of validated) if (!ids.has(anchor.topicId)) throw new Error("Missing topic");
  const updated: Record<string, unknown> = { ...map };
  if (validated.length) updated[IMAGE_ANCHORS_KEY] = serializeImageAnchors(validated);
  else delete updated[IMAGE_ANCHORS_KEY];
  const matches = [...original.matchAll(BLOCK)];
  if (matches.length !== 1 || matches[0].index === undefined) throw new Error("Ambiguous map");
  const match = matches[0];
  const next = original.slice(0, match.index) + "```agent-map\n" + JSON.stringify(updated, null, 2) + "\n```" + original.slice(match.index + match[0].length);
  readLegacyMap(next);
  return next;
}
