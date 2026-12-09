import type { TopicId, TopicMap } from "../../domain/map";

/** A reference from a topic to an image file in the vault. Never owns the file. */
export interface ImageAnchor {
  readonly topicId: TopicId;
  readonly path: string;
  readonly alt: string;
  /** Unknown legacy fields are preserved verbatim. */
  readonly extra?: Readonly<Record<string, unknown>>;
}

export const IMAGE_EXTENSIONS: readonly string[] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"];

/** Normalizes a vault-relative image path; throws on unsafe or unsupported paths. */
export function normalizeImagePath(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, "/");
  if (!trimmed) throw new Error("Invalid image path: must not be blank");
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("/") || trimmed.startsWith("//")) {
    throw new Error("Invalid image path: must be vault-relative");
  }
  const parts = trimmed.split("/").filter(p => p !== "" && p !== ".");
  if (parts.some(p => p === "..")) throw new Error("Invalid image path: parent traversal is not allowed");
  const path = parts.join("/");
  const ext = path.includes(".") ? path.slice(path.lastIndexOf(".") + 1).toLowerCase() : "";
  if (!IMAGE_EXTENSIONS.includes(ext)) throw new Error(`Invalid image path: unsupported extension "${ext}"`);
  return path;
}

const KNOWN = new Set(["topicId", "path", "alt"]);

/** Validates untrusted anchor records (e.g. from legacy frontmatter), preserving unknown fields. */
export function parseImageAnchors(input: unknown): ImageAnchor[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error("Invalid image anchors: expected an array");
  return input.map((raw, i) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`Invalid image anchor #${i}: expected an object`);
    const r = raw as Record<string, unknown>;
    if (typeof r.topicId !== "string" || !r.topicId.trim()) throw new Error(`Invalid image anchor #${i}: missing topicId`);
    if (typeof r.path !== "string") throw new Error(`Invalid image anchor #${i}: missing path`);
    if (r.alt !== undefined && typeof r.alt !== "string") throw new Error(`Invalid image anchor #${i}: alt must be text`);
    const extraEntries = Object.entries(r).filter(([k]) => !KNOWN.has(k));
    const anchor: ImageAnchor = { topicId: r.topicId, path: normalizeImagePath(r.path), alt: (r.alt as string | undefined) ?? "" };
    return extraEntries.length ? { ...anchor, extra: Object.fromEntries(extraEntries) } : anchor;
  });
}

export function serializeImageAnchors(anchors: readonly ImageAnchor[]): Record<string, unknown>[] {
  return anchors.map(a => ({ ...(a.extra ?? {}), topicId: a.topicId, path: a.path, alt: a.alt }));
}

/** Adds or replaces the anchor for (topicId, path). Topic must exist. */
export function attachImage(map: TopicMap, anchors: readonly ImageAnchor[], topicId: TopicId, path: string, alt = ""): ImageAnchor[] {
  if (!map.topics.some(t => t.id === topicId)) throw new Error("Missing topic");
  const normalized = normalizeImagePath(path);
  const existing = anchors.find(a => a.topicId === topicId && a.path === normalized);
  const next: ImageAnchor = existing ? { ...existing, alt } : { topicId, path: normalized, alt };
  return [...anchors.filter(a => a !== existing), next];
}

export function detachImage(anchors: readonly ImageAnchor[], topicId: TopicId, path: string): ImageAnchor[] {
  const normalized = normalizeImagePath(path);
  return anchors.filter(a => !(a.topicId === topicId && a.path === normalized));
}

/**
 * Drops anchors whose topics no longer exist. Only the reference is removed;
 * returned `orphanedPaths` are informational and must never be deleted automatically.
 */
export function pruneAnchors(map: TopicMap, anchors: readonly ImageAnchor[]): { anchors: ImageAnchor[]; orphanedPaths: string[] } {
  const ids = new Set(map.topics.map(t => t.id));
  const kept = anchors.filter(a => ids.has(a.topicId));
  const stillUsed = new Set(kept.map(a => a.path));
  const orphanedPaths = [...new Set(anchors.filter(a => !ids.has(a.topicId)).map(a => a.path))].filter(p => !stillUsed.has(p));
  return { anchors: kept, orphanedPaths };
}

export function anchorsForTopic(anchors: readonly ImageAnchor[], topicId: TopicId): ImageAnchor[] {
  return anchors.filter(a => a.topicId === topicId);
}
