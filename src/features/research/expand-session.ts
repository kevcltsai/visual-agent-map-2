import type { LegacyDocument } from "../../adapters/legacy-map";
import type { LegacyEdit } from "../../adapters/legacy-edit";
import type { AgentProvider, RetryOptions } from "../agents/provider";
import { planLegacyExpansion, suggestLegacyExpansion, type LegacyExpansionPlan } from "./apply-expansion";

/**
 * Pure state machine for "Expand topic": request → review (user selects) → confirm.
 * Never touches the vault; the caller creates notes (create-only) and applies the
 * confirmed edits as one batch (one undo entry).
 */
export type ExpandState =
  | { phase: "idle" }
  | { phase: "requesting"; parentId: string }
  | { phase: "review"; parentId: string; plan: LegacyExpansionPlan; selected: readonly boolean[] }
  | { phase: "cancelled" }
  | { phase: "failed"; error: string };

export interface ExpandOptions {
  readonly count?: number;
  readonly language?: string;
  readonly mode?: "expand" | "issue-tree";
  readonly retry?: RetryOptions;
  /** Vault existence check used to avoid colliding note paths. Default: nothing exists. */
  readonly exists?: (path: string) => boolean;
  /** Node id factory. Default: time-based unique ids. */
  readonly newId?: () => string;
}

function defaultIds(): () => string {
  const base = Date.now().toString(36);
  let i = 0;
  return () => `vam-${base}-${(++i).toString(36)}`;
}

function message(error: unknown): string {
  const m = (error as { message?: unknown } | null)?.message;
  return typeof m === "string" && m ? m : String(error);
}

export async function requestExpansion(doc: LegacyDocument, parentId: string, provider: AgentProvider,
  signal?: AbortSignal, opts: ExpandOptions = {}): Promise<ExpandState> {
  if (signal?.aborted) return { phase: "cancelled" };
  if (!doc.map.nodes.some(n => n.id === parentId)) return { phase: "failed", error: "Missing parent topic" };
  try {
    const titles = await suggestLegacyExpansion(doc, parentId, provider,
      { count: opts.count, language: opts.language, mode: opts.mode, signal, retry: opts.retry });
    if (signal?.aborted) return { phase: "cancelled" };
    const plan = planLegacyExpansion(doc, parentId, titles, opts.exists ?? (() => false), opts.newId ?? defaultIds());
    if (plan.edits.length === 0) return { phase: "failed", error: "No new subtopics were suggested" };
    return { phase: "review", parentId, plan, selected: plan.edits.map(() => true) };
  } catch (error) {
    if (signal?.aborted) return { phase: "cancelled" };
    return { phase: "failed", error: message(error) };
  }
}

export function toggleSelection(s: ExpandState, index: number): ExpandState {
  if (s.phase !== "review" || !Number.isInteger(index) || index < 0 || index >= s.selected.length) return s;
  return { ...s, selected: s.selected.map((v, i) => (i === index ? !v : v)) };
}

export function cancelExpansion(s: ExpandState): ExpandState {
  return s.phase === "requesting" || s.phase === "review" ? { phase: "cancelled" } : s;
}

/** Selected notes and edits, in plan order. Empty unless in review. */
export function confirmedPlan(s: ExpandState): { notes: { path: string; content: string }[]; edits: LegacyEdit[] } {
  if (s.phase !== "review") return { notes: [], edits: [] };
  const keep = (_: unknown, i: number) => s.selected[i] === true;
  return { notes: s.plan.notes.filter(keep), edits: s.plan.edits.filter(keep) };
}

export function confirmedEdits(s: ExpandState): LegacyEdit[] {
  return confirmedPlan(s).edits;
}

/** Review labels: titles derived from the planned note headings. */
export function reviewItems(s: ExpandState): { title: string; path: string; selected: boolean }[] {
  if (s.phase !== "review") return [];
  return s.plan.notes.map((n, i) => ({ title: n.content.replace(/^#\s*/, "").trim(), path: n.path, selected: s.selected[i] === true }));
}
