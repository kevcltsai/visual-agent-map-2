import { readLegacyMap } from "../adapters/legacy-map";
import { patchLegacyMap, patchLegacyMapBatch, type LegacyEdit } from "../adapters/legacy-edit";

/**
 * Undo/redo history for a single legacy Map.md document.
 *
 * Snapshots are complete Markdown texts that this session itself wrote (or read on open).
 * Every transition is a compare-before-write: the vault file must still equal the snapshot
 * we believe is current, so undo/redo can never overwrite edits made by another plugin,
 * device, or the user in the Markdown editor. History is in-memory only and is discarded
 * on reload; it never touches topic note files.
 */
export interface LegacyHistory {
  readonly past: readonly string[];
  readonly present: string;
  readonly future: readonly string[];
  readonly limit: number;
}

export type ReadText = () => Promise<string>;
export type WriteText = (next: string) => Promise<void>;

export const CONFLICT_MESSAGE = "Map changed since it was opened; reload before editing";

export function createLegacyHistory(present: string, limit = 100): LegacyHistory {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("Invalid history limit");
  readLegacyMap(present);
  return { past: [], present, future: [], limit };
}

export function canUndo(history: LegacyHistory): boolean { return history.past.length > 0; }
export function canRedo(history: LegacyHistory): boolean { return history.future.length > 0; }

/** Records a new present state. A new edit clears the redo stack; identical text is a no-op. */
export function recordLegacyState(history: LegacyHistory, next: string): LegacyHistory {
  if (next === history.present) return history;
  readLegacyMap(next);
  const past = [...history.past, history.present];
  while (past.length > history.limit) past.shift();
  return { ...history, past, present: next, future: [] };
}

async function replaceGuarded(read: ReadText, write: WriteText, expected: string, next: string): Promise<void> {
  readLegacyMap(next);
  const current = await read();
  if (current !== expected) throw new Error(CONFLICT_MESSAGE);
  await write(next);
}

/** Applies an edit to the current snapshot, writes it guardedly, and records it. */
export async function applyLegacyEdit(history: LegacyHistory, read: ReadText, write: WriteText, edit: LegacyEdit): Promise<LegacyHistory> {
  const next = patchLegacyMap(history.present, edit);
  if (next === history.present) return history;
  await replaceGuarded(read, write, history.present, next);
  return recordLegacyState(history, next);
}

/**
 * Applies a batch of edits atomically: either every edit validates and one guarded write
 * produces a single undo entry, or nothing is written and history is unchanged.
 */
export async function applyLegacyEdits(history: LegacyHistory, read: ReadText, write: WriteText, edits: readonly LegacyEdit[]): Promise<LegacyHistory> {
  const next = patchLegacyMapBatch(history.present, edits);
  if (next === history.present) return history;
  await replaceGuarded(read, write, history.present, next);
  return recordLegacyState(history, next);
}

export async function undoLegacy(history: LegacyHistory, read: ReadText, write: WriteText): Promise<LegacyHistory> {
  if (!canUndo(history)) throw new Error("Nothing to undo");
  const previous = history.past[history.past.length - 1];
  await replaceGuarded(read, write, history.present, previous);
  return { ...history, past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export async function redoLegacy(history: LegacyHistory, read: ReadText, write: WriteText): Promise<LegacyHistory> {
  if (!canRedo(history)) throw new Error("Nothing to redo");
  const [next, ...rest] = history.future;
  await replaceGuarded(read, write, history.present, next);
  const past = [...history.past, history.present];
  while (past.length > history.limit) past.shift();
  return { ...history, past, present: next, future: rest };
}

/**
 * Builds an atomic compare-and-swap transform for `Vault.process`. The vault invokes it with
 * the current on-disk text inside its own write lock, closing the gap between the guarded
 * read and the write in `replaceGuarded`.
 */
export function compareAndSwap(expected: string, next: string): (current: string) => string {
  return current => {
    if (current !== expected) throw new Error(CONFLICT_MESSAGE);
    return next;
  };
}

export type ExternalReconcile =
  | { readonly kind: "unchanged"; readonly history: LegacyHistory }
  | { readonly kind: "reloaded"; readonly history: LegacyHistory }
  | { readonly kind: "invalid"; readonly history: LegacyHistory; readonly error: string };

/**
 * Reconciles in-memory history with text observed on disk after an external modify event.
 * Our own writes match `present` and are ignored. Any other change wins: history is reset to
 * the disk text (undo stack dropped, so undo can never resurrect pre-conflict content). An
 * unparsable disk text keeps the old history, whose guarded writes will then refuse to run.
 */
export function reconcileExternal(history: LegacyHistory, disk: string): ExternalReconcile {
  if (disk === history.present) return { kind: "unchanged", history };
  try {
    return { kind: "reloaded", history: createLegacyHistory(disk, history.limit) };
  } catch (error) {
    return { kind: "invalid", history, error: error instanceof Error ? error.message : String(error) };
  }
}
