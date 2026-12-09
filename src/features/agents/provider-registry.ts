import type { AgentProvider } from "./provider";
import { createCliProvider, healthCheck } from "./cli-provider";
import { createManagedRunner, type ManagedRunnerOptions, type SpawnLike } from "./managed-runner";
import { isSafeCommand, sanitizeProviderSettings, type CliProviderSettings } from "./settings";

export interface ProviderRegistry {
  /** Active provider, or null unless the user consented and the command is safe. */
  current(): AgentProvider | null;
  /** Round-trip check. Never throws; reports a disabled provider without spawning. */
  health(signal?: AbortSignal): Promise<{ ok: boolean; detail: string }>;
  /** Kills every child started through this registry (call from plugin onunload). */
  killAll(): void;
  readonly active: number;
}

function key(s: CliProviderSettings): string {
  return JSON.stringify([s.kind, s.command, s.model ?? "", s.timeoutMs, s.consent]);
}

/**
 * Builds the CLI provider lazily from live settings. One managed runner is shared so that
 * `killAll` reaches every process even after settings change. Settings are re-sanitized on
 * every read, so tampered persisted data can never reach `spawn`.
 */
export function createProviderRegistry(spawn: SpawnLike, settings: () => CliProviderSettings,
  opts: ManagedRunnerOptions = {}): ProviderRegistry {
  const runner = createManagedRunner(spawn, opts);
  let cached: { key: string; provider: AgentProvider } | null = null;

  const resolve = (): AgentProvider | null => {
    let s: CliProviderSettings;
    try { s = sanitizeProviderSettings(settings()); } catch { return null; }
    if (!s.consent || !isSafeCommand(s.command) || s.command.startsWith("-")) { cached = null; return null; }
    const k = key(s);
    if (cached?.key === k) return cached.provider;
    try { cached = { key: k, provider: createCliProvider(s, runner) }; } catch { cached = null; return null; }
    return cached.provider;
  };

  return {
    get active() { return runner.active; },
    current: resolve,
    async health(signal) {
      const p = resolve();
      if (!p) return { ok: false, detail: "Local CLI provider is disabled until you allow it in settings" };
      return healthCheck(p, signal);
    },
    killAll() { runner.killAll(); },
  };
}
