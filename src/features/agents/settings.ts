/** Local CLI agent provider settings. Never stores API keys; credentials stay with the CLI itself. */
export type CliProviderKind = "claude" | "codex";
export interface CliProviderSettings {
  readonly kind: CliProviderKind;
  readonly command: string;
  readonly model?: string;
  readonly timeoutMs: number;
  /** User explicitly allowed VAM to launch the local CLI. Defaults to false. */
  readonly consent: boolean;
}

export const DEFAULT_TIMEOUT_MS = 120_000;
export const MIN_TIMEOUT_MS = 5_000;
export const MAX_TIMEOUT_MS = 30 * 60_000;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Executable name/path only: no control characters, no shell metacharacters. */
export function isSafeCommand(command: string): boolean {
  return command.length > 0 && command.length <= 512 && !/[\u0000-\u001f\u007f;&|`$<>()"']/.test(command) && !/^\s|\s$/.test(command);
}

function safeModel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  return v && v.length <= 128 && /^[A-Za-z0-9._:\/-]+$/.test(v) && !v.startsWith("-") ? v : undefined;
}

/** Validates untrusted persisted data. Unknown or invalid fields fall back to safe defaults. */
export function sanitizeProviderSettings(raw: unknown): CliProviderSettings {
  const r = record(raw) ? raw : {};
  const kind: CliProviderKind = r.kind === "codex" ? "codex" : "claude";
  const cmd = typeof r.command === "string" ? r.command.trim() : "";
  const command = cmd && isSafeCommand(cmd) && !cmd.startsWith("-") ? cmd : kind;
  const t = typeof r.timeoutMs === "number" && Number.isFinite(r.timeoutMs) ? Math.round(r.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, t));
  const model = safeModel(r.model);
  return { kind, command, ...(model ? { model } : {}), timeoutMs, consent: r.consent === true };
}
