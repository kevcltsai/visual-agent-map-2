/**
 * DATA-03: repair stale note paths in maps that are NOT open when a note or folder is
 * renamed. Pure planning plus an orchestrator over injected vault ports (no Obsidian import).
 * Safety: only Map.md files are written (never notes); each map gets a verified create-only
 * backup before its write; the write is compare-and-swap against the text that was backed up,
 * so a concurrent edit turns into a reported conflict instead of an overwrite. Maps are
 * repaired independently: one conflict or failure never blocks the others.
 */
import { readLegacyMap } from "../adapters/legacy-map";
import { retargetMapForRename, nodesAffectedByRename } from "../features/canvas/rename-follow";
import { ensureBackup, type BackupStore } from "./backup";

const BACKUP = /\.vam-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-\d+)?\.md$/;

/** True for files written by `ensureBackup`; these are history and must never be rewritten. */
export function isBackupPath(path: string): boolean {
  return BACKUP.test(path);
}

/** Paths of parseable, non-backup maps containing a node at `oldPath` or below it. */
export function findReferencingMaps(maps: readonly { path: string; text: string }[], oldPath: string): string[] {
  if (!oldPath) return [];
  const out: string[] = [];
  for (const { path, text } of maps) {
    if (isBackupPath(path)) continue;
    try {
      if (nodesAffectedByRename(readLegacyMap(text).map, oldPath).length > 0) out.push(path);
    } catch { /* not a map */ }
  }
  return out;
}

/** Repaired text, or null when the text is not a map, has no affected node, or cannot be repaired safely. */
export function planRenameRepair(text: string, oldPath: string, newPath: string): string | null {
  try {
    return retargetMapForRename(text, oldPath, newPath);
  } catch {
    return null;
  }
}

export interface RepairPorts {
  list(): Promise<string[]>;
  read(path: string): Promise<string>;
  /** Atomic read-modify-write (Obsidian `vault.process`); `fn` receives the current disk text. */
  process(path: string, fn: (current: string) => string): Promise<void>;
  backups: BackupStore;
  now(): Date;
}

export interface RepairResult { repaired: string[]; conflicts: string[]; }

/**
 * Retargets `oldPath` → `newPath` in every closed map. `skip` holds maps the caller handles
 * itself (the open view). Conflicts include: map changed between read and write, backup
 * could not be verified, rename would duplicate a node path, or the write failed.
 * Never retries; the caller reports conflicts to the user.
 */
export async function repairClosedMaps(ports: RepairPorts, oldPath: string, newPath: string, skip: ReadonlySet<string>): Promise<RepairResult> {
  const result: RepairResult = { repaired: [], conflicts: [] };
  if (!oldPath || !newPath.trim() || oldPath === newPath) return result;
  let paths: string[];
  try { paths = await ports.list(); } catch { return result; }
  for (const path of [...new Set(paths)].sort()) {
    if (skip.has(path) || isBackupPath(path) || !/\.md$/i.test(path)) continue;
    // The renamed file itself (or files inside a renamed folder) are listed under their new path;
    // a map never references itself, so no special case is needed.
    let text: string;
    try { text = await ports.read(path); } catch { continue; }
    let parsed;
    try { parsed = readLegacyMap(text); } catch { continue; }
    if (nodesAffectedByRename(parsed.map, oldPath).length === 0) continue;
    const next = planRenameRepair(text, oldPath, newPath);
    if (next === null) { result.conflicts.push(path); continue; }
    try {
      await ensureBackup(path, text, ports.backups, ports.now);
    } catch {
      result.conflicts.push(path);
      continue;
    }
    let wrote = false;
    try {
      await ports.process(path, current => {
        if (current !== text) return current;
        wrote = true;
        return next;
      });
    } catch {
      wrote = false;
    }
    (wrote ? result.repaired : result.conflicts).push(path);
  }
  return result;
}
