/**
 * Backup inventory and retention report (DATA-02/DATA-03). Pure and strictly read-only:
 * this module never removes, renames or rewrites anything. `suggestPrunable` only returns
 * paths a user *could* remove by hand; the newest `keep` valid backups and every backup
 * that could not be verified are always excluded from suggestions.
 */
import type { BackupEntry } from "./backup-browser";

/** A browsed backup plus its size in bytes when the caller knows it. */
export type SizedBackupEntry = BackupEntry & { readonly bytes?: number };

export interface BackupReport {
  readonly mapPath: string;
  readonly count: number;
  readonly bytes: number;
  readonly oldest: string | null;
  readonly newest: string | null;
  /** Paths of backups that failed validation (corrupt or unreadable). */
  readonly unverifiable: readonly string[];
}

/** Newest first: by timestamp, then by collision sequence, then by path for determinism. */
function newestFirst(a: BackupEntry, b: BackupEntry): number {
  if (a.takenAt !== b.takenAt) return a.takenAt < b.takenAt ? 1 : -1;
  if (a.sequence !== b.sequence) return b.sequence - a.sequence;
  return a.path < b.path ? 1 : a.path > b.path ? -1 : 0;
}

export function reportBackups(mapPath: string, entries: readonly SizedBackupEntry[]): BackupReport {
  const sorted = [...entries].sort(newestFirst);
  let bytes = 0;
  for (const e of sorted) {
    if (typeof e.bytes === "number" && Number.isFinite(e.bytes) && e.bytes > 0) bytes += e.bytes;
  }
  return {
    mapPath,
    count: sorted.length,
    bytes,
    newest: sorted.length ? sorted[0].takenAt : null,
    oldest: sorted.length ? sorted[sorted.length - 1].takenAt : null,
    unverifiable: sorted.filter(e => !e.valid).map(e => e.path)
  };
}

/**
 * Suggestion only. Returns older valid backups beyond the newest `keep` valid ones, oldest first.
 * `keep` is clamped to at least 1 so the most recent verified backup is never suggested.
 * Entries that do not belong to `report` (by count mismatch) are handled defensively: only
 * entries passed in are considered, and unverifiable ones are never suggested.
 */
export function suggestPrunable(report: BackupReport, entries: readonly BackupEntry[], keep: number): string[] {
  const keepCount = Math.max(1, Number.isFinite(keep) ? Math.floor(keep) : 1);
  const unverifiable = new Set(report.unverifiable);
  const valid = [...entries].filter(e => e.valid && !unverifiable.has(e.path)).sort(newestFirst);
  return valid.slice(keepCount).reverse().map(e => e.path);
}
