import type { LegacyDocument } from "../../adapters/legacy-map";
import type { AgentProvider } from "../agents/provider";
import { applyExpansionPlan, type ExpandApplyPorts, type ExpandApplyResult } from "./expand-apply";
import {
  cancelExpansion, confirmedPlan, requestExpansion, toggleSelection,
  type ExpandOptions, type ExpandState,
} from "./expand-session";

/**
 * Stateful, UI-free orchestration of "Expand topic…": request → review → confirm/cancel.
 * The UI renders `state()` and forwards user actions. Nothing touches the vault until
 * `confirm`, which delegates to `applyExpansionPlan` (create-only notes, one edit batch).
 */
export interface ExpandController {
  state(): ExpandState;
  start(doc: LegacyDocument, parentId: string): Promise<ExpandState>;
  toggle(index: number): ExpandState;
  confirm(ports: ExpandApplyPorts): Promise<ExpandApplyResult>;
  cancel(): void;
}

export const NO_PROVIDER_ERROR = "AI provider is disabled. Enable the local CLI provider in settings.";

export function createExpandController(provider: () => AgentProvider | null, opts: ExpandOptions = {}): ExpandController {
  let state: ExpandState = { phase: "idle" };
  let abort: AbortController | null = null;
  let generation = 0;
  let confirming = false;

  return {
    state: () => state,

    async start(doc, parentId) {
      abort?.abort();
      const gen = ++generation;
      let p: AgentProvider | null = null;
      try { p = provider(); } catch { p = null; }
      if (!p) { abort = null; state = { phase: "failed", error: NO_PROVIDER_ERROR }; return state; }
      const ac = new AbortController();
      abort = ac;
      state = { phase: "requesting", parentId };
      const next = await requestExpansion(doc, parentId, p, ac.signal, opts);
      // A newer start() or a cancel() supersedes this result.
      if (gen !== generation) return state;
      abort = null;
      state = ac.signal.aborted ? { phase: "cancelled" } : next;
      return state;
    },

    toggle(index) {
      if (!confirming) state = toggleSelection(state, index);
      return state;
    },

    async confirm(ports) {
      if (state.phase !== "review" || confirming) {
        return { status: "empty", created: [], skipped: [], ...(confirming ? { error: "Already applying" } : {}) };
      }
      const plan = confirmedPlan(state);
      if (plan.notes.length === 0) return { status: "empty", created: [], skipped: [] };
      confirming = true;
      const ac = new AbortController();
      abort = ac;
      const gen = ++generation;
      try {
        const result = await applyExpansionPlan(plan, ports, ac.signal);
        if (gen === generation) {
          state = result.status === "cancelled" ? { phase: "cancelled" } : { phase: "idle" };
        }
        return result;
      } finally {
        confirming = false;
        if (abort === ac) abort = null;
      }
    },

    cancel() {
      abort?.abort();
      abort = null;
      generation++;
      state = state.phase === "requesting" || state.phase === "review" ? cancelExpansion(state) : state;
    },
  };
}
