import { readLegacyMap } from "../adapters/legacy-map";

/**
 * Create-only backup storage port. Implementations must never overwrite: `create` is only
 * called for paths where `exists` returned false, and should itself fail if the path exists.
 */
export interface BackupStore {
  exists(path: string): boolean;
  create(path: string, text: string): Promise<void>;
  read(path: string): Promise<string>;
}

function stamp(date: Date): string {
  if (Number.isNaN(date.getTime())) throw new Error("Invalid backup timestamp");
  return date.toISOString().replace(/[:.]/g, "-");
}

/** Backup path next to the map: `Folder/Map.md` → `Folder/Map.vam-backup-<iso>.md`, suffixed on collision. */
export function backupPathFor(mapPath: string, date: Date, exists: (path: string) => boolean): string {
  const trimmed = mapPath.trim();
  if (!trimmed || trimmed.endsWith("/")) throw new Error("Invalid map path");
  const base = trimmed.replace(/\.md$/i, "");
  const stem = `${base}.vam-backup-${stamp(date)}`;
  let candidate = `${stem}.md`;
  for (let n = 2; exists(candidate); n++) {
    if (n > 1000) throw new Error("No free backup path");
    candidate = `${stem}-${n}.md`;
  }
  return candidate;
}

/**
 * Writes a create-only backup of `original` and verifies the read-back is byte-identical.
 * Call once per session before the first write to a legacy Map.md. Returns the backup path.
 * Throws (and the caller must not write the map) if the backup cannot be verified.
 */
export async function ensureBackup(mapPath: string, original: string, store: BackupStore, now: () => Date): Promise<string> {
  readLegacyMap(original);
  const path = backupPathFor(mapPath, now(), p => store.exists(p));
  await store.create(path, original);
  const readBack = await store.read(path);
  if (readBack !== original) throw new Error(`Backup verification failed: ${path}`);
  return path;
}

export type RestorePlan = { ok: true; next: string } | { ok: false; reason: string };

/**
 * Decides whether a backup may replace the current map. Refuses when the backup is not a
 * valid legacy map, or when the disk no longer equals the text this session last saw
 * (another device or editor changed it), so restore never clobbers concurrent edits.
 * The caller still writes through `compareAndSwap(expectedCurrent, next)`.
 */
export function planRestore(backupText: string, currentDisk: string, expectedCurrent: string): RestorePlan {
  try {
    readLegacyMap(backupText);
  } catch (error) {
    return { ok: false, reason: `Backup is not a valid map: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (currentDisk !== expectedCurrent) return { ok: false, reason: "Map changed since it was opened; reload before restoring" };
  return { ok: true, next: backupText };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Lists backups of `mapPath` among `allPaths`, newest first. Only exact
 * `<Map>.vam-backup-<YYYY-MM-DDTHH-MM-SS-mmmZ>[-n].md` siblings match; lookalikes
 * (other maps, other folders, edited stamps) are ignored. Collision suffixes sort after
 * the unsuffixed backup of the same instant (higher suffix = later).
 */
export function listBackups(mapPath: string, allPaths: readonly string[]): string[] {
  const trimmed = mapPath.trim();
  if (!trimmed || trimmed.endsWith("/")) return [];
  const base = trimmed.replace(/\.md$/i, "");
  const pattern = new RegExp(`^${escapeRegExp(base)}\\.vam-backup-(\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z)(?:-(\\d+))?\\.md$`);
  const found: { path: string; stamp: string; n: number }[] = [];
  for (const path of new Set(allPaths)) {
    const match = pattern.exec(path);
    if (!match) continue;
    const n = match[2] === undefined ? 1 : Number(match[2]);
    if (match[2] !== undefined && n < 2) continue;
    found.push({ path, stamp: match[1], n });
  }
  found.sort((a, b) => (a.stamp === b.stamp ? b.n - a.n : a.stamp < b.stamp ? 1 : -1));
  return found.map(entry => entry.path);
}
