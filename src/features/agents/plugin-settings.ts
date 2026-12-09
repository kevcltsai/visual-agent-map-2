import { sanitizeProviderSettings, type CliProviderSettings } from "./settings";

/**
 * Top-level persisted plugin data. Only `provider` is interpreted here; every other
 * top-level key (from VAM 1.x or newer versions) is preserved verbatim on save.
 */
export interface PluginSettings {
  readonly provider: CliProviderSettings;
  readonly [unknown: string]: unknown;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates untrusted `loadData()` output. Never throws; unknown top-level keys survive. */
export function loadPluginSettings(raw: unknown): PluginSettings {
  const r = record(raw) ? raw : {};
  const rest: Record<string, unknown> = {};
  for (const k of Object.keys(r)) {
    if (k === "provider" || k === "__proto__" || k === "constructor" || k === "prototype") continue;
    rest[k] = r[k];
  }
  return { ...rest, provider: sanitizeProviderSettings(r.provider) };
}

/** Returns a copy with the provider patched and re-sanitized (unsafe values fall back to defaults). */
export function withProvider(s: PluginSettings, p: Partial<CliProviderSettings>): PluginSettings {
  return { ...s, provider: sanitizeProviderSettings({ ...s.provider, ...p }) };
}
