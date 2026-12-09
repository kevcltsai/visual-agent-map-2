import type { LegacyEdit } from "../adapters/legacy-edit";
import { ensureBackup, planRestore, type BackupStore } from "./backup";
import {
  applyLegacyEdits,
  CONFLICT_MESSAGE,
  compareAndSwap,
  createLegacyHistory,
  reconcileExternal,
  recordLegacyState,
  redoLegacy,
  undoLegacy,
  type LegacyHistory,
} from "./legacy-history";

/**
 * Pure map-session controller: orchestrates backup → guarded write → history for one
 * legacy Map.md without touching Obsidian. `process` must be an atomic read-modify-write
 * (e.g. `Vault.process`); the transform it receives throws CONFLICT_MESSAGE on mismatch.
 */
export interface SessionPorts {
  read(): Promise<string>;
  process(fn: (cur: string) => string): Promise<void>;
  backups: BackupStore;
  now(): Date;
}

export interface MapSession {
  readonly path: string;
  readonly history: LegacyHistory;
  readonly backedUp: boolean;
}

export function openSession(path: string, text: string): MapSession {
  if (!path.trim()) throw new Error("Invalid map path");
  return { path, history: createLegacyHistory(text), backedUp: false };
}

/** Verified create-only backup of the current disk text, once per session (and after external changes). */
async function backedUp(s: MapSession, ports: SessionPorts): Promise<MapSession> {
  if (s.backedUp) return s;
  const disk = await ports.read();
  if (disk !== s.history.present) throw new Error(CONFLICT_MESSAGE);
  await ensureBackup(s.path, disk, ports.backups, () => ports.now());
  return { ...s, backedUp: true };
}

function guardedWrite(ports: SessionPorts, expected: string) {
  return async (next: string): Promise<void> => { await ports.process(compareAndSwap(expected, next)); };
}

/** Applies edits as one undo entry. Backup failure throws before any write. */
export async function sessionEdit(s: MapSession, ports: SessionPorts, edits: readonly LegacyEdit[]): Promise<MapSession> {
  if (edits.length === 0) return s;
  const ready = await backedUp(s, ports);
  const history = await applyLegacyEdits(ready.history, () => ports.read(), guardedWrite(ports, ready.history.present), edits);
  return { ...ready, history };
}

export async function sessionUndo(s: MapSession, ports: SessionPorts): Promise<MapSession> {
  const ready = await backedUp(s, ports);
  const history = await undoLegacy(ready.history, () => ports.read(), guardedWrite(ports, ready.history.present));
  return { ...ready, history };
}

export async function sessionRedo(s: MapSession, ports: SessionPorts): Promise<MapSession> {
  const ready = await backedUp(s, ports);
  const history = await redoLegacy(ready.history, () => ports.read(), guardedWrite(ports, ready.history.present));
  return { ...ready, history };
}

/**
 * Replaces the map with a backup's text. Refuses invalid backups and concurrent disk
 * changes; the current text is backed up first, and the restore is itself undoable.
 */
export async function sessionRestore(s: MapSession, ports: SessionPorts, backupText: string): Promise<MapSession> {
  const disk = await ports.read();
  const plan = planRestore(backupText, disk, s.history.present);
  if (!plan.ok) throw new Error(plan.reason);
  const ready = await backedUp(s, ports);
  if (plan.next === ready.history.present) return ready;
  await ports.process(compareAndSwap(ready.history.present, plan.next));
  return { ...ready, history: recordLegacyState(ready.history, plan.next) };
}

/** Adopts an external disk change; any real change requires a fresh backup before the next write. */
export function sessionExternal(s: MapSession, disk: string): MapSession {
  const result = reconcileExternal(s.history, disk);
  if (result.kind === "unchanged") return s;
  return { ...s, history: result.history, backedUp: false };
}

export function sessionRenamed(s: MapSession, newPath: string): MapSession {
  if (!newPath.trim()) throw new Error("Invalid map path");
  return { ...s, path: newPath, backedUp: false };
}
