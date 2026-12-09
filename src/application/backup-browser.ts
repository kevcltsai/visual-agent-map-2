/**
 * Read-only backup browser (DATA-02). Lists the create-only backups of one map, newest first,
 * and validates each one so the UI can refuse to offer corrupt backups for restore.
 * Never writes and never throws for an individual unreadable/corrupt backup.
 * Restoring a selected entry must still go through `planRestore` → ViewController (CAS).
 */
import { readLegacyMap } from "../adapters/legacy-map";
import { listBackups } from "./backup";

export interface BackupEntry {
  readonly path: string;
  /** ISO-8601 instant decoded from the backup file name (e.g. `2026-01-02T03:04:05.006Z`). */
  readonly takenAt: string;
  readonly valid: boolean;
  readonly nodeCount?: number;
  /** Collision suffix (`…Z-2.md` → 2); 1 when unsuffixed. */
  readonly sequence: number;
  readonly error?: string;
}

const STAMP = /\.vam-backup-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(?:-(\d+))?\.md$/;

/** Decodes the timestamp in a backup path; null when the name is not a backup name. */
export function backupTimestamp(path: string): { takenAt: string; sequence: number } | null {
  const m = STAMP.exec(path);
  if (!m) return null;
  return { takenAt: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`, sequence: m[6] === undefined ? 1 : Number(m[6]) };
}

export async function browseBackups(mapPath: string, allPaths: readonly string[],
  read: (p: string) => Promise<string>): Promise<BackupEntry[]> {
  const out: BackupEntry[] = [];
  for (const path of listBackups(mapPath, allPaths)) {
    const ts = backupTimestamp(path);
    if (!ts) continue;
    try {
      const doc = readLegacyMap(await read(path));
      out.push({ path, takenAt: ts.takenAt, sequence: ts.sequence, valid: true, nodeCount: doc.map.nodes.length });
    } catch (error) {
      out.push({ path, takenAt: ts.takenAt, sequence: ts.sequence, valid: false,
        error: error instanceof Error ? error.message : String(error) });
    }
  }
  return out;
}

/** Only valid entries may be offered for restore. */
export function restorableBackups(entries: readonly BackupEntry[]): BackupEntry[] {
  return entries.filter(e => e.valid);
}
