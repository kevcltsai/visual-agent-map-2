import { readLegacyMap } from "./legacy-map";

/**
 * Undo/redo history for a single legacy Map.md, stored as full-document snapshots.
 *
 * Snapshots are exact file contents, so undo restores every byte the user had before
 * (front matter, prose, unknown JSON fields) rather than re-deriving an inverse edit.
 * The history is in-memory and per opened map; it is discarded on reload or close.
 */
export interface LegacyHistory {
  readonly past: readonly string[];
  readonly present: string;
  readonly future: readonly string[];
  readonly limit: number;
}

export const DEFAULT_HISTORY_LIMIT = 50;

export function createHistory(present: string, limit = DEFAULT_HISTORY_LIMIT): LegacyHistory {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("Invalid history limit");
  readLegacyMap(present);
  return { past: [], present, future: [], limit };
}

/** Record a committed change. Clears redo, drops the oldest entries beyond the limit. */
export function recordChange(history: LegacyHistory, next: string): LegacyHistory {
  if (next === history.present) return history;
  const past = [...history.past, history.present];
  while (past.length > history.limit) past.shift();
  return { ...history, past, present: next, future: [] };
}

export function canUndo(history: LegacyHistory): boolean { return history.past.length > 0; }
export function canRedo(history: LegacyHistory): boolean { return history.future.length > 0; }

/** Compute the state after undo without performing I/O. */
export function stepUndo(history: LegacyHistory): LegacyHistory {
  if (!canUndo(history)) throw new Error("Nothing to undo");
  const past = history.past.slice(0, -1);
  const target = history.past[history.past.length - 1];
  return { ...history, past, present: target, future: [history.present, ...history.future] };
}

/** Compute the state after redo without performing I/O. */
export function stepRedo(history: LegacyHistory): LegacyHistory {
  if (!canRedo(history)) throw new Error("Nothing to redo");
  const [target, ...future] = history.future;
  return { ...history, past: [...history.past, history.present], present: target, future };
}

/**
 * Apply an undo or redo to the vault. The write only happens if the file still matches
 * the history's present snapshot, so edits made elsewhere are never overwritten.
 * On any failure the original history is kept unchanged by the caller.
 */
export async function guardedHistoryStep(
  read: () => Promise<string>,
  write: (next: string) => Promise<void>,
  history: LegacyHistory,
  direction: "undo" | "redo"
): Promise<LegacyHistory> {
  const next = direction === "undo" ? stepUndo(history) : stepRedo(history);
  readLegacyMap(next.present);
  const current = await read();
  if (current !== history.present) throw new Error("Map changed since it was opened; reload before undo/redo");
  await write(next.present);
  return next;
}
