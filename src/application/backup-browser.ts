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

/**
 * DATA-02 restore flow (pure; the Obsidian modal in `src/ui/backup-picker.ts` only renders the
 * entries and forwards the chosen one here). Safety contract:
 * - never writes anything itself; the only write is `controller.restore(text)`, which goes
 *   through MapSession (verified backup → compare-and-swap → one undo entry);
 * - backup files are only read, never modified or deleted;
 * - nothing happens without an open map, while the controller is busy, for an invalid entry,
 *   when the backup or the open map changed since the list was built, or without consent.
 */
export interface RestoreTarget {
  readonly busy: boolean;
  restore(backupText: string): Promise<boolean>;
}

export interface BackupRestoreDeps {
  mapPath(): string | null;
  controller(): RestoreTarget | null;
  listPaths(): string[];
  read(path: string): Promise<string>;
  confirm(message: string): Promise<boolean>;
  notify(msg: string): void;
  /** Formats a `compatibility.backup.*` string; defaults to the raw key. */
  text?(key: string, params?: Readonly<Record<string, string | number>>): string;
}

export type BackupListing =
  | { kind: "no-map" }
  | { kind: "busy" }
  | { kind: "empty"; mapPath: string }
  | { kind: "ok"; mapPath: string; entries: BackupEntry[]; texts: ReadonlyMap<string, string> };

export type RestoreOutcome =
  | { kind: "no-map" } | { kind: "busy" } | { kind: "invalid" } | { kind: "changed" }
  | { kind: "cancelled" } | { kind: "restored" } | { kind: "refused" };

const say = (deps: BackupRestoreDeps, key: string, params?: Readonly<Record<string, string | number>>) =>
  deps.notify(deps.text ? deps.text(key, params) : key);

/** Builds the picker list for the open map. Remembers the exact bytes each entry was validated with. */
export async function listBackupsForRestore(deps: BackupRestoreDeps): Promise<BackupListing> {
  const mapPath = deps.mapPath();
  const controller = deps.controller();
  if (!mapPath || !controller) { say(deps, "compatibility.backup.noMap"); return { kind: "no-map" }; }
  if (controller.busy) { say(deps, "compatibility.backup.busy"); return { kind: "busy" }; }
  const texts = new Map<string, string>();
  const entries = await browseBackups(mapPath, deps.listPaths(), async p => {
    const t = await deps.read(p);
    texts.set(p, t);
    return t;
  });
  if (entries.length === 0) { say(deps, "compatibility.backup.none", { map: mapPath }); return { kind: "empty", mapPath }; }
  return { kind: "ok", mapPath, entries, texts };
}

/** Label for one picker row (invalid rows are shown but marked as not restorable). */
export function backupEntryLabel(entry: BackupEntry, text: BackupRestoreDeps["text"]): string {
  const fmt = text ?? ((k: string) => k);
  return entry.valid
    ? fmt("compatibility.backup.entry", { takenAt: entry.takenAt, count: entry.nodeCount ?? 0 })
    : fmt("compatibility.backup.invalid", { takenAt: entry.takenAt });
}

/** Restores one listed entry after explicit consent, through the controller only. */
export async function restoreListedBackup(deps: BackupRestoreDeps, listing: BackupListing, entry: BackupEntry): Promise<RestoreOutcome> {
  if (listing.kind !== "ok") return { kind: "no-map" };
  if (!entry.valid || !listing.entries.some(e => e.path === entry.path && e.valid)) {
    say(deps, "compatibility.backup.refused", { reason: entry.error ?? "invalid backup" });
    return { kind: "invalid" };
  }
  const guard = (): RestoreOutcome | null => {
    const c = deps.controller();
    if (!c || deps.mapPath() === null) { say(deps, "compatibility.backup.noMap"); return { kind: "no-map" }; }
    if (deps.mapPath() !== listing.mapPath) { say(deps, "compatibility.backup.changed"); return { kind: "changed" }; }
    if (c.busy) { say(deps, "compatibility.backup.busy"); return { kind: "busy" }; }
    return null;
  };
  const early = guard();
  if (early) return early;
  if (!(await deps.confirm(fmtText(deps, "compatibility.backup.confirm", { takenAt: entry.takenAt })))) return { kind: "cancelled" };
  const late = guard();
  if (late) return late;
  let text: string;
  try { text = await deps.read(entry.path); } catch { say(deps, "compatibility.backup.changed"); return { kind: "changed" }; }
  if (text !== listing.texts.get(entry.path)) { say(deps, "compatibility.backup.changed"); return { kind: "changed" }; }
  try { readLegacyMap(text); } catch (error) {
    say(deps, "compatibility.backup.refused", { reason: error instanceof Error ? error.message : String(error) });
    return { kind: "invalid" };
  }
  const ok = await deps.controller()!.restore(text);
  if (ok) { say(deps, "compatibility.backup.restored", { takenAt: entry.takenAt }); return { kind: "restored" }; }
  return { kind: "refused" };
}

function fmtText(deps: BackupRestoreDeps, key: string, params: Readonly<Record<string, string | number>>): string {
  return deps.text ? deps.text(key, params) : key;
}
