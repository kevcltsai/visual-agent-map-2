/**
 * Shared command-registration host types (wave spec `CommandHost` / `ActiveMapAccess`).
 *
 * Type-only module: no runtime code, no Obsidian import at runtime. The canvas lane may not
 * write `src/ui/`, so the canonical definition lives here; the integrator can re-export it from
 * `src/ui/command-host.ts`. `app` is typed structurally (`unknown`) so pure feature code and
 * tests never need the Obsidian runtime; an Obsidian `Plugin` satisfies this interface.
 */
import type { LegacyDocument } from "../../adapters/legacy-map";
import type { ViewController } from "./view-controller";

export interface CommandHost {
  addCommand(cmd: { id: string; name: string; callback: () => void }): unknown;
  readonly app: unknown;
}

export interface ActiveMapAccess {
  /** Current open map document, or null when no legacy map view is active. */
  doc(): LegacyDocument | null;
  mapPath(): string | null;
  controller(): ViewController | null;
  notify(msg: string): void;
}
