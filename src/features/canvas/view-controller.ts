import type { LegacyEdit } from "../../adapters/legacy-edit";
import { canRedo, canUndo, reconcileExternal } from "../../application/legacy-history";
import {
  openSession,
  sessionEdit,
  sessionExternal,
  sessionRedo,
  sessionRenamed,
  sessionRestore,
  sessionUndo,
  type MapSession,
  type SessionPorts,
} from "../../application/map-session";

/**
 * Pure view controller (no Obsidian/DOM): the single write path for the open Map.md.
 * Every write goes through MapSession (verified backup → compare-and-swap → history).
 */
export interface ViewPorts extends SessionPorts {
  notify(msg: string): void;
  /** Called after the in-memory snapshot changes (successful write, undo/redo, external reload). */
  changed?(text: string): void;
}

export interface ViewController {
  readonly session: MapSession | null;
  /** True while a write is in flight; concurrent requests are refused (return false). */
  readonly busy: boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  open(path: string, text: string): void;
  edit(edits: readonly LegacyEdit[]): Promise<boolean>;
  undo(): Promise<boolean>;
  redo(): Promise<boolean>;
  restore(backupText: string): Promise<boolean>;
  /** Validated whole-text replacement (e.g. rename-follow) as one undoable, backed-up, guarded step. */
  replaceText(next: string): Promise<boolean>;
  onExternalModify(disk: string): void;
  onRename(newPath: string): void;
  close(): void;
}

export function createViewController(ports: ViewPorts): ViewController {
  let session: MapSession | null = null;
  let busy = false;
  /** Bumped on open/close so a write that finishes after a map switch cannot clobber the new state. */
  let generation = 0;
  /** An external modify event arrived while a write was in flight; re-check disk afterwards. */
  let missed = false;

  const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

  async function run(step: (s: MapSession) => Promise<MapSession>): Promise<boolean> {
    if (!session || busy) return false;
    const gen = generation;
    const before = session;
    busy = true;
    try {
      const next = await step(before);
      if (gen !== generation || !session) return false;
      // Keep any rename that happened while writing; take history/backup state from the result.
      session = { ...next, path: session.path, backedUp: session.path === before.path ? next.backedUp : false };
      if (next.history.present !== before.history.present) ports.changed?.(next.history.present);
      if (missed) { missed = false; busy = false; await resync(); }
      return true;
    } catch (error) {
      if (gen !== generation) return false;
      ports.notify("Map not saved: " + message(error));
      missed = false;
      busy = false;
      // Never keep a stale snapshot: re-sync from disk (drops history if disk moved on).
      await resync();
      return false;
    } finally {
      busy = false;
    }
  }

  async function resync(): Promise<void> {
    const gen = generation;
    try { const disk = await ports.read(); if (gen === generation) syncFromDisk(disk); }
    catch (error) { ports.notify("Could not re-read map: " + message(error)); }
  }

  function syncFromDisk(disk: string): void {
    if (!session) return;
    const result = reconcileExternal(session.history, disk);
    if (result.kind === "unchanged") return;
    if (result.kind === "invalid") {
      session = { ...session, backedUp: false };
      ports.notify("Map.md changed externally and is not valid; edits are blocked until fixed: " + result.error);
      return;
    }
    session = sessionExternal(session, disk);
    ports.notify("Map.md changed outside VAM; reloaded (undo history cleared)");
    ports.changed?.(session.history.present);
  }

  return {
    get session() { return session; },
    get busy() { return busy; },
    canUndo: () => !!session && canUndo(session.history),
    canRedo: () => !!session && canRedo(session.history),
    open(path, text) { generation++; busy = false; missed = false; session = openSession(path, text); },
    edit: edits => edits.length === 0 ? Promise.resolve(false) : run(s => sessionEdit(s, ports, edits)),
    undo: () => (session && canUndo(session.history) ? run(s => sessionUndo(s, ports)) : Promise.resolve(false)),
    redo: () => (session && canRedo(session.history) ? run(s => sessionRedo(s, ports)) : Promise.resolve(false)),
    restore: backupText => run(s => sessionRestore(s, ports, backupText)),
    replaceText: next => run(s => sessionRestore(s, ports, next)),
    onExternalModify(disk) {
      // Our own writes arrive here with disk === snapshot and are ignored; while busy the
      // write's own result (or its failure re-sync) decides the state.
      if (!session) return;
      if (busy) { missed = true; return; }
      syncFromDisk(disk);
    },
    onRename(newPath) { if (session) session = sessionRenamed(session, newPath); },
    close() { generation++; busy = false; missed = false; session = null; },
  };
}
