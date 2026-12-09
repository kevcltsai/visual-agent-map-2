import { ProviderError, throwIfAborted, type AgentProvider, type CompletionRequest, type CompletionResult } from "./provider";
import type { CliProviderSettings } from "./settings";

/**
 * Process port. The adapter (src/adapters/obsidian/) must spawn without a shell, pass `args`
 * as an argv array, write `input` to stdin, and kill the child when `signal` aborts.
 */
export interface ProcessRunner {
  run(cmd: string, args: readonly string[], input: string, signal?: AbortSignal): Promise<{ code: number; stdout: string; stderr: string }>;
}

/** argv for the CLI. Prompt goes via stdin, never as an argument. VAM 1.x flag parity: unverified. */
export function cliArgs(s: Pick<CliProviderSettings, "kind" | "model">): string[] {
  if (s.kind === "codex") return ["exec", "--skip-git-repo-check", ...(s.model ? ["-m", s.model] : []), "-"];
  return ["-p", "--output-format", "text", ...(s.model ? ["--model", s.model] : [])];
}

export function cliInput(request: Pick<CompletionRequest, "system" | "prompt">): string {
  return `${request.system.trim()}\n\n${request.prompt.trim()}\n`;
}

function errorMessage(error: unknown): string {
  const m = (error as { message?: unknown } | null)?.message;
  return typeof m === "string" ? m : String(error);
}

const MAX_DETAIL = 200;
function brief(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > MAX_DETAIL ? t.slice(0, MAX_DETAIL) + "…" : t;
}

/** Wraps a local CLI as an AgentProvider. Refuses to construct without explicit user consent. */
export function createCliProvider(s: CliProviderSettings, runner: ProcessRunner): AgentProvider {
  if (!s.consent) throw new ProviderError("Local CLI provider is disabled until you allow it in settings", false);
  const args = cliArgs(s);
  return {
    id: `cli:${s.kind}`,
    async complete(request: CompletionRequest): Promise<CompletionResult> {
      throwIfAborted(request.signal);
      const controller = new AbortController();
      let timedOut = false;
      const onAbort = () => controller.abort();
      request.signal?.addEventListener("abort", onAbort, { once: true });
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, s.timeoutMs);
      try {
        let res: { code: number; stdout: string; stderr: string };
        try {
          res = await runner.run(s.command, args, cliInput(request), controller.signal);
        } catch (error) {
          if (timedOut) throw new ProviderError(`${s.kind} timed out after ${Math.round(s.timeoutMs / 1000)}s`, true);
          if (request.signal?.aborted) throw new ProviderError("Request aborted", false);
          throw new ProviderError(`Could not start ${s.kind}: ${brief(errorMessage(error))}`, false);
        }
        if (timedOut) throw new ProviderError(`${s.kind} timed out after ${Math.round(s.timeoutMs / 1000)}s`, true);
        if (request.signal?.aborted) throw new ProviderError("Request aborted", false);
        // stderr is only surfaced (truncated) in the error message; it is never returned as content.
        if (res.code !== 0) throw new ProviderError(`${s.kind} exited with code ${res.code}${res.stderr.trim() ? ": " + brief(res.stderr) : ""}`, false);
        const text = res.stdout.trim();
        if (!text) throw new ProviderError(`${s.kind} returned no output`, false);
        return { text };
      } finally {
        clearTimeout(timer);
        request.signal?.removeEventListener("abort", onAbort);
      }
    },
  };
}

/** Cheap round-trip proving the CLI starts and answers. Never throws. */
export async function healthCheck(p: AgentProvider, signal?: AbortSignal): Promise<{ ok: boolean; detail: string }> {
  try {
    const r = await p.complete({ system: "You are a health check.", prompt: "Reply with the single word OK.", maxTokens: 8, signal });
    return { ok: true, detail: brief(r.text) };
  } catch (error) {
    return { ok: false, detail: errorMessage(error) };
  }
}
