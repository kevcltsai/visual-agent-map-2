/**
 * MAP-01 open-map picker and MAP-06 global "search topics" command — pure controllers plus
 * side-effect-free `register*` functions. No Obsidian/DOM import: the modal is injected via
 * `present` (see `map-modals.ts` for the Obsidian `SuggestModal` binding), so every behavior is
 * testable with plain stubs.
 *
 * Safety: the picker is strictly read-only (it only calls `listMarkdown` and `open`), and only
 * offers files carrying the VAM `visual-agent-map: true` marker, so a non-map note is never
 * opened as a map. Search never writes; it only focuses a node in the open view.
 */
import { discoverMaps, rankMaps, type DiscoveredMap } from "../../application/map-discovery";
import { searchNodes, type SearchHit } from "./map-search";
import { ensureCanvasCatalog, t } from "./i18n";
import type { ActiveMapAccess, CommandHost } from "./command-host";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface MapPickerSession {
  readonly maps: readonly DiscoveredMap[];
  suggest(query: string): DiscoveredMap[];
  /** Opens the chosen map. Refuses anything not in the discovered legacy set. */
  choose(map: DiscoveredMap): Promise<boolean>;
}

export interface MapPickerDeps {
  listMarkdown(): Promise<{ path: string; text: string }[]>;
  open(path: string): Promise<void>;
  notify(m: string): void;
  /** Shows the picker UI. When omitted the command only loads/validates (useful headless). */
  present?(session: MapPickerSession): void;
}

/** Loads the picker; returns null (after a notice) when listing fails or no maps exist. */
export async function loadMapPicker(deps: MapPickerDeps): Promise<MapPickerSession | null> {
  ensureCanvasCatalog();
  let files: { path: string; text: string }[];
  try { files = await deps.listMarkdown(); } catch (e) { deps.notify(t("canvas.picker.loadFailed", { error: errText(e) })); return null; }
  const maps = discoverMaps(files).filter(m => m.legacy);
  if (!maps.length) { deps.notify(t("canvas.picker.empty")); return null; }
  const allowed = new Set(maps.map(m => m.path));
  return {
    maps,
    suggest: query => rankMaps(maps, query),
    async choose(map) {
      if (!map || !allowed.has(map.path)) return false;
      try { await deps.open(map.path); return true; } catch (e) {
        deps.notify(t("canvas.picker.openFailed", { path: map.path, error: errText(e) }));
        return false;
      }
    },
  };
}

export function registerMapPicker(host: CommandHost, deps: MapPickerDeps): void {
  ensureCanvasCatalog();
  host.addCommand({
    id: "pick-map",
    name: t("canvas.command.pickMap"),
    callback: () => { void loadMapPicker(deps).then(s => { if (s) deps.present?.(s); }); },
  });
}

export interface MapSearchSession {
  search(query: string): SearchHit[];
  choose(hit: SearchHit): boolean;
}

export interface MapSearchDeps extends ActiveMapAccess {
  focus(id: string): boolean;
  present?(session: MapSearchSession): void;
}

/** Returns null (after a notice) when no map is open. Reads the live doc at each query. */
export function createMapSearch(deps: MapSearchDeps): MapSearchSession | null {
  ensureCanvasCatalog();
  if (!deps.doc()) { deps.notify(t("canvas.search.noMap")); return null; }
  return {
    search(query) { const doc = deps.doc(); return doc ? searchNodes(doc, query) : []; },
    choose(hit) {
      const doc = deps.doc();
      if (!hit || !doc || !doc.map.nodes.some(n => n.id === hit.id)) { deps.notify(t("canvas.search.noMap")); return false; }
      const ok = deps.focus(hit.id);
      if (!ok) deps.notify(t("canvas.search.focusFailed", { label: hit.label }));
      return ok;
    },
  };
}

export function registerMapSearch(host: CommandHost, deps: MapSearchDeps): void {
  ensureCanvasCatalog();
  host.addCommand({
    id: "search-map",
    name: t("canvas.command.searchMap"),
    callback: () => { const s = createMapSearch(deps); if (s) deps.present?.(s); },
  });
}
