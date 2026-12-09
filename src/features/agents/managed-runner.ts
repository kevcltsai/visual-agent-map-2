import type { ProcessRunner } from "./cli-provider";

/**
 * Minimal child-process shape so this module stays free of `child_process`.
 * The Obsidian adapter passes a `spawn` wrapper that calls `child_process.spawn(cmd, args, { shell: false })`.
 */
export interface ChildLike {
  readonly stdout: { on(event: "data", fn: (chunk: unknown) => void): void } | null;
  readonly stderr: { on(event: "data", fn: (chunk: unknown) => void): void } | null;
  readonly stdin: { write(data: string): unknown; end(): unknown; on?(event: "error", fn: (e: unknown) => void): void } | null;
  on(event: "error", fn: (error: Error) => void): unknown;
  on(event: "close", fn: (code: number | null) => void): unknown;
  kill(signal?: string): unknown;
}
export type SpawnLike = (cmd: string, args: readonly string[]) => ChildLike;

export interface ManagedRunner extends ProcessRunner {
  /** Terminates every running child (SIGTERM, then SIGKILL after the grace period). */
  killAll(): void;
  readonly active: number;
}

export interface ManagedRunnerOptions {
  readonly killGraceMs?: number;
  readonly maxOutputBytes?: number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

/** Wraps a spawn function with abort, kill-on-unload, and output-size limits. argv only. */
export function createManagedRunner(spawn: SpawnLike, opts: ManagedRunnerOptions = {}): ManagedRunner {
  const grace = opts.killGraceMs ?? 2000;
  const maxOut = opts.maxOutputBytes ?? 4 * 1024 * 1024;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? (h => clearTimeout(h as ReturnType<typeof setTimeout>));
  const children = new Set<{ terminate: () => void }>();

  return {
    get active() { return children.size; },
    killAll() { for (const c of [...children]) c.terminate(); },
    run(cmd, args, input, signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(new Error("aborted")); return; }
        let child: ChildLike;
        try { child = spawn(cmd, [...args]); } catch (e) { reject(e); return; }
        let stdout = "", stderr = "", done = false, killTimer: unknown = null, overflow = false;
        const entry = {
          terminate() {
            if (done || killTimer !== null) return;
            try { child.kill("SIGTERM"); } catch { /* already gone */ }
            killTimer = setTimer(() => { if (!done) { try { child.kill("SIGKILL"); } catch { /* gone */ } finish(new Error("killed")); } }, grace);
          },
        };
        const onAbort = () => entry.terminate();
        const finish = (err: Error | null, code?: number | null) => {
          if (done) return;
          done = true;
          children.delete(entry);
          signal?.removeEventListener("abort", onAbort);
          if (killTimer !== null) clearTimer(killTimer);
          if (err) reject(err);
          else if (overflow) reject(new Error("output too large"));
          else if (killTimer !== null || signal?.aborted) reject(new Error("aborted"));
          else resolve({ code: code ?? -1, stdout, stderr });
        };
        children.add(entry);
        signal?.addEventListener("abort", onAbort, { once: true });
        const append = (which: "out" | "err") => (chunk: unknown) => {
          const s = typeof chunk === "string" ? chunk : String(chunk);
          if (which === "out") stdout += s; else stderr += s;
          if (stdout.length + stderr.length > maxOut && !overflow) { overflow = true; entry.terminate(); }
        };
        child.stdout?.on("data", append("out"));
        child.stderr?.on("data", append("err"));
        child.on("error", e => finish(e));
        child.on("close", code => finish(null, code));
        try { child.stdin?.on?.("error", () => { /* EPIPE: child exited early */ }); child.stdin?.write(input); child.stdin?.end(); } catch { /* reported via close */ }
      });
    },
  };
}
