import type { LegacyEdit } from "../../adapters/legacy-edit";

/**
 * Applies a confirmed expansion plan (from `confirmedPlan`) to the vault:
 * 1. notes are created create-only, never overwriting an existing path;
 * 2. the add-node edits for successfully created notes are applied as ONE batch (one undo step).
 * A note whose path already exists (or whose creation fails) is skipped together with its
 * add-node edit, so the map never silently links to somebody else's note.
 * If the batch fails (e.g. conflict) the created notes are kept and the failure is reported.
 */
export interface ExpandApplyPorts {
  exists(path: string): boolean | Promise<boolean>;
  /** Must be create-only (fail if the path exists). */
  create(path: string, content: string): Promise<void>;
  /** Applies the edits as one guarded write; false on conflict/refusal. */
  applyEdits(edits: readonly LegacyEdit[]): Promise<boolean>;
}

export type ExpandApplyStatus = "applied" | "partial" | "conflict" | "failed" | "empty" | "cancelled";
export interface ExpandApplyResult {
  readonly status: ExpandApplyStatus;
  readonly created: string[];
  readonly skipped: string[];
  readonly error?: string;
}

function message(error: unknown): string {
  const m = (error as { message?: unknown } | null)?.message;
  return typeof m === "string" && m ? m : String(error);
}

export async function applyExpansionPlan(
  plan: { readonly notes: readonly { path: string; content: string }[]; readonly edits: readonly LegacyEdit[] },
  ports: ExpandApplyPorts, signal?: AbortSignal): Promise<ExpandApplyResult> {
  const created: string[] = [], skipped: string[] = [];
  if (signal?.aborted) return { status: "cancelled", created, skipped };
  if (plan.notes.length === 0 || plan.notes.length !== plan.edits.length) {
    return { status: plan.notes.length === 0 ? "empty" : "failed", created, skipped,
      ...(plan.notes.length ? { error: "Plan notes and edits do not match" } : {}) };
  }
  const edits: LegacyEdit[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < plan.notes.length; i++) {
    if (signal?.aborted) break;
    const note = plan.notes[i], edit = plan.edits[i];
    if (edit.type !== "add-node" || edit.path !== note.path || seen.has(note.path)) { skipped.push(note.path); continue; }
    seen.add(note.path);
    try {
      if (await ports.exists(note.path)) { skipped.push(note.path); continue; }
      await ports.create(note.path, note.content);
      created.push(note.path);
      edits.push(edit);
    } catch {
      skipped.push(note.path);
    }
  }
  if (signal?.aborted) {
    return { status: "cancelled", created, skipped, ...(created.length ? { error: "Cancelled after creating notes; map unchanged" } : {}) };
  }
  if (edits.length === 0) return { status: "failed", created, skipped, error: "No topic notes could be created" };
  try {
    const ok = await ports.applyEdits(edits);
    if (!ok) return { status: "conflict", created, skipped, error: "Map changed on disk; new notes were kept but not linked" };
  } catch (error) {
    return { status: "failed", created, skipped, error: message(error) };
  }
  return { status: skipped.length ? "partial" : "applied", created, skipped };
}
